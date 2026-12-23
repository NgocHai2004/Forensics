"""iOS (iPhone/iPad) acquisition, backup reconstruction, and chat parser service."""
import hashlib
import os
import plistlib
import re
import secrets
import shutil
import sqlite3
import subprocess
import time
from contextlib import closing
from pathlib import Path

from ..core.db import get_conn
from .common import APPLE_EPOCH, DATA, REIMAGED, UPLOADS, ro_sqlite, safe_name, tree, vn_time, write_parts, write_threads

_ZALO_TYPE = {
    3: "[Ảnh]", 4: "[Ảnh]", 6: "[Tin nhắn thoại]", 10: "[Sticker]",
    12: "[Liên kết]", 18: "[Vị trí]", 19: "[Video]", 22: "[Tệp]",
    32: "[Danh thiếp]", 33: "[Danh thiếp]",
}

_WX_TYPE = {
    1: "", 3: "[Ảnh]", 34: "[Tin nhắn thoại]", 43: "[Video]",
    47: "[Sticker]", 49: "[Chia sẻ]", 10000: "", 10002: "[Thông báo]",
}


def udid_for(serial: str) -> str:
    """Trả về UDID chuẩn có dấu gạch nối từ idevice_id -l nếu khớp serial không gạch nối."""
    try:
        out = subprocess.run(["idevice_id", "-l"], capture_output=True, text=True, timeout=15).stdout
    except (OSError, subprocess.SubprocessError):
        return serial
    tgt = serial.upper().replace("-", "")
    for s in out.split():
        if tgt and tgt == s.upper().replace("-", ""):
            return s.strip()
    return serial


def is_ios(serial: str) -> bool:
    """Thiết bị có phải iPhone/iPad (có trong idevice_id - libimobiledevice)."""
    try:
        out = subprocess.run(["idevice_id", "-l"], capture_output=True, text=True, timeout=15).stdout
    except (OSError, subprocess.SubprocessError):
        return False
    tgt = serial.upper().replace("-", "")
    return any(tgt == s.upper().replace("-", "") for s in out.split())


def product_type(serial: str) -> str:
    return subprocess.run(
        ["ideviceinfo", "-u", udid_for(serial), "-k", "ProductType"],
        capture_output=True, text=True, timeout=30,
    ).stdout.strip()


def estimate_ios(serial: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["ideviceinfo", "-u", udid_for(serial), "-q", "com.apple.disk_usage"],
        capture_output=True, text=True, timeout=600,
    )


def ios_fresh(dest: Path) -> None:
    """Cắm lại máy: backup cũ (chưa mã hoá) chuyển sang DATA/.old (giữ làm chứng cứ, không index),
    xoá cây tên thật để dựng lại từ backup mới; _extract_worker dọn index của các thư mục này."""
    bd = dest / "_ios_backup"
    if not (bd.is_dir() and any(bd.iterdir())):
        return
    old = DATA / ".old" / dest.relative_to(UPLOADS) / f"ios_backup_{time.strftime('%Y%m%d-%H%M%S')}"
    old.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(bd), str(old))
    for d in ("_ios_files", "_chat", "_records", "_ios_crash"):
        p = dest / d
        if p.exists():
            shutil.rmtree(p)
    REIMAGED.add(str(dest))
    print(f"backup cũ -> {old}")


def _idb(serial: str, *args: str, timeout: int = 180) -> subprocess.CompletedProcess:
    return subprocess.run(["idevicebackup2", "-u", udid_for(serial), *args], capture_output=True, text=True, timeout=timeout)


