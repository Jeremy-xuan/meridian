import hashlib
import json
import mimetypes
import os
import re
import secrets
import sqlite3
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import unquote

from db import can_manage_channel, get_managed_channels, get_setting, get_uploads_dir, is_staff, now_iso, serialize_user

VALID_ARCHIVE_TYPES = {"file", "link", "note", "bookmark"}
VALID_ARCHIVE_SCOPES = {"class", "personal"}
VALID_PRIORITIES = {"high", "medium", "low"}
MAX_UPLOAD_MB = max(1, int(os.environ.get("ARCHIVE_MAX_UPLOAD_MB", "25")))
MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024
INLINE_PREVIEW_EXTS = {".pdf", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".txt", ".md"}


def _next_shelf_code(conn: sqlite3.Connection) -> str:
    used = {r["code"] for r in conn.execute("SELECT code FROM archive_shelves").fetchall()}
    for i in range(26):
        c = chr(ord("A") + i)
        if c not in used:
            return c
    n = 1
    while f"L{n}" in used:
        n += 1
    return f"L{n}"


def _resolve_shelf(conn: sqlite3.Connection, raw_shelf_id=None, raw_shelf: str = "") -> tuple[int | None, str, str]:
    sid_raw = raw_shelf_id
    s_raw = str(raw_shelf or "").strip()
    if sid_raw is not None and sid_raw != "":
        try:
            sid = int(sid_raw)
        except (TypeError, ValueError):
            raise ValueError("所属大库 ID 无效")
        row = conn.execute("SELECT * FROM archive_shelves WHERE id = ?", (sid,)).fetchone()
        if not row:
            raise ValueError("目标大库不存在")
        if row["approval_status"] != "approved":
            raise ValueError("该大库尚待班委同意，暂不可存放资料")
        return row["id"], row["name"], row["code"]
    if s_raw:
        row = conn.execute(
            "SELECT * FROM archive_shelves WHERE (name = ? OR UPPER(code) = UPPER(?)) AND approval_status = 'approved' LIMIT 1",
            (s_raw, s_raw),
        ).fetchone()
        if not row:
            raise ValueError("请选择有效的已启用大库")
        return row["id"], row["name"], row["code"]
    first = conn.execute(
        "SELECT * FROM archive_shelves WHERE approval_status = 'approved' ORDER BY sort_order ASC, id ASC LIMIT 1"
    ).fetchone()
    if first:
        return first["id"], first["name"], first["code"]
    return None, "未分类", ""


def normalize_tags_str(raw) -> str:
    if isinstance(raw, list):
        items = [str(x).strip().lstrip("#") for x in raw]
    else:
        items = [s.strip().lstrip("#") for s in re.split(r"[,，\s]+", str(raw or ""))]
    seen: list[str] = []
    for item in items:
        if item and item not in seen:
            seen.append(item[:20])
    return ",".join(seen[:8])


def split_tags(raw: str) -> list[str]:
    return [t.strip() for t in (raw or "").split(",") if t.strip()]


def normalize_item_channels(raw_channels=None, fallback_channel: str = "全体通用") -> list[str]:
    items: list[str] = []
    if isinstance(raw_channels, list):
        items = [str(x).strip() for x in raw_channels if str(x).strip()]
    elif isinstance(raw_channels, str) and raw_channels.strip():
        s = raw_channels.strip()
        if s.startswith("["):
            try:
                parsed = json.loads(s)
                if isinstance(parsed, list):
                    items = [str(x).strip() for x in parsed if str(x).strip()]
            except Exception:
                items = []
        if not items:
            items = [p.strip() for p in re.split(r"[,，/|]+", s) if p.strip()]
    if not items:
        fb = str(fallback_channel or "").strip() or "全体通用"
        items = [fb]
    seen: list[str] = []
    for ch in items:
        if ch and ch not in seen:
            seen.append(ch[:32])
    if len(seen) > 1 and "全体通用" in seen:
        seen = [c for c in seen if c != "全体通用"]
    return seen[:2] if seen else ["全体通用"]


def parse_item_channels(row) -> list[str]:
    keys = row.keys() if hasattr(row, "keys") else ()
    raw_ch_list = row["channels"] if "channels" in keys else ""
    fallback = row["channel"] if "channel" in keys else "全体通用"
    return normalize_item_channels(raw_ch_list, fallback)


def can_manage_any_channel(user_row: sqlite3.Row, channels: list[str]) -> bool:
    if is_staff(user_row):
        return True
    return any(can_manage_channel(user_row, ch) for ch in (channels or []))


def sanitize_filename(raw_name: str) -> tuple[str, str]:
    decoded = unquote(str(raw_name or "")).replace("\\", "/").split("/")[-1].strip()
    decoded = re.sub(r"[\x00-\x1f<>:\"|?*]+", "_", decoded).strip(". ")
    if not decoded:
        decoded = "material.bin"
    if len(decoded) > 120:
        stem, ext = os.path.splitext(decoded)
        decoded = stem[: max(1, 120 - len(ext))] + ext
    ext = os.path.splitext(decoded)[1].lower()
    if not re.fullmatch(r"\.[a-z0-9]{1,12}", ext):
        ext = ".bin"
    return decoded, ext


def sanitize_external_url(raw_url: str) -> str:
    u = str(raw_url or "").strip()
    if not u:
        return ""
    if not re.match(r"^https?://[^\s]+$", u, re.IGNORECASE):
        return ""
    return u[:1000]


def infer_link_provider(url: str, hint: str = "") -> str:
    h = str(hint or "").strip().lower()
    if h in {"dingtalk", "quark", "baidu", "123pan", "feishu", "onedrive", "aliyun", "web"}:
        return h
    low = (url or "").lower()
    if "dingtalk.com" in low or "dingtalk" in low:
        return "dingtalk"
    if "quark.cn" in low:
        return "quark"
    if "pan.baidu.com" in low:
        return "baidu"
    if "123pan" in low or "123684" in low or "123865" in low:
        return "123pan"
    if "feishu.cn" in low or "larkoffice.com" in low:
        return "feishu"
    if "1drv.ms" in low or "onedrive" in low or "sharepoint.com" in low:
        return "onedrive"
    if "aliyundrive" in low or "alipan.com" in low:
        return "aliyun"
    return "web" if low else ""


