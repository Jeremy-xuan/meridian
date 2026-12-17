"""惩罚提醒（钉钉 worker 的一个步骤）：盯一个群，有人被 @ 并写明了惩罚数量，就记一笔，
到设定的时间私信提醒本人；本人在那条消息下面回任意表情，就算做完了。

- 哪个群：DINGTALK_PUNISH_GROUP（openConversationId）；不设就整个功能关闭。
- 谁记的才算：DINGTALK_PUNISH_ISSUERS（逗号分隔的发送人名字）；不设就群里谁发的都算。
- 几点提醒：DINGTALK_PUNISH_REMIND_AT（北京时间 HH:MM，默认 21:00）。在这个时间之前记的当天提醒，之后记的第二天提醒。
- 真的发私信：DINGTALK_PUNISH_SEND=1。默认 0 = 演练：照常识别、记录、判断完成，但只写日志，不发私信。
- 没做完怎么办（再提醒、上报）还没定，现在只提醒一次。

识别交给模型：给它群成员名单和消息，让它说"哪条消息、给哪位成员、记了什么惩罚"。
是否完成只看表情回复里有没有本人（按群里显示的名字比对，这是身份核对，不是语义判断）。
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
ISSUERS = {x.strip() for x in os.environ.get("DINGTALK_PUNISH_ISSUERS", "").split(",") if x.strip()}
REMIND_AT = os.environ.get("DINGTALK_PUNISH_REMIND_AT", "21:00").strip()
SEND = os.environ.get("DINGTALK_PUNISH_SEND", "0").strip() == "1"
FIRST_READ_HOURS = 24
TRACK_DAYS = 7  # 超过 7 天还没回表情的，不再去查（处理办法待定）

PROMPT = """你在帮一个班级整理群里给**具体某个人**记的「惩罚」（比如"@某人 60个波比""跑步3公里"）。

群成员名单（编号：群里显示的名字 / 其他名字 / 钉钉号）：
{roster}

群消息（编号、时间、发送人、正文；"引用："后面是这条消息回复的原消息）：
{transcript}

找出**明确给某位成员记了惩罚、并写明了内容和数量**的地方，每人每项输出一条：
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

