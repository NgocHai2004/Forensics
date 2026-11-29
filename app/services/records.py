"""Structured records exporter (contacts, call logs, notes) for iOS and Android."""
import gzip
import re
import shutil
from contextlib import closing
from pathlib import Path

from .common import APPLE_EPOCH, ro_sqlite, safe_name, vn_time, write_parts


def export_records(dest: Path) -> int:
    """Danh bạ (iOS AddressBook / Android contacts.txt), cuộc gọi (Android call_log.txt), ghi chú (iOS Notes)
    -> _records/danh_ba.txt, cuoc_goi.txt, ghi_chu/*.txt (định dạng mà trang vụ án đã đọc được)."""
    out = dest / "_records"
    if out.exists():
        shutil.rmtree(out)
    out.mkdir()
    n = 0
    rows = []
    ab = dest / "_ios_files/HomeDomain/Library/AddressBook/AddressBook.sqlitedb"
    if ab.is_file():
        with closing(ro_sqlite(ab)) as a:
            people: dict = {}
            for pid, first, last, org, prop, val in a.execute(
                    "SELECT p.ROWID, p.First, p.Last, p.Organization, v.property, v.value FROM ABPerson p "
                    "LEFT JOIN ABMultiValue v ON v.record_id = p.ROWID"):
                e = people.setdefault(pid, [" ".join(x for x in (last, first) if x) or org or "?", [], []])
                if prop == 3 and val:
                    e[1].append(val)
                elif prop == 4 and val:
                    e[2].append(val)
            rows += [f"{nm} | {', '.join(ph)} | {', '.join(em)}" for nm, ph, em in people.values()]
    aqf = dest / "_aqf/contacts.txt"
    if aqf.is_file():
        for m in re.finditer(r"display_name=(.*?), number=(.*)", aqf.read_text(errors="replace")):
            rows.append(f"{m[1].strip()} | {m[2].strip()} | ")
    if rows:
        write_parts(out / "danh_ba", "Tên | Số điện thoại | Email", rows)
        n += len(rows)
    calls = []
    cl = dest / "_aqf/call_log.txt"
    if cl.is_file():
        kind = {"1": "gọi đến", "2": "gọi đi", "3": "nhỡ", "4": "thư thoại", "5": "từ chối", "6": "chặn"}
        for m in re.finditer(r"date=(\d+), number=(.*?), type=(\d+), duration=(\d+), name=(.*)", cl.read_text(errors="replace")):
            nm = m[5].strip()
            who_ = f"{nm} ({m[2]})" if nm and nm != "NULL" else m[2]
            calls.append(f"{vn_time(int(m[1]) / 1000)} | {who_} | {kind.get(m[3], m[3])} | {m[4]}")
    if calls:
        write_parts(out / "cuoc_goi", "Thời gian | Số | Hướng | Thời lượng", calls)
        n += len(calls)
    ns = dest / "_ios_files/AppDomainGroup-group.com.apple.notes/NoteStore.sqlite"
    if ns.is_file():
        with closing(ro_sqlite(ns)) as c:
            notes_dir = out / "ghi_chu"
            for pk, title, mod, data in c.execute(
                    "SELECT o.Z_PK, o.ZTITLE1, o.ZMODIFICATIONDATE1, d.ZDATA FROM ZICCLOUDSYNCINGOBJECT o "
                    "JOIN ZICNOTEDATA d ON d.ZNOTE = o.Z_PK WHERE d.ZDATA IS NOT NULL AND COALESCE(o.ZISPASSWORDPROTECTED, 0) = 0"):
                try:
                    raw = gzip.decompress(data) if data[:2] == b"\x1f\x8b" else data
                except OSError:
                    continue
                txt = max(re.findall(rb"[^\x00-\x08\x0e-\x1f]{2,}", raw), key=len, default=b"").decode("utf-8", "replace")
                notes_dir.mkdir(exist_ok=True)
                (notes_dir / f"ghi_chu_{pk}_{safe_name(title or 'Không tên')}.txt").write_text(
                    f"{title or ''}\nSửa lần cuối: {vn_time((mod or 0) + APPLE_EPOCH)}\n\n{txt.strip()}\n", encoding="utf-8")
                n += 1
    return n
