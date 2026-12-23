"""Recovery parsers for device/PC Trash (Recycle Bin) and OTT app cache directories."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
import shutil

from .common import write_parts

_TRASH_DIR_NAMES = {
    ".trash", ".trashes", "$recycle.bin", "recycle.bin",
    ".recyclebin", ".trashbin", "recentlydeleted", ".thumbnails",
}

_OTT_HINTS = (
    ("Zalo", ("zalo", "com.zing.zalo", "zingalo")),
    ("Telegram", ("telegram", "org.telegram")),
    ("Messenger", ("com.facebook.orca", "messenger")),
    ("WhatsApp", ("whatsapp", "com.whatsapp")),
    ("Viber", ("viber", "com.viber")),
    ("WeChat", ("tencent.xin", "micromessenger", "wechat")),
)

_KNOWN_MEDIA_EXTS = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".mp4", ".mov", ".mp3", ".ogg", ".wav", ".m4a", ".pdf"}
_MAX_COPY_BYTES = 50 << 20


def _fmt_mtime(p: Path) -> str:
    try:
        return datetime.fromtimestamp(p.stat().st_mtime, tz=timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
    except OSError:
        return "-"


def _detect_magic_ext(p: Path) -> str | None:
    try:
        with p.open("rb") as f:
            hdr = f.read(16)
    except OSError:
        return None
    if len(hdr) < 4:
        return None
    if hdr.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if hdr.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if hdr.startswith((b"GIF87a", b"GIF89a")):
        return ".gif"
    if hdr[:4] == b"RIFF" and hdr[8:12] == b"WEBP":
        return ".webp"
    if hdr[:4] == b"RIFF" and hdr[8:12] == b"WAVE":
        return ".wav"
    if hdr.startswith(b"OggS"):
        return ".ogg"
    if hdr.startswith(b"ID3") or hdr[:2] in (b"\xff\xfb", b"\xff\xf3"):
        return ".mp3"
    if hdr[4:8] == b"ftyp":
        return ".mp4"
    if hdr.startswith(b"%PDF-"):
        return ".pdf"
    return None


def _is_trash_path(rel_parts: tuple[str, ...], name: str) -> str | None:
    low_name = name.lower()
    if low_name.startswith(".trashed-"):
        return "Android MediaStore (.trashed)"
    for part in rel_parts[:-1]:
        lp = part.lower()
        if lp in _TRASH_DIR_NAMES:
            if lp in ("$recycle.bin", "recycle.bin"):
                return "Windows $Recycle.Bin"
            if lp in (".trashes",):
                return "macOS/USB .Trashes"
            if lp == "recentlydeleted":
                return "iOS RecentlyDeleted"
            if lp == ".thumbnails":
                return "Android .thumbnails"
            return f"Thùng rác ({part})"
        if lp == "trash" and "share" in [x.lower() for x in rel_parts]:
            return "Linux ~/.local/share/Trash"
    return None


def export_trash_and_recycle(dest: Path, out: Path) -> int:
    """Scan extracted storage for Android/Windows/macOS/Linux/iOS trash folders and index/recover items."""
    rows: list[str] = []
    rec_root = dest / "_recovered_trash"
    copied = 0
    for p in dest.rglob("*"):
        if not p.is_file():
            continue
        rel = p.relative_to(dest)
        if not rel.parts or rel.parts[0] in ("_records", "_recovered_trash", "_recovered_ott_cache"):
            continue
        src_kind = _is_trash_path(rel.parts, p.name)
        if not src_kind:
            continue
        try:
            sz = p.stat().st_size
        except OSError:
            continue
        if sz == 0:
            continue
        # Tránh copy nhân đôi file .trashed-* vốn đã tồn tại và được lập chỉ mục trực tiếp ở vị trí gốc
        if not p.name.lower().startswith('.trashed-') and copied < 500 and sz <= _MAX_COPY_BYTES:
            target = rec_root / rel
            if not target.exists():
                target.parent.mkdir(parents=True, exist_ok=True)
                try:
                    shutil.copy2(p, target)
                    copied += 1
                except OSError:
                    pass
        rows.append(f"{src_kind} | {rel.as_posix()} | {sz} bytes | {_fmt_mtime(p)}")
        if len(rows) >= 4000:
            break
    if rows:
        write_parts(out / "thung_rac_khoi_phuc", "Nguồn | Đường dẫn gốc | Kích thước | Thời gian", rows)
    return len(rows)


def _match_ott_app(rel_low: str) -> str | None:
    for app, keys in _OTT_HINTS:
        if any(k in rel_low for k in keys):
            return app
    return None


def export_ott_cache(dest: Path, out: Path) -> int:
    """Recover cached/extensionless media from OTT app cache directories (Zalo, Telegram, Messenger, WhatsApp, Viber)."""
    rows: list[str] = []
    rec_root = dest / "_recovered_ott_cache"
    copied = 0
    for p in dest.rglob("*"):
        if not p.is_file():
            continue
        rel = p.relative_to(dest)
        if not rel.parts or rel.parts[0] in ("_records", "_recovered_trash", "_recovered_ott_cache"):
            continue
        rel_low = rel.as_posix().lower()
        app = _match_ott_app(rel_low)
        if not app:
            continue
        in_cache = any(k in rel_low for k in ("/cache/", "/thumb", "/app_webview/", ".tmp", ".cnt", ".exo", "/sticker", "/voice"))
        ext_low = p.suffix.lower()
        magic_ext = None
        if ext_low not in _KNOWN_MEDIA_EXTS:
            magic_ext = _detect_magic_ext(p)
        if not in_cache and not magic_ext:
            continue
        try:
            sz = p.stat().st_size
        except OSError:
            continue
        if sz < 512:
            continue
        recovered_ext = magic_ext or ext_low or ".bin"
        if copied < 1500 and sz <= _MAX_COPY_BYTES and (magic_ext or ext_low in _KNOWN_MEDIA_EXTS):
            app_dir = rec_root / app.lower()
            app_dir.mkdir(parents=True, exist_ok=True)
            safe_name = f"{copied:04d}_{p.stem[:40]}{recovered_ext}"
            target = app_dir / safe_name
            if not target.exists():
                try:
                    shutil.copy2(p, target)
                    copied += 1
                except OSError:
                    pass
        kind = "Cache + Magic" if magic_ext else "Cache"
        rows.append(f"{app} | {kind} ({recovered_ext}) | {rel.as_posix()} | {sz} bytes")
        if len(rows) >= 5000:
            break
    if rows:
        write_parts(out / "cache_app_ott", "Ứng dụng OTT | Loại | Đường dẫn cache | Kích thước", rows)
    return len(rows)
