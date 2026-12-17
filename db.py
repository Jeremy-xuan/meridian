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


def get_uploads_dir() -> Path:
    d = DB_PATH.parent / "uploads"
    d.mkdir(parents=True, exist_ok=True)
    return d

DEFAULT_CHANNELS = [
    ("全体通用", "#4F46E5", 1, 0),
    ("美本申请", "#EC4899", 0, 1),
    ("AP微积分BC", "#0EA5E9", 0, 2),
    ("AP物理C", "#8B5CF6", 0, 3),
    ("AP宏观经济", "#F59E0B", 0, 4),
    ("英语文学", "#10B981", 0, 5),
]

DEFAULT_ARCHIVE_SHELVES = [
    ("A", "大学申请", "COLLEGE APP", "选校名单、主文书与补充文书样本、推荐信 Brag Sheet、面试与申请时间线资料。", 0),
    ("B", "AP学习", "AP STUDIES", "各科 AP 官方考纲、历年 FRQ 真题与评分细则、课堂笔记、实验模板与错题整理。", 1),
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
                managed_channels TEXT NOT NULL DEFAULT '[]',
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

            -- 二期资料集合库：大库/书脊分类（如 大学申请、AP学习；新建大库需经过班委同意）
            CREATE TABLE IF NOT EXISTS archive_shelves (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                code TEXT NOT NULL DEFAULT '',
                name TEXT UNIQUE NOT NULL,
                en_label TEXT NOT NULL DEFAULT 'LIBRARY',
                description TEXT NOT NULL DEFAULT '',
                approval_status TEXT NOT NULL DEFAULT 'approved',
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_by INTEGER DEFAULT NULL REFERENCES users(id) ON DELETE SET NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            -- 二期资料集合库：文件夹（班级共享 & 个人私人文件夹，全员均可新建）
            CREATE TABLE IF NOT EXISTS archive_folders (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                scope TEXT NOT NULL DEFAULT 'class',
                shelf TEXT NOT NULL DEFAULT '大学申请',
                shelf_id INTEGER DEFAULT NULL REFERENCES archive_shelves(id) ON DELETE SET NULL,
                channel TEXT NOT NULL DEFAULT '全体通用',
                parent_id INTEGER DEFAULT NULL REFERENCES archive_folders(id) ON DELETE CASCADE,
                created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_archive_folders_scope ON archive_folders(scope, parent_id);

            -- 二期资料集合库：主档案条目（支持站内文件 / 网盘大文件 / 攻略笔记 / 网址书签 / 时间线模板）
            CREATE TABLE IF NOT EXISTS archive_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                summary TEXT NOT NULL DEFAULT '',
                shelf TEXT NOT NULL DEFAULT '大学申请',
                shelf_id INTEGER DEFAULT NULL REFERENCES archive_shelves(id) ON DELETE SET NULL,
                channel TEXT NOT NULL DEFAULT '全体通用',
                channels TEXT NOT NULL DEFAULT '[]',
                folder_id INTEGER DEFAULT NULL REFERENCES archive_folders(id) ON DELETE SET NULL,
                item_type TEXT NOT NULL DEFAULT 'file',
                scope TEXT NOT NULL DEFAULT 'class',
                is_private INTEGER NOT NULL DEFAULT 0,
                approval_status TEXT NOT NULL DEFAULT 'approved',
                is_pinned INTEGER NOT NULL DEFAULT 0,
                tags TEXT NOT NULL DEFAULT '',
                body_md TEXT NOT NULL DEFAULT '',
                external_url TEXT NOT NULL DEFAULT '',
                link_provider TEXT NOT NULL DEFAULT '',
                extract_code TEXT NOT NULL DEFAULT '',
                declared_size TEXT NOT NULL DEFAULT '',
                link_broken_count INTEGER NOT NULL DEFAULT 0,
                template_json TEXT NOT NULL DEFAULT '',
                file_name TEXT NOT NULL DEFAULT '',
                stored_name TEXT NOT NULL DEFAULT '',
                file_size INTEGER NOT NULL DEFAULT 0,
                file_mime TEXT NOT NULL DEFAULT '',
                file_sha256 TEXT NOT NULL DEFAULT '',
                version_num INTEGER NOT NULL DEFAULT 1,
                download_count INTEGER NOT NULL DEFAULT 0,
                created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_archive_items_scope ON archive_items(scope, approval_status, shelf);

            -- 二期资料集合库：署名与版本历史留痕
            CREATE TABLE IF NOT EXISTS archive_versions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                item_id INTEGER NOT NULL REFERENCES archive_items(id) ON DELETE CASCADE,
                version_num INTEGER NOT NULL,
                change_note TEXT NOT NULL DEFAULT '',
                file_name TEXT NOT NULL DEFAULT '',
                stored_name TEXT NOT NULL DEFAULT '',
                file_size INTEGER NOT NULL DEFAULT 0,
                file_mime TEXT NOT NULL DEFAULT '',
                file_sha256 TEXT NOT NULL DEFAULT '',
                body_md TEXT NOT NULL DEFAULT '',
                external_url TEXT NOT NULL DEFAULT '',
                extract_code TEXT NOT NULL DEFAULT '',
                uploaded_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_archive_versions_item ON archive_versions(item_id, version_num DESC);

            -- 二期资料集合库：资料 × DDL 双向挂接
            CREATE TABLE IF NOT EXISTS archive_task_links (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                item_id INTEGER NOT NULL REFERENCES archive_items(id) ON DELETE CASCADE,
                task_kind TEXT NOT NULL DEFAULT 'class',
                task_id INTEGER NOT NULL,
                created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at TEXT NOT NULL,
                UNIQUE(item_id, task_kind, task_id)
            );
            CREATE INDEX IF NOT EXISTS idx_archive_links_task ON archive_task_links(task_kind, task_id);

            -- 二期资料集合库：流式上传暂存凭据（校验文件归属，防止跨用户冒用）
            CREATE TABLE IF NOT EXISTS archive_staged_files (
                id TEXT PRIMARY KEY,
                stored_name TEXT NOT NULL,
                file_name TEXT NOT NULL,
                file_size INTEGER NOT NULL,
                file_mime TEXT NOT NULL,
                file_sha256 TEXT NOT NULL,
                uploaded_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at TEXT NOT NULL
            );

            -- 二期资料集合库：外链失效反馈（每人每条资料仅计 1 次）
            CREATE TABLE IF NOT EXISTS archive_broken_reports (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                item_id INTEGER NOT NULL REFERENCES archive_items(id) ON DELETE CASCADE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at TEXT NOT NULL,
                UNIQUE(item_id, user_id)
            );
            CREATE INDEX IF NOT EXISTS idx_archive_broken_item ON archive_broken_reports(item_id);
            """
        )

        # Safe idempotent migrations for existing databases
        _ensure_column(conn, "class_tasks", "tags", "TEXT NOT NULL DEFAULT ''")
        _ensure_column(conn, "class_tasks", "start_at", "TEXT DEFAULT NULL")
        # 钉钉 worker 每批抽取的可观测信息：来源群 + JSON 明细（消息数/屏蔽数/每条的理由）
        _ensure_column(conn, "dingtalk_logs", "group_id", "TEXT NOT NULL DEFAULT ''")
        _ensure_column(conn, "dingtalk_logs", "detail", "TEXT NOT NULL DEFAULT ''")
        _ensure_column(conn, "personal_tasks", "tags", "TEXT NOT NULL DEFAULT ''")
        _ensure_column(conn, "personal_tasks", "is_private", "INTEGER NOT NULL DEFAULT 0")
        _ensure_column(conn, "personal_tasks", "start_at", "TEXT DEFAULT NULL")
        # 社团账号的论坛用户 ID（社团模式下按它认人）
        _ensure_column(conn, "users", "forum_id", "INTEGER DEFAULT NULL")
        _ensure_column(conn, "users", "managed_channels", "TEXT NOT NULL DEFAULT '[]'")
        conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_forum_id ON users(forum_id)")
        _ensure_column(conn, "archive_items", "folder_id", "INTEGER DEFAULT NULL REFERENCES archive_folders(id) ON DELETE SET NULL")
        _ensure_column(conn, "archive_items", "shelf_id", "INTEGER DEFAULT NULL REFERENCES archive_shelves(id) ON DELETE SET NULL")
        _ensure_column(conn, "archive_items", "channels", "TEXT NOT NULL DEFAULT '[]'")
        _ensure_column(conn, "archive_folders", "shelf_id", "INTEGER DEFAULT NULL REFERENCES archive_shelves(id) ON DELETE SET NULL")

        # Default settings
        defaults = {
            "class_name": "冠军班",
            "invite_code": "CHAMPION2026",
            "session_secret": secrets.token_hex(32),
            "dingtalk_token": secrets.token_hex(12),
            "dingtalk_secret": "",
            "dingtalk_auto_approve": "0",  # 默认先进班委审核队列，班委可以在班委中枢里打开自动发布
            # 钉钉 worker（读群 + AI 提取）收录的待办默认直接发布；改成 "0" 回退为先审后发
            "dingtalk_worker_auto_publish": "1",
            "archive_auto_approve": "1",   # 全班同学投稿默认直接公开，班委觉得不合适可删除或置顶
            "ai_api_base": "",
            "ai_api_key": "",
            "ai_model": "",
        }
        for k, v in defaults.items():
            conn.execute("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", (k, v))

        if get_setting(conn, "archive_public_default_applied", "0") != "1":
            set_setting(conn, "archive_auto_approve", "1")
            set_setting(conn, "archive_public_default_applied", "1")

        # Default channels
        for name, color, mandatory, order in DEFAULT_CHANNELS:
            conn.execute(
                "INSERT OR IGNORE INTO channels (name, color, is_mandatory, sort_order) VALUES (?, ?, ?, ?)",
                (name, color, mandatory, order),
            )

        # Starter big archive libraries: 大学申请 & AP学习
        if get_setting(conn, "archive_shelves_seeded_v1", "0") != "1":
            ts_shelf = now_iso()
            for code, name, en_lbl, desc, order in DEFAULT_ARCHIVE_SHELVES:
                conn.execute(
                    """
                    INSERT OR IGNORE INTO archive_shelves (code, name, en_label, description, approval_status, sort_order, created_by, created_at, updated_at)
                    VALUES (?, ?, ?, ?, 'approved', ?, NULL, ?, ?)
                    """,
                    (code, name, en_lbl, desc, order, ts_shelf, ts_shelf),
                )
            set_setting(conn, "archive_shelves_seeded_v1", "1")

        # Sync link_broken_count with per-user archive_broken_reports table (one report per user per item)
        if get_setting(conn, "archive_broken_per_user_v1", "0") != "1":
            conn.execute(
                """
                UPDATE archive_items
                SET link_broken_count = (
                    SELECT COUNT(*) FROM archive_broken_reports WHERE item_id = archive_items.id
                )
                """
            )
            set_setting(conn, "archive_broken_per_user_v1", "1")

        # Seed initial demo users & realistic AP / college-app DDLs if DB is brand new
        # 只有调用方明确要求才建演示账号和演示数据（以前按"有没有 SSO_SECRET"判断，
        # 结果没有这个变量的 worker 往正式库里灌了演示数据，2026-12-14）
        user_count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
        if user_count == 0 and seed_demo:
            _seed_demo_data(conn)
        elif seed_demo and get_setting(conn, "demo_teacher_seeded_v1", "0") != "1":
            existing_t = conn.execute("SELECT id FROM users WHERE username = 'teacher'").fetchone()
            if not existing_t:
                ch_names = [c["name"] for c in get_channels(conn)]
                cur_t = conn.execute(
                    """
                    INSERT INTO users (username, display_name, password_hash, role, subscribed_channels, created_at)
                    VALUES (?, ?, ?, 'teacher', ?, ?)
                    """,
                    ("teacher", "张老师", hash_password("teacher123"), json.dumps(ch_names, ensure_ascii=False), now_iso()),
                )
                t_due = (datetime.now() + timedelta(days=2)).replace(hour=18, minute=0, second=0, microsecond=0).strftime("%Y-%m-%dT%H:%M")
                conn.execute(
                    """
                    INSERT INTO personal_tasks (
                        user_id, title, description, personal_note, due_at, channel, tags, priority, status, is_private, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'medium', 'todo', 1, ?, ?)
                    """,
                    (
                        cur_t.lastrowid,
                        "整理下周 AP 微积分 FRQ 课堂讲评例题",
                        "汇总近 3 年级数判敛高频扣分点，准备课上统一精讲。",
                        "仅自己可见的备课提醒。",
                        t_due,
                        "AP微积分BC",
                        "备课",
                        now_iso(),
                        now_iso(),
                    ),
                )
            set_setting(conn, "demo_teacher_seeded_v1", "1")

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
        ("teacher", "张老师", "teacher123", "teacher", all_channels),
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
        (
            user_ids["teacher"],
            "整理下周 AP 微积分 FRQ 课堂讲评例题",
            "汇总近 3 年级数判敛高频扣分点，准备课上统一精讲。",
            "仅自己可见的备课提醒。",
            fmt_due(2, 18, 0),
            "AP微积分BC",
            "备课",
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


def _seed_demo_archive(conn: sqlite3.Connection) -> None:
    """Seed representative Phase II archive materials, cloud cards, guides, templates & DDL links."""
    admin_row = conn.execute("SELECT id FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1").fetchone()
    if not admin_row:
        return
    admin_id = admin_row["id"]
    student_row = conn.execute("SELECT id FROM users WHERE username = 'student' LIMIT 1").fetchone()
    student_id = student_row["id"] if student_row else admin_id
    ts = now_iso()

    # Starter folders (class + personal)
    f_class_cur = conn.execute(
        """
        INSERT INTO archive_folders (name, description, scope, shelf, channel, created_by, created_at, updated_at)
        VALUES (?, ?, 'class', 'A', 'AP微积分BC', ?, ?, ?)
        """,
        ("AP 考前评分细则与真题包", "全班共用的各科官方 Scoring Guidelines 与真题整理夹", admin_id, ts, ts),
    )
    class_folder_id = f_class_cur.lastrowid

    f_priv_cur = conn.execute(
        """
        INSERT INTO archive_folders (name, description, scope, shelf, channel, created_by, created_at, updated_at)
        VALUES (?, ?, 'personal', 'B', '美本申请', ?, ?, ?)
        """,
        ("我的梦校文书与成绩文件夹", "个人专属隐私文件夹", student_id, ts, ts),
    )
    priv_folder_id = f_priv_cur.lastrowid

    def add_item(
        *,
        title: str,
        summary: str,
        shelf: str,
        channel: str,
        item_type: str,
        scope: str = "class",
        folder_id: int | None = None,
        is_private: int = 0,
        approval_status: str = "approved",
        is_pinned: int = 0,
        tags: str = "",
        body_md: str = "",
        external_url: str = "",
        link_provider: str = "",
        extract_code: str = "",
        declared_size: str = "",
        template_json: str = "",
        created_by: int = admin_id,
        change_note: str = "初始收录归档",
        link_title_kw: str = "",
    ) -> int:
        cur = conn.execute(
            """
            INSERT INTO archive_items (
                title, summary, shelf, channel, folder_id, item_type, scope, is_private, approval_status, is_pinned,
                tags, body_md, external_url, link_provider, extract_code, declared_size, template_json,
                version_num, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
            """,
            (
                title, summary, shelf, channel, folder_id, item_type, scope, is_private, approval_status, is_pinned,
                tags, body_md, external_url, link_provider, extract_code, declared_size, template_json,
                created_by, ts, ts,
            ),
        )
        item_id = cur.lastrowid
        conn.execute(
            """
            INSERT INTO archive_versions (
                item_id, version_num, change_note, body_md, external_url, extract_code, uploaded_by, created_at
            ) VALUES (?, 1, ?, ?, ?, ?, ?, ?)
            """,
            (item_id, change_note, body_md, external_url, extract_code, created_by, ts),
        )
        if link_title_kw:
            trow = conn.execute(
                "SELECT id FROM class_tasks WHERE title LIKE ? AND approval_status = 'approved' LIMIT 1",
                (f"%{link_title_kw}%",),
            ).fetchone()
            if trow:
                conn.execute(
                    "INSERT OR IGNORE INTO archive_task_links (item_id, task_kind, task_id, created_by, created_at) VALUES (?, 'class', ?, ?, ?)",
                    (item_id, trow["id"], created_by, ts),
                )
        return item_id

    add_item(
        title="AP 微积分 BC：Unit 6 积分技巧官方评分细则 & 易错点对照",
        summary="包含分部积分、部分分式拆分与反常积分踩分步骤拆解，直接配套本周习题集。",
        shelf="A",
        channel="AP微积分BC",
        folder_id=class_folder_id,
        item_type="note",
        is_pinned=1,
        tags="真题,Scoring Guidelines,Unit6",
        body_md=(
            "## Scoring Guidelines 核心采分点\n\n"
            "1. **分部积分 (Integration by Parts)**：务必明确写出 u 与 dv 的选择，不能只写最后结果。\n"
            "2. **反常积分 (Improper Integrals)**：必须写极限表达式 `lim(b->∞)`，直接把 `∞` 代入上下限会扣 1 分。\n"
            "3. **部分分式**：重根与二次不可约因式需要分别设项，化简前先通分核对系数。\n\n"
            "### 交作业前自查\n"
            "- 偶数题 12 题拍照合并为单个 PDF（按题号正序）\n"
            "- 第 8、10 题注意区间端点收敛性验证"
        ),
        link_title_kw="Unit 6",
    )

    add_item(
        title="Common App 主文书三稿互评表 & 650 词结构自查清单",
        summary="学长学姐沉淀的 Personal Statement 互评维度（开头钩子、转折弧线、结尾回响）与常见套话避坑。",
        shelf="B",
        channel="美本申请",
        item_type="note",
        tags="主文书,互评,PS",
        body_md=(
            "## 互评时重点看这 4 个问题\n\n"
            "1. **前 50 词是否立刻进入具体场景**，而不是泛泛而谈“从小我就热爱科学”？\n"
            "2. **价值观与行动体现**：有没有通过一件具体的选择或挫折，展示申请者的思考方式？\n"
            "3. **字数控制**：严格 ≤ 650 词，建议留 610–640 词之间，给润色留余地。\n"
            "4. **命名规范**：`姓名_PS_V3.docx`，互评反馈建议直接用 Word 批注功能。"
        ),
        link_title_kw="Personal Statement",
    )

    add_item(
        title="2026 冠军班 Brag Sheet 模板与邀请老师推荐信邮件范式",
        summary="中英双语 Brag Sheet 结构、邀约推荐信礼仪清单、跟进提醒邮件模板，一站备齐。",
        shelf="C",
        channel="全体通用",
        item_type="note",
        is_pinned=1,
        tags="推荐信,Brag Sheet,模板",
        body_md=(
            "## Brag Sheet 必填四部分\n\n"
            "1. **你在该老师课堂上最自豪的 2 个瞬间**（具体到某次实验、讨论或研究课题）\n"
            "2. **3 个最能代表你的关键词 + 事实支撑**\n"
            "3. **拟申请专业与跨学科兴趣**（方便老师把你和专业特质挂钩）\n"
            "4. **完整成绩单与课外核心项目简表（1 页以内）**\n\n"
            "### 发送邮件提醒\n"
            "标题建议：`[推荐信材料] 姓名 - Brag Sheet & 申请截止时间表`，礼貌附上各校最早截止日期。"
        ),
        link_title_kw="Brag Sheet",
    )

    add_item(
        title="AP 物理 C 电磁学 Lab 4：U-I 拟合误差分析与高斯定理速记卡",
        summary="实验报告模板结构、不确定度传播计算步骤及课堂高频概念一页纸汇总。",
        shelf="D",
        channel="AP物理C",
        item_type="note",
        tags="Lab4,实验报告,误差分析",
        body_md=(
            "## Lab 4 报告必备模块\n\n"
            "- **实验装置图与原理公式**\n"
            "- **原始数据表**（保留有效数字并标注仪器精度）\n"
            "- **线性拟合与斜率误差**：讨论系统误差来源（内阻影响、接触电阻、导线温升）\n"
            "- **提醒**：双人协作数据可共享，但分析段落与结论必须**每人独立撰写**。"
        ),
        created_by=student_id,
        link_title_kw="Lab 4",
    )

    add_item(
        title="SAT 机考冲刺全真模考 & 高频词汇音频包（1.84 GB 网盘合集）",
        summary="包含 Bluebook 补充练题 PDF、阅读逻辑拆解讲义与词频 MP3 压缩包，体积较大存放在云盘。",
        shelf="E",
        channel="美本申请",
        item_type="link",
        tags="SAT,模考,大文件",
        external_url="https://pan.quark.cn/s/example-meridian-sat-pack",
        link_provider="quark",
        extract_code="2026",
        declared_size="1.84 GB",
    )

    add_item(
        title="College Board / Bluebook 考试报名与查分官方入口",
        summary="核对 AP 报考科目、考点信息、下载 Bluebook 客户端及寄送 SAT 成绩常用官方链接。",
        shelf="E",
        channel="全体通用",
        item_type="bookmark",
        tags="AP报名,官网,Bluebook",
        external_url="https://apstudents.collegeboard.org/",
        link_provider="web",
        link_title_kw="最终报名科目",
    )

    ed_milestones = [
        {"title": "最终早申校名单（ED/EA）锁定与家长确认", "offset_days": -35, "due_hour": 21, "due_minute": 0, "priority": "high", "channel": "美本申请", "description": "明确 ED1 唯一绑定院校及所有 EA 匹配院校，核对申请费与送分政策。"},
        {"title": "Brag Sheet 定稿并正式发送推荐信系统邀请", "offset_days": -28, "due_hour": 20, "due_minute": 0, "priority": "high", "channel": "全体通用", "description": "在 Common App / 校方系统填写推荐人邮箱，并发邮件当面致谢提醒。"},
        {"title": "Common App 活动列表（10 项）与主文书终稿锁版", "offset_days": -14, "due_hour": 22, "due_minute": 0, "priority": "high", "channel": "美本申请", "description": "逐字校对活动动词表达与 150 字符描述，主文书定稿导出 PDF 预览格式。"},
        {"title": "早申补充文书（Why Us / Why Major）终稿检查", "offset_days": -7, "due_hour": 22, "due_minute": 0, "priority": "medium", "channel": "美本申请", "description": "检查是否有校名拼写错误，核对字数限制与提交预览页。"},
        {"title": "早申网申系统正式提交 + 标化成绩/材料追踪确认", "offset_days": -2, "due_hour": 23, "due_minute": 59, "priority": "high", "channel": "美本申请", "description": "务必提前 48 小时提交防系统拥堵，提交后查收大学 Portal 激活邮件。"},
    ]
    add_item(
        title="美本早申（ED / EA）45 天倒排时间线模板",
        summary="填入你的目标提交日（如 11-01），一键在个人待办里生成 5 个关键里程碑 DDL。",
        shelf="F",
        channel="美本申请",
        item_type="note",
        is_pinned=1,
        tags="时间线模板,ED,EA",
        body_md="此模板专为冲刺早申设计。点击下方 **「一键导入我的个人待办」** 并选择目标提交日，系统会自动倒推生成 5 个节点到你的「01 刻线待办」与「04 流式日历」中。",
        template_json=json.dumps(ed_milestones, ensure_ascii=False),
    )

    ap_milestones = [
        {"title": "对照 AP 官方考纲（CED）完成第一轮知识盲区筛查", "offset_days": -28, "due_hour": 22, "due_minute": 0, "priority": "medium", "channel": "全体通用", "description": "逐单元勾选掌握度，标出薄弱模块优先突破。"},
        {"title": "近 3 年官方 FRQ 限时套卷模拟（严格卡表）", "offset_days": -14, "due_hour": 20, "due_minute": 0, "priority": "high", "channel": "全体通用", "description": "用官方 Scoring Guidelines 自行打分并记录步骤扣分点。"},
        {"title": "全科错题本二刷与公式/实验方法一页纸定稿", "offset_days": -5, "due_hour": 21, "due_minute": 30, "priority": "high", "channel": "全体通用", "description": "只看高频错题和易漏单位/边界条件，不再刷偏题怪题。"},
        {"title": "AP 准考证打印、计算器电池与考场证件核对", "offset_days": -1, "due_hour": 20, "due_minute": 0, "priority": "high", "channel": "全体通用", "description": "确认合格型号计算器复位或备好电池、2B 铅笔、黑色签字笔与身份证件。"},
    ]
    add_item(
        title="AP 五月大考冲刺 30 天备考模板",
        summary="填入第一门 AP 考试日期，一键生成考纲筛查、FRQ 模考、错题复盘与考前核对四连节点。",
        shelf="F",
        channel="全体通用",
        item_type="note",
        tags="时间线模板,AP冲刺",
        body_md="点击 **「一键导入我的个人待办」** 并选择你的首门 AP 考试日，即可自动生成考前 4 周节奏安排。",
        template_json=json.dumps(ap_milestones, ensure_ascii=False),
    )

    # Personal private archive sample for demo student
    add_item(
        title="我的梦校 Why Major 素材与个人成绩备忘（隐私）",
        summary="仅自己可见的私人申请草稿与成绩对照表，班委与他人无法查看。",
        shelf="B",
        channel="美本申请",
        folder_id=priv_folder_id,
        item_type="note",
        scope="personal",
        is_private=1,
        tags="文书草稿,私人",
        body_md="### 个人保留素材\n- 机器人社团底盘调试踩坑故事（待精简至 180 词）\n- 补充说明科研独立承担的数据分析模块\n- 下周找升学老师一对一过稿前先再改一轮。",
        created_by=student_id,
    )


def get_setting(conn: sqlite3.Connection, key: str, default: str = "") -> str:
    row = conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
    return row["value"] if row else default


def set_setting(conn: sqlite3.Connection, key: str, value: str) -> None:
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, value),
    )


def worker_auto_publish_enabled(conn: sqlite3.Connection) -> bool:
    """钉钉 worker 收录的待办是否直接发布。

    新设置 dingtalk_worker_auto_publish 默认开启（"1"）；显式设成 0/false/no/off/manual/pending
    则回退为 pending（进班委审核队列）。学生手动提议的审核流程不受这个开关影响。
    """
    value = str(get_setting(conn, "dingtalk_worker_auto_publish", "1") or "1").strip().lower()
    return value not in {"0", "false", "no", "off", "manual", "pending"}


def get_channels(conn: sqlite3.Connection) -> list[dict]:
    rows = conn.execute(
        "SELECT id, name, color, is_mandatory, sort_order FROM channels ORDER BY is_mandatory DESC, sort_order ASC, id ASC"
    ).fetchall()
    return [dict(r) for r in rows]


STAFF_ROLES = ("admin", "teacher")


def is_staff(user_row) -> bool:
    return bool(user_row) and user_row["role"] in STAFF_ROLES


def get_managed_channels(user_row) -> list[str]:
    if not user_row or user_row["role"] != "lead":
        return []
    try:
        raw = user_row["managed_channels"] if "managed_channels" in user_row.keys() else "[]"
        vals = json.loads(raw or "[]")
        return [str(v).strip() for v in vals if str(v).strip()] if isinstance(vals, list) else []
    except Exception:
        return []


def can_manage_channel(user_row, channel: str) -> bool:
    if is_staff(user_row):
        return True
    return bool(user_row) and user_row["role"] == "lead" and channel in get_managed_channels(user_row)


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
        "managed_channels": get_managed_channels(row),
        "created_at": row["created_at"],
    }
