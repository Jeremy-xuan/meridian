import hashlib
import hmac
import json
import os
import secrets
import sqlite3
from datetime import datetime, timedelta
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
DB_PATH = Path(os.environ.get("DDL_DB_PATH", str(DATA_DIR / "champion_ddl.db")))

DEFAULT_CHANNELS = [
    ("全体通用", "#4F46E5", 1, 0),
    ("美本申请", "#EC4899", 0, 1),
    ("AP微积分BC", "#0EA5E9", 0, 2),
    ("AP物理C", "#8B5CF6", 0, 3),
    ("AP宏观经济", "#F59E0B", 0, 4),
    ("英语文学", "#10B981", 0, 5),
]


def now_iso() -> str:
    return datetime.now().strftime("%Y-%m-%dT%H:%M:%S")


def get_conn() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
    return f"scrypt${salt.hex()}${dk.hex()}"


def binding_code_hash(user_id: int, code: str) -> str:
    """绑定钉钉的验证码只存摘要。网页和 worker 用同一个 SESSION_SECRET 算。"""
    key = os.environ.get("SESSION_SECRET", "").encode()
    return hmac.new(key, f"dingtalk-bind:{user_id}:{code}".encode(), hashlib.sha256).hexdigest()


def verify_password(password: str, stored: str) -> bool:
    try:
        scheme, salt_hex, hash_hex = stored.split("$", 2)
        if scheme != "scrypt":
            return False
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(hash_hex)
        actual = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def init_db(seed_demo: bool = False) -> None:
    """seed_demo 只有本地开发模式的网页进程会传 True；worker 和社团模式永远不建演示数据。"""
    conn = get_conn()
    try:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS channels (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT UNIQUE NOT NULL,
                color TEXT NOT NULL DEFAULT '#4F46E5',
                is_mandatory INTEGER NOT NULL DEFAULT 0,
                sort_order INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT UNIQUE NOT NULL,
                display_name TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'member',
                subscribed_channels TEXT NOT NULL DEFAULT '["全体通用"]',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS class_tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                due_at TEXT NOT NULL,
                channel TEXT NOT NULL DEFAULT '全体通用',
                tags TEXT NOT NULL DEFAULT '',
                default_priority TEXT NOT NULL DEFAULT 'medium',
                approval_status TEXT NOT NULL DEFAULT 'approved',
                created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS user_task_overrides (
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                class_task_id INTEGER NOT NULL REFERENCES class_tasks(id) ON DELETE CASCADE,
                status TEXT NOT NULL DEFAULT 'todo',
                custom_priority TEXT DEFAULT NULL,
                personal_note TEXT NOT NULL DEFAULT '',
                updated_at TEXT NOT NULL,
                PRIMARY KEY (user_id, class_task_id)
            );

            CREATE TABLE IF NOT EXISTS personal_tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                title TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                personal_note TEXT NOT NULL DEFAULT '',
                due_at TEXT NOT NULL,
                channel TEXT NOT NULL DEFAULT '个人事务',
                tags TEXT NOT NULL DEFAULT '',
                priority TEXT NOT NULL DEFAULT 'medium',
                status TEXT NOT NULL DEFAULT 'todo',
                is_private INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS dingtalk_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                source_type TEXT NOT NULL DEFAULT 'webhook',
                sender_name TEXT NOT NULL DEFAULT '钉钉群',
                raw_text TEXT NOT NULL DEFAULT '',
                extracted_count INTEGER NOT NULL DEFAULT 0,
                created_task_ids TEXT NOT NULL DEFAULT '[]',
                parser_used TEXT NOT NULL DEFAULT 'local-rules',
                status TEXT NOT NULL DEFAULT 'ok',
                created_at TEXT NOT NULL
            );

            -- 钉钉：同学绑定的钉钉账号（一个钉钉账号只能绑一个同学）
            CREATE TABLE IF NOT EXISTS dingtalk_bindings (
                user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                dt_user_id TEXT NOT NULL UNIQUE,
                dt_name TEXT NOT NULL,
                bound_at TEXT NOT NULL
            );
            -- 钉钉：进行中的绑定申请（网页写入 lookup，worker 查人发验证码，网页核对验证码）
            CREATE TABLE IF NOT EXISTS dingtalk_bind_requests (
                user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                query_name TEXT NOT NULL,
                status TEXT NOT NULL,
                dt_user_id TEXT,
                dt_name TEXT,
                code_hash TEXT,
                attempts INTEGER NOT NULL DEFAULT 0,
                message TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                expires_at TEXT
            );
            -- 钉钉：每条班级 DDL 对应的钉钉待办（不加外键：DDL 删了也要靠这行去删钉钉里的待办）
            CREATE TABLE IF NOT EXISTS dingtalk_push (
                class_task_id INTEGER PRIMARY KEY,
                remote_id TEXT NOT NULL,
                executors TEXT NOT NULL DEFAULT '[]',
                fingerprint TEXT NOT NULL,
                pushed_at TEXT NOT NULL,
                reminders_done INTEGER NOT NULL DEFAULT 0,
                fail_count INTEGER NOT NULL DEFAULT 0,
                last_error TEXT NOT NULL DEFAULT ''
            );
            -- 钉钉：读过的群消息（去重用，保留 30 天）
            CREATE TABLE IF NOT EXISTS dingtalk_seen (
                msg_id TEXT PRIMARY KEY,
                seen_at TEXT NOT NULL
            );
            """
        )

        # Safe idempotent migrations for existing databases
        _ensure_column(conn, "class_tasks", "tags", "TEXT NOT NULL DEFAULT ''")
        _ensure_column(conn, "class_tasks", "start_at", "TEXT DEFAULT NULL")
        _ensure_column(conn, "personal_tasks", "tags", "TEXT NOT NULL DEFAULT ''")
        _ensure_column(conn, "personal_tasks", "is_private", "INTEGER NOT NULL DEFAULT 0")
        _ensure_column(conn, "personal_tasks", "start_at", "TEXT DEFAULT NULL")
        # 社团账号的论坛用户 ID（社团模式下按它认人）
        _ensure_column(conn, "users", "forum_id", "INTEGER DEFAULT NULL")
        conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_forum_id ON users(forum_id)")

        # Default settings
        defaults = {
            "class_name": "冠军班",
            "invite_code": "CHAMPION2026",
            "session_secret": secrets.token_hex(32),
            "dingtalk_token": secrets.token_hex(12),
            "dingtalk_secret": "",
            "dingtalk_auto_approve": "0",  # 默认先进班委审核队列，班委可以在班委中枢里打开自动发布
            "ai_api_base": "",
            "ai_api_key": "",
            "ai_model": "",
        }
        for k, v in defaults.items():
            conn.execute("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", (k, v))

        # Default channels
        for name, color, mandatory, order in DEFAULT_CHANNELS:
            conn.execute(
                "INSERT OR IGNORE INTO channels (name, color, is_mandatory, sort_order) VALUES (?, ?, ?, ?)",
                (name, color, mandatory, order),
            )

        # Seed initial demo users & realistic AP / college-app DDLs if DB is brand new
        # 只有调用方明确要求才建演示账号和演示数据（以前按"有没有 SSO_SECRET"判断，
        # 结果没有这个变量的 worker 往正式库里灌了演示数据，2026-12-14）
        user_count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
        if user_count == 0 and seed_demo:
            _seed_demo_data(conn)

        conn.commit()
    finally:
        conn.close()


def _ensure_column(conn: sqlite3.Connection, table: str, column: str, definition: str) -> None:
    cols = {r["name"] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()}
    if column not in cols:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")


def _seed_demo_data(conn: sqlite3.Connection) -> None:
    now = datetime.now()
    all_channels = [c[0] for c in DEFAULT_CHANNELS]

    def fmt_due(days: int, hour: int, minute: int = 0) -> str:
        target = (now + timedelta(days=days)).replace(hour=hour, minute=minute, second=0, microsecond=0)
        if days == 0 and target <= now:
            target = (now + timedelta(hours=6)).replace(minute=0, second=0, microsecond=0)
        return target.strftime("%Y-%m-%dT%H:%M")

    # 1. Demo accounts
    demo_users = [
        ("admin", "林班长", "admin123", "admin", all_channels),
        ("student", "陈同学", "123456", "member", ["全体通用", "美本申请", "AP微积分BC", "AP物理C", "英语文学"]),
        ("wang", "王同学", "123456", "member", ["全体通用", "美本申请", "AP微积分BC", "AP宏观经济"]),
        ("li", "李同学", "123456", "member", all_channels),
    ]
    user_ids = {}
    for uname, dname, pwd, role, subs in demo_users:
        cur = conn.execute(
            """
            INSERT INTO users (username, display_name, password_hash, role, subscribed_channels, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (uname, dname, hash_password(pwd), role, json.dumps(subs, ensure_ascii=False), now_iso()),
        )
        user_ids[uname] = cur.lastrowid

    # 2. Class DDLs
    sample_class_tasks = [
        (
            "AP 微积分 BC：Unit 6 积分技巧习题集上交",
            "完成教材 P142-148 偶数题（共 12 题），需写出完整分部积分与部分分式步骤，拍照合成单个 PDF 上传至课程平台。",
            fmt_due(0, 22, 0),
            "AP微积分BC",
            "medium",
            "approved",
            user_ids["admin"],
        ),
        (
            "推荐信信息收集表（Brag Sheet）终稿提交",
            "全员必交！请按英文模板填写个人亮点、课堂互动案例、课外项目经历及拟申请专业方向，发给对应学科推荐老师与升学指导邮箱。",
            fmt_due(1, 23, 59),
            "全体通用",
            "high",
            "approved",
            user_ids["admin"],
        ),
        (
            "英语文学：《哈姆雷特》第三幕精读批注",
            "重点分析 To be or not to be 独白中的意象与心理转折，至少 300 词英文评论，课堂将随机抽查展示。",
            fmt_due(2, 19, 30),
            "英语文学",
            "medium",
            "approved",
            user_ids["admin"],
        ),
        (
            "美本 RD 轮次主文书（Personal Statement）三稿互评",
            "将 650 词以内主文书三稿命名为「姓名_PS_V3.docx」发到互评小组，并完成两位搭档的批注反馈。",
            fmt_due(3, 22, 0),
            "美本申请",
            "high",
            "approved",
            user_ids["admin"],
        ),
        (
            "AP 物理 C：电磁学 Lab 4 实验报告",
            "需包含误差分析、U-I 拟合图像及结论讨论，双人小组协作但每人独立提交一份报告。",
            fmt_due(5, 20, 0),
            "AP物理C",
            "medium",
            "approved",
            user_ids["admin"],
        ),
        (
            "AP 宏观经济：货币政策案例分析 PPT 初稿",
            "围绕近两年美联储加息/降息周期做 8-10 页英文展示稿，结合 AD-AS 模型图进行阐释。",
            fmt_due(7, 18, 0),
            "AP宏观经济",
            "low",
            "approved",
            user_ids["admin"],
        ),
        (
            "AP 考试最终报名科目核对与家长签字表",
            "请核对 College Board 账号中的报考科目、考点与个人姓名拼音，打印核对单由家长签字后交给学习委员汇总。",
            fmt_due(10, 17, 0),
            "全体通用",
            "high",
            "approved",
            user_ids["admin"],
        ),
        (
            "升学讲座心得与选校初筛表（待审核提议）",
            "周五升学指导课要求大家初步整理 3 所冲刺校、3 所匹配校、2 所保底校名单（同学提议加入全员 DDL）。",
            fmt_due(6, 21, 0),
            "美本申请",
            "medium",
            "pending",
            user_ids["student"],
        ),
    ]

    class_task_ids = []
    for row in sample_class_tasks:
        cur = conn.execute(
            """
            INSERT INTO class_tasks (
                title, description, due_at, channel, default_priority, approval_status, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (*row, now_iso(), now_iso()),
        )
        class_task_ids.append(cur.lastrowid)

    # 3. Overrides to show realistic per-user completion, priority override & private notes
    overrides = [
        # student overrides
        (
            user_ids["student"],
            class_task_ids[0],
            "todo",
            "high",
            "我这章分部积分有点薄弱，今晚晚自习先攻克第 8、10 题！",
        ),
        (
            user_ids["student"],
            class_task_ids[1],
            "todo",
            None,
            "找微积分张老师 + 物理李老师写推荐信，明天午休先去办公室当面沟通。",
        ),
        (
            user_ids["student"],
            class_task_ids[2],
            "done",
            "low",
            "已写完 380 词并检查语法。",
        ),
        # admin overrides
        (user_ids["admin"], class_task_ids[0], "done", None, "已交并核对过答案。"),
        (user_ids["admin"], class_task_ids[1], "done", "high", "两位老师的问卷都发邮件啦！"),
        # other classmates progress (for anonymous class completion bar)
        (user_ids["wang"], class_task_ids[0], "done", None, ""),
        (user_ids["wang"], class_task_ids[1], "done", None, ""),
        (user_ids["li"], class_task_ids[1], "done", None, ""),
        (user_ids["li"], class_task_ids[2], "done", None, ""),
    ]
    for uid, tid, st, prio, note in overrides:
        conn.execute(
            """
            INSERT INTO user_task_overrides (user_id, class_task_id, status, custom_priority, personal_note, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (uid, tid, st, prio, note, now_iso()),
        )

    # 4. Personal private tasks (last item is is_private: 1 = hidden from admins, 0 = visible to admins)
    personal_samples = [
        (
            user_ids["student"],
            "梦校补充文书 Why Major 提纲定稿",
            "结合夏校机器人项目经历与该校工程学院课程特色，控制在 250 词以内。",
            "先不要告诉别人我申这所，写完找学长私下帮我润色一版。",
            fmt_due(1, 21, 0),
            "美本申请",
            "文书,早申",
            "high",
            "todo",
            1,
        ),
        (
            user_ids["student"],
            "托福口语独立题 10 套计时录音复盘",
            "重点纠正时态和连词卡顿，每题 45 秒录音回听。",
            "晚饭后在阳台录，目标冲 26+！",
            fmt_due(2, 23, 0),
            "英语文学",
            "标化备考,口语",
            "medium",
            "todo",
            0,
        ),
        (
            user_ids["student"],
            "整理 AP 微积分错题本（级数专题）",
            "把期中考试前错过的泰勒展开题重新手推一遍。",
            "周末上午图书馆搞定。",
            fmt_due(6, 16, 0),
            "AP微积分BC",
            "复习,错题本",
            "low",
            "todo",
            0,
        ),
        (
            user_ids["admin"],
            "汇总全班推荐信提交进度并提醒未交同学",
            "周四晚 8 点前核对一遍匿名进度，在班级群里统一发一次温柔提醒。",
            "顺便帮升学老师确认下周五讲座教室。",
            fmt_due(1, 20, 0),
            "全体通用",
            "班务",
            "high",
            "todo",
            0,
        ),
        (
            user_ids["admin"],
            "准备 SAT 冲刺模考（Bluebook Practice 5）",
            "严格按考场时间全真模考并整理阅读错因。",
            "周六早上 8:30 开考。",
            fmt_due(4, 12, 0),
            "美本申请",
            "标化备考,模考",
            "medium",
            "todo",
            1,
        ),
    ]
    for uid, title, desc, pnote, due, ch, tags, prio, st, is_priv in personal_samples:
        conn.execute(
            """
            INSERT INTO personal_tasks (
                user_id, title, description, personal_note, due_at, channel, tags, priority, status, is_private, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (uid, title, desc, pnote, due, ch, tags, prio, st, is_priv, now_iso(), now_iso()),
        )


def get_setting(conn: sqlite3.Connection, key: str, default: str = "") -> str:
    row = conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
    return row["value"] if row else default


def set_setting(conn: sqlite3.Connection, key: str, value: str) -> None:
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, value),
    )


def get_channels(conn: sqlite3.Connection) -> list[dict]:
    rows = conn.execute(
        "SELECT id, name, color, is_mandatory, sort_order FROM channels ORDER BY is_mandatory DESC, sort_order ASC, id ASC"
    ).fetchall()
    return [dict(r) for r in rows]


def serialize_user(row: sqlite3.Row) -> dict:
    try:
        subs = json.loads(row["subscribed_channels"])
        if not isinstance(subs, list):
            subs = ["全体通用"]
    except Exception:
        subs = ["全体通用"]
    return {
        "id": row["id"],
        "username": row["username"],
        "display_name": row["display_name"],
        "role": row["role"],
        "subscribed_channels": subs,
        "created_at": row["created_at"],
    }
