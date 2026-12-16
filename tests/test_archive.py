"""二期资料集合库（Archive）端到端测试：流式上传/下载、防窥隔离、版本留痕、模板导入与双向 DDL 挂接。"""
import http.client
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from urllib.parse import quote

from test_platform import free_port

APP_DIR = Path(__file__).resolve().parent.parent


class ArchivePhaseIITest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.port = free_port()
        env = {k: v for k, v in os.environ.items() if k not in ("SSO_SECRET", "PUBLIC_URL", "OPENAI_API_KEY")}
        env.update(
            {
                "HOST": "127.0.0.1",
                "PORT": str(cls.port),
                "DDL_DB_PATH": f"{cls.tmp.name}/archive.db",
                "PYTHONDONTWRITEBYTECODE": "1",
            }
        )
        cls.proc = subprocess.Popen(
            [sys.executable, "app.py"],
            cwd=APP_DIR,
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        for _ in range(50):
            try:
                if cls.raw_request("GET", "/api/health")[0] == 200:
                    break
            except OSError:
                time.sleep(0.1)

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        cls.proc.wait(5)
        cls.tmp.cleanup()

    @classmethod
    def raw_request(cls, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", cls.port, timeout=10)
        conn.request(method, path, body=body, headers=headers or {})
        r = conn.getresponse()
        raw = r.read()
        hdrs = {k.lower(): v for k, v in r.getheaders()}
        return r.status, hdrs, raw

    @classmethod
    def json_req(cls, method, path, body=None, cookie="", extra_headers=None):
        origin = {"Origin": f"http://127.0.0.1:{cls.port}"} if method != "GET" else {}
        hdrs = {"Content-Type": "application/json", **origin, **(extra_headers or {})}
        if cookie:
            hdrs["Cookie"] = cookie
        status, resp_hdrs, raw = cls.raw_request(
            method, path, json.dumps(body).encode("utf-8") if body is not None else None, hdrs
        )
        text = raw.decode("utf-8", "replace")
        try:
            data = json.loads(text)
        except Exception:
            data = text
        return status, resp_hdrs, data

    def login(self, username, password):
        st, hdrs, _ = self.json_req("POST", "/api/auth/login", {"username": username, "password": password})
        self.assertEqual(st, 200)
        return hdrs["set-cookie"].split(";")[0]

    def test_upload_preview_security_versions_privacy_links_and_template(self):
        admin_cookie = self.login("admin", "admin123")
        student_cookie = self.login("student", "123456")
        wang_cookie = self.login("wang", "123456")
        origin = {"Origin": f"http://127.0.0.1:{self.port}"}

        # 1. Starter libraries are only 大学申请 & AP学习 with empty folders/items; governance & template import work
        st, _, arch = self.json_req("GET", "/api/archive", cookie=student_cookie)
        self.assertEqual(st, 200)
        self.assertEqual([s["name"] for s in arch["shelves"]], ["大学申请", "AP学习"])
        self.assertEqual(arch["items"], [])
        self.assertEqual(arch["folders"], [])

        # Member submits a new library proposal -> pending until admin approves
        st, _, prop = self.json_req(
            "POST",
            "/api/archive/shelves",
            {"name": "竞赛资源", "en_label": "COMP", "tagline": "数学与物理竞赛真题"},
            cookie=student_cookie,
        )
        self.assertEqual(st, 201)
        prop_id = prop["id"]
        self.assertEqual(prop["approval_status"], "pending")

        # Another student cannot see pending shelf or upload into it; member cannot self-approve
        st, _, arch_wang = self.json_req("GET", "/api/archive", cookie=wang_cookie)
        self.assertEqual(st, 200)
        self.assertNotIn(prop_id, [s["id"] for s in arch_wang["shelves"]])
        st, _, _ = self.json_req(
            "POST",
            "/api/archive",
            {"title": "未审批库测试", "shelf": prop_id, "item_type": "link", "scope": "class", "external_url": "https://example.com"},
            cookie=wang_cookie,
        )
        self.assertEqual(st, 400)
        st, _, _ = self.json_req("PATCH", f"/api/archive/shelves/{prop_id}", {"approval_status": "approved"}, cookie=student_cookie)
        self.assertEqual(st, 403)

        # Admin approves proposal -> visible to everyone; member cannot delete approved shelf; admin cleans up
        st, _, appr = self.json_req("PATCH", f"/api/archive/shelves/{prop_id}", {"approval_status": "approved"}, cookie=admin_cookie)
        self.assertEqual(st, 200)
        self.assertTrue(appr["ok"])
        st, _, _ = self.json_req("DELETE", f"/api/archive/shelves/{prop_id}", cookie=student_cookie)
        self.assertEqual(st, 403)
        st, _, _ = self.json_req("DELETE", f"/api/archive/shelves/{prop_id}", cookie=admin_cookie)
        self.assertEqual(st, 200)

        # Create a timeline template item under 大学申请 and apply-template
        st, _, tpl_res_create = self.json_req(
            "POST",
            "/api/archive",
            {
                "title": "AP 五月大考倒计时模板",
                "shelf": "大学申请",
                "channel": "AP备考",
                "item_type": "note",
                "scope": "class",
                "template_milestones": [
                    {"title": "一模刷题复盘", "offset_days": -21, "importance": "high", "channel": "AP备考"},
                    {"title": "官方 FRQ 计时", "offset_days": -7, "importance": "medium", "channel": "AP备考"},
                ],
            },
            cookie=admin_cookie,
        )
        self.assertEqual(st, 201)
        st, _, tpl_res = self.json_req(
            "POST", f"/api/archive/{tpl_res_create['id']}/apply-template", {"target_date": "2027-05-10"}, cookie=student_cookie
        )
        self.assertEqual(st, 201)
        self.assertEqual(tpl_res["created_count"], 2)

        # 2. Mode B default: student uploads PDF -> immediately public (approved); admin can pin or delete
        pdf_bytes = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n"
        st, _, up_raw = self.raw_request(
            "POST",
            "/api/archive/upload",
            body=pdf_bytes,
            headers={
                **origin,
                "Cookie": student_cookie,
                "X-File-Name": quote("物理实验指导.pdf"),
                "Content-Type": "application/pdf",
            },
        )
        self.assertEqual(st, 201)
        up = json.loads(up_raw)

        # Student creates a shared class folder + nested subfolder + personal private folder
        st, _, cf_res = self.json_req(
            "POST",
            "/api/archive/folders",
            {"name": "同学互助实验文件夹", "description": "全班都能往里放资料", "scope": "class"},
            cookie=student_cookie,
        )
        self.assertEqual(st, 201)
        class_folder_id = cf_res["id"]

        st, _, sub_res = self.json_req(
            "POST",
            "/api/archive/folders",
            {"name": "Lab4 子文件夹", "scope": "class", "parent_id": class_folder_id},
            cookie=wang_cookie,
        )
        self.assertEqual(st, 201)
        subfolder_id = sub_res["id"]

        st, _, pf_res = self.json_req(
            "POST",
            "/api/archive/folders",
            {"name": "我的私人文件夹", "scope": "personal"},
            cookie=student_cookie,
        )
        self.assertEqual(st, 201)
        priv_folder_id = pf_res["id"]

        # Wang cannot delete student's shared folder, nor can admin see student's personal folder
        st, _, _ = self.json_req("DELETE", f"/api/archive/folders/{class_folder_id}", cookie=wang_cookie)
        self.assertEqual(st, 403)
        _, _, admin_arch0 = self.json_req("GET", "/api/archive", cookie=admin_cookie)
        self.assertFalse(any(f["id"] == priv_folder_id for f in admin_arch0["folders"]))

        st, _, created = self.json_req(
            "POST",
            "/api/archive",
            {
                "title": "AP 物理实验误差计算模板",
                "shelf": "AP学习",
                "channel": "AP物理C",
                "folder_id": subfolder_id,
                "item_type": "file",
                "scope": "class",
                "upload_id": up["upload_id"],
                "summary": "学生直接公开分享测试",
            },
            cookie=student_cookie,
        )
        self.assertEqual(st, 201)
        self.assertEqual(created["approval_status"], "approved")
        item_id = created["id"]

        # Wang immediately sees the uploaded file inside subfolder; admin can pin it
        _, _, wang_arch = self.json_req("GET", "/api/archive", cookie=wang_cookie)
        wang_item = next(x for x in wang_arch["items"] if x["id"] == item_id)
        self.assertEqual(wang_item["folder_id"], subfolder_id)

        st, _, _ = self.json_req("PATCH", f"/api/archive/{item_id}", {"is_pinned": True}, cookie=admin_cookie)
        self.assertEqual(st, 200)
        st, hdrs, raw_pdf = self.raw_request("GET", f"/api/archive/items/{item_id}/file?preview=1", headers={"Cookie": wang_cookie})
        self.assertEqual(st, 200)
        self.assertEqual(raw_pdf, pdf_bytes)
        self.assertEqual(hdrs.get("x-frame-options"), "SAMEORIGIN")
        self.assertIn("inline;", hdrs.get("content-disposition", ""))

        # Deleting parent folder deletes subfolder too and preserves the material inside (folder_id -> None)
        st, _, _ = self.json_req("DELETE", f"/api/archive/folders/{class_folder_id}", cookie=student_cookie)
        self.assertEqual(st, 200)
        _, _, wang_arch_after = self.json_req("GET", "/api/archive", cookie=wang_cookie)
        self.assertIsNone(next(x for x in wang_arch_after["items"] if x["id"] == item_id)["folder_id"])
        self.assertFalse(any(f["id"] == subfolder_id for f in wang_arch_after["folders"]))

        # DingTalk Cloud Drive link inference
        st, _, dt_link = self.json_req(
            "POST",
            "/api/archive",
            {
                "title": "AP 物理 C 课堂实验录像（钉钉云盘 2.3GB）",
                "shelf": "AP学习",
                "channel": "AP物理C",
                "item_type": "link",
                "scope": "class",
                "external_url": "https://alidocs.dingtalk.com/i/nodes/example-video",
                "declared_size": "2.3 GB",
            },
            cookie=student_cookie,
        )
        self.assertEqual(st, 201)
        _, _, wang_arch_dt = self.json_req("GET", "/api/archive", cookie=wang_cookie)
        self.assertEqual(next(x for x in wang_arch_dt["items"] if x["id"] == dt_link["id"])["link_provider"], "dingtalk")

        # Per-user broken link deduplication: clicking N times by one user only increments by 1
        st, _, rep1 = self.json_req("POST", f"/api/archive/{dt_link['id']}/report-broken", {}, cookie=wang_cookie)
        self.assertEqual(st, 200)
        self.assertFalse(rep1["already_reported"])
        self.assertEqual(rep1["link_broken_count"], 1)
        st, _, rep2 = self.json_req("POST", f"/api/archive/{dt_link['id']}/report-broken", {}, cookie=wang_cookie)
        self.assertEqual(st, 200)
        self.assertTrue(rep2["already_reported"])
        self.assertEqual(rep2["link_broken_count"], 1)
        st, _, rep3 = self.json_req("POST", f"/api/archive/{dt_link['id']}/report-broken", {}, cookie=student_cookie)
        self.assertEqual(st, 200)
        self.assertFalse(rep3["already_reported"])
        self.assertEqual(rep3["link_broken_count"], 2)
        _, _, wang_after_rep = self.json_req("GET", "/api/archive", cookie=wang_cookie)
        self.assertTrue(next(x for x in wang_after_rep["items"] if x["id"] == dt_link["id"])["reported_by_me"])

        # User can cancel their own broken report
        st, _, unrep = self.json_req("DELETE", f"/api/archive/{dt_link['id']}/report-broken", cookie=wang_cookie)
        self.assertEqual(st, 200)
        self.assertFalse(unrep["reported_by_me"])
        self.assertEqual(unrep["link_broken_count"], 1)

        # Updating external_url resets link_broken_count and clears per-user reports (even for student)
        st, _, _ = self.json_req(
            "PATCH",
            f"/api/archive/{dt_link['id']}",
            {"external_url": "https://alidocs.dingtalk.com/i/nodes/updated-video"},
            cookie=student_cookie,
        )
        self.assertEqual(st, 200)
        _, _, stu_reset = self.json_req("GET", "/api/archive", cookie=student_cookie)
        reset_item = next(x for x in stu_reset["items"] if x["id"] == dt_link["id"])
        self.assertEqual(reset_item["link_broken_count"], 0)
        self.assertFalse(reset_item["reported_by_me"])

        # Uploader/admin can also explicitly clear broken reports after verifying link works
        self.json_req("POST", f"/api/archive/{dt_link['id']}/report-broken", {}, cookie=wang_cookie)
        st, _, _ = self.json_req("PATCH", f"/api/archive/{dt_link['id']}", {"clear_broken_reports": True}, cookie=student_cookie)
        self.assertEqual(st, 200)
        _, _, after_clear = self.json_req("GET", "/api/archive", cookie=wang_cookie)
        self.assertEqual(next(x for x in after_clear["items"] if x["id"] == dt_link["id"])["link_broken_count"], 0)

        # Verify homepage still refuses framing
        st, home_hdrs, _ = self.raw_request("GET", "/")
        self.assertEqual(home_hdrs.get("x-frame-options"), "DENY")

        # 3. Private archive item strictly isolated from admin!
        st, _, up_priv_raw = self.raw_request(
            "POST",
            "/api/archive/upload",
            body=b"<html><script>alert(1)</script></html>",
            headers={
                **origin,
                "Cookie": student_cookie,
                "X-File-Name": quote("个人草稿.html"),
                "Content-Type": "text/html",
            },
        )
        self.assertEqual(st, 201)
        up_priv = json.loads(up_priv_raw)
        st, _, priv_created = self.json_req(
            "POST",
            "/api/archive",
            {
                "title": "个人秘密材料",
                "shelf": "大学申请",
                "channel": "美本申请",
                "item_type": "file",
                "scope": "personal",
                "is_private": True,
                "upload_id": up_priv["upload_id"],
            },
            cookie=student_cookie,
        )
        self.assertEqual(st, 201)
        priv_id = priv_created["id"]

        # Owner downloading .html must get attachment disposition (XSS defense)
        st, dl_hdrs, _ = self.raw_request("GET", f"/api/archive/items/{priv_id}/file", headers={"Cookie": student_cookie})
        self.assertEqual(st, 200)
        self.assertIn("attachment;", dl_hdrs.get("content-disposition", ""))

        # Admin cannot list or download student's private archive file
        _, _, admin_arch = self.json_req("GET", "/api/archive", cookie=admin_cookie)
        self.assertFalse(any(x["id"] == priv_id for x in admin_arch["items"]))
        st, _, _ = self.raw_request("GET", f"/api/archive/items/{priv_id}/file", headers={"Cookie": admin_cookie})
        self.assertEqual(st, 404)

        # 4. Version history v2 + Bidirectional link with class task
        st, _, up_v2_raw = self.raw_request(
            "POST",
            "/api/archive/upload",
            body=pdf_bytes + b"%v2",
            headers={
                **origin,
                "Cookie": student_cookie,
                "X-File-Name": quote("物理实验指导_v2.pdf"),
                "Content-Type": "application/pdf",
            },
        )
        self.assertEqual(st, 201)
        up_v2 = json.loads(up_v2_raw)
        st, _, ver_res = self.json_req(
            "POST",
            f"/api/archive/{item_id}/versions",
            {"upload_id": up_v2["upload_id"], "change_note": "补充有效数字说明"},
            cookie=student_cookie,
        )
        self.assertEqual(st, 201)
        self.assertEqual(ver_res["version_num"], 2)

        st, _, ct_res = self.json_req(
            "POST",
            "/api/class-tasks",
            {
                "title": "物理实验挂接测试任务",
                "due_at": "2026-12-28T22:00",
                "channel": "AP物理C",
                "linked_material_ids": [item_id, priv_id],  # priv_id must NOT attach to shared class task!
            },
            cookie=admin_cookie,
        )
        self.assertEqual(st, 201)
        st, _, my_tasks = self.json_req("GET", "/api/tasks/my", cookie=wang_cookie)
        linked_task = next(t for t in my_tasks["class_tasks"] if t["id"] == ct_res["id"])
        self.assertEqual([m["id"] for m in linked_task["linked_materials"]], [item_id])

        # 5. Reject unsafe javascript: URL
        st, _, _ = self.json_req(
            "POST",
            "/api/archive",
            {
                "title": "非法链接测试",
                "shelf": "AP学习",
                "item_type": "link",
                "scope": "class",
                "external_url": "javascript:alert(1)",
            },
            cookie=admin_cookie,
        )
        self.assertEqual(st, 400)


if __name__ == "__main__":
    unittest.main()
