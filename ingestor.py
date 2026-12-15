"""
DingTalk group message -> structured DDL / Time-Range parser for Meridian.

Supports two engines with zero mandatory third-party dependencies:
1. Optional OpenAI-compatible LLM API (DeepSeek / Qwen / Gemini / OpenAI) when configured in Admin Studio.
2. Built-in Chinese natural-language rule parser (works 100% offline & free) that:
   - Splits multi-message DingTalk chat logs and filters out casual chatter ("收到", "好的", "1", etc.)
   - Distinguishes single-point DDL cutoffs vs. start-to-end time range blocks
   - Resolves Chinese relative dates & times ("本周五晚8点前", "明晚23:59", "周日下午2点到4点", "12月20日17:00")
   - Matches class subject channels and infers priority (high / medium / low)
   - Detects duplicates against existing class tasks
"""

from __future__ import annotations

import json
import re
import urllib.error
import urllib.request
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple


# Casual chatter that should never become a DDL
CHATTER_EXACT = {
    "收到", "收到！", "收到。", "好的", "好的！", "好", "好滴", "好哒", "嗯", "嗯嗯",
    "谢谢", "谢谢老师", "辛苦老师", "明白", "了解了", "了解", "ok", "okay", "1", "+1",
    "哈哈", "哈哈哈", "哈哈哈哈", "笑死", "牛", "冲", "可以", "没问题", "已交", "交了",
    "done", "thx", "thanks", "👍", "👌", "🙏",
}

TASK_CUE_RE = re.compile(
    r"(作业|提交|上交|截止|DDL|ddl|期限|考试|测验|模考|quiz|test|exam|lab|实验报告|报告|"
    r"文书|推荐信|Brag|核对|签字|报名|收集表|打卡|预习|复习|背诵|听写|默写|演讲|展示|PPT|ppt|"
    r"讲座|班会|会议|集合|排练|比赛|答辩|问卷|填表|填写|完成|带好|准备|互评|批注|初稿|终稿|定稿|自习|补课|答疑|练习|习题)",
    re.IGNORECASE,
)

TIME_CUE_RE = re.compile(
    r"(\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}|\d{1,2}月\d{1,2}[日号]?|\d{1,2}/\d{1,2}|"
    r"(今|明|后|大后)(天|日|晚|早|晨|午)|"
    r"(这|本|下)?(周|星期|礼拜)[一二三四五六日天末]|"
    r"\d{1,2}:\d{2}|\d{1,2}点|[一二两三四五六七八九十]{1,2}点|\d+\s*天后|月底|周末)"
)

HIGH_PRIO_RE = re.compile(
    r"(必交|全员|务必|一定|紧急|重要|最终|终稿|定稿|签字|正式考试|大考|报名截止|不得迟交|严禁逾期|高重要|高优|立刻|马上)",
    re.IGNORECASE,
)
LOW_PRIO_RE = re.compile(r"(可选|自愿|选做|建议|参考|拓展|兴趣|非强制|低重要)", re.IGNORECASE)

CHANNEL_HINTS: List[Tuple[str, Tuple[str, ...]]] = [
    ("AP微积分BC", ("微积分", "calculus", "calc", "积分", "导数", "级数", "泰勒", "bc")),
    ("AP物理C", ("物理", "physics", "电磁", "力学", "电路", "实验报告", "lab")),
    ("AP宏观经济", ("宏观", "经济", "econ", "美联储", "货币政策", "财政", "ad-as", "gdp", "通胀")),
    ("英语文学", ("英语", "英文", "文学", "哈姆雷特", "莎士比亚", "literature", "english", "阅读批注", "独白", "托福", "ielts", "sat")),
    ("美本申请", ("美本", "申请", "文书", "personal statement", "common app", "uc", "piq", "why us", "why major", "选校", "升学", "ed", "ea", "rd", "推荐信", "brag sheet")),
]

CN_NUM_MAP = {
    "零": 0, "〇": 0, "一": 1, "二": 2, "两": 2, "三": 3, "四": 4,
    "五": 5, "六": 6, "七": 7, "八": 8, "九": 9, "十": 10,
}

WEEKDAY_CN = {"一": 0, "二": 1, "三": 2, "四": 3, "五": 4, "六": 5, "日": 6, "天": 6, "末": 6}


