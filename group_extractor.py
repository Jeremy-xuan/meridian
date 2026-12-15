"""从一个钉钉群的一段聊天里提取班级 DDL（钉钉 worker 用）。

把一段聊天（新消息 + 之前的上下文）整段交给模型，让它按一条原则判断：
"这是在告诉群里所有人在某个时间之前做一件具体的事吗？"
任务和截止时间可以分在几条消息里（先发任务、后补截止），模型自己把上下文对上。

代码只做机械活（解析 JSON、规范时间格式、推进游标），不拿规则去二次否定模型的判断；
模型输出不合格时让它重来一次，仍不合格就保留消息未读、下一轮重试，不能当成"没有 DDL"。
"""
from __future__ import annotations

import json
import os
import re
import urllib.request
from datetime import datetime, timedelta, timezone

CN = timezone(timedelta(hours=8))

MODEL = os.environ.get("DINGTALK_AI_MODEL", "ddl-extractor")

PROMPT = """你在帮一个班级从钉钉群的聊天里整理 DDL。判断标准只有一条：

**这是不是在告诉群里所有人——在某个时间之前要完成一件具体的事，或者在某个时间要参加一件具体的事？**

是就提取；不是就不要提取。不论是什么群（学习群、采购群、日记群都算）。只对某一个人说的话、闲聊、感想、没有明确截止或时间的通知，不算。拿不准就不要提取，不要编。
同一件事可能分散在几条消息里（比如先发任务、后补截止时间；或者先说"今晚截止"、前面才说什么事），请对照上下文；相对时间（"今晚""明天""周五"）按那条消息的发送时间换算。
标了（新）的是这次刚收到的消息，其余是之前的聊天，只用来理解上下文；只提取在（新）消息里出现的事。同一件事只输出一次。

现在是 {now}（北京时间）。可选 channel：{channels}，拿不准就填"全体通用"。

聊天记录：
{transcript}

只输出一个 JSON 数组，没有就输出 []，不要输出其他文字。每个元素：
{{"title": "不超过 36 个字，写清楚要做什么", "due_at": "YYYY-MM-DDTHH:MM", "start_at": null 或 "YYYY-MM-DDTHH:MM"（只有考试、讲座这类有起止时间的才填，due_at 填结束时间）, "channel": "从可选 channel 里选", "description": "保留关键要求，比如交到哪里、格式、金额", "evidence": [依据的消息编号], "reason": "一句话说明为什么算 DDL"}}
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


def extract(messages, new_ids: set[str], channels: list[str], now: datetime) -> list[dict]:
    """返回模型提取出的事项。

    模型调用失败、输出解析不了或时间字段完全不能用时抛异常——调用方据此不推进游标，下一轮重试。
    模型说不算（[]）就返回 []，照常推进游标。
    """
    if not messages or not new_ids:
        return []
    prompt = PROMPT.format(now=now.strftime("%Y-%m-%d %H:%M（%a）"), channels="、".join(channels),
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
        return [it for it in out if it["due_at"] > cutoff]
    raise RuntimeError(f"模型输出不合格（已重试一次）：{err}")


def _as_float(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None
