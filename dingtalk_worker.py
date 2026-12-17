"""MERIDIAN 的钉钉 worker：单独一个进程（compose 里的 dingtalk 服务），和网页共用 /data 里的 SQLite。

每一轮做三件事：
1. 读指定的班级群（公共层：以站长的钉钉账号身份，经官方 CLI），按群把新消息连同上下文交给模型
   （group_extractor.py），只提取面向全群/明确学习群体、有截止时间的待办（作业/提交/报名/缴费/班务），
   存成班级 DDL。钉钉 worker 收录的待办**默认直接发布**（approved），可用设置
   dingtalk_worker_auto_publish=0 回退为进班委审核队列（pending）。
   可按群配置发送人白名单（环境变量 DINGTALK_GROUP_SENDERS，见 group_senders.py）：
   名单外的发送人的消息不进模型转写、不作为上下文、不产生待办，游标/已读照常推进。
   30 分钟一轮，北京时间 22:30–08:30 不读。
2. 处理"绑定钉钉"申请：按名字找到同学的钉钉账号，私信一个 6 位验证码。
3. 把已发布的班级公共 DDL 推成钉钉待办：执行人是订阅了这个科目、绑定了钉钉、还没完成也没标"不适用"的同学；
   DDL 改了就改待办，删了就删待办，订阅或完成情况变了就增减执行人。

钉钉登录凭证在 DWS_HOME，这个目录是只挂给本容器的独立卷，网页容器看不到。
每次远程调用成功就立刻落库：中途失败的话，下一轮从失败的地方接着做，不会重复建待办。
"""
from __future__ import annotations

import hashlib
import json
import os
import secrets
import sys
import time
import traceback
import urllib.request
from datetime import datetime, timedelta, timezone

from db import binding_code_hash, get_channels, get_conn, get_setting, init_db, set_setting, worker_auto_publish_enabled
from dingtalk_cli import Dws, DwsError
from group_senders import parse_group_names, parse_sender_rules
from group_extractor import MODEL, extract
from ingestor import _mark_duplicates
import punish

GROUPS = [g.strip() for g in os.environ.get("DINGTALK_GROUPS", "").split(",") if g.strip()]
POLL_SECONDS = int(os.environ.get("DINGTALK_POLL_SECONDS", "1800"))  # 30 分钟一轮（Jeremy 定）
REMIND_MINUTES = [int(x) for x in os.environ.get("DINGTALK_REMIND_MINUTES", "1440,180").split(",") if x.strip()]
SITE_HINT = os.environ.get("PUBLIC_URL", "MERIDIAN")
FIRST_READ_HOURS = 24  # 第一次读一个群只往回看 24 小时，不把历史消息一次性灌进来
CODE_TTL_SECONDS = 600
MAX_CODES_PER_TARGET_PER_DAY = 3
MAX_OPS_PER_ROUND = 60  # 钉钉每个接口每秒 20 次、每月有总量上限：一轮的写操作封顶
MAX_DELETE_FAILURES = 5
CN = timezone(timedelta(hours=8))  # MERIDIAN 里的时间都是北京时间；不依赖容器的 TZ


def cn_now() -> datetime:
    return datetime.now(CN).replace(tzinfo=None)


def cn_stamp(dt: datetime | None = None) -> str:
    return (dt or cn_now()).strftime("%Y-%m-%dT%H:%M:%S")


def tz_iso(local: str) -> str:
    """MERIDIAN 存的是北京时间、不带时区的 'YYYY-MM-DDTHH:MM'。"""
    return f"{local[:16]}:00+08:00"


def ms_to_iso(ms: int) -> str:
    return datetime.fromtimestamp(ms / 1000, CN).strftime("%Y-%m-%dT%H:%M:%S") + "+08:00"


# ---------- 1. 读群 ----------