def _cn_to_int(s: str) -> Optional[int]:
    s = s.strip()
    if s.isdigit():
        return int(s)
    if s in CN_NUM_MAP:
        return CN_NUM_MAP[s]
    if s.startswith("十") and len(s) == 2 and s[1] in CN_NUM_MAP:
        return 10 + CN_NUM_MAP[s[1]]
    if len(s) == 2 and s[1] == "十" and s[0] in CN_NUM_MAP:
        return CN_NUM_MAP[s[0]] * 10
    if len(s) == 3 and s[1] == "十" and s[0] in CN_NUM_MAP and s[2] in CN_NUM_MAP:
        return CN_NUM_MAP[s[0]] * 10 + CN_NUM_MAP[s[2]]
    return None


def _adjust_hour_by_period(hour: int, period: str) -> int:
    period = (period or "").strip()
    if period in ("下午", "午后", "傍晚") and 1 <= hour <= 11:
        return hour + 12
    if period in ("晚上", "晚", "夜里", "今晚", "明晚", "后晚") and 1 <= hour <= 11:
        return hour + 12
    if period in ("中午", "午间") and 1 <= hour <= 4:
        return hour + 12
    if period in ("凌晨", "半夜") and hour == 12:
        return 0
    return max(0, min(23, hour))


def _resolve_base_date(text: str, now: datetime) -> Tuple[Optional[datetime], str]:
    """Extract the most relevant target calendar date and any period hint."""
    today = now.replace(hour=0, minute=0, second=0, microsecond=0)

    # 1. Explicit YYYY-MM-DD or YYYY年M月D日
    m = re.search(r"(20\d{2})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})[日号]?", text)
    if m:
        try:
            return datetime(int(m.group(1)), int(m.group(2)), int(m.group(3))), ""
        except ValueError:
            pass

    # 2. M月D日 or M/D
    m = re.search(r"(?<!\d)(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?", text)
    if not m:
        m = re.search(r"(?<!\d)(\d{1,2})\s*/\s*(\d{1,2})(?!\d)", text)
    if m:
        mo, dy = int(m.group(1)), int(m.group(2))
        if 1 <= mo <= 12 and 1 <= dy <= 31:
            yr = today.year
            try:
                cand = datetime(yr, mo, dy)
                if (today - cand).days > 180:
                    cand = datetime(yr + 1, mo, dy)
                return cand, ""
            except ValueError:
                pass

    # 3. N天后
    m = re.search(r"(\d{1,2})\s*天后", text)
    if m:
        return today + timedelta(days=int(m.group(1))), ""

    # 4. 今天 / 明天 / 后天 / 大后天 / 今晚 / 明晚 / 后晚
    m = re.search(r"(大后|后|明|今)(天|日|晚|早|晨|午)?", text)
    if m and (m.group(2) or m.group(1) in ("明", "后", "大后")):
        offset = {"今": 0, "明": 1, "后": 2, "大后": 3}[m.group(1)]
        per = m.group(2) or ""
        return today + timedelta(days=offset), per

    # 5. (这|本|下)?(周|星期|礼拜)[一二三四五六日天末]
    m = re.search(r"(下下|下|这|本)?\s*(?:周|星期|礼拜)\s*([一二三四五六日天末])", text)
    if m:
        prefix = m.group(1) or ""
        target_wd = WEEKDAY_CN[m.group(2)]
        cur_wd = today.weekday()
        monday = today - timedelta(days=cur_wd)
        if prefix == "下":
            cand = monday + timedelta(days=7 + target_wd)
        elif prefix == "下下":
            cand = monday + timedelta(days=14 + target_wd)
        elif prefix in ("这", "本"):
            cand = monday + timedelta(days=target_wd)
        else:
            diff = (target_wd - cur_wd) % 7
            cand = today + timedelta(days=diff)
        return cand, ""

    return None, ""


