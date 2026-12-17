import base64
import hashlib
import hmac
import json
import mimetypes
import os
import re
import secrets
import time
from datetime import datetime, timedelta, timezone
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import sqlite3
from pathlib import Path
from urllib.parse import parse_qs, parse_qsl, quote, urlencode, urlparse

from archive import (
    INLINE_PREVIEW_EXTS,
    add_archive_version,
    apply_archive_template,
    can_view_item,
    create_archive_folder,
    create_archive_item,
    create_archive_shelf,
    delete_archive_folder,
    delete_archive_item,
    delete_archive_shelf,
    get_linked_materials_map,
    list_archive_payload,
    report_archive_broken,
    stream_upload_to_disk,
    sync_links_for_task,
    unreport_archive_broken,
    update_archive_folder,
    update_archive_item,
    update_archive_shelf,
)
from db import (
    BASE_DIR,
    binding_code_hash,
    can_manage_channel,
    get_channels,
    get_conn,
    get_managed_channels,
    get_setting,
    get_uploads_dir,
    hash_password,
    init_db,
    is_staff,
    now_iso,
    serialize_user,
    set_setting,
    verify_password,
    worker_auto_publish_enabled,
)
from ingestor import extract_dingtalk_tasks

STATIC_DIR = BASE_DIR / "static"
SESSION_COOKIE = "champion_ddl_session"
SESSION_TTL_SECONDS = 60 * 60 * 24 * 14  # 14 days
VALID_PRIORITIES = {"high", "medium", "low"}
VALID_CLASS_STATUSES = {"todo", "done", "ignored"}
VALID_PERSONAL_STATUSES = {"todo", "done"}

CN_TZ = timezone(timedelta(hours=8))  # 业务时间统一按北京时间（容器 TZ 不能假设）


def _cn_now_stamp() -> str:
    """当前北京时间，格式与 class_tasks.due_at 一致（YYYY-MM-DDTHH:MM）。"""
    return datetime.now(CN_TZ).strftime("%Y-%m-%dT%H:%M")

# ---------- 接入社团网站（aiforus.cv）----------
# 设置了 SSO_SECRET 就是"社团模式"：用社团账号登录，本模块不再有密码、注册、邀请码和演示账号。
# 不设置就是原来的本地模式（自带账号和演示数据），方便作者在自己电脑上开发。
SITE_URL = os.environ.get("SITE_URL", "https://aiforus.cv").rstrip("/")  # 社团网站，也是登录中心
PUBLIC_URL = os.environ.get("PUBLIC_URL", "").rstrip("/")  # 本模块对外地址，如 https://ddl.aiforus.cv
SSO_SECRET = os.environ.get("SSO_SECRET", "")  # 站长登记模块时发的专用登录密钥
SSO_MODE = bool(SSO_SECRET)
# 论坛里哪些群组的成员算班委/老师（逗号分隔）；论坛管理员始终算班委。每次登录按论坛重新判定。
ADMIN_GROUPS = {g.strip() for g in os.environ.get("ADMIN_GROUPS", "").split(",") if g.strip()}
TEACHER_GROUPS = {g.strip() for g in os.environ.get("TEACHER_GROUPS", "").split(",") if g.strip()}
NONCE_COOKIE = "champion_ddl_nonce"
COOKIE_SECURE = "; Secure" if PUBLIC_URL.startswith("https://") else ""
if COOKIE_SECURE:
    # __Host- 前缀的 cookie 只能由本站自己设置，*.aiforus.cv 下的其他模块覆盖不了
    SESSION_COOKIE = "__Host-" + SESSION_COOKIE
    NONCE_COOKIE = "__Host-" + NONCE_COOKIE
# 平台发的 AI 令牌（OpenAI 兼容格式）。设置了就用它，班委不用、也不能在网页上填 key。
AI_FROM_ENV = bool(os.environ.get("OPENAI_API_KEY"))
# 这些接口由外部程序调用（钉钉机器人、桥接脚本），用 token 或签名鉴权，不检查浏览器来源
MACHINE_PATHS = {"/api/integrations/dingtalk", "/api/integrations/ingest"}
# 钉钉 worker（dingtalk_worker.py）在跑时打开：显示"绑定钉钉"，接受绑定申请
DINGTALK_ENABLED = os.environ.get("DINGTALK_ENABLED") == "1"

mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("application/json", ".json")
mimetypes.add_type("image/svg+xml", ".svg")


def get_session_secret() -> str:
    env_secret = os.environ.get("SESSION_SECRET")
    if env_secret:
        return env_secret
    conn = get_conn()
    try:
        return get_setting(conn, "session_secret", "fallback-dev-secret")
    finally:
        conn.close()


