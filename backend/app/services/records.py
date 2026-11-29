"""Structured records exporter (contacts, call logs, SMS, notifications, browser, device activity, notes)."""
import gzip
import re
import shutil
import sqlite3
import zipfile
from contextlib import closing
from pathlib import Path

from .common import APPLE_EPOCH, ro_sqlite, safe_name, vn_time, write_parts


def _export_contacts(dest: Path, out: Path) -> int:
    rows = []
    ab = dest / "_ios_files/HomeDomain/Library/AddressBook/AddressBook.sqlitedb"
    if ab.is_file():
        with closing(ro_sqlite(ab)) as a:
            people: dict = {}
            for pid, first, last, org, prop, val in a.execute(
                "SELECT p.ROWID, p.First, p.Last, p.Organization, v.property, v.value FROM ABPerson p "
                "LEFT JOIN ABMultiValue v ON v.record_id = p.ROWID"
            ):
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
    return len(rows)


def _export_calls(dest: Path, out: Path) -> int:
    calls = []
    cl = dest / "_aqf/call_log.txt"
    if cl.is_file():
        kind = {"1": "gọi đến", "2": "gọi đi", "3": "nhỡ", "4": "thư thoại", "5": "từ chối", "6": "chặn"}
        for m in re.finditer(r"date=(\d+), number=(.*?), type=(\d+), duration=(\d+), name=(.*)", cl.read_text(errors="replace")):
            nm = m[5].strip()
            who_ = f"{nm} ({m[2]})" if nm and nm != "NULL" else m[2]
            calls.append(f"{vn_time(int(m[1]) / 1000)} | {who_} | {kind.get(m[3], m[3])} | {m[4]}")
    ch = dest / "_ios_files/HomeDomain/Library/CallHistoryDB/CallHistory.storedata"
    if ch.is_file():
        try:
            with closing(ro_sqlite(ch)) as c:
                for zdate, zaddr, zorig, zdur, zname in c.execute(
                    "SELECT ZDATE, ZADDRESS, ZORIGINATED, ZDURATION, ZNAME FROM ZCALLRECORD ORDER BY ZDATE DESC"
                ):
                    direction = "gọi đi" if zorig == 1 else "gọi đến"
                    who_ = f"{zname} ({zaddr})" if zname else (zaddr or "?")
                    calls.append(f"{vn_time((zdate or 0) + APPLE_EPOCH)} | {who_} | {direction} | {int(zdur or 0)}")
        except sqlite3.Error:
            pass
    if calls:
        write_parts(out / "cuoc_goi", "Thời gian | Số | Hướng | Thời lượng", calls)
    return len(calls)


def _export_android_sms(dest: Path, out: Path) -> int:
    sms_file = dest / "_aqf/sms.txt"
    if not sms_file.is_file():
        return 0
    rows = []
    kind = {"1": "nhận", "2": "gửi", "3": "nháp", "4": "chờ gửi", "5": "lỗi", "6": "hàng chờ"}
    for m in re.finditer(
        r"address=(.*?), date=(\d+), type=(\d+), read=(\d+), body=(.*)",
        sms_file.read_text(errors="replace"),
    ):
        body = " ".join(m[5].split())
        rows.append(f"{vn_time(int(m[2]) / 1000)} | {m[1].strip()} | {kind.get(m[3], m[3])} | {body}")
    if rows:
        write_parts(out / "tin_nhan_sms", "Thời gian | Số | Hướng | Nội dung", rows)
    return len(rows)


def _export_android_notifications(dest: Path, out: Path) -> int:
    nf = dest / "_aqf/notifications.txt"
    if not nf.is_file():
        return 0
    text = nf.read_text(errors="replace")
    rows = []
    for block in re.split(r"(?=NotificationRecord\()", text):
        if not block.startswith("NotificationRecord("):
            continue
        pkg_m = re.search(r"pkg=([^\s)]+)", block)
        title_m = re.search(r"android\.title=String \((.*?)\)", block)
        body_m = re.search(r"android\.text=String \((.*?)\)", block)
        big_m = re.search(r"android\.bigText=String \((.*?)\)", block)
        time_m = re.search(r"postTime=(\d+)", block)
        title = (title_m[1] if title_m else "").strip()
        body = (big_m[1] if big_m else (body_m[1] if body_m else "")).strip()
        if not (title or body):
            continue
        ts = vn_time(int(time_m[1]) / 1000) if time_m else ""
        pkg = pkg_m[1] if pkg_m else "?"
        rows.append(f"{ts} | {pkg} | {' '.join(title.split())} | {' '.join(body.split())}")
    if rows:
        write_parts(out / "thong_bao", "Thời gian | Ứng dụng | Tiêu đề | Nội dung", rows)
    return len(rows)


