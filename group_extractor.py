"""从一个钉钉群的一段聊天里提取班级「待办」（钉钉 worker 用）。

把一段聊天（新消息 + 之前的上下文）整段交给模型，按下面这条标准判断：
**面向全群成员或一个明确的学习/任务群体、需要在某个截止时间前完成/提交/报名/缴费/办理的具体事项。**
当天的上课、集合、运动、讨论、出勤报备、一次性活动/考试/讲座等日程不算待办，不提取。
任务和截止时间可以分在几条消息里（先发任务、后补截止），模型自己把上下文对上。

代码只做机械活（解析 JSON、规范时间格式、丢弃已过期的、推进游标），不拿规则去二次否定模型的判断；
模型输出不合格时让它重来一次，仍不合格就保留消息未读、下一轮重试，不能当成"没有待办"。
"""
from __future__ import annotations

import json
import os
import re
import urllib.request
from datetime import datetime, timedelta, timezone

CN = timezone(timedelta(hours=8))

MODEL = os.environ.get("DINGTALK_AI_MODEL", "ddl-extractor")

PROMPT = """你在帮一个班级从钉钉群的聊天里整理「待办」（截止前要交付或办理的事）。

**只提取同时满足下面三条的事**：
(a) 对象是**全班/所在群全体成员**，或一个明确的班级课程/学习群体（例如"参加战国策课程的同学"）；@所有人 只是老师的广播习惯，要看**动作是谁去做**。
(b) 动作是**交付或办理**：写/提交/交/报名/填表/接龙/缴费/转账/补交材料/登记/办理。
(c) 有**明确或可换算的截止时间**（今天内、今晚、明天、周X、某日某时、X点前）：
    "今天/今晚/今天内" = 发送日 23:59；"明天" = 次日 23:59；"周X" = 发送日之后最近的那个周X（当天就是周X且没说"下周"则取当天）23:59。
    **例外**：班主任布置的固定/重复提交类作业（如"从这周开始周二四六写与神对话日记"），即使没写"截止"，也按**当前时间之后最近一个应交日（含今天）**的 23:59 建一条（只建下一次的，不要一次列完未来所有日期）。

**下面这些一律不算待办，不要提取**：
- 只"在某个时间到场参加"的事：上课、集合、讨论、运动、社团活动、开会、讲座、考试/模考、面试、谈话、聚餐、看视频——无论谁发的、是否 @所有人、是否带时间地点；
- 出勤/请假/迟到/去向/卫生扣罚/手机使用等个人报备；名单、图片、链接、喜讯、规则说明；
- 只对个别人或部分人说的（@某一个人、点名催交、只给班委/委员/某个寝室/管理账号的同学的任务）；但**面向全体的报名、接龙、补交**，即使写着"有需求的同学""有需要的同学""愿意做的同学""直接表情接龙/私信我都可以"，只要给出了截止时间（如"今晚内截止"），就算，不要因为"自愿/条件性/只是补一下"而漏掉；没有截止的不算；
- 闲聊、感想、批评、纯通知、没有明确截止或说不清的事；学生交上来的日记/文件/图片本身不算待办。

例子（只看判断，不要照抄）：
- 算：「@所有人 周六写一篇有行动体悟的总结」——全班写作作业。
- 算：「昨天参加战国策课程的同学，今天要写一下课后总结，提交到文件夹」——面向明确的课程学员群体，有提交动作和当天截止，算。
- 算：「@所有人 昨天没看到采购消息的现在补一下还来得及…有需求直接表情接龙/私信我都可以」+「今晚内截止」——面向全体的补交/接龙，条件性、自愿但有明确截止，算。
- 算：「@所有人 上周包子馒头/上次采购的价格，大家今天内转给我」——班务，今天内转账，算。
- 算：「@所有人 从这周开始，周二四六写与神对话日记」——固定提交类作业，按最近应交日 23:59 建一条。
- 不算：「下午4:30参加运动」「9:15到教室集合」「9:30-11:00 小教室上课（或去寝室）」——当天安排/集合/上课。
- 不算：「托福模考练习 15:00~16:30」「14:40-16:00 在318上课，带电脑手机iPad」——个人日程/上课，没有交付动作。
- 不算：「上午9:10到教室讨论商业中心被警察问询及应对」——集合讨论日程。
- 不算：「今天之内请运动委员统计一下运动分组」——只对班委一人；「未交50的同学明天补」——点名催缴；「决定做的同学在下面 +1」——自愿且无截止。
- 不算：出勤报备（报备自己离开教室的理由）、考试、讲座、聚会等一次性活动；"收到""好的"等闲聊；没有截止时间的通知。

同一件事可能分散在几条消息里（先发任务、后补截止；或先说"今晚截止"、前面才说什么事），请对照上下文；"今晚内截止"只归给紧邻的那件事。同一个人同一天发了几件事（比如先催转款，后来又发一条"昨天没看到采购消息的现在补一下…有需求直接表情接龙"并说"今晚内截止"），要**分别输出多条**，不要合并、不要只提第一条、不要互相借用截止。
标了（新）的是这次刚收到的消息，其余是之前的聊天，只用来理解上下文；只提取在（新）消息里出现的事。同一件事只输出一次。
拿不准就不要提取，宁缺毋滥，不要编。

**班级里已经有下面这些还没截止的待办**（编号、截止时间、标题）。（新）消息说的如果是其中某一件——催交、再提醒一次、补充要求、转发、换个说法、只是标题措辞不同——**不要再输出**，它已经在了。
只有真正的另一件事才输出；同一类作业的**下一次**（比如下一个应交日的日记）截止不同，算另一件。
{existing}

现在是 {now}（北京时间）。这批消息来自钉钉群：{group_name}。可选 channel：{channels}，拿不准就填"全体通用"。

聊天记录：
{transcript}

只输出一个 JSON 数组，没有就输出 []，不要输出其他文字。每个元素：
{{"title": "不超过 36 个字，写清楚要做什么", "due_at": "YYYY-MM-DDTHH:MM", "channel": "从可选 channel 里选", "description": "保留关键要求，比如交到哪里、格式、金额", "evidence": [依据的消息编号], "reason": "一句话说明为什么算待办（面向谁、要做什么、截止时间）"}}
"""

