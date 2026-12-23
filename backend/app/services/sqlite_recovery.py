"""SQLite B-Tree Cell, WAL Frame & Freelist/Slack Carver (structured deleted record recovery)."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
import re
import struct

from .common import write_parts

_PRINTABLE_UTF8 = re.compile(rb"[\x20-\x7e\xc2-\xf4][\x20-\x7e\x80-\xbf]{7,}")
_NOISE = re.compile(
    r"(?:CREATE\s+(?:TABLE|INDEX|TRIGGER|VIEW)|sqlite_autoindex|sqlite_master"
    r"|^[\x20-\x2f\x3a-\x40A-Za-z]?(?:table|index|trigger|view)[A-Z_]"
    r"|^/?(?:[A-Z0-9_]+)?Z[A-Z0-9_]{6,}"
    r"|^(?:INSERT |PRAGMA |SELECT |INDEX |TABLE |DROP |ALTER |sqlite_|SQLite format|com\.apple\.|NS[A-Z]|bplist))",
    re.I,
)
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


def _read_varint(buf: bytes, off: int) -> tuple[int, int]:
    """Read big-endian SQLite 64-bit Huffman varint (1..9 bytes); return (val, next_off)."""
    val = 0
    for i in range(min(8, len(buf) - off)):
        b = buf[off + i]
        val = (val << 7) | (b & 0x7F)
        if not (b & 0x80):
            return val, off + i + 1
    if off + 8 < len(buf):
        val = (val << 8) | buf[off + 8]
        return val, off + 9
    return 0, len(buf)


def _fmt_plausible_ts(v: int) -> str | None:
    """Convert plausible Unix sec/ms or Apple CoreData timestamp (2018..2030) to readable UTC/local ISO."""
    try:
        if 1_514_764_800 <= v <= 1_924_992_000:  # Unix seconds 2018..2030
            return datetime.fromtimestamp(v, tz=timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
        if 1_514_764_800_000 <= v <= 1_924_992_000_000:  # Unix ms
            return datetime.fromtimestamp(v / 1000.0, tz=timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
        if 536_457_600 <= v <= 946_684_800:  # Apple CoreData epoch 2018..2030
            return datetime.fromtimestamp(v + 978307200, tz=timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
    except (OSError, OverflowError, ValueError):
        pass
    return None


def _decode_record_payload(buf: bytes, off: int, max_len: int) -> list[str] | None:
    """Decode a SQLite record format (header_size + serial_types + values) into clean strings."""
    end_limit = min(len(buf), off + max_len)
    if off >= end_limit:
        return None
    hdr_sz, pos = _read_varint(buf, off)
    if hdr_sz < 2 or hdr_sz > 256 or off + hdr_sz > end_limit:
        return None
    hdr_end = off + hdr_sz
    stypes: list[int] = []
    while pos < hdr_end and len(stypes) < 32:
        st, pos = _read_varint(buf, pos)
        stypes.append(st)
    if pos != hdr_end or not stypes:
        return None

    vals: list[str] = []
    vpos = hdr_end
    for st in stypes:
        if st == 0 or st in (8, 9):
            continue
        elif st in (1, 2, 3, 4, 5, 6):
            nbytes = (1, 2, 3, 4, 6, 8)[st - 1]
            if vpos + nbytes > end_limit:
                return None
            iv = int.from_bytes(buf[vpos : vpos + nbytes], "big", signed=True)
            vpos += nbytes
            ts = _fmt_plausible_ts(iv)
            if ts:
                vals.append(ts)
            elif abs(iv) > 0:
                vals.append(str(iv))
        elif st == 7:
            if vpos + 8 > end_limit:
                return None
            fv = struct.unpack(">d", buf[vpos : vpos + 8])[0]
            vpos += 8
            if 536_457_600 <= fv <= 946_684_800 or 1_514_764_800 <= fv <= 1_924_992_000:
                ts = _fmt_plausible_ts(int(fv))
                if ts:
                    vals.append(ts)
        elif st >= 13 and st % 2 == 1:
            slen = (st - 13) // 2
            if slen > 2048 or vpos + slen > end_limit:
                return None
            raw_s = buf[vpos : vpos + slen]
            vpos += slen
            txt = " ".join(raw_s.decode("utf-8", errors="ignore").split())
            if txt and not _NOISE.search(txt) and sum(ch in "{}[]\\|`~^$<>=*;" for ch in txt) <= 1:
                vals.append(txt[:180])
        elif st >= 12 and st % 2 == 0:
            blen = (st - 12) // 2
            if vpos + blen > end_limit:
                return None
            vpos += blen
        else:
            return None

    has_text = any(any(c.isalpha() for c in x) and not re.match(r"^\d{4}-\d{2}-\d{2}", x) for x in vals)
    return vals if (has_text and len(vals) >= 1) else None


def _extract_btree_cells(pdata: bytes, limit: int = 30) -> list[str]:
    """Extract structured records from intact or deleted SQLite B-Tree table leaf page (0x0D)."""
    out: list[str] = []
    seen: set[str] = set()
    if len(pdata) < 12 or pdata[0] != 0x0D:
        return out
    freeblock, ncells, cell_start = struct.unpack(">HHH", pdata[1:7])
    psize = len(pdata)

    # 1. Active or orphan cells pointed by cell pointer array
    if 0 < ncells <= (psize - 8) // 2:
        for i in range(ncells):
            ptr = struct.unpack(">H", pdata[8 + i * 2 : 10 + i * 2])[0]
            if 8 <= ptr < psize - 4:
                plen, p1 = _read_varint(pdata, ptr)
                _, p2 = _read_varint(pdata, p1)
                if 2 <= plen <= psize - p2:
                    vals = _decode_record_payload(pdata, p2, plen)
                    if vals:
                        row_s = " | ".join(vals)
                        if row_s not in seen:
                            seen.add(row_s)
                            out.append(row_s[:260])
                            if len(out) >= limit:
                                return out

    # 2. Walk freeblock list for deleted cells inside this leaf page
    fb = freeblock
    visited_fb: set[int] = set()
    while 8 <= fb < psize - 4 and fb not in visited_fb and len(visited_fb) < 64:
        visited_fb.add(fb)
        nxt_fb, fb_sz = struct.unpack(">HH", pdata[fb : fb + 4])
        if fb_sz >= 6:
            for s in _extract_strings(pdata[fb + 4 : min(psize, fb + fb_sz)], limit=6):
                if s not in seen:
                    seen.add(s)
                    out.append(s)
                    if len(out) >= limit:
                        return out
        fb = nxt_fb
    return out


def _is_valid_text(txt: str) -> bool:
    if len(txt) < 10 or _NOISE.search(txt):
        return False
    if sum(ch in "{}[]\\|`~^$<>=*;" for ch in txt) > 1:
        return False
    if not re.search(r"[A-Za-zÀ-ỹ0-9]{4,}", txt):
        return False
    if not (" " in txt or "http" in txt.lower() or "@" in txt or re.search(r"\d{7,}", txt)):
        return False
    if sum(ch.isalnum() or ch in " .,:/@-_'?!()" for ch in txt) < len(txt) * 0.85:
        return False
    return True


def _extract_strings(blob: bytes, limit: int = 80) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for m in _PRINTABLE_UTF8.finditer(blob):
        try:
            txt = m.group(0).decode("utf-8", errors="ignore").strip()
        except Exception:
            continue
        if not _is_valid_text(txt):
            continue
        txt = " ".join(txt.split())[:220]
        if txt not in seen:
            seen.add(txt)
            out.append(txt)
            if len(out) >= limit:
                break
    return out


def _scan_sqlite_db(db_path: Path, max_rows: int = 120) -> list[str]:
    low_n = db_path.name.lower()
    if any(k in low_n for k in ("map_cache", "tile", "font", "shader", "cache_data")):
        return []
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

            # 1. Walk freelist trunk/leaf pages (B-Tree cell decode first, string fallback second)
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
                recs = _extract_btree_cells(pdata, limit=25) or _extract_strings(pdata, limit=25)
                for s in recs:
                    rows.append(f"Freelist p.{pg} | {db_path.name} | {s}")
                    if len(rows) >= max_rows:
                        return rows

            # 2. Scan unallocated slack & freeblocks inside leaf table B-tree pages (0x0D)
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
                # Also walk internal page freeblocks (deleted cells!)
                fb = freeblock_off
                seen_fb: set[int] = set()
                while 8 <= fb < page_size - 4 and fb not in seen_fb and len(seen_fb) < 32:
                    seen_fb.add(fb)
                    nxt_fb, fb_sz = struct.unpack(">HH", pdata[fb : fb + 4])
                    if fb_sz >= 6:
                        for s in _extract_strings(pdata[fb + 4 : min(page_size, fb + fb_sz)], limit=6):
                            rows.append(f"Freeblock p.{pg} | {db_path.name} | {s}")
                            if len(rows) >= max_rows:
                                return rows
                    fb = nxt_fb
    except OSError:
        return rows

    # 3. Scan -wal frames for uncommitted / recently deleted B-Tree records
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
                                recs = _extract_btree_cells(pdata, limit=8) or _extract_strings(pdata, limit=6)
                                for s in recs:
                                    rows.append(f"WAL frame#{frame_idx} (p.{pgno}) | {db_path.name} | {s}")
                                    if len(rows) >= max_rows:
                                        return rows
                                frame_idx += 1
        except OSError:
            pass
    return rows


def export_sqlite_deleted(dest: Path, out: Path) -> int:
    """Recover deleted/uncommitted records from SQLite B-Tree cells, freeblocks, freelist, slack, and WAL files."""
    all_rows: list[str] = []
    seen_db: set[Path] = set()
    for fp in dest.rglob("*"):
        if not fp.is_file() or "_records" in fp.parts:
            continue
        lname = fp.name.lower()
        if lname.endswith(("-wal", "-shm", "-journal")):
            continue
        is_target = any(t in lname for t in _TARGET_DB_NAMES) or lname.endswith((".db", ".sqlite", ".sqlite3", ".sqlitedb"))
        if not is_target:
            continue
        if fp in seen_db:
            continue
        seen_db.add(fp)
        all_rows.extend(_scan_sqlite_db(fp, max_rows=100))
        if len(all_rows) >= 3000:
            break

    if all_rows:
        write_parts(out / "khoi_phuc_sqlite_deleted", "Vị trí trong DB | Tệp SQLite | Nội dung khôi phục (B-Tree/WAL)", all_rows[:3000])
    return len(all_rows[:3000])
