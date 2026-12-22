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

    for bt_db in (
        ios_dir / "SysSharedContainerDomain-systemgroup.com.apple.bluetooth/Library/Database/com.apple.MobileBluetooth.ledevices.paired.db",
        ios_dir / "SysSharedContainerDomain-systemgroup.com.apple.bluetooth/Library/Database/com.apple.MobileBluetooth.ledevices.other.db",
    ):
        for name, addr in _q(bt_db, "SELECT Name, Address FROM PairedDevices") or _q(bt_db, "SELECT Name, Address FROM OtherDevices"):
            if name or addr:
                net_rows.append(f"Bluetooth | {name or '-'} | {addr or '-'} | {bt_db.name}")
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
    h_rows: list[str] = []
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
            h_rows.append(f"{_apple_ts(dt) or '-'} | type={dtype} | {qty if qty is not None else '-'} {unit or ''}".strip())
    if h_rows:
        write_parts(out / "suc_khoe_ios", "Thời gian | Loại chỉ số | Giá trị", h_rows)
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
        write_parts(out / "ung_dung_ios", "Bundle ID ứng dụng iOS", app_rows)
        total += len(app_rows)

    # 8. iOS Keyboard learned words
    kb_db = ios_dir / "KeyboardDomain/Library/Keyboard/user_model_database.sqlite"
    kb_rows = [
        f"{word}"
        for (word,) in _q(kb_db, "SELECT DISTINCT word FROM words WHERE word IS NOT NULL AND word<>'' LIMIT 2000")
    ]
    if kb_rows:
        write_parts(out / "tu_dien_ban_phim_ios", "Từ / Cụm từ đã học trên bàn phím", kb_rows)
        total += len(kb_rows)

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
    return total


def export_all(dest: Path, out: Path) -> int:
    return (
        export_android_extended(dest, out)
        + export_ios_extended(dest, out)
        + export_reverse_artifacts(dest, out)
    )