def validate_milestones(raw) -> str:
    if raw is None or raw == "":
        return ""
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except Exception:
            raise ValueError("时间线模板 JSON 格式不正确")
    if not isinstance(raw, list) or not raw:
        raise ValueError("时间线模板至少需要 1 个节点")
    cleaned = []
    for entry in raw[:30]:
        if not isinstance(entry, dict):
            continue
        title = str(entry.get("title", "")).strip()
        if not title:
            continue
        try:
            offset_days = int(entry.get("offset_days", 0))
            due_hour = max(0, min(23, int(entry.get("due_hour", 23))))
            due_minute = max(0, min(59, int(entry.get("due_minute", 59))))
        except (TypeError, ValueError):
            raise ValueError("时间线节点偏移天数或时间无效")
        prio = str(entry.get("priority", "medium")).strip().lower()
        if prio not in VALID_PRIORITIES:
            prio = "medium"
        cleaned.append(
            {
                "title": title[:120],
                "offset_days": max(-365, min(365, offset_days)),
                "due_hour": due_hour,
                "due_minute": due_minute,
                "priority": prio,
                "channel": str(entry.get("channel", "全体通用")).strip() or "全体通用",
                "description": str(entry.get("description", "")).strip()[:500],
            }
        )
    if not cleaned:
        raise ValueError("时间线模板至少需要 1 个有效节点")
    return json.dumps(cleaned, ensure_ascii=False)


