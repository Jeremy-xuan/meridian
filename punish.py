"""惩罚提醒（钉钉 worker 的一个步骤）。规则（Jeremy 12-17 定）：

1. 盯一个群（世界名校组），只看名单上的委员发的消息；有人被 @ 并写明了惩罚数量，就记一笔。
2. 每天早上（泰国时间 08:30）私信提醒还没做完的同学，同时私信站长一份日报：哪些委员没有公布惩罚、识别到了哪些惩罚。
3. 同学做完后在那条惩罚消息下面回「加一」表情，就算完成（别的表情不算）。
4. 到 11:00（泰国时间）还没回「加一」的，在群里回复那条原消息并 @ 本人。

配置（.env.worker）：
- DINGTALK_PUNISH_GROUP：群的 openConversationId；不设整个功能关闭。
- DINGTALK_PUNISH_ISSUERS：委员名单，逗号分隔，每项"真名:openDingtalkId"（按 ID 认人，日报里显示真名），
  也可以只写群里显示的名字；不设就谁发的都算，但只看带 @ 的消息、日报里不列"谁没公布"。
- DINGTALK_PUNISH_UTC_OFFSET：下面两个时间按哪个时区算，泰国是 7（默认 8 = 北京）。
- DINGTALK_PUNISH_REMIND_AT（默认 08:30）、DINGTALK_PUNISH_ESCALATE_AT（默认 11:00）。
- DINGTALK_PUNISH_DONE_EMOJI：算"做完了"的表情，默认「加一」。
- DINGTALK_PUNISH_REPORT_TO：日报发给谁（群里显示的名字）。
- DINGTALK_PUNISH_SEND=1 才真的给同学发私信和群消息；默认 0 = 演练，照常识别、记录、判断完成，只写日志。
  日报只发给站长，演练模式下也照发（标明是演练），用来核对识别得对不对。

识别交给模型：给它群成员名单、委员的消息和最近已经记过的惩罚，让它说"哪些消息是在公布惩罚/检查结果、给哪位成员记了什么"。
是否完成只看表情回复里有没有本人（按群里显示的名字核对，这是身份核对，不是语义判断）。
所有时间在库里都存北京时间（和 MERIDIAN 其他部分一致），只在算"几点提醒"时换成泰国时间。
"""
from __future__ import annotations

import json
import os
import re
from datetime import datetime, timedelta, timezone

from dingtalk_cli import Dws, DwsError, _ms
from group_extractor import _parse_array, call_model

CN = timezone(timedelta(hours=8))
GROUP = os.environ.get("DINGTALK_PUNISH_GROUP", "").strip()


def _parse_issuers(raw: str) -> dict:
    """"真名:openDingtalkId" 或只写群里显示的名字，逗号分隔 → {真名: openDingtalkId 或 None}。
    有 ID 的按 ID 认人（改群昵称也认得出），只有名字的按群里显示的名字认。"""
    out = {}
    for x in raw.split(","):
        label, _, oid = x.strip().partition(":")
        if label.strip():
            out[label.strip()] = oid.strip() or None
    return out


ISSUERS = _parse_issuers(os.environ.get("DINGTALK_PUNISH_ISSUERS", ""))
UTC_OFFSET = int(os.environ.get("DINGTALK_PUNISH_UTC_OFFSET", "8"))
REMIND_AT = os.environ.get("DINGTALK_PUNISH_REMIND_AT", "08:30").strip()
ESCALATE_AT = os.environ.get("DINGTALK_PUNISH_ESCALATE_AT", "11:00").strip()
DONE_EMOJI = os.environ.get("DINGTALK_PUNISH_DONE_EMOJI", "加一").strip()
REPORT_TO = os.environ.get("DINGTALK_PUNISH_REPORT_TO", "").strip()
SEND = os.environ.get("DINGTALK_PUNISH_SEND", "0").strip() == "1"
FIRST_READ_HOURS = 24
TRACK_DAYS = 7  # 超过 7 天的不再查表情、不再提醒