CONTEXT_HOURS = 12      # 读群时往前多读 12 小时，当上下文
CONTEXT_MESSAGES = 25   # 每批最多带 25 条旧消息作上下文
BATCH_NEW = 40          # 新消息太多（比如一夜攒下来的）就分批交给模型
# 北京时间晚 10:30 到早 8:30 不读群（Jeremy 定）；设成空字符串就全天读（测试用）
QUIET_HOURS = os.environ.get("DINGTALK_QUIET_HOURS", "22:30-08:30")


def in_quiet_hours(now: datetime) -> bool:
    if not QUIET_HOURS:
        return False
    a, b = ((int(x) for x in part.split(":")) for part in QUIET_HOURS.split("-"))
    start, end, hm = tuple(a), tuple(b), (now.hour, now.minute)
    return (hm >= start or hm < end) if start > end else (start <= hm < end)


def iso_to_ms(stamp: str) -> int:
    return int(datetime.strptime(stamp[:19], "%Y-%m-%dT%H:%M:%S").replace(tzinfo=CN).timestamp() * 1000)


def _item_note(it: dict) -> str:
    conf = it.get("confidence")
    c = f"把握 {conf:.2f}，" if isinstance(conf, (int, float)) else ""
    return f"{it['title']}（{c}{it.get('reason', '')}）"


def _log_ingest(conn, group: str, items: list[dict], ids: list[int], detail: dict, status: str) -> None:
    """每批抽取向 dingtalk_logs 写一条：来源群 + 明细（屏蔽/过期/重复/每条的理由）。"""
    payload = json.dumps(detail, ensure_ascii=False)
    conn.execute(
        "INSERT INTO dingtalk_logs (source_type, sender_name, raw_text, extracted_count, created_task_ids, parser_used, "
        "status, created_at, group_id, detail) VALUES ('stream', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ("钉钉群", "\n".join(_item_note(it) for it in items)[:2000], len(ids), json.dumps(ids),
         f"ai:{MODEL}", status, cn_stamp(), group, payload),
    )


def save_items(conn, items: list[dict], group: str, detail: dict | None = None) -> list[int]:
    """把模型提取出的事项存成班级 DDL。

    钉钉 worker 默认直接发布（approved）；settings.dingtalk_worker_auto_publish=0 时回退为 pending。
    已有的同名同日 DDL 跳过；直接发布模式下只和「已发布」的比，旧的 pending 存量不会挡住新流程。
    每批（哪怕 0 条）都写一条 dingtalk_logs，带上被屏蔽消息数、过期/重复计数和模型给每条的 reason。
    """
    auto = worker_auto_publish_enabled(conn)
    status = "approved" if auto else "pending"
    ids: list[int] = []
    records: list[dict] = []
    skipped_dup = 0
    if items:
        sql = "SELECT title, due_at FROM class_tasks" + (" WHERE approval_status = 'approved'" if auto else "")
        existing = [{"title": r["title"], "due_at": r["due_at"]} for r in conn.execute(sql)]
        _mark_duplicates(items, existing)
        creator = conn.execute("SELECT id FROM users ORDER BY role != 'admin', id LIMIT 1").fetchone()
        if not creator:
            raise RuntimeError("还没有任何用户，没法挂 DDL 的创建人")
        for it in items:
            rec = {"title": it["title"], "due_at": it["due_at"], "channel": it["channel"],
                   "reason": str(it.get("reason") or "")[:200]}
            if it.get("is_duplicate"):
                skipped_dup += 1
                rec["duplicate"] = True
                records.append(rec)
                continue
            cur = conn.execute(
                "INSERT INTO class_tasks (title, description, start_at, due_at, channel, tags, default_priority, approval_status, "
                "created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, '钉钉收录', 'medium', ?, ?, ?, ?)",
                (it["title"], it["description"], it["start_at"], it["due_at"], it["channel"], status, creator["id"], cn_stamp(), cn_stamp()),
            )
            ids.append(cur.lastrowid)
            rec["id"] = cur.lastrowid
            records.append(rec)

    if ids:
        log_status = "published" if auto else "pending"
    elif skipped_dup:
        log_status = "duplicate"
    elif (detail or {}).get("expired"):
        log_status = "expired"
    else:
        log_status = "empty"
    info = dict(detail or {})
    info.update({"group": group, "auto_publish": auto, "duplicates": skipped_dup,
                 "saved_ids": ids, "items": records[:50]})
    _log_ingest(conn, group, items, ids, info, log_status)
    return ids


