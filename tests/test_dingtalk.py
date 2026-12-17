"""钉钉 worker 的端到端测试：真实网页进程 + 真实 worker 进程，钉钉 CLI 换成一个假的 dws（记录调用、返回文档里写的结构）。

覆盖：绑定钉钉（找人、私信验证码、验证码核对、错码、一个钉钉号只能绑一人）、
DDL 推成待办（新建 + 两条提醒、改标题、完成后移出执行人、删除 DDL 删待办）、读群消息（闲聊不收、像任务的进审核队列、不重复收）。
"""
import base64
import hashlib
import hmac
import http.client
import http.server
import threading
import json
import os
import sqlite3
import stat
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.parse
from pathlib import Path

from test_platform import free_port

APP_DIR = Path(__file__).resolve().parent.parent
SSO_SECRET = "s" * 64
PUBLIC_URL = "https://ddl.example.test"

FAKE_DWS = r'''#!{python}
import json, os, sys
args = sys.argv[1:]
state = json.load(open(os.environ["FAKE_DWS_STATE"]))
with open(os.environ["FAKE_DWS_LOG"], "a") as f:
    f.write(json.dumps(args, ensure_ascii=False) + "\n")
def out(obj):
    print(json.dumps(obj, ensure_ascii=False)); sys.exit(0)
def arg(name):
    for i, a in enumerate(args):
        if a.startswith(name + "="):
            return a.split("=", 1)[1]
        if a == name:
            return args[i + 1]
    return ""
for bad in state.get("fail", []):
    if bad in args:
        sys.stderr.write("simulated failure token=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\n"); sys.exit(3)
if args[:2] == ["auth", "status"]:
    with open(os.environ["FAKE_DWS_LOG"] + ".env", "w") as f:
        json.dump(sorted(os.environ), f)
    out({{"authenticated": True}})
if args[:2] == ["chat", "+chat-messages"]:
    out({{"complete": True, "messages": state.get("messages", {{}}).get(arg("--group"), [])}})
if args[:2] == ["aisearch", "person"]:
    out({{"success": True, "result": [{{"userId": p["userId"], "title": p["name"], "meta": {{"name": p["name"]}}}} for p in state.get("people", []) if p["name"] == arg("--query")]}})
if args[:2] == ["todo", "task"] and args[2] == "create":
    n = sum(1 for _ in open(os.environ["FAKE_DWS_LOG"]))
    out({{"result": {{"taskId": f"task-{{n}}"}}}})
out({{"result": {{"ok": True}}}})
'''


def val(args, name):
    """取 --name=value 或 --name value 形式的参数值。"""
    for i, a in enumerate(args):
        if a.startswith(name + "="):
            return a.split("=", 1)[1]
        if a == name:
            return args[i + 1]
    return ""


class FakeModel(http.server.BaseHTTPRequestHandler):
    """假的模型接口：记下收到的提示词，按 reply 返回内容；reply 为 None 时返回 500。"""
    prompts, reply = [], "[]"

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        FakeModel.prompts.append(body["messages"][0]["content"])
        if FakeModel.reply is None:
            self.send_response(500); self.end_headers(); return
        out = json.dumps({"choices": [{"message": {"content": FakeModel.reply}}]}).encode()
        self.send_response(200); self.send_header("Content-Length", str(len(out))); self.end_headers(); self.wfile.write(out)

    def log_message(self, *a):
        pass


class DingtalkWorkerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        d = cls.tmp.name
        cls.port = free_port()
        cls.state_path, cls.log_path = f"{d}/state.json", f"{d}/calls.log"
        fake = Path(f"{d}/dws")
        fake.write_text(FAKE_DWS.format(python=sys.executable))
        fake.chmod(fake.stat().st_mode | stat.S_IEXEC)
        cls.set_state({"people": [{"userId": "dt-wang", "name": "王同学", "deptName": "冠军班"}]})
        open(cls.log_path, "w").close()
        cls.env = {
            **os.environ,
            "HOST": "127.0.0.1", "PORT": str(cls.port), "DDL_DB_PATH": f"{d}/test.db",
            "SITE_URL": "https://club.example.test", "PUBLIC_URL": PUBLIC_URL,
            "SSO_SECRET": SSO_SECRET, "SESSION_SECRET": "t" * 64, "DINGTALK_ENABLED": "1",
            "DWS_BIN": str(fake), "FAKE_DWS_STATE": cls.state_path, "FAKE_DWS_LOG": cls.log_path,
            "DINGTALK_GROUPS": "g-class", "MERIDIAN_INGEST_URL": f"http://127.0.0.1:{cls.port}/api/integrations/ingest",
            "PYTHONDONTWRITEBYTECODE": "1", "DWS_ENV_PASSTHROUGH": "FAKE_DWS_STATE,FAKE_DWS_LOG",
        }
        cls.env.pop("OPENAI_API_KEY", None)
        cls.model = http.server.HTTPServer(("127.0.0.1", 0), FakeModel)
        threading.Thread(target=cls.model.serve_forever, daemon=True).start()
        cls.env.update({"OPENAI_BASE_URL": f"http://127.0.0.1:{cls.model.server_port}/v1", "OPENAI_API_KEY": "sk-test",
                        "DINGTALK_QUIET_HOURS": ""})
        cls.web_env = {k: v for k, v in cls.env.items() if k not in ("OPENAI_BASE_URL", "OPENAI_API_KEY")}
        cls.proc = subprocess.Popen([sys.executable, "app.py"], cwd=APP_DIR, env=cls.web_env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(50):
            try:
                if cls.request("GET", "/api/health")[0] == 200:
                    break
            except OSError:
                time.sleep(0.1)

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        cls.proc.wait(5)
        cls.model.shutdown()
        cls.tmp.cleanup()

    # ---------- 小工具 ----------
    @classmethod
    def set_state(cls, state):
        with open(cls.state_path, "w") as f:
            json.dump(state, f, ensure_ascii=False)

    @classmethod
    def request(cls, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", cls.port, timeout=10)
        conn.request(method, path, body=json.dumps(body).encode() if body is not None else None,
                     headers={"Content-Type": "application/json", **(headers or {})})
        r = conn.getresponse()
        return r.status, r.getheader("Location", ""), r.getheader("Set-Cookie", ""), r.read().decode("utf-8", "replace")

    def login(self, external_id, username, admin="false"):
        _, loc, set_cookie, _ = self.request("GET", "/login")
        req = dict(urllib.parse.parse_qsl(base64.b64decode(urllib.parse.parse_qs(urllib.parse.urlparse(loc).query)["sso"][0]).decode()))
        payload = base64.b64encode(urllib.parse.urlencode({"nonce": req["nonce"], "external_id": external_id, "username": username, "admin": admin}).encode()).decode()
        sig = hmac.new(SSO_SECRET.encode(), payload.encode(), hashlib.sha256).hexdigest()
        _, _, cookie, _ = self.request("GET", "/sso_callback?" + urllib.parse.urlencode({"sso": payload, "sig": sig}), headers={"Cookie": set_cookie.split(";")[0]})
        return {"Cookie": cookie.split(";")[0], "Origin": PUBLIC_URL}

    def worker(self, **env):
        p = subprocess.run([sys.executable, "dingtalk_worker.py", "--once"], cwd=APP_DIR, env={**self.env, **env}, capture_output=True, text=True, timeout=60)
        self.assertEqual(p.returncode, 0, p.stderr)
        return json.loads(p.stdout.strip().splitlines()[-1].split(" ", 1)[1])

    def calls(self):
        with open(self.log_path) as f:
            return [json.loads(l) for l in f]

    def db(self):
        return sqlite3.connect(self.env["DDL_DB_PATH"])

    def bind(self, h, name="王同学"):
        st, _, _, body = self.request("POST", "/api/dingtalk/binding", {"name": name}, h)
        self.assertEqual(st, 200, body)
        self.assertEqual(json.loads(body)["request"]["status"], "lookup")
        self.worker()
        view = json.loads(self.request("GET", "/api/dingtalk/binding", headers=h)[3])
        dm = [c for c in self.calls() if c[:2] == ["chat", "+dm"]]
        code = val(dm[-1], "--content").split("验证码 ")[1][:6] if dm else None
        return view, code

    # ---------- 测试 ----------
    def test_0_worker_never_seeds_demo_data(self):
        with tempfile.TemporaryDirectory() as d:
            env = {k: v for k, v in self.env.items() if k != "SSO_SECRET"}  # 和线上的 .env.worker 一样，没有 SSO_SECRET
            env["DDL_DB_PATH"] = f"{d}/fresh.db"
            subprocess.run([sys.executable, "dingtalk_worker.py", "--once"], cwd=APP_DIR, env=env, capture_output=True, timeout=60)
            c = sqlite3.connect(f"{d}/fresh.db")
            self.assertEqual(c.execute("SELECT COUNT(*) FROM users").fetchone()[0], 0)
            self.assertEqual(c.execute("SELECT COUNT(*) FROM class_tasks").fetchone()[0], 0)
            c.close()

    def test_1_binding_flow(self):
        h = self.login("201", "wang")
        view, code = self.bind(h)
        self.assertEqual(view["request"]["status"], "code_sent", view)
        dm = [c for c in self.calls() if c[:2] == ["chat", "+dm"]][-1]
        self.assertIn("@wang", val(dm, "--content"))  # 私信里写明是谁申请的
        self.assertEqual(self.request("POST", "/api/dingtalk/binding/verify", {"code": "000000" if code != "000000" else "111111"}, h)[0], 400)
        st, _, _, body = self.request("POST", "/api/dingtalk/binding/verify", {"code": code}, h)
        self.assertEqual(st, 200, body)
        self.assertEqual(json.loads(body)["bound"]["name"], "王同学")
        # 另一个同学想绑同一个钉钉号：不发验证码，但给他的回复和正常情况一模一样（不泄露"已被绑定"）
        h2 = self.login("202", "li")
        dm_before = len([c for c in self.calls() if c[:2] == ["chat", "+dm"]])
        view2, _ = self.bind(h2)
        self.assertEqual(view2["request"], view["request"] | {"expires_at": view2["request"]["expires_at"]})
        self.assertEqual(len([c for c in self.calls() if c[:2] == ["chat", "+dm"]]), dm_before)
        self.assertEqual(self.request("POST", "/api/dingtalk/binding/verify", {"code": code}, h2)[0], 400)
        # 一分钟内重复申请被限流
        self.assertEqual(self.request("POST", "/api/dingtalk/binding", {"name": "王同学"}, h2)[0], 429)
        # 找不到人：同样是统一的回复，没有私信
        view3, _ = self.bind(self.login("203", "zhao"), name="不存在的人")
        self.assertEqual(view3["request"]["status"], "code_sent")
        self.assertEqual(len([c for c in self.calls() if c[:2] == ["chat", "+dm"]]), dm_before)
        # dws 拿到的环境变量里没有站点密钥
        with open(self.log_path + ".env") as f:
            env_keys = set(json.load(f))
        self.assertFalse({"SESSION_SECRET", "SSO_SECRET"} & env_keys)

    def test_1b_verify_race_does_not_steal_binding(self):
        db = self.db()
        a = db.execute("SELECT id FROM users WHERE forum_id = 201").fetchone()[0]
        h4 = self.login("204", "qian")
        b = db.execute("SELECT id FROM users WHERE forum_id = 204").fetchone()[0]
        code_hash = lambda uid, code: hmac.new(("t" * 64).encode(), f"dingtalk-bind:{uid}:{code}".encode(), hashlib.sha256).hexdigest()
        db.execute("INSERT INTO dingtalk_bind_requests (user_id, query_name, status, dt_user_id, dt_name, code_hash, created_at, expires_at) "
                   "VALUES (?, '王同学', 'code_sent', 'dt-wang', '王同学', ?, '2026-01-01T00:00:00', '2099-01-01T00:00:00')", (b, code_hash(b, "123456")))
        db.commit()
        self.assertEqual(self.request("POST", "/api/dingtalk/binding/verify", {"code": "123456"}, h4)[0], 409)
        self.assertEqual(db.execute("SELECT user_id FROM dingtalk_bindings WHERE dt_user_id = 'dt-wang'").fetchone()[0], a)
        db.close()

    def test_2_push_todos(self):
        db = self.db()
        uid = db.execute("SELECT id FROM users WHERE forum_id = 201").fetchone()[0]
        cur = db.execute(
            "INSERT INTO class_tasks (title, description, due_at, channel, default_priority, approval_status, created_by, created_at, updated_at) "
            "VALUES ('物理实验报告', '', '2099-12-18T20:00', '全体通用', 'high', 'approved', ?, '2026-12-14T10:00:00', '2026-12-14T10:00:00')", (uid,))
        tid = cur.lastrowid
        db.commit()
        open(self.log_path, "w").close()
        self.assertEqual(self.worker()["push"]["created"], 1)
        create = next(c for c in self.calls() if c[:3] == ["todo", "task", "create"])
        self.assertEqual(val(create, "--executors"), "dt-wang")
        self.assertEqual(val(create, "--due"), "2099-12-18T20:00:00+08:00")
        self.assertIn("--yes", create)
        self.assertEqual(len([c for c in self.calls() if c[:3] == ["todo", "task", "add-reminder"]]), 2)
        # 改标题 → 改待办；再跑一轮没有变化 → 不调用
        db.execute("UPDATE class_tasks SET title = '物理实验报告（终稿）' WHERE id = ?", (tid,))
        db.commit()
        open(self.log_path, "w").close()
        self.worker()
        self.assertEqual(len([c for c in self.calls() if c[:3] == ["todo", "task", "update"]]), 1)
        open(self.log_path, "w").close()
        self.worker()
        self.assertFalse([c for c in self.calls() if c[:2] == ["todo", "task"]])
        # 同学在 MERIDIAN 里标了完成 → 移出执行人
        db.execute("INSERT INTO user_task_overrides (user_id, class_task_id, status, updated_at) VALUES (?, ?, 'done', '2026-12-14T10:00:00')", (uid, tid))
        db.commit()
        open(self.log_path, "w").close()
        self.worker()
        self.assertEqual(len([c for c in self.calls() if c[:3] == ["todo", "task", "remove-executor"]]), 1)
        # 删除 DDL → 删除待办
        db.execute("DELETE FROM class_tasks WHERE id = ?", (tid,))
        db.commit()
        open(self.log_path, "w").close()
        self.assertEqual(self.worker()["push"]["deleted"], 1)
        db.close()

    def test_2b_reminder_failure_never_duplicates_todo(self):
        db = self.db()
        uid = db.execute("SELECT id FROM users WHERE forum_id = 201").fetchone()[0]
        db.execute("INSERT INTO class_tasks (title, description, due_at, channel, default_priority, approval_status, created_by, created_at, updated_at) "
                   "VALUES ('化学预习', '', '2099-11-01T20:00', '全体通用', 'medium', 'approved', ?, '2026-12-14T10:00:00', '2026-12-14T10:00:00')", (uid,))
        db.commit()
        self.set_state({"people": [{"userId": "dt-wang", "name": "王同学"}], "fail": ["add-reminder"]})
        open(self.log_path, "w").close()
        self.worker()
        self.worker()
        self.assertEqual(len([c for c in self.calls() if c[:3] == ["todo", "task", "create"]]), 1)
        self.set_state({"people": [{"userId": "dt-wang", "name": "王同学"}]})
        open(self.log_path, "w").close()
        self.worker()
        self.assertFalse([c for c in self.calls() if c[:3] == ["todo", "task", "create"]])
        self.assertEqual(len([c for c in self.calls() if c[:3] == ["todo", "task", "add-reminder"]]), 2)  # 补齐两条提醒
        err = db.execute("SELECT last_error FROM dingtalk_push ORDER BY class_task_id DESC LIMIT 1").fetchone()[0]
        self.assertNotIn("AAAAAAAAAAAAAAAAAAAAAAAA", err)  # 错误信息里的长串已打码
        db.close()

    def test_2c_past_reminder_is_skipped_not_fatal(self):
        from datetime import datetime, timedelta, timezone
        cn = timezone(timedelta(hours=8))
        due = (datetime.now(cn) + timedelta(hours=5)).strftime("%Y-%m-%dT%H:%M")
        db = self.db()
        uid = db.execute("SELECT id FROM users WHERE forum_id = 201").fetchone()[0]
        cur = db.execute("INSERT INTO class_tasks (title, description, due_at, channel, default_priority, approval_status, created_by, created_at, updated_at) "
                         "VALUES ('五小时后截止的临时任务', '', ?, '全体通用', 'medium', 'approved', ?, '2026-12-14T10:00:00', '2026-12-14T10:00:00')", (due, uid))
        tid = cur.lastrowid
        db.commit()
        self.set_state({"people": [{"userId": "dt-wang", "name": "王同学"}]})
        open(self.log_path, "w").close()
        res = self.worker()
        self.assertEqual(res["push"]["errors"], 0)
        self.assertEqual(len([c for c in self.calls() if c[:3] == ["todo", "task", "create"]]), 1)
        self.assertEqual(len([c for c in self.calls() if c[:3] == ["todo", "task", "add-reminder"]]), 1)  # 提前一天的已过，只加截止前 3 小时那条
        row = db.execute("SELECT reminders_done, last_error FROM dingtalk_push WHERE class_task_id = ?", (tid,)).fetchone()
        self.assertEqual(row[0], 2)
        self.assertEqual(row[1], "")
        db.close()

    def test_3_read_group_messages_with_context(self):
        from datetime import datetime, timedelta, timezone
        cn = timezone(timedelta(hours=8))
        now_ms = int(time.time() * 1000)
        stamp = lambda ms: datetime.fromtimestamp(ms / 1000, cn).strftime("%Y-%m-%d %H:%M:%S")
        self.set_state({"people": [{"userId": "dt-wang", "name": "王同学"}], "messages": {"g-class": [
            {"messageId": "m1", "sender": "王老师", "senderId": "s1", "text": "@所有人 物理实验报告大家要交", "createTime": stamp(now_ms - 9000)},
            {"messageId": "m2", "sender": "李同学", "senderId": "s2", "text": "收到", "createTime": stamp(now_ms - 8000)},
            {"messageId": "m3", "sender": "王老师", "senderId": "s1", "text": "截止时间周日晚8点", "createTime": stamp(now_ms - 7000)},
        ]}})
        db = self.db()
        before = db.execute("SELECT COUNT(*) FROM class_tasks WHERE approval_status = 'approved'").fetchone()[0]
        FakeModel.prompts.clear()
        FakeModel.reply = json.dumps([
            {"title": "交物理实验报告", "due_at": "2099-12-20 20:00", "start_at": None, "channel": "全体通用", "description": "交给王老师",
             "evidence": [1, 3], "confidence": 0.9, "reason": "@所有人，任务在第 1 条、截止时间在第 3 条"},
            {"title": "补报采购需求", "due_at": "2099-12-20", "evidence": [3], "confidence": 0.2, "reason": "模型自己说把握不高"},
            {"title": "已经过期", "due_at": "2020-01-01T09:00", "evidence": [1], "confidence": 0.95, "reason": "截止时间已过"},
        ], ensure_ascii=False)
        # 模型挂了：不算读过，下一轮重试
        FakeModel.reply, saved = None, FakeModel.reply
        self.worker()
        self.assertEqual(db.execute("SELECT COUNT(*) FROM dingtalk_seen").fetchone()[0], 0)
        FakeModel.reply = ""  # 空回复（实测：思考把 token 用光时会这样）也算失败，不能标成已读
        self.worker()
        self.assertEqual(db.execute("SELECT COUNT(*) FROM dingtalk_seen").fetchone()[0], 0)
        FakeModel.reply = "我看了，没有 DDL"  # 不是 JSON 数组：让模型修一次，仍不行就不算读过
        n_before = len(FakeModel.prompts)
        self.worker()
        self.assertEqual(len(FakeModel.prompts), n_before + 2, "应该带着错误提示重试一次")
        self.assertEqual(db.execute("SELECT COUNT(*) FROM dingtalk_seen").fetchone()[0], 0)
        FakeModel.reply = saved
        self.assertEqual(self.worker()["ingested"], 2)  # 两条都存：代码不按 confidence 二次过滤模型的判断；过期的不生成提醒
        prompt = FakeModel.prompts[-1]
        self.assertIn("截止时间周日晚8点", prompt)
        self.assertIn("（新）", prompt)  # 新消息有标记，模型能把任务和截止时间对上
        rows = db.execute("SELECT title, due_at, approval_status, description FROM class_tasks ORDER BY id DESC LIMIT 2").fetchall()
        # 钉钉 worker 收录默认直接发布（approved）——不再依赖班委逐条审核
        self.assertEqual(rows[0][:3], ("补报采购需求", "2099-12-20T23:59", "approved"))  # 只有日期时按当天 23:59
        self.assertEqual(rows[1][:3], ("交物理实验报告", "2099-12-20T20:00", "approved"))  # 时间格式被规范成 YYYY-MM-DDTHH:MM
        self.assertIn("截止时间周日晚8点", rows[1][3])  # 原消息附在说明里，班委审核时能看到依据
        self.assertEqual(db.execute("SELECT COUNT(*) FROM class_tasks WHERE approval_status = 'approved'").fetchone()[0], before + 2)
        log = db.execute("SELECT group_id, status, detail FROM dingtalk_logs ORDER BY id DESC LIMIT 1").fetchone()
        self.assertEqual(log[0], "g-class")
        self.assertEqual(log[1], "published")
        detail = json.loads(log[2])
        self.assertEqual(detail["extracted"], 2)  # 模型给了 2 条未过期的（第 3 条过期在 extract 里丢弃）
        self.assertEqual(detail["expired"], 1)
        self.assertEqual(detail["items"][1]["reason"], "模型自己说把握不高")  # 每条的理由留档备查
        calls = len(FakeModel.prompts)
        self.assertEqual(self.worker()["ingested"], 0)  # 没有新消息就不调用模型
        self.assertEqual(len(FakeModel.prompts), calls)
        db.close()

    def test_3b_worker_auto_publish_can_fall_back_to_manual(self):
        """worker 默认直接发布；settings.dingtalk_worker_auto_publish=0 时回退为先审后发。"""
        from datetime import datetime, timedelta, timezone
        cn = timezone(timedelta(hours=8))
        now_ms = int(time.time() * 1000)
        stamp = lambda ms: datetime.fromtimestamp(ms / 1000, cn).strftime("%Y-%m-%d %H:%M:%S")
        self.set_state({"people": [{"userId": "dt-wang", "name": "王同学"}], "messages": {"g-manual": [
            {"messageId": "mm1", "sender": "王老师", "senderId": "s1", "text": "@所有人 周五前交实验报告",
             "createTime": stamp(now_ms - 5000)},
        ]}})
        FakeModel.prompts.clear()
        FakeModel.reply = json.dumps([{"title": "交实验报告", "due_at": "2099-12-25T20:00", "channel": "全体通用",
                                       "evidence": [1], "reason": "全班作业"}], ensure_ascii=False)
        db = self.db()
        db.execute("INSERT INTO settings (key, value) VALUES ('dingtalk_worker_auto_publish', '0') "
                   "ON CONFLICT(key) DO UPDATE SET value = '0'")
        db.commit()
        try:
            res = self.worker(DINGTALK_GROUPS="g-manual")
            self.assertEqual(res["ingested"], 1)
            row = db.execute("SELECT approval_status FROM class_tasks WHERE title = '交实验报告'").fetchone()
            self.assertEqual(row[0], "pending")
            log = db.execute("SELECT status, detail FROM dingtalk_logs ORDER BY id DESC LIMIT 1").fetchone()
            self.assertEqual(log[0], "pending")
            self.assertFalse(json.loads(log[1])["auto_publish"])
        finally:
            db.execute("INSERT INTO settings (key, value) VALUES ('dingtalk_worker_auto_publish', '1') "
                       "ON CONFLICT(key) DO UPDATE SET value = '1'")
            db.commit()
            db.close()

    def test_3c_sender_allowlist_keeps_blocked_messages_out_of_model_and_context(self):
        """某群只收白名单发送人：别人消息不进转写、不进上下文、不产生待办；游标/已读照常前进。"""
        from datetime import datetime, timedelta, timezone
        cn = timezone(timedelta(hours=8))
        now_ms = int(time.time() * 1000)
        stamp = lambda ms: datetime.fromtimestamp(ms / 1000, cn).strftime("%Y-%m-%d %H:%M:%S")
        self.set_state({"people": [{"userId": "dt-wang", "name": "王同学"}], "messages": {"g-att": [
            {"messageId": "att-a1", "sender": "过俊杰", "senderId": "guo-id", "text": "@所有人 这周六写一篇行动体悟总结",
             "createTime": stamp(now_ms - 20000)},
            {"messageId": "att-b1", "sender": "李同学", "senderId": "li-id", "text": "BLOCKED_ONE 明天交实验报告",
             "createTime": stamp(now_ms - 19000)},
            {"messageId": "att-a2", "sender": "过俊杰", "senderId": "guo-id", "text": "周六晚8点前交",
             "createTime": stamp(now_ms - 18000)},
            {"messageId": "att-b2", "sender": "周同学", "senderId": "zhou-id", "text": "BLOCKED_TWO 我请假",
             "createTime": stamp(now_ms - 17000)},
        ]}})
        FakeModel.prompts.clear()
        FakeModel.reply = json.dumps([{"title": "写行动体悟总结", "due_at": "2099-12-19T23:59", "channel": "全体通用",
                                       "evidence": [1], "reason": "@所有人布置的全班写作作业"}], ensure_ascii=False)
        db = self.db()
        env = dict(DINGTALK_GROUPS="g-att", DINGTALK_GROUP_SENDERS="g-att: 过 俊 杰", DINGTALK_GROUP_NAMES="g-att:世界名校组")
        res = self.worker(**env)
        self.assertEqual(res["ingested"], 1)
        self.assertEqual(res["ingest_stats"]["blocked"], 2)
        self.assertEqual(res["ingest_stats"]["per_group"]["g-att"]["blocked"], 2)
        prompt = FakeModel.prompts[-1]
        self.assertIn("写一篇行动体悟总结", prompt)
        self.assertIn("世界名校组", prompt)  # 群名带给模型当上下文
        for blocked in ("BLOCKED_ONE", "BLOCKED_TWO", "李同学", "周同学"):
            self.assertNotIn(blocked, prompt)  # 被屏蔽的消息和发送人都不进模型转写
        self.assertEqual(
            db.execute("SELECT approval_status FROM class_tasks WHERE title = '写行动体悟总结'").fetchone()[0],
            "approved",
        )
        # 游标越过最后一条（被屏蔽的）消息，4 条都记为已读
        cursor = db.execute("SELECT value FROM settings WHERE key = 'dt_cursor:g-att'").fetchone()[0]
        self.assertEqual(cursor, stamp(now_ms - 17000).replace(" ", "T") + "+08:00")
        seen = {r[0] for r in db.execute("SELECT msg_id FROM dingtalk_seen WHERE msg_id LIKE 'att-%'")}
        self.assertEqual(seen, {"att-a1", "att-b1", "att-a2", "att-b2"})

        # 第二轮只有被屏蔽的消息：不调用模型，但游标和已读照样前进
        n_prompts = len(FakeModel.prompts)
        self.set_state({"people": [{"userId": "dt-wang", "name": "王同学"}], "messages": {"g-att": [
            {"messageId": "att-b3", "sender": "李同学", "senderId": "li-id", "text": "BLOCKED_THREE 我报备离开教室",
             "createTime": stamp(now_ms - 1000)},
        ]}})
        FakeModel.reply = "[]"
        res = self.worker(**env)
        self.assertEqual(len(FakeModel.prompts), n_prompts)
        self.assertEqual(res["ingested"], 0)
        self.assertEqual(res["ingest_stats"]["batches"], 0)
        self.assertEqual(res["ingest_stats"]["blocked"], 1)
        cursor = db.execute("SELECT value FROM settings WHERE key = 'dt_cursor:g-att'").fetchone()[0]
        self.assertEqual(cursor, stamp(now_ms - 1000).replace(" ", "T") + "+08:00")
        self.assertEqual(db.execute("SELECT COUNT(*) FROM dingtalk_seen WHERE msg_id = 'att-b3'").fetchone()[0], 1)

        # 第三轮过俊杰又发了一条：上下文里只有过俊杰的允许消息，被屏蔽的（哪怕更近）也没有混进来
        self.set_state({"people": [{"userId": "dt-wang", "name": "王同学"}], "messages": {"g-att": [
            {"messageId": "att-a1", "sender": "过俊杰", "senderId": "guo-id", "text": "@所有人 这周六写一篇行动体悟总结",
             "createTime": stamp(now_ms - 20000)},
            {"messageId": "att-b1", "sender": "李同学", "senderId": "li-id", "text": "BLOCKED_ONE 明天交实验报告",
             "createTime": stamp(now_ms - 19000)},
            {"messageId": "att-a2", "sender": "过俊杰", "senderId": "guo-id", "text": "周六晚8点前交",
             "createTime": stamp(now_ms - 18000)},
            {"messageId": "att-b3", "sender": "李同学", "senderId": "li-id", "text": "BLOCKED_THREE 我报备离开教室",
             "createTime": stamp(now_ms - 1000)},
            {"messageId": "att-a3", "sender": "过俊杰", "senderId": "guo-id", "text": "再提醒一下周六的总结",
             "createTime": stamp(now_ms - 500)},
        ]}})
        res = self.worker(**env)
        prompt = FakeModel.prompts[-1]
        self.assertIn("再提醒一下周六的总结", prompt)
        self.assertIn("这周六写一篇行动体悟总结", prompt)  # 允许发送人的旧消息仍可当上下文
        self.assertNotIn("BLOCKED_ONE", prompt)
        self.assertNotIn("BLOCKED_THREE", prompt)
        db.close()

    def test_3d_empty_allowlist_blocks_all_safely_without_sticking_cursor(self):
        """群在配置里但名单为空：一条都不收、不调用模型，游标/已读照常推进。"""
        from datetime import datetime, timedelta, timezone
        cn = timezone(timedelta(hours=8))
        now_ms = int(time.time() * 1000)
        stamp = lambda ms: datetime.fromtimestamp(ms / 1000, cn).strftime("%Y-%m-%d %H:%M:%S")
        self.set_state({"people": [{"userId": "dt-wang", "name": "王同学"}], "messages": {"g-empty": [
            {"messageId": "empty-1", "sender": "王老师", "senderId": "s1", "text": "@所有人 明晚前交作业",
             "createTime": stamp(now_ms - 5000)},
        ]}})
        FakeModel.prompts.clear()
        FakeModel.reply = "[]"
        db = self.db()
        res = self.worker(DINGTALK_GROUPS="g-empty", DINGTALK_GROUP_SENDERS="g-empty:")
        self.assertEqual(FakeModel.prompts, [])
        self.assertEqual(res["ingested"], 0)
        self.assertEqual(res["ingest_stats"]["batches"], 0)
        self.assertEqual(res["ingest_stats"]["blocked"], 1)
        cursor = db.execute("SELECT value FROM settings WHERE key = 'dt_cursor:g-empty'").fetchone()[0]
        self.assertEqual(cursor, stamp(now_ms - 5000).replace(" ", "T") + "+08:00")
        self.assertEqual(db.execute("SELECT COUNT(*) FROM dingtalk_seen WHERE msg_id = 'empty-1'").fetchone()[0], 1)
        self.assertEqual(db.execute("SELECT COUNT(*) FROM class_tasks WHERE title LIKE '%交作业%'").fetchone()[0], 0)
        db.close()

    def test_3e_expired_pending_hidden_from_review_queue_but_not_deleted(self):
        """已过截止时间的 pending 不再显示/计数（存量脏数据不删除，也不阻塞新流程）。"""
        h = self.login("301", "reviewer", admin="true")
        db = self.db()
        uid = db.execute("SELECT id FROM users WHERE username = 'reviewer'").fetchone()[0]
        pending_before = json.loads(self.request("GET", "/api/auth/me", headers=h)[3])["pending_proposals_count"]
        db.execute(
            "INSERT INTO class_tasks (title, description, due_at, channel, default_priority, approval_status, created_by, created_at, updated_at) "
            "VALUES ('过期提议E', '', '2020-01-01T09:00', '全体通用', 'medium', 'pending', ?, '2020-01-01T00:00:00', '2020-01-01T00:00:00')",
            (uid,),
        )
        db.commit()
        self.assertEqual(json.loads(self.request("GET", "/api/auth/me", headers=h)[3])["pending_proposals_count"], pending_before)
        titles = {t["title"] for t in json.loads(self.request("GET", "/api/class-tasks", headers=h)[3])["tasks"]}
        self.assertNotIn("过期提议E", titles)
        db.execute(
            "INSERT INTO class_tasks (title, description, due_at, channel, default_priority, approval_status, created_by, created_at, updated_at) "
            "VALUES ('未过期提议F', '', '2099-01-01T09:00', '全体通用', 'medium', 'pending', ?, '2026-12-16T00:00:00', '2026-12-16T00:00:00')",
            (uid,),
        )
        db.commit()
        self.assertEqual(json.loads(self.request("GET", "/api/auth/me", headers=h)[3])["pending_proposals_count"], pending_before + 1)
        titles = {t["title"] for t in json.loads(self.request("GET", "/api/class-tasks", headers=h)[3])["tasks"]}
        self.assertIn("未过期提议F", titles)
        # 过期记录只是不再显示，并没有被删/改状态
        row = db.execute("SELECT approval_status FROM class_tasks WHERE title = '过期提议E'").fetchone()
        self.assertEqual(row[0], "pending")
        db.close()

    def test_3f_open_tasks_are_given_to_model_for_dedup(self):
        """去重交给模型：还没截止的待办（已发布、待审核都算）列进提示词；过期的不列。"""
        from datetime import datetime, timedelta, timezone
        cn = timezone(timedelta(hours=8))
        now_ms = int(time.time() * 1000)
        db = self.db()
        for title, due, status in (("填写美本和英本选校名单", "2099-12-17T23:59", "approved"),
                                   ("待审的作文", "2099-12-18T23:59", "pending"),
                                   ("早就过期的事", "2020-01-01T09:00", "approved")):
            db.execute("INSERT INTO class_tasks (title, description, due_at, channel, approval_status, created_by, created_at, updated_at) "
                       "VALUES (?, '', ?, '全体通用', ?, 1, '2026-12-17T11:00', '2026-12-17T11:00')", (title, due, status))
        db.commit()
        stamp = datetime.fromtimestamp((now_ms - 5000) / 1000, cn).strftime("%Y-%m-%d %H:%M:%S")
        self.set_state({"messages": {"g-dedup": [
            {"messageId": "d1", "sender": "过俊杰", "senderId": "s1", "text": "选校还有没有填的同学，记得今天填一下哦。@所有人", "createTime": stamp}]}})
        FakeModel.prompts.clear()
        FakeModel.reply = "[]"
        self.worker(DINGTALK_GROUPS="g-dedup")
        prompt = FakeModel.prompts[-1]
        self.assertIn("2099-12-17 23:59 填写美本和英本选校名单", prompt)
        self.assertIn("2099-12-18 23:59 待审的作文", prompt)
        self.assertNotIn("早就过期的事", prompt)
        db.close()

    def test_4_quiet_hours(self):
        import importlib
        os.environ["DINGTALK_QUIET_HOURS"] = "22:30-08:30"
        sys.path.insert(0, str(APP_DIR))
        worker = importlib.import_module("dingtalk_worker")
        importlib.reload(worker)
        from datetime import datetime
        for hm, quiet in (("22:29", False), ("22:30", True), ("03:00", True), ("08:29", True), ("08:30", False), ("12:00", False)):
            h, m = map(int, hm.split(":"))
            self.assertEqual(worker.in_quiet_hours(datetime(2026, 12, 14, h, m)), quiet, hm)

if __name__ == "__main__":
    unittest.main()