def stream_upload_to_disk(
    conn: sqlite3.Connection,
    rfile,
    content_length: int,
    raw_filename: str,
    mime_hint: str,
    user_id: int,
) -> dict:
    """Stream incoming upload bytes directly to disk in 64KB chunks (safe under 256MB RAM)."""
    if content_length <= 0:
        raise ValueError("请选择非空文件上传")
    if content_length > MAX_UPLOAD_BYTES:
        raise ValueError(f"单文件大小不能超过 {MAX_UPLOAD_MB} MB，大文件请使用「网盘外链卡片」")

    clean_name, ext = sanitize_filename(raw_filename)
    guessed_mime, _ = mimetypes.guess_type(clean_name)
    file_mime = (mime_hint or "").split(";")[0].strip() or guessed_mime or "application/octet-stream"
    # Normalize text/plain or binary hints for pdf/markdown
    if ext == ".pdf":
        file_mime = "application/pdf"
    elif ext == ".md":
        file_mime = "text/markdown"

    uploads_dir = get_uploads_dir()
    tmp_path = uploads_dir / f".uploading_{secrets.token_hex(8)}"
    hasher = hashlib.sha256()
    remaining = content_length
    received = 0

    try:
        with open(tmp_path, "wb") as fp:
            while remaining > 0:
                chunk = rfile.read(min(65536, remaining))
                if not chunk:
                    raise ValueError("文件上传中断，请重试")
                fp.write(chunk)
                hasher.update(chunk)
                received += len(chunk)
                remaining -= len(chunk)
        sha256_hex = hasher.hexdigest()

        # Deduplicate identical uploaded file bytes if already safely stored on disk
        existing = conn.execute(
            "SELECT stored_name FROM archive_versions WHERE file_sha256 = ? AND stored_name != '' LIMIT 1",
            (sha256_hex,),
        ).fetchone()
        if existing and (uploads_dir / existing["stored_name"]).is_file():
            tmp_path.unlink(missing_ok=True)
            stored_name = existing["stored_name"]
        else:
            stored_name = f"{sha256_hex[:16]}_{secrets.token_hex(6)}{ext}"
            tmp_path.replace(uploads_dir / stored_name)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise

    upload_id = secrets.token_hex(16)
    conn.execute(
        """
        INSERT INTO archive_staged_files (id, stored_name, file_name, file_size, file_mime, file_sha256, uploaded_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (upload_id, stored_name, clean_name, received, file_mime, sha256_hex, user_id, now_iso()),
    )
    conn.commit()
    return {
        "upload_id": upload_id,
        "file_name": clean_name,
        "file_size": received,
        "file_mime": file_mime,
        "file_sha256": sha256_hex,
    }


def _consume_staged_upload(conn: sqlite3.Connection, upload_id: str, user_id: int) -> dict:
    row = conn.execute(
        "SELECT * FROM archive_staged_files WHERE id = ? AND uploaded_by = ?",
        (str(upload_id or "").strip(), user_id),
    ).fetchone()
    if not row:
        raise ValueError("上传凭据无效或已过期，请重新选择文件")
    res = dict(row)
    conn.execute("DELETE FROM archive_staged_files WHERE id = ?", (row["id"],))
    return res


def cleanup_unreferenced_stored_files(conn: sqlite3.Connection, candidates: set[str]) -> None:
    uploads_dir = get_uploads_dir()
    for stored_name in candidates:
        if not stored_name:
            continue
        in_ver = conn.execute(
            "SELECT 1 FROM archive_versions WHERE stored_name = ? LIMIT 1", (stored_name,)
        ).fetchone()
        in_staged = conn.execute(
            "SELECT 1 FROM archive_staged_files WHERE stored_name = ? LIMIT 1", (stored_name,)
        ).fetchone()
        if not in_ver and not in_staged:
            target = (uploads_dir / stored_name).resolve()
            if target.is_relative_to(uploads_dir.resolve()) and target.is_file():
                target.unlink(missing_ok=True)


def can_view_item(item_row: sqlite3.Row, user_row: sqlite3.Row) -> bool:
    if item_row["scope"] == "personal":
        return item_row["created_by"] == user_row["id"]
    if item_row["approval_status"] == "approved":
        return True
    return item_row["created_by"] == user_row["id"] or can_manage_any_channel(user_row, parse_item_channels(item_row))


def can_edit_item(item_row: sqlite3.Row, user_row: sqlite3.Row) -> bool:
    if item_row["scope"] == "personal":
        return item_row["created_by"] == user_row["id"]
    return item_row["created_by"] == user_row["id"] or can_manage_any_channel(user_row, parse_item_channels(item_row))


def sync_links_for_item(conn: sqlite3.Connection, item_id: int, scope: str, raw_links, user_row: sqlite3.Row) -> None:
    if raw_links is None:
        return
    if not isinstance(raw_links, list):
        return
    conn.execute("DELETE FROM archive_task_links WHERE item_id = ?", (item_id,))
    ts = now_iso()
    for entry in raw_links[:20]:
        if not isinstance(entry, dict):
            continue
        kind = str(entry.get("kind", "class")).strip()
        try:
            tid = int(entry.get("id"))
        except (TypeError, ValueError):
            continue
        if kind == "class":
            exists = conn.execute("SELECT id FROM class_tasks WHERE id = ?", (tid,)).fetchone()
            if not exists:
                continue
        elif kind == "personal":
            # Only the task owner can link to their personal tasks (never attach personal task from another user)
            exists = conn.execute(
                "SELECT id FROM personal_tasks WHERE id = ? AND user_id = ?", (tid, user_row["id"])
            ).fetchone()
            if not exists:
                continue
        else:
            continue
        conn.execute(
            """
            INSERT OR IGNORE INTO archive_task_links (item_id, task_kind, task_id, created_by, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (item_id, kind, tid, user_row["id"], ts),
        )


def sync_links_for_task(
    conn: sqlite3.Connection, task_kind: str, task_id: int, material_ids, user_row: sqlite3.Row
) -> None:
    if material_ids is None or not isinstance(material_ids, list):
        return
    # Remove links created/editable by this context on that task
    if task_kind == "class":
        conn.execute("DELETE FROM archive_task_links WHERE task_kind = 'class' AND task_id = ?", (task_id,))
    else:
        conn.execute(
            "DELETE FROM archive_task_links WHERE task_kind = 'personal' AND task_id = ? AND created_by = ?",
            (task_id, user_row["id"]),
        )
    ts = now_iso()
    for mid in material_ids[:20]:
        try:
            item_id = int(mid)
        except (TypeError, ValueError):
            continue
        item = conn.execute("SELECT * FROM archive_items WHERE id = ?", (item_id,)).fetchone()
        if not item or not can_view_item(item, user_row):
            continue
        if task_kind == "class" and item["scope"] == "personal":
            # Never link a private personal item to a shared class task
            continue
        conn.execute(
            """
            INSERT OR IGNORE INTO archive_task_links (item_id, task_kind, task_id, created_by, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (item_id, task_kind, task_id, user_row["id"], ts),
        )


def get_linked_materials_map(conn: sqlite3.Connection, user_id: int) -> dict[tuple[str, int], list[dict]]:
    rows = conn.execute(
        """
        SELECT l.task_kind, l.task_id, ai.id, ai.title,
               COALESCE(asv.name, ai.shelf) AS shelf_name,
               COALESCE(asv.code, '') AS shelf_code,
               ai.shelf_id, ai.channel, ai.channels, ai.item_type, ai.scope,
               ai.file_name, ai.file_size, ai.external_url, ai.declared_size, ai.version_num
        FROM archive_task_links l
        JOIN archive_items ai ON ai.id = l.item_id
        LEFT JOIN archive_shelves asv ON asv.id = ai.shelf_id
        WHERE (ai.scope = 'class' AND ai.approval_status = 'approved') OR ai.created_by = ?
        ORDER BY ai.is_pinned DESC, ai.updated_at DESC
        """,
        (user_id,),
    ).fetchall()
    mapping: dict[tuple[str, int], list[dict]] = {}
    for r in rows:
        key = (r["task_kind"], r["task_id"])
        item_channels = parse_item_channels(r)
        mapping.setdefault(key, []).append(
            {
                "id": r["id"],
                "title": r["title"],
                "shelf": r["shelf_name"],
                "shelf_code": r["shelf_code"],
                "shelf_id": r["shelf_id"],
                "channel": item_channels[0],
                "channels": item_channels,
                "item_type": r["item_type"],
                "scope": r["scope"],
                "file_name": r["file_name"],
                "file_size": r["file_size"],
                "external_url": r["external_url"],
                "declared_size": r["declared_size"],
                "version_num": r["version_num"],
            }
        )
    return mapping


def list_archive_payload(conn: sqlite3.Connection, user_row: sqlite3.Row) -> dict:
    user_info = serialize_user(user_row)
    subs = set(user_info["subscribed_channels"])
    is_admin = is_staff(user_row)
    managed = get_managed_channels(user_row)

    if is_admin or managed:
        where_clause = "(ai.scope = 'class' OR (ai.scope = 'personal' AND ai.created_by = ?))"
        params = (user_row["id"],)
    else:
        where_clause = (
            "((ai.scope = 'class' AND (ai.approval_status = 'approved' OR ai.created_by = ?)) "
            "OR (ai.scope = 'personal' AND ai.created_by = ?))"
        )
        params = (user_row["id"], user_row["id"])

    raw_rows = conn.execute(
        f"""
        SELECT ai.*, u.display_name AS creator_name, u.role AS creator_role,
               af.name AS folder_name,
               COALESCE(asv.name, ai.shelf) AS shelf_name,
               COALESCE(asv.code, '') AS shelf_code
        FROM archive_items ai
        LEFT JOIN users u ON u.id = ai.created_by
        LEFT JOIN archive_folders af ON af.id = ai.folder_id
        LEFT JOIN archive_shelves asv ON asv.id = ai.shelf_id
        WHERE {where_clause}
        ORDER BY ai.is_pinned DESC, ai.updated_at DESC, ai.id DESC
        """,
        params,
    ).fetchall()
    rows = raw_rows if is_admin else [r for r in raw_rows if can_view_item(r, user_row)]

    if is_admin:
        shelf_where = "1=1"
        shelf_params = ()
    else:
        shelf_where = "(asv.approval_status = 'approved' OR asv.created_by = ?)"
        shelf_params = (user_row["id"],)
    shelf_rows = conn.execute(
        f"""
        SELECT asv.*, u.display_name AS creator_name
        FROM archive_shelves asv
        LEFT JOIN users u ON u.id = asv.created_by
        WHERE {shelf_where}
        ORDER BY asv.sort_order ASC, asv.id ASC
        """,
        shelf_params,
    ).fetchall()

    folder_rows = conn.execute(
        """
        SELECT af.*, u.display_name AS creator_name,
               COALESCE(asv.name, af.shelf) AS shelf_name,
               COALESCE(asv.code, '') AS shelf_code
        FROM archive_folders af
        LEFT JOIN users u ON u.id = af.created_by
        LEFT JOIN archive_shelves asv ON asv.id = af.shelf_id
        WHERE af.scope = 'class' OR (af.scope = 'personal' AND af.created_by = ?)
        ORDER BY af.id DESC
        """,
        (user_row["id"],),
    ).fetchall()
    folder_counts: dict[int, int] = {}
    subfolder_counts: dict[int, int] = {}
    shelf_item_counts: dict[int, int] = {}
    shelf_folder_counts: dict[int, int] = {}
    for r in rows:
        fid = r["folder_id"] if "folder_id" in r.keys() else None
        if fid:
            folder_counts[fid] = folder_counts.get(fid, 0) + 1
        sid = r["shelf_id"] if "shelf_id" in r.keys() else None
        if sid and r["scope"] == "class" and r["approval_status"] == "approved":
            shelf_item_counts[sid] = shelf_item_counts.get(sid, 0) + 1
    for fr in folder_rows:
        pid = fr["parent_id"]
        if pid:
            subfolder_counts[pid] = subfolder_counts.get(pid, 0) + 1
        sid = fr["shelf_id"] if "shelf_id" in fr.keys() else None
        if sid and fr["scope"] == "class" and not pid:
            shelf_folder_counts[sid] = shelf_folder_counts.get(sid, 0) + 1

    shelves = [
        {
            "id": sr["id"],
            "code": sr["code"],
            "name": sr["name"],
            "en_label": sr["en_label"],
            "description": sr["description"],
            "approval_status": sr["approval_status"],
            "sort_order": sr["sort_order"],
            "created_by": sr["created_by"],
            "creator_name": sr["creator_name"] or "班委",
            "item_count": shelf_item_counts.get(sr["id"], 0),
            "folder_count": shelf_folder_counts.get(sr["id"], 0),
            "created_at": sr["created_at"],
            "updated_at": sr["updated_at"],
        }
        for sr in shelf_rows
    ]
    folders = [
        {
            "id": fr["id"],
            "name": fr["name"],
            "description": fr["description"],
            "scope": fr["scope"],
            "shelf": fr["shelf_name"],
            "shelf_id": fr["shelf_id"] if "shelf_id" in fr.keys() else None,
            "shelf_code": fr["shelf_code"],
            "channel": fr["channel"],
            "parent_id": fr["parent_id"],
            "created_by": fr["created_by"],
            "creator_name": fr["creator_name"] or "同学",
            "item_count": folder_counts.get(fr["id"], 0),
            "subfolder_count": subfolder_counts.get(fr["id"], 0),
            "created_at": fr["created_at"],
            "updated_at": fr["updated_at"],
        }
        for fr in folder_rows
    ]

    item_ids = [r["id"] for r in rows]
    versions_by_item: dict[int, list[dict]] = {}
    links_by_item: dict[int, list[dict]] = {}
    reported_by_me_ids: set[int] = set()

    if item_ids:
        placeholders = ",".join("?" for _ in item_ids)
        reported_rows = conn.execute(
            f"SELECT item_id FROM archive_broken_reports WHERE user_id = ? AND item_id IN ({placeholders})",
            (user_row["id"], *item_ids),
        ).fetchall()
        reported_by_me_ids = {rr["item_id"] for rr in reported_rows}
        ver_rows = conn.execute(
            f"""
            SELECT v.*, u.display_name AS uploader_name
            FROM archive_versions v
            LEFT JOIN users u ON u.id = v.uploaded_by
            WHERE v.item_id IN ({placeholders})
            ORDER BY v.version_num DESC, v.id DESC
            """,
            item_ids,
        ).fetchall()
        for vr in ver_rows:
            versions_by_item.setdefault(vr["item_id"], []).append(
                {
                    "id": vr["id"],
                    "version_num": vr["version_num"],
                    "change_note": vr["change_note"],
                    "file_name": vr["file_name"],
                    "file_size": vr["file_size"],
                    "file_mime": vr["file_mime"],
                    "external_url": vr["external_url"],
                    "extract_code": vr["extract_code"],
                    "uploaded_by": vr["uploaded_by"],
                    "uploader_name": vr["uploader_name"] or "同学",
                    "created_at": vr["created_at"],
                }
            )

        class_links = conn.execute(
            f"""
            SELECT l.item_id, ct.id AS task_id, ct.title, ct.due_at, ct.channel, ct.approval_status
            FROM archive_task_links l
            JOIN class_tasks ct ON ct.id = l.task_id
            WHERE l.task_kind = 'class' AND l.item_id IN ({placeholders})
              AND (ct.approval_status = 'approved' OR ct.created_by = ? OR ?)
            """,
            (*item_ids, user_row["id"], 1 if is_admin else 0),
        ).fetchall()
        for lr in class_links:
            links_by_item.setdefault(lr["item_id"], []).append(
                {
                    "kind": "class",
                    "id": lr["task_id"],
                    "title": lr["title"],
                    "due_at": lr["due_at"],
                    "channel": lr["channel"],
                }
            )

        personal_links = conn.execute(
            f"""
            SELECT l.item_id, pt.id AS task_id, pt.title, pt.due_at, pt.channel
            FROM archive_task_links l
            JOIN personal_tasks pt ON pt.id = l.task_id
            WHERE l.task_kind = 'personal' AND l.item_id IN ({placeholders})
              AND pt.user_id = ?
            """,
            (*item_ids, user_row["id"]),
        ).fetchall()
        for lr in personal_links:
            links_by_item.setdefault(lr["item_id"], []).append(
                {
                    "kind": "personal",
                    "id": lr["task_id"],
                    "title": lr["title"],
                    "due_at": lr["due_at"],
                    "channel": lr["channel"],
                }
            )

    items = []
    for r in rows:
        milestones = []
        if r["template_json"]:
            try:
                milestones = json.loads(r["template_json"])
            except Exception:
                milestones = []
        ext = os.path.splitext(r["file_name"] or "")[1].lower()
        item_channels = parse_item_channels(r)
        is_sub = (
            (r["scope"] == "personal")
            or ("全体通用" in item_channels)
            or any(ch in subs for ch in item_channels)
        )
        items.append(
            {
                "id": r["id"],
                "title": r["title"],
                "summary": r["summary"],
                "shelf": r["shelf_name"],
                "shelf_id": r["shelf_id"] if "shelf_id" in r.keys() else None,
                "shelf_code": r["shelf_code"],
                "channel": item_channels[0],
                "channels": item_channels,
                "folder_id": r["folder_id"] if "folder_id" in r.keys() else None,
                "folder_name": r["folder_name"] if "folder_name" in r.keys() and r["folder_name"] else "",
                "item_type": r["item_type"],
                "scope": r["scope"],
                "is_private": bool(r["is_private"]),
                "approval_status": r["approval_status"],
                "is_pinned": bool(r["is_pinned"]),
                "tags": split_tags(r["tags"]),
                "body_md": r["body_md"],
                "external_url": r["external_url"],
                "link_provider": r["link_provider"],
                "extract_code": r["extract_code"],
                "declared_size": r["declared_size"],
                "link_broken_count": r["link_broken_count"],
                "reported_by_me": r["id"] in reported_by_me_ids,
                "template_milestones": milestones,
                "file_name": r["file_name"],
                "file_size": r["file_size"],
                "file_mime": r["file_mime"],
                "can_inline_preview": ext in INLINE_PREVIEW_EXTS,
                "version_num": r["version_num"],
                "versions": versions_by_item.get(r["id"], []),
                "linked_tasks": links_by_item.get(r["id"], []),
                "download_count": r["download_count"],
                "created_by": r["created_by"],
                "creator_name": r["creator_name"] or "同学",
                "is_subscribed": is_sub,
                "created_at": r["created_at"],
                "updated_at": r["updated_at"],
            }
        )

    pending_shelves_count = (
        conn.execute("SELECT COUNT(*) FROM archive_shelves WHERE approval_status = 'pending'").fetchone()[0]
        if is_admin
        else 0
    )
    if is_admin:
        pending_count = conn.execute(
            "SELECT COUNT(*) FROM archive_items WHERE scope = 'class' AND approval_status = 'pending'"
        ).fetchone()[0]
    elif managed:
        pending_rows = conn.execute(
            "SELECT channel, channels FROM archive_items WHERE scope = 'class' AND approval_status = 'pending'"
        ).fetchall()
        pending_count = sum(1 for pr in pending_rows if can_manage_any_channel(user_row, parse_item_channels(pr)))
    else:
        pending_count = 0
    return {
        "items": items,
        "folders": folders,
        "shelves": shelves,
        "pending_count": pending_count,
        "pending_shelves_count": pending_shelves_count,
        "auto_approve": get_setting(conn, "archive_auto_approve", "1") == "1",
        "max_upload_mb": MAX_UPLOAD_MB,
    }


def create_archive_shelf(conn: sqlite3.Connection, data: dict, user_row: sqlite3.Row) -> dict:
    name = str(data.get("name", "")).strip()
    description = str(data.get("description", "")).strip()[:200]
    en_label = re.sub(r"[^A-Za-z0-9\s\-&/]+", "", str(data.get("en_label", "")).strip()).upper()[:24] or "LIBRARY"
    if not name or len(name) > 24:
        raise ValueError("请输入 1-24 字的大库名称")
    exists = conn.execute("SELECT id, approval_status FROM archive_shelves WHERE name = ?", (name,)).fetchone()
    if exists:
        raise ValueError("该大库名称已存在（或正在等待班委审批）")

    is_admin = is_staff(user_row)
    approval_status = "approved" if is_admin else "pending"
    code = _next_shelf_code(conn)
    max_order = conn.execute("SELECT COALESCE(MAX(sort_order), -1) FROM archive_shelves").fetchone()[0]
    ts = now_iso()
    cur = conn.execute(
        """
        INSERT INTO archive_shelves (code, name, en_label, description, approval_status, sort_order, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (code, name, en_label, description, approval_status, int(max_order) + 1, user_row["id"], ts, ts),
    )
    conn.commit()
    return {
        "id": cur.lastrowid,
        "code": code,
        "name": name,
        "approval_status": approval_status,
        "message": f"已建立大库「{name}」" if approval_status == "approved" else f"已提交新建大库「{name}」申请，待班委同意后生效",
    }


def update_archive_shelf(conn: sqlite3.Connection, shelf_id: int, data: dict, user_row: sqlite3.Row) -> dict:
    if not is_staff(user_row):
        raise PermissionError("仅班委可审批或修改资料大库")
    shelf = conn.execute("SELECT * FROM archive_shelves WHERE id = ?", (shelf_id,)).fetchone()
    if not shelf:
        raise LookupError("大库不存在")

    updates: list[str] = []
    params: list = []
    new_name = None
    if "name" in data:
        n = str(data["name"]).strip()
        if not n or len(n) > 24:
            raise ValueError("大库名称需为 1-24 字")
        clash = conn.execute("SELECT id FROM archive_shelves WHERE name = ? AND id != ?", (n, shelf_id)).fetchone()
        if clash:
            raise ValueError("已有同名大库")
        new_name = n
        updates.append("name = ?")
        params.append(n)
    if "description" in data:
        updates.append("description = ?")
        params.append(str(data["description"]).strip()[:200])
    if "en_label" in data:
        en = re.sub(r"[^A-Za-z0-9\s\-&/]+", "", str(data["en_label"]).strip()).upper()[:24] or "LIBRARY"
        updates.append("en_label = ?")
        params.append(en)
    if "approval_status" in data:
        st = str(data["approval_status"]).strip().lower()
        if st not in ("approved", "pending"):
            raise ValueError("审批状态无效")
        updates.append("approval_status = ?")
        params.append(st)
    if updates:
        updates.append("updated_at = ?")
        params.append(now_iso())
        params.append(shelf_id)
        conn.execute(f"UPDATE archive_shelves SET {', '.join(updates)} WHERE id = ?", params)
        if new_name:
            conn.execute("UPDATE archive_items SET shelf = ? WHERE shelf_id = ?", (new_name, shelf_id))
            conn.execute("UPDATE archive_folders SET shelf = ? WHERE shelf_id = ?", (new_name, shelf_id))
        conn.commit()
    return {"ok": True}


def delete_archive_shelf(conn: sqlite3.Connection, shelf_id: int, user_row: sqlite3.Row) -> dict:
    shelf = conn.execute("SELECT * FROM archive_shelves WHERE id = ?", (shelf_id,)).fetchone()
    if not shelf:
        raise LookupError("大库不存在")
    is_own_pending = shelf["created_by"] == user_row["id"] and shelf["approval_status"] == "pending"
    if not is_staff(user_row) and not is_own_pending:
        raise PermissionError("仅班委可删除资料大库或驳回建库申请")
    conn.execute("UPDATE archive_items SET shelf_id = NULL WHERE shelf_id = ?", (shelf_id,))
    conn.execute("UPDATE archive_folders SET shelf_id = NULL WHERE shelf_id = ?", (shelf_id,))
    conn.execute("DELETE FROM archive_shelves WHERE id = ?", (shelf_id,))
    conn.commit()
    return {"ok": True}


def _resolve_folder_id(conn: sqlite3.Connection, raw_folder_id, scope: str, user_row: sqlite3.Row) -> int | None:
    if raw_folder_id is None or raw_folder_id == "" or raw_folder_id == 0:
        return None
    try:
        fid = int(raw_folder_id)
    except (TypeError, ValueError):
        raise ValueError("文件夹 ID 无效")
    folder = conn.execute("SELECT * FROM archive_folders WHERE id = ?", (fid,)).fetchone()
    if not folder:
        raise ValueError("目标文件夹不存在")
    if folder["scope"] != scope:
        raise ValueError("文件夹与资料可见范围不匹配")
    if scope == "personal" and folder["created_by"] != user_row["id"]:
        raise ValueError("无权将资料放入他人的私人文件夹")
    return fid


def create_archive_folder(conn: sqlite3.Connection, data: dict, user_row: sqlite3.Row) -> dict:
    name = str(data.get("name", "")).strip()
    description = str(data.get("description", "")).strip()[:200]
    scope = str(data.get("scope", "class")).strip().lower()
    channel = str(data.get("channel", "全体通用")).strip() or "全体通用"
    if not name or len(name) > 40:
        raise ValueError("请输入 1-40 字的文件夹名称")
    if scope not in VALID_ARCHIVE_SCOPES:
        raise ValueError("文件夹可见范围无效")
    parent_id = _resolve_folder_id(conn, data.get("parent_id"), scope, user_row)
    if parent_id and not data.get("shelf_id") and not data.get("shelf"):
        parent_row = conn.execute("SELECT shelf_id, shelf FROM archive_folders WHERE id = ?", (parent_id,)).fetchone()
        shelf_id, shelf_name, _ = _resolve_shelf(
            conn,
            parent_row["shelf_id"] if parent_row else None,
            parent_row["shelf"] if parent_row else "",
        )
    else:
        shelf_id, shelf_name, _ = _resolve_shelf(conn, data.get("shelf_id"), data.get("shelf", ""))
    ts = now_iso()
    cur = conn.execute(
        """
        INSERT INTO archive_folders (name, description, scope, shelf, shelf_id, channel, parent_id, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (name, description, scope, shelf_name, shelf_id, channel, parent_id, user_row["id"], ts, ts),
    )
    conn.commit()
    return {
        "id": cur.lastrowid,
        "ok": True,
        "message": f"已新建{'私人' if scope == 'personal' else '共享'}文件夹「{name}」",
    }


def update_archive_folder(conn: sqlite3.Connection, folder_id: int, data: dict, user_row: sqlite3.Row) -> dict:
    folder = conn.execute("SELECT * FROM archive_folders WHERE id = ?", (folder_id,)).fetchone()
    if not folder:
        raise LookupError("文件夹不存在")
    if folder["scope"] == "personal":
        if folder["created_by"] != user_row["id"]:
            raise PermissionError("无权修改他人的私人文件夹")
    elif not can_manage_channel(user_row, folder["channel"]) and folder["created_by"] != user_row["id"]:
        raise PermissionError("仅文件夹创建人、负责该项目的负责人或主班委/老师可修改")

    updates: list[str] = []
    params: list = []
    if "name" in data:
        n = str(data["name"]).strip()
        if not n or len(n) > 40:
            raise ValueError("文件夹名称需为 1-40 字")
        updates.append("name = ?")
        params.append(n)
    if "description" in data:
        updates.append("description = ?")
        params.append(str(data["description"]).strip()[:200])
    if "shelf_id" in data or "shelf" in data:
        sid, sname, _ = _resolve_shelf(conn, data.get("shelf_id"), data.get("shelf", ""))
        updates.append("shelf_id = ?")
        params.append(sid)
        updates.append("shelf = ?")
        params.append(sname)
    if "channel" in data:
        updates.append("channel = ?")
        params.append(str(data["channel"]).strip() or "全体通用")
    if updates:
        updates.append("updated_at = ?")
        params.append(now_iso())
        params.append(folder_id)
        conn.execute(f"UPDATE archive_folders SET {', '.join(updates)} WHERE id = ?", params)
        conn.commit()
    return {"ok": True}


def delete_archive_folder(conn: sqlite3.Connection, folder_id: int, user_row: sqlite3.Row) -> dict:
    folder = conn.execute("SELECT * FROM archive_folders WHERE id = ?", (folder_id,)).fetchone()
    if not folder:
        raise LookupError("文件夹不存在")
    if folder["scope"] == "personal":
        if folder["created_by"] != user_row["id"]:
            raise PermissionError("无权删除他人的私人文件夹")
    elif not can_manage_channel(user_row, folder["channel"]) and folder["created_by"] != user_row["id"]:
        raise PermissionError("仅文件夹创建人、负责该项目的负责人或主班委/老师可删除")

    # Collect entire folder subtree so items in nested subfolders safely return to root
    subtree_ids: list[int] = [folder_id]
    queue = [folder_id]
    while queue:
        cur_id = queue.pop(0)
        for child in conn.execute("SELECT id FROM archive_folders WHERE parent_id = ?", (cur_id,)).fetchall():
            if child["id"] not in subtree_ids:
                subtree_ids.append(child["id"])
                queue.append(child["id"])
    ph = ",".join("?" for _ in subtree_ids)
    conn.execute(f"UPDATE archive_items SET folder_id = NULL WHERE folder_id IN ({ph})", subtree_ids)
    conn.execute("DELETE FROM archive_folders WHERE id = ?", (folder_id,))
    conn.commit()
    return {"ok": True}


def create_archive_item(conn: sqlite3.Connection, data: dict, user_row: sqlite3.Row) -> dict:
    title = str(data.get("title", "")).strip()
    summary = str(data.get("summary", "")).strip()[:400]
    item_channels = normalize_item_channels(data.get("channels"), data.get("channel", "全体通用"))
    channel = item_channels[0]
    channels_json = json.dumps(item_channels, ensure_ascii=False)
    item_type = str(data.get("item_type", "file")).strip().lower()
    scope = str(data.get("scope", "class")).strip().lower()
    is_private = 1 if (scope == "personal" and data.get("is_private", True)) else 0
    tags = normalize_tags_str(data.get("tags", ""))
    body_md = str(data.get("body_md", "")).strip()
    external_url = sanitize_external_url(data.get("external_url", ""))
    link_provider = infer_link_provider(external_url, data.get("link_provider", ""))
    extract_code = str(data.get("extract_code", "")).strip()[:32]
    declared_size = str(data.get("declared_size", "")).strip()[:32]
    change_note = str(data.get("change_note", "")).strip()[:160] or "初始收录归档"
    template_json = validate_milestones(data.get("template_milestones")) if data.get("template_milestones") else ""

    if not title or len(title) > 120:
        raise ValueError("请输入 1-120 字的资料标题")
    if item_type not in VALID_ARCHIVE_TYPES:
        raise ValueError("资料形态无效")
    if scope not in VALID_ARCHIVE_SCOPES:
        raise ValueError("可见范围无效")

    folder_id = _resolve_folder_id(conn, data.get("folder_id"), scope, user_row)
    shelf_id, shelf_name, _ = _resolve_shelf(conn, data.get("shelf_id"), data.get("shelf", ""))

    file_meta = {"file_name": "", "stored_name": "", "file_size": 0, "file_mime": "", "file_sha256": ""}
    if item_type == "file":
        upload_id = str(data.get("upload_id", "")).strip()
        if not upload_id:
            raise ValueError("请先上传文件")
        file_meta = _consume_staged_upload(conn, upload_id, user_row["id"])
    elif item_type in ("link", "bookmark"):
        if not external_url:
            raise ValueError("请输入以 http:// 或 https:// 开头的有效网址链接")
    elif item_type == "note":
        if not body_md and not template_json:
            raise ValueError("请填写攻略正文内容")

    if scope == "personal":
        approval_status = "approved"
        is_pinned = 0
    else:
        auto_ok = get_setting(conn, "archive_auto_approve", "1") == "1"
        approval_status = "approved" if (can_manage_any_channel(user_row, item_channels) or auto_ok) else "pending"
        is_pinned = 1 if (can_manage_any_channel(user_row, item_channels) and data.get("is_pinned")) else 0

    ts = now_iso()
    cur = conn.execute(
        """
        INSERT INTO archive_items (
            title, summary, shelf, shelf_id, channel, channels, folder_id, item_type, scope, is_private, approval_status, is_pinned,
            tags, body_md, external_url, link_provider, extract_code, declared_size, template_json,
            file_name, stored_name, file_size, file_mime, file_sha256,
            version_num, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
        """,
        (
            title,
            summary,
            shelf_name,
            shelf_id,
            channel,
            channels_json,
            folder_id,
            item_type,
            scope,
            is_private,
            approval_status,
            is_pinned,
            tags,
            body_md,
            external_url,
            link_provider,
            extract_code,
            declared_size,
            template_json,
            file_meta["file_name"],
            file_meta["stored_name"],
            file_meta["file_size"],
            file_meta["file_mime"],
            file_meta["file_sha256"],
            user_row["id"],
            ts,
            ts,
        ),
    )
    item_id = cur.lastrowid
    conn.execute(
        """
        INSERT INTO archive_versions (
            item_id, version_num, change_note, file_name, stored_name, file_size, file_mime, file_sha256,
            body_md, external_url, extract_code, uploaded_by, created_at
        ) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            item_id,
            change_note,
            file_meta["file_name"],
            file_meta["stored_name"],
            file_meta["file_size"],
            file_meta["file_mime"],
            file_meta["file_sha256"],
            body_md,
            external_url,
            extract_code,
            user_row["id"],
            ts,
        ),
    )
    sync_links_for_item(conn, item_id, scope, data.get("linked_tasks"), user_row)
    conn.commit()
    return {
        "id": item_id,
        "approval_status": approval_status,
        "message": (
            "已存入你的私人资料柜"
            if scope == "personal"
            else ("已收录入班级资料库" if approval_status == "approved" else "已提交投稿，待班委审核后全班可见")
        ),
    }


def add_archive_version(conn: sqlite3.Connection, item_id: int, data: dict, user_row: sqlite3.Row) -> dict:
    item = conn.execute("SELECT * FROM archive_items WHERE id = ?", (item_id,)).fetchone()
    if not item:
        raise LookupError("资料条目不存在")
    if not can_edit_item(item, user_row):
        raise PermissionError("无权修订该资料版本")

    change_note = str(data.get("change_note", "")).strip()[:160] or "补充更新版本"
    new_ver = int(item["version_num"]) + 1
    file_meta = {
        "file_name": item["file_name"],
        "stored_name": item["stored_name"],
        "file_size": item["file_size"],
        "file_mime": item["file_mime"],
        "file_sha256": item["file_sha256"],
    }
    body_md = item["body_md"]
    external_url = item["external_url"]
    extract_code = item["extract_code"]
    declared_size = item["declared_size"]
    link_provider = item["link_provider"]

    if item["item_type"] == "file":
        upload_id = str(data.get("upload_id", "")).strip()
        if not upload_id:
            raise ValueError("请先上传新版本文件")
        file_meta = _consume_staged_upload(conn, upload_id, user_row["id"])
    elif item["item_type"] in ("link", "bookmark"):
        external_url = sanitize_external_url(data.get("external_url", ""))
        if not external_url:
            raise ValueError("请输入有效的更新链接")
        extract_code = str(data.get("extract_code", item["extract_code"])).strip()[:32]
        declared_size = str(data.get("declared_size", item["declared_size"])).strip()[:32]
        link_provider = infer_link_provider(external_url, data.get("link_provider", item["link_provider"]))
    elif item["item_type"] == "note":
        body_md = str(data.get("body_md", "")).strip()
        if not body_md:
            raise ValueError("修订后的正文内容不能为空")

    ts = now_iso()
    conn.execute(
        """
        INSERT INTO archive_versions (
            item_id, version_num, change_note, file_name, stored_name, file_size, file_mime, file_sha256,
            body_md, external_url, extract_code, uploaded_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            item_id,
            new_ver,
            change_note,
            file_meta["file_name"],
            file_meta["stored_name"],
            file_meta["file_size"],
            file_meta["file_mime"],
            file_meta["file_sha256"],
            body_md,
            external_url,
            extract_code,
            user_row["id"],
            ts,
        ),
    )
    conn.execute(
        """
        UPDATE archive_items
        SET file_name = ?, stored_name = ?, file_size = ?, file_mime = ?, file_sha256 = ?,
            body_md = ?, external_url = ?, extract_code = ?, declared_size = ?, link_provider = ?,
            link_broken_count = 0, version_num = ?, updated_at = ?
        WHERE id = ?
        """,
        (
            file_meta["file_name"],
            file_meta["stored_name"],
            file_meta["file_size"],
            file_meta["file_mime"],
            file_meta["file_sha256"],
            body_md,
            external_url,
            extract_code,
            declared_size,
            link_provider,
            new_ver,
            ts,
            item_id,
        ),
    )
    conn.execute("DELETE FROM archive_broken_reports WHERE item_id = ?", (item_id,))
    conn.commit()
    return {"ok": True, "version_num": new_ver}


def update_archive_item(conn: sqlite3.Connection, item_id: int, data: dict, user_row: sqlite3.Row) -> dict:
    item = conn.execute("SELECT * FROM archive_items WHERE id = ?", (item_id,)).fetchone()
    if not item:
        raise LookupError("资料条目不存在")
    if not can_edit_item(item, user_row):
        raise PermissionError("无权修改该资料条目")

    updates: list[str] = []
    params: list = []

    if "title" in data:
        t = str(data["title"]).strip()
        if not t or len(t) > 120:
            raise ValueError("标题需为 1-120 字")
        updates.append("title = ?")
        params.append(t)

    if "summary" in data:
        updates.append("summary = ?")
        params.append(str(data["summary"]).strip()[:400])

    if "shelf_id" in data or "shelf" in data:
        sid, sname, _ = _resolve_shelf(conn, data.get("shelf_id"), data.get("shelf", ""))
        updates.append("shelf_id = ?")
        params.append(sid)
        updates.append("shelf = ?")
        params.append(sname)

    if "channels" in data or "channel" in data:
        new_channels = normalize_item_channels(
            data.get("channels"),
            data.get("channel", item["channel"]),
        )
        updates.append("channel = ?")
        params.append(new_channels[0])
        updates.append("channels = ?")
        params.append(json.dumps(new_channels, ensure_ascii=False))

    if "folder_id" in data:
        fid = _resolve_folder_id(conn, data["folder_id"], item["scope"], user_row)
        updates.append("folder_id = ?")
        params.append(fid)

    if "tags" in data:
        updates.append("tags = ?")
        params.append(normalize_tags_str(data["tags"]))

    if "body_md" in data:
        updates.append("body_md = ?")
        params.append(str(data["body_md"]).strip())

    if "external_url" in data and item["item_type"] in ("link", "bookmark"):
        url = sanitize_external_url(data["external_url"])
        if not url:
            raise ValueError("请输入有效的 http(s) 网址链接")
        updates.append("external_url = ?")
        params.append(url)
        updates.append("link_provider = ?")
        params.append(infer_link_provider(url, data.get("link_provider", "")))
        updates.append("link_broken_count = 0")
        conn.execute("DELETE FROM archive_broken_reports WHERE item_id = ?", (item_id,))

    if "extract_code" in data:
        updates.append("extract_code = ?")
        params.append(str(data["extract_code"]).strip()[:32])
        if data["extract_code"] != item["extract_code"] and "link_broken_count = 0" not in updates:
            updates.append("link_broken_count = 0")
            conn.execute("DELETE FROM archive_broken_reports WHERE item_id = ?", (item_id,))

    if data.get("clear_broken_reports") and "link_broken_count = 0" not in updates:
        updates.append("link_broken_count = 0")
        conn.execute("DELETE FROM archive_broken_reports WHERE item_id = ?", (item_id,))

    if "declared_size" in data:
        updates.append("declared_size = ?")
        params.append(str(data["declared_size"]).strip()[:32])

    if "is_private" in data and item["scope"] == "personal":
        updates.append("is_private = ?")
        params.append(1 if data["is_private"] else 0)

    if "approval_status" in data and item["scope"] == "class":
        if not can_manage_any_channel(user_row, parse_item_channels(item)):
            raise PermissionError("仅主班委、老师或该项目负责人可审核公开资料")
        st = str(data["approval_status"]).strip().lower()
        if st not in ("approved", "pending"):
            raise ValueError("审核状态无效")
        updates.append("approval_status = ?")
        params.append(st)

    if "is_pinned" in data and item["scope"] == "class":
        if not can_manage_any_channel(user_row, parse_item_channels(item)):
            raise PermissionError("仅主班委、老师或该项目负责人可置顶资料")
        updates.append("is_pinned = ?")
        params.append(1 if data["is_pinned"] else 0)

    if updates:
        updates.append("updated_at = ?")
        params.append(now_iso())
        params.append(item_id)
        conn.execute(f"UPDATE archive_items SET {', '.join(updates)} WHERE id = ?", params)

    if "linked_tasks" in data:
        sync_links_for_item(conn, item_id, item["scope"], data.get("linked_tasks"), user_row)

    conn.commit()
    return {"ok": True}


def delete_archive_item(conn: sqlite3.Connection, item_id: int, user_row: sqlite3.Row) -> dict:
    item = conn.execute("SELECT * FROM archive_items WHERE id = ?", (item_id,)).fetchone()
    if not item:
        raise LookupError("资料条目不存在")
    if not can_edit_item(item, user_row):
        raise PermissionError("无权删除该资料")

    ver_files = {
        r["stored_name"]
        for r in conn.execute("SELECT stored_name FROM archive_versions WHERE item_id = ?", (item_id,)).fetchall()
        if r["stored_name"]
    }
    if item["stored_name"]:
        ver_files.add(item["stored_name"])

    conn.execute("DELETE FROM archive_items WHERE id = ?", (item_id,))
    cleanup_unreferenced_stored_files(conn, ver_files)
    conn.commit()
    return {"ok": True}


def apply_archive_template(conn: sqlite3.Connection, item_id: int, user_row: sqlite3.Row, target_date: str) -> dict:
    item = conn.execute("SELECT * FROM archive_items WHERE id = ?", (item_id,)).fetchone()
    if not item or not can_view_item(item, user_row):
        raise LookupError("时间线模板不存在")
    if not item["template_json"]:
        raise ValueError("该资料条目不含可导入的时间线模板")
    try:
        target_dt = datetime.strptime(str(target_date or "").strip()[:10], "%Y-%m-%d")
    except ValueError:
        raise ValueError("请选择有效的目标基准日期（YYYY-MM-DD）")

    try:
        milestones = json.loads(item["template_json"])
    except Exception:
        raise ValueError("模板数据损坏")

    ts = now_iso()
    created_ids = []
    for m in milestones:
        due_dt = (target_dt + timedelta(days=int(m.get("offset_days", 0)))).replace(
            hour=int(m.get("due_hour", 23)),
            minute=int(m.get("due_minute", 59)),
            second=0,
            microsecond=0,
        )
        due_str = due_dt.strftime("%Y-%m-%dT%H:%M")
        prio = str(m.get("priority", "medium"))
        if prio not in VALID_PRIORITIES:
            prio = "medium"
        cur = conn.execute(
            """
            INSERT INTO personal_tasks (
                user_id, title, description, personal_note, start_at, due_at, channel, tags, priority, status, is_private, created_at, updated_at
            ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, 'todo', 0, ?, ?)
            """,
            (
                user_row["id"],
                str(m.get("title", ""))[:120],
                str(m.get("description", ""))[:500],
                f"导入自模板：{item['title']}",
                due_str,
                str(m.get("channel", item["channel"] or "美本申请")),
                "模板导入",
                prio,
                ts,
                ts,
            ),
        )
        tid = cur.lastrowid
        created_ids.append(tid)
        conn.execute(
            "INSERT OR IGNORE INTO archive_task_links (item_id, task_kind, task_id, created_by, created_at) VALUES (?, 'personal', ?, ?, ?)",
            (item_id, tid, user_row["id"], ts),
        )

    conn.commit()
    return {"ok": True, "created_count": len(created_ids), "task_ids": created_ids}


def report_archive_broken(conn: sqlite3.Connection, item_id: int, user_row: sqlite3.Row) -> dict:
    item = conn.execute("SELECT * FROM archive_items WHERE id = ?", (item_id,)).fetchone()
    if not item or not can_view_item(item, user_row):
        raise LookupError("资料条目不存在")
    cur = conn.execute(
        """
        INSERT OR IGNORE INTO archive_broken_reports (item_id, user_id, created_at)
        VALUES (?, ?, ?)
        """,
        (item_id, user_row["id"], now_iso()),
    )
    cnt = conn.execute(
        "SELECT COUNT(*) FROM archive_broken_reports WHERE item_id = ?",
        (item_id,),
    ).fetchone()[0]
    conn.execute("UPDATE archive_items SET link_broken_count = ? WHERE id = ?", (cnt, item_id))
    conn.commit()
    return {
        "ok": True,
        "already_reported": cur.rowcount == 0,
        "link_broken_count": cnt,
        "reported_by_me": True,
    }


def unreport_archive_broken(conn: sqlite3.Connection, item_id: int, user_row: sqlite3.Row) -> dict:
    item = conn.execute("SELECT * FROM archive_items WHERE id = ?", (item_id,)).fetchone()
    if not item or not can_view_item(item, user_row):
        raise LookupError("资料条目不存在")
    conn.execute(
        "DELETE FROM archive_broken_reports WHERE item_id = ? AND user_id = ?",
        (item_id, user_row["id"]),
    )
    cnt = conn.execute(
        "SELECT COUNT(*) FROM archive_broken_reports WHERE item_id = ?",
        (item_id,),
    ).fetchone()[0]
    conn.execute("UPDATE archive_items SET link_broken_count = ? WHERE id = ?", (cnt, item_id))
    conn.commit()
    return {
        "ok": True,
        "link_broken_count": cnt,
        "reported_by_me": False,
    }
