"""Structured records exporter (contacts, call logs, SMS, notifications, browser, device activity, notes)."""
import gzip
import json
import plistlib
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
    if not calls:
        ds = dest / "_aqf/dumpsys.txt"
        if ds.is_file():
            txt = ds.read_text(errors="replace")
            m_sec = re.search(r"DUMP OF SERVICE telecom:(.*?)(?:DUMP OF SERVICE |\Z)", txt, re.S)
            if m_sec:
                for ln in m_sec[1].splitlines():
                    m_call = re.search(r"Call\{.*?handle=tel:([^,\s]+).*?state=([^,\s}]+)", ln)
                    if m_call:
                        calls.append(f"Gần đây | {m_call[1]} | {m_call[2]} | 0")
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


def _latlng_str(v) -> str:
    if isinstance(v, str):
        m = re.findall(r"[-+]?\d+\.\d+", v)
        if len(m) >= 2:
            return f"{float(m[0]):.6f}, {float(m[1]):.6f}"
    return ""


def _fb_str(v: str | None) -> str:
    if not v:
        return ""
    try:
        return v.encode("latin1").decode("utf-8")
    except (UnicodeEncodeError, UnicodeDecodeError):
        return v


def _parse_google_json(jp: Path, g_locs: list[str], g_acts: list[str], fb_threads: list[tuple[str, list[str]]]) -> None:
    try:
        data = json.loads(jp.read_text(encoding="utf-8", errors="replace"))
    except (OSError, ValueError):
        return
    if isinstance(data, list):
        for item in data:
            if isinstance(item, dict) and "title" in item and "time" in item:
                t_act = str(item.get("time", ""))[:19].replace("T", " ")
                hdr = str(item.get("header") or jp.parent.name or "Google")
                title = " ".join(str(item.get("title", "")).split())
                url = str(item.get("titleUrl") or "")
                g_acts.append(f"{t_act} | {hdr} | {title} | {url}")
        return
    if not isinstance(data, dict):
        return
    # Facebook / Messenger Download JSON (participants + messages)
    if isinstance(data.get("messages"), list) and isinstance(data.get("participants"), list):
        title = _fb_str(data.get("title")) or ", ".join(_fb_str(x.get("name")) for x in data["participants"] if isinstance(x, dict)) or jp.parent.name
        lines = []
        for m in sorted(data["messages"], key=lambda x: x.get("timestamp_ms", 0)):
            if not isinstance(m, dict):
                continue
            ts = vn_time((m.get("timestamp_ms") or 0) / 1000)
            sender = _fb_str(m.get("sender_name")) or "?"
            parts = []
            if m.get("content"):
                parts.append(" ".join(_fb_str(m["content"]).split()))
            for k, lbl in (("photos", "[Ảnh]"), ("videos", "[Video]"), ("audio_files", "[Ghi âm]"), ("files", "[Tệp]")):
                if m.get(k):
                    parts.append(f"{lbl}({len(m[k])})")
            if m.get("share") and isinstance(m["share"], dict) and m["share"].get("link"):
                parts.append(str(m["share"]["link"]))
            body = " ".join(parts).strip() or "[Tin trống]"
            lines.append(f"{ts} | {sender} | {title} | {body}")
        if lines:
            fb_threads.append((title, lines))
        return
    for seg in data.get("semanticSegments") or []:
        if not isinstance(seg, dict):
            continue
        t0 = str(seg.get("startTime", ""))[:19].replace("T", " ")
        visit = seg.get("visit") or {}
        cand = visit.get("topCandidate") or {}
        ll = _latlng_str((cand.get("placeLocation") or {}).get("latLng"))
        if ll:
            g_locs.append(f"{t0} | {ll} | Điểm dừng ({cand.get('semanticType', '')}) | {jp.name}")
        act = seg.get("activity") or {}
        if act:
            s_ll = _latlng_str((act.get("start") or {}).get("latLng"))
            e_ll = _latlng_str((act.get("end") or {}).get("latLng"))
            kind = (act.get("topCandidate") or {}).get("type", "Di chuyển")
            if s_ll:
                g_locs.append(f"{t0} | {s_ll} -> {e_ll or '?'} | {kind} | {jp.name}")
        for pt in seg.get("timelinePath") or []:
            ll = _latlng_str(pt.get("point"))
            if ll:
                t_pt = str(pt.get("time", t0))[:19].replace("T", " ")
                g_locs.append(f"{t_pt} | {ll} | Tuyến đường | {jp.name}")
    for loc in data.get("locations") or []:
        if isinstance(loc, dict) and "latitudeE7" in loc and "longitudeE7" in loc:
            t_loc = str(loc.get("timestamp", ""))[:19].replace("T", " ")
            g_locs.append(f"{t_loc} | {loc['latitudeE7']/1e7:.6f}, {loc['longitudeE7']/1e7:.6f} | Takeout Records | {jp.name}")
    for obj in data.get("timelineObjects") or []:
        if not isinstance(obj, dict):
            continue
        pv = obj.get("placeVisit") or {}
        loc = pv.get("location") or {}
        if "latitudeE7" in loc and "longitudeE7" in loc:
            t_pv = str((pv.get("duration") or {}).get("startTimestamp", ""))[:19].replace("T", " ")
            g_locs.append(f"{t_pv} | {loc['latitudeE7']/1e7:.6f}, {loc['longitudeE7']/1e7:.6f} | {loc.get('name') or loc.get('address') or 'Địa điểm'} | {jp.name}")
    geo = data.get("geoDataExif") or data.get("geoData") or {}
    if isinstance(geo, dict) and (geo.get("latitude") or geo.get("longitude")):
        ts = (data.get("photoTakenTime") or {}).get("timestamp")
        t_str = vn_time(int(ts)) if ts and str(ts).isdigit() else str((data.get("photoTakenTime") or {}).get("formatted", ""))
        g_locs.append(f"{t_str} | {float(geo['latitude']):.6f}, {float(geo['longitude']):.6f} | Ảnh: {data.get('title', jp.stem)} | {jp.name}")