PROMPT = """你在帮一个班级整理群里给**具体某个人**记的「惩罚」（比如"@某人 60个波比""跑步3公里"）。

群成员名单（编号：群里显示的名字 / 其他名字 / 钉钉号）：
{roster}

群消息（编号、时间、发送人、正文；"引用："后面是这条消息回复的原消息）：
{transcript}

一、哪些消息是在**公布惩罚或检查结果**（比如考勤、卫生检查的结果；"今天卫生全部合格、没有惩罚"也算公布），把编号放进 announcements。闲聊、通知、规则说明不算。

二、找出**明确给某位成员记了惩罚、并写明了内容和数量**的地方，每人每项输出一条，放进 punishments：
- 被罚的人在这条消息里被 @ 到；如果这条是回复（有"引用："），被罚的人也可以是在引用的原消息里被 @ 到、这条是对他的追加；
- 写明了惩罚内容和数量，比如"60个波比""100 波比""跑步3公里"；
- 只是被 @ 来通知、监督、记录的人（常见的是消息结尾单独 @ 一个人），不算；
- 只写了缺席、请假、迟到、早退，没有写惩罚数量的人，不算；
- 同一个人在一条消息里有几项惩罚（比如昨天的 120 个、今天的 60 个），分开输出；
- 规则说明（"违反手机规则的罚则是……"）不是给具体的人记的，不算；
- 同一项惩罚在后面的消息里被重申或汇总（比如中午记过、晚上"今日卫生（最终）"又列一遍），只算一次，不要重复输出。
  判断是不是同一项，要看**是不是同一天的同一件事**："昨日""今日"按那条消息发出的日期算——
  12-16 说的"昨日卫生"是 12-15 的检查，和 12-15 说的"昨日卫生"（12-14 的检查）不是同一项，即使写法一模一样也要输出；
  在原来基础上加罚（比如"晚上也没有打扫，120个波比"）是新的一项，要输出；
- 说不清是谁，或者数量不明，就不要输出。

下面是最近 24 小时里已经记过的惩罚（记录时间、成员、内容）。新消息只是在重申或汇总其中同一天的同一件事的，不要再输出：
{existing}

只输出一个 JSON 对象，不要输出其他文字：
{{"announcements": [消息编号, ...], "punishments": [{{"message": 消息编号, "member": 成员编号, "amount": "惩罚内容和数量，如 60个波比", "reason": "一句话原因，如 非厨房未打扫"}}]}}
"""


# ---------- 表 ----------

