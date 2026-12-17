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
        status, set_cookie, raw = self.request("POST", "/api/auth/login", {"username": "admin", "password": "admin123"}, origin)
        self.assertEqual(status, 200)
        # 密码登录不经过 /api/auth/me：响应带上钉钉开关，前端登录后无需刷新即可显示绑定入口
        self.assertIn("dingtalk_enabled", json.loads(raw))
        cookie = set_cookie.split(";")[0]
        self.assertTrue(cookie.startswith("champion_ddl_session="))  # 本地 http 不用 __Host- 前缀
        self.assertIn(self.request("POST", "/api/personal-tasks", {"title": "本地任务", "due_at": "2026-12-20T23:59"}, {**origin, "Cookie": cookie})[0], (200, 201))
        me = json.loads(self.request("GET", "/api/auth/me", headers={"Cookie": cookie})[2])
        self.assertFalse(me["sso_mode"])

    def test_teacher_role_progress_and_multi_committee(self):
        origin = {"Origin": f"http://127.0.0.1:{self.port}"}
        st, set_t, raw_t = self.request("POST", "/api/auth/login", {"username": "teacher", "password": "teacher123"}, origin)
        self.assertEqual(st, 200)
        t_cookie = set_t.split(";")[0]
        self.assertEqual(json.loads(raw_t)["user"]["role"], "teacher")

        # Teacher can directly publish class tasks & personal memos, and sees done/todo member rosters
        st, _, ct_raw = self.request(
            "POST",
            "/api/class-tasks",
            {"title": "老师布置：AP 考前模考", "due_at": "2026-12-25T20:00", "channel": "AP微积分BC"},
            {**origin, "Cookie": t_cookie},
        )
        self.assertEqual(st, 201)
        ct = json.loads(ct_raw)
        self.assertEqual(ct["approval_status"], "approved")

        t_tasks = json.loads(self.request("GET", "/api/tasks/my", headers={"Cookie": t_cookie})[2])
        target_ct = next(x for x in t_tasks["class_tasks"] if x["id"] == ct["id"])
        self.assertIn("todo_members", target_ct)
        self.assertIn("done_members", target_ct)
        self.assertEqual(target_ct["creator_role"], "teacher")
        self.assertTrue(len(t_tasks["personal_tasks"]) >= 1)

        # Ordinary student does NOT receive todo_members/done_members roster
        st_s, set_s, _ = self.request("POST", "/api/auth/login", {"username": "student", "password": "123456"}, origin)
        self.assertEqual(st_s, 200)
        s_cookie = set_s.split(";")[0]
        s_tasks = json.loads(self.request("GET", "/api/tasks/my", headers={"Cookie": s_cookie})[2])
        s_ct = next(x for x in s_tasks["class_tasks"] if x["id"] == ct["id"])
        self.assertNotIn("todo_members", s_ct)

        # Multi-committee: promote wang to admin while keeping admin
        st_adm, set_adm, _ = self.request("POST", "/api/auth/login", {"username": "admin", "password": "admin123"}, origin)
        self.assertEqual(st_adm, 200)
        adm_cookie = set_adm.split(";")[0]
        settings_data = json.loads(self.request("GET", "/api/admin/settings", headers={"Cookie": adm_cookie})[2])
        wang = next(m for m in settings_data["members"] if m["username"] == "wang")
        st_role, _, _ = self.request(
            "PATCH",
            f"/api/admin/users/{wang['id']}/role",
            {"role": "admin"},
            {**origin, "Cookie": adm_cookie},
        )
        self.assertEqual(st_role, 200)
        settings_after = json.loads(self.request("GET", "/api/admin/settings", headers={"Cookie": t_cookie})[2])
        admin_roles = [m for m in settings_after["members"] if m["role"] == "admin"]
        self.assertGreaterEqual(len(admin_roles), 2)

        # Teacher has archive library creation privileges too
        st_sh, _, sh_raw = self.request(
            "POST",
            "/api/archive/shelves",
            {"name": "教师精品讲义", "en_label": "FACULTY"},
            {**origin, "Cookie": t_cookie},
        )
        self.assertEqual(st_sh, 201)
        self.assertEqual(json.loads(sh_raw)["approval_status"], "approved")

    def test_project_lead_scoped_permissions(self):
        origin = {"Origin": f"http://127.0.0.1:{self.port}"}
        st_adm, set_adm, _ = self.request("POST", "/api/auth/login", {"username": "admin", "password": "admin123"}, origin)
        self.assertEqual(st_adm, 200)
        adm_cookie = set_adm.split(";")[0]

        settings_data = json.loads(self.request("GET", "/api/admin/settings", headers={"Cookie": adm_cookie})[2])
        li = next(m for m in settings_data["members"] if m["username"] == "li")

        # Main committee appoints li as project lead for AP物理C ONLY
        st_set, _, _ = self.request(
            "PATCH",
            f"/api/admin/users/{li['id']}/role",
            {"role": "lead", "managed_channels": ["AP物理C"]},
            {**origin, "Cookie": adm_cookie},
        )
        self.assertEqual(st_set, 200)

        st_li, set_li, raw_li = self.request("POST", "/api/auth/login", {"username": "li", "password": "123456"}, origin)
        self.assertEqual(st_li, 200)
        li_user = json.loads(raw_li)["user"]
        self.assertEqual(li_user["role"], "lead")
        self.assertEqual(li_user["managed_channels"], ["AP物理C"])
        li_cookie = set_li.split(";")[0]

        # 1. Lead can directly publish & edit AP物理C class DDL, while 英语文学 stays pending & locked
        st_phys, _, phys_raw = self.request(
            "POST",
            "/api/class-tasks",
            {"title": "物理实验加测安排", "due_at": "2026-12-26T21:00", "channel": "AP物理C"},
            {**origin, "Cookie": li_cookie},
        )
        self.assertEqual(st_phys, 201)
        phys_task = json.loads(phys_raw)
        self.assertEqual(phys_task["approval_status"], "approved")

        st_eng, _, eng_raw = self.request(
            "POST",
            "/api/class-tasks",
            {"title": "非负责科目提议", "due_at": "2026-12-26T21:00", "channel": "英语文学"},
            {**origin, "Cookie": li_cookie},
        )
        self.assertEqual(st_eng, 201)
        self.assertEqual(json.loads(eng_raw)["approval_status"], "pending")

        # Admin creates an approved 英语文学 task; lead CANNOT edit or delete it (403)
        _, _, adm_eng_raw = self.request(
            "POST",
            "/api/class-tasks",
            {"title": "英语文学正式任务", "due_at": "2026-12-27T21:00", "channel": "英语文学"},
            {**origin, "Cookie": adm_cookie},
        )
        adm_eng_id = json.loads(adm_eng_raw)["id"]
        self.assertEqual(
            self.request("PATCH", f"/api/class-tasks/{adm_eng_id}", {"title": "越权修改"}, {**origin, "Cookie": li_cookie})[0],
            403,
        )
        self.assertEqual(
            self.request("DELETE", f"/api/class-tasks/{adm_eng_id}", headers={**origin, "Cookie": li_cookie})[0],
            403,
        )
        # Lead CAN edit their own project task
        self.assertEqual(
            self.request("PATCH", f"/api/class-tasks/{phys_task['id']}", {"title": "物理实验加测安排（已更新）"}, {**origin, "Cookie": li_cookie})[0],
            200,
        )

        # 2. Lead CANNOT modify global settings, member roles, or directly activate archive libraries
        self.assertEqual(
            self.request("PATCH", "/api/admin/settings", {"class_name": "篡改"}, {**origin, "Cookie": li_cookie})[0],
            403,
        )
        st_lsh, _, lsh_raw = self.request(
            "POST",
            "/api/archive/shelves",
            {"name": "负责人申请新库", "en_label": "REQ"},
            {**origin, "Cookie": li_cookie},
        )
        self.assertEqual(st_lsh, 201)
        self.assertEqual(json.loads(lsh_raw)["approval_status"], "pending")

        # 3. Lead CAN pin AP物理C archive items, CANNOT pin 英语文学 archive items
        st_ap, _, ap_arch = self.request(
            "POST",
            "/api/archive",
            {
                "title": "AP 物理C 考点汇总",
                "shelf": "AP学习",
                "channel": "AP物理C",
                "item_type": "note",
                "scope": "class",
                "body_md": "物理重点整理",
            },
            {**origin, "Cookie": adm_cookie},
        )
        self.assertEqual(st_ap, 201)
        ap_id = json.loads(ap_arch)["id"]
        self.assertEqual(self.request("PATCH", f"/api/archive/{ap_id}", {"is_pinned": True}, {**origin, "Cookie": li_cookie})[0], 200)

        st_en, _, en_arch = self.request(
            "POST",
            "/api/archive",
            {
                "title": "英语文学参考资料",
                "shelf": "AP学习",
                "channel": "英语文学",
                "item_type": "note",
                "scope": "class",
                "body_md": "文学笔记",
            },
            {**origin, "Cookie": adm_cookie},
        )
        self.assertEqual(st_en, 201)
        en_id = json.loads(en_arch)["id"]
        self.assertEqual(self.request("PATCH", f"/api/archive/{en_id}", {"is_pinned": True}, {**origin, "Cookie": li_cookie})[0], 403)


if __name__ == "__main__":
    unittest.main()