只输出一个 JSON 数组，没有就输出 []，不要输出其他文字。每个元素：
{{"message": 消息编号, "member": 成员编号, "amount": "惩罚内容和数量，如 60个波比", "reason": "一句话原因，如 非厨房未打扫"}}
"""


def ensure_table(conn) -> None:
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
    conn.commit()


def _now() -> datetime:
    return datetime.now(CN).replace(tzinfo=None)


def _stamp(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%dT%H:%M:%S")


def remind_time(issued: datetime) -> datetime:
    """设定时间之前记的当天提醒，之后记的第二天提醒。"""
    h, m = (int(x) for x in REMIND_AT.split(":"))
    at = issued.replace(hour=h, minute=m, second=0, microsecond=0)
    return at if issued < at else at + timedelta(days=1)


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


def reacted_names(m: dict) -> set[str]:
    out = set()
    for d in ((m.get("reactions") or {}).get("details") or []):
        for name in d.get("replyUsers") or []:
            if isinstance(name, str):
                out.add(name.strip())
    return out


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


def extract(messages: list[dict], members: list[dict], existing: list | None = None) -> list[dict]:
    """返回 [{message, member, amount, reason}]（编号已换成消息和成员对象）。解析不了就让模型重来一次，仍不行抛错。"""
    prompt, err = build_prompt(messages, members, existing), ""
    for _ in range(2):
        raw = call_model(prompt + (f"\n\n上一次的输出有问题（{err}）。请重新输出，只输出一个 JSON 数组。" if err else ""))
        try:
            items = _parse_array(raw)
        except Exception as e:
            err = f"不是合法的 JSON 数组：{e}"
            continue
        out = []
        for it in items:
            try:
                mi, ui = int(it.get("message")), int(it.get("member"))
            except (TypeError, ValueError, AttributeError):
                continue
            amount = str(it.get("amount") or "").strip()
            if 0 < mi <= len(messages) and 0 < ui <= len(members) and amount:
                out.append({"message": messages[mi - 1], "member": members[ui - 1],
                            "amount": amount[:60], "reason": str(it.get("reason") or "").strip()[:120]})
        return out
    raise RuntimeError(f"模型输出不合格（已重试一次）：{err}")


def reminder_text(row) -> str:
    when = row["issued_at"][5:16].replace("T", " ")
    reason = f"（{row['reason']}）" if row["reason"] else ""
    return (f"【自动提醒】{row['issuer'] or '班委'} 在 {when} 的群消息里给你记了：{row['amount']}{reason}。\n"
            f"原消息：「{row['msg_text'][:120]}」\n"
            f"做完后请在群里那条消息下面回一个表情，系统看到表情就记为完成。")


def run(dws: Dws, conn, get_setting, set_setting) -> dict:
    """一轮：读新消息记惩罚 → 按表情回复标完成 → 到点的发提醒。返回统计。"""
    stats = {"new": 0, "done": 0, "reminded": 0, "send": SEND}
    if not GROUP:
        return stats
    ensure_table(conn)
    now = _now()
    key = f"pn_cursor:{GROUP}"
    cursor = get_setting(conn, key, "")
    cursor_ms = _ms(cursor.replace("T", " ")) if cursor else int((now - timedelta(hours=FIRST_READ_HOURS)).replace(tzinfo=CN).timestamp() * 1000)
    oldest_open = conn.execute(
        "SELECT MIN(issued_at) FROM punishments WHERE group_id = ? AND done_at IS NULL AND issued_at > ?",
        (GROUP, _stamp(now - timedelta(days=TRACK_DAYS)))).fetchone()[0]
    start_ms = min(cursor_ms, _ms(oldest_open.replace("T", " ")) if oldest_open else cursor_ms) - 60_000
    start_iso = datetime.fromtimestamp(start_ms / 1000, CN).isoformat()
    messages = sorted(dws.read_group_raw(GROUP, start_iso), key=lambda m: _ms(m.get("createTime")))

    # 1. 新消息里找惩罚：只有带 @ 的消息才可能给某人记惩罚，其余不送模型
    fresh = [m for m in messages if _ms(m.get("createTime")) > cursor_ms]
    candidates = [m for m in fresh if "@" in _text(m) and (not ISSUERS or _sender(m) in ISSUERS)]
    if candidates:
        members = dws.group_members(GROUP)
        recent = conn.execute("SELECT issued_at, member_name, amount, reason FROM punishments WHERE group_id = ? AND issued_at > ? "
                              "ORDER BY issued_at", (GROUP, _stamp(now - timedelta(hours=24)))).fetchall()
        for it in extract(candidates, members, recent):
            m, u = it["message"], it["member"]
            issued = datetime.fromtimestamp(_ms(m.get("createTime")) / 1000, CN).replace(tzinfo=None)
            names = member_names(u)
            cur = conn.execute(
                "INSERT OR IGNORE INTO punishments (group_id, msg_id, msg_text, issuer, issued_at, member_open_id, member_name, "
                "member_names, amount, reason, remind_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (GROUP, str(m.get("messageId") or m.get("openMessageId") or ""), _text(m)[:1000], _sender(m), _stamp(issued),
                 u["openDingtalkId"], names[0] if names else "?", json.dumps(names, ensure_ascii=False),
                 it["amount"], it["reason"], _stamp(remind_time(issued)), _stamp(now)))
            stats["new"] += cur.rowcount
    if fresh:
        set_setting(conn, key, _stamp(datetime.fromtimestamp(max(_ms(m.get("createTime")) for m in fresh) / 1000, CN)))
    conn.commit()

    # 2. 表情回复里有本人 → 做完了
    by_id = {str(m.get("messageId") or m.get("openMessageId") or ""): m for m in messages}
    for row in conn.execute("SELECT * FROM punishments WHERE group_id = ? AND done_at IS NULL", (GROUP,)).fetchall():
        m = by_id.get(row["msg_id"])
        if m and reacted_names(m) & set(json.loads(row["member_names"])):
            conn.execute("UPDATE punishments SET done_at = ? WHERE id = ?", (_stamp(now), row["id"]))
            stats["done"] += 1
    conn.commit()

    # 3. 到点还没做完的，提醒一次（演练模式只写日志）
    due = conn.execute(
        "SELECT * FROM punishments WHERE group_id = ? AND done_at IS NULL AND reminded_at IS NULL AND remind_at <= ? AND issued_at > ?",
        (GROUP, _stamp(now), _stamp(now - timedelta(days=TRACK_DAYS)))).fetchall()
    for row in due:
        text = reminder_text(row)
        if SEND:
            try:
                dws.send_dm_open_id(row["member_open_id"], text)
            except DwsError as e:
                print(f"[punish] 提醒 {row['member_name']} 失败，下一轮重试：{e}", flush=True)
                continue
        else:
            print(f"[punish] 演练（没有真的发）：本该私信 {row['member_name']}：{text}", flush=True)
        conn.execute("UPDATE punishments SET reminded_at = ? WHERE id = ?", (_stamp(now), row["id"]))
        conn.commit()
        stats["reminded"] += 1
    stats["open"] = conn.execute("SELECT COUNT(*) FROM punishments WHERE group_id = ? AND done_at IS NULL", (GROUP,)).fetchone()[0]
    return stats