def _split_units(fresh, is_allowed):
    """把新消息按时间顺序切成批次：每批最多 BATCH_NEW 条允许的消息，夹在其中的被屏蔽消息挂在同一批上。

    被屏蔽的消息只参与“已读/游标推进”和计数，绝不进入模型窗口。最后如果只剩被屏蔽的消息，
    也单独形成一个（没有允许消息的）批次，让游标照常往前走。
    """
    units, cur_allowed, blocked = [], [], []
    for m in fresh:
        if not is_allowed(m):
            blocked.append(m)
            continue
        if len(cur_allowed) >= BATCH_NEW:
            units.append((cur_allowed, blocked))
            cur_allowed, blocked = [], []
        cur_allowed.append(m)
    if cur_allowed or blocked:
        units.append((cur_allowed, blocked))
    return units


def open_class_tasks(conn, limit: int = 80) -> list[dict]:
    """还没截止的班级待办（已发布和待审核的都算），交给模型判断新消息是不是其中某一件。
    每批现查：同一轮前面几批刚建的也要算进去。"""
    rows = conn.execute(
        "SELECT id, title, due_at FROM class_tasks WHERE due_at > ? ORDER BY due_at LIMIT ?",
        (cn_now().strftime("%Y-%m-%dT%H:%M"), limit)).fetchall()
    return [{"id": r["id"], "title": r["title"], "due_at": r["due_at"]} for r in rows]