def create_session_token(user_id: int) -> str:
    payload = {"uid": user_id, "exp": int(time.time()) + SESSION_TTL_SECONDS}
    raw = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode("utf-8")).decode("ascii")
    sig = hmac.new(get_session_secret().encode("utf-8"), raw.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{raw}.{sig}"


def verify_session_token(token: str) -> int | None:
    try:
        raw, sig = token.split(".", 1)
        expected = hmac.new(get_session_secret().encode("utf-8"), raw.encode("ascii"), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected):
            return None
        payload = json.loads(base64.urlsafe_b64decode(raw.encode("ascii")).decode("utf-8"))
        if payload.get("exp", 0) < int(time.time()):
            return None
        return int(payload["uid"])
    except Exception:
        return None


def validate_due_at(value: str) -> str | None:
    if not isinstance(value, str):
        return None
    s = value.strip()
    if not s:
        return None
    for fmt in ("%Y-%m-%dT%H:%M", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            dt = datetime.strptime(s, fmt)
            if fmt == "%Y-%m-%d":
                dt = dt.replace(hour=23, minute=59)
            return dt.strftime("%Y-%m-%dT%H:%M")
        except ValueError:
            continue
    return None


def escape_ics(text: str) -> str:
    return (
        (text or "")
        .replace("\\", "\\\\")
        .replace("\r\n", "\\n")
        .replace("\n", "\\n")
        .replace(",", "\\,")
        .replace(";", "\\;")
    )


def normalize_tags_to_str(raw) -> str:
    if raw is None:
        return ""
    if isinstance(raw, list):
        parts = [str(x).strip().lstrip("#") for x in raw]
    else:
        parts = [p.strip().lstrip("#") for p in re.split(r"[,，\s]+", str(raw))]
    seen = []
    for p in parts:
        if p and len(p) <= 16 and p not in seen:
            seen.append(p)
        if len(seen) >= 5:
            break
    return ",".join(seen)


def same_origin(a: str, b: str) -> bool:
    """按 协议 + 主机（不分大小写）+ 端口（补上默认端口）比较两个来源。"""
    def norm(u: str):
        p = urlparse(u)
        return p.scheme.lower(), (p.hostname or "").lower(), p.port or {"https": 443, "http": 80}.get(p.scheme.lower())
    try:
        return norm(a) == norm(b)
    except ValueError:
        return False


def split_tags(raw: str | None) -> list[str]:
    if not raw:
        return []
    return [t for t in str(raw).split(",") if t]


class DDLHandler(BaseHTTPRequestHandler):
    server_version = "ChampionDDL/1.0"

    def log_message(self, format, *args):
        ts = datetime.now().strftime("%H:%M:%S")
        line = re.sub(r"([?&]token=)[^&\s\"]+", r"\1***", format % args)  # webhook token 不进日志
        print(f"[{ts}] {self.address_string()} - {line}")

    def end_headers(self):
        # 不允许别的网站把本站放进 iframe（防点击劫持：被嵌入的页面发出的请求 Origin 仍是本站）
        if getattr(self, "_allow_sameorigin_frame", False):
            self.send_header("X-Frame-Options", "SAMEORIGIN")
            self.send_header("Content-Security-Policy", "frame-ancestors 'self'; script-src 'none'")
        else:
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Content-Security-Policy", "frame-ancestors 'none'")
        super().end_headers()

    # ---------- Helpers ----------

    def send_json(self, data: dict | list, status: int = 200, extra_headers: list[tuple[str, str]] | None = None):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if extra_headers:
            for k, v in extra_headers:
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def send_error_json(self, message: str, status: int = 400):
        self.send_json({"error": message}, status=status)

    def read_json_body(self) -> dict | None:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return None
        if length <= 0:
            return {}
        if length > 1024 * 1024:
            self.send_error_json("请求体过大", 413)
            return None
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
            return data if isinstance(data, dict) else None
        except Exception:
            self.send_error_json("请求 JSON 格式不正确", 400)
            return None

    def get_current_user(self, conn):
        cookie_header = self.headers.get("Cookie", "")
        if not cookie_header:
            return None
        c = cookies.SimpleCookie()
        try:
            c.load(cookie_header)
        except Exception:
            return None
        morsel = c.get(SESSION_COOKIE)
        if not morsel:
            return None
        uid = verify_session_token(morsel.value)
        if not uid:
            return None
        row = conn.execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone()
        if row and SSO_MODE and row["forum_id"] is None:
            return None  # 社团模式下，旧的本地账号（包括演示账号）一律不认
        return row

    def require_auth(self, conn):
        user = self.get_current_user(conn)
        if not user:
            self.send_error_json("请先登录账号", 401)
            return None
        return user

    def require_admin(self, conn):
        user = self.require_auth(conn)
        if not user:
            return None
        if not is_staff(user):
            self.send_error_json("需要老师或班委权限", 403)
            return None
        return user

    def read_cookie(self, name: str) -> str:
        c = cookies.SimpleCookie()
        try:
            c.load(self.headers.get("Cookie", ""))
        except Exception:
            return ""
        return c[name].value if name in c else ""

    def send_text(self, status: int, text: str):
        body = text.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def redirect(self, location: str, set_cookies: list[str] | None = None):
        self.send_response(302)
        self.send_header("Location", location)
        self.send_header("Cache-Control", "no-store")
        for c in set_cookies or []:
            self.send_header("Set-Cookie", c)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def write_origin_ok(self, path: str) -> bool:
        """写请求只接受本站页面发起的。部署在 *.aiforus.cv 下时，其他社员模块和本站算"同站"，
        SameSite cookie 拦不住它们，所以要看 Origin。没有 Origin 的（脚本、桥接程序）看 Sec-Fetch-Site。"""
        if path in MACHINE_PATHS:
            return True
        origin = self.headers.get("Origin")
        if origin:
            expected = PUBLIC_URL or f"http://{self.headers.get('Host', '')}"
            ok = same_origin(origin, expected)
        else:
            ok = self.headers.get("Sec-Fetch-Site") in ("same-origin", "none")
        if not ok:
            self.send_error_json("请求来源不对，请刷新页面再试", 403)
        return ok

    def build_session_cookie_header(self, token: str, max_age: int = SESSION_TTL_SECONDS) -> tuple[str, str]:
        return (
            "Set-Cookie",
            f"{SESSION_COOKIE}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age}{COOKIE_SECURE}",
        )

    # ---------- Static File Serving ----------

    def serve_static(self, rel_path: str):
        clean = rel_path.lstrip("/")
        if not clean or clean == "":
            clean = "index.html"
        elif clean.startswith("static/"):
            clean = clean[len("static/") :]

        target = (STATIC_DIR / clean).resolve()
        if not target.is_relative_to(STATIC_DIR.resolve()) or not target.is_file():
            # SPA fallback for non-API routes
            if not rel_path.startswith("/static/"):
                target = (STATIC_DIR / "index.html").resolve()
            else:
                self.send_error(404, "File Not Found")
                return

        mime, _ = mimetypes.guess_type(str(target))
        if not mime:
            mime = "application/octet-stream"
        if mime.startswith("text/") or mime in ("application/javascript", "application/json", "image/svg+xml"):
            mime += "; charset=utf-8"

        content = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(content)))
        if target.name == "sw.js":
            self.send_header("Service-Worker-Allowed", "/")
            self.send_header("Cache-Control", "no-cache")
        else:
            self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(content)

    # ---------- HTTP Verbs ----------

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)

        if path == "/api/health":
            return self.send_json({"ok": True, "time": now_iso()})
        if SSO_MODE and path == "/login":
            return self.handle_sso_login()
        if SSO_MODE and path == "/sso_callback":
            return self.handle_sso_callback(qs)
        if path == "/api/aiforus/summary":
            return self.handle_aiforus_summary()
        if path == "/api/meta":
            return self.handle_meta()
        if path == "/api/auth/me":
            return self.handle_auth_me()
        if path == "/api/tasks/my":
            return self.handle_my_tasks()
        if path == "/api/class-tasks":
            return self.handle_list_class_tasks()
        if path == "/api/archive":
            return self.handle_list_archive()
        m = re.fullmatch(r"/api/archive/items/(\d+)/file", path)
        if m:
            return self.handle_serve_archive_file(int(m.group(1)), qs)
        if path == "/api/admin/settings":
            return self.handle_admin_get_settings()
        if path == "/api/admin/archive-settings":
            return self.handle_admin_get_archive_settings()
        if path == "/api/admin/dingtalk-settings":
            return self.handle_admin_get_dingtalk_settings()
        if path == "/api/integrations/logs":
            return self.handle_list_dingtalk_logs()
        if path == "/api/dingtalk/binding":
            return self.handle_get_dingtalk_binding()
        m = re.fullmatch(r"/api/admin/members/(\d+)/tasks", path)
        if m:
            return self.handle_admin_get_member_tasks(int(m.group(1)))
        if path == "/api/calendar.ics":
            return self.handle_calendar_ics(qs)
        if path.startswith("/api/"):
            return self.send_error_json("接口不存在", 404)
        if path == "/sw.js":
            return self.serve_static("sw.js")
        if path == "/manifest.json":
            return self.serve_static("manifest.json")
        return self.serve_static(path)

    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)
        if not self.write_origin_ok(path):
            return
        if path == "/api/auth/register":
            return self.handle_register()
        if path == "/api/auth/login":
            return self.handle_login()
        if path == "/api/auth/logout":
            return self.handle_logout()
        if path == "/api/class-tasks":
            return self.handle_create_class_task()
        if path == "/api/personal-tasks":
            return self.handle_create_personal_task()
        if path == "/api/archive/upload":
            return self.handle_upload_archive_file()
        if path == "/api/archive/shelves":
            return self.handle_create_archive_shelf()
        if path == "/api/archive/folders":
            return self.handle_create_archive_folder()
        if path == "/api/archive":
            return self.handle_create_archive_item()
        m = re.fullmatch(r"/api/archive/(\d+)/versions", path)
        if m:
            return self.handle_add_archive_version(int(m.group(1)))
        m = re.fullmatch(r"/api/archive/(\d+)/report-broken", path)
        if m:
            return self.handle_report_archive_broken(int(m.group(1)))
        m = re.fullmatch(r"/api/archive/(\d+)/apply-template", path)
        if m:
            return self.handle_apply_archive_template(int(m.group(1)))
        if path == "/api/integrations/parse":
            return self.handle_parse_dingtalk()
        if path == "/api/integrations/commit":
            return self.handle_commit_dingtalk()
        if path in ("/api/integrations/dingtalk", "/api/integrations/ingest"):
            return self.handle_dingtalk_webhook(qs)
        if path == "/api/admin/channels":
            return self.handle_admin_create_channel()
        if path == "/api/dingtalk/binding":
            return self.handle_request_dingtalk_binding()
        if path == "/api/dingtalk/binding/verify":
            return self.handle_verify_dingtalk_binding()
        m = re.fullmatch(r"/api/admin/users/(\d+)/reset-password", path)
        if m:
            return self.handle_admin_reset_password(int(m.group(1)))
        return self.send_error_json("接口不存在", 404)

    def do_PUT(self):
        path = urlparse(self.path).path
        if not self.write_origin_ok(path):
            return
        m = re.fullmatch(r"/api/class-tasks/(\d+)/override", path)
        if m:
            return self.handle_upsert_override(int(m.group(1)))
        return self.send_error_json("接口不存在", 404)

    def do_PATCH(self):
        path = urlparse(self.path).path
        if not self.write_origin_ok(path):
            return
        if path == "/api/auth/me/preferences":
            return self.handle_update_preferences()
        if path == "/api/admin/settings":
            return self.handle_admin_update_settings()
        if path == "/api/admin/archive-settings":
            return self.handle_admin_update_archive_settings()
        if path == "/api/admin/dingtalk-settings":
            return self.handle_admin_update_dingtalk_settings()
        m = re.fullmatch(r"/api/archive/shelves/(\d+)", path)
        if m:
            return self.handle_update_archive_shelf(int(m.group(1)))
        m = re.fullmatch(r"/api/archive/folders/(\d+)", path)
        if m:
            return self.handle_update_archive_folder(int(m.group(1)))
        m = re.fullmatch(r"/api/archive/(\d+)", path)
        if m:
            return self.handle_update_archive_item(int(m.group(1)))
        m = re.fullmatch(r"/api/class-tasks/(\d+)", path)
        if m:
            return self.handle_update_class_task(int(m.group(1)))
        m = re.fullmatch(r"/api/personal-tasks/(\d+)", path)
        if m:
            return self.handle_update_personal_task(int(m.group(1)))
        m = re.fullmatch(r"/api/admin/users/(\d+)/role", path)
        if m:
            return self.handle_admin_update_role(int(m.group(1)))
        return self.send_error_json("接口不存在", 404)

    def do_DELETE(self):
        path = urlparse(self.path).path
        if not self.write_origin_ok(path):
            return
        m = re.fullmatch(r"/api/class-tasks/(\d+)", path)
        if m:
            return self.handle_delete_class_task(int(m.group(1)))
        m = re.fullmatch(r"/api/personal-tasks/(\d+)", path)
        if m:
            return self.handle_delete_personal_task(int(m.group(1)))
        m = re.fullmatch(r"/api/archive/shelves/(\d+)", path)
        if m:
            return self.handle_delete_archive_shelf(int(m.group(1)))
        m = re.fullmatch(r"/api/archive/folders/(\d+)", path)
        if m:
            return self.handle_delete_archive_folder(int(m.group(1)))
        m = re.fullmatch(r"/api/archive/(\d+)/report-broken", path)
        if m:
            return self.handle_unreport_archive_broken(int(m.group(1)))
        m = re.fullmatch(r"/api/archive/(\d+)", path)
        if m:
            return self.handle_delete_archive_item(int(m.group(1)))
        m = re.fullmatch(r"/api/admin/channels/(\d+)", path)
        if m:
            return self.handle_admin_delete_channel(int(m.group(1)))
        if path == "/api/dingtalk/binding":
            return self.handle_delete_dingtalk_binding()
        return self.send_error_json("接口不存在", 404)

    # ---------- API Handlers ----------

    def handle_meta(self):
        conn = get_conn()
        try:
            return self.send_json(
                {
                    "class_name": get_setting(conn, "class_name", "冠军班"),
                    "channels": get_channels(conn),
                }
            )
        finally:
            conn.close()

    def handle_register(self):
        if SSO_MODE:
            return self.send_error_json("本站用社团账号登录，不需要单独注册", 404)
        data = self.read_json_body()
        if data is None:
            return
        username = str(data.get("username", "")).strip().lower()
        display_name = str(data.get("display_name", "")).strip()
        password = str(data.get("password", ""))
        invite_code = str(data.get("invite_code", "")).strip()
        subscribed = data.get("subscribed_channels")

        if not re.fullmatch(r"[a-z0-9_.-]{3,24}", username):
            return self.send_error_json("用户名需为 3-24 位小写字母、数字、下划线或点", 400)
        if not (1 <= len(display_name) <= 24):
            return self.send_error_json("请输入 1-24 个字的昵称/姓名", 400)
        if len(password) < 6:
            return self.send_error_json("密码长度至少为 6 位", 400)

        conn = get_conn()
        try:
            expected_code = get_setting(conn, "invite_code", "CHAMPION2026")
            if invite_code.lower() != expected_code.lower():
                return self.send_error_json("班级邀请码不正确，请向班长获取", 403)

            exists = conn.execute("SELECT id FROM users WHERE username = ?", (username,)).fetchone()
            if exists:
                return self.send_error_json("该用户名已被注册，请换一个", 409)

            all_channels = get_channels(conn)
            valid_names = {c["name"] for c in all_channels}
            mandatory = [c["name"] for c in all_channels if c["is_mandatory"]]
            if isinstance(subscribed, list) and subscribed:
                clean_subs = [c for c in subscribed if c in valid_names]
            else:
                clean_subs = [c["name"] for c in all_channels]
            for m in mandatory:
                if m not in clean_subs:
                    clean_subs.insert(0, m)

            cur = conn.execute(
                """
                INSERT INTO users (username, display_name, password_hash, role, subscribed_channels, created_at)
                VALUES (?, ?, ?, 'member', ?, ?)
                """,
                (username, display_name, hash_password(password), json.dumps(clean_subs, ensure_ascii=False), now_iso()),
            )
            conn.commit()
            user_row = conn.execute("SELECT * FROM users WHERE id = ?", (cur.lastrowid,)).fetchone()
            token = create_session_token(user_row["id"])
            return self.send_json(
                {
                    "user": serialize_user(user_row),
                    "class_name": get_setting(conn, "class_name", "冠军班"),
                    "channels": all_channels,
                    "dingtalk_enabled": DINGTALK_ENABLED,
                },
                status=201,
                extra_headers=[self.build_session_cookie_header(token)],
            )
        finally:
            conn.close()

    def handle_login(self):
        if SSO_MODE:
            return self.send_error_json("本站用社团账号登录", 404)
        data = self.read_json_body()
        if data is None:
            return
        username = str(data.get("username", "")).strip().lower()
        password = str(data.get("password", ""))
        if not username or not password:
            return self.send_error_json("请输入用户名和密码", 400)

        conn = get_conn()
        try:
            user_row = conn.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
            if not user_row or not verify_password(password, user_row["password_hash"]):
                return self.send_error_json("用户名或密码错误", 401)
            token = create_session_token(user_row["id"])
            return self.send_json(
                {
                    "user": serialize_user(user_row),
                    "class_name": get_setting(conn, "class_name", "冠军班"),
                    "channels": get_channels(conn),
                    "dingtalk_enabled": DINGTALK_ENABLED,
                },
                extra_headers=[self.build_session_cookie_header(token)],
            )
        finally:
            conn.close()

    def handle_logout(self):
        return self.send_json({"ok": True}, extra_headers=[self.build_session_cookie_header("", max_age=0)])

    def _count_pending_class_tasks(self, conn, user_row) -> int:
        # 已过截止时间的待审记录不再占待审核数（存量脏数据不删除，但不再打扰班委）
        now = _cn_now_stamp()
        if is_staff(user_row):
            return conn.execute(
                "SELECT COUNT(*) FROM class_tasks WHERE approval_status = 'pending' AND due_at > ?", (now,)
            ).fetchone()[0]
        managed = get_managed_channels(user_row)
        if not managed:
            return 0
        ph = ",".join("?" for _ in managed)
        return conn.execute(
            f"SELECT COUNT(*) FROM class_tasks WHERE approval_status = 'pending' AND due_at > ? AND channel IN ({ph})",
            (now, *managed),
        ).fetchone()[0]

    def handle_auth_me(self):
        conn = get_conn()
        try:
            user = self.get_current_user(conn)
            if not user:
                return self.send_json(
                    {
                        "user": None,
                        "class_name": get_setting(conn, "class_name", "冠军班"),
                        "channels": get_channels(conn),
                        "login_url": "/login" if SSO_MODE else None,
                    }
                )
            pending_count = self._count_pending_class_tasks(conn, user)
            member_count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
            return self.send_json(
                {
                    "user": serialize_user(user),
                    "class_name": get_setting(conn, "class_name", "冠军班"),
                    "member_count": member_count,
                    "sso_mode": SSO_MODE,
                    "dingtalk_enabled": DINGTALK_ENABLED,
                    "channels": get_channels(conn),
                    "pending_proposals_count": pending_count,
                }
            )
        finally:
            conn.close()

    def handle_update_preferences(self):
        data = self.read_json_body()
        if data is None:
            return
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return

            updates = []
            params = []

            if "display_name" in data:
                dname = str(data["display_name"]).strip()
                if not (1 <= len(dname) <= 24):
                    return self.send_error_json("昵称需为 1-24 个字", 400)
                updates.append("display_name = ?")
                params.append(dname)

            if "subscribed_channels" in data:
                subs = data["subscribed_channels"]
                if not isinstance(subs, list):
                    return self.send_error_json("频道订阅格式不正确", 400)
                all_channels = get_channels(conn)
                valid_names = {c["name"] for c in all_channels}
                mandatory = [c["name"] for c in all_channels if c["is_mandatory"]]
                clean_subs = [c for c in subs if c in valid_names]
                for m in mandatory:
                    if m not in clean_subs:
                        clean_subs.insert(0, m)
                updates.append("subscribed_channels = ?")
                params.append(json.dumps(clean_subs, ensure_ascii=False))

            if SSO_MODE and data.get("new_password"):
                return self.send_error_json("本站没有密码，账号由社团网站管理", 409)
            if "new_password" in data and str(data["new_password"]):
                old_pwd = str(data.get("old_password", ""))
                new_pwd = str(data["new_password"])
                if not verify_password(old_pwd, user["password_hash"]):
                    return self.send_error_json("原密码不正确", 400)
                if len(new_pwd) < 6:
                    return self.send_error_json("新密码至少需要 6 位", 400)
                updates.append("password_hash = ?")
                params.append(hash_password(new_pwd))

            if updates:
                params.append(user["id"])
                conn.execute(f"UPDATE users SET {', '.join(updates)} WHERE id = ?", params)
                conn.commit()

            refreshed = conn.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone()
            return self.send_json({"user": serialize_user(refreshed)})
        finally:
            conn.close()

    def _enrich_class_tasks(self, conn, user_row, include_pending: bool = False, mat_map: dict | None = None) -> list[dict]:
        user_info = serialize_user(user_row)
        subs = set(user_info["subscribed_channels"])
        mandatory = {c["name"] for c in get_channels(conn) if c["is_mandatory"]}
        staff = is_staff(user_row)
        managed = set(get_managed_channels(user_row))
        total_members = conn.execute("SELECT COUNT(*) FROM users WHERE role != 'teacher'").fetchone()[0]
        if total_members <= 0:
            total_members = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
        if mat_map is None:
            mat_map = get_linked_materials_map(conn, user_row["id"])

        if include_pending:
            now = _cn_now_stamp()
            if staff:
                where_clause = "(ct.approval_status = 'approved' OR (ct.approval_status = 'pending' AND ct.due_at > ?))"
                params = (now,)
            elif managed:
                ch_ph = ",".join("?" for _ in managed)
                where_clause = (
                    f"(ct.approval_status = 'approved' OR (ct.approval_status = 'pending' AND ct.due_at > ? AND "
                    f"(ct.created_by = ? OR ct.channel IN ({ch_ph}))))"
                )
                params = (now, user_row["id"], *managed)
            else:
                where_clause = (
                    "(ct.approval_status = 'approved' OR (ct.approval_status = 'pending' AND ct.due_at > ? AND ct.created_by = ?))"
                )
                params = (now, user_row["id"],)
        else:
            where_clause = "ct.approval_status = 'approved'"
            params = ()

        rows = conn.execute(
            f"""
            SELECT
                ct.*,
                u.display_name AS creator_name,
                u.role AS creator_role,
                ov.status AS user_status,
                ov.custom_priority AS custom_priority,
                ov.personal_note AS personal_note,
                (SELECT COUNT(*) FROM user_task_overrides o JOIN users uu ON uu.id = o.user_id WHERE o.class_task_id = ct.id AND o.status = 'done' AND uu.role != 'teacher') AS done_count,
                (SELECT COUNT(*) FROM user_task_overrides o JOIN users uu ON uu.id = o.user_id WHERE o.class_task_id = ct.id AND o.status = 'ignored' AND uu.role != 'teacher') AS ignored_count
            FROM class_tasks ct
            LEFT JOIN users u ON u.id = ct.created_by
            LEFT JOIN user_task_overrides ov ON ov.class_task_id = ct.id AND ov.user_id = ?
            WHERE {where_clause}
            ORDER BY ct.due_at ASC, ct.id ASC
            """,
            (user_row["id"], *params),
        ).fetchall()

        student_rows = []
        student_subs: dict[int, set[str]] = {}
        ov_map: dict[tuple[int, int], str] = {}
        if (staff or managed) and rows:
            student_rows = conn.execute(
                "SELECT id, username, display_name, role, subscribed_channels FROM users WHERE role != 'teacher' ORDER BY id ASC"
            ).fetchall()
            for sr in student_rows:
                try:
                    s_list = json.loads(sr["subscribed_channels"] or "[]")
                    student_subs[sr["id"]] = set(s_list) if isinstance(s_list, list) else set()
                except Exception:
                    student_subs[sr["id"]] = set()
            tids = [r["id"] for r in rows]
            ph = ",".join("?" for _ in tids)
            for orow in conn.execute(
                f"SELECT class_task_id, user_id, status FROM user_task_overrides WHERE class_task_id IN ({ph})",
                tids,
            ).fetchall():
                ov_map[(orow["class_task_id"], orow["user_id"])] = orow["status"]

        result = []
        for r in rows:
            status = r["user_status"] or "todo"
            custom_prio = r["custom_priority"]
            effective_prio = custom_prio if custom_prio in VALID_PRIORITIES else r["default_priority"]
            active_total = max(1, total_members - (r["ignored_count"] or 0))
            is_subscribed = (r["channel"] in subs) or (r["channel"] in mandatory)
            item = {
                "id": r["id"],
                "kind": "class",
                "title": r["title"],
                "description": r["description"],
                "personal_note": r["personal_note"] or "",
                "start_at": r["start_at"] if "start_at" in r.keys() else None,
                "due_at": r["due_at"],
                "channel": r["channel"],
                "tags": split_tags(r["tags"] if "tags" in r.keys() else ""),
                "default_priority": r["default_priority"],
                "custom_priority": custom_prio,
                "effective_priority": effective_prio,
                "is_priority_overridden": custom_prio in VALID_PRIORITIES,
                "status": status,
                "approval_status": r["approval_status"],
                "created_by": r["created_by"],
                "creator_name": r["creator_name"] or "班委",
                "creator_role": r["creator_role"] or "admin",
                "created_at": r["created_at"],
                "updated_at": r["updated_at"],
                "is_subscribed": is_subscribed,
                "done_count": r["done_count"] or 0,
                "active_member_count": active_total,
                "linked_materials": mat_map.get(("class", r["id"]), []),
            }
            if staff or r["channel"] in managed:
                done_m = []
                todo_m = []
                ch = r["channel"]
                for sr in student_rows:
                    if ch in mandatory or ch in student_subs.get(sr["id"], ()):
                        ost = ov_map.get((r["id"], sr["id"]), "todo")
                        m_obj = {"id": sr["id"], "display_name": sr["display_name"], "username": sr["username"]}
                        if ost == "done":
                            done_m.append(m_obj)
                        elif ost != "ignored":
                            todo_m.append(m_obj)
                item["done_members"] = done_m
                item["todo_members"] = todo_m
                if done_m or todo_m:
                    item["done_count"] = len(done_m)
                    item["active_member_count"] = max(1, len(done_m) + len(todo_m))
            result.append(item)
        return result

    # ---------- 给社团主站的只读摘要（签名请求，不是本站用户会话） ----------
    def _aiforus_user(self, conn):
        if not SSO_SECRET:
            return None
        uid = self.headers.get("X-Aiforus-User", "").strip()
        ts = self.headers.get("X-Aiforus-Timestamp", "").strip()
        sig = self.headers.get("X-Aiforus-Signature", "").strip()
        if not uid.isdigit() or not ts.isdigit() or not sig:
            return None
        if abs(time.time() - int(ts)) > 120:
            return None
        good = hmac.new(SSO_SECRET.encode(), f"{uid}\n{ts}".encode(), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, good):
            return None
        return conn.execute("SELECT * FROM users WHERE forum_id = ?", (int(uid),)).fetchone()

    def handle_aiforus_summary(self):
        if not SSO_SECRET:
            return self.send_error_json("接口未启用", 404)
        conn = get_conn()
        try:
            user_row = self._aiforus_user(conn)
            if not user_row:
                return self.send_error_json("签名无效，或用户还没有登录过这个模块", 403)
            class_tasks = self._enrich_class_tasks(conn, user_row, include_pending=False)
            personal_rows = conn.execute(
                "SELECT * FROM personal_tasks WHERE user_id = ? ORDER BY due_at ASC, id ASC",
                (user_row["id"],),
            ).fetchall()
            todo = []
            done_count = 0
            for t in class_tasks:
                if not t.get("is_subscribed"):
                    continue
                if t.get("status") == "done":
                    done_count += 1
                elif t.get("status") == "todo":
                    todo.append({
                        "kind": "class", "title": t.get("title"), "channel": t.get("channel"),
                        "start_at": t.get("start_at"), "due_at": t.get("due_at"),
                    })
            for row in personal_rows:
                if row["status"] == "done":
                    done_count += 1
                elif row["status"] == "todo":
                    todo.append({
                        "kind": "personal", "title": row["title"], "channel": row["channel"],
                        "start_at": row["start_at"] if "start_at" in row.keys() else None,
                        "due_at": row["due_at"],
                    })
            todo.sort(key=lambda t: (t.get("due_at") or "9999-12-31T23:59", 0 if t["kind"] == "class" else 1))

            now = datetime.now()
            def parse_due(value):
                try:
                    return datetime.strptime((value or "")[:16], "%Y-%m-%dT%H:%M")
                except ValueError:
                    return None

            def remaining_text(due_dt):
                if not due_dt:
                    return ""
                secs = (due_dt - now).total_seconds()
                over = secs < 0
                secs = abs(secs)
                if secs < 3600:
                    n, unit = max(1, round(secs / 60)), "分钟"
                elif secs < 48 * 3600:
                    n, unit = round(secs / 3600), "小时"
                else:
                    n, unit = round(secs / 86400), "天"
                return f"{'已逾期' if over else '还剩'} {n} {unit}"

            items = []
            for t in todo[:3]:
                due_dt = parse_due(t.get("due_at"))
                title = (t.get("title") or "").strip() or "（无标题）"
                if not due_dt:
                    continue
                weekdays = "一二三四五六日"
                due_label = f"{due_dt.month}/{due_dt.day} 周{weekdays[due_dt.weekday()]} {due_dt.strftime('%H:%M')}"
                items.append({
                    "title": title,
                    "meta": f"{'班级' if t['kind'] == 'class' else '个人'} · {t.get('channel') or ''}",
                    "due": due_label,
                    "remaining": remaining_text(due_dt),
                    "overdue": due_dt < now,
                    "url": (PUBLIC_URL or "/"),
                })
            first = items[0] if items else None
            soon = 0
            for t in todo[1:]:
                dd = parse_due(t.get("due_at"))
                if dd and 0 <= (dd - now).total_seconds() <= 7 * 86400:
                    soon += 1
            pending = conn.execute(
                "SELECT COUNT(*) FROM class_tasks WHERE approval_status = 'pending' AND due_at > ?", (_cn_now_stamp(),)
            ).fetchone()[0] if user_row["role"] == "admin" else 0
            more_parts = []
            if soon:
                more_parts.append(f"本周还有 {soon} 条")
            if pending:
                more_parts.append(f"另有 {pending} 条待审核")
            if not more_parts and done_count:
                more_parts.append(f"已完成 {done_count} 件")
            return self.send_json({
                "app": "meridian",
                "count": f"{len(todo)} 件待办",
                "headline": ("最近一件已逾期" if first and first.get("overdue") else "下一件截止"),
                "items": items,
                "more": " · ".join(more_parts),
                "generated_at": now.strftime("%Y-%m-%dT%H:%M:%S"),
            })
        finally:
            conn.close()

    def handle_my_tasks(self):
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            mat_map = get_linked_materials_map(conn, user["id"])
            class_tasks = self._enrich_class_tasks(conn, user, include_pending=False, mat_map=mat_map)
            personal_rows = conn.execute(
                """
                SELECT * FROM personal_tasks
                WHERE user_id = ?
                ORDER BY due_at ASC, id ASC
                """,
                (user["id"],),
            ).fetchall()
            personal_tasks = [
                {
                    "id": r["id"],
                    "kind": "personal",
                    "title": r["title"],
                    "description": r["description"],
                    "personal_note": r["personal_note"],
                    "start_at": r["start_at"] if "start_at" in r.keys() else None,
                    "due_at": r["due_at"],
                    "channel": r["channel"],
                    "tags": split_tags(r["tags"] if "tags" in r.keys() else ""),
                    "default_priority": r["priority"],
                    "custom_priority": r["priority"],
                    "effective_priority": r["priority"],
                    "is_priority_overridden": False,
                    "status": r["status"],
                    "is_private": bool(r["is_private"]) if "is_private" in r.keys() else False,
                    "created_at": r["created_at"],
                    "updated_at": r["updated_at"],
                    "is_subscribed": True,
                    "linked_materials": mat_map.get(("personal", r["id"]), []),
                }
                for r in personal_rows
            ]

            pending_count = self._count_pending_class_tasks(conn, user)

            return self.send_json(
                {
                    "class_tasks": class_tasks,
                    "personal_tasks": personal_tasks,
                    "pending_proposals_count": pending_count,
                }
            )
        finally:
            conn.close()

    def handle_list_class_tasks(self):
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            items = self._enrich_class_tasks(conn, user, include_pending=True)
            return self.send_json({"tasks": items})
        finally:
            conn.close()

    def handle_create_class_task(self):
        data = self.read_json_body()
        if data is None:
            return
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            title = str(data.get("title", "")).strip()
            description = str(data.get("description", "")).strip()
            start_at_raw = data.get("start_at")
            start_at = validate_due_at(start_at_raw) if start_at_raw else None
            due_at = validate_due_at(data.get("due_at", ""))
            channel = str(data.get("channel", "全体通用")).strip() or "全体通用"
            tags = normalize_tags_to_str(data.get("tags", ""))
            default_priority = str(data.get("default_priority", "medium")).strip().lower()

            if not title or len(title) > 120:
                return self.send_error_json("请输入 1-120 字的任务标题", 400)
            if not due_at:
                return self.send_error_json("请选择有效的截止时间", 400)
            if start_at and start_at > due_at:
                return self.send_error_json("开始时间不能晚于结束/截止时间", 400)
            if default_priority not in VALID_PRIORITIES:
                return self.send_error_json("重要等级无效", 400)

            approval_status = "approved" if can_manage_channel(user, channel) else "pending"
            ts = now_iso()
            cur = conn.execute(
                """
                INSERT INTO class_tasks (
                    title, description, start_at, due_at, channel, tags, default_priority, approval_status, created_by, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (title, description, start_at, due_at, channel, tags, default_priority, approval_status, user["id"], ts, ts),
            )
            if "linked_material_ids" in data:
                sync_links_for_task(conn, "class", cur.lastrowid, data.get("linked_material_ids"), user)
            conn.commit()
            return self.send_json(
                {
                    "id": cur.lastrowid,
                    "approval_status": approval_status,
                    "message": "已发布全员 DDL" if approval_status == "approved" else "已提交提议，待班委审核通过后全班可见",
                },
                status=201,
            )
        finally:
            conn.close()

    def handle_update_class_task(self, task_id: int):
        data = self.read_json_body()
        if data is None:
            return
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            existing = conn.execute("SELECT * FROM class_tasks WHERE id = ?", (task_id,)).fetchone()
            if not existing:
                return self.send_error_json("公共任务不存在", 404)
            if not can_manage_channel(user, existing["channel"]):
                return self.send_error_json("仅主班委、老师或该项目负责人可编辑", 403)

            updates = []
            params = []

            if "title" in data:
                t = str(data["title"]).strip()
                if not t or len(t) > 120:
                    return self.send_error_json("标题需为 1-120 字", 400)
                updates.append("title = ?")
                params.append(t)

            if "description" in data:
                updates.append("description = ?")
                params.append(str(data["description"]).strip())

            if "start_at" in data:
                s_raw = data["start_at"]
                if s_raw is None or str(s_raw).strip() == "":
                    updates.append("start_at = NULL")
                else:
                    s_val = validate_due_at(s_raw)
                    if not s_val:
                        return self.send_error_json("开始时间格式无效", 400)
                    updates.append("start_at = ?")
                    params.append(s_val)

            if "due_at" in data:
                d = validate_due_at(data["due_at"])
                if not d:
                    return self.send_error_json("截止时间格式无效", 400)
                updates.append("due_at = ?")
                params.append(d)

            if "channel" in data:
                ch = str(data["channel"]).strip() or "全体通用"
                if not can_manage_channel(user, ch):
                    return self.send_error_json("无权将任务调整到非自己负责的项目频道", 403)
                updates.append("channel = ?")
                params.append(ch)

            if "tags" in data:
                updates.append("tags = ?")
                params.append(normalize_tags_to_str(data["tags"]))

            if "default_priority" in data:
                p = str(data["default_priority"]).strip().lower()
                if p not in VALID_PRIORITIES:
                    return self.send_error_json("重要等级无效", 400)
                updates.append("default_priority = ?")
                params.append(p)

            if "approval_status" in data:
                st = str(data["approval_status"]).strip().lower()
                if st not in ("approved", "pending"):
                    return self.send_error_json("审核状态无效", 400)
                updates.append("approval_status = ?")
                params.append(st)

            if updates:
                updates.append("updated_at = ?")
                params.append(now_iso())
                params.append(task_id)
                conn.execute(f"UPDATE class_tasks SET {', '.join(updates)} WHERE id = ?", params)
            if "linked_material_ids" in data:
                sync_links_for_task(conn, "class", task_id, data.get("linked_material_ids"), user)
            if updates or "linked_material_ids" in data:
                conn.commit()

            return self.send_json({"ok": True})
        finally:
            conn.close()

    def handle_delete_class_task(self, task_id: int):
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            existing = conn.execute("SELECT * FROM class_tasks WHERE id = ?", (task_id,)).fetchone()
            if not existing:
                return self.send_error_json("任务不存在", 404)
            is_owner_pending = existing["created_by"] == user["id"] and existing["approval_status"] == "pending"
            if not can_manage_channel(user, existing["channel"]) and not is_owner_pending:
                return self.send_error_json("仅主班委、老师或该项目负责人可删除全员 DDL", 403)
            conn.execute("DELETE FROM class_tasks WHERE id = ?", (task_id,))
            conn.execute("DELETE FROM archive_task_links WHERE task_kind = 'class' AND task_id = ?", (task_id,))
            conn.commit()
            return self.send_json({"ok": True})
        finally:
            conn.close()

    def handle_upsert_override(self, task_id: int):
        data = self.read_json_body()
        if data is None:
            return
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            task = conn.execute("SELECT id FROM class_tasks WHERE id = ?", (task_id,)).fetchone()
            if not task:
                return self.send_error_json("公共任务不存在", 404)

            existing = conn.execute(
                "SELECT * FROM user_task_overrides WHERE user_id = ? AND class_task_id = ?",
                (user["id"], task_id),
            ).fetchone()

            status = existing["status"] if existing else "todo"
            custom_priority = existing["custom_priority"] if existing else None
            personal_note = existing["personal_note"] if existing else ""

            if "status" in data:
                st = str(data["status"]).strip().lower()
                if st not in VALID_CLASS_STATUSES:
                    return self.send_error_json("状态无效", 400)
                status = st

            if "custom_priority" in data:
                cp = data["custom_priority"]
                if cp is None or cp == "":
                    custom_priority = None
                else:
                    cp_str = str(cp).strip().lower()
                    if cp_str not in VALID_PRIORITIES:
                        return self.send_error_json("个人重要等级无效", 400)
                    custom_priority = cp_str

            if "personal_note" in data:
                personal_note = str(data["personal_note"])

            conn.execute(
                """
                INSERT INTO user_task_overrides (user_id, class_task_id, status, custom_priority, personal_note, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(user_id, class_task_id) DO UPDATE SET
                    status = excluded.status,
                    custom_priority = excluded.custom_priority,
                    personal_note = excluded.personal_note,
                    updated_at = excluded.updated_at
                """,
                (user["id"], task_id, status, custom_priority, personal_note, now_iso()),
            )
            conn.commit()
            return self.send_json(
                {
                    "ok": True,
                    "status": status,
                    "custom_priority": custom_priority,
                    "personal_note": personal_note,
                }
            )
        finally:
            conn.close()

    def handle_create_personal_task(self):
        data = self.read_json_body()
        if data is None:
            return
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            title = str(data.get("title", "")).strip()
            description = str(data.get("description", "")).strip()
            personal_note = str(data.get("personal_note", "")).strip()
            start_at_raw = data.get("start_at")
            start_at = validate_due_at(start_at_raw) if start_at_raw else None
            due_at = validate_due_at(data.get("due_at", ""))
            channel = str(data.get("channel", "个人事务")).strip() or "个人事务"
            tags = normalize_tags_to_str(data.get("tags", ""))
            priority = str(data.get("priority", "medium")).strip().lower()
            is_private = 1 if data.get("is_private", False) else 0  # 默认不开启防窥，由用户主动开启

            if not title or len(title) > 120:
                return self.send_error_json("请输入 1-120 字的任务标题", 400)
            if not due_at:
                return self.send_error_json("请选择有效的截止时间", 400)
            if start_at and start_at > due_at:
                return self.send_error_json("开始时间不能晚于结束/截止时间", 400)
            if priority not in VALID_PRIORITIES:
                return self.send_error_json("重要等级无效", 400)

            # Prevent accidental double-submit creating duplicate personal tasks within 5 seconds
            recent_dup = conn.execute(
                """
                SELECT id, created_at FROM personal_tasks
                WHERE user_id = ? AND title = ? AND COALESCE(start_at, '') = ? AND due_at = ?
                ORDER BY id DESC LIMIT 1
                """,
                (user["id"], title, start_at or "", due_at),
            ).fetchone()
            if recent_dup:
                try:
                    prev_dt = datetime.fromisoformat(recent_dup["created_at"])
                    if abs((datetime.now() - prev_dt).total_seconds()) <= 5:
                        return self.send_json({"id": recent_dup["id"], "ok": True, "deduped": True}, status=200)
                except Exception:
                    pass

            ts = now_iso()
            cur = conn.execute(
                """
                INSERT INTO personal_tasks (
                    user_id, title, description, personal_note, start_at, due_at, channel, tags, priority, status, is_private, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'todo', ?, ?, ?)
                """,
                (user["id"], title, description, personal_note, start_at, due_at, channel, tags, priority, is_private, ts, ts),
            )
            if "linked_material_ids" in data:
                sync_links_for_task(conn, "personal", cur.lastrowid, data.get("linked_material_ids"), user)
            conn.commit()
            return self.send_json({"id": cur.lastrowid, "ok": True}, status=201)
        finally:
            conn.close()

    def handle_update_personal_task(self, task_id: int):
        data = self.read_json_body()
        if data is None:
            return
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            existing = conn.execute(
                "SELECT * FROM personal_tasks WHERE id = ? AND user_id = ?",
                (task_id, user["id"]),
            ).fetchone()
            if not existing:
                return self.send_error_json("个人任务不存在", 404)

            updates = []
            params = []

            if "title" in data:
                t = str(data["title"]).strip()
                if not t or len(t) > 120:
                    return self.send_error_json("标题需为 1-120 字", 400)
                updates.append("title = ?")
                params.append(t)

            if "description" in data:
                updates.append("description = ?")
                params.append(str(data["description"]).strip())

            if "personal_note" in data:
                updates.append("personal_note = ?")
                params.append(str(data["personal_note"]).strip())

            if "start_at" in data:
                s_raw = data["start_at"]
                if s_raw is None or str(s_raw).strip() == "":
                    updates.append("start_at = NULL")
                else:
                    s_val = validate_due_at(s_raw)
                    if not s_val:
                        return self.send_error_json("开始时间格式无效", 400)
                    updates.append("start_at = ?")
                    params.append(s_val)

            if "due_at" in data:
                d = validate_due_at(data["due_at"])
                if not d:
                    return self.send_error_json("截止时间无效", 400)
                updates.append("due_at = ?")
                params.append(d)

            if "channel" in data:
                updates.append("channel = ?")
                params.append(str(data["channel"]).strip() or "个人事务")

            if "tags" in data:
                updates.append("tags = ?")
                params.append(normalize_tags_to_str(data["tags"]))

            if "priority" in data:
                p = str(data["priority"]).strip().lower()
                if p not in VALID_PRIORITIES:
                    return self.send_error_json("重要等级无效", 400)
                updates.append("priority = ?")
                params.append(p)

            if "status" in data:
                st = str(data["status"]).strip().lower()
                if st not in VALID_PERSONAL_STATUSES:
                    return self.send_error_json("状态无效", 400)
                updates.append("status = ?")
                params.append(st)

            if "is_private" in data:
                updates.append("is_private = ?")
                params.append(1 if data["is_private"] else 0)

            if updates:
                updates.append("updated_at = ?")
                params.append(now_iso())
                params.extend([task_id, user["id"]])
                conn.execute(f"UPDATE personal_tasks SET {', '.join(updates)} WHERE id = ? AND user_id = ?", params)
            if "linked_material_ids" in data:
                sync_links_for_task(conn, "personal", task_id, data.get("linked_material_ids"), user)
            if updates or "linked_material_ids" in data:
                conn.commit()
            return self.send_json({"ok": True})
        finally:
            conn.close()

    def handle_delete_personal_task(self, task_id: int):
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            cur = conn.execute("DELETE FROM personal_tasks WHERE id = ? AND user_id = ?", (task_id, user["id"]))
            if cur.rowcount == 0:
                return self.send_error_json("个人任务不存在", 404)
            conn.execute("DELETE FROM archive_task_links WHERE task_kind = 'personal' AND task_id = ?", (task_id,))
            conn.commit()
            return self.send_json({"ok": True})
        finally:
            conn.close()

    # ---------- Phase II Archive Handlers ----------

    def handle_list_archive(self):
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            return self.send_json(list_archive_payload(conn, user))
        finally:
            conn.close()

    def handle_upload_archive_file(self):
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                return self.send_error_json("请求头 Content-Length 无效", 400)
            raw_name = self.headers.get("X-File-Name", "material.bin")
            mime_hint = self.headers.get("Content-Type", "")
            try:
                receipt = stream_upload_to_disk(conn, self.rfile, length, raw_name, mime_hint, user["id"])
                return self.send_json(receipt, status=201)
            except ValueError as exc:
                return self.send_error_json(str(exc), 400)
        finally:
            conn.close()

    def handle_create_archive_item(self):
        data = self.read_json_body()
        if data is None:
            return
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            try:
                res = create_archive_item(conn, data, user)
                return self.send_json(res, status=201)
            except ValueError as exc:
                return self.send_error_json(str(exc), 400)
        finally:
            conn.close()

    def handle_update_archive_item(self, item_id: int):
        data = self.read_json_body()
        if data is None:
            return
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            try:
                return self.send_json(update_archive_item(conn, item_id, data, user))
            except LookupError as exc:
                return self.send_error_json(str(exc), 404)
            except PermissionError as exc:
                return self.send_error_json(str(exc), 403)
            except ValueError as exc:
                return self.send_error_json(str(exc), 400)
        finally:
            conn.close()

    def handle_add_archive_version(self, item_id: int):
        data = self.read_json_body()
        if data is None:
            return
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            try:
                return self.send_json(add_archive_version(conn, item_id, data, user), status=201)
            except LookupError as exc:
                return self.send_error_json(str(exc), 404)
            except PermissionError as exc:
                return self.send_error_json(str(exc), 403)
            except ValueError as exc:
                return self.send_error_json(str(exc), 400)
        finally:
            conn.close()

    def handle_report_archive_broken(self, item_id: int):
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            try:
                return self.send_json(report_archive_broken(conn, item_id, user))
            except LookupError as exc:
                return self.send_error_json(str(exc), 404)
        finally:
            conn.close()

    def handle_unreport_archive_broken(self, item_id: int):
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            try:
                return self.send_json(unreport_archive_broken(conn, item_id, user))
            except LookupError as exc:
                return self.send_error_json(str(exc), 404)
        finally:
            conn.close()

    def handle_apply_archive_template(self, item_id: int):
        data = self.read_json_body()
        if data is None:
            return
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            try:
                res = apply_archive_template(conn, item_id, user, data.get("target_date", ""))
                return self.send_json(res, status=201)
            except LookupError as exc:
                return self.send_error_json(str(exc), 404)
            except ValueError as exc:
                return self.send_error_json(str(exc), 400)
        finally:
            conn.close()

    def handle_delete_archive_item(self, item_id: int):
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            try:
                return self.send_json(delete_archive_item(conn, item_id, user))
            except LookupError as exc:
                return self.send_error_json(str(exc), 404)
            except PermissionError as exc:
                return self.send_error_json(str(exc), 403)
        finally:
            conn.close()

    def handle_serve_archive_file(self, item_id: int, qs: dict):
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            item = conn.execute("SELECT * FROM archive_items WHERE id = ?", (item_id,)).fetchone()
            if not item or not can_view_item(item, user):
                return self.send_error_json("资料不存在或无权访问", 404)

            ver_id_raw = (qs.get("version_id") or [""])[0].strip()
            if ver_id_raw.isdigit():
                ver = conn.execute(
                    "SELECT * FROM archive_versions WHERE id = ? AND item_id = ?",
                    (int(ver_id_raw), item_id),
                ).fetchone()
                if not ver:
                    return self.send_error_json("指定版本不存在", 404)
                stored_name = ver["stored_name"]
                file_name = ver["file_name"]
                file_mime = ver["file_mime"]
            else:
                stored_name = item["stored_name"]
                file_name = item["file_name"]
                file_mime = item["file_mime"]

            if not stored_name:
                return self.send_error_json("该条目没有可下载的站内文件", 404)

            uploads_dir = get_uploads_dir().resolve()
            target = (uploads_dir / stored_name).resolve()
            if not target.is_relative_to(uploads_dir) or not target.is_file():
                return self.send_error_json("文件不存在或已被清理", 404)

            force_download = (qs.get("download") or [""])[0] == "1"
            ext = os.path.splitext(file_name or stored_name)[1].lower()
            can_inline = (ext in INLINE_PREVIEW_EXTS) and not force_download
            disposition = "inline" if can_inline else "attachment"
            ascii_fallback = re.sub(r"[^A-Za-z0-9_.-]+", "_", file_name or "file") or "file"
            utf8_name = quote(file_name or "file")

            mime = file_mime or "application/octet-stream"
            if mime.startswith("text/") and "charset=" not in mime:
                mime += "; charset=utf-8"

            if not can_inline or (qs.get("preview") or [""])[0] == "1":
                conn.execute("UPDATE archive_items SET download_count = download_count + 1 WHERE id = ?", (item_id,))
                conn.commit()

            size = target.stat().st_size
            self._allow_sameorigin_frame = can_inline
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(size))
            self.send_header(
                "Content-Disposition",
                f'{disposition}; filename="{ascii_fallback}"; filename*=UTF-8\'\'{utf8_name}',
            )
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cache-Control", "private, max-age=300")
            self.end_headers()
            with open(target, "rb") as fp:
                while True:
                    chunk = fp.read(65536)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
        finally:
            conn.close()

    def handle_admin_get_archive_settings(self):
        conn = get_conn()
        try:
            user = self.require_admin(conn)
            if not user:
                return
            return self.send_json(
                {"archive_auto_approve": get_setting(conn, "archive_auto_approve", "1") == "1"}
            )
        finally:
            conn.close()

    def handle_admin_update_archive_settings(self):
        data = self.read_json_body()
        if data is None:
            return
        conn = get_conn()
        try:
            user = self.require_admin(conn)
            if not user:
                return
            if "archive_auto_approve" in data:
                set_setting(conn, "archive_auto_approve", "1" if data["archive_auto_approve"] else "0")
                conn.commit()
            return self.send_json(
                {
                    "ok": True,
                    "archive_auto_approve": get_setting(conn, "archive_auto_approve", "1") == "1",
                }
            )
        finally:
            conn.close()

    def handle_create_archive_shelf(self):
        data = self.read_json_body()
        if data is None:
            return
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            try:
                return self.send_json(create_archive_shelf(conn, data, user), status=201)
            except ValueError as exc:
                return self.send_error_json(str(exc), 400)
        finally:
            conn.close()

    def handle_update_archive_shelf(self, shelf_id: int):
        data = self.read_json_body()
        if data is None:
            return
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            try:
                return self.send_json(update_archive_shelf(conn, shelf_id, data, user))
            except LookupError as exc:
                return self.send_error_json(str(exc), 404)
            except PermissionError as exc:
                return self.send_error_json(str(exc), 403)
            except ValueError as exc:
                return self.send_error_json(str(exc), 400)
        finally:
            conn.close()

    def handle_delete_archive_shelf(self, shelf_id: int):
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            try:
                return self.send_json(delete_archive_shelf(conn, shelf_id, user))
            except LookupError as exc:
                return self.send_error_json(str(exc), 404)
            except PermissionError as exc:
                return self.send_error_json(str(exc), 403)
        finally:
            conn.close()

    def handle_create_archive_folder(self):
        data = self.read_json_body()
        if data is None:
            return
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            try:
                return self.send_json(create_archive_folder(conn, data, user), status=201)
            except ValueError as exc:
                return self.send_error_json(str(exc), 400)
        finally:
            conn.close()

    def handle_update_archive_folder(self, folder_id: int):
        data = self.read_json_body()
        if data is None:
            return
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            try:
                return self.send_json(update_archive_folder(conn, folder_id, data, user))
            except LookupError as exc:
                return self.send_error_json(str(exc), 404)
            except PermissionError as exc:
                return self.send_error_json(str(exc), 403)
            except ValueError as exc:
                return self.send_error_json(str(exc), 400)
        finally:
            conn.close()

    def handle_delete_archive_folder(self, folder_id: int):
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            try:
                return self.send_json(delete_archive_folder(conn, folder_id, user))
            except LookupError as exc:
                return self.send_error_json(str(exc), 404)
            except PermissionError as exc:
                return self.send_error_json(str(exc), 403)
        finally:
            conn.close()

    # ---------- Admin Endpoints ----------

    def handle_admin_get_settings(self):
        conn = get_conn()
        try:
            user = self.require_admin(conn)
            if not user:
                return
            members = [
                serialize_user(r)
                for r in conn.execute(
                    "SELECT * FROM users ORDER BY CASE role WHEN 'teacher' THEN 0 WHEN 'admin' THEN 1 WHEN 'lead' THEN 2 ELSE 3 END, id ASC"
                ).fetchall()
            ]
            return self.send_json(
                {
                    "class_name": get_setting(conn, "class_name", "冠军班"),
                    "invite_code": get_setting(conn, "invite_code", "CHAMPION2026"),
                    "channels": get_channels(conn),
                    "members": members,
                }
            )
        finally:
            conn.close()

    def handle_admin_update_settings(self):
        data = self.read_json_body()
        if data is None:
            return
        conn = get_conn()
        try:
            user = self.require_admin(conn)
            if not user:
                return
            if "class_name" in data:
                cn = str(data["class_name"]).strip()
                if 1 <= len(cn) <= 30:
                    set_setting(conn, "class_name", cn)
            if "invite_code" in data:
                ic = str(data["invite_code"]).strip()
                if 4 <= len(ic) <= 32:
                    set_setting(conn, "invite_code", ic)
                else:
                    return self.send_error_json("邀请码需为 4-32 位字符", 400)
            conn.commit()
            return self.send_json(
                {
                    "ok": True,
                    "class_name": get_setting(conn, "class_name", "冠军班"),
                    "invite_code": get_setting(conn, "invite_code", "CHAMPION2026"),
                }
            )
        finally:
            conn.close()

    def handle_admin_create_channel(self):
        data = self.read_json_body()
        if data is None:
            return
        conn = get_conn()
        try:
            user = self.require_admin(conn)
            if not user:
                return
            name = str(data.get("name", "")).strip()
            color = str(data.get("color", "#4F46E5")).strip()
            if not (1 <= len(name) <= 20):
                return self.send_error_json("频道名称需为 1-20 个字", 400)
            if not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
                color = "#4F46E5"
            try:
                conn.execute(
                    "INSERT INTO channels (name, color, is_mandatory, sort_order) VALUES (?, ?, 0, 50)",
                    (name, color),
                )
                conn.commit()
            except Exception:
                return self.send_error_json("该频道名称已存在", 409)
            return self.send_json({"ok": True, "channels": get_channels(conn)}, status=201)
        finally:
            conn.close()

    def handle_admin_delete_channel(self, channel_id: int):
        conn = get_conn()
        try:
            user = self.require_admin(conn)
            if not user:
                return
            row = conn.execute("SELECT * FROM channels WHERE id = ?", (channel_id,)).fetchone()
            if not row:
                return self.send_error_json("频道不存在", 404)
            if row["is_mandatory"]:
                return self.send_error_json("默认必选频道不可删除", 400)
            conn.execute("DELETE FROM channels WHERE id = ?", (channel_id,))
            conn.commit()
            return self.send_json({"ok": True, "channels": get_channels(conn)})
        finally:
            conn.close()

    def handle_admin_update_role(self, target_user_id: int):
        if SSO_MODE:
            return self.send_error_json("班委与老师身份由论坛群组决定，请在论坛后台调整群组成员", 409)
        data = self.read_json_body()
        if data is None:
            return
        conn = get_conn()
        try:
            user = self.require_admin(conn)
            if not user:
                return
            target = conn.execute("SELECT * FROM users WHERE id = ?", (target_user_id,)).fetchone()
            if not target:
                return self.send_error_json("成员不存在", 404)
            role = str(data.get("role", target["role"])).strip()
            if role not in ("admin", "teacher", "lead", "member"):
                return self.send_error_json("角色无效", 400)
            if target_user_id == user["id"] and role not in ("admin", "teacher"):
                return self.send_error_json("不能取消自己的全局管理权限", 400)
            valid_channels = {c["name"] for c in get_channels(conn)}
            if role == "lead":
                if "managed_channels" in data:
                    raw_mc = data.get("managed_channels")
                    if not isinstance(raw_mc, list):
                        return self.send_error_json("负责项目列表格式无效", 400)
                    clean_mc = [str(c).strip() for c in raw_mc if str(c).strip() in valid_channels]
                else:
                    clean_mc = get_managed_channels(target)
                mc_json = json.dumps(list(dict.fromkeys(clean_mc)), ensure_ascii=False)
            else:
                mc_json = "[]"
            conn.execute("UPDATE users SET role = ?, managed_channels = ? WHERE id = ?", (role, mc_json, target_user_id))
            conn.commit()
            return self.send_json({"ok": True})
        finally:
            conn.close()

    def handle_admin_reset_password(self, target_user_id: int):
        if SSO_MODE:
            return self.send_error_json("本站没有密码，账号由社团网站管理", 409)
        data = self.read_json_body()
        if data is None:
            return
        conn = get_conn()
        try:
            user = self.require_admin(conn)
            if not user:
                return
            new_pwd = str(data.get("new_password", "")).strip()
            if len(new_pwd) < 6:
                return self.send_error_json("重置密码至少 6 位", 400)
            conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", (hash_password(new_pwd), target_user_id))
            conn.commit()
            return self.send_json({"ok": True})
        finally:
            conn.close()

    def handle_admin_get_member_tasks(self, target_user_id: int):
        """Admin view of a classmate's tasks: strictly excludes private personal tasks and all personal notes."""
        conn = get_conn()
        try:
            admin = self.require_admin(conn)
            if not admin:
                return
            target = conn.execute("SELECT * FROM users WHERE id = ?", (target_user_id,)).fetchone()
            if not target:
                return self.send_error_json("成员不存在", 404)

            target_info = serialize_user(target)
            subs = set(target_info["subscribed_channels"])
            mandatory = {c["name"] for c in get_channels(conn) if c["is_mandatory"]}

            # 1. Target's class tasks status (NEVER return personal_note)
            c_rows = conn.execute(
                """
                SELECT
                    ct.id, ct.title, ct.due_at, ct.channel, ct.tags, ct.default_priority,
                    ov.status AS user_status, ov.custom_priority AS custom_priority
                FROM class_tasks ct
                LEFT JOIN user_task_overrides ov ON ov.class_task_id = ct.id AND ov.user_id = ?
                WHERE ct.approval_status = 'approved'
                ORDER BY ct.due_at ASC, ct.id ASC
                """,
                (target_user_id,),
            ).fetchall()

            class_tasks = []
            for r in c_rows:
                is_sub = (r["channel"] in subs) or (r["channel"] in mandatory)
                st = r["user_status"] or "todo"
                eff_prio = r["custom_priority"] if r["custom_priority"] in VALID_PRIORITIES else r["default_priority"]
                class_tasks.append(
                    {
                        "id": r["id"],
                        "kind": "class",
                        "title": r["title"],
                        "due_at": r["due_at"],
                        "channel": r["channel"],
                        "tags": split_tags(r["tags"]),
                        "effective_priority": eff_prio,
                        "status": st,
                        "is_subscribed": is_sub,
                    }
                )

            # 2. Target's NON-PRIVATE personal tasks ONLY (is_private = 0, NEVER expose personal_note)
            p_rows = conn.execute(
                """
                SELECT id, title, description, due_at, channel, tags, priority, status
                FROM personal_tasks
                WHERE user_id = ? AND is_private = 0
                ORDER BY due_at ASC, id ASC
                """,
                (target_user_id,),
            ).fetchall()

            personal_tasks = [
                {
                    "id": r["id"],
                    "kind": "personal",
                    "title": r["title"],
                    "description": r["description"],
                    "due_at": r["due_at"],
                    "channel": r["channel"],
                    "tags": split_tags(r["tags"]),
                    "effective_priority": r["priority"],
                    "status": r["status"],
                }
                for r in p_rows
            ]

            return self.send_json(
                {
                    "member": target_info,
                    "class_tasks": class_tasks,
                    "personal_tasks": personal_tasks,
                }
            )
        finally:
            conn.close()

    # ---------- Calendar (.ics) Export ----------

    def handle_calendar_ics(self, qs: dict):
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            hide_private = qs.get("hide_private", ["0"])[0] == "1"
            class_tasks = self._enrich_class_tasks(conn, user, include_pending=False)
            personal_rows = (
                []
                if hide_private
                else conn.execute("SELECT * FROM personal_tasks WHERE user_id = ?", (user["id"],)).fetchall()
            )
            class_name = get_setting(conn, "class_name", "冠军班")
            lines = [
                "BEGIN:VCALENDAR",
                "VERSION:2.0",
                f"PRODID:-//{escape_ics(class_name)}//DDL Tracker//CN",
                f"X-WR-CALNAME:{escape_ics(class_name)} DDL",
            ]

            prio_cn = {"high": "高", "medium": "中", "low": "低"}

            def append_event(uid_str: str, title: str, start_at: str | None, due_at: str, desc: str, priority: str, tag: str):
                try:
                    dt_end = datetime.strptime(due_at[:16], "%Y-%m-%dT%H:%M")
                    dt_start = datetime.strptime(start_at[:16], "%Y-%m-%dT%H:%M") if start_at else dt_end
                except Exception:
                    return
                dt_start_str = dt_start.strftime("%Y%m%dT%H%M00")
                dt_end_str = dt_end.strftime("%Y%m%dT%H%M00")
                lines.extend(
                    [
                        "BEGIN:VEVENT",
                        f"UID:{uid_str}@champion-ddl",
                        f"DTSTART:{dt_start_str}",
                        f"DTEND:{dt_end_str}",
                        f"SUMMARY:[{escape_ics(tag)}][重要:{prio_cn.get(priority, '中')}] {escape_ics(title)}",
                        f"DESCRIPTION:{escape_ics(desc)}",
                        "BEGIN:VALARM",
                        "TRIGGER:-PT12H",
                        "ACTION:DISPLAY",
                        f"DESCRIPTION:DDL 即将到期：{escape_ics(title)}",
                        "END:VALARM",
                        "END:VEVENT",
                    ]
                )

            for t in class_tasks:
                if t["status"] == "ignored" or not t["is_subscribed"]:
                    continue
                full_desc = t["description"]
                if not hide_private and t["personal_note"]:
                    full_desc += f"\n\n[私人备注] {t['personal_note']}"
                append_event(
                    f"class-{t['id']}",
                    t["title"],
                    t.get("start_at"),
                    t["due_at"],
                    full_desc,
                    t["effective_priority"],
                    f"班级·{t['channel']}",
                )

            for r in personal_rows:
                full_desc = r["description"]
                if r["personal_note"]:
                    full_desc += f"\n\n[私人备注] {r['personal_note']}"
                append_event(
                    f"personal-{r['id']}",
                    r["title"],
                    r["start_at"] if "start_at" in r.keys() else None,
                    r["due_at"],
                    full_desc,
                    r["priority"],
                    f"个人·{r['channel']}",
                )

            lines.append("END:VCALENDAR")
            body = "\r\n".join(lines).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/calendar; charset=utf-8")
            self.send_header("Content-Disposition", 'attachment; filename="champion-ddl.ics"')
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        finally:
            conn.close()

    # ---------- 绑定钉钉（验证码由 worker 用公共钉钉账号私信发出）----------

    def _dingtalk_binding_view(self, conn, user_id: int) -> dict:
        b = conn.execute("SELECT dt_name, bound_at FROM dingtalk_bindings WHERE user_id = ?", (user_id,)).fetchone()
        r = conn.execute("SELECT status, message, expires_at FROM dingtalk_bind_requests WHERE user_id = ?", (user_id,)).fetchone()
        return {
            "enabled": DINGTALK_ENABLED,
            "bound": {"name": b["dt_name"], "bound_at": b["bound_at"]} if b else None,
            "request": {"status": r["status"], "message": r["message"], "expires_at": r["expires_at"]} if r else None,
        }

    def handle_get_dingtalk_binding(self):
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            return self.send_json(self._dingtalk_binding_view(conn, user["id"]))
        finally:
            conn.close()

    def handle_request_dingtalk_binding(self):
        if not DINGTALK_ENABLED:
            return self.send_error_json("钉钉提醒还没有开通", 404)
        data = self.read_json_body()
        if data is None:
            return
        name = str(data.get("name", "")).strip()
        if not (1 <= len(name) <= 24):
            return self.send_error_json("请填写你在钉钉里显示的名字", 400)
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            prev = conn.execute("SELECT created_at FROM dingtalk_bind_requests WHERE user_id = ?", (user["id"],)).fetchone()
            if prev and prev["created_at"] > datetime.fromtimestamp(time.time() - 60).strftime("%Y-%m-%dT%H:%M:%S"):
                return self.send_error_json("刚刚申请过，请过一分钟再试", 429)
            day_key = f"dt_req:{user['id']}:{datetime.now():%Y-%m-%d}"
            day_count = int(get_setting(conn, day_key, "0") or 0)
            if day_count >= 3:
                return self.send_error_json("今天已经申请过 3 次了，明天再试，或者联系班委", 429)
            set_setting(conn, day_key, str(day_count + 1))
            conn.execute(
                """
                INSERT INTO dingtalk_bind_requests (user_id, query_name, status, message, created_at)
                VALUES (?, ?, 'lookup', '正在钉钉通讯录里找你…', ?)
                ON CONFLICT(user_id) DO UPDATE SET query_name = excluded.query_name, status = 'lookup',
                    message = excluded.message, created_at = excluded.created_at, dt_user_id = NULL,
                    dt_name = NULL, code_hash = NULL, attempts = 0, expires_at = NULL
                """,
                (user["id"], name, now_iso()),
            )
            conn.commit()
            return self.send_json(self._dingtalk_binding_view(conn, user["id"]))
        finally:
            conn.close()

    def handle_verify_dingtalk_binding(self):
        data = self.read_json_body()
        if data is None:
            return
        code = str(data.get("code", "")).strip()
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            r = conn.execute("SELECT * FROM dingtalk_bind_requests WHERE user_id = ?", (user["id"],)).fetchone()
            if not r or r["status"] != "code_sent":
                return self.send_error_json("没有等待验证的绑定申请", 400)
            if r["expires_at"] < now_iso() or r["attempts"] >= 5:
                conn.execute("DELETE FROM dingtalk_bind_requests WHERE user_id = ?", (user["id"],))
                conn.commit()
                return self.send_error_json("验证码已失效，请重新申请", 400)
            if not hmac.compare_digest(binding_code_hash(user["id"], code), r["code_hash"] or ""):
                conn.execute("UPDATE dingtalk_bind_requests SET attempts = attempts + 1 WHERE user_id = ?", (user["id"],))
                conn.commit()
                return self.send_error_json("验证码不对", 400)
            holder = conn.execute("SELECT user_id FROM dingtalk_bindings WHERE dt_user_id = ?", (r["dt_user_id"],)).fetchone()
            if holder and holder["user_id"] != user["id"]:
                return self.send_error_json("这个钉钉账号已经绑定了别的同学，请联系班委", 409)
            try:
                conn.execute(
                    """
                    INSERT INTO dingtalk_bindings (user_id, dt_user_id, dt_name, bound_at) VALUES (?, ?, ?, ?)
                    ON CONFLICT(user_id) DO UPDATE SET dt_user_id = excluded.dt_user_id, dt_name = excluded.dt_name,
                        bound_at = excluded.bound_at
                    """,
                    (user["id"], r["dt_user_id"], r["dt_name"], now_iso()),
                )
            except sqlite3.IntegrityError:  # 两个人同时验证同一个钉钉号：后到的失败，不会顶掉先到的
                return self.send_error_json("这个钉钉账号已经绑定了别的同学，请联系班委", 409)
            conn.execute("DELETE FROM dingtalk_bind_requests WHERE user_id = ?", (user["id"],))
            conn.commit()
            return self.send_json(self._dingtalk_binding_view(conn, user["id"]))
        finally:
            conn.close()

    def handle_delete_dingtalk_binding(self):
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            conn.execute("DELETE FROM dingtalk_bindings WHERE user_id = ?", (user["id"],))
            conn.execute("DELETE FROM dingtalk_bind_requests WHERE user_id = ?", (user["id"],))
            conn.commit()
            return self.send_json(self._dingtalk_binding_view(conn, user["id"]))
        finally:
            conn.close()

    # ---------- 社团账号登录（DiscourseConnect 协议，登录中心是 SITE_URL）----------

    def handle_sso_login(self):
        nonce = secrets.token_hex(16)
        qs = parse_qs(urlparse(self.path).query)
        next_path = (qs.get("next") or [""])[0]
        # 只接受本站相对路径，防止开放重定向
        if not next_path.startswith("/") or next_path.startswith("//") or any(ch in next_path for ch in "\r\n"):
            next_path = ""
        return_to = PUBLIC_URL + "/sso_callback" + (("?" + urlencode({"next": next_path})) if next_path else "")
        payload = base64.b64encode(urlencode({"nonce": nonce, "return_sso_url": return_to}).encode()).decode()
        sig = hmac.new(SSO_SECRET.encode(), payload.encode(), hashlib.sha256).hexdigest()
        target = f"{SITE_URL}/session/sso_provider?" + urlencode({"sso": payload, "sig": sig})
        return self.redirect(target, [f"{NONCE_COOKIE}={nonce}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600{COOKIE_SECURE}"])

    def handle_sso_callback(self, qs: dict):
        sso = (qs.get("sso") or [""])[0]
        sig = (qs.get("sig") or [""])[0]
        nonce = self.read_cookie(NONCE_COOKIE)
        good = hmac.new(SSO_SECRET.encode(), sso.encode(), hashlib.sha256).hexdigest()
        if not sso or not nonce or not hmac.compare_digest(sig, good):
            return self.send_text(400, "登录校验失败，请回到首页重新登录。")
        try:
            info = dict(parse_qsl(base64.b64decode(sso).decode("utf-8")))
            forum_id = int(info["external_id"])
            username = info["username"]
        except (ValueError, KeyError):
            return self.send_text(400, "登录信息不完整，请回到首页重新登录。")
        if not hmac.compare_digest(info.get("nonce", ""), nonce):
            return self.send_text(400, "登录已过期，请回到首页重新登录。")
        groups = {g.strip() for g in info.get("groups", "").split(",") if g.strip()}
        if groups & TEACHER_GROUPS:
            role = "teacher"
        elif info.get("admin") == "true" or groups & ADMIN_GROUPS:
            role = "admin"
        else:
            role = "member"
        conn = get_conn()
        try:
            # 论坛用户名全站唯一：本站还挂着这个名字的别人，说明对方在论坛改过名，让出来
            conn.execute(
                "UPDATE users SET username = username || '~' || forum_id WHERE username = ? AND forum_id IS NOT NULL AND forum_id != ?",
                (username, forum_id),
            )
            row = conn.execute("SELECT id FROM users WHERE forum_id = ?", (forum_id,)).fetchone()
            if row:
                # 昵称在本站可以自己改，所以只同步用户名和班委身份
                conn.execute("UPDATE users SET username = ?, role = ? WHERE id = ?", (username, role, row["id"]))
                uid = row["id"]
            else:
                subs = json.dumps([c["name"] for c in get_channels(conn)], ensure_ascii=False)
                cur = conn.execute(
                    """
                    INSERT INTO users (username, display_name, password_hash, role, subscribed_channels, created_at, forum_id)
                    VALUES (?, ?, '!sso', ?, ?, ?, ?)
                    """,
                    (username, (info.get("name") or username)[:24], role, subs, now_iso(), forum_id),
                )
                uid = cur.lastrowid
            conn.commit()
        except sqlite3.IntegrityError:
            return self.send_text(409, "这个用户名已被本站的其他账号占用，请联系班委处理。")
        finally:
            conn.close()
        _, session = self.build_session_cookie_header(create_session_token(uid))
        next_path = (qs.get("next") or ["/"])[0]
        if not next_path.startswith("/") or next_path.startswith("//") or any(ch in next_path for ch in "\r\n"):
            next_path = "/"
        return self.redirect(next_path, [session, f"{NONCE_COOKIE}=; Path=/; Max-Age=0{COOKIE_SECURE}"])

    # ---------- DingTalk Auto-Ingestion & AI Parsing ----------

    def _get_ai_cfg(self, conn) -> dict:
        if AI_FROM_ENV:
            return {
                "ai_api_base": os.environ.get("OPENAI_BASE_URL", ""),
                "ai_api_key": os.environ["OPENAI_API_KEY"],
                "ai_model": os.environ.get("AI_MODEL", ""),
            }
        return {
            "ai_api_base": get_setting(conn, "ai_api_base", ""),
            "ai_api_key": get_setting(conn, "ai_api_key", ""),
            "ai_model": get_setting(conn, "ai_model", ""),
        }

    def _existing_class_task_stubs(self, conn) -> list:
        rows = conn.execute("SELECT id, title, due_at FROM class_tasks").fetchall()
        return [{"id": r["id"], "title": r["title"], "due_at": r["due_at"]} for r in rows]

    def _default_system_creator_id(self, conn) -> int:
        row = conn.execute("SELECT id FROM users WHERE role IN ('admin', 'teacher') ORDER BY id ASC LIMIT 1").fetchone()
        if row:
            return int(row["id"])
        row = conn.execute("SELECT id FROM users ORDER BY id ASC LIMIT 1").fetchone()
        return int(row["id"]) if row else 1

    def handle_admin_get_dingtalk_settings(self):
        conn = get_conn()
        try:
            user = self.require_admin(conn)
            if not user:
                return
            token = get_setting(conn, "dingtalk_token", "")
            if not token:
                token = secrets.token_hex(12)
                set_setting(conn, "dingtalk_token", token)
                conn.commit()
            raw_key = "platform" if AI_FROM_ENV else get_setting(conn, "ai_api_key", "")
            ai_cfg = self._get_ai_cfg(conn)
            masked_key = (raw_key[:4] + "••••" + raw_key[-4:]) if len(raw_key) > 10 else ("••••" if raw_key else "")
            return self.send_json(
                {
                    "dingtalk_token": token,
                    "dingtalk_secret": get_setting(conn, "dingtalk_secret", ""),
                    "dingtalk_auto_approve": get_setting(conn, "dingtalk_auto_approve", "0") == "1",
                    # 钉钉 worker 收录默认直接发布（独立设置，默认开启；见 db.worker_auto_publish_enabled）
                    "dingtalk_worker_auto_publish": worker_auto_publish_enabled(conn),
                    "ai_api_base": ai_cfg["ai_api_base"],
                    "ai_model": ai_cfg["ai_model"],
                    "ai_key_configured": bool(raw_key),
                    "ai_key_masked": "由社团平台提供" if AI_FROM_ENV else masked_key,
                    "ai_from_platform": AI_FROM_ENV,
                    "dingtalk_enabled": DINGTALK_ENABLED,
                    "dingtalk_worker": json.loads(get_setting(conn, "dt_worker_status", "{}") or "{}"),
                    "dingtalk_bound_count": conn.execute("SELECT COUNT(*) FROM dingtalk_bindings").fetchone()[0],
                }
            )
        finally:
            conn.close()

    def handle_admin_update_dingtalk_settings(self):
        data = self.read_json_body()
        if data is None:
            return
        conn = get_conn()
        try:
            user = self.require_admin(conn)
            if not user:
                return
            if data.get("regenerate_token"):
                set_setting(conn, "dingtalk_token", secrets.token_hex(12))
            if "dingtalk_secret" in data:
                set_setting(conn, "dingtalk_secret", str(data["dingtalk_secret"] or "").strip())
            if "dingtalk_auto_approve" in data:
                value = "1" if data["dingtalk_auto_approve"] else "0"
                set_setting(conn, "dingtalk_auto_approve", value)
                # 后台这个开关是“钉钉自动直发”的总闸：一并控制 worker 的默认直发，关掉即可回退为先审后发
                set_setting(conn, "dingtalk_worker_auto_publish", value)
            if "dingtalk_worker_auto_publish" in data:
                set_setting(conn, "dingtalk_worker_auto_publish", "1" if data["dingtalk_worker_auto_publish"] else "0")
            if AI_FROM_ENV:
                data = {k: v for k, v in data.items() if not k.startswith("ai_")}
            if "ai_api_base" in data:
                set_setting(conn, "ai_api_base", str(data["ai_api_base"] or "").strip())
            if "ai_model" in data:
                set_setting(conn, "ai_model", str(data["ai_model"] or "").strip())
            if "ai_api_key" in data:
                key_val = str(data["ai_api_key"] or "").strip()
                # Empty string clears key; ignore untouched masked placeholder
                if "••••" not in key_val:
                    set_setting(conn, "ai_api_key", key_val)
            conn.commit()
            return self.send_json({"ok": True, "dingtalk_token": get_setting(conn, "dingtalk_token", "")})
        finally:
            conn.close()

    def handle_list_dingtalk_logs(self):
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            if not is_staff(user):
                return self.send_json({"logs": []})  # 原始群消息只给班委看
            rows = conn.execute(
                "SELECT * FROM dingtalk_logs ORDER BY id DESC LIMIT 20"
            ).fetchall()
            logs = []
            for r in rows:
                try:
                    ids = json.loads(r["created_task_ids"] or "[]")
                except Exception:
                    ids = []
                try:
                    detail = json.loads(r["detail"] or "{}") if "detail" in r.keys() else {}
                except Exception:
                    detail = {}
                logs.append(
                    {
                        "id": r["id"],
                        "source_type": r["source_type"],
                        "sender_name": r["sender_name"],
                        "raw_text": r["raw_text"],
                        "extracted_count": r["extracted_count"],
                        "created_task_ids": ids,
                        "parser_used": r["parser_used"],
                        "status": r["status"],
                        "created_at": r["created_at"],
                        "group_id": r["group_id"] if "group_id" in r.keys() else "",
                        "detail": detail,
                    }
                )
            return self.send_json(
                {
                    "logs": logs,
                    "auto_approve": get_setting(conn, "dingtalk_auto_approve", "0") == "1",
                }
            )
        finally:
            conn.close()

    def handle_parse_dingtalk(self):
        data = self.read_json_body()
        if data is None:
            return
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            raw_text = str(data.get("text", "")).strip()
            if not raw_text:
                return self.send_error_json("请先粘贴一段钉钉群消息或通知内容", 400)
            sender = str(data.get("sender", "")).strip() or user["display_name"]
            ch_names = [c["name"] for c in get_channels(conn)]
            existing = self._existing_class_task_stubs(conn)
            res = extract_dingtalk_tasks(
                raw_text=raw_text,
                channel_names=ch_names,
                existing_tasks=existing,
                default_sender=sender,
                ai_cfg=self._get_ai_cfg(conn),
            )
            return self.send_json(
                {
                    "items": res["items"],
                    "parser_used": res["parser_used"],
                    "auto_approve": get_setting(conn, "dingtalk_auto_approve", "0") == "1",
                }
            )
        finally:
            conn.close()

    def handle_commit_dingtalk(self):
        data = self.read_json_body()
        if data is None:
            return
        conn = get_conn()
        try:
            user = self.require_auth(conn)
            if not user:
                return
            items = data.get("items")
            if not isinstance(items, list) or not items:
                return self.send_error_json("请至少勾选一条要收录的任务", 400)

            auto_approve = get_setting(conn, "dingtalk_auto_approve", "0") == "1"
            approval_status = "approved" if (auto_approve or is_staff(user)) else "pending"
            raw_text = str(data.get("raw_text", "")).strip()[:2000]
            parser_used = str(data.get("parser_used", "local-rules")).strip() or "local-rules"
            source_type = str(data.get("source_type", "paste")).strip() or "paste"

            ts = now_iso()
            created_ids = []
            for it in items:
                if not isinstance(it, dict):
                    continue
                title = str(it.get("title", "")).strip()
                due_at = validate_due_at(it.get("due_at", ""))
                if not title or not due_at:
                    continue
                start_raw = it.get("start_at")
                start_at = validate_due_at(start_raw) if start_raw else None
                if start_at and start_at >= due_at:
                    start_at = None
                channel = str(it.get("channel", "全体通用")).strip() or "全体通用"
                prio = str(it.get("priority", "medium")).strip().lower()
                if prio not in VALID_PRIORITIES:
                    prio = "medium"
                tags = normalize_tags_to_str(it.get("tags", ["钉钉收录"]))
                desc = str(it.get("description", "")).strip()
                item_status = "approved" if (auto_approve or can_manage_channel(user, channel)) else "pending"

                cur = conn.execute(
                    """
                    INSERT INTO class_tasks (
                        title, description, start_at, due_at, channel, tags, default_priority, approval_status, created_by, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (title[:120], desc, start_at, due_at, channel, tags, prio, item_status, user["id"], ts, ts),
                )
                created_ids.append(cur.lastrowid)

            if not created_ids:
                return self.send_error_json("没有有效的任务可写入，请检查标题与时间格式", 400)

            conn.execute(
                """
                INSERT INTO dingtalk_logs (source_type, sender_name, raw_text, extracted_count, created_task_ids, parser_used, status, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    source_type,
                    user["display_name"],
                    raw_text or f"批量导入 {len(created_ids)} 条任务",
                    len(created_ids),
                    json.dumps(created_ids),
                    parser_used,
                    "published" if approval_status == "approved" else "pending",
                    ts,
                ),
            )
            conn.commit()
            return self.send_json(
                {
                    "ok": True,
                    "created_count": len(created_ids),
                    "created_ids": created_ids,
                    "approval_status": approval_status,
                    "message": (
                        f"已自动收录并同步 {len(created_ids)} 条任务至全班时间线"
                        if approval_status == "approved"
                        else f"已提交 {len(created_ids)} 条提议至公共广场待审"
                    ),
                },
                status=201,
            )
        finally:
            conn.close()

    def handle_dingtalk_webhook(self, qs: dict):
        """
        External auto-ingestion endpoint for:
        1) DingTalk Outgoing Robot / Enterprise Bot Webhook
        2) Local dingtalk_bridge.py (DingTalk Stream mode)
        3) iOS Shortcuts / Desktop quick-push scripts
        Accepts BOTH teachers AND classmates!
        """
        data = self.read_json_body()
        if data is None:
            return
        conn = get_conn()
        try:
            expected_token = get_setting(conn, "dingtalk_token", "")
            req_token = (qs.get("token") or [""])[0].strip() or (self.headers.get("X-Meridian-Token") or "").strip()

            # Optional DingTalk HMAC-SHA256 signature verification
            secret = get_setting(conn, "dingtalk_secret", "")
            dt_ts = (self.headers.get("timestamp") or "").strip()
            dt_sign = (self.headers.get("sign") or "").strip()

            auth_ok = False
            if expected_token and req_token and hmac.compare_digest(req_token, expected_token):
                auth_ok = True
            elif secret and dt_ts.isdigit() and dt_sign and abs(time.time() * 1000 - int(dt_ts)) <= 3600 * 1000:
                string_to_sign = f"{dt_ts}\n{secret}".encode("utf-8")
                expected_sign = base64.b64encode(
                    hmac.new(secret.encode("utf-8"), string_to_sign, hashlib.sha256).digest()
                ).decode("utf-8")
                if hmac.compare_digest(dt_sign, expected_sign):
                    auth_ok = True

            if not auth_ok:
                return self.send_error_json("钉钉接入密钥（token 或签名）校验失败", 401)

            # Support standard DingTalk robot payload AND generic {text, sender} payload
            raw_text = ""
            if isinstance(data.get("text"), dict):
                raw_text = str(data["text"].get("content", "")).strip()
            elif isinstance(data.get("text"), str):
                raw_text = data["text"].strip()
            elif isinstance(data.get("content"), str):
                raw_text = data["content"].strip()

            sender = (
                str(data.get("senderNick") or data.get("sender") or data.get("sender_name") or "钉钉群成员").strip()
            )
            source_type = str(data.get("source_type") or ("webhook" if "senderNick" in data else "ingest")).strip()

            if not raw_text:
                return self.send_json({"ok": True, "created_count": 0, "msgtype": "empty"})

            ch_names = [c["name"] for c in get_channels(conn)]
            existing = self._existing_class_task_stubs(conn)
            parsed = extract_dingtalk_tasks(
                raw_text=raw_text,
                channel_names=ch_names,
                existing_tasks=existing,
                default_sender=sender,
                ai_cfg=self._get_ai_cfg(conn),
            )
            candidates = parsed["items"]
            parser_used = parsed["parser_used"]
            new_items = [it for it in candidates if not it.get("is_duplicate")]
            dup_count = len(candidates) - len(new_items)

            ts = now_iso()
            if not new_items:
                status = "duplicate" if dup_count > 0 else "ignored_chatter"
                conn.execute(
                    """
                    INSERT INTO dingtalk_logs (source_type, sender_name, raw_text, extracted_count, created_task_ids, parser_used, status, created_at)
                    VALUES (?, ?, ?, 0, '[]', ?, ?, ?)
                    """,
                    (source_type, sender, raw_text[:2000], parser_used, status, ts),
                )
                conn.commit()
                if dup_count > 0:
                    return self.send_json(
                        {
                            "ok": True,
                            "created_count": 0,
                            "skipped_duplicates": dup_count,
                            "msgtype": "text",
                            "text": {"content": f"ℹ️ 检测到 {dup_count} 条已在冠军班 DDL 中存在，已自动去重跳过。"},
                        }
                    )
                return self.send_json({"ok": True, "created_count": 0, "status": "ignored_chatter", "msgtype": "empty"})

            auto_approve = get_setting(conn, "dingtalk_auto_approve", "0") == "1"
            approval_status = "approved" if auto_approve else "pending"
            creator_id = self._default_system_creator_id(conn)

            created_ids = []
            summary_lines = []
            for it in new_items:
                cur = conn.execute(
                    """
                    INSERT INTO class_tasks (
                        title, description, start_at, due_at, channel, tags, default_priority, approval_status, created_by, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        it["title"][:120],
                        it["description"],
                        it["start_at"],
                        it["due_at"],
                        it["channel"],
                        normalize_tags_to_str(it.get("tags", ["钉钉收录"])),
                        it["priority"],
                        approval_status,
                        creator_id,
                        ts,
                        ts,
                    ),
                )
                created_ids.append(cur.lastrowid)
                kind_str = f"区间 {it['start_at'][5:16]}–{it['due_at'][11:16]}" if it["start_at"] else f"DDL {it['due_at'][5:16]}"
                summary_lines.append(f"- **{it['title']}**（{it['channel']} · {kind_str}）")

            conn.execute(
                """
                INSERT INTO dingtalk_logs (source_type, sender_name, raw_text, extracted_count, created_task_ids, parser_used, status, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    source_type,
                    sender,
                    raw_text[:2000],
                    len(created_ids),
                    json.dumps(created_ids),
                    parser_used,
                    "published" if approval_status == "approved" else "pending",
                    ts,
                ),
            )
            conn.commit()

            class_name = get_setting(conn, "class_name", "冠军班")
            reply_title = f"已收录 {len(created_ids)} 条至{class_name} DDL"
            reply_md = (
                f"### ✅ {reply_title}\n"
                f"> 发起人：{sender} ｜ 状态：{'已全班同步' if approval_status == 'approved' else '已进入待审队列'}\n\n"
                + "\n".join(summary_lines)
            )
            return self.send_json(
                {
                    "ok": True,
                    "created_count": len(created_ids),
                    "created_ids": created_ids,
                    "approval_status": approval_status,
                    "parser_used": parser_used,
                    "msgtype": "markdown",
                    "markdown": {"title": reply_title, "text": reply_md},
                },
                status=201,
            )
        finally:
            conn.close()


def run_server():
    if SSO_MODE and not PUBLIC_URL.startswith("https://"):
        raise SystemExit("社团模式（设置了 SSO_SECRET）需要同时设置 PUBLIC_URL，例如 https://ddl.aiforus.cv")
    if SSO_MODE and len(os.environ.get("SESSION_SECRET", "")) < 32:
        raise SystemExit("社团模式需要设置 SESSION_SECRET（至少 32 个字符的随机串）")
    init_db(seed_demo=not SSO_MODE)
    host = os.environ.get("HOST", "0.0.0.0")
    port = int(os.environ.get("PORT", "8000"))
    server = ThreadingHTTPServer((host, port), DDLHandler)
    print(f"============================================")
    print(f"  冠军班 DDL 信息汇总网站 已启动!")
    print(f"  本地访问地址: http://127.0.0.1:{port}")
    print(f"  局域网访问:   http://<你的局域网IP>:{port}")
    print(f"============================================")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n服务已停止。")
    finally:
        server.server_close()


if __name__ == "__main__":
    run_server()