def _parse_time_pair(text: str, base_date: datetime, date_period: str) -> Tuple[Optional[str], str]:
    """
    Returns (start_at_iso_or_none, due_at_iso) for a single message chunk.
    Detects both time ranges ("14:00-16:00", "下午2点到4点半") and single cutoffs ("晚8点前", "23:59").
    """
    # A. Explicit HH:MM - HH:MM range
    m = re.search(
        r"(上午|下午|晚上|晚|中午|凌晨)?\s*(\d{1,2})[:：](\d{2})\s*(?:[-~～至到—–]+)\s*(上午|下午|晚上|晚|中午|凌晨)?\s*(\d{1,2})[:：](\d{2})",
        text,
    )
    if m:
        p1, h1, m1, p2, h2, m2 = m.group(1) or date_period, int(m.group(2)), int(m.group(3)), m.group(4) or m.group(1) or date_period, int(m.group(5)), int(m.group(6))
        h1 = _adjust_hour_by_period(h1, p1)
        h2 = _adjust_hour_by_period(h2, p2)
        if h2 < h1 and h2 < 12:
            h2 = min(23, h2 + 12)
        s_dt = base_date.replace(hour=h1, minute=min(59, m1))
        e_dt = base_date.replace(hour=h2, minute=min(59, m2))
        if e_dt > s_dt:
            return s_dt.strftime("%Y-%m-%dT%H:%M"), e_dt.strftime("%Y-%m-%dT%H:%M")

    # B. Chinese "下午2点到4点半" / "19点-21点" range
    m = re.search(
        r"(上午|下午|晚上|晚|中午|凌晨)?\s*([0-2]?\d|[一二两三四五六七八九十]{1,2})\s*[点时](半|\d{1,2}分?)?\s*(?:[-~～至到—–]+)\s*(上午|下午|晚上|晚|中午|凌晨)?\s*([0-2]?\d|[一二两三四五六七八九十]{1,2})\s*[点时](半|\d{1,2}分?)?",
        text,
    )
    if m:
        p1 = m.group(1) or date_period
        p2 = m.group(4) or p1
        h1_raw = _cn_to_int(m.group(2))
        h2_raw = _cn_to_int(m.group(5))
        if h1_raw is not None and h2_raw is not None:
            m1 = 30 if m.group(3) == "半" else (int(re.sub(r"\D", "", m.group(3))) if m.group(3) else 0)
            m2 = 30 if m.group(6) == "半" else (int(re.sub(r"\D", "", m.group(6))) if m.group(6) else 0)
            h1 = _adjust_hour_by_period(h1_raw, p1)
            h2 = _adjust_hour_by_period(h2_raw, p2)
            if h2 < h1 and h2 < 12:
                h2 = min(23, h2 + 12)
            s_dt = base_date.replace(hour=h1, minute=min(59, m1))
            e_dt = base_date.replace(hour=h2, minute=min(59, m2))
            if e_dt > s_dt:
                return s_dt.strftime("%Y-%m-%dT%H:%M"), e_dt.strftime("%Y-%m-%dT%H:%M")

    # C. Cross-day range: "12月12日到12月14日" / "12/12-12/14"
    m = re.search(r"(\d{1,2})\s*[月/]\s*(\d{1,2})[日号]?\s*(?:[-~～至到—–]+)\s*(\d{1,2})\s*[月/]\s*(\d{1,2})[日号]?", text)
    if m:
        try:
            s_dt = datetime(base_date.year, int(m.group(1)), int(m.group(2)), 9, 0)
            e_dt = datetime(base_date.year, int(m.group(3)), int(m.group(4)), 18, 0)
            if e_dt > s_dt:
                return s_dt.strftime("%Y-%m-%dT%H:%M"), e_dt.strftime("%Y-%m-%dT%H:%M")
        except ValueError:
            pass

    # D. Single explicit HH:MM cutoff
    m = re.search(r"(上午|下午|晚上|晚|中午|凌晨)?\s*(\d{1,2})[:：](\d{2})", text)
    if m:
        h = _adjust_hour_by_period(int(m.group(2)), m.group(1) or date_period)
        mi = min(59, int(m.group(3)))
        return None, base_date.replace(hour=h, minute=mi).strftime("%Y-%m-%dT%H:%M")

    # E. Single Chinese "晚8点" / "下午5点半" cutoff
    m = re.search(
        r"(上午|下午|晚上|晚|中午|凌晨|今晚|明晚|后晚)?\s*([0-2]?\d|[一二两三四五六七八九十]{1,2})\s*[点时](半|\d{1,2}分?)?",
        text,
    )
    if m:
        h_raw = _cn_to_int(m.group(2))
        if h_raw is not None and 0 <= h_raw <= 24:
            mi = 30 if m.group(3) == "半" else (int(re.sub(r"\D", "", m.group(3))) if m.group(3) else 0)
            if h_raw == 24:
                return None, base_date.replace(hour=23, minute=59).strftime("%Y-%m-%dT%H:%M")
            h = _adjust_hour_by_period(h_raw, m.group(1) or date_period)
            return None, base_date.replace(hour=h, minute=min(59, mi)).strftime("%Y-%m-%dT%H:%M")

    # F. Period-only defaults
    if re.search(r"(上午|早上|早晨|早自习)", text) or date_period in ("早", "晨"):
        return None, base_date.replace(hour=11, minute=30).strftime("%Y-%m-%dT%H:%M")
    if re.search(r"(中午|午间)", text) or date_period == "午":
        return None, base_date.replace(hour=13, minute=0).strftime("%Y-%m-%dT%H:%M")
    if re.search(r"(下午|放学前)", text):
        return None, base_date.replace(hour=17, minute=30).strftime("%Y-%m-%dT%H:%M")
    return None, base_date.replace(hour=23, minute=59).strftime("%Y-%m-%dT%H:%M")


