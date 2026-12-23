"""Extended OS, WebKit, Network, APK, and Mini-App forensic artifact extractors."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
import hashlib
import plistlib
import re
import sqlite3
import struct
import zipfile

from .common import ro_sqlite, write_parts


def _apple_ts(val) -> str:
    if val is None or val == "":
        return ""
    try:
        v = float(val)
    except (TypeError, ValueError):
        return str(val)[:19]
    if v <= 0:
        return ""
    # Apple CoreData epoch (2001-01-01) vs Unix epoch
    if v < 1_000_000_000:
        v += 978307200.0
    elif v > 1e12:
        v /= 1e9 if v > 1e15 else 1e3
    try:
        return datetime.fromtimestamp(v, tz=timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
    except (OSError, OverflowError, ValueError):
        return ""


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



def _lookup_backup_password(dest: Path) -> str:
    """Look up stored iTunes backup_password for this device from sessions table if available."""
    try:
        from ..core.db import get_conn
        dev_name = dest.name
        case_name = dest.parent.name
        with get_conn() as conn:
            row = conn.execute(
                "SELECT backup_password FROM sessions WHERE case_name=%s AND device=%s AND backup_password IS NOT NULL ORDER BY id DESC LIMIT 1",
                (case_name, dev_name),
            ).fetchone()
            return str(row["backup_password"]) if row and row.get("backup_password") else ""
    except Exception:
        return ""


def _decrypt_keychain_vdata(v_data: bytes, keybag) -> str:
    """Attempt to decrypt iOS keychain v_Data using unlocked BackupKeyBag."""
    if not v_data or keybag is None:
        return ""
    try:
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        # Format 1: iOS 10+ binary plist wrapping {class, wkey, data} or raw 4+4+40+ciphertext
        if v_data[:6] == b"bplist":
            pl = plistlib.loads(v_data)
            if isinstance(pl, dict):
                pclass = pl.get("class")
                wkey = pl.get("wkey")
                enc = pl.get("data")
                if isinstance(pclass, int) and isinstance(wkey, (bytes, bytearray)) and isinstance(enc, (bytes, bytearray)):
                    key = keybag.unwrap_key_for_class(pclass, bytes(wkey))
                    if key and len(enc) > 28:
                        pt = AESGCM(key).decrypt(bytes(enc[:12]), bytes(enc[12:]), None)
                        return pt.decode("utf-8", errors="replace").strip()[:200]
        # Format 2: compact header [version(4), class(4), len(4), wkey(40), nonce(12), ct+tag]
        if len(v_data) > 68:
            _, pclass, wlen = struct.unpack("<III", v_data[:12])
            if 16 <= wlen <= 64 and 12 + wlen + 28 <= len(v_data):
                wkey = v_data[12 : 12 + wlen]
                enc = v_data[12 + wlen :]
                key = keybag.unwrap_key_for_class(pclass, wkey)
                if key:
                    pt = AESGCM(key).decrypt(enc[:12], enc[12:], None)
                    return pt.decode("utf-8", errors="replace").strip()[:200]
    except Exception:
        return ""
    return ""


def export_android_extended(dest: Path, out: Path) -> int:
    """Parse Android UsageStats, Packages, Telephony Cell Towers, Wi-Fi/BT, and Settings."""
    total = 0
    aqf = dest / "_aqf"
    if not aqf.is_dir():
        return 0

    # 1. UsageStats (app launch / foreground / shortcut events)
    us = aqf / "usagestats.txt"
    if us.is_file():
        rows: list[str] = []
        seen: set[str] = set()
        pat = re.compile(
            r'time="([^"]+)"\s+type=(\S+)\s+package=(\S+)(?:.*?shortcutId=(\S+))?(?:.*?class=(\S+))?'
        )
        for line in us.read_text(errors="replace").splitlines():
            m = pat.search(line)
            if not m:
                continue
            ts, ev, pkg, sc, cls = m.group(1), m.group(2), m.group(3), m.group(4) or "", m.group(5) or ""
            if ev not in (
                "ACTIVITY_RESUMED",
                "MOVE_TO_FOREGROUND",
                "CHOOSER_ACTION",
                "SHORTCUT_INVOCATION",
                "KEYGUARD_HIDDEN",
                "USER_INTERACTION",
            ):
                continue
            detail = sc or cls
            rec = f"{ts} | {ev} | {pkg} | {detail}"
            if rec not in seen:
                seen.add(rec)
                rows.append(rec)
        if rows:
            write_parts(out / "nhat_ky_su_dung_app_android", "Thời gian | Sự kiện | Gói ứng dụng | Chi tiết", rows)
            total += len(rows)

    # 2. Installed Packages
    pkgs = aqf / "packages.txt"
    if pkgs.is_file():
        rows = []
        for line in pkgs.read_text(errors="replace").splitlines():
            if line.startswith("package:") and "=" in line:
                apk_path, pkg_name = line[8:].rsplit("=", 1)
                rows.append(f"{pkg_name.strip()} | {apk_path.strip()}")
        if rows:
            write_parts(out / "ung_dung_android", "Gói ứng dụng | Đường dẫn APK", sorted(set(rows)))
            total += len(rows)

    # 3. Telephony & Cell Towers (MCC/MNC/LAC/CID)
    tel = aqf / "telephony.txt"
    if tel.is_file():
        rows = []
        seen_cell: set[str] = set()
        cur_ts = ""
        ts_re = re.compile(r"^\s*(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2})")
        cell_re = re.compile(
            r"(CellIdentity\w+):\{([^}]+)\}"
        )
        for line in tel.read_text(errors="replace").splitlines():
            tm = ts_re.match(line)
            if tm:
                cur_ts = tm.group(1).replace("T", " ")
            for cm in cell_re.finditer(line):
                ctype, body = cm.group(1), cm.group(2)
                kv = dict(re.findall(r"m(\w+)=([^\s,}]+)", body))
                mcc = kv.get("Mcc", "")
                mnc = kv.get("Mnc", "")
                lac = kv.get("Lac") or kv.get("Tac", "")
                cid = kv.get("Cid") or kv.get("Ci") or kv.get("Nci", "")
                op = kv.get("AlphaLong") or kv.get("AlphaShort") or ""
                if not cid or cid in ("2147483647", "null", "-1"):
                    continue
                key = f"{ctype}:{mcc}:{mnc}:{lac}:{cid}"
                if key not in seen_cell:
                    seen_cell.add(key)
                    rows.append(f"{cur_ts or '-'} | {ctype} | {op or '-'} | MCC={mcc} MNC={mnc} LAC={lac} CID={cid}")
        if rows:
            write_parts(out / "tram_phat_song_android", "Thời gian | Công nghệ | Nhà mạng | Thông số trạm (MCC/MNC/LAC/CID)", rows)
            total += len(rows)

    # 4. Android Settings Identity (android_id, device_name, bluetooth_name)
    s_rows: list[str] = []
    for fname in ("settings_secure.txt", "settings_global.txt", "settings_system.txt"):
        sf = aqf / fname
        if not sf.is_file():
            continue
        for line in sf.read_text(errors="replace").splitlines():
            if "=" not in line:
                continue
            k, v = line.split("=", 1)
            k, v = k.strip(), v.strip()
            if k in (
                "android_id",
                "bluetooth_name",
                "bluetooth_address",
                "device_name",
                "unified_device_name",
                "adb_enabled",
                "lock_screen_owner_info",
            ) and v and v != "null":
                s_rows.append(f"{fname} | {k} | {v}")
    if s_rows:
        write_parts(out / "cau_hinh_android", "Nguồn | Khóa | Giá trị", s_rows)
        total += len(s_rows)

    # 5. Offline BatteryStats, Power & USB (non-root)
    pwr_rows: list[str] = []
    bs = aqf / "batterystats.txt"
    if bs.is_file():
        bs_pat = re.compile(r"\s*([+\-0-9a-zA-Z.:ms]+)\s+\(\d+\)\s+[0-9a-f]+\s+(.+)")
        for line in bs.read_text(errors="replace").splitlines():
            if any(k in line for k in ("TIME ", "RESET:TIME:", "+screen", "-screen", "+plugged", "-plugged", "+wifi", "-wifi", "airplane", "+top=", "SHUTDOWN", "BOOT")):
                cleaned = " ".join(line.split())
                if len(cleaned) > 8:
                    pwr_rows.append(f"BatteryStats | {cleaned[:220]}")
                if len(pwr_rows) >= 1200:
                    break
    pw = aqf / "power.txt"
    if pw.is_file():
        for line in pw.read_text(errors="replace").splitlines():
            s = line.strip()
            if s.startswith(("mWakefulness=", "mLastWakeTime=", "mLastSleepTime=", "mLastWakeReason=", "mLastSleepReason=", "mIsPowered=", "mPlugType=")):
                pwr_rows.append(f"Power | {s[:180]}")
    uf = aqf / "usb.txt"
    if uf.is_file():
        for line in uf.read_text(errors="replace").splitlines():
            s = line.strip()
            if any(k in s for k in ("connected=", "current_functions=", "UsbDevice[", "Host", "mCurrentFunctions", "supportsHostInput")):
                pwr_rows.append(f"USB | {s[:180]}")
    if pwr_rows:
        write_parts(out / "pin_sac_usb_android", "Nguồn | Sự kiện / Trạng thái", pwr_rows[:2000])
        total += min(len(pwr_rows), 2000)

    # 6. Offline Bluetooth OPP file transfers (non-root)
    btopp = aqf / "bluetooth_opp.txt"
    if btopp.is_file():
        opp_rows: list[str] = []
        for line in btopp.read_text(errors="replace").splitlines():
            s = line.strip()
            if s.startswith("Row:"):
                opp_rows.append(f"Bluetooth OPP | {s[:300]}")
        if opp_rows:
            write_parts(out / "chia_se_bluetooth_offline", "Kênh | Bản ghi truyền tệp", opp_rows[:1000])
            total += min(len(opp_rows), 1000)

    # 7. Android User Dictionary (non-root typed words offline)
    ud = aqf / "user_dictionary.txt"
    if ud.is_file():
        ud_rows: list[str] = []
        for line in ud.read_text(errors="replace").splitlines():
            s = line.strip()
            if s.startswith("Row:"):
                m_w = re.search(r"word=([^,]+)", s)
                m_loc = re.search(r"locale=([^,]+)", s)
                m_fr = re.search(r"frequency=([^,]+)", s)
                if m_w and m_w.group(1).strip() not in ("NULL", ""):
                    ud_rows.append(f"{m_w.group(1).strip()} | {m_loc.group(1).strip() if m_loc else '-'} | freq={m_fr.group(1).strip() if m_fr else '-'}")
        if ud_rows:
            write_parts(out / "tu_dien_ban_phim_android", "Từ / Cụm từ | Ngôn ngữ | Tần suất", ud_rows[:2000])
            total += min(len(ud_rows), 2000)

    # 8. Connectivity, Sensors & DropBox offline logs (non-root)
    sys_off: list[str] = []
    cf = aqf / "connectivity.txt"
    if cf.is_file():
        for line in cf.read_text(errors="replace").splitlines():
            s = line.strip()
            if any(k in s for k in ("NetworkAgentInfo{", "mAirplaneModeOn", "Active default network", "LinkAddresses:")):
                sys_off.append(f"Connectivity | {s[:200]}")
    sf_sen = aqf / "sensorservice.txt"
    if sf_sen.is_file():
        for line in sf_sen.read_text(errors="replace").splitlines():
            s = line.strip()
            if any(k in s.lower() for k in ("step", "significant motion", "active sensors", "recent")):
                sys_off.append(f"Sensor | {s[:200]}")
            if len(sys_off) >= 800:
                break
    dbx = aqf / "dropbox.txt"
    if dbx.is_file():
        for line in dbx.read_text(errors="replace").splitlines():
            s = line.strip()
            if re.match(r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}", s) or s.startswith(("Process:", "Build:", "Subject:")):
                sys_off.append(f"DropBox | {s[:200]}")
            if len(sys_off) >= 1500:
                break
    if sys_off:
        write_parts(out / "cam_bien_ket_noi_android", "Thành phần | Nội dung ngoại tuyến", sys_off[:1500])
        total += min(len(sys_off), 1500)

    return total


def _parse_binarycookies(raw: bytes) -> list[str]:
    """Parse Apple BinaryCookies format in pure Python."""
    if len(raw) < 8 or raw[:4] != b"cook":
        return []
    num_pages = struct.unpack(">I", raw[4:8])[0]
    if num_pages == 0 or num_pages > 4096 or 8 + num_pages * 4 > len(raw):
        return []
    page_sizes = struct.unpack(f">{num_pages}I", raw[8 : 8 + num_pages * 4])
    off = 8 + num_pages * 4
    rows: list[str] = []
    for psize in page_sizes:
        page = raw[off : off + psize]
        off += psize
        if len(page) < 8 or page[:4] != b"\x00\x00\x01\x00":
            continue
        ncookies = struct.unpack("<I", page[4:8])[0]
        if 8 + ncookies * 4 > len(page):
            continue
        coffs = struct.unpack(f"<{ncookies}I", page[8 : 8 + ncookies * 4])
        for coff in coffs:
            if coff + 56 > len(page):
                continue
            cslice = page[coff:]
            _, _, _, url_off, name_off, path_off, val_off = struct.unpack("<IIIIIII", cslice[:28])
            exp_ts = struct.unpack("<d", cslice[40:48])[0]

            def _cstr(pos: int) -> str:
                if pos <= 0 or pos >= len(cslice):
                    return ""
                end = cslice.find(b"\x00", pos)
                return cslice[pos : (end if end != -1 else pos + 128)].decode("utf-8", errors="replace")

            dom, cname, cpath = _cstr(url_off), _cstr(name_off), _cstr(path_off)
            if dom or cname:
                rows.append(f"{_apple_ts(exp_ts) or '-'} | {dom} | {cname} | {cpath}")
    return rows


def export_ios_extended(dest: Path, out: Path) -> int:
    """Parse iOS Accounts3, TCC permissions, Wi-Fi/Bluetooth, Safari Tabs/Bookmarks, Cookies, DataUsage."""
    ios_dir = dest / "_ios_files"
    if not ios_dir.is_dir():
        return 0
    total = 0

    # 1. Accounts3.sqlite
    acc_db = ios_dir / "HomeDomain/Library/Accounts/Accounts3.sqlite"
    acc_rows = []
    for acct, desc, typ, date_ts in _q(
        acc_db,
        """SELECT a.ZUSERNAME, a.ZACCOUNTDESCRIPTION, t.ZACCOUNTTYPEDESCRIPTION, a.ZDATE
           FROM ZACCOUNT a LEFT JOIN ZACCOUNTTYPE t ON t.Z_PK=a.ZACCOUNTTYPE""",
    ):
        if acct or desc:
            acc_rows.append(f"{acct or '-'} | {typ or '-'} | {desc or '-'} | {_apple_ts(date_ts)}")
    if acc_rows:
        write_parts(out / "tai_khoan_ios", "Tài khoản | Loại | Mô tả | Ngày thêm", acc_rows)
        total += len(acc_rows)

    # 2. TCC.db (App privacy permissions: Camera, Mic, Photos, Location, Contacts)
    tcc_db = ios_dir / "HomeDomain/Library/TCC/TCC.db"
    tcc_rows = []
    for svc, client, auth, mod in _q(
        tcc_db,
        "SELECT service, client, coalesce(auth_value, allowed), last_modified FROM access ORDER BY last_modified DESC",
    ):
        state = "Cho phép" if str(auth) in ("2", "1") else f"Từ chối ({auth})"
        tcc_rows.append(f"{_apple_ts(mod) or '-'} | {client} | {svc} | {state}")
    if tcc_rows:
        write_parts(out / "quyen_ung_dung_ios", "Thời gian | Ứng dụng | Quyền | Trạng thái", tcc_rows)
        total += len(tcc_rows)

    # 3. iOS Wi-Fi & Bluetooth
    net_rows: list[str] = []
    for plist_path in (
        ios_dir / "SystemPreferencesDomain/SystemConfiguration/com.apple.wifi.plist",
        ios_dir / "SystemPreferencesDomain/com.apple.wifi.known-networks.plist",
    ):
        if not plist_path.is_file():
            continue
        try:
            pl = plistlib.loads(plist_path.read_bytes())
        except Exception:
            continue
        items = pl.get("List of known networks") or (list(pl.values()) if isinstance(pl, dict) else [])
        for entry in items if isinstance(items, list) else []:
            if not isinstance(entry, dict):
                continue
            ssid = entry.get("SSID_STR") or entry.get("SSID") or ""
            if isinstance(ssid, bytes):
                ssid = ssid.decode("utf-8", errors="replace")
            bssid = entry.get("BSSID") or ""
            last = entry.get("lastJoined") or entry.get("lastAutoJoined") or ""
            if isinstance(last, datetime):
                last = last.strftime("%Y-%m-%d %H:%M:%S")
            if ssid:
                net_rows.append(f"Wi-Fi | {ssid} | BSSID={bssid} | {last}")

    named_bt: list[str] = []
    anon_bt: list[str] = []
    for bt_db in (
        ios_dir / "SysSharedContainerDomain-systemgroup.com.apple.bluetooth/Library/Database/com.apple.MobileBluetooth.ledevices.paired.db",
        ios_dir / "SysSharedContainerDomain-systemgroup.com.apple.bluetooth/Library/Database/com.apple.MobileBluetooth.ledevices.other.db",
    ):
        for name, addr in _q(bt_db, "SELECT Name, Address FROM PairedDevices") or _q(bt_db, "SELECT Name, Address FROM OtherDevices"):
            nm = (name or "").strip()
            ad = (addr or "").strip()
            if not (nm or ad):
                continue
            if nm:
                named_bt.append(f"Bluetooth (Đã ghép) | {nm} | {ad or '-'} | {bt_db.name}")
            elif len(anon_bt) < 30:
                anon_bt.append(f"Bluetooth (BLE lân cận) | Thiết bị ẩn danh | {ad} | {bt_db.name}")
    net_rows = [r.replace("BSSID= |", "- |") for r in net_rows] + named_bt + anon_bt
    if net_rows:
        write_parts(out / "ket_noi_mang_ios", "Loại | Tên / SSID | Địa chỉ | Chi tiết", net_rows)
        total += len(net_rows)

    # 4. Safari Bookmarks & Tabs
    safari_rows: list[str] = []
    for title, url in _q(ios_dir / "HomeDomain/Library/Safari/Bookmarks.db", "SELECT title, url FROM bookmarks WHERE url IS NOT NULL AND url<>''"):
        safari_rows.append(f"Bookmark | {title or '-'} | {url}")
    for title, url, ts in _q(ios_dir / "HomeDomain/Library/Safari/SafariTabs.db", "SELECT title, url, last_viewed_time FROM tabs WHERE url IS NOT NULL AND url<>''"):
        safari_rows.append(f"Tab ({_apple_ts(ts) or '-'}) | {title or '-'} | {url}")
    if safari_rows:
        write_parts(out / "webkit_safari_ios", "Loại | Tiêu đề | URL", safari_rows)
        total += len(safari_rows)

    # 5. BinaryCookies
    cookie_rows: list[str] = []
    for cp in ios_dir.rglob("*.binarycookies"):
        try:
            cookie_rows.extend(_parse_binarycookies(cp.read_bytes()))
        except Exception:
            continue
        if len(cookie_rows) >= 5000:
            break
    if cookie_rows:
        write_parts(out / "webkit_cookies_ios", "Hết hạn | Domain | Tên Cookie | Đường dẫn", cookie_rows[:5000])
        total += len(cookie_rows[:5000])

    # 6. iOS Keychain metadata + v_Data decryption (when BackupKeyBag + backup_password available)
    kc_path = ios_dir / "KeychainDomain/keychain-backup.plist"
    if kc_path.is_file():
        try:
            keybag = None
            mp = dest / "_ios_backup/Manifest.plist"
            if not mp.is_file():
                for cand in dest.rglob("Manifest.plist"):
                    mp = cand
                    break
            if mp.is_file():
                pw = _lookup_backup_password(dest)
                if pw:
                    try:
                        from iphone_backup_decrypt.utils import BackupKeyBag
                        mpl = plistlib.loads(mp.read_bytes())
                        if mpl.get("IsEncrypted") and mpl.get("BackupKeyBag"):
                            kb = BackupKeyBag(mpl["BackupKeyBag"])
                            kb.unlock_with_passphrase(pw)
                            if kb.unlocked:
                                keybag = kb
                    except Exception:
                        keybag = None

            kc = plistlib.loads(kc_path.read_bytes())
            kc_rows: list[str] = []
            for sec_cls in ("genp", "inet", "cert", "keys"):
                for item in kc.get(sec_cls, []) if isinstance(kc, dict) else []:
                    if not isinstance(item, dict):
                        continue
                    acct = item.get("acct") or item.get("labl") or ""
                    if isinstance(acct, bytes):
                        acct = acct.decode("utf-8", errors="replace")
                    svc = item.get("svce") or item.get("srvr") or item.get("agrp") or ""
                    if isinstance(svc, bytes):
                        svc = svc.decode("utf-8", errors="replace")
                    cdat = item.get("cdat")
                    cstr = cdat.strftime("%Y-%m-%d %H:%M:%S") if isinstance(cdat, datetime) else ""
                    secret = ""
                    if keybag and isinstance(item.get("v_Data"), (bytes, bytearray)):
                        secret = _decrypt_keychain_vdata(bytes(item["v_Data"]), keybag)
                    if acct or svc or secret:
                        kc_rows.append(f"{cstr or '-'} | {sec_cls} | {svc} | {acct}" + (f" | secret={secret}" if secret else ""))
            if kc_rows:
                write_parts(out / "tai_khoan_keychain_ios", "Ngày tạo | Loại | Dịch vụ / Nhóm | Tài khoản / Nhãn / Giá trị", kc_rows[:3000])
                total += len(kc_rows[:3000])
        except Exception:
            pass

    # 9. iOS Biome (SEGB containers)
    biome_dir = ios_dir / "HomeDomain/Library/Biome"
    if biome_dir.is_dir():
        b_rows: list[str] = []
        seen_b: set[str] = set()
        for bf in biome_dir.rglob("*"):
            if not bf.is_file() or bf.stat().st_size > 20 * 1024 * 1024:
                continue
            try:
                raw = bf.read_bytes()
            except OSError:
                continue
            if not raw.startswith(b"SEGB") and "streams" not in str(bf).lower():
                continue
            stream = bf.parent.name
            for m in re.finditer(rb"[\x20-\x7e\xc2-\xf4][\x20-\x7e\x80-\xbf]{7,}", raw):
                txt = m.group(0).decode("utf-8", errors="ignore").strip()
                if sum(ch.isalnum() for ch in txt) < 5:
                    continue
                rec = f"{stream} | {bf.name} | {' '.join(txt.split())[:220]}"
                if rec not in seen_b:
                    seen_b.add(rec)
                    b_rows.append(rec)
                    if len(b_rows) >= 2000:
                        break
            if len(b_rows) >= 2000:
                break
        if b_rows:
            write_parts(out / "biome_ios", "Luồng Biome | Tệp | Dữ liệu trích xuất", b_rows)
            total += len(b_rows)

    # 10. iOS Apple Health (healthdb*.sqlite)
    _HK_TYPES = {
        5: ("Nhịp tim (BPM)", "lần/phút"),
        7: ("Số bước chân", "bước"),
        8: ("Quãng đường đi bộ/chạy", "m"),
        9: ("Năng lượng nghỉ", "kcal"),
        10: ("Năng lượng vận động", "kcal"),
        12: ("Số tầng đã leo", "tầng"),
        13: ("Độ cao leo", "m"),
        70: ("Thời gian đứng", "phút"),
        75: ("Thời gian tập luyện", "phút"),
        99: ("Giấc ngủ (Sleep)", ""),
        183: ("Tốc độ bước đi", "m/s"),
    }
    h_rows: list[str] = []
    seen_h: set[str] = set()
    for hdb in (
        ios_dir / "HealthDomain/Health/healthdb_secure.sqlite",
        ios_dir / "HealthDomain/Health/healthdb.sqlite",
    ):
        for dt, dtype, qty, unit in _q(
            hdb,
            """SELECT s.start_date, s.data_type, q.quantity, u.unit_string
               FROM samples s
               LEFT JOIN quantity_samples q ON q.data_id=s.data_id
               LEFT JOIN unit_strings u ON u.ROWID=q.original_unit
               ORDER BY s.start_date DESC LIMIT 1500""",
        ):
            label, def_u = _HK_TYPES.get(dtype, (f"Chỉ số Health #{dtype}", ""))
            if qty is not None:
                try:
                    val_s = f"{float(qty):.2f}".rstrip("0").rstrip(".")
                except (TypeError, ValueError):
                    val_s = str(qty)
            else:
                val_s = "-"
            u_s = (unit or def_u or "").strip()
            rec = f"{_apple_ts(dt) or '-'} | {label} | {val_s}{(' ' + u_s) if (u_s and val_s != '-') else ''}"
            if rec not in seen_h:
                seen_h.add(rec)
                h_rows.append(rec)
    if h_rows:
        write_parts(out / "suc_khoe_ios", "Thời gian | Chỉ số sức khỏe | Giá trị", h_rows)
        total += len(h_rows)

    # 11. iOS Apple Wallet (Passes23.sqlite / nanopasses / .pkpass)
    w_rows: list[str] = []
    for wdb in (
        ios_dir / "HomeDomain/Library/Passes/Passes23.sqlite",
        ios_dir / "HomeDomain/Library/Passes/nanopasses.sqlite3",
    ):
        for pid, org, desc, ts in _q(
            wdb,
            "SELECT unique_id, organization_name, localized_description, ingested_date FROM pass ORDER BY ingested_date DESC LIMIT 500",
        ):
            w_rows.append(f"{_apple_ts(ts) or '-'} | {org or '-'} | {desc or '-'} | {pid or '-'}")
    for pk in (ios_dir / "HomeDomain/Library/Passes").rglob("pass.json") if (ios_dir / "HomeDomain/Library/Passes").is_dir() else ():
        try:
            import json
            pj = json.loads(pk.read_text(errors="replace"))
            w_rows.append(f"- | {pj.get('organizationName', '-')} | {pj.get('description', '-')} | {pj.get('serialNumber', '-')}")
        except Exception:
            continue
    if w_rows:
        write_parts(out / "vi_apple_wallet_ios", "Thời gian | Tổ chức | Mô tả thẻ/vé | Mã serial", w_rows)
        total += len(w_rows)

    # 7. iOS Installed Apps (FrontBoard/applicationState.db)
    app_db = ios_dir / "HomeDomain/Library/FrontBoard/applicationState.db"
    app_rows = [
        f"{bid}"
        for (bid,) in _q(app_db, "SELECT DISTINCT application_identifier FROM application_identifier_tab ORDER BY application_identifier")
        if bid
    ]
    if app_rows:
        user_apps = [f"{a} | Ứng dụng cài đặt" for a in sorted(set(app_rows)) if not a.startswith("com.apple.")]
        sys_apps = [f"{a} | Hệ thống Apple" for a in sorted(set(app_rows)) if a.startswith("com.apple.")]
        clean_apps = user_apps + sys_apps
        write_parts(out / "ung_dung_ios", "Bundle ID | Phân loại", clean_apps)
        total += len(clean_apps)

    # 8. iOS Keyboard learned words
    kb_db = ios_dir / "KeyboardDomain/Library/Keyboard/user_model_database.sqlite"
    kb_rows = [
        f"{word}"
        for (word,) in _q(kb_db, "SELECT DISTINCT word FROM words WHERE word IS NOT NULL AND word<>'' LIMIT 2000")
    ]
    if kb_rows:
        write_parts(out / "tu_dien_ban_phim_ios", "Từ / Cụm từ đã học trên bàn phím", kb_rows)
        total += len(kb_rows)

    # 12. iOS CurrentPowerlog.PLSQL (offline battery, display, airplane mode)
    pl_rows: list[str] = []
    for pl_db in list(ios_dir.rglob("CurrentPowerlog.PLSQL"))[:2]:
        for tbl, cols in (
            ("PLBatteryAgent_EventBackward_Battery", "timestamp, Level, ExternalConnected, IsCharging"),
            ("PLDisplayAgent_EventPoint_Display", "timestamp, Active, Display"),
        ):
            for row in _q(pl_db, f"SELECT {cols} FROM {tbl} ORDER BY timestamp DESC LIMIT 400"):
                ts = _apple_ts(row[0]) if row[0] and row[0] < 1_000_000_000 else str(row[0])
                pl_rows.append(f"{ts} | {tbl.split('_')[0]} | {' '.join(str(x) for x in row[1:])}")
    if pl_rows:
        write_parts(out / "pin_sac_ios", "Thời gian | Tác nhân | Trạng thái", pl_rows[:800])
        total += min(len(pl_rows), 800)

    # 13. iOS CoreDuet interactionC.db (AirDrop & offline interaction history)
    ic_rows: list[str] = []
    for ic_db in list(ios_dir.rglob("interactionC.db"))[:2]:
        for ts, bid, direction, dom in _q(
            ic_db,
            "SELECT ZSTARTDATE, ZBUNDLEID, ZDIRECTION, ZDOMAINIDENTIFIER FROM ZINTERACTIONS ORDER BY ZSTARTDATE DESC LIMIT 600",
        ):
            ic_rows.append(f"{_apple_ts(ts)} | {bid or '-'} | dir={direction} | {dom or '-'}")
    if ic_rows:
        write_parts(out / "tuong_tac_airdrop_ios", "Thời gian | Ứng dụng | Hướng | Miền tương tác", ic_rows)
        total += len(ic_rows)

    # 14. iOS VoiceMemos (CloudRecordings.db)
    vm_rows: list[str] = []
    for vm_db in list(ios_dir.rglob("CloudRecordings.db"))[:2]:
        for ts, lbl, zpath, dur in _q(
            vm_db,
            "SELECT ZDATE, COALESCE(ZCUSTOMLABEL, ''), COALESCE(ZPATH, ''), COALESCE(ZDURATION, 0) FROM ZCLOUDRECORDING ORDER BY ZDATE DESC LIMIT 400",
        ):
            vm_rows.append(f"{_apple_ts(ts)} | {lbl or Path(zpath).name or '-'} | {round(float(dur or 0), 1)}s | {zpath}")
    if vm_rows:
        write_parts(out / "ghi_am_ios", "Thời gian | Tiêu đề | Thời lượng | Tệp ghi âm", vm_rows)
        total += len(vm_rows)

    # 15. iOS LocationD offline cell/Wi-Fi cache
    loc_rows: list[str] = []
    for ldb in list(ios_dir.rglob("consolidated.db"))[:2] + list(ios_dir.rglob("cache_encrypted*.db"))[:2]:
        for tbl in ("WifiLocation", "CellLocation", "LteCellLocation"):
            for row in _q(ldb, f"SELECT Timestamp, Latitude, Longitude, HorizontalAccuracy FROM {tbl} ORDER BY Timestamp DESC LIMIT 200"):
                loc_rows.append(f"{_apple_ts(row[0])} | {tbl} | {row[1]}, {row[2]} (±{row[3]}m)")
    if loc_rows:
        write_parts(out / "vi_tri_cache_ios", "Thời gian | Nguồn cache | Tọa độ GPS/Wi-Fi/Cell", loc_rows[:600])
        total += min(len(loc_rows), 600)

    return total


def export_reverse_artifacts(dest: Path, out: Path) -> int:
    """Inspect APK packages (manifest/signature) and WeChat Mini Programs (.wxapkg)."""
    total = 0
    apk_rows: list[str] = []
    wx_rows: list[str] = []

    for fp in dest.rglob("*"):
        if not fp.is_file() or "_records" in fp.parts:
            continue
        suf = fp.suffix.lower()
        if suf == ".apk" and len(apk_rows) < 500:
            try:
                with zipfile.ZipFile(fp) as zf:
                    names = zf.namelist()
                    certs = [n for n in names if n.startswith("META-INF/") and n.upper().endswith((".RSA", ".DSA", ".EC"))]
                    cert_hash = hashlib.sha256(zf.read(certs[0])).hexdigest()[:16] if certs else "-"
                    has_so = sum(1 for n in names if n.endswith(".so"))
                    apk_rows.append(f"{fp.name} | files={len(names)} | native_so={has_so} | cert_sha256={cert_hash} | {fp.relative_to(dest)}")
            except Exception:
                continue
        elif suf == ".wxapkg" and len(wx_rows) < 500:
            try:
                raw = fp.read_bytes()
                if len(raw) >= 18 and raw[0] == 0xBE and raw[13] == 0xED:
                    fcount = struct.unpack(">I", raw[14:18])[0]
                    wx_rows.append(f"{fp.name} | embedded_files={fcount} | size={len(raw)} | {fp.relative_to(dest)}")
            except Exception:
                continue

    if apk_rows:
        write_parts(out / "phan_tich_apk", "Tên APK | Số tệp | Thư viện Native | Chứng chỉ ký | Đường dẫn", apk_rows)
        total += len(apk_rows)
    if wx_rows:
        write_parts(out / "phan_tich_wxapkg", "Gói Mini-App | Số tệp | Kích thước | Đường dẫn", wx_rows)
        total += len(wx_rows)

    # Offline Image EXIF (Camera device + editing software)
    exif_rows: list[str] = []
    try:
        from PIL import Image, ExifTags
        tag_map = {v: k for k, v in ExifTags.TAGS.items()}
        t_make, t_model, t_soft, t_dt = tag_map.get("Make"), tag_map.get("Model"), tag_map.get("Software"), tag_map.get("DateTimeOriginal")
        for fp in dest.rglob("*"):
            if len(exif_rows) >= 1200:
                break
            if not fp.is_file() or fp.suffix.lower() not in (".jpg", ".jpeg"):
                continue
            if any(p in fp.parts for p in ("_records", "_recovered_trash", "_recovered_ott_cache")):
                continue
            try:
                with Image.open(fp) as im:
                    ex = im.getexif()
                    if not ex:
                        continue
                    make = str(ex.get(t_make, "")).strip()
                    model = str(ex.get(t_model, "")).strip()
                    soft = str(ex.get(t_soft, "")).strip()
                    dt = str(ex.get(t_dt, "")).strip()
                    if make or model or soft:
                        exif_rows.append(f"{fp.name} | {make} {model}".strip() + f" | {soft or '-'} | {dt or '-'} | {fp.relative_to(dest)}")
            except Exception:
                continue
    except Exception:
        pass
    if exif_rows:
        write_parts(out / "exif_camera_chinh_sua", "Tệp ảnh | Thiết bị chụp | Phần mềm xử lý | Thời gian chụp | Đường dẫn", exif_rows)
        total += len(exif_rows)

    return total


def export_all(dest: Path, out: Path) -> int:
    return (
        export_android_extended(dest, out)
        + export_ios_extended(dest, out)
        + export_reverse_artifacts(dest, out)
    )
