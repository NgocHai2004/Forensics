"""Structured records exporter (contacts, call logs, SMS, notifications, browser, device activity, notes)."""
import gzip
import json
import plistlib
import re
import shutil
import sqlite3
import time
import zipfile
from contextlib import closing
from pathlib import Path

from . import app_parsers, extended_artifacts, recovery_extras, sqlite_recovery, email_parser, cdr_parser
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
    seen_c: set[str] = set()
    aqf = dest / "_aqf/contacts.txt"
    if aqf.is_file():
        for m in re.finditer(r"display_name=(.*?), number=(.*)", aqf.read_text(errors="replace")):
            line = f"{m[1].strip()} | {m[2].strip()} | "
            if line not in seen_c:
                seen_c.add(line)
                rows.append(line)
    aqf_full = dest / "_aqf/contacts_full.txt"
    if aqf_full.is_file():
        by_name: dict[str, list[set[str]]] = {}
        for m in re.finditer(r"display_name=(.*?), mimetype=(.*?), data1=(.*)", aqf_full.read_text(errors="replace")):
            nm, mime, val = m[1].strip(), m[2].strip(), m[3].strip()
            if not val or val == "NULL":
                continue
            entry = by_name.setdefault(nm or "?", [set(), set()])
            if "phone" in mime:
                entry[0].add(val)
            elif "email" in mime:
                entry[1].add(val)
        for nm, (phs, ems) in by_name.items():
            if phs or ems:
                line = f"{nm} | {', '.join(sorted(phs))} | {', '.join(sorted(ems))}"
                if line not in seen_c:
                    seen_c.add(line)
                    rows.append(line)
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


def _export_ios_chrome_and_maps(dest: Path, out: Path) -> int:
    total = 0
    chrome_db = dest / "_ios_files/AppDomain-com.google.chrome.ios/Library/Application Support/Google/Chrome/Default/History"
    if chrome_db.is_file():
        c_rows = []
        try:
            with closing(ro_sqlite(chrome_db)) as c:
                for lvt, title, url in c.execute(
                    "SELECT last_visit_time, title, url FROM urls ORDER BY last_visit_time DESC LIMIT 10000"
                ):
                    ts = vn_time((lvt / 1_000_000) - 11644473600) if lvt else ""
                    c_rows.append(f"{ts} | {(title or '').replace('|', '/')} | {url or ''}")
        except sqlite3.Error:
            pass
        if c_rows:
            write_parts(out / "trinh_duyet_chrome_ios", "Thời gian | Tiêu đề | URL", c_rows)
            total += len(c_rows)

    m_rows: list[str] = []
    seen_m: set[str] = set()
    ios_root = dest / "_ios_files"
    if ios_root.is_dir():
        for dom in ("AppDomain-com.google.Maps", "AppDomainGroup-group.com.google.Maps", "HomeDomain/Library/Maps"):
            dp = ios_root / dom
            if not dp.is_dir():
                continue
            for pf in dp.rglob("*.plist"):
                try:
                    raw = plistlib.loads(pf.read_bytes())
                except Exception:
                    continue
                txt = str(raw)
                for m in re.finditer(r"([-+]?\d{1,2}\.\d{4,})[,\s]+([-+]?\d{1,3}\.\d{4,})", txt):
                    coord = f"{m[1]}, {m[2]}"
                    if coord not in seen_m:
                        seen_m.add(coord)
                        m_rows.append(f"- | {coord} | iOS Maps ({pf.name}) | {dom}")
        for mdb in (
            ios_root / "AppDomainGroup-group.com.apple.Maps/Maps/MapsSync_0.0.1",
            ios_root / "AppDomainGroup-group.com.apple.Maps/Maps/MapsSync_0.0.1_deviceLocalCache.db",
        ):
            if not mdb.is_file():
                continue
            try:
                with closing(ro_sqlite(mdb)) as c:
                    cols = {r[1] for r in c.execute("PRAGMA table_info(ZHISTORYITEM)")}
                    if cols:
                        q_col = "ZQUERY" if "ZQUERY" in cols else "NULL"
                        t_col = "COALESCE(ZMODIFICATIONTIME, ZCREATETIME)" if "ZMODIFICATIONTIME" in cols else "ZCREATETIME"
                        for ct, qry, lat, lon in c.execute(
                            f"SELECT {t_col}, {q_col}, ZLATITUDE, ZLONGITUDE FROM ZHISTORYITEM ORDER BY {t_col} DESC LIMIT 2000"
                        ):
                            ts = vn_time(APPLE_EPOCH + float(ct)) if ct else "-"
                            qtxt = str(qry or "").strip()
                            if lat is not None and lon is not None and (lat != 0 or lon != 0):
                                coord = f"{lat}, {lon}"
                                key = (coord, qtxt.lower())
                                if key not in seen_m:
                                    seen_m.add(key)
                                    m_rows.append(f"{ts} | {coord} | Apple Maps | {(qtxt or 'Lịch sử vị trí Apple Maps').replace('|', '/')}")
                            elif qtxt:
                                coord = _fwd_geocode(qtxt)
                                if coord:
                                    key = (coord, qtxt.lower())
                                    if key not in seen_m:
                                        seen_m.add(key)
                                        m_rows.append(f"{ts} | {coord} | Apple Maps (Tìm kiếm) | {qtxt.replace('|', '/')}")
                    fcols = {r[1] for r in c.execute("PRAGMA table_info(ZFAVORITEITEM)")}
                    if {"ZLATITUDE", "ZLONGITUDE"}.issubset(fcols):
                        n_col = "ZCUSTOMNAME" if "ZCUSTOMNAME" in fcols else "NULL"
                        for nm, lat, lon in c.execute(f"SELECT {n_col}, ZLATITUDE, ZLONGITUDE FROM ZFAVORITEITEM"):
                            if lat is not None and lon is not None and (lat != 0 or lon != 0):
                                coord = f"{lat}, {lon}"
                                lbl = str(nm or "Địa điểm đã lưu").strip()
                                key = (coord, lbl.lower())
                                if key not in seen_m:
                                    seen_m.add(key)
                                    m_rows.append(f"- | {coord} | Apple Maps (Đã lưu) | {lbl.replace('|', '/')}")
            except sqlite3.Error:
                pass
    if m_rows:
        write_parts(out / "vi_tri_ios_maps", "Thời gian | Tọa độ | Nguồn | Chi tiết", m_rows)
        total += len(m_rows)
    return total