def _export_locations(dest: Path, out: Path) -> int:
    locs, g_locs, g_acts, fb_threads = [], [], [], []
    ds = dest / "_aqf/dumpsys.txt"
    if ds.is_file():
        for m in re.finditer(r"Location\[(\w+)\s+([-+]?\d+\.\d+),([-+]?\d+\.\d+)\b", ds.read_text(errors="replace")):
            locs.append(f"Gần nhất | {m[2]}, {m[3]} | Android ({m[1]}) | dumpsys location")
    for wp in (dest / "_ios_files/SystemConfigurationDomain/com.apple.wifi.known-networks.plist",
               dest / "_ios_files/SystemConfigurationDomain/com.apple.wifi.plist"):
        if wp.is_file():
            try:
                pl = plistlib.loads(wp.read_bytes())
                for v in (pl.values() if isinstance(pl, dict) else []):
                    if isinstance(v, dict) and (ssid := v.get("SSID_STR") or v.get("SSID")):
                        if isinstance(ssid, bytes):
                            ssid = ssid.decode("utf-8", "replace")
                        dt = v.get("lastJoined") or v.get("AddedAt") or ""
                        locs.append(f"{dt} | - | iOS Wi-Fi | {ssid}")
            except Exception:
                pass
    skip = {"_ios_files", "_ios_backup", "_chat", "_records", "_aqf", "_ios_crash", "_disk_files"}
    for jp in dest.rglob("*.json"):
        if any(part in skip for part in jp.relative_to(dest).parts):
            continue
        _parse_google_json(jp, g_locs, g_acts, fb_threads)
    n = 0
    if locs:
        write_parts(out / "vi_tri", "Thời gian | Tọa độ | Nguồn | Chi tiết", locs)
        n += len(locs)
    if g_locs:
        write_parts(out / "vi_tri_google", "Thời gian | Tọa độ | Chi tiết | Tệp nguồn", g_locs)
        n += len(g_locs)
    if g_acts:
        g_acts.sort(reverse=True)
        write_parts(out / "lich_su_tim_kiem", "Thời gian | Dịch vụ | Nội dung | URL", g_acts)
        n += len(g_acts)
    if fb_threads:
        msg_dir = dest / "_chat/messenger"
        msg_dir.mkdir(parents=True, exist_ok=True)
        for idx, (title, lines) in enumerate(fb_threads, 1):
            write_parts(msg_dir / f"messenger_{safe_name(title)}_{idx}", "Thời gian | Từ | Tới | Nội dung", lines)
            n += len(lines)
    return n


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
        _export_locations,
    ):
        try:
            total += fn(dest, out)
        except Exception as e:  # noqa: BLE001
            print(f"{fn.__name__} lỗi: {e}")
    return total