_STAMP_RE = re.compile(
    r"^\s*(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?"
    r"(?:[T\s]+(\d{1,2})[:：](\d{2})(?:[:：](\d{2}))?)?\s*$"
)


def to_stamp(value) -> str | None:
    """把模型/人工给出的时间规范成北京时间 'YYYY-MM-DDTHH:MM'；只有日期就取当天 23:59。认不出就返回 None。"""
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%dT%H:%M")
    m = _STAMP_RE.match(str(value or ""))
    if not m:
        return None
    y, mo, d = (int(x) for x in m.group(1, 2, 3))
    h, mi = (int(x) for x in m.group(4, 5)) if m.group(4) is not None else (23, 59)
    try:
        return datetime(y, mo, d, h, mi).strftime("%Y-%m-%dT%H:%M")
    except ValueError:
        return None


def build_transcript(messages, new_ids: set[str]) -> str:
    lines = []
    for i, m in enumerate(messages, 1):
        when = datetime.fromtimestamp(m.created_ms / 1000, CN).strftime("%m-%d %H:%M") if m.created_ms else "--"
        tag = "（新）" if m.msg_id in new_ids else ""
        text = re.sub(r"\s+", " ", m.text or "").strip()[:800]
        lines.append(f"[{i}] {when} {m.sender_name}{tag}：{text}")
    return "\n".join(lines)