def _export_ios_calendar_and_alarms(dest: Path, out: Path) -> int:
    total = 0
    cal_db = dest / "_ios_files/HomeDomain/Library/Calendar/Calendar.sqlitedb"
    if cal_db.is_file():
        c_rows = []
        try:
            with closing(ro_sqlite(cal_db)) as c:
                for start_d, summary, desc, loc in c.execute(
                    "SELECT c.start_date, c.summary, c.description, l.title "
                    "FROM CalendarItem c LEFT JOIN Location l ON l.ROWID = c.location_id "
                    "ORDER BY c.start_date DESC LIMIT 5000"
                ):
                    ts = vn_time((start_d or 0) + APPLE_EPOCH) if start_d else ""
                    if summary:
                        yr = int(ts[:4]) if len(ts) >= 4 and ts[:4].isdigit() else 0
                        if yr > time.localtime().tm_year + 1 and not desc and not loc:
                            continue
                        c_rows.append(f"{ts} | {str(summary).replace('|', '/')} | {str(loc or '').replace('|', '/')} | {str(desc or '')[:200].replace('|', '/')}")
        except sqlite3.Error:
            pass
        if c_rows:
            write_parts(out / "lich_su_kien_ios", "Thời gian | Sự kiện | Địa điểm | Mô tả", c_rows)
            total += len(c_rows)

    a_rows = []
    ios_root = dest / "_ios_files"
    if ios_root.is_dir():
        for pf in (
            ios_root / "HomeDomain/Library/Preferences/com.apple.mobiletimerd.plist",
            ios_root / "HomeDomain/Library/Preferences/com.apple.mobiletimer.plist",
        ):
            if not pf.is_file():
                continue
            try:
                pl = plistlib.loads(pf.read_bytes())
            except Exception:
                continue
            alarms = pl.get("MTAlarms") or pl.get("Alarms") or []
            if isinstance(alarms, dict):
                alarms = list(alarms.values())
            for al in alarms if isinstance(alarms, list) else []:
                if not isinstance(al, dict):
                    continue
                inner = al.get("MTAlarm") if isinstance(al.get("MTAlarm"), dict) else al
                hr = inner.get("MTAlarmHour") if "MTAlarmHour" in inner else inner.get("hour")
                mn = inner.get("MTAlarmMinute") if "MTAlarmMinute" in inner else inner.get("minute")
                title = inner.get("MTAlarmTitle") or inner.get("title") or "Báo thức"
                enabled = inner.get("MTAlarmEnabled") if "MTAlarmEnabled" in inner else inner.get("enabled", True)
                if hr is not None and mn is not None:
                    a_rows.append(f"{int(hr):02d}:{int(mn):02d} | {'Bật' if enabled else 'Tắt'} | iOS Clock ({pf.name}) | {str(title).replace('|', '/')}")
    if a_rows:
        write_parts(out / "bao_thuc_ios", "Thời gian | Loại | Ứng dụng | Chi tiết", a_rows)
        total += len(a_rows)
    return total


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


