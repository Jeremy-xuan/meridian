"""社团模式的端到端测试：起一个真实的服务进程（临时数据库），模拟社团网站签发的登录回调。

覆盖：社团账号登录、班委按论坛群组判定、本地密码/注册/演示账号关闭、写请求来源校验、
钉钉签名的时间戳校验、AI 配置来自环境变量。只用标准库：python -m unittest discover -s tests
"""
import base64
import hashlib
import hmac
import http.client
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.parse
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent.parent
SSO_SECRET = "s" * 64
PUBLIC_URL = "https://ddl.example.test"


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class PlatformModeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.port = free_port()
        env = {
            **os.environ,
            "HOST": "127.0.0.1",
            "PORT": str(cls.port),
            "DDL_DB_PATH": f"{cls.tmp.name}/test.db",
            "SITE_URL": "https://club.example.test",
            "PUBLIC_URL": PUBLIC_URL,
            "SSO_SECRET": SSO_SECRET,
            "SESSION_SECRET": "t" * 64,
            "ADMIN_GROUPS": "class_committee",
            "OPENAI_BASE_URL": "http://127.0.0.1:9/v1",
            "OPENAI_API_KEY": "sk-module-token",
            "AI_MODEL": "deepseek-flash",
            "PYTHONDONTWRITEBYTECODE": "1",
        }
        cls.proc = subprocess.Popen([sys.executable, "app.py"], cwd=APP_DIR, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(50):
            try:
                if cls.request("GET", "/api/health")[0] == 200:
                    break
            except OSError:
                time.sleep(0.1)
        else:
            raise RuntimeError("server did not start")

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        cls.proc.wait(5)
        cls.tmp.cleanup()

    @classmethod
    def request(cls, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", cls.port, timeout=5)
        data = json.dumps(body).encode() if body is not None else None
        h = {"Content-Type": "application/json", **(headers or {})}
        conn.request(method, path, body=data, headers=h)
        r = conn.getresponse()
        return r.status, dict(r.getheaders()), r.getheader("Set-Cookie", ""), r.read().decode("utf-8", "replace")

    def login(self, external_id, username, groups="", admin="false"):
        """走一遍 /login → 社团网站（这里由测试代签）→ /sso_callback，返回本站会话 cookie。"""
        status, headers, set_cookie, _ = self.request("GET", "/login")
        self.assertEqual(status, 302)
        loc = urllib.parse.urlparse(headers["Location"])
        self.assertEqual(f"{loc.scheme}://{loc.netloc}{loc.path}", "https://club.example.test/session/sso_provider")
        req = dict(urllib.parse.parse_qsl(base64.b64decode(urllib.parse.parse_qs(loc.query)["sso"][0]).decode()))
        self.assertEqual(req["return_sso_url"], PUBLIC_URL + "/sso_callback")
        nonce_cookie = set_cookie.split(";")[0]
        payload = base64.b64encode(urllib.parse.urlencode({
            "nonce": req["nonce"], "external_id": external_id, "username": username,
            "name": username.title(), "groups": groups, "admin": admin,
        }).encode()).decode()
        sig = hmac.new(SSO_SECRET.encode(), payload.encode(), hashlib.sha256).hexdigest()
        status, headers, set_cookie, _ = self.request("GET", "/sso_callback?" + urllib.parse.urlencode({"sso": payload, "sig": sig}), headers={"Cookie": nonce_cookie})
        self.assertEqual(status, 302)
        self.assertIn("Secure", set_cookie)
        return set_cookie.split(";")[0]

    def me(self, cookie):
        return json.loads(self.request("GET", "/api/auth/me", headers={"Cookie": cookie})[3])

    # ---------- 账号 ----------
    def test_no_demo_accounts_and_no_local_login(self):
        self.assertEqual(self.request("POST", "/api/auth/login", {"username": "admin", "password": "admin123"}, {"Origin": PUBLIC_URL})[0], 404)
        self.assertEqual(self.request("POST", "/api/auth/register", {"username": "x", "invite_code": "CHAMPION2026"}, {"Origin": PUBLIC_URL})[0], 404)
        anon = json.loads(self.request("GET", "/api/auth/me")[3])
        self.assertIsNone(anon["user"])
        self.assertEqual(anon["login_url"], "/login")

    def test_member_and_committee_roles_follow_forum_groups(self):
        member = self.me(self.login("101", "alice", groups="trust_level_0"))
        self.assertEqual(member["user"]["role"], "member")
        committee = self.me(self.login("102", "bob", groups="trust_level_1,class_committee"))
        self.assertEqual(committee["user"]["role"], "admin")
        forum_admin = self.me(self.login("103", "carol", admin="true"))
        self.assertEqual(forum_admin["user"]["role"], "admin")
        # 移出群组后再登录，班委身份随之取消
        again = self.me(self.login("102", "bob", groups="trust_level_1"))
        self.assertEqual(again["user"]["role"], "member")
        self.assertEqual(again["user"]["id"], committee["user"]["id"])

    def test_forged_callback_is_rejected(self):
        _, _, set_cookie, _ = self.request("GET", "/login")
        payload = base64.b64encode(b"nonce=x&external_id=1&username=eve&admin=true").decode()
        bad_sig = hmac.new(b"wrong", payload.encode(), hashlib.sha256).hexdigest()
        status = self.request("GET", "/sso_callback?" + urllib.parse.urlencode({"sso": payload, "sig": bad_sig}), headers={"Cookie": set_cookie.split(";")[0]})[0]
        self.assertEqual(status, 400)

    def test_role_and_password_admin_endpoints_are_disabled(self):
        cookie = self.login("104", "dave", admin="true")
        h = {"Cookie": cookie, "Origin": PUBLIC_URL}
        self.assertEqual(self.request("PATCH", "/api/admin/users/1/role", {"role": "admin"}, h)[0], 409)
        self.assertEqual(self.request("POST", "/api/admin/users/1/reset-password", {"new_password": "123456"}, h)[0], 409)

    # ---------- 写请求来源 ----------
    def test_cross_origin_writes_are_rejected(self):
        cookie = self.login("105", "erin")
        task = {"title": "测试任务", "due_at": "2026-12-20T23:59"}
        self.assertEqual(self.request("POST", "/api/personal-tasks", task, {"Cookie": cookie, "Origin": "https://other.example.test"})[0], 403)
        self.assertEqual(self.request("POST", "/api/personal-tasks", task, {"Cookie": cookie, "Sec-Fetch-Site": "same-site"})[0], 403)
        self.assertIn(self.request("POST", "/api/personal-tasks", task, {"Cookie": cookie, "Origin": PUBLIC_URL})[0], (200, 201))

    # ---------- 钉钉签名 ----------
    def test_dingtalk_signature_must_be_fresh(self):
        cookie = self.login("106", "frank", admin="true")
        h = {"Cookie": cookie, "Origin": PUBLIC_URL}
        self.assertEqual(self.request("PATCH", "/api/admin/dingtalk-settings", {"dingtalk_secret": "dt-secret"}, h)[0], 200)

        def signed(ts_ms):
            sign = base64.b64encode(hmac.new(b"dt-secret", f"{ts_ms}\ndt-secret".encode(), hashlib.sha256).digest()).decode()
            return self.request("POST", "/api/integrations/dingtalk", {"text": {"content": "收到"}, "senderNick": "测试"}, {"timestamp": str(ts_ms), "sign": sign})[0]

        now_ms = int(time.time() * 1000)
        self.assertEqual(signed(now_ms), 200)
        self.assertEqual(signed(now_ms - 2 * 3600 * 1000), 401)

    # ---------- AI 审查报告里的修复 ----------
    def test_cookies_use_host_prefix_and_pages_refuse_framing(self):
        cookie = self.login("108", "heidi")
        self.assertTrue(cookie.startswith("__Host-"))
        _, headers, _, _ = self.request("GET", "/")
        self.assertEqual(headers.get("X-Frame-Options"), "DENY")
        self.assertIn("frame-ancestors 'none'", headers.get("Content-Security-Policy", ""))

    def test_write_without_origin_or_fetch_metadata_is_rejected(self):
        cookie = self.login("109", "ivan")
        task = {"title": "无来源", "due_at": "2026-12-20T23:59"}
        self.assertEqual(self.request("POST", "/api/personal-tasks", task, {"Cookie": cookie})[0], 403)
        self.assertIn(self.request("POST", "/api/personal-tasks", task, {"Cookie": cookie, "Origin": "https://DDL.example.test:443"})[0], (200, 201))

    def test_groups_with_spaces_and_malformed_callback(self):
        self.assertEqual(self.me(self.login("110", "judy", groups="trust_level_1, class_committee"))["user"]["role"], "admin")
        _, _, set_cookie, _ = self.request("GET", "/login")
        payload = base64.b64encode(b"nonce=whatever&username=x").decode()
        sig = hmac.new(SSO_SECRET.encode(), payload.encode(), hashlib.sha256).hexdigest()
        status = self.request("GET", "/sso_callback?" + urllib.parse.urlencode({"sso": payload, "sig": sig}), headers={"Cookie": set_cookie.split(";")[0]})[0]
        self.assertEqual(status, 400)

    def test_renamed_forum_user_frees_the_username(self):
        self.login("111", "kate")
        newcomer = self.me(self.login("112", "kate"))  # 111 在论坛改了名，112 拿到了 kate
        self.assertEqual(newcomer["user"]["username"], "kate")

    def test_personal_tasks_default_private_and_logs_for_committee_only(self):
        cookie = self.login("113", "leo")
        h = {"Cookie": cookie, "Origin": PUBLIC_URL}
        self.assertIn(self.request("POST", "/api/personal-tasks", {"title": "不传隐私字段", "due_at": "2026-12-20T23:59"}, h)[0], (200, 201))
        mine = json.loads(self.request("GET", "/api/tasks/my", headers={"Cookie": cookie})[3])
        task = next(t for t in mine["personal_tasks"] if t["title"] == "不传隐私字段")
        self.assertFalse(task["is_private"])
        self.assertEqual(json.loads(self.request("GET", "/api/integrations/logs", headers={"Cookie": cookie})[3])["logs"], [])

    def test_legacy_local_account_is_not_accepted(self):
        import sqlite3
        db = sqlite3.connect(f"{self.tmp.name}/test.db")
        cur = db.execute("INSERT INTO users (username, display_name, password_hash, role, subscribed_channels, created_at) VALUES ('oldadmin', '旧班委', 'x', 'admin', '[]', '2026-01-01T00:00:00')")
        db.commit()
        uid = cur.lastrowid
        db.close()
        raw = base64.urlsafe_b64encode(json.dumps({"uid": uid, "exp": int(time.time()) + 3600}, separators=(",", ":")).encode()).decode()
        token = f"{raw}.{hmac.new(('t' * 64).encode(), raw.encode(), hashlib.sha256).hexdigest()}"
        cookie_name = self.login("114", "mia").split("=")[0]
        self.assertIsNone(self.me(f"{cookie_name}={token}")["user"])

    # ---------- AI ----------
    def test_ai_settings_come_from_platform(self):
        cookie = self.login("107", "grace", admin="true")
        h = {"Cookie": cookie, "Origin": PUBLIC_URL}
        self.request("PATCH", "/api/admin/dingtalk-settings", {"ai_api_base": "https://evil.example/v1", "ai_api_key": "sk-x"}, h)
        dt = json.loads(self.request("GET", "/api/admin/dingtalk-settings", headers={"Cookie": cookie})[3])
        self.assertTrue(dt["ai_from_platform"])
        self.assertEqual(dt["ai_api_base"], "http://127.0.0.1:9/v1")
        self.assertNotIn("sk-module-token", json.dumps(dt))


if __name__ == "__main__":
    unittest.main()