def collect_ios(serial: str, dest: Path, st: dict, sess_id=None, incremental: bool = False) -> tuple[int, int]:
    """iPhone: iTunes backup qua idevicebackup2 (incremental=True giữ _ios_backup cũ để chỉ kéo dữ liệu mới)."""
    serial = udid_for(serial)
    bd = dest / "_ios_backup"
    has_manifest = any(bd.glob("*/Manifest.db")) and any(bd.glob("*/Manifest.plist"))
    prev_encrypted = False
    prev_pw = ""
    if bd.is_dir() and any(bd.iterdir()):
        if incremental and has_manifest:
            for mp in bd.glob("*/Manifest.plist"):
                try:
                    prev_encrypted = bool(plistlib.loads(mp.read_bytes()).get("IsEncrypted"))
                except Exception:
                    pass
                break
            if prev_encrypted:
                with get_conn() as conn:
                    row = conn.execute(
                        "SELECT backup_password FROM sessions WHERE case_name=%s AND device=%s "
                        "AND backup_password IS NOT NULL ORDER BY id DESC LIMIT 1",
                        (dest.parent.name, dest.name),
                    ).fetchone()
                    if row:
                        prev_pw = row["backup_password"]
        else:
            ios_fresh(dest)
    bd.mkdir(parents=True, exist_ok=True)
    partial_dir = dest / "_ios_partial"
    if partial_dir.exists():
        shutil.rmtree(partial_dir, ignore_errors=True)
    try:
        info = subprocess.run(["ideviceinfo", "-u", serial], capture_output=True, text=True, timeout=30).stdout
        if info:
            (dest / "_ios_info.txt").write_text(info, encoding="utf-8")
    except (OSError, subprocess.SubprocessError):
        pass
    pw = None
    will = subprocess.run(["ideviceinfo", "-u", serial, "-q", "com.apple.mobile.backup", "-k", "WillEncrypt"],
                          capture_output=True, text=True, timeout=30).stdout.strip()
    if will == "true":
        st.update(log="Máy đã có mật khẩu backup của chủ máy: backup sẽ mã hoá bằng mật khẩu đó, cần hỏi chủ máy để giải mã")
    elif incremental and has_manifest and not prev_encrypted:
        pw = None
        st.update(phase="pull", log="Thu bổ sung iPhone (chế độ tăng cường không mã hóa, bỏ qua dữ liệu cũ)…")
    else:
        pw = prev_pw if (incremental and has_manifest and prev_encrypted and prev_pw) else secrets.token_urlsafe(12)
        if sess_id is not None:  # ghi trước khi bật: lỡ treo giữa chừng vẫn còn mật khẩu để tắt
            with get_conn() as conn:
                conn.execute("UPDATE sessions SET backup_password=%s, backup_encryption='on' WHERE id=%s", (pw, sess_id))
        st.update(phase="pull", log="Bật mã hoá backup tạm thời — nhập mật mã khoá màn hình trên iPhone nếu máy hỏi…")
        try:
            enc = _idb(serial, "encryption", "on", pw, str(bd))
        except subprocess.TimeoutExpired:
            # Giữ mật khẩu trong biên bản phiên: lỡ chủ máy nhập mật mã muộn thì vẫn tắt lại được.
            if sess_id is not None:
                with get_conn() as conn:
                    conn.execute("UPDATE sessions SET backup_encryption='timeout' WHERE id=%s", (sess_id,))
            raise RuntimeError("iPhone chưa xác nhận bật mã hoá backup sau 3 phút — mở khoá máy, nhập mật mã khi iPhone hỏi rồi bấm thu thập lại") from None
        if enc.returncode:
            pw = None
            if sess_id is not None:
                with get_conn() as conn:
                    conn.execute("UPDATE sessions SET backup_password=NULL, backup_encryption='failed' WHERE id=%s", (sess_id,))
    try:
        est_b = int(st.get("total_bytes") or 0)
        if est_b <= 0:
            try:
                du_r = estimate_ios(serial)
                kv = dict(l.split(": ", 1) for l in (du_r.stdout or "").splitlines() if ": " in l)
                cap, free = kv.get("TotalDataCapacity", ""), kv.get("TotalDataAvailable", "")
                if cap.isdigit() and free.isdigit():
                    est_b = max(0, int(cap) - int(free))
            except Exception:
                pass
        st.update(phase="pull", total_bytes=est_b, log="Đang backup iPhone (giữ màn hình mở khoá, đã tin tưởng máy này)…", pct=0, files=0, bytes=0)
        has_prev = any(bd.glob("*/Manifest.db")) and any(bd.glob("*/Manifest.plist"))
        cmd_ios = ["idevicebackup2", "-u", serial, "backup", *([] if has_prev else ["--full"]), str(bd)]
        log_path = dest / "_ios_backup.log"
        with log_path.open("w+", encoding="utf-8", errors="replace") as lf:
            proc = subprocess.Popen(cmd_ios, stdout=lf, stderr=subprocess.STDOUT, text=True)
            t_start = time.monotonic()
            while proc.poll() is None:
                if time.monotonic() - t_start > 9000:
                    proc.kill()
                    raise RuntimeError("idevicebackup2 quá thời gian chờ")
                cur_f, cur_b = 0, 0
                try:
                    for fp in bd.rglob("*"):
                        if fp.is_file():
                            cur_f += 1
                            cur_b += fp.stat().st_size
                except OSError:
                    pass
                pct = min(99, int(cur_b * 100 / est_b)) if est_b > 0 else min(95, cur_f // 500)
                st.update(
                    phase="pull",
                    files=cur_f,
                    bytes=cur_b,
                    total_bytes=est_b,
                    pct=pct,
                    log=f"Đang backup iPhone: {cur_f:,} tệp ({cur_b / (1024 ** 3):.2f}" + (f" / {est_b / (1024 ** 3):.2f} GB)…" if est_b > 0 else " GB)…"),
                )
                time.sleep(1.5)
        tail = " ".join(log_path.read_text(encoding="utf-8", errors="replace").strip().splitlines()[-12:])[:240]
        if proc.returncode:
            raise RuntimeError(f"idevicebackup2 lỗi ({proc.returncode}): {tail}")
    finally:
        if pw:  # trả máy về như cũ
            off = _idb(serial, "encryption", "off", pw, str(bd))
            if sess_id is not None:
                with get_conn() as conn:
                    conn.execute(
                        "UPDATE sessions SET backup_encryption=%s WHERE id=%s",
                        ("still_on" if off.returncode else "off", sess_id),
                    )
    try:
        info = subprocess.run(["ideviceinfo", "-u", serial], capture_output=True, text=True, timeout=30).stdout
        if info:
            (dest / "_ios_info.txt").write_text(info, encoding="utf-8")
        st.update(log="Đang lấy crash report (giữ nguyên trên máy)…")
        (dest / "_ios_crash").mkdir(exist_ok=True)
        subprocess.run(["idevicecrashreport", "-u", serial, "-k", str(dest / "_ios_crash")], capture_output=True, timeout=600)
    except (OSError, subprocess.SubprocessError):
        pass
    n, s = tree(dest)
    st.update(phase="pull", files=n, bytes=s, pct=100, log=f"iPhone backup xong: {n} file, {s} bytes")
    return n, s


def _guess_ext(head: bytes) -> str | None:
    if head.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if head.startswith((b"GIF87a", b"GIF89a")):
        return ".gif"
    if len(head) >= 12 and head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return ".webp"
    if len(head) >= 12 and head[4:8] == b"ftyp":
        brand = head[8:12]
        if brand in (b"heic", b"heix", b"hevc", b"hevx", b"mif1", b"msf1"):
            return ".heic"
        return ".mov" if brand == b"qt  " else ".mp4"
    if head.startswith(b"%PDF-"):
        return ".pdf"
    if head.startswith(b"SQLite format 3\x00"):
        return ".sqlite"
    if head.startswith((b"bplist00", b"<?xml")):
        return ".plist"
    return None


def reconstruct_partial_ios(dest: Path) -> int:
    """Khi backup iOS bị ngắt giữa chừng (chưa có Manifest.db), nhận diện tệp theo magic bytes
    và hardlink sang _ios_partial/<ext>/ để vẫn xem được ảnh, video, PDF, dữ liệu đã kéo."""
    bd = dest / "_ios_backup"
    if not bd.is_dir():
        return 0
    out = dest / "_ios_partial"
    n = 0
    for root in bd.iterdir():
        if not root.is_dir():
            continue
        for sub in root.iterdir():
            if not sub.is_dir() or len(sub.name) != 2:
                continue
            for src in sub.iterdir():
                if not src.is_file():
                    continue
                try:
                    with src.open("rb") as f:
                        ext = _guess_ext(f.read(16))
                except OSError:
                    continue
                if not ext:
                    continue
                tgt = out / ext.lstrip(".") / f"{src.name}{ext}"
                try:
                    tgt.parent.mkdir(parents=True, exist_ok=True)
                    if not tgt.exists():
                        try:
                            os.link(src, tgt)
                        except OSError:
                            shutil.copy2(src, tgt)
                    n += 1
                except OSError:
                    pass
    return n


def reconstruct_files(dest: Path, case: str, device: str) -> int:
    """Backup iPhone lưu file theo hash: dựng lại cây _ios_files/<domain>/<relativePath> để index có tên thật.
    Backup thường -> hardlink (không tốn chỗ, giữ mtime); backup mã hoá -> giải mã bằng mật khẩu trong biên bản phiên."""
    out, n = dest / "_ios_files", 0
    manifests = list((dest / "_ios_backup").glob("*/Manifest.db"))
    if not manifests:
        return reconstruct_partial_ios(dest)
    partial_dir = dest / "_ios_partial"
    if partial_dir.exists():
        shutil.rmtree(partial_dir, ignore_errors=True)
    for man in manifests:
        root = man.parent
        if plistlib.loads((root / "Manifest.plist").read_bytes()).get("IsEncrypted"):
            with get_conn() as conn:
                sess = conn.execute(
                    "SELECT backup_password FROM sessions WHERE case_name=%s AND device=%s "
                    "AND backup_password IS NOT NULL ORDER BY id DESC LIMIT 1",
                    (case, device),
                ).fetchone()
            if not sess:
                raise RuntimeError("Backup iPhone đã mã hoá nhưng biên bản phiên không có mật khẩu")
            from iphone_backup_decrypt import EncryptedBackup
            n += EncryptedBackup(backup_directory=str(root), passphrase=sess["backup_password"]).extract_files(
                domain_like='%', output_folder=str(out), preserve_folders=True, domain_subfolders=True) or 0
            continue
        with closing(ro_sqlite(man)) as c:
            rows = c.execute("SELECT fileID, domain, relativePath FROM Files WHERE flags = 1").fetchall()
        for fid, domain, rel in rows:
            src, rp = root / fid[:2] / fid, Path(domain or "_", rel or fid)
            if rp.is_absolute() or ".." in rp.parts or not src.is_file():
                continue
            tgt = out / rp
            try:
                tgt.parent.mkdir(parents=True, exist_ok=True)
                if not tgt.exists():
                    try:
                        os.link(src, tgt)
                    except OSError:
                        shutil.copy2(src, tgt)
                n += 1
            except OSError:  # trùng tên file/thư mục trong cây gốc: bỏ file đó, bản hash vẫn còn trong _ios_backup
                pass
    return n


def _nska(raw: bytes) -> dict:
    """Giải NSKeyedArchiver (plist Zalo lưu bạn bè/nhóm) -> dict khoá -> giá trị chuỗi/số."""
    d = plistlib.loads(raw)
    objs = d["$objects"]
    root = objs[d["$top"]["root"].data]
    return {k: objs[v.data] if isinstance(v, plistlib.UID) else v for k, v in root.items() if k != "$class"}


def export_zalo(dest: Path) -> int:
    """Zalo iOS (backup có chat_dbs/<tài khoản>/<cuộc chat>.db, bảng ChatContent): xuất mỗi cuộc chat ra
    _chat/zalo/zalo_<tên>.txt dạng 'thời gian | người gửi | cuộc chat | nội dung' để index + hiện thành hội thoại.
    Chỉ đọc (mode=ro) trên bản sao trong _ios_files. Trả số tin nhắn."""
    z = dest / "_ios_files" / "AppDomain-vn.com.vng.zingalo" / "Documents" / "chat_dbs"
    if not z.is_dir():
        return 0
    names: dict[str, str] = {}  # id bạn bè / nhóm -> tên
    for g in ("zfriends", "zgroups"):
        for p in (dest / "_ios_files").glob(f"AppDomainGroup-group.{g}.vn.com.vng.zingalo/Library/Preferences/*.plist"):
            for k, v in plistlib.loads(p.read_bytes()).items():
                try:
                    o = _nska(v) if isinstance(v, bytes) else {}
                except Exception:  # noqa: BLE001 - mục hỏng: bỏ qua, dùng ID
                    continue
                nid = str(o.get("zaloId") or o.get("zaloid") or o.get("groupid") or k.rsplit("_", 1)[-1])
                nm = o.get("contactName") or o.get("displayName") or o.get("groupName") or o.get("aliasname")
                if isinstance(nm, str) and nm.strip():
                    names[nid] = nm.strip()
    out = dest / "_chat" / "zalo"
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    total = 0
    for dbp in sorted(z.glob("*/*.db")):
        me, tid = dbp.parent.name, dbp.stem
        grp = tid.startswith("group_")
        rid = tid.removeprefix("group_")
        title = names.get(rid) or (f"Nhóm {rid}" if grp else f"ID {rid}")
        try:
            with closing(ro_sqlite(dbp)) as c:
                rows = c.execute("SELECT SenderId, TimeStamp, MsgType, MsgContent, BinNet, LocalPath FROM ChatContent ORDER BY TimeStamp").fetchall()
        except sqlite3.Error:
            continue
        media: dict[str, str] = {}  # tên tệp không đuôi -> đường dẫn, trong thư mục tệp của cuộc chat
        for d in {z.parent / me / rid, z.parent / me / tid}:
            for p in d.rglob("*") if d.is_dir() else ():
                if p.is_file():
                    media.setdefault(p.name.split(".")[0], str(p))
        lines = []
        for sender, ts, mt, text, bn, lp in rows:
            who = "Chủ máy" if str(sender) == me else names.get(str(sender), f"ID {sender}")
            t = vn_time((ts or 0) / 1000)  # giờ Việt Nam
            body = (text or "").strip()
            if mt != 0 or not body:
                label = _ZALO_TYPE.get(mt, "")
                if mt == 18 and bn:
                    m = re.search(rb'"latitude":([-\d.]+),"longitude":([-\d.]+)', bn)
                    label += f" {float(m[1]):.6f}, {float(m[2]):.6f}" if m else ""
                body = f"{label} {body}".strip() or f"[Loại tin {mt}]"
                hit = next((media[t.decode()] for t in re.findall(rb"1[0-9A-Z]{8}_[0-9A-Z]{6}", bn or b"") if t.decode() in media),
                           media.get(Path(lp).name.split(".")[0]) if lp else None)
                if hit:
                    body += f" ⟦{hit}⟧"
            lines.append(f"{t} | {who} | {title} | {' '.join(body.split())}")
        if not lines:
            continue
        total += len(lines)
        write_parts(out / f"zalo_{safe_name(title)}_{me}_{tid}", "Thời gian | Từ | Tới | Nội dung", lines)
    return total


def _attr_text(blob: bytes | None) -> str:
    """iMessage iOS 16+: chữ nằm trong attributedBody (typedstream) khi cột text rỗng."""
    if not blob:
        return ""
    i = blob.find(b"NSString")
    if i < 0:
        return ""
    j = blob.find(b"+", i)
    if j < 0:
        return ""
    n, k = blob[j + 1], j + 2
    if n == 0x81:
        n, k = int.from_bytes(blob[k:k + 2], "little"), k + 2
    return blob[k:k + n].decode("utf-8", "replace")


def export_imessage(dest: Path) -> int:
    db_path = dest / "_ios_files/HomeDomain/Library/SMS/sms.db"
    if not db_path.is_file():
        return 0
    names = {}
    ab = dest / "_ios_files/HomeDomain/Library/AddressBook/AddressBook.sqlitedb"
    if ab.is_file():
        with closing(ro_sqlite(ab)) as a:
            for first, last, org, num in a.execute(
                    "SELECT p.First, p.Last, p.Organization, v.value FROM ABPerson p JOIN ABMultiValue v ON v.record_id = p.ROWID WHERE v.property = 3"):
                nm = " ".join(x for x in (last, first) if x) or org
                if nm and num:
                    names[re.sub(r"\D", "", num)[-9:]] = nm

    def who(h):
        return names.get(re.sub(r"\D", "", h or "")[-9:], h) if re.search(r"\d{6}", h or "") else (h or "?")

    threads: dict = {}
    with closing(ro_sqlite(db_path)) as c:
        for cid, ident, disp, svc, mdate, mine, handle, text, body, att in c.execute("""
                SELECT ch.ROWID, ch.chat_identifier, ch.display_name, ch.service_name, m.date, m.is_from_me, h.id, m.text,
                       m.attributedBody, m.cache_has_attachments
                FROM message m JOIN chat_message_join j ON j.message_id = m.ROWID JOIN chat ch ON ch.ROWID = j.chat_id
                LEFT JOIN handle h ON h.ROWID = m.handle_id WHERE m.associated_message_type = 0"""):
            mdate = mdate or 0
            ts = (mdate / 1e9 if mdate > 1e12 else mdate) + APPLE_EPOCH
            body = (text or _attr_text(body) or "").replace("￼", "").strip() or ("[Tệp đính kèm]" if att else "[Tin trống]")
            title = disp or who(ident)
            threads.setdefault((f"{svc}_{cid}", f"{title}"), []).append((ts, "Chủ máy" if mine else who(handle), body))
    return write_threads(dest / "_chat/imessage", "imessage", threads)


def export_whatsapp(dest: Path) -> int:
    base = dest / "_ios_files/AppDomainGroup-group.net.whatsapp.WhatsApp.shared"
    if not (base / "ChatStorage.sqlite").is_file():
        return 0
    kinds = {1: "[Ảnh]", 2: "[Video]", 3: "[Tin nhắn thoại]", 4: "[Danh thiếp]", 5: "[Vị trí]", 7: "[Liên kết]", 8: "[Tệp]", 15: "[Sticker]"}
    threads: dict = {}
    with closing(ro_sqlite(base / "ChatStorage.sqlite")) as c:
        push = dict(c.execute("SELECT ZJID, ZPUSHNAME FROM ZWAPROFILEPUSHNAME"))
        members = {pk: (nm or push.get(jid) or jid) for pk, nm, jid in c.execute("SELECT Z_PK, ZCONTACTNAME, ZMEMBERJID FROM ZWAGROUPMEMBER")}
        for sid, partner, jid, mdate, mine, mt, text, member, fromjid, path in c.execute("""
                SELECT s.Z_PK, s.ZPARTNERNAME, s.ZCONTACTJID, m.ZMESSAGEDATE, m.ZISFROMME, m.ZMESSAGETYPE, m.ZTEXT,
                       m.ZGROUPMEMBER, m.ZFROMJID, mi.ZMEDIALOCALPATH
                FROM ZWAMESSAGE m JOIN ZWACHATSESSION s ON s.Z_PK = m.ZCHATSESSION LEFT JOIN ZWAMEDIAITEM mi ON mi.Z_PK = m.ZMEDIAITEM"""):
            if mt in (6, 10) and not text:  # sự kiện nhóm / hệ thống không có chữ
                continue
            sender = "Chủ máy" if mine else members.get(member) or push.get(fromjid) or partner or fromjid or "?"
            body = (f"{kinds.get(mt, '')} {text or ''}".strip()) or f"[Loại tin {mt}]"
            if path and (base / "Message" / path).is_file():
                body += f" ⟦{base / 'Message' / path}⟧"
            threads.setdefault((sid, partner or jid or str(sid)), []).append(((mdate or 0) + APPLE_EPOCH, sender, body))
    return write_threads(dest / "_chat/whatsapp", "whatsapp", threads)


def _unzstd(blob) -> str:
    """WeChat iOS nén nội dung tin ảnh/video/link/sticker bằng zstd (28 b5 2f fd). Trả đoạn chữ đọc được dài nhất."""
    if isinstance(blob, str):
        return blob
    b = bytes(blob or b"")
    if b[:4] == b"\x28\xb5\x2f\xfd":
        try:
            import zstandard
            b = zstandard.ZstdDecompressor().decompress(b, max_output_size=1 << 20)
        except Exception:  # noqa: BLE001 - WeChat nén bằng từ điển riêng nằm trong app, backup không có
            return "[Nội dung nén, cần từ điển WeChat]"
    txt = b.decode("utf-8", "replace")
    runs = re.findall(r"[^\x00-\x08\x0e-\x1f]{3,}", txt)  # bỏ rác nhị phân, giữ đoạn chữ
    return max(runs, key=len).strip() if runs else ""


def export_wechat(dest: Path) -> int:
    """WeChat iOS: Documents/<tài khoản>/DB/message_*.sqlite, mỗi cuộc chat một bảng Chat_<mã>.
    Chữ, ảnh/video/sticker/link (giải nén zstd), tin thoại (.aud) — chỉ đọc."""
    base = next(iter((dest / "_ios_files").glob("AppDomain-com.tencent.xin/Documents/*/DB")), None)
    if base is None or not list(base.glob("message_*.sqlite")):
        return 0
    names = {}
    wc = base / "WCDB_Contact.sqlite"
    if wc.is_file() and wc.read_bytes()[:16] == b"SQLite format 3\x00":
        with closing(ro_sqlite(wc)) as c:
            cols = [x[1] for x in c.execute("pragma table_info(Friend)")]
            keep = [x for x in ("userName", "dbContactRemark", "dbContactProfile") if x in cols]
            if keep and keep[0] == "userName":
                for row in c.execute(f"SELECT {', '.join(keep)} FROM Friend"):
                    nm = next((_unzstd(v) for v in row[1:] if v), "")
                    if nm:
                        names[str(row[0])] = names[hashlib.md5(str(row[0]).encode()).hexdigest()] = nm[:60]
    threads: dict = {}
    for dbp in sorted(base.glob("message_*.sqlite")):
        with dbp.open("rb") as fh:
            if fh.read(16) != b"SQLite format 3\x00":
                continue
        with closing(ro_sqlite(dbp)) as c:
            tabs = [t for (t,) in c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'Chat%' AND name NOT LIKE 'ChatExt%'")]
            for t in tabs:
                h = t.removeprefix("Chat_")
                title = names.get(h) or f"WeChat {h[:8]}"
                for ctime, des, mtype, msg, mid in c.execute(f'SELECT CreateTime, Des, Type, Message, MesLocalID FROM "{t}" ORDER BY CreateTime'):
                    body = (msg or "").strip() if isinstance(msg, str) else _unzstd(msg)
                    label = _WX_TYPE.get(mtype, f"[Loại tin {mtype}]")
                    if mtype == 34:  # thoại: tệp .aud trong Audio/<md5 cuộc chat>/<MesLocalID>.aud
                        aud = base.parent / "Audio" / h / f"{mid}.aud"
                        label += f" ⟦{aud}⟧" if aud.is_file() else ""
                    who = "Chủ máy" if des == 0 else title  # WeChat iOS: Des 0 = mình gửi, 1 = nhận
                    if des == 1 and (m := re.match(r"^([\w-]+):\n", body)):  # nhóm: "wxid_x:\nnội dung"
                        who, body = names.get(m[1], m[1]), body[m.end():]
                    body = f"{label} {body}".strip() or f"[Loại tin {mtype}]"
                    threads.setdefault((h, title), []).append((ctime or 0, who, body))
    return write_threads(dest / "_chat/wechat", "wechat", threads)


def export_messenger(dest: Path) -> int:
    """Messenger (iOS backup msys/threads DB hoặc Android root threads_db2): xuất ra _chat/messenger/."""
    candidates: list[Path] = []
    ios_root = dest / "_ios_files"
    if ios_root.is_dir():
        for pat in (
            "AppDomainGroup-group.com.facebook.*/*.db*",
            "AppDomainGroup-group.com.facebook.*/**/*.db*",
            "AppDomain-com.facebook.Messenger/**/*.sqlite*",
            "AppDomain-com.facebook.Messenger/**/*.db*",
        ):
            candidates.extend(p for p in ios_root.glob(pat) if p.is_file())
    android_tdb = dest / "_root_data/data/data/com.facebook.orca/databases/threads_db2"
    if android_tdb.is_file():
        candidates.append(android_tdb)
    if not candidates:
        return 0

    threads: dict = {}
    for dbp in sorted(set(candidates)):
        try:
            with dbp.open("rb") as fh:
                if fh.read(16) != b"SQLite format 3\x00":
                    continue
            with closing(ro_sqlite(dbp)) as c:
                tables = {r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                if {"messages", "threads"}.issubset(tables):
                    t_names = {}
                    for tid, name in c.execute("SELECT thread_key, name FROM threads"):
                        if tid and name:
                            t_names[str(tid)] = str(name)
                    for tid, sender, text, ts_ms in c.execute(
                        "SELECT thread_key, sender, text, timestamp_ms FROM messages "
                        "WHERE text IS NOT NULL AND text != '' ORDER BY timestamp_ms"
                    ):
                        title = t_names.get(str(tid), f"Messenger {tid}")
                        who = str(sender or "?")
                        if who.startswith("{") and '"name"' in who:
                            m = re.search(r'"name"\s*:\s*"([^"]+)"', who)
                            if m:
                                who = m[1]
                        threads.setdefault((str(tid), title), []).append(((ts_ms or 0) / 1000, who, str(text)))
                elif "messages" in tables:
                    cols = {r[1] for r in c.execute("PRAGMA table_info(messages)")}
                    if {"thread_key", "text", "timestamp_ms"}.issubset(cols):
                        sender_col = "sender_id" if "sender_id" in cols else "NULL"
                        for tid, sender, text, ts_ms in c.execute(
                            f"SELECT thread_key, {sender_col}, text, timestamp_ms FROM messages "
                            "WHERE text IS NOT NULL AND text != '' ORDER BY timestamp_ms"
                        ):
                            threads.setdefault((str(tid), f"Messenger {tid}"), []).append(
                                ((ts_ms or 0) / 1000, str(sender or "?"), str(text))
                            )
        except (OSError, sqlite3.Error):
            continue
    return write_threads(dest / "_chat/messenger", "messenger", threads) if threads else 0


def export_chats(dest: Path) -> None:
    """Chạy tất cả bộ đọc tin nhắn iOS (lỗi từng app không chặn app khác)."""
    for fn in (export_zalo, export_imessage, export_whatsapp, export_wechat, export_messenger):
        try:
            fn(dest)
        except Exception as e:  # noqa: BLE001 - một bộ đọc lỗi không chặn trích xuất
            print(f"{fn.__name__} lỗi: {e}")


def collect_ios_ffs(serial: str, dest: Path, st: dict, ssh_port: int = 2222) -> tuple[int, int]:
    """Pull iOS Full File System over USB SSH (iproxy) for jailbroken / checkm8 / palera1n devices."""
    import shutil
    import tarfile
    import time

    if not shutil.which("iproxy") or not shutil.which("ssh"):
        raise RuntimeError("Thiếu iproxy hoặc ssh client trong container để kéo iOS FFS")
    udid = udid_for(serial)
    ffs_dir = dest / "_ios_ffs"
    ffs_dir.mkdir(parents=True, exist_ok=True)
    st.update(log="Đang mở tunnel USB SSH (iproxy) tới iPhone jailbreak…")
    proxy = subprocess.Popen(["iproxy", str(ssh_port), "44", "-u", udid], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        time.sleep(1.5)
        tar_path = ffs_dir / "ios_ffs_var.tar"
        cmd = [
            "ssh", "-o", "StrictHostKeyChecking=no", "-o", "ConnectTimeout=8", "-p", str(ssh_port),
            "root@127.0.0.1", "tar -cf - /private/var/mobile /private/var/Keychains 2>/dev/null",
        ]
        with tar_path.open("wb") as out_f:
            proc = subprocess.run(cmd, stdout=out_f, stderr=subprocess.PIPE, timeout=1800)
        if proc.returncode != 0 or tar_path.stat().st_size < 1024:
            tar_path.unlink(missing_ok=True)
            raise RuntimeError("Không kết nối được SSH root trên iPhone (cần jailbreak / checkm8 / palera1n + SSH)")
        with tarfile.open(tar_path) as tf:
            tf.extractall(ffs_dir)
        cnt = sum(1 for f in ffs_dir.rglob("*") if f.is_file())
        size = sum(f.stat().st_size for f in ffs_dir.rglob("*") if f.is_file())
        return cnt, size
    finally:
        proxy.terminate()