def _tg_text(val) -> str:
    if isinstance(val, str):
        return " ".join(val.split())
    if isinstance(val, list):
        parts = []
        for item in val:
            if isinstance(item, str):
                parts.append(item)
            elif isinstance(item, dict) and item.get("text"):
                parts.append(str(item["text"]))
        return " ".join("".join(parts).split())
    return ""


def _parse_tg_chat(chat: dict, owner_from_id: str, fallback: str, tg_threads: list[tuple[str, list[str]]], base_dir: Path | None = None) -> None:
    msgs = chat.get("messages")
    if not isinstance(msgs, list) or not msgs:
        return
    title = str(chat.get("name") or fallback or f"chat_{chat.get('id', '')}").replace("|", "/").strip() or "Telegram"
    lines = []
    for m in msgs:
        if not isinstance(m, dict):
            continue
        if m.get("type") not in (None, "message"):
            continue
        du = str(m.get("date_unixtime") or "")
        ts = vn_time(int(du)) if du.isdigit() else str(m.get("date", ""))[:19].replace("T", " ")
        if not ts:
            continue
        from_id = str(m.get("from_id") or "")
        who = "Chủ máy" if (owner_from_id and from_id == owner_from_id) else str(m.get("from") or title or "?").replace("|", "/").strip()
        parts = []
        txt = _tg_text(m.get("text"))
        if txt:
            parts.append(txt)
        mtype = str(m.get("media_type") or "")
        rel_media = m.get("photo") or m.get("file") or ""
        ref_tag = ""
        if rel_media and base_dir is not None:
            cand = base_dir / str(rel_media)
            if cand.is_file():
                ref_tag = f" ⟦{cand}⟧"
        if m.get("photo"):
            parts.append(f"[Ảnh]{ref_tag}")
        elif mtype == "voice_message":
            parts.append(f"[Tin nhắn thoại]{ref_tag}")
        elif mtype in ("video_file", "video_message"):
            parts.append(f"[Video]{ref_tag}")
        elif mtype == "sticker":
            parts.append(f"[Sticker {m.get('sticker_emoji', '')}]".strip() + ref_tag)
        elif m.get("file"):
            parts.append(f"[Tệp: {Path(str(m['file'])).name}]{ref_tag}")
        body = " ".join(parts).replace("|", "/").strip() or "[Tin trống]"
        lines.append(f"{ts} | {who} | {title} | {body}")
    if lines:
        tg_threads.append((title, lines))


