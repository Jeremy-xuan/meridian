"""本地模式（没设置 SSO_SECRET，作者在自己电脑上开发用）的回归测试：演示账号能登录、本站来源能写。"""
import http.client
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

from test_platform import free_port

APP_DIR = Path(__file__).resolve().parent.parent


class LocalModeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.port = free_port()
        env = {k: v for k, v in os.environ.items() if k not in ("SSO_SECRET", "PUBLIC_URL", "OPENAI_API_KEY")}
        env.update({"HOST": "127.0.0.1", "PORT": str(cls.port), "DDL_DB_PATH": f"{cls.tmp.name}/local.db", "PYTHONDONTWRITEBYTECODE": "1"})
        cls.proc = subprocess.Popen([sys.executable, "app.py"], cwd=APP_DIR, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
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
        cls.tmp.cleanup()

    @classmethod
    def request(cls, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", cls.port, timeout=5)
        conn.request(method, path, body=json.dumps(body).encode() if body is not None else None, headers={"Content-Type": "application/json", **(headers or {})})
        r = conn.getresponse()
        return r.status, r.getheader("Set-Cookie", ""), r.read().decode("utf-8", "replace")

    def test_demo_login_and_same_origin_write(self):
        origin = {"Origin": f"http://127.0.0.1:{self.port}"}
        status, set_cookie, _ = self.request("POST", "/api/auth/login", {"username": "admin", "password": "admin123"}, origin)
        self.assertEqual(status, 200)
        cookie = set_cookie.split(";")[0]
        self.assertTrue(cookie.startswith("champion_ddl_session="))  # 本地 http 不用 __Host- 前缀
        self.assertIn(self.request("POST", "/api/personal-tasks", {"title": "本地任务", "due_at": "2026-12-20T23:59"}, {**origin, "Cookie": cookie})[0], (200, 201))
        me = json.loads(self.request("GET", "/api/auth/me", headers={"Cookie": cookie})[2])
        self.assertFalse(me["sso_mode"])


if __name__ == "__main__":
    unittest.main()
