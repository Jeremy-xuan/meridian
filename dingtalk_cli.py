"""钉钉官方 CLI（dws）的薄封装。只有 dingtalk_worker.py 用它，网页进程不碰钉钉凭证。

第一期只用待办：有起止时间的考试、讲座也推成待办，截止时间取开始时间，标题里写上时段。
日程（calendar）的参会人增删命令文档没写全，等实测后再接。

命令和参数都来自官方仓库 DingTalk-Real-AI/dingtalk-workspace-cli 的文档（docs/command-index.md、
skills/multi/dingtalk-{chat,todo,calendar}）。返回 JSON 的字段层级文档没有写全的地方，
用 _pick() 按几个常见字段名去找；拿到真实输出后以真实输出为准再收紧。
"""
from __future__ import annotations

import json
import re
import os
import subprocess
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

CN = timezone(timedelta(hours=8))


class DwsError(Exception):
    pass


@dataclass
class Message:
    msg_id: str
    sender_id: str
    sender_name: str
    text: str
    created_ms: int


@dataclass
class Person:
    user_id: str
    name: str
    dept: str


def _pick(obj, *keys, default=None):
    for k in keys:
        if isinstance(obj, dict) and obj.get(k) not in (None, ""):
            return obj[k]
    return default


def _sender_name(m: dict) -> str:
    """取发送人显示名。

    实测 dws 的 +chat-messages 里 sender 是字符串（如 "过俊杰"），但不同版本/消息类型
    也可能返回对象（{"name": "..."}）。之前直接 str(sender) 会把 dict 变成
    "{'name': '过俊杰'}" 这种字符串，按发送人名字的白名单就永远对不上——这里统一处理。
    取不到名字时保留旧默认值"钉钉群成员"；白名单群会因此不放行（宁可漏收）。
    """
    for k in ("senderName", "senderNick"):
        v = m.get(k)
        if isinstance(v, str) and v.strip():
            return v.strip()
    sender = m.get("sender")
    if isinstance(sender, str) and sender.strip():
        return sender.strip()
    if isinstance(sender, dict):
        for k in ("name", "senderName", "senderNick", "nick", "nickname", "title", "userName"):
            v = _pick(sender, k)
            if isinstance(v, str) and v.strip():
                return v.strip()
        # 少数返回把名字再包一层
        for k in ("user", "profile", "meta"):
            sub = sender.get(k)
            if isinstance(sub, dict):
                v = _pick(sub, "name", "senderName", "senderNick", "nick", "nickname")
                if isinstance(v, str) and v.strip():
                    return v.strip()
    return "钉钉群成员"


def _find_list(obj):
    """在返回体里找到第一个"对象列表"（消息列表、人员列表都用它）。"""
    if isinstance(obj, list):
        return obj
    if isinstance(obj, dict):
        for k in ("messages", "items", "list", "records", "persons", "users", "data", "result"):
            v = obj.get(k)
            found = _find_list(v) if isinstance(v, (dict, list)) else None
            if found is not None:
                return found
    return None


def _redact(text: str) -> str:
    """错误信息会显示在班委中枢：只留前 200 个字符，长串（可能是令牌）和本机路径打码。"""
    text = re.sub(r"[A-Za-z0-9_\-+/=.]{24,}", "***", (text or "").strip())
    text = re.sub(r"(/[\w.\-]+){2,}", "<路径>", text)
    return text[:200]


def _ms(value) -> int:
    """消息时间：数字（秒或毫秒），或者实测的 "2026-12-14 21:00:00" 这种北京时间字符串。"""
    if isinstance(value, (int, float)):
        return int(value if value > 1e12 else value * 1000)
    if isinstance(value, str) and value.isdigit():
        return _ms(int(value))
    if isinstance(value, str) and len(value) >= 19:
        try:
            dt = datetime.strptime(value[:19].replace("T", " "), "%Y-%m-%d %H:%M:%S").replace(tzinfo=CN)
        except ValueError:
            return 0
        return int(dt.timestamp() * 1000)
    return 0