def _parse_google_json(jp: Path, g_locs: list[str], g_acts: list[str], fb_threads: list[tuple[str, list[str]]], tg_threads: list[tuple[str, list[str]]] | None = None, tg_contacts: list[str] | None = None) -> None:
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
    # Telegram Desktop Export JSON (chats.list or single chat messages)
    if tg_threads is not None:
        pi = data.get("personal_information") or {}
        owner_id = f"user{pi['user_id']}" if isinstance(pi, dict) and pi.get("user_id") else ""
        chats_list = (data.get("chats") or {}).get("list") if isinstance(data.get("chats"), dict) else None
        if tg_contacts is not None and isinstance((data.get("contacts") or {}).get("list"), list):
            for c in data["contacts"]["list"]:
                if isinstance(c, dict):
                    nm = f"{c.get('first_name') or ''} {c.get('last_name') or ''}".replace("|", "/").strip()
                    ph = str(c.get("phone_number") or "-").replace("|", "/").strip()
                    if nm or ph != "-":
                        tg_contacts.append(f"{nm or ph} | {ph} | Telegram Export")
        if isinstance(chats_list, list):
            for ch in chats_list:
                if isinstance(ch, dict):
                    _parse_tg_chat(ch, owner_id, jp.parent.name, tg_threads, jp.parent)
            return
        if isinstance(data.get("messages"), list) and ("name" in data or "id" in data):
            _parse_tg_chat(data, owner_id, jp.parent.name, tg_threads, jp.parent)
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
    locs, g_locs, g_acts, fb_threads, tg_threads, tg_contacts = [], [], [], [], [], []
    seen_locs: set[str] = set()
    for loc_src in (dest / "_aqf/location.txt", dest / "_aqf/dumpsys.txt"):
        if loc_src.is_file():
            # máy để ngôn ngữ Việt ghi "Location[network 20,984011,105,741490 ..." (dấu phẩy thập phân)
            for m in re.finditer(r"Location\[(\w+)\s+([-+]?\d+[.,]\d+),([-+]?\d+[.,]\d+)\b", loc_src.read_text(errors="replace")):
                lat, lon = m[2].replace(",", "."), m[3].replace(",", ".")
                line = f"Gần nhất | {lat}, {lon} | Android ({m[1]}) | {loc_src.name}"
                if f"{lat},{lon}" not in seen_locs:
                    seen_locs.add(f"{lat},{lon}")
                    locs.append(line)
    mi = dest / "_aqf/media_images.txt"
    if mi.is_file():
        for m in re.finditer(r"_display_name=(.*?), _data=(.*?), date_taken=(.*?), latitude=(.*?), longitude=(.*?), size=", mi.read_text(errors="replace")):
            lat, lon = m[4].strip(), m[5].strip()
            if lat in ("NULL", "", "0", "0.0") or lon in ("NULL", "", "0", "0.0"):
                continue
            dt = vn_time(int(m[3]) / 1000) if m[3].strip().isdigit() else m[3].strip()
            locs.append(f"{dt} | {lat}, {lon} | Ảnh MediaStore | {m[1].strip()} ({m[2].strip()})")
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
        _parse_google_json(jp, g_locs, g_acts, fb_threads, tg_threads, tg_contacts)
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
    if tg_threads:
        tg_dir = dest / "_chat/telegram"
        tg_dir.mkdir(parents=True, exist_ok=True)
        for idx, (title, lines) in enumerate(tg_threads, 1):
            write_parts(tg_dir / f"telegram_{safe_name(title)}_{idx}", "Thời gian | Từ | Tới | Nội dung", lines)
            n += len(lines)
    if tg_contacts:
        write_parts(out / "danh_ba_telegram", "Tên | Số điện thoại | Nguồn", tg_contacts)
        n += len(tg_contacts)
    return n