def _match_channel(text: str, channel_names: List[str]) -> str:
    low = text.lower()
    # Direct channel name match first (excluding generic fallback)
    for ch in channel_names:
        if ch != "全体通用" and ch.lower() in low:
            return ch
    for ch_target, kws in CHANNEL_HINTS:
        if ch_target in channel_names and any(k in low for k in kws):
            return ch_target
    return "全体通用" if "全体通用" in channel_names else (channel_names[0] if channel_names else "全体通用")


def _infer_priority(text: str) -> str:
    if HIGH_PRIO_RE.search(text):
        return "high"
    if LOW_PRIO_RE.search(text):
        return "low"
    return "medium"


def _clean_title(text: str) -> str:
    # Remove @mentions, sender prefixes, leading bullet numbers, greetings
    s = re.sub(r"@[\w\u4e00-\u9fff·.-]+", " ", text)
    s = re.sub(r"^(?:通知|提醒|大家注意|各位同学|同学们|全员注意|重要通知|作业通知|DDL|ddl)\s*[:：,，!！]?\s*", "", s.strip())
    s = re.sub(r"^\d+[.、)）]\s*", "", s)
    # Take first meaningful clause
    first_line = s.splitlines()[0].strip() if s else ""
    parts = re.split(r"[。！？!?；;\n]", first_line)
    cand = next((p.strip() for p in parts if len(p.strip()) >= 3), first_line).strip(" ，,：:")
    cand = re.sub(r"^(?:请大家|请各位|大家|记得|别忘了|麻烦大家|通知一下)\s*", "", cand)
    if len(cand) > 48:
        cand = cand[:47].rstrip(" ，,：:") + "…"
    return cand or "钉钉群新任务"


def _split_dingtalk_chunks(raw_text: str, default_sender: str = "") -> List[Tuple[str, str]]:
    """
    Split pasted DingTalk chat export or multi-item message into (sender, content) pairs.
    Handles:
      - "王老师 14:20\n消息内容"
      - "王老师 2026-12-11 14:20:05\n消息内容"
      - "[14:20] 王老师: 消息内容"
      - Numbered bullet items "1. ... \n 2. ..."
      - Blank-line separated paragraphs
    """
    text = (raw_text or "").replace("\r\n", "\n").strip()
    if not text:
        return []

    lines = text.split("\n")
    hdr_re = re.compile(
        r"^(?:\[?\d{4}[-/]\d{1,2}[-/]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?\]?\s*)?"
        r"([^\s:：\[\]]{1,18})\s+(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}\s+)?\d{1,2}:\d{2}(?::\d{2})?\s*$"
    )
    inline_hdr_re = re.compile(r"^\[?(?:\d{1,2}:\d{2}(?::\d{2})?)\]?\s*([^\s:：]{1,16})\s*[:：]\s*(.+)$")

    blocks: List[Tuple[str, List[str]]] = []
    cur_sender = default_sender or "钉钉群"
    cur_lines: List[str] = []

    def flush():
        nonlocal cur_lines
        joined = "\n".join(cur_lines).strip()
        if joined:
            blocks.append((cur_sender, [joined]))
        cur_lines = []

    for ln in lines:
        s = ln.strip()
        if not s:
            flush()
            continue
        hm = hdr_re.match(s)
        if hm:
            flush()
            cur_sender = hm.group(1)
            continue
        im = inline_hdr_re.match(s)
        if im:
            flush()
            cur_sender = im.group(1)
            cur_lines.append(im.group(2).strip())
            continue
        # If numbered list item starts a separate task inside a single announcement, split it
        if cur_lines and re.match(r"^[1-9][.、)）]\s*", s) and (TIME_CUE_RE.search(s) or TASK_CUE_RE.search(s)):
            # Only split if previous lines already look like a complete task item
            prev = "\n".join(cur_lines)
            if TIME_CUE_RE.search(prev) or re.match(r"^[1-9][.、)）]\s*", cur_lines[0]):
                flush()
        cur_lines.append(s)
    flush()

    return [(snd, "\n".join(ls).strip()) for snd, ls in blocks if ls]