def ingest_groups(dws: Dws, conn) -> dict:
    """按群把新消息连同前面的消息一起交给模型。模型调用失败就停在这一批之前，下一轮重试。

    返回本轮统计：created（新建待办数）、blocked（被发送人白名单屏蔽的消息数）、
    expired（模型提取但因已过期丢弃）、duplicates（同名同日跳过）、batches（模型调用批次数）、
    errors（模型/保存失败批次数）、per_group（按群明细）。
    """
    stats = {"created": 0, "blocked": 0, "expired": 0, "duplicates": 0, "batches": 0, "errors": 0, "per_group": {}}
    rules = parse_sender_rules(os.environ.get("DINGTALK_GROUP_SENDERS", ""))
    for warning in rules.warnings:
        print(f"[dingtalk] 发送人白名单配置：{warning}", flush=True)
    group_names = parse_group_names(os.environ.get("DINGTALK_GROUP_NAMES", ""))
    channels = [c["name"] for c in get_channels(conn)]
    for group in GROUPS:
        key = f"dt_cursor:{group}"
        cursor = get_setting(conn, key, "")
        cursor_ms = iso_to_ms(cursor) if cursor else int((time.time() - FIRST_READ_HOURS * 3600) * 1000)
        try:
            messages = sorted(dws.read_group(group, ms_to_iso(cursor_ms - CONTEXT_HOURS * 3600 * 1000)), key=lambda m: m.created_ms)
        except DwsError as e:
            print(f"[dingtalk] 读群 {group} 失败：{e}", flush=True)
            continue

        def allowed(m, _group=group):
            return rules.allows(_group, m.sender_name, m.sender_id)

        # 白名单在进模型之前生效：名单外发送人的消息既不在新消息里，也不在上下文里
        allowed_messages = [m for m in messages if allowed(m)]
        fresh = [m for m in messages if m.created_ms >= cursor_ms
                 and not conn.execute("SELECT 1 FROM dingtalk_seen WHERE msg_id = ?", (m.msg_id,)).fetchone()]
        if not fresh:
            continue
        pos = {m.msg_id: i for i, m in enumerate(allowed_messages)}
        gstats = stats["per_group"].setdefault(group, {"created": 0, "blocked": 0, "batches": 0})
        for unit_allowed, unit_blocked in _split_units(fresh, allowed):
            blocked_n = len(unit_blocked)
            stats["blocked"] += blocked_n
            gstats["blocked"] += blocked_n
            if unit_allowed:
                stats["batches"] += 1
                gstats["batches"] += 1
                first, last = pos[unit_allowed[0].msg_id], pos[unit_allowed[-1].msg_id]
                window = allowed_messages[max(0, first - CONTEXT_MESSAGES): last + 1]
                estats = {"extracted": 0, "expired": 0}
                try:
                    items = extract(window, {m.msg_id for m in unit_allowed}, channels, cn_now(),
                                    stats=estats, group_name=group_names.get(group, ""),
                                    existing=open_class_tasks(conn))
                except Exception as e:
                    stats["errors"] += 1
                    print(f"[dingtalk] 群 {group} 提取失败，下一轮重试：{e}", flush=True)
                    detail = {"new_messages": len(unit_allowed), "blocked_messages": blocked_n,
                              "extracted": 0, "expired": 0, "error": str(e)[:300]}
                    _log_ingest(conn, group, [], [], detail, "error")
                    conn.commit()
                    break
                detail = {"new_messages": len(unit_allowed), "blocked_messages": blocked_n,
                          "extracted": estats["extracted"], "expired": estats["expired"]}
                ids = save_items(conn, items, group, detail)
                stats["created"] += len(ids)
                gstats["created"] += len(ids)
                stats["expired"] += estats["expired"]
                stats["duplicates"] += sum(1 for it in items if it.get("is_duplicate"))
            # 允许的和被屏蔽的消息都记为已读，游标推进到最后一条（屏蔽不会卡住重试）
            conn.executemany("INSERT OR IGNORE INTO dingtalk_seen (msg_id, seen_at) VALUES (?, ?)",
                             [(m.msg_id, cn_stamp()) for m in unit_allowed + unit_blocked])
            set_setting(conn, key, ms_to_iso(max(m.created_ms for m in unit_allowed + unit_blocked)))
            conn.commit()
    conn.execute("DELETE FROM dingtalk_seen WHERE seen_at < ?", (cn_stamp(cn_now() - timedelta(days=30)),))
    conn.commit()
    return stats


# ---------- 2. 绑定钉钉 ----------

# 不管查人结果如何，对申请人都给同一句话、都显示验证码输入框：
# 这样没法拿这个功能探测"通讯录里有没有这个人、有没有人重名、是否已被绑定"。
UNIFORM_MESSAGE = ("如果钉钉里有唯一一个叫「{name}」的人、并且还没被绑定，站长的钉钉账号已经私信给他发了验证码，10 分钟内有效。"
                   "没收到的话，检查名字是否和钉钉里显示的一致，或者联系班委。")