def _export_android_alarms(dest: Path, out: Path) -> int:
    src_p = dest / "_aqf/alarm.txt"
    if not src_p.is_file():
        src_p = dest / "_aqf/dumpsys.txt"
    if not src_p.is_file():
        return 0
    txt = src_p.read_text(errors="replace")
    rows: list[str] = []
    seen: set[str] = set()
    for m in re.finditer(r"AlarmClockInfo\{triggerTime=(\d+)[^}]*PendingIntent\{[^}]*:([^/}]+)/", txt):
        ts = vn_time(int(m[1]) / 1000)
        pkg = m[2].strip()
        line = f"{ts} | Báo thức (AlarmClock) | {pkg} | Đã hẹn giờ"
        if line not in seen:
            seen.add(line)
            rows.append(line)
    for m in re.finditer(r"(?:RTC_WAKEUP|ELAPSED_REALTIME_WAKEUP)[^\n]*?when(?:Elapsed)?=([^\s]+).*?origWhen=(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}|\d+).*?tag=\*?walarm\*?:([^\s\}]+)", txt, re.S):
        ow = m[2].strip()
        ts = vn_time(int(ow) / 1000) if ow.isdigit() and len(ow) >= 12 else ow
        tag = m[3].strip()
        if any(k in tag.lower() for k in ("alarm", "clock", "calendar", "remind", "schedule")):
            line = f"{ts} | Lịch / Báo thức | {tag.split('/')[0]} | {tag[:120]}"
            if line not in seen:
                seen.add(line)
                rows.append(line)
    if rows:
        write_parts(out / "bao_thuc", "Thời gian | Loại | Ứng dụng | Chi tiết", rows)
    return len(rows)


def _export_android_calendar(dest: Path, out: Path) -> int:
    cal = dest / "_aqf/calendar.txt"
    if not cal.is_file():
        return 0
    rows = []
    for m in re.finditer(r"title=(.*?), dtstart=(.*?), dtend=(.*?), eventLocation=(.*?), description=(.*)", cal.read_text(errors="replace")):
        dt = vn_time(int(m[2]) / 1000) if m[2].strip().isdigit() else m[2].strip()
        title = m[1].strip()
        loc = "" if m[4].strip() == "NULL" else m[4].strip()
        desc = "" if m[5].strip() == "NULL" else m[5].strip()[:200]
        if title and title != "NULL":
            rows.append(f"{dt} | {title} | {loc} | {desc}")
    if rows:
        write_parts(out / "lich_su_kien", "Thời gian | Sự kiện | Địa điểm | Mô tả", rows)
    return len(rows)


def _export_android_accounts_network(dest: Path, out: Path) -> int:
    total = 0
    acc = dest / "_aqf/accounts.txt"
    if acc.is_file():
        acc_rows = []
        seen_acc: set[str] = set()
        for m in re.finditer(r"Account \{name=([^,]+), type=([^}]+)\}", acc.read_text(errors="replace")):
            line = f"{m[1].strip()} | {m[2].strip()}"
            if line not in seen_acc:
                seen_acc.add(line)
                acc_rows.append(line)
        if acc_rows:
            write_parts(out / "tai_khoan", "Tài khoản | Loại", acc_rows)
            total += len(acc_rows)

    net_rows = []
    seen_net: set[str] = set()
    wifi = dest / "_aqf/wifi.txt"
    if wifi.is_file():
        for m in re.finditer(r'SSID:\s*"?([^",\n\r]+)"?', wifi.read_text(errors="replace")):
            ssid = m[1].strip()
            if ssid and ssid not in ("<unknown ssid>", "NULL") and f"wifi:{ssid}" not in seen_net:
                seen_net.add(f"wifi:{ssid}")
                net_rows.append(f"Wi-Fi | {ssid} | dumpsys wifi")
    bt = dest / "_aqf/bluetooth.txt"
    if bt.is_file():
        for m in re.finditer(r"\b([0-9A-Fa-f]{2}(?::[0-9A-Fa-f]{2}){5})\b\s*(?:\[.*?\])?\s*([^\r\n]+)?", bt.read_text(errors="replace")):
            mac, name = m[1].upper(), (m[2] or "").strip()
            if name and f"bt:{mac}" not in seen_net:
                seen_net.add(f"bt:{mac}")
                net_rows.append(f"Bluetooth | {name[:80]} | {mac}")
    if net_rows:
        write_parts(out / "ket_noi_mang", "Loại | Tên / SSID | Chi tiết", net_rows)
        total += len(net_rows)
    return total