class Dws:
    def __init__(self, bin_path: str | None = None, home: str | None = None, timeout: int = 90):
        self.bin = bin_path or os.environ.get("DWS_BIN", "dws")
        self.home = home or os.environ.get("DWS_HOME")  # 登录凭证放在挂载卷里，容器重建不丢
        self.timeout = timeout

    def run(self, *args: str, write: bool = False) -> dict:
        cmd = [self.bin, *args, "--format", "json"] + (["--yes"] if write else [])
        try:
            p = subprocess.run(cmd, capture_output=True, text=True, timeout=self.timeout, env=self._env())
        except subprocess.TimeoutExpired as e:
            raise DwsError(f"{' '.join(args[:3])} 超时") from e
        if p.returncode != 0:
            raise DwsError(f"{' '.join(args[:3])} 失败（{p.returncode}）：{_redact(p.stderr or p.stdout)}")
        try:
            return json.loads(p.stdout or "{}")
        except json.JSONDecodeError as e:
            raise DwsError(f"{' '.join(args[:3])} 返回的不是 JSON：{_redact(p.stdout)}") from e

    def _env(self) -> dict:
        """只给 dws 它需要的环境变量：站点的各种密钥（SESSION_SECRET、OPENAI_API_KEY……）不传给外部程序。"""
        keep = {"PATH", "LANG", "LC_ALL", "TZ", "TMPDIR", "DWS_DISABLE_KEYCHAIN", "DWS_CONFIG_DIR"}
        keep |= {k.strip() for k in os.environ.get("DWS_ENV_PASSTHROUGH", "").split(",") if k.strip()}  # 只给测试用
        env = {k: v for k, v in os.environ.items() if k in keep}
        if self.home:
            env["HOME"] = self.home
        return env

    # ---------- 登录状态 ----------
    def auth_status(self) -> dict:
        try:
            return self.run("auth", "status") or {}
        except DwsError:
            return {}

    def auth_ok(self) -> bool:
        return bool(_pick(self.auth_status(), "authenticated", default=False))

    # ---------- 读群消息 ----------
    def read_group(self, group: str, start_iso: str) -> list[Message]:
        r = self.run("chat", "+chat-messages", f"--group={group}", f"--start={start_iso}",
                     "--order", "asc", "--page-all", "--no-reactions")
        out = []
        for m in _find_list(r) or []:
            text = _pick(m, "text", "content", "plainText", default="")
            if isinstance(text, dict):
                text = _pick(text, "content", "text", default="")
            out.append(Message(
                msg_id=str(_pick(m, "openMessageId", "messageId", "msgId", "id", default="")),
                sender_id=str(_pick(m, "senderId", "senderUserId", "userId", default="")),
                sender_name=_sender_name(m),
                text=str(text or ""),
                created_ms=_ms(_pick(m, "createTime", "createAt", "sendTime", "timestamp", default=0)),
            ))
        return [m for m in out if m.msg_id]

    def read_group_raw(self, group: str, start_iso: str) -> list[dict]:
        """原样返回群消息（带表情回复 reactions、引用的原消息 quotedMessage），惩罚提醒用。"""
        r = self.run("chat", "+chat-messages", f"--group={group}", f"--start={start_iso}",
                     "--order", "asc", "--page-all")
        return [m for m in _find_list(r) or [] if isinstance(m, dict)]

    def group_members(self, group: str) -> list[dict]:
        """群成员（不含机器人）：openDingtalkId、name、nick、memberGroupNick 等。"""
        r = self.run("chat", "+chat-members-list", f"--group={group}")
        users = r.get("users") if isinstance(r, dict) else None
        return [u for u in users or [] if isinstance(u, dict) and u.get("openDingtalkId")]

    def send_dm_open_id(self, open_dingtalk_id: str, text: str) -> None:
        """按 openDingtalkId 私信（群昵称常带花体字和英文名，按姓名找人会找不到或找错）。"""
        self.run("chat", "+messages-send", f"--open-dingtalk-id={open_dingtalk_id}", f"--text={text}", write=True)

    def reply_group_message(self, group: str, message_id: str, text: str, at_open_ids: list[str]) -> None:
        """以当前用户身份在群里引用回复一条消息，并 @ 这些人（正文里用 <@openDingtalkId> 占位）。"""
        args = ["chat", "+messages-reply", f"--group={group}", f"--message-id={message_id}", f"--content={text}"]
        if at_open_ids:
            args.append(f"--at-open-dingtalk-ids={','.join(at_open_ids)}")
        self.run(*args, write=True)

    # ---------- 找人、私信 ----------
    def find_people(self, name: str) -> list[Person]:
        r = self.run("aisearch", "person", f"--query={name}", "--dimension", "name")
        out = []
        for p in _find_list(r) or []:
            uid = _pick(p, "userId", "userid", "staffId")
            if uid:
                real = _pick(p, "name", "title", "userName") or _pick(p.get("meta") or {}, "name")
                if not real:
                    continue  # 不知道这个人叫什么，就不能确认是不是要找的人
                out.append(Person(str(uid), str(real),
                                  str(_pick(p, "deptName", "dept", default=""))))
        return out

    def send_dm(self, name: str, text: str) -> None:
        # 官方说明：+dm 按姓名唯一解析，多个候选时停止、不发送
        self.run("chat", "+dm", f"--to={name}", f"--content={text}", write=True)

    # ---------- 待办（DDL）----------
    def create_todo(self, title: str, executors: list[str], due_iso: str) -> str:
        r = self.run("todo", "task", "create", f"--title={title}", f"--executors={','.join(executors)}",
                     f"--due={due_iso}", write=True)
        task_id = _pick(_pick(r, "result", default={}), "taskId") or _pick(r, "taskId")
        if not task_id:
            raise DwsError(f"创建待办没有返回 taskId：{str(r)[:200]}")
        return str(task_id)

    def update_todo(self, task_id: str, title: str, due_iso: str) -> None:
        self.run("todo", "task", "update", f"--task-id={task_id}", f"--title={title}", f"--due={due_iso}", write=True)

    def delete_todo(self, task_id: str) -> None:
        self.run("todo", "task", "delete", f"--task-id={task_id}", write=True)

    def add_todo_executors(self, task_id: str, user_ids: list[str]) -> None:
        self.run("todo", "task", "add-executor", f"--task-id={task_id}", f"--executors={','.join(user_ids)}", write=True)

    def remove_todo_executors(self, task_id: str, user_ids: list[str]) -> None:
        self.run("todo", "task", "remove-executor", f"--task-id={task_id}", f"--executors={','.join(user_ids)}", write=True)

    def add_todo_reminder(self, task_id: str, minutes_before: int) -> None:
        self.run("todo", "task", "add-reminder", f"--task-id={task_id}", "--base-time", "dueTime",
                 f"--due-date-offset={-abs(minutes_before)}", write=True)