def process_bind_requests(dws: Dws, conn) -> None:
    for r in conn.execute("SELECT * FROM dingtalk_bind_requests WHERE status = 'lookup'").fetchall():
        name = r["query_name"]
        outcome, code, person = "", "", None
        try:
            exact = [p for p in dws.find_people(name) if p.name == name]
            taken = exact and conn.execute(
                "SELECT user_id FROM dingtalk_bindings WHERE dt_user_id = ? AND user_id != ?", (exact[0].user_id, r["user_id"])).fetchone()
            if len(exact) != 1:
                outcome = "not_found" if not exact else "ambiguous"
            elif taken:
                outcome = "taken"
            else:
                person = exact[0]
                # 同一个钉钉账号一天最多收 3 次验证码：防止有人反复申请，借站长账号去骚扰别人
                dm_key = f"dt_dm:{person.user_id}:{cn_now():%Y-%m-%d}"
                dm_count = int(get_setting(conn, dm_key, "0") or 0)
                if dm_count >= MAX_CODES_PER_TARGET_PER_DAY:
                    outcome = "target_limit"
                else:
                    set_setting(conn, dm_key, str(dm_count + 1))
                    conn.commit()
                    code = f"{secrets.randbelow(10 ** 6):06d}"
                    requester = conn.execute("SELECT username FROM users WHERE id = ?", (r["user_id"],)).fetchone()
                    dws.send_dm(person.name, f"【自动消息】{SITE_HINT} 的用户 @{requester['username'] if requester else '?'} 申请把钉钉绑定到你的账号，"
                                             f"验证码 {code}，10 分钟内有效。不是你本人操作请忽略，并告诉班委。")
                    outcome = "sent"
        except DwsError as e:
            outcome, code = f"error: {e}", ""  # 没发出去的验证码不保存
        print(f"[dingtalk] 绑定申请 user={r['user_id']} 结果：{outcome}", flush=True)  # 真实原因只进日志，不告诉申请人
        expires = cn_stamp(cn_now() + timedelta(seconds=CODE_TTL_SECONDS))
        # 只在申请没被改过的情况下写回（处理期间同学又提交了新名字，就留给下一轮）
        conn.execute(
            "UPDATE dingtalk_bind_requests SET status = 'code_sent', message = ?, dt_user_id = ?, dt_name = ?, code_hash = ?, "
            "attempts = 0, expires_at = ? WHERE user_id = ? AND status = 'lookup' AND query_name = ? AND created_at = ?",
            (UNIFORM_MESSAGE.format(name=name), person.user_id if code else None, person.name if code else None,
             binding_code_hash(r["user_id"], code) if code else None, expires, r["user_id"], name, r["created_at"]),
        )
        conn.commit()


# ---------- 3. 推待办 ----------

def todo_payload(task) -> tuple[str, str]:
    """返回（标题, 截止时间）。有起止时间的考试、讲座：截止取开始时间，标题里写上时段。"""
    title = f"[{task['channel']}] {task['title']}"
    if task["start_at"]:
        title += f"（{task['start_at'][5:16].replace('T', ' ')}–{task['due_at'][11:16]}）"
        return title[:200], tz_iso(task["start_at"])
    return title[:200], tz_iso(task["due_at"])


def wanted_executors(conn, task, bindings: dict[int, str], mandatory: set[str]) -> list[str]:
    out = []
    for u in conn.execute("SELECT id, subscribed_channels FROM users").fetchall():
        dt = bindings.get(u["id"])
        if not dt:
            continue
        subs = set(json.loads(u["subscribed_channels"] or "[]"))
        if task["channel"] not in subs and task["channel"] not in mandatory:
            continue
        ov = conn.execute("SELECT status FROM user_task_overrides WHERE user_id = ? AND class_task_id = ?",
                          (u["id"], task["id"])).fetchone()
        if ov and ov["status"] in ("done", "ignored"):
            continue  # 已完成、标了"不适用于我"的，不再提醒
        out.append(dt)
    return sorted(set(out))


class Budget:
    """一轮里所有写操作共用的配额：每次调用前先取一个，取不到就留到下一轮。"""
    def __init__(self, n: int):
        self.left = n

    def take(self) -> bool:
        if self.left <= 0:
            return False
        self.left -= 1
        return True


def _save(conn, tid: int, **cols) -> None:
    conn.execute(f"UPDATE dingtalk_push SET {', '.join(f'{k} = ?' for k in cols)} WHERE class_task_id = ?", (*cols.values(), tid))
    conn.commit()


