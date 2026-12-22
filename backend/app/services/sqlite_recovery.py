"""SQLite WAL & Freelist / Unallocated space carver (Cellebrite/Oxygen-style deleted record recovery)."""

from __future__ import annotations

from pathlib import Path
import re
import struct

from .common import write_parts

_PRINTABLE_UTF8 = re.compile(rb"[\x20-\x7e\xc2-\xf4][\x20-\x7e\x80-\xbf]{7,}")
_NOISE = re.compile(r"^(?:CREATE |INSERT |PRAGMA |SELECT |INDEX |TABLE |sqlite_|com\.apple\.|NS[A-Z])")
_TARGET_DB_NAMES = (
    "sms.db",
    "mmssms.db",
    "callhistory",
    "call_log",
    "contacts",
    "addressbook",
    "notestore.sqlite",
    "notes.sqlite",
    "chatstorage.sqlite",
    "msgstore.db",
    "cache4.db",
    "db_sqlite",
    "zalo",
    "messenger",
    "history.db",
    "calendar.sqlitedb",
)


def _extract_strings(blob: bytes, limit: int = 80) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for m in _PRINTABLE_UTF8.finditer(blob):
        try:
            txt = m.group(0).decode("utf-8", errors="ignore").strip()
        except Exception:
            continue
        if len(txt) < 8 or _NOISE.match(txt):
            continue
        # Require at least some alphanumeric / Vietnamese word content
        if sum(ch.isalnum() for ch in txt) < 5:
            continue
        txt = " ".join(txt.split())[:220]
        if txt not in seen:
            seen.add(txt)
            out.append(txt)
            if len(out) >= limit:
                break
    return out


def _scan_sqlite_db(db_path: Path, max_rows: int = 120) -> list[str]:
    rows: list[str] = []
    try:
        size = db_path.stat().st_size
        if size < 4096 or size > 250 * 1024 * 1024:
            return []
        with db_path.open("rb") as f:
            hdr = f.read(100)
            if len(hdr) < 100 or not hdr.startswith(b"SQLite format 3\x00"):
                return []
            page_size = struct.unpack(">H", hdr[16:18])[0]
            if page_size == 1:
                page_size = 65536
            if page_size < 512 or page_size > 65536:
                return []
            first_free = struct.unpack(">I", hdr[32:36])[0]
            num_pages = size // page_size

            # 1. Walk freelist trunk/leaf pages
            visited: set[int] = set()
            trunk = first_free
            free_pages: list[int] = []
            while 1 <= trunk <= num_pages and trunk not in visited and len(free_pages) < 400:
                visited.add(trunk)
                free_pages.append(trunk)
                f.seek((trunk - 1) * page_size)
                pdata = f.read(page_size)
                if len(pdata) < 8:
                    break
                next_trunk, nleaf = struct.unpack(">II", pdata[:8])
                for i in range(min(nleaf, (page_size - 8) // 4)):
                    lp = struct.unpack(">I", pdata[8 + i * 4 : 12 + i * 4])[0]
                    if 1 <= lp <= num_pages and lp not in visited:
                        visited.add(lp)
                        free_pages.append(lp)
                        if len(free_pages) >= 400:
                            break
                trunk = next_trunk

            for pg in free_pages:
                f.seek((pg - 1) * page_size)
                pdata = f.read(page_size)
                for s in _extract_strings(pdata, limit=25):
                    rows.append(f"Freelist p.{pg} | {db_path.name} | {s}")
                    if len(rows) >= max_rows:
                        return rows

            # 2. Scan unallocated slack inside leaf table B-tree pages (0x0D)
            for pg in range(1, min(num_pages + 1, 8000)):
                if pg in visited:
                    continue
                f.seek((pg - 1) * page_size)
                pdata = f.read(page_size)
                if len(pdata) < 12 or pdata[0] != 0x0D:
                    continue
                freeblock_off, ncells, cell_start = struct.unpack(">HHH", pdata[1:7])
                if cell_start == 0:
                    cell_start = 65536
                ptr_end = 8 + ncells * 2
                if ptr_end < cell_start <= page_size:
                    slack = pdata[ptr_end:cell_start]
                    if any(slack):
                        for s in _extract_strings(slack, limit=10):
                            rows.append(f"Unallocated p.{pg} | {db_path.name} | {s}")
                            if len(rows) >= max_rows:
                                return rows
    except OSError:
        return rows

    # 3. Scan -wal frames for uncommitted / recently deleted data
    wal_path = Path(str(db_path) + "-wal")
    if wal_path.is_file():
        try:
            wsize = wal_path.stat().st_size
            if 32 < wsize <= 100 * 1024 * 1024:
                with wal_path.open("rb") as wf:
                    whdr = wf.read(32)
                    if len(whdr) == 32 and struct.unpack(">I", whdr[:4])[0] in (0x377F0682, 0x377F0683):
                        psize = struct.unpack(">I", whdr[8:12])[0]
                        if 512 <= psize <= 65536:
                            frame_idx = 0
                            while frame_idx < 400:
                                fhdr = wf.read(24)
                                pdata = wf.read(psize)
                                if len(fhdr) < 24 or len(pdata) < psize:
                                    break
                                pgno = struct.unpack(">I", fhdr[:4])[0]
                                for s in _extract_strings(pdata, limit=6):
                                    rows.append(f"WAL frame#{frame_idx} (p.{pgno}) | {db_path.name} | {s}")
                                    if len(rows) >= max_rows:
                                        return rows
                                frame_idx += 1
        except OSError:
            pass
    return rows


def export_sqlite_deleted(dest: Path, out: Path) -> int:
    """Recover deleted/uncommitted strings from SQLite freelist, slack, and WAL files."""
    all_rows: list[str] = []
    seen_db: set[Path] = set()
    for fp in dest.rglob("*"):
        if not fp.is_file() or "_records" in fp.parts:
            continue
        lname = fp.name.lower()
        if lname.endswith(("-wal", "-shm", "-journal")):
            continue
        if not (lname.endswith((".db", ".sqlite", ".sqlite3", ".sqlitedb")) or any(k in lname for k in _TARGET_DB_NAMES)):
            continue
        if fp in seen_db:
            continue
        seen_db.add(fp)
        all_rows.extend(_scan_sqlite_db(fp, max_rows=80))
        if len(all_rows) >= 2000:
            break
    if all_rows:
        write_parts(
            out / "khoi_phuc_sqlite_deleted",
            "Vị trí trong DB | Tệp SQLite | Nội dung khôi phục (Freelist/Slack/WAL)",
            all_rows[:2000],
        )
    return min(len(all_rows), 2000)
