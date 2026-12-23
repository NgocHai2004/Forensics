"""Deep application parsers: Telegram, WhatsApp Business, Zalo Android, Browsers, and Notification-to-Chat."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
import re
import sqlite3

from .common import ro_sqlite, write_parts, write_threads

_NOTIF_APPS = {
    "org.telegram.messenger": "Telegram",
    "org.telegram.plus": "Telegram",
    "com.zing.zalo": "Zalo",
    "com.facebook.orca": "Messenger",
    "com.facebook.katana": "Facebook",
    "com.whatsapp": "WhatsApp",
    "com.whatsapp.w4b": "WhatsApp_Business",
    "com.viber.voip": "Viber",
    "com.instagram.android": "Instagram",
    "com.microsoft.teams": "Teams",
    "com.linkedin.android": "LinkedIn",
    "com.zhiliaoapp.musically": "TikTok",
    "com.ss.android.ugc.trill": "TikTok",
}


def _unix_ts(val) -> str:
    if val is None or val == "":
        return ""
    try:
        v = float(val)
    except (TypeError, ValueError):
        return str(val)[:19]
    if v <= 0:
        return ""
    if v > 1e14:  # Chrome WebKit microseconds since 1601-01-01
        v = (v / 1_000_000.0) - 11644473600.0
    elif v > 1e11:  # ms
        v /= 1000.0
    try:
        return datetime.fromtimestamp(v, tz=timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
    except (OSError, OverflowError, ValueError):
        return ""


def _apple_ts(val) -> str:
    if val is None or val == "":
        return ""
    try:
        v = float(val)
    except (TypeError, ValueError):
        return str(val)[:19]
    if v <= 0:
        return ""
    if v < 1_000_000_000:
        v += 978307200.0
    return _unix_ts(v)


def _q(db: Path, sql: str) -> list[tuple]:
    if not db.is_file():
        return []
    try:
        conn = ro_sqlite(db)
        try:
            return conn.execute(sql).fetchall()
        finally:
            conn.close()
    except sqlite3.Error:
        return []


def export_notifications_chat(dest: Path, out: Path) -> int:
    """Reconstruct chat threads from Android dumpsys notification records (works without root)."""
    nf = dest / "_aqf/notifications.txt"
    if not nf.is_file():
        return 0
    txt = nf.read_text(errors="replace")
    by_app: dict[str, dict[str, list[str]]] = {}
    cur_pkg = ""
    cur_ts = ""
    cur_title = ""
    cur_text = ""

    def _flush():
        if cur_pkg in _NOTIF_APPS and (cur_title or cur_text):
            app_name = _NOTIF_APPS[cur_pkg] + "_ThongBao"
            peer = (cur_title or "Khac").strip()[:60]
            msg = (cur_text or "").strip().replace("\n", " ")
            if msg:
                by_app.setdefault(app_name, {}).setdefault(peer, []).append(
                    f"{cur_ts or '-'} | {peer} | {msg}"
                )

    for line in txt.splitlines():
        if "NotificationRecord(" in line and "pkg=" in line:
            _flush()
            m = re.search(r"pkg=(\S+)", line)
            cur_pkg = m.group(1) if m else ""
            cur_ts, cur_title, cur_text = "", "", ""
        elif "postTime=" in line:
            m = re.search(r"postTime=(\d{10,13})", line)
            if m:
                cur_ts = _unix_ts(m.group(1))
        elif "android.title=" in line:
            m = re.search(r"android\.title=\w+\s+\((.*)\)\s*$", line)
            if m:
                cur_title = m.group(1)
        elif "android.text=" in line:
            m = re.search(r"android\.text=\w+\s+\((.*)\)\s*$", line)
            if m:
                cur_text = m.group(1)
    _flush()

    total = 0
    for app_name, threads in by_app.items():
        total += write_threads(dest / "_chat", app_name, threads)
    return total


def export_telegram_dbs(dest: Path, out: Path) -> int:
    """Parse Telegram Android cache4.db (_root_data) and Telegram iOS postbox db_sqlite."""
    total = 0
    # 1. Android root cache4.db
    for db in dest.rglob("cache4.db"):
        if "_records" in db.parts:
            continue
        threads: dict[str, list[str]] = {}
        users: dict[int, str] = {}
        for uid, name in _q(db, "SELECT uid, name FROM users"):
            if uid and name:
                users[int(uid)] = str(name)
        for uid, date, data in _q(db, "SELECT uid, date, data FROM messages_v2 ORDER BY date"):
            if not data:
                continue
            raw = bytes(data) if isinstance(data, (bytes, bytearray, memoryview)) else str(data).encode("utf-8", "ignore")
            strs = [
                m.group(0).decode("utf-8", "ignore").strip()
                for m in re.finditer(rb"[\x20-\x7e\xc2-\xf4][\x20-\x7e\x80-\xbf]{2,}", raw)
            ]
            body = " ".join(s for s in strs if not s.startswith(("http", "tg://")) or len(strs) == 1)[:400]
            if body:
                peer = users.get(int(uid), f"tg_{uid}") if uid is not None else "telegram"
                threads.setdefault(peer, []).append(f"{_unix_ts(date) or '-'} | {peer} | {body}")
        if threads:
            total += write_threads(dest / "_chat", "Telegram_Android", threads)

    # 2. iOS Telegram postbox db_sqlite
    for db in dest.rglob("db_sqlite"):
        if "_records" in db.parts or "telegraph" not in str(db).lower():
            continue
        rows: list[str] = []
        for tbl in ("t7", "t2"):
            for k, v in _q(db, f"SELECT key, value FROM {tbl} LIMIT 2000"):
                if not v:
                    continue
                raw = bytes(v) if isinstance(v, (bytes, bytearray, memoryview)) else b""
                strs = [
                    m.group(0).decode("utf-8", "ignore").strip()
                    for m in re.finditer(rb"[\x20-\x7e\xc2-\xf4][\x20-\x7e\x80-\xbf]{4,}", raw)
                ]
                if strs:
                    rows.append(f"{tbl} | {' / '.join(strs[:4])[:300]}")
        if rows:
            write_parts(out / "telegram_ios_postbox", "Bảng | Dữ liệu trích xuất", rows)
            total += len(rows)
    return total


def export_whatsapp_business_ios(dest: Path, out: Path) -> int:
    """Parse WhatsApp Business iOS (ChatStorage.sqlite) when present."""
    ios_dir = dest / "_ios_files"
    if not ios_dir.is_dir():
        return 0
    threads: dict[str, list[str]] = {}
    for db in ios_dir.glob("AppDomainGroup-*WhatsAppSMB*/ChatStorage.sqlite"):
        for ts, is_from_me, jid, partner, text in _q(
            db,
            """SELECT m.ZMESSAGEDATE, m.ZISFROMME, m.ZFROMJID, c.ZPARTNERNAME, m.ZTEXT
               FROM ZWAMESSAGE m LEFT JOIN ZWACHATSESSION c ON c.Z_PK=m.ZCHATSESSION
               WHERE m.ZTEXT IS NOT NULL AND m.ZTEXT<>'' ORDER BY m.ZMESSAGEDATE""",
        ):
            peer = str(partner or jid or "WhatsAppBusiness")
            sender = "Tôi" if is_from_me else peer
            threads.setdefault(peer, []).append(f"{_apple_ts(ts) or '-'} | {sender} | {text}")
    if threads:
        return write_threads(dest / "_chat", "WhatsApp_Business", threads)
    return 0


def export_browsers_extended(dest: Path, out: Path) -> int:
    """Parse Chromium/Chrome/Edge/Huawei Browser History, Downloads, and Login Data."""
    hist_rows: list[str] = []
    dl_rows: list[str] = []
    login_rows: list[str] = []

    for db in dest.rglob("*"):
        if not db.is_file() or "_records" in db.parts:
            continue
        lname = db.name.lower()
        if lname in ("history", "history.db") and "safari" not in str(db).lower():
            for url, title, vcnt, ts in _q(
                db, "SELECT url, title, visit_count, last_visit_time FROM urls ORDER BY last_visit_time DESC LIMIT 3000"
            ):
                hist_rows.append(f"{_unix_ts(ts) or '-'} | {db.parent.name} | {title or '-'} | {url} (x{vcnt})")
            for tpath, tab_url, ts in _q(
                db, "SELECT target_path, tab_url, start_time FROM downloads ORDER BY start_time DESC LIMIT 1000"
            ):
                dl_rows.append(f"{_unix_ts(ts) or '-'} | {tpath or '-'} | {tab_url or '-'}")
        elif lname in ("login data", "logindata"):
            for origin, user in _q(db, "SELECT origin_url, username_value FROM logins LIMIT 1000"):
                if origin or user:
                    login_rows.append(f"{db.parent.name} | {user or '-'} | {origin or '-'}")

    total = 0
    if hist_rows:
        write_parts(out / "lich_su_trinh_duyet", "Thời gian | Trình duyệt | Tiêu đề | URL", hist_rows)
        total += len(hist_rows)
    if dl_rows:
        write_parts(out / "lich_su_tai_xuong", "Thời gian | Tệp đích | URL nguồn", dl_rows)
        total += len(dl_rows)
    if login_rows:
        write_parts(out / "tai_khoan_trinh_duyet", "Trình duyệt | Tài khoản | URL", login_rows)
        total += len(login_rows)
    return total




def export_whatsapp_crypt(dest: Path, out: Path) -> int:
    """Decrypt WhatsApp Android msgstore.db.crypt14/15 when the 158-byte key file is present."""
    import tempfile
    import zlib

    key_files = [
        f for f in dest.rglob("key")
        if f.is_file() and f.stat().st_size == 158 and "_records" not in f.parts
    ]
    if key_files:
        aes_key = key_files[0].read_bytes()[-32:]
    else:
        # KeyDiver-lite: PIN 4 chữ số -> derive key từ salt+iv đặt trong file key
        from . import keydiver_lite
        kf = next((f for f in dest.rglob("key") if f.is_file() and f.stat().st_size == 158 and "_records" not in f.parts), None)
        if kf is None:
            return 0
        kf_bytes = kf.read_bytes()
        aes_key = keydiver_lite.derive_pin_key(kf_bytes)
        if not aes_key:
            return 0
    crypt_dbs = [
        f for f in dest.rglob("msgstore.db.crypt1*")
        if f.is_file() and "_records" not in f.parts
    ]
    if not crypt_dbs:
        return 0

    try:
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    except ImportError:
        return 0

    threads: dict[str, list[str]] = {}
    for cdb in crypt_dbs:
        raw = cdb.read_bytes()
        if len(raw) < 256:
            continue
        dec_db = b""
        # Probe standard crypt14/15 header layouts for IV(16 or 12) + ciphertext
        for iv_off in (67, 83, 99):
            if iv_off + 32 >= len(raw):
                continue
            iv = raw[iv_off : iv_off + 16]
            for ct_off in (iv_off + 16, 191, 175):
                if ct_off + 16 >= len(raw):
                    continue
                try:
                    pt = AESGCM(aes_key).decrypt(iv[:12], raw[ct_off:], None)
                    dec_db = zlib.decompress(pt)
                    if dec_db.startswith(b"SQLite format 3"):
                        break
                except Exception:
                    dec_db = b""
            if dec_db.startswith(b"SQLite format 3"):
                break
        if not dec_db.startswith(b"SQLite format 3"):
            continue
        with tempfile.NamedTemporaryFile(suffix=".db") as tf:
            tf.write(dec_db)
            tf.flush()
            for ts, from_me, jid, body in _q(
                Path(tf.name),
                "SELECT timestamp, from_me, key_remote_jid, data FROM messages WHERE data IS NOT NULL AND data<>'' ORDER BY timestamp",
            ) or _q(
                Path(tf.name),
                "SELECT m.timestamp, m.from_me, j.raw_string, m.text_data FROM message m LEFT JOIN chat c ON c._id=m.chat_row_id LEFT JOIN jid j ON j._id=c.jid_row_id WHERE m.text_data IS NOT NULL AND m.text_data<>'' ORDER BY m.timestamp",
            ):
                peer = str(jid or "WhatsApp")
                sender = "Tôi" if from_me else peer
                threads.setdefault(peer, []).append(f"{_unix_ts(ts) or '-'} | {sender} | {body}")
    if threads:
        return write_threads(dest / "_chat", "WhatsApp_Android_Crypt", threads)
    return 0


def export_all(dest: Path, out: Path) -> int:
    return (
        export_notifications_chat(dest, out)
        + export_telegram_dbs(dest, out)
        + export_whatsapp_business_ios(dest, out)
        + export_whatsapp_crypt(dest, out)
        + export_browsers_extended(dest, out)
    )