def ensure_tables(conn) -> None:
    conn.execute("""
        CREATE TABLE IF NOT EXISTS punishments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            group_id TEXT NOT NULL,
            msg_id TEXT NOT NULL,
            msg_text TEXT NOT NULL DEFAULT '',
            issuer TEXT NOT NULL DEFAULT '',
            issued_at TEXT NOT NULL,
            member_open_id TEXT NOT NULL,
            member_name TEXT NOT NULL,
            member_names TEXT NOT NULL DEFAULT '[]',
            amount TEXT NOT NULL,
            reason TEXT NOT NULL DEFAULT '',
            remind_at TEXT,
            reminded_at TEXT,
            done_at TEXT,
            created_at TEXT NOT NULL,
            UNIQUE (msg_id, member_open_id, amount)
        )""")
    cols = {r[1] for r in conn.execute("PRAGMA table_info(punishments)")}
    for col in ("escalate_at", "escalated_at"):
        if col not in cols:
            conn.execute(f"ALTER TABLE punishments ADD COLUMN {col} TEXT")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS punish_announcements (
            msg_id TEXT PRIMARY KEY,
            group_id TEXT NOT NULL,
            issuer TEXT NOT NULL,
            issued_at TEXT NOT NULL
        )""")
    conn.commit()


# ---------- 时间：库里存北京时间，按 UTC_OFFSET 换算"当地几点" ----------

def _now() -> datetime:
    return datetime.now(CN).replace(tzinfo=None)


def _stamp(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%dT%H:%M:%S")


def _shift() -> timedelta:
    return timedelta(hours=8 - UTC_OFFSET)  # 北京时间 - 当地时间


def _at(local_day: datetime, hhmm: str) -> datetime:
    """当地某天的 HH:MM，换成北京时间。"""
    h, m = (int(x) for x in hhmm.split(":"))
    return local_day.replace(hour=h, minute=m, second=0, microsecond=0) + _shift()


def remind_time(issued: datetime) -> datetime:
    """当地 REMIND_AT 之前记的当天提醒，之后记的第二天提醒（参数和返回都是北京时间）。"""
    at = _at(issued - _shift(), REMIND_AT)
    return at if issued < at else at + timedelta(days=1)


def escalate_time(remind: datetime) -> datetime:
    """提醒当天的 ESCALATE_AT（当地）；如果设得比提醒还早，就顺延一天。"""
    at = _at(remind - _shift(), ESCALATE_AT)
    return at if at > remind else at + timedelta(days=1)


def report_window(now: datetime) -> tuple[datetime, datetime] | None:
    """今天（当地）的日报时间到了就返回统计区间（上一个日报时间 → 这一个），否则 None。"""
    today_at = _at(now - _shift(), REMIND_AT)
    if now < today_at:
        return None
    return today_at - timedelta(days=1), today_at


# ---------- 消息字段 ----------

def member_names(u: dict) -> list[str]:
    names = [u.get(k) for k in ("memberGroupNick", "nick", "memberNick", "name")]
    return [n.strip() for n in dict.fromkeys(x for x in names if isinstance(x, str) and x.strip())]


def _text(m: dict) -> str:
    t = m.get("text") or m.get("content") or ""
    if isinstance(t, dict):
        t = t.get("content") or t.get("text") or ""
    return str(t)


def _sender(m: dict) -> str:
    s = m.get("sender")
    if isinstance(s, dict):
        s = s.get("name") or s.get("nick") or ""
    return str(s or "").strip()


def _msg_id(m: dict) -> str:
    return str(m.get("messageId") or m.get("openMessageId") or "")


def issuer_of(m: dict) -> str | None:
    """这条消息是名单上哪位委员发的（返回真名），不是就 None。"""
    sid = str(m.get("senderId") or "")
    for label, oid in ISSUERS.items():
        if (oid and sid == oid) or (not oid and _sender(m) == label):
            return label
    return None


def done_names(m: dict) -> set[str]:
    """在这条消息下回了「加一」（DONE_EMOJI）的人。"""
    out = set()
    for d in ((m.get("reactions") or {}).get("details") or []):
        if str(d.get("emoji") or "").strip() != DONE_EMOJI:
            continue
        for name in d.get("replyUsers") or []:
            if isinstance(name, str):
                out.add(name.strip())
    return out


# ---------- 识别 ----------

def build_prompt(messages: list[dict], members: list[dict], existing: list | None = None) -> str:
    roster = []
    for i, u in enumerate(members, 1):
        names = member_names(u)
        extra = f" / {' / '.join(names[1:])}" if len(names) > 1 else ""
        did = u.get("memberDingtalkId") or ""
        roster.append(f"[{i}] {names[0] if names else '?'}{extra}" + (f" / {did}" if did else ""))
    lines = []
    for i, m in enumerate(messages, 1):
        when = datetime.fromtimestamp(_ms(m.get("createTime")) / 1000, CN).strftime("%m-%d %H:%M")
        line = f"[{i}] {when} {_sender(m)}：{re.sub(chr(10) + '+', ' / ', _text(m)).strip()[:1200]}"
        q = m.get("quotedMessage")
        if isinstance(q, dict) and _text(q):
            line += f"（引用：{q.get('sender') or ''}：{re.sub(chr(10) + '+', ' / ', _text(q)).strip()[:400]}）"
        lines.append(line)
    done = [f"{r['issued_at'][5:16].replace('T', ' ')} {r['member_name']} {r['amount']}（{r['reason']}）" for r in existing or []]
    return PROMPT.format(roster="\n".join(roster), transcript="\n".join(lines), existing="\n".join(done) or "（没有）")


def _parse_object(raw: str) -> dict:
    s = re.sub(r"^\s*```(?:json)?\s*|\s*```\s*$", "", (raw or "").strip())
    try:
        obj = json.loads(s)
    except json.JSONDecodeError:
        a, b = s.find("{"), s.rfind("}")
        if a < 0 or b <= a:
            return {"announcements": [], "punishments": _parse_array(raw)}  # 模型只给了数组，也接受
        obj = json.loads(s[a:b + 1])
    if isinstance(obj, list):
        return {"announcements": [], "punishments": obj}
    if not isinstance(obj, dict):
        raise ValueError("不是 JSON 对象")
    return obj


def extract(messages: list[dict], members: list[dict], existing: list | None = None) -> tuple[list[dict], list[dict]]:
    """返回 (公布惩罚的消息, [{message, member, amount, reason}])。解析不了就让模型重来一次，仍不行抛错。"""
    prompt, err = build_prompt(messages, members, existing), ""
    for _ in range(2):
        raw = call_model(prompt + (f"\n\n上一次的输出有问题（{err}）。请重新输出，只输出一个 JSON 对象。" if err else ""))
        try:
            obj = _parse_object(raw)
        except Exception as e:
            err = f"不是合法的 JSON：{e}"
            continue
        announced = []
        for x in obj.get("announcements") or []:
            try:
                i = int(x)
            except (TypeError, ValueError):
                continue
            if 0 < i <= len(messages):
                announced.append(messages[i - 1])
        out = []
        for it in obj.get("punishments") or []:
            try:
                mi, ui = int(it.get("message")), int(it.get("member"))
            except (TypeError, ValueError, AttributeError):
                continue
            amount = str(it.get("amount") or "").strip()
            if 0 < mi <= len(messages) and 0 < ui <= len(members) and amount:
                out.append({"message": messages[mi - 1], "member": members[ui - 1],
                            "amount": amount[:60], "reason": str(it.get("reason") or "").strip()[:120]})
        return announced, out
    raise RuntimeError(f"模型输出不合格（已重试一次）：{err}")


# ---------- 发出去的文字 ----------

def _local(stamp: str) -> str:
    """库里的北京时间 → 当地时间 'MM-DD HH:MM'（发给同学的文字一律用当地时间）。"""
    return (datetime.fromisoformat(stamp) - _shift()).strftime("%m-%d %H:%M")


def _item(r) -> str:
    return f"{r['amount']}（{r['reason']}）" if r["reason"] else r["amount"]


def reminder_text(rows) -> str:
    """同一个人这次到点的所有惩罚合成一条私信；每项附原消息，认错了一眼能看出来。"""
    lines = ["【自动提醒】你有还没确认完成的惩罚："]
    for msg_id in dict.fromkeys(r["msg_id"] for r in rows):
        same = [r for r in rows if r["msg_id"] == msg_id]
        lines.append(f"- {same[0]['issuer'] or '委员'} 在 {_local(same[0]['issued_at'])} 记的：{'、'.join(_item(r) for r in same)}")
        lines.append(f"  原消息：「{same[0]['msg_text'][:120]}」")
    lines.append(f"做完后请在群里那条消息下面回「{DONE_EMOJI}」表情；{ESCALATE_AT} 前没回的，会在群里 @ 你。")
    return "\n".join(lines)


def escalation_text(rows) -> str:
    per = {}
    for r in rows:
        per.setdefault(r["member_open_id"], []).append(r["amount"])
    items = "；".join(f"<@{oid}> {'、'.join(amounts)}" for oid, amounts in per.items())
    return f"【自动提醒】这条消息里的惩罚还没有回「{DONE_EMOJI}」确认完成：{items}。做完请在原消息下回「{DONE_EMOJI}」。"


def report_text(conn, start: datetime, end: datetime) -> str:
    fmt = lambda d: (d - _shift()).strftime("%m-%d %H:%M")
    lines = [f"【惩罚日报】{fmt(start)} – {fmt(end)}（当地时间）"]
    if ISSUERS:
        posted = {r["issuer"] for r in conn.execute(
            "SELECT issuer FROM punish_announcements WHERE group_id = ? AND issued_at >= ? AND issued_at < ?",
            (GROUP, _stamp(start), _stamp(end)))}
        missing = [x for x in ISSUERS if x not in posted]
        lines.append("没有公布惩罚的委员：" + ("、".join(missing) if missing else "无（都公布了）"))
    new = conn.execute("SELECT * FROM punishments WHERE group_id = ? AND issued_at >= ? AND issued_at < ? ORDER BY issued_at",
                       (GROUP, _stamp(start), _stamp(end))).fetchall()
    lines.append(f"识别到的惩罚 {len(new)} 条（今早已私信提醒，原消息附在提醒里，认错了请告诉站长）：" if new else "识别到的惩罚：无")
    lines += [f"- {r['member_name']} {_item(r)} · {r['issuer']} {_local(r['issued_at'])}" for r in new]
    undone = conn.execute(
        "SELECT * FROM punishments WHERE group_id = ? AND done_at IS NULL AND escalated_at IS NOT NULL AND issued_at > ?",
        (GROUP, _stamp(end - timedelta(days=TRACK_DAYS)))).fetchall()
    if undone:
        lines.append(f"之前被 @ 过、至今没回「{DONE_EMOJI}」的：" + "、".join(f"{r['member_name']} {r['amount']}" for r in undone))
    return "\n".join(lines)


# ---------- 一轮 ----------

def due(conn) -> bool:
    """有没有到点要做的事（提醒、群里 @、日报）。worker 每 15 秒查一次，到点就跑一轮，保证准时。"""
    if not GROUP:
        return False
    ensure_tables(conn)
    now = _stamp(_now())
    if conn.execute(
            "SELECT 1 FROM punishments WHERE group_id = ? AND done_at IS NULL AND "
            "((reminded_at IS NULL AND remind_at <= ?) OR (escalated_at IS NULL AND escalate_at <= ?)) LIMIT 1",
            (GROUP, now, now)).fetchone():
        return True
    if not REPORT_TO:
        return False
    win = report_window(_now())
    last = conn.execute("SELECT value FROM settings WHERE key = ?", (f"pn_report:{GROUP}",)).fetchone()
    return bool(win and last and last[0] < _stamp(win[1]))


def _say(label: str, send, text: str) -> bool:
    """真发或演练。发失败返回 False（下一轮重试）。"""
    if not SEND:
        print(f"[punish] 演练（没有真的发）{label}：{text}", flush=True)
        return True
    try:
        send()
        return True
    except DwsError as e:
        print(f"[punish] {label} 失败，下一轮重试：{e}", flush=True)
        return False


def run(dws: Dws, conn, get_setting, set_setting) -> dict:
    """一轮：读新消息记惩罚 → 按「加一」标完成 → 到点私信提醒 → 到点群里 @ → 日报。返回统计。"""
    stats = {"new": 0, "done": 0, "reminded": 0, "escalated": 0, "report": False, "send": SEND}
    if not GROUP:
        return stats
    ensure_tables(conn)
    now = _now()
    key = f"pn_cursor:{GROUP}"
    cursor = get_setting(conn, key, "")
    cursor_ms = _ms(cursor.replace("T", " ")) if cursor else int((now - timedelta(hours=FIRST_READ_HOURS)).replace(tzinfo=CN).timestamp() * 1000)
    oldest_open = conn.execute(
        "SELECT MIN(issued_at) FROM punishments WHERE group_id = ? AND done_at IS NULL AND issued_at > ?",
        (GROUP, _stamp(now - timedelta(days=TRACK_DAYS)))).fetchone()[0]
    start_ms = min(cursor_ms, _ms(oldest_open.replace("T", " ")) if oldest_open else cursor_ms) - 60_000
    messages = sorted(dws.read_group_raw(GROUP, datetime.fromtimestamp(start_ms / 1000, CN).isoformat()),
                      key=lambda m: _ms(m.get("createTime")))
    members = None

    # 1. 新消息：有名单就看名单上委员的全部消息（才能知道谁公布了），没名单只看带 @ 的
    fresh = [m for m in messages if _ms(m.get("createTime")) > cursor_ms]
    candidates = [m for m in fresh if issuer_of(m)] if ISSUERS else [m for m in fresh if "@" in _text(m)]
    announced, items, failed = [], [], False
    if candidates:
        members = dws.group_members(GROUP)
        recent = conn.execute("SELECT issued_at, member_name, amount, reason FROM punishments WHERE group_id = ? AND issued_at > ? "
                              "ORDER BY issued_at", (GROUP, _stamp(now - timedelta(hours=24)))).fetchall()
        try:
            announced, items = extract(candidates, members, recent)
        except Exception as e:  # 识别失败只跳过这一步（游标不动、下一轮重来），不耽误后面准点的提醒和日报
            failed = True
            stats["error"] = f"识别失败，下一轮重试：{str(e)[:150]}"
            print(f"[punish] {stats['error']}", flush=True)
        for m in announced:
            conn.execute("INSERT OR IGNORE INTO punish_announcements (msg_id, group_id, issuer, issued_at) VALUES (?, ?, ?, ?)",
                         (_msg_id(m), GROUP, issuer_of(m) or _sender(m), _stamp(datetime.fromtimestamp(_ms(m.get("createTime")) / 1000, CN).replace(tzinfo=None))))
        for it in items:
            m, u = it["message"], it["member"]
            issued = datetime.fromtimestamp(_ms(m.get("createTime")) / 1000, CN).replace(tzinfo=None)
            names = member_names(u)
            remind = remind_time(issued)
            cur = conn.execute(
                "INSERT OR IGNORE INTO punishments (group_id, msg_id, msg_text, issuer, issued_at, member_open_id, member_name, "
                "member_names, amount, reason, remind_at, escalate_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (GROUP, _msg_id(m), _text(m)[:1000], issuer_of(m) or _sender(m), _stamp(issued), u["openDingtalkId"], names[0] if names else "?",
                 json.dumps(names, ensure_ascii=False), it["amount"], it["reason"], _stamp(remind), _stamp(escalate_time(remind)), _stamp(now)))
            stats["new"] += cur.rowcount
    if fresh and not failed:
        set_setting(conn, key, _stamp(datetime.fromtimestamp(max(_ms(m.get("createTime")) for m in fresh) / 1000, CN)))
    conn.commit()

    # 2. 本人在原消息下回了「加一」→ 做完了
    by_id = {_msg_id(m): m for m in messages}
    for row in conn.execute("SELECT * FROM punishments WHERE group_id = ? AND done_at IS NULL", (GROUP,)).fetchall():
        m = by_id.get(row["msg_id"])
        if m and done_names(m) & set(json.loads(row["member_names"])):
            conn.execute("UPDATE punishments SET done_at = ? WHERE id = ?", (_stamp(now), row["id"]))
            stats["done"] += 1
    conn.commit()
    recent_cut = _stamp(now - timedelta(days=TRACK_DAYS))

    # 3. 到点还没做完的，私信提醒一次（同一个人合成一条）
    due_rows = conn.execute("SELECT * FROM punishments WHERE group_id = ? AND done_at IS NULL AND reminded_at IS NULL "
                            "AND remind_at <= ? AND issued_at > ? ORDER BY issued_at, id", (GROUP, _stamp(now), recent_cut)).fetchall()
    for oid in dict.fromkeys(r["member_open_id"] for r in due_rows):
        rows = [r for r in due_rows if r["member_open_id"] == oid]
        text = reminder_text(rows)
        if _say(f"私信 {rows[0]['member_name']}", lambda: dws.send_dm_open_id(oid, text), text):
            conn.executemany("UPDATE punishments SET reminded_at = ? WHERE id = ?", [(_stamp(now), r["id"]) for r in rows])
            conn.commit()
            stats["reminded"] += len(rows)

    # 4. 到点还没回「加一」的，在群里回复原消息并 @ 本人（同一条原消息的人合成一条）
    late = conn.execute("SELECT * FROM punishments WHERE group_id = ? AND done_at IS NULL AND escalated_at IS NULL "
                        "AND escalate_at <= ? AND issued_at > ? ORDER BY msg_id, id", (GROUP, _stamp(now), recent_cut)).fetchall()
    for msg_id in dict.fromkeys(r["msg_id"] for r in late):
        rows = [r for r in late if r["msg_id"] == msg_id]
        text = escalation_text(rows)
        ids = sorted({r["member_open_id"] for r in rows})
        if _say("群里 @ " + "、".join(r["member_name"] for r in rows),
                lambda: dws.reply_group_message(GROUP, msg_id, text, ids), text):
            conn.executemany("UPDATE punishments SET escalated_at = ? WHERE id = ?", [(_stamp(now), r["id"]) for r in rows])
            conn.commit()
            stats["escalated"] += len(rows)

    # 5. 每天第一次提醒的时间，私信站长一份日报
    win = report_window(now)
    rkey = f"pn_report:{GROUP}"
    if REPORT_TO and not get_setting(conn, rkey, ""):
        # 第一次运行：不补发上线之前的日报，从下一个提醒时间开始
        set_setting(conn, rkey, _stamp(win[1] if win else _at(now - _shift(), REMIND_AT) - timedelta(days=1)))
        conn.commit()
    if win and REPORT_TO and get_setting(conn, rkey, "") < _stamp(win[1]):
        members = members or dws.group_members(GROUP)
        to = next((u for u in members if REPORT_TO in member_names(u)), None)
        text = report_text(conn, *win)
        if not SEND:
            text += "\n（演练模式：给同学的私信和群里 @ 都还没有真的发出，只给你发这份日报。）"
        if not to:
            print(f"[punish] 群里找不到日报收件人「{REPORT_TO}」", flush=True)
        else:
            try:  # 日报只发给站长，演练模式下也发：用它来核对识别得对不对
                dws.send_dm_open_id(to["openDingtalkId"], text)
                set_setting(conn, rkey, _stamp(win[1]))
                conn.commit()
                stats["report"] = True
            except DwsError as e:
                print(f"[punish] 日报发送失败，下一轮重试：{e}", flush=True)
    stats["open"] = conn.execute("SELECT COUNT(*) FROM punishments WHERE group_id = ? AND done_at IS NULL", (GROUP,)).fetchone()[0]
    return stats