def _export_android_system_summary(dest: Path, out: Path) -> int:
    """Trích xuất Wi-Fi, Bluetooth, Accounts từ dumpsys.txt và bugreport.zip (chỉ đọc)."""
    lines: list[str] = []
    ds = dest / "_aqf/dumpsys.txt"
    ds_text = ds.read_text(errors="replace") if ds.is_file() else ""
    bz = dest / "_aqf/bugreport.zip"
    if not ds_text and bz.is_file():
        try:
            with zipfile.ZipFile(bz) as zf:
                for name in zf.namelist():
                    if name.startswith("bugreport-") and name.endswith(".txt"):
                        ds_text = zf.read(name).decode("utf-8", "replace")
                        break
        except (OSError, zipfile.BadZipFile):
            pass
    if ds_text:
        for ssid in sorted(set(re.findall(r'SSID:\s*"([^"]+)"', ds_text))):
            lines.append(f"Wi-Fi | {ssid}")
        for acc in sorted(set(re.findall(r"Account \{name=([^,]+), type=([^}]+)\}", ds_text))):
            lines.append(f"Tài khoản | {acc[1]}: {acc[0]}")
        for bt in sorted(set(re.findall(r"Bonded devices:\s*\n((?:\s+.*\n){1,20})", ds_text))):
            for row in bt.splitlines():
                if row.strip():
                    lines.append(f"Bluetooth | {row.strip()}")
    if lines:
        write_parts(out / "he_thong_android", "Loại | Giá trị", lines)
    return len(lines)


def _export_ios_notes(dest: Path, out: Path) -> int:
    ns = dest / "_ios_files/AppDomainGroup-group.com.apple.notes/NoteStore.sqlite"
    if not ns.is_file():
        return 0
    n = 0
    with closing(ro_sqlite(ns)) as c:
        notes_dir = out / "ghi_chu"
        for pk, title, mod, data in c.execute(
            "SELECT o.Z_PK, o.ZTITLE1, o.ZMODIFICATIONDATE1, d.ZDATA FROM ZICCLOUDSYNCINGOBJECT o "
            "JOIN ZICNOTEDATA d ON d.ZNOTE = o.Z_PK WHERE d.ZDATA IS NOT NULL AND COALESCE(o.ZISPASSWORDPROTECTED, 0) = 0"
        ):
            try:
                raw = gzip.decompress(data) if data[:2] == b"\x1f\x8b" else data
            except OSError:
                continue
            txt = max(re.findall(rb"[^\x00-\x08\x0e-\x1f]{2,}", raw), key=len, default=b"").decode("utf-8", "replace")
            notes_dir.mkdir(exist_ok=True)
            (notes_dir / f"ghi_chu_{pk}_{safe_name(title or 'Không tên')}.txt").write_text(
                f"{title or ''}\nSửa lần cuối: {vn_time((mod or 0) + APPLE_EPOCH)}\n\n{txt.strip()}\n",
                encoding="utf-8",
            )
            n += 1
    return n


def _export_ios_safari(dest: Path, out: Path) -> int:
    db_path = dest / "_ios_files/HomeDomain/Library/Safari/History.db"
    if not db_path.is_file():
        return 0
    rows = []
    try:
        with closing(ro_sqlite(db_path)) as c:
            for visit_time, url, title in c.execute(
                "SELECT v.visit_time, i.url, v.title FROM history_visits v "
                "JOIN history_items i ON i.id = v.history_item ORDER BY v.visit_time DESC LIMIT 10000"
            ):
                rows.append(f"{vn_time((visit_time or 0) + APPLE_EPOCH)} | {title or ''} | {url or ''}")
    except sqlite3.Error:
        return 0
    if rows:
        write_parts(out / "trinh_duyet_safari", "Thời gian | Tiêu đề | URL", rows)
    return len(rows)


def _export_ios_knowledgec(dest: Path, out: Path) -> int:
    db_path = dest / "_ios_files/HomeDomain/Library/CoreDuet/Knowledge/knowledgeC.db"
    if not db_path.is_file():
        return 0
    rows = []
    try:
        with closing(ro_sqlite(db_path)) as c:
            for start_ts, end_ts, stream, val in c.execute(
                "SELECT ZSTARTDATE, ZENDDATE, ZSTREAMNAME, ZVALUESTRING FROM ZOBJECT "
                "WHERE ZSTREAMNAME IN ('/app/usage', '/app/inFocus', '/device/isLocked', '/device/isPluggedIn') "
                "ORDER BY ZSTARTDATE DESC LIMIT 10000"
            ):
                rows.append(
                    f"{vn_time((start_ts or 0) + APPLE_EPOCH)} -> {vn_time((end_ts or 0) + APPLE_EPOCH)} | "
                    f"{stream} | {val or ''}"
                )
    except sqlite3.Error:
        return 0
    if rows:
        write_parts(out / "lich_su_dung_may_ios", "Khoảng thời gian | Sự kiện | Giá trị", rows)
    return len(rows)


def export_records(dest: Path) -> int:
    """Xuất toàn bộ bản ghi cấu trúc (danh bạ, cuộc gọi, SMS, thông báo, hệ thống, Safari, KnowledgeC, ghi chú)."""
    out = dest / "_records"
    if out.exists():
        shutil.rmtree(out)
    out.mkdir()
    total = 0
    for fn in (
        _export_contacts,
        _export_calls,
        _export_android_sms,
        _export_android_notifications,
        _export_android_system_summary,
        _export_ios_notes,
        _export_ios_safari,
        _export_ios_knowledgec,
    ):
        try:
            total += fn(dest, out)
        except Exception as e:  # noqa: BLE001
            print(f"{fn.__name__} lỗi: {e}")
    return total