def push_tasks(dws: Dws, conn) -> dict:
    stats = {"created": 0, "updated": 0, "deleted": 0, "errors": 0, "gave_up": 0}
    budget = Budget(MAX_OPS_PER_ROUND)
    bindings = {r["user_id"]: r["dt_user_id"] for r in conn.execute("SELECT user_id, dt_user_id FROM dingtalk_bindings")}
    mandatory = {c["name"] for c in get_channels(conn) if c["is_mandatory"]}
    now = cn_now().strftime("%Y-%m-%dT%H:%M")
    # 跟踪到结束时间为止（考试进行中改了时间也要同步），待办的截止时间仍取开始时间
    live = {t["id"]: t for t in conn.execute("SELECT * FROM class_tasks WHERE approval_status = 'approved' AND due_at > ?", (now,))}
    pushed = {r["class_task_id"]: r for r in conn.execute("SELECT * FROM dingtalk_push")}

    # 删了、撤回审核的 DDL：把钉钉待办也删掉（已经结束的只是不再跟踪，留在钉钉里当记录）
    for tid, row in pushed.items():
        if tid in live:
            continue
        exists = conn.execute("SELECT approval_status FROM class_tasks WHERE id = ?", (tid,)).fetchone()
        if exists and exists["approval_status"] == "approved":
            continue
        if not budget.take():
            break
        try:
            dws.delete_todo(row["remote_id"])
            conn.execute("DELETE FROM dingtalk_push WHERE class_task_id = ?", (tid,))
            stats["deleted"] += 1
        except DwsError as e:
            stats["errors"] += 1
            if row["fail_count"] + 1 >= MAX_DELETE_FAILURES:
                # 多半是钉钉那边已经删掉了；不再重试，记一笔给班委看
                conn.execute("DELETE FROM dingtalk_push WHERE class_task_id = ?", (tid,))
                stats["gave_up"] += 1
            else:
                conn.execute("UPDATE dingtalk_push SET last_error = ?, fail_count = fail_count + 1 WHERE class_task_id = ?", (str(e), tid))
        conn.commit()

    for tid, task in sorted(live.items()):
        if budget.left <= 0:
            break
        want = wanted_executors(conn, task, bindings, mandatory)
        title, due = todo_payload(task)
        fp = hashlib.sha256(f"{title}|{due}".encode()).hexdigest()[:16]
        row = pushed.get(tid)
        try:
            if not row:
                if not want or not budget.take():
                    continue  # 还没有人绑定就先不建
                remote = dws.create_todo(title, want, due)
                # 建成就立刻记下来：后面加提醒失败，下一轮也只补提醒，不会再建一条
                conn.execute(
                    "INSERT INTO dingtalk_push (class_task_id, remote_id, executors, fingerprint, pushed_at) VALUES (?, ?, ?, ?, ?)",
                    (tid, remote, json.dumps(want), fp, cn_stamp()),
                )
                conn.commit()
                stats["created"] += 1
                row = conn.execute("SELECT * FROM dingtalk_push WHERE class_task_id = ?", (tid,)).fetchone()
            # 补齐提醒（新建的、或上一轮加到一半失败的）。
            # 24 小时提醒对"今天刚发、今晚就截止"的 DDL 来说已经过了，钉钉会拒绝，跳过它别挡住 60 分钟的那条。
            due_dt = datetime.fromisoformat(due)
            for minutes in REMIND_MINUTES[row["reminders_done"]:]:
                if (due_dt - timedelta(minutes=max(0, minutes))).timestamp() <= time.time():
                    _save(conn, tid, reminders_done=row["reminders_done"] + 1)
                    row = conn.execute("SELECT * FROM dingtalk_push WHERE class_task_id = ?", (tid,)).fetchone()
                    continue
                if not budget.take():
                    break
                dws.add_todo_reminder(row["remote_id"], minutes)
                _save(conn, tid, reminders_done=row["reminders_done"] + 1)
                row = conn.execute("SELECT * FROM dingtalk_push WHERE class_task_id = ?", (tid,)).fetchone()
            if fp != row["fingerprint"] and budget.take():
                dws.update_todo(row["remote_id"], title, due)
                _save(conn, tid, fingerprint=fp, pushed_at=cn_stamp())
                stats["updated"] += 1
            have = set(json.loads(row["executors"]))
            add, remove = sorted(set(want) - have), sorted(have - set(want))
            if add and budget.take():
                dws.add_todo_executors(row["remote_id"], add)
                have |= set(add)
                _save(conn, tid, executors=json.dumps(sorted(have)))
            if remove and budget.take():
                dws.remove_todo_executors(row["remote_id"], remove)
                have -= set(remove)
                _save(conn, tid, executors=json.dumps(sorted(have)))
            _save(conn, tid, last_error="", fail_count=0)
        except DwsError as e:
            stats["errors"] += 1
            if conn.execute("SELECT 1 FROM dingtalk_push WHERE class_task_id = ?", (tid,)).fetchone():
                _save(conn, tid, last_error=str(e))
            print(f"[dingtalk] 推送 DDL {tid} 失败：{e}", flush=True)
    return stats