def call_model(prompt: str) -> str:
    base = os.environ["OPENAI_BASE_URL"].rstrip("/")
    # 2026-12-14 实测：DeepSeek 的思考模式默认会把 token 全花在思考上、正文为空；
    # 思考强度设成 low 后 3–26 秒就能给出回答，同一个群两次结果一致。
    # 上限留到 12000：真被截断时按"没回答"处理，不推进游标，下一轮重试。
    body = json.dumps({"model": MODEL, "temperature": 0.1, "max_tokens": 12000, "reasoning_effort": "low",
                       "messages": [{"role": "user", "content": prompt}]}, ensure_ascii=False).encode()
    req = urllib.request.Request(f"{base}/chat/completions", data=body, method="POST", headers={
        "Authorization": f"Bearer {os.environ['OPENAI_API_KEY']}", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=300) as r:
        choice = json.loads(r.read())["choices"][0]
    content = (choice.get("message") or {}).get("content") or ""
    if choice.get("finish_reason") == "length" or not content.strip():
        # 截断或空回复不能当成"没有 DDL"，否则这批消息会被标成已读、永远漏掉
        raise RuntimeError(f"模型没有给出完整回答（finish_reason={choice.get('finish_reason')}）")
    return content


def _parse_array(raw: str) -> list:
    s = (raw or "").strip()
    if not s:
        raise ValueError("空回答")
    s = re.sub(r"^\s*```(?:json)?\s*", "", s)
    s = re.sub(r"\s*```\s*$", "", s)
    try:
        obj = json.loads(s)
    except json.JSONDecodeError:
        a, b = s.find("["), s.rfind("]")
        if a < 0 or b <= a:
            raise ValueError("不是 JSON")
        obj = json.loads(s[a:b + 1])
    if not isinstance(obj, list):
        raise ValueError("不是 JSON 数组")
    return obj


def build_existing(existing: list[dict] | None) -> str:
    """把还没截止的班级待办列给模型，由模型判断新消息是不是其中某件事（去重交给模型，不用字符串规则）。"""
    lines = [f"[#{t['id']}] {str(t['due_at'])[:16].replace('T', ' ')} {t['title']}" for t in existing or []]
    return "\n".join(lines) if lines else "（目前没有）"


def extract(messages, new_ids: set[str], channels: list[str], now: datetime,
            stats: dict | None = None, group_name: str = "", existing: list[dict] | None = None) -> list[dict]:
    """返回模型提取出的事项。

    existing 是班级里还没截止的待办（id、title、due_at），放进提示词让模型判断是否重复。
    模型调用失败、输出解析不了或时间字段完全不能用时抛异常——调用方据此不推进游标，下一轮重试。
    模型说不算（[]）就返回 []，照常推进游标。
    传入 stats 时会写入 extracted（模型给出几条）和 expired（因截止时间已过被丢弃几条）计数，
    供 worker 记到状态 JSON / dingtalk_logs 里排查误判。
    """
    if not messages or not new_ids:
        if stats is not None:
            stats.update(extracted=0, expired=0)
        return []
    prompt = PROMPT.format(now=now.strftime("%Y-%m-%d %H:%M（%a）"), channels="、".join(channels),
                           group_name=group_name or "（未提供群名）", existing=build_existing(existing),
                           transcript=build_transcript(messages, new_ids))
    err = ""
    for _ in range(2):  # 输出不合格时让模型自己修一次；仍不行就让调用方下一轮重来
        note = f"\n\n上一次的输出有问题（{err}）。请重新输出，只输出一个 JSON 数组。" if err else ""
        raw = call_model(prompt + note)
        try:
            items = _parse_array(raw)
        except Exception as e:
            err = f"输出不是合法的 JSON 数组：{e}"
            continue
        out, bad = [], ""
        for it in items:
            if not isinstance(it, dict):
                continue
            title = str(it.get("title") or "").strip()[:100]
            due = to_stamp(it.get("due_at"))
            if not title:
                bad = "有元素缺少 title"
                break
            if not due:
                bad = f"due_at 不是 YYYY-MM-DDTHH:MM：{it.get('due_at')!r}"
                break
            start = to_stamp(it.get("start_at")) if it.get("start_at") else None
            if start and start >= due:
                start = None
            evidence = set()
            for x in it.get("evidence") or []:
                try:
                    evidence.add(int(x))
                except (TypeError, ValueError):
                    pass
            evidence = {i for i in evidence if 0 < i <= len(messages)}
            channel = str(it.get("channel") or "全体通用")
            senders = sorted({messages[i - 1].sender_name for i in evidence})
            quotes = "\n".join(f"「{messages[i - 1].text.strip()[:300]}」" for i in sorted(evidence))
            out.append({
                "title": title,
                "due_at": due,
                "start_at": start,
                "channel": channel if channel in channels else "全体通用",
                "description": f"【来自钉钉群 · {'、'.join(senders)}】\n{str(it.get('description') or '').strip()}\n\n原消息：\n{quotes}"[:3000],
                "confidence": _as_float(it.get("confidence")),
                "reason": str(it.get("reason") or "")[:200],
            })
        if bad:
            err = bad
            continue
        # 已经过了的时间不再生成提醒（这是产品规则，不是对模型判断的复核）
        cutoff = now.strftime("%Y-%m-%dT%H:%M")
        kept = [it for it in out if it["due_at"] > cutoff]
        if stats is not None:
            stats.update(extracted=len(kept), expired=len(out) - len(kept))
        return kept
    raise RuntimeError(f"模型输出不合格（已重试一次）：{err}")


def _as_float(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None