def _fwd_geocode(query: str) -> str:
    """Chuyển tên địa điểm/địa chỉ Google Maps thành 'lat, lon' (có cache trên đĩa)."""
    import urllib.parse, urllib.request
    from ..core.config import DATA
    cache_file = DATA / "geo_cache_fwd.json"
    cache: dict[str, str] = {}
    try:
        if cache_file.is_file():
            cache = json.loads(cache_file.read_text(encoding="utf-8"))
    except Exception:
        cache = {}
    q_norm = query.strip()
    if q_norm in cache:
        return cache[q_norm]
    coord = ""
    try:
        url = f"https://nominatim.openstreetmap.org/search?q={urllib.parse.quote(q_norm)}&format=jsonv2&limit=1&countrycodes=vn"
        req = urllib.request.Request(url, headers={"User-Agent": "MobileForensic/1.0"})
        with urllib.request.urlopen(req, timeout=4) as resp:
            arr = json.loads(resp.read().decode("utf-8"))
        if arr:
            coord = f"{float(arr[0]['lat']):.6f}, {float(arr[0]['lon']):.6f}"
    except Exception:
        pass
    cache[q_norm] = coord
    try:
        cache_file.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
    except Exception:
        pass
    return coord


def _export_screen_maps(dest: Path, out: Path) -> int:
    """Chỉ lấy đúng các địa chỉ trong mục 'Gần đây' từ _aqf/screen/man_hinh_maps.txt, không lấy gợi ý/nhiễu."""
    mp = dest / "_aqf/screen/man_hinh_maps.txt"
    if not mp.is_file():
        return 0
    lines = mp.read_text(encoding="utf-8", errors="replace").splitlines()[1:]
    has_marker = any(
        ln.split(" | ", 2)[2].strip().lower() in ("gần đây", "recent", "tìm kiếm gần đây", "recent searches")
        for ln in lines if len(ln.split(" | ", 2)) >= 3
    )
    raw_items: list[tuple[str, str]] = []
    in_recent = not has_marker
    stop_kws = ("gần tôi", "near me", "nhà hàng", "khách sạn", "trạm xăng", "nhật ký hiện không được lưu", "share current location", "la bàn", "khám phá")
    for ln in lines:
        parts = [p.strip() for p in ln.split(" | ", 2)]
        if len(parts) < 3:
            continue
        ts, _, addr = parts
        low = addr.lower()
        if low in ("gần đây", "recent", "tìm kiếm gần đây", "recent searches"):
            in_recent = True
            continue
        if not in_recent:
            continue
        if "đề xuất là dựa trên nhật ký" in low or "nhật ký tìm kiếm của bạn" in low:
            continue
        if any(k in low for k in stop_kws):
            break
        if len(addr) < 3 or re.fullmatch(r"[\d.,:/\s-]+", addr) or re.fullmatch(r"\d+(?:[.,]\d+)?\s*(?:km|m)", low):
            continue
        raw_items.append((ts, addr))

    # Gộp dòng ngắn đứng ngay trước dòng đầy đủ (vd: bỏ 'Phúc Yên' nếu kế tiếp là 'Phúc Yên, Phú Thọ')
    filtered: list[tuple[str, str]] = []
    for i, (ts, addr) in enumerate(raw_items):
        nxt = raw_items[i + 1][1].lower() if i + 1 < len(raw_items) else ""
        if nxt.startswith(addr.lower() + ","):
            continue
        filtered.append((ts, addr))

    rows: list[str] = []
    seen: set[str] = set()
    for ts, addr in filtered:
        if addr.lower() in seen:
            continue
        seen.add(addr.lower())
        coord = _fwd_geocode(addr)
        if coord:
            rows.append(f"{ts} | {coord} | Google Maps (Gần đây) | {addr.replace('|', '/')}")
        if len(rows) >= 40:
            break
    if rows:
        write_parts(out / "vi_tri_maps", "Thời gian | Tọa độ | Nguồn | Chi tiết", rows)
    return len(rows)


