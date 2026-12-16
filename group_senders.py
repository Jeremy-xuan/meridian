"""钉钉群发送人白名单：某个群只接受指定发送人的消息，其余消息不进模型、也不当上下文。

配置来自环境变量 DINGTALK_GROUP_SENDERS（见 .env.example）：

    <群 openConversationId>:<发送人1>|<发送人2>,<群id>:<发送人>

- 多个群/条目用逗号（也接受中文逗号、分号、换行）分隔；群 id 和名单用冒号（全/半角都行）隔开。
- 发送人用 ``|``（或 ``、``）分隔；写成 ``id:<senderId>`` 表示按钉钉 senderId 匹配（改昵称也不受影响）。
- 出现在配置里的群 = 只收名单里的发送人；名单为空或解析失败 = 这个群一条都不收（宁可漏，不可错收），
  并返回告警，由调用方打到日志里。
- 没出现在配置里的群不受限制。
- 名字匹配前先做 NFKC 归一（全角转半角）并去掉所有空白、忽略大小写，
  ``过俊杰`` / `` 过俊杰 `` / ``过俊杰``（全角）都能对上。
"""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field

# 条目分隔符：逗号/中文逗号/分号/换行
_ENTRY_SPLIT = re.compile(r"[,，;；\n\r]+")
# 发送人名单内部的分隔符
_NAME_SPLIT = re.compile(r"[|｜、]+")
_ZERO_WIDTH = re.compile(r"[\u200b-\u200d\ufeff]")
_COLONS = (":", "：")


def normalize_person(name) -> str:
    """人名归一：NFKC + 去所有空白/零宽字符 + 忽略大小写。"""
    s = unicodedata.normalize("NFKC", str(name or ""))
    s = _ZERO_WIDTH.sub("", s)
    s = re.sub(r"\s+", "", s)
    return s.casefold()


def _clean_id(value) -> str:
    s = unicodedata.normalize("NFKC", str(value or ""))
    return _ZERO_WIDTH.sub("", s).strip()


@dataclass(frozen=True)
class SenderRules:
    # 群 id -> (允许的人名（已归一）, 允许的 senderId 原样)
    groups: dict[str, tuple[frozenset[str], frozenset[str]]] = field(default_factory=dict)
    warnings: tuple[str, ...] = ()
    # 整条配置有说不清归属的语法错误（例如缺冒号）时，不知道本来想限制哪个群——
    # 宁可所有群都不收并告警，也不能把目标群当成"没配置白名单"而放行。
    fail_closed: bool = False

    def restricted(self, group: str) -> bool:
        """这个群有没有配置白名单。"""
        return str(group or "").strip() in self.groups

    def allows(self, group: str, sender_name, sender_id="") -> bool:
        """这条消息的发送人是否允许被读取。没配置白名单的群一律允许。"""
        if self.fail_closed:
            return False
        g = str(group or "").strip()
        if g not in self.groups:
            return True
        names, ids = self.groups[g]
        sid = _clean_id(sender_id)
        if sid and sid in ids:
            return True
        return normalize_person(sender_name) in names


def parse_sender_rules(raw) -> SenderRules:
    """解析 DINGTALK_GROUP_SENDERS。任何看不懂的条目都记 warning，并按“空名单”处理（全屏蔽）。"""
    text = unicodedata.normalize("NFKC", str(raw or "")).strip()
    if not text:
        return SenderRules()
    names: dict[str, set[str]] = {}
    ids: dict[str, set[str]] = {}
    warnings: list[str] = []
    configured: set[str] = set()
    fail_closed = False

    for entry in _ENTRY_SPLIT.split(text):
        entry = entry.strip()
        if not entry:
            continue
        cut = min((entry.find(c) for c in _COLONS if c in entry), default=-1)
        if cut < 0:
            # 没有冒号：分不清是哪个群写错了（也不能确定是不是某群 id 后面漏了冒号）。
            # 宁可全部屏蔽并告警，也不能让本来想限制的群被当成“没配置”而放行。
            fail_closed = True
            warnings.append(f"条目缺少冒号「群id:发送人」，无法确定要限制哪个群；在修正前全部群一律不读取：{entry}")
            continue
        else:
            group = entry[:cut].strip()
            rest = entry[cut + 1:].strip()
            if not group:
                fail_closed = True
                warnings.append(f"条目缺少群 id，无法确定要限制哪个群；在修正前全部群一律不读取：{entry}")
                continue
            if not rest:
                warnings.append(f"群 {group} 的发送人名单为空，将屏蔽该群全部消息")
        configured.add(group)
        names.setdefault(group, set())
        ids.setdefault(group, set())
        for token in _NAME_SPLIT.split(rest):
            token = token.strip()
            if not token:
                continue
            low = token.casefold()
            if low.startswith("id:"):
                sid = _clean_id(token[3:])
                if sid:
                    ids[group].add(sid)
                else:
                    warnings.append(f"群 {group} 里有一个空的 id: 条目，已忽略")
            else:
                norm = normalize_person(token)
                if norm:
                    names[group].add(norm)
                else:
                    warnings.append(f"群 {group} 里有一个空名字，已忽略")

    # 配置了但最终一个可匹配项都没有的群：保留在 groups 里（restricted=True），allows 恒为 False。
    groups = {
        g: (frozenset(names.get(g, ())), frozenset(ids.get(g, ())))
        for g in configured
    }
    return SenderRules(groups=groups, warnings=tuple(warnings), fail_closed=fail_closed)


def parse_group_names(raw) -> dict[str, str]:
    """解析可选的 DINGTALK_GROUP_NAMES（``<群id>:<群名>,...``），给模型一点群上下文。坏条目直接忽略。"""
    text = unicodedata.normalize("NFKC", str(raw or "")).strip()
    out: dict[str, str] = {}
    if not text:
        return out
    for entry in _ENTRY_SPLIT.split(text):
        entry = entry.strip()
        if not entry:
            continue
        cut = min((entry.find(c) for c in _COLONS if c in entry), default=-1)
        if cut <= 0:
            continue
        group, name = entry[:cut].strip(), entry[cut + 1:].strip()
        if group and name:
            out[group] = name
    return out