def _normalize_title_key(title: str) -> str:
    return re.sub(r"[\s\W_]+", "", (title or "").lower())


def _mark_duplicates(items: List[Dict[str, Any]], existing_tasks: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    existing_keys = []
    for ex in existing_tasks:
        existing_keys.append((_normalize_title_key(ex.get("title", "")), (ex.get("due_at") or "")[:10]))

    for it in items:
        tk = _normalize_title_key(it.get("title", ""))
        day = (it.get("due_at") or "")[:10]
        dup = False
        for ek, eday in existing_keys:
            if not tk or not ek:
                continue
            if eday == day and (tk == ek or (len(tk) >= 4 and (tk in ek or ek in tk))):
                dup = True
                break
        it["is_duplicate"] = dup
    return items


def parse_with_rules(
    raw_text: str,
    channel_names: List[str],
    default_sender: str = "",
    now: Optional[datetime] = None,
) -> List[Dict[str, Any]]:
    now = now or datetime.now()
    chunks = _split_dingtalk_chunks(raw_text, default_sender=default_sender)
    results: List[Dict[str, Any]] = []

    for sender, body in chunks:
        clean_low = body.strip().lower()
        if len(clean_low) < 4 or clean_low in CHATTER_EXACT:
            continue
        has_task = bool(TASK_CUE_RE.search(body))
        has_time = bool(TIME_CUE_RE.search(body))
        if not has_task and not has_time:
            continue
        # If it ONLY has a time word like "今天好累" without any task cue or explicit clock time, skip
        if not has_task and not re.search(r"(\d{1,2}[:：]\d{2}|\d{1,2}点|\d{1,2}月\d{1,2}|截止|前交)", body):
            continue

        base_date, date_period = _resolve_base_date(body, now)
        if base_date is None:
            # Default to tomorrow if a task has no explicit date
            base_date = (now + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)

        start_at, due_at = _parse_time_pair(body, base_date, date_period)
        # If parsed due_at is on today but already passed and user only wrote "8点" without "今", bump to tomorrow
        try:
            due_dt = datetime.strptime(due_at, "%Y-%m-%dT%H:%M")
            if due_dt < now - timedelta(hours=1) and not re.search(r"(今|昨天|20\d{2}|\d{1,2}月)", body):
                due_dt = due_dt + timedelta(days=1)
                due_at = due_dt.strftime("%Y-%m-%dT%H:%M")
                if start_at:
                    s_dt = datetime.strptime(start_at, "%Y-%m-%dT%H:%M") + timedelta(days=1)
                    start_at = s_dt.strftime("%Y-%m-%dT%H:%M")
        except Exception:
            pass

        title = _clean_title(body)
        channel = _match_channel(body, channel_names)
        priority = _infer_priority(body)

        results.append(
            {
                "title": title,
                "time_kind": "range" if start_at else "ddl",
                "start_at": start_at,
                "due_at": due_at,
                "channel": channel,
                "priority": priority,
                "tags": ["钉钉收录"],
                "description": f"【来自钉钉群 · {sender}】\n{body}",
                "sender": sender,
                "raw_excerpt": body[:160],
            }
        )

    return results


def parse_with_llm(
    raw_text: str,
    channel_names: List[str],
    api_base: str,
    api_key: str,
    model: str,
    default_sender: str = "",
    now: Optional[datetime] = None,
) -> Optional[List[Dict[str, Any]]]:
    """Call an OpenAI-compatible chat completions endpoint to extract structured DDLs / time ranges."""
    if not (api_base and api_key and model):
        return None
    now = now or datetime.now()
    wd_cn = ["一", "二", "三", "四", "五", "六", "日"][now.weekday()]
    url = api_base.rstrip("/")
    if not url.endswith("/chat/completions"):
        url = f"{url}/chat/completions"

    system_prompt = (
        "你是班级学业 DDL 与日程提取助手。请从用户提供的钉钉群聊天记录中，过滤闲聊（如收到、好的、哈哈、表情），"
        "提取出所有真正的作业、任务、DDL、考试、活动或学习时间区间，严格输出 JSON 数组，不要输出任何额外文字或 markdown 代码块。\n"
        f"当前时间：{now.strftime('%Y-%m-%d %H:%M')}（星期{wd_cn}）。\n"
        f"可选科目频道：{json.dumps(channel_names, ensure_ascii=False)}。\n"
        "数组中每个对象字段如下：\n"
        '- "title": 简明清晰的任务标题（不超过36字）\n'
        '- "time_kind": "ddl"（单一截止时间点）或 "range"（有明确开始与结束的时间段）\n'
        '- "start_at": 若 time_kind 为 "range" 填 "YYYY-MM-DDTHH:MM"，否则填 null\n'
        '- "due_at": 必填 "YYYY-MM-DDTHH:MM"（若只说了日期没说时刻，DDL默认 23:59）\n'
        '- "channel": 必须从可选科目频道中选最匹配的一个，不确定填 "全体通用"\n'
        '- "priority": "high" | "medium" | "low"\n'
        '- "description": 保留完整任务要求与发送人说明\n'
        '- "sender": 发送人昵称（看不出则填 "' + (default_sender or "钉钉群") + '"）\n'
        "如果整段消息全是闲聊、没有任何任务或日程，直接返回 []。"
    )

    body = json.dumps(
        {
            "model": model,
            "temperature": 0.1,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": raw_text[:6000]},
            ],
        },
        ensure_ascii=False,
    ).encode("utf-8")

    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key.strip()}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=18) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        content = payload["choices"][0]["message"]["content"].strip()
        # Strip accidental markdown fences
        content = re.sub(r"^```(?:json)?\s*|\s*```$", "", content, flags=re.IGNORECASE | re.DOTALL).strip()
        parsed = json.loads(content)
        if not isinstance(parsed, list):
            return None

        cleaned: List[Dict[str, Any]] = []
        valid_channels = set(channel_names)
        for item in parsed:
            if not isinstance(item, dict):
                continue
            title = str(item.get("title", "")).strip()
            due_at = str(item.get("due_at", "")).strip()[:16]
            if not title or not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}", due_at):
                continue
            start_at = item.get("start_at")
            if start_at:
                start_at = str(start_at).strip()[:16]
                if not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}", start_at) or start_at >= due_at:
                    start_at = None
            else:
                start_at = None
            ch = str(item.get("channel", "全体通用")).strip()
            if ch not in valid_channels:
                ch = "全体通用" if "全体通用" in valid_channels else (channel_names[0] if channel_names else "全体通用")
            prio = str(item.get("priority", "medium")).strip().lower()
            if prio not in ("high", "medium", "low"):
                prio = "medium"
            sender = str(item.get("sender") or default_sender or "钉钉群").strip()
            desc = str(item.get("description", "")).strip()
            if not desc.startswith("【来自钉钉群"):
                desc = f"【来自钉钉群 · {sender}】\n{desc or raw_text[:400]}"
            cleaned.append(
                {
                    "title": title[:100],
                    "time_kind": "range" if start_at else "ddl",
                    "start_at": start_at,
                    "due_at": due_at,
                    "channel": ch,
                    "priority": prio,
                    "tags": ["钉钉收录"],
                    "description": desc,
                    "sender": sender,
                    "raw_excerpt": raw_text[:160],
                }
            )
        return cleaned
    except (urllib.error.URLError, TimeoutError, KeyError, ValueError, json.JSONDecodeError):
        return None


def extract_dingtalk_tasks(
    raw_text: str,
    channel_names: List[str],
    existing_tasks: List[Dict[str, Any]],
    default_sender: str = "",
    ai_cfg: Optional[Dict[str, str]] = None,
) -> Dict[str, Any]:
    """Unified entry point: tries LLM if configured, falls back seamlessly to local rule engine."""
    ai_cfg = ai_cfg or {}
    parser_used = "local-rules"
    items: Optional[List[Dict[str, Any]]] = None

    if ai_cfg.get("ai_api_key") and ai_cfg.get("ai_api_base") and ai_cfg.get("ai_model"):
        items = parse_with_llm(
            raw_text=raw_text,
            channel_names=channel_names,
            api_base=ai_cfg["ai_api_base"],
            api_key=ai_cfg["ai_api_key"],
            model=ai_cfg["ai_model"],
            default_sender=default_sender,
        )
        if items is not None:
            parser_used = f"ai:{ai_cfg['ai_model']}"

    if items is None:
        items = parse_with_rules(raw_text, channel_names, default_sender=default_sender)
        parser_used = "local-rules"

    _mark_duplicates(items, existing_tasks)
    return {"items": items, "parser_used": parser_used}