# ---------- 主循环 ----------

def run_round(dws: Dws) -> dict:
    conn = get_conn()
    try:
        auth = dws.auth_status()
        status = {"at": cn_stamp(), "groups": len(GROUPS), "auth_ok": bool(auth.get("authenticated"))}
        if auth.get("refresh_expires_at"):
            # 刷新令牌到期前要去重新扫码登录；体检脚本会看这个时间
            status["refresh_expires_at"] = auth["refresh_expires_at"]
        if not status["auth_ok"]:
            status["error"] = "公共钉钉账号（站长）的登录已失效，需要重新扫码登录。"
        else:
            quiet = in_quiet_hours(cn_now())
            if quiet:
                status["ingested"] = "夜间不读群"
            steps = [] if quiet else [("ingested", lambda: ingest_groups(dws, conn))]
            if not quiet and punish.GROUP:
                steps.append(("punish", lambda: punish.run(dws, conn, get_setting, set_setting)))
            steps += [("bind", lambda: process_bind_requests(dws, conn)),
                      ("push", lambda: push_tasks(dws, conn))]
            for name, step in steps:
                try:
                    result = step()
                    if name == "ingested":
                        # 兼容旧字段（本轮新建数），另加明细：屏蔽/过期/重复/批次数/按群统计
                        status["ingested"] = result["created"]
                        status["ingest_stats"] = result
                    else:
                        status[name] = result
                except Exception as e:  # 一步出错不影响其他步骤，错误写进状态，体检脚本会看到
                    status["error"] = f"{name}: {str(e)[:200]}"
                    traceback.print_exc()
        set_setting(conn, "dt_worker_status", json.dumps(status, ensure_ascii=False))
        conn.commit()
        return status
    finally:
        conn.close()


def main() -> None:
    init_db(seed_demo=False)
    if os.environ.get("DWS_HOME"):
        os.makedirs(os.environ["DWS_HOME"], mode=0o700, exist_ok=True)
    dws = Dws()
    if "--once" in sys.argv:
        print(f"[dingtalk] {json.dumps(run_round(dws), ensure_ascii=False)}", flush=True)
        return
    last_full = 0.0
    while True:
        if time.time() - last_full >= POLL_SECONDS:
            print(f"[dingtalk] {json.dumps(run_round(dws), ensure_ascii=False)}", flush=True)
            last_full = time.time()
        else:
            # 两轮之间每 15 秒看一眼有没有人在等绑定验证码，不让同学干等 5 分钟
            conn = get_conn()
            try:
                if conn.execute("SELECT 1 FROM dingtalk_bind_requests WHERE status = 'lookup' LIMIT 1").fetchone():
                    process_bind_requests(dws, conn)
                # 惩罚提醒的 08:30 私信、11:00 群里 @、日报要准时：到点就跑一次，不等 30 分钟一轮
                if punish.due(conn):
                    print(f"[punish] {json.dumps(punish.run(dws, conn, get_setting, set_setting), ensure_ascii=False)}", flush=True)
            except Exception:
                traceback.print_exc()
            finally:
                conn.close()
        time.sleep(15)


if __name__ == "__main__":
    main()