def _export_ios_photo_locations(dest: Path, out: Path) -> int:
    """GPS của mọi ảnh/video trong thư viện iPhone (Photos.sqlite), kể cả ảnh có bản gốc chỉ còn trên iCloud.
    Chi tiết = đường dẫn tệp trong Media/ (DCIM/100APPLE/IMG_0001.HEIC) để bản đồ mở đúng ảnh nếu tệp có trong backup."""
    db = dest / "_ios_files/CameraRollDomain/Media/PhotoData/Photos.sqlite"
    if not db.is_file():
        return 0
    rows = []
    with closing(ro_sqlite(db)) as c:
        for tbl in ("ZASSET", "ZGENERICASSET"):  # iOS 14+ / iOS 13 trở xuống
            try:
                q = c.execute(
                    f"SELECT ZDATECREATED, ZLATITUDE, ZLONGITUDE, ZDIRECTORY, ZFILENAME, ZKIND, ZTRASHEDSTATE FROM {tbl} "
                    "WHERE ZLATITUDE BETWEEN -90 AND 90 AND ZLONGITUDE BETWEEN -180 AND 180 "
                    "AND NOT (ZLATITUDE = 0 AND ZLONGITUDE = 0) ORDER BY ZDATECREATED"
                ).fetchall()
            except sqlite3.Error:
                continue
            for ts, lat, lon, d, fn, kind, trashed in q:
                src = ("Video" if kind == 1 else "Ảnh") + " iPhone (Photos.sqlite)" + (" · thùng rác" if trashed else "")
                rows.append(f"{vn_time(ts + APPLE_EPOCH) if ts else '-'} | {lat:.6f}, {lon:.6f} | {src} | {d or ''}/{fn or ''}".replace("\n", " "))
            break
    if rows:
        write_parts(out / "vi_tri_anh_ios", "Thời gian | Tọa độ | Nguồn | Chi tiết", rows)
    return len(rows)


def export_records(dest: Path, errors=None) -> int:
    """Xuất toàn bộ bản ghi cấu trúc (danh bạ, cuộc gọi, SMS, thông báo, hệ thống, Safari, KnowledgeC, ghi chú)."""
    out = dest / "_records"
    out.mkdir(exist_ok=True)
    _keep = (
        "da_nhan_tin_", "danh_ba_nhom_", "link_nhom_",
        "tep_nhom_", "danh_sach_hoi_thoai_", "man_hinh_",
    )
    for _old in out.iterdir():
        if _old.is_dir():
            shutil.rmtree(_old, ignore_errors=True)
        elif _old.is_file() and not (
            _old.name.startswith(_keep)
            or (_old.name.startswith("danh_ba_") and not _old.name[8:].startswith("p") and _old.name != "danh_ba.txt")
        ):
            _old.unlink(missing_ok=True)
    total = 0
    for fn in (
        _export_contacts,
        _export_calls,
        _export_android_sms,
        _export_android_notifications,
        _export_android_system_summary,
        _export_ios_notes,
        _export_ios_safari,
        _export_ios_chrome_and_maps,
        _export_ios_photo_locations,
        _export_ios_calendar_and_alarms,
        _export_ios_knowledgec,
        _export_locations,
        _export_screen_maps,
        _export_android_calendar,
        _export_android_alarms,
        _export_android_accounts_network,
        extended_artifacts.export_android_extended,
        extended_artifacts.export_ios_extended,
        extended_artifacts.export_reverse_artifacts,
        app_parsers.export_all,
        sqlite_recovery.export_sqlite_deleted,
        recovery_extras.export_trash_and_recycle,
        recovery_extras.export_ott_cache,
        email_parser.export_email_records,
        cdr_parser.export_cdr_records,
    ):
        try:
            total += fn(dest, out)
        except Exception as e:  # noqa: BLE001
            if errors is not None:
                errors.append(dict(key=fn.__name__, count=0, error=str(e)[:200] or type(e).__name__))
            else:
                print(f"{fn.__name__} lỗi: {e}")
    scr = dest / "_aqf/screen"
    if scr.is_dir():
        for f in sorted(scr.glob("*.txt")):
            shutil.copy2(f, out / f.name)
            total += len(f.read_text(errors="replace").splitlines())
    return total
