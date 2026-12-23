"""Device discovery, imaging, extraction, status, and CRUD endpoints."""
import shutil
import subprocess
import threading
import time
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel

from data_pipeline.etl import indexer

from ..core.config import DATA, MIN_FREE, PACKAGES, UPLOADS, clean_name
from ..core.db import get_conn
from ..services import acquisition, android as android_svc, common as dev_common, device_info, ios as ios_svc, screen_agent, telegram_qr, usb as usb_svc
from .deps import audit, track_phone
from .files import _STORE_CASE  # ảnh/video/tài liệu… đếm đúng như mục Phân loại tệp bên trong

router = APIRouter()

# Icon ứng dụng trên thẻ thiết bị: điều kiện SQL (dùng chung cho số đếm và danh sách tệp /api/files?app=)
APP_SQL = {
    "zalo": "path ILIKE '%%/_chat/zalo/%%' OR path ILIKE '%%/_records/%%zalo%%' OR (kind IN ('chat','appdata') AND path ILIKE '%%zalo%%')",
    "messenger": "path ILIKE '%%/_chat/messenger/%%' OR path ILIKE '%%/_records/%%messenger%%' OR (kind IN ('chat','appdata') AND (path ILIKE '%%messenger%%' OR path ILIKE '%%com.facebook.orca%%'))",
    "facebook": "kind IN ('chat','appdata') AND (path ILIKE '%%com.facebook.katana%%' OR path ILIKE '%%/_chat/facebook/%%')",
    "telegram": "path ILIKE '%%/_chat/telegram/%%' OR path ILIKE '%%/_records/%%telegram%%' OR (kind IN ('chat','appdata') AND (path ILIKE '%%telegram%%' OR path ILIKE '%%org.telegram%%'))",
    "sms": "path ILIKE '%%/_chat/imessage/%%' OR path ILIKE '%%/_aqf/sms%%' OR path ILIKE '%%sms.db%%'",
    "photo": f"({_STORE_CASE}) = 'image'",
    "video": f"({_STORE_CASE}) = 'video'",
    "audio": f"({_STORE_CASE}) = 'audio'",
    "call": "path ILIKE '%%/_records/cuoc_goi%%' OR path ILIKE '%%/_records/danh_ba%%' OR path ILIKE '%%call_log%%' OR path ILIKE '%%CallHistory%%' OR (kind IN ('chat','appdata') AND path ILIKE '%%contacts%%')",
    "doc": f"({_STORE_CASE}) = 'document'",
    "wechat": "path ILIKE '%%/_chat/wechat/%%' OR path ILIKE '%%/_records/%%wechat%%' OR (kind IN ('chat','appdata') AND (path ILIKE '%%tencent.xin%%' OR path ILIKE '%%com.tencent.mm%%' OR path ILIKE '%%micromessenger%%'))",
    "viber": "path ILIKE '%%/_chat/viber/%%' OR path ILIKE '%%/_records/%%viber%%' OR (kind IN ('chat','appdata') AND path ILIKE '%%viber%%')",
    "whatsapp": "path ILIKE '%%/_chat/whatsapp/%%' OR path ILIKE '%%/_records/%%whatsapp%%' OR (kind IN ('chat','appdata') AND path ILIKE '%%whatsapp%%')",
    "instagram": "path ILIKE '%%/_records/%%instagram%%' OR (kind IN ('chat','appdata') AND (path ILIKE '%%com.instagram%%' OR path ILIKE '%%instagram%%'))",
    "tiktok": "path ILIKE '%%/_records/%%tiktok%%' OR (kind IN ('chat','appdata') AND (path ILIKE '%%tiktok%%' OR path ILIKE '%%zhiliaoapp.musically%%'))",
    "line": "kind IN ('chat','appdata') AND (path ILIKE '%%jp.naver.line%%' OR path ILIKE '%%/line/%%')",
    "map": "path ILIKE '%%/_records/ban_do%%' OR path ILIKE '%%group.com.apple.Maps/Maps/MapsSync%%' OR path ILIKE '%%com.google.android.apps.maps/databases/%%'",
    "email": "path ILIKE '%%.eml' OR path ILIKE '%%.mbox' OR path ILIKE '%%/Mail/Envelope Index%%' OR path ILIKE '%%com.google.android.gm/databases/%%'",
    "browser": "path ILIKE '%%/_records/man_hinh_chrome%%' OR path ILIKE '%%/_records/man_hinh_opera%%' OR path ILIKE '%%/_records/man_hinh_coccoc%%' OR path ILIKE '%%/_records/man_hinh_heytap_browser%%' OR (kind IN ('chat','appdata') AND (path ILIKE '%%com.android.chrome%%' OR path ILIKE '%%com.apple.mobilesafari%%' OR path ILIKE '%%History.db%%'))",
    "archive": f"({_STORE_CASE}) = 'archive'",
    "youtube": "path ILIKE '%%/_records/man_hinh_youtube%%' OR (kind IN ('chat','appdata') AND path ILIKE '%%youtube%%')",
    "x": "kind IN ('chat','appdata') AND (path ILIKE '%%twitter%%' OR path ILIKE '%%com.twitter%%')",
    "snapchat": "kind IN ('chat','appdata') AND path ILIKE '%%snapchat%%'",
    "threads": "kind IN ('chat','appdata') AND path ILIKE '%%threads%%'",
    "skype": "kind IN ('chat','appdata') AND (path ILIKE '%%skype%%' OR path ILIKE '%%teams%%')",
    "notes": "path ILIKE '%%/_records/ghi_chu/%%' OR path ILIKE '%%/_records/man_hinh_keep%%' OR path ILIKE '%%/_records/man_hinh_%%notes%%' OR path ILIKE '%%NoteStore.sqlite' OR path ILIKE '%%com.coloros.note/%%' OR path ILIKE '%%com.miui.notes/%%' OR path ILIKE '%%com.samsung.android.app.notes/%%' OR path ILIKE '%%com.google.android.keep/%%'",
    "calendar": "kind IN ('chat','appdata') AND path ILIKE '%%calendar%%'",
    "wifi": "path ILIKE '%%/_aqf/wifi%%' OR path ILIKE '%%/_records/wifi%%' OR path ILIKE '%%/_records/ket_noi_mang%%' OR path ILIKE '%%/com.apple.wifi.known-networks.plist' OR path ILIKE '%%/SystemConfiguration/com.apple.wifi%%.plist' OR path ILIKE '%%/WifiConfigStore%%.xml'",
    "wallet": "kind IN ('chat','appdata') AND (path ILIKE '%%wallet%%' OR path ILIKE '%%banking%%' OR path ILIKE '%%momo%%')",
    "apk": "kind = 'setting' OR path ILIKE '%%.apk'",
    "trash": "path ILIKE '%%/_recovered_trash/%%' OR path ILIKE '%%/_records/thung_rac%%' OR path ILIKE '%%/.trashed-%%' OR path ILIKE '%%/.Trash/%%' OR path ILIKE '%%/$Recycle.Bin/%%'",
    "ott_cache": "path ILIKE '%%/_recovered_ott_cache/%%' OR path ILIKE '%%/_records/cache_app_ott%%'",
}

# Mục là bản ghi: số trên icon = số dòng bản ghi (tin, cuộc gọi, liên hệ, mạng Wi-Fi, ghi chú), không phải số tệp.
# Đếm trên TỆP GỐC: text_content trong DB là bản đã làm sạch (bỏ dòng tin kèm tệp/ảnh) nên đếm thiếu.
import re as _re
_DATE_ROW = _re.compile(rb"^\d{4}-\d{2}-\d{2}", _re.M)
_WIFI_ROW = _re.compile(rb"^Wi-Fi \|", _re.M)
_CONTACT_ROW = _re.compile(rb"^(?!T\xc3\xaan \|)\S[^\n]*\|", _re.M)  # bỏ dòng tiêu đề "Tên | …"
_CHAT_APPS = ("zalo", "messenger", "telegram", "wechat", "viber", "whatsapp", "facebook")
ROW_RULES = [  # (mục, đoạn đường dẫn, regex 1 bản ghi; None = mỗi tệp 1 bản ghi)
    ("sms", "/_records/tin_nhan_sms", _DATE_ROW),
    ("sms", "/_chat/imessage/", _DATE_ROW),
    ("call", "/_records/cuoc_goi", _DATE_ROW),
    ("call", "/_records/danh_ba", _CONTACT_ROW),
    ("wifi", "/_records/", _WIFI_ROW),
    ("notes", "/_records/ghi_chu/", None),
    ("notes", "/_records/man_hinh_keep", _DATE_ROW),
    ("youtube", "/_records/man_hinh_youtube", _DATE_ROW),
    ("browser", "/_records/man_hinh_chrome", _DATE_ROW),
    ("browser", "/_records/man_hinh_opera", _DATE_ROW),
    ("browser", "/_records/man_hinh_coccoc", _DATE_ROW),
    ("browser", "/_records/man_hinh_heytap_browser", _DATE_ROW),
    *[(a, f"/_chat/{a}/", _DATE_ROW) for a in _CHAT_APPS],
    *[(a, f"/_records/da_nhan_tin_{a}", _DATE_ROW) for a in (*_CHAT_APPS, "instagram", "tiktok")],
    *[(a, f"/_records/danh_ba_{a}", _CONTACT_ROW) for a in (*_CHAT_APPS, "instagram", "tiktok")],
    *[(a, f"/_records/danh_ba_nhom_{a}", _CONTACT_ROW) for a in (*_CHAT_APPS, "instagram", "tiktok")],
]


def _row_counts(c, case: str) -> dict[str, dict[str, int]]:
    out: dict[str, dict[str, int]] = {}
    for r in c.execute(
        "SELECT device, path FROM files WHERE collection=%s AND (path LIKE '%%/_records/%%' OR path LIKE '%%/_chat/%%')",
        (case,),
    ).fetchall():
        low = r["path"].lower()
        rules = [(k, rx) for k, frag, rx in ROW_RULES if frag in low]
        if not rules:
            continue
        try:
            data = Path(r["path"]).read_bytes() if any(rx for _, rx in rules) else b""
        except OSError:
            continue
        d = out.setdefault(r["device"], {})
        for k, rx in rules:
            d[k] = d.get(k, 0) + (len(rx.findall(data)) if rx else 1)
    return out


_raw_cache: dict = {}
_est_cache: dict = {}


class DeviceReq(BaseModel):
    case: str
    name: str
    type: Literal["laptop", "hdd", "phone", "camera", "video", "other"]
    note: str | None = None
    subject_id: int | None = None


class DeviceDelReq(BaseModel):
    case: str
    name: str


class DeviceRenameReq(BaseModel):
    case: str
    name: str
    new_name: str


class DeviceActionReq(BaseModel):
    case: str
    device: str
    serial: str | None = None
    mode: str = "logical"  # logical | backup | ffs | edl | mtk | heimdall | fastboot
    backup_password: str = ""
    loader_path: str = ""
    app_pkg: str = ""
    max_steps: int = 40
    incremental: bool = False


class PullReq(BaseModel):
    case: str
    device: str
    serial: str | None = None


def _resolve_serial(serial: str | None) -> str:
    serial = serial or android_svc.adb_phone()
    if not serial:
        raise HTTPException(400, "Chưa có điện thoại nào cho phép gỡ lỗi USB. Bấm 'Cho phép' trên màn hình điện thoại rồi thử lại.")
    return serial


def _ensure_device(case: str, device: str, serial: str, dtype: str = "phone") -> None:
    with get_conn() as c:
        old = c.execute(
            "SELECT serial FROM devices WHERE case_name=%s AND name=%s",
            (case, device),
        ).fetchone()
        if old and old.get("serial") and old["serial"] != serial:
            raise HTTPException(409, f"tên '{device}' đã dùng cho máy khác (serial {old['serial']}) trong vụ án này")
        c.execute(
            "INSERT INTO devices(case_name, name, type, serial, note, created_at) "
            "VALUES (%s, %s, %s, %s, NULL, %s) "
            "ON CONFLICT (case_name, name) DO UPDATE SET type=EXCLUDED.type, serial=EXCLUDED.serial",
            (case, device, dtype, serial, indexer.now()),
        )
        if not old:
            audit(c, "device.create", f"{case}/{device}", dtype)


def _not_extracted(case: str, device: str) -> None:
    folder = str(UPLOADS / case / device)
    with get_conn() as c:
        has_files = c.execute(
            "SELECT 1 FROM files WHERE collection=%s AND device=%s LIMIT 1",
            (case, device),
        ).fetchone()
        run = c.execute(
            "SELECT status FROM index_runs WHERE folder=%s ORDER BY id DESC LIMIT 1",
            (folder,),
        ).fetchone()
        if has_files and run and run["status"] == "done":
            raise HTTPException(409, "thiết bị đã trích xuất, không trích xuất lại")


def _parse_estimate(ios: bool, out: str) -> dict:
    if ios:
        kv = dict(l.split(": ", 1) for l in out.splitlines() if ": " in l)
        cap, free = kv.get("TotalDataCapacity", ""), kv.get("TotalDataAvailable", "")
        return {"bytes": int(cap) - int(free) if cap.isdigit() and free.isdigit() else 0, "files": None}
    w = out.split()
    return {
        "bytes": int(w[0]) << 10 if w and w[0].isdigit() else 0,
        "files": int(w[-1]) if len(w) > 1 and w[-1].isdigit() else None,
    }


@router.get("/api/usb")
def usb_devices():
    return usb_svc.list_usb_devices(android_svc.adb_devices())


@router.get("/api/disk")
def block_devices():
    return usb_svc.list_block_devices()


@router.get("/api/phone/status")
def phone_status():
    devs = android_svc.adb_devices()
    bad = [d for d in devs if d["state"] != "device"]
    return {"devices": devs, "bad": bad}


@router.get("/api/phone/sim")
def phone_sim(serial: str | None = None):
    if not serial:
        serial = android_svc.adb_phone()
    track_phone(serial)
    if not serial:
        raise HTTPException(400, "Chưa có điện thoại nào cho phép gỡ lỗi USB. Bấm 'Cho phép' trên màn hình điện thoại rồi thử lại.")
    return {"serial": serial, "props": android_svc.sim_props(serial)}


def _fallback_model_file(q: str, ios: bool, name: str) -> Path | None:
    low = f"{q} {name}".lower()
    models_dir = device_info.MODEL_IMG
    candidates = []
    if ios or "iphone" in low:
        candidates = ["iphone-14", "iphone-13-pro", "iphone-12", "iphone-11-pro-max", "iphone-7"]
    elif "samsung" in low:
        candidates = ["samsung-galaxy-s23", "samsung-galaxy-s22", "samsung-a53"]
    elif "realme" in low:
        candidates = ["realme-5", "samsung-a53"]
    elif any(k in low for k in ("oppo", "oneplus", "vivo")):
        candidates = ["oppo-a5x", "oppo-reno-8", "realme-5", "samsung-a53"]
    elif any(k in low for k in ("xiaomi", "redmi", "poco")):
        candidates = ["xiaomi-redmi-note-12", "xiaomi-redmi-note-10"]
    elif "pixel" in low:
        candidates = ["pixel-6a"]
    else:
        candidates = ["samsung-a53", "iphone-14", "realme-5"]
    for slug in candidates:
        p = models_dir / slug
        if p.is_file() and p.stat().st_size > 0:
            return p
    return None


@router.get("/api/device-image")
def device_picture(serial: str = "", ios: bool = False, name: str = ""):
    q = device_info.device_query(serial, ios, name)
    if not q:
        q = name or ("iPhone" if ios else "Android")
    fp = device_info.model_file(q)
    miss = fp.with_suffix(".miss")
    if not fp.exists():
        if not (miss.exists() and time.time() - miss.stat().st_mtime < 3600):
            fp.parent.mkdir(parents=True, exist_ok=True)
            img = device_info.wiki_image(q)
            if img:
                fp.write_bytes(img)
            else:
                try:
                    miss.touch()
                except OSError:
                    pass
    if not fp.exists():
        fb = _fallback_model_file(q, ios, name)
        if not fb:
            raise HTTPException(404, "no image")
        fp = fb
    head = fp.read_bytes()[:8]
    ctype = "image/png" if head.startswith(b"\x89PNG") else ("image/gif" if head.startswith(b"GIF") else "image/jpeg")
    return Response(content=fp.read_bytes(), media_type=ctype, headers={"Cache-Control": "public, max-age=86400"})


@router.get("/api/device/estimate")
def device_estimate(serial: str):
    if serial in _est_cache:
        return _est_cache[serial]
    if disk := usb_svc.disk_of(serial, android_svc.adb_devices()):
        if not disk["size"]:
            raise HTTPException(503, "Khe chưa có thẻ nhớ")
        _est_cache[serial] = r = {"bytes": usb_svc.disk_used(f"/dev/{disk['block']}", disk["size"]), "files": None}
        return r
    ios = ios_svc.is_ios(serial)
    if not ios:
        why = android_svc.adb_ready(serial)
        if why:
            raise HTTPException(503, why)
    try:
        r = ios_svc.estimate_ios(serial) if ios else android_svc.estimate_android(serial)
    except (OSError, subprocess.SubprocessError) as e:
        raise HTTPException(503, dev_common.short_err(str(e)))
    if r.returncode:
        raise HTTPException(503, dev_common.short_err(r.stderr or r.stdout))
    est = _parse_estimate(ios, r.stdout)
    if est["bytes"]:
        _est_cache[serial] = est
    return est


_dev_stats_cache: dict[str, tuple[tuple[int, int], dict, dict]] = {}


@router.get("/api/devices")
def list_devices(case: str):
    if case == "__all__":
        with get_conn() as c:
            all_cases = [item["name"] for item in indexer.cases(c)]
        items_all, unassigned_all = [], 0
        for cname in all_cases:
            if cname == "__all__":
                continue
            res = list_devices(cname)
            for it in res.get("items", []):
                items_all.append({**it, "case_name": cname})
            unassigned_all += int(res.get("unassigned") or 0)
        return {"items": items_all, "unassigned": unassigned_all}
    with get_conn() as c:
        r = indexer.devices(c, case)
        sig_row = c.execute("SELECT COUNT(*) AS n, COALESCE(MAX(id), 0) AS mx FROM files WHERE collection=%s", (case,)).fetchone()
        sig = (int(sig_row["n"]), int(sig_row["mx"]))
        cached = _dev_stats_cache.get(case)
        if cached and cached[0] == sig:
            sizes, app_counts = cached[1], cached[2]
        else:
            sizes = {}
            app_counts = {}
            for row in c.execute(
                "SELECT device, SUM(size) AS sz, " + ", ".join(f"COUNT(*) FILTER (WHERE {w}) AS {k}" for k, w in APP_SQL.items())
                + " FROM files WHERE collection=%s GROUP BY device",
                (case,),
            ).fetchall():
                sizes[row["device"]] = row["sz"]
                app_counts[row["device"]] = {k: int(row[k] or 0) for k in APP_SQL}
            for dev, rc in _row_counts(c, case).items():
                ac = app_counts.setdefault(dev, {})
                for k, n in rc.items():
                    if n:  # chưa dựng được bản ghi (vd chỉ có tệp gốc sms.db) thì giữ số tệp để không giấu dữ liệu
                        ac[k] = n
            from .files import list_locations  # Bản đồ/GPS = đúng số điểm trang Bản đồ (lọc 0,0 + gộp trùng)
            for dev, ac in app_counts.items():
                if dev and (n := len(list_locations(case, dev)["items"])):
                    ac["map"] = n
            _dev_stats_cache[case] = (sig, sizes, app_counts)
        id_map = {row["name"]: row["id"] for row in c.execute("SELECT id, name FROM devices WHERE case_name=%s", (case,)).fetchall()}
        for d in r["items"]:
            src = UPLOADS / case / d["name"]
            pkg = c.execute(
                "SELECT id, sha256, name FROM packages WHERE source=%s AND status IN ('done','verified') ORDER BY id DESC LIMIT 1",
                (str(src),),
            ).fetchone() or {}
            run = c.execute(
                "SELECT status, done, total, message FROM index_runs WHERE folder=%s ORDER BY id DESC LIMIT 1",
                (str(src),),
            ).fetchone()
            finished = bool(run and run["status"] == "done")
            raw_count, raw_size = (0, 0)
            if not finished:
                key = (str(src), pkg.get("sha256"))
                if key not in _raw_cache:
                    _raw_cache[key] = dev_common.tree(src) if src.is_dir() else (0, 0)
                raw_count, raw_size = _raw_cache[key]
            # Thu hỏng ngay từ đầu (iPhone chưa bấm Tin cậy/chưa nhập mật mã): chỉ có _ios_info.txt -> vẫn là máy mới, không phải "thu dở"
            nothing = not finished and not pkg and (d["count"] or 0) <= 1 and src.is_dir() and not any(
                f.is_file() and f.name != "_ios_info.txt" for f in src.rglob("*"))
            d.update(
                id=id_map.get(d["name"]), image_id=pkg.get("id"), image_sha256=pkg.get("sha256"), image_name=pkg.get("name"),
                stage="new" if nothing else ("done" if finished else "partial") if d["count"] else ("imaged" if pkg else ("partial" if raw_count else "new")),
                size=sizes.get(d["name"]) or 0, app_counts=app_counts.get(d["name"], {}), info=device_info.dev_info(src), index_run=dict(run) if run else None,
            )
            if not finished:
                d["raw_count"], d["raw_size"] = raw_count, raw_size
    return r


@router.post("/api/devices")
def create_device(req: DeviceReq):
    name = clean_name(req.name)
    if not name:
        raise HTTPException(400, "thiếu tên thiết bị")
    note = (req.note or "").strip()[:200] or None
    with get_conn() as c:
        if not any(item["name"] == req.case for item in indexer.cases(c)):
            raise HTTPException(404, "không có vụ án")
        c.execute(
            "INSERT INTO devices(case_name, name, type, note, subject_id, created_at) VALUES (%s, %s, %s, %s, %s, %s) "
            "ON CONFLICT (case_name, name) DO UPDATE SET type=EXCLUDED.type, "
            "note=COALESCE(EXCLUDED.note, devices.note), "
            "subject_id=COALESCE(EXCLUDED.subject_id, devices.subject_id)",
            (req.case, name, req.type, note, req.subject_id, indexer.now()),
        )
        audit(c, "device.create", f"{req.case}/{name}", req.type)
        return next(d for d in indexer.devices(c, req.case)["items"] if d["name"] == name)


@router.post("/api/devices/delete")
def delete_device(req: DeviceDelReq):
    with acquisition.scan_lock:
        if acquisition.is_scan_running() or any(s["running"] for s in dev_common.all_states().values()):
            raise HTTPException(409, "đang index hoặc kéo dữ liệu, thử lại sau")
        name = clean_name(req.name)
        src = UPLOADS / req.case / name
        old_dir = DATA / ".old" / req.case / name
        with get_conn() as c:
            if c.execute("SELECT 1 FROM review_sources s JOIN cases c ON c.id=s.case_id WHERE c.name=%s AND s.device=%s AND s.state='running'",(req.case, req.name)).fetchone():
                raise HTTPException(409,"Đang nhập nguồn")
            if req.name not in [d["name"] for d in indexer.devices(c, req.case)["items"]]:
                raise HTTPException(404, "không có thiết bị")
            key = (req.case, req.name)
            rows = c.execute("SELECT thumb FROM files WHERE collection=%s AND device=%s", key).fetchall()
            pkgs = c.execute("SELECT name FROM packages WHERE case_name=%s AND source=%s", (req.case, str(src))).fetchall()
            c.execute("DELETE FROM files WHERE collection=%s AND device=%s", key)
            c.execute("DELETE FROM packages WHERE case_name=%s AND source=%s", (req.case, str(src)))
            c.execute("DELETE FROM syncs WHERE case_name=%s AND device=%s", key)
            c.execute("DELETE FROM cds_docs WHERE case_name=%s AND device=%s", key)
            c.execute("DELETE FROM sessions WHERE case_name=%s AND device=%s", key)
            c.execute("DELETE FROM index_runs WHERE folder=%s", (str(src),))
            c.execute("DELETE FROM devices WHERE case_name=%s AND name=%s", key)
            audit(c, "device.delete", f"{req.case}/{req.name}")

        # dữ liệu thiết bị vào thùng rác (dọn thùng rác mới xoá hẳn); thumb tạo lại được nên xoá luôn
        trash = DATA / "trash" / f"{indexer.now().replace(':', '')}-{clean_name(req.case)}-{clean_name(req.name)}"

        def _cleanup_files():
            for r in rows:
                if r["thumb"]:
                    (DATA / r["thumb"]).unlink(missing_ok=True)
            moves = [(f, "packages") for pkg in pkgs for f in (PACKAGES / pkg["name"], (PACKAGES / pkg["name"]).with_suffix(".manifest.json"))]
            moves += [(src, "uploads"), (old_dir, "old")]
            for f, sub in moves:
                if f.exists():
                    (trash / sub).mkdir(parents=True, exist_ok=True)
                    shutil.move(f, trash / sub / f.name)

        threading.Thread(target=_cleanup_files, daemon=True).start()
        for k in [k for k in _raw_cache if k[0] == str(src)]:
            _raw_cache.pop(k, None)
        with dev_common._pull_lock:
            dev_common.pull_states.pop(f"{req.case}/{req.name}", None)
    return {"deleted": len(rows), "trashed": len(rows), "trash": str(trash)}


@router.post("/api/devices/rename")
def rename_device(req: DeviceRenameReq):
    new_name = clean_name(req.new_name)
    if not new_name:
        raise HTTPException(400, "thiếu tên thiết bị mới")
    if new_name == req.name:
        return {"renamed": False, "name": new_name}
    old_src, new_src = UPLOADS / req.case / req.name, UPLOADS / req.case / new_name
    with acquisition.scan_lock:
        if acquisition.is_scan_running() or any(s["running"] for s in dev_common.all_states().values()):
            raise HTTPException(409, "đang index hoặc kéo dữ liệu, thử lại sau")
        if old_src.exists() and new_src.exists():
            raise HTTPException(409, "thư mục thiết bị mới đã tồn tại")
        with get_conn() as c:
            existing = [d["name"] for d in indexer.devices(c, req.case)["items"]]
            if req.name not in existing:
                raise HTTPException(404, "không có thiết bị")
            if new_name in existing:
                raise HTTPException(409, "tên thiết bị đã tồn tại")
            if c.execute("SELECT 1 FROM review_sources s JOIN cases c ON c.id=s.case_id WHERE c.name=%s AND s.device=%s AND s.state='running'",(req.case, req.name)).fetchone():
                raise HTTPException(409,"Đang nhập nguồn")
            if old_src.exists():
                old_src.rename(new_src)
            old_str, new_str = str(old_src), str(new_src)
            old_prefix, new_prefix = f"{old_str}/", f"{new_str}/"
            c.execute(
                "UPDATE files SET device=%s, "
                "path=CASE WHEN LEFT(path, %s)=%s THEN %s || SUBSTRING(path FROM %s) ELSE path END "
                "WHERE collection=%s AND device=%s",
                (new_name, len(old_prefix), old_prefix, new_prefix, len(old_prefix) + 1, req.case, req.name),
            )
            c.execute("UPDATE review_sources SET device=%s, root=CASE WHEN starts_with(root,%s) THEN %s || substring(root from %s) ELSE root END WHERE case_id=(SELECT id FROM cases WHERE name=%s) AND device=%s", (new_name,old_prefix,new_prefix,len(old_prefix)+1,req.case,req.name))
            c.execute("UPDATE packages SET source=%s WHERE source=%s", (new_str, old_str))
            c.execute("UPDATE index_runs SET folder=%s WHERE folder=%s", (new_str, old_str))
            c.execute("UPDATE devices SET name=%s WHERE case_name=%s AND name=%s", (new_name, req.case, req.name))
            c.execute("UPDATE sessions SET device=%s WHERE case_name=%s AND device=%s", (new_name, req.case, req.name))
            c.execute("UPDATE syncs SET device=%s WHERE case_name=%s AND device=%s", (new_name, req.case, req.name))
            audit(c, "device.rename", f"{req.case}/{req.name} -> {new_name}")
        dev_common.rename_state(req.case, req.name, new_name)
        for k in [k for k in _raw_cache if k[0] == old_str]:
            _raw_cache.pop(k, None)
    return {"renamed": True, "name": new_name}


@router.post("/api/device/image")
def device_image(req: DeviceActionReq):
    case, device = clean_name(req.case), clean_name(req.device)
    if case == "__all__":
        raise HTTPException(400, "Vui lòng vào một vụ án cụ thể trước khi thu thập")
    if not req.incremental:
        _not_extracted(case, device)
    elif dev_common.dev_state(case, device).get("running"):
        raise HTTPException(409, "thiết bị đang thu thập")
    serial = req.serial
    method, disk = acquisition.select_source(serial)
    need = MIN_FREE + (2 * usb_svc.disk_used(f"/dev/{disk['block']}", disk["size"]) if disk else 0)
    if shutil.disk_usage(DATA).free < need:
        raise HTTPException(507, f"ổ dữ liệu không đủ chỗ (cần {need / 2**30:.0f} GB trống)")
    _ensure_device(case, device, serial, "hdd" if disk else "phone")
    dest = UPLOADS / case / device
    if not dest.exists():
        with get_conn() as c:
            r = c.execute("SELECT path FROM files WHERE collection=%s AND device=%s LIMIT 1", (case, device)).fetchone()
        if r and r.get("path"):
            p_str = str(Path(r["path"]).resolve())
            marker = f"/{device}/"
            if marker in p_str:
                old_dev_dir = Path(p_str.split(marker, 1)[0]) / device
                if old_dev_dir.is_dir() and old_dev_dir != dest:
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    old_dev_dir.rename(dest)
                    op, np = f"{old_dev_dir}/", f"{dest}/"
                    with get_conn() as c:
                        c.execute("UPDATE files SET path=%s || SUBSTRING(path FROM %s) WHERE collection=%s AND device=%s AND LEFT(path, %s)=%s", (np, len(op) + 1, case, device, len(op), op))
    for k in [k for k in _raw_cache if k[0] == str(dest)]:
        _raw_cache.pop(k, None)
    dev_common.claim(case, device, serial)
    threading.Thread(target=acquisition.acquire_then_extract, args=(serial, case, device, dest, method, req.mode, req.backup_password, req.loader_path, req.app_pkg, req.max_steps, req.incremental), daemon=True).start()
    with get_conn() as c:
        audit(c, "device.image", f"{case}/{device}", method)
    return {"status": "started", "serial": serial}


@router.post("/api/device/extract")
def device_extract(req: DeviceActionReq):
    case, device = clean_name(req.case), clean_name(req.device)
    dest = UPLOADS / case / device
    if not dest.is_dir():
        raise HTTPException(400, "chưa đóng image cho thiết bị này")
    for k in [k for k in _raw_cache if k[0] == str(dest)]:
        _raw_cache.pop(k, None)
    partial_acq = (dest / "_ios_backup").is_dir() and not any((dest / "_ios_backup").glob("*/Manifest.db"))
    dev_common.claim(case, device)
    threading.Thread(target=acquisition.extract_worker, args=(case, device, dest, partial_acq), daemon=True).start()
    with get_conn() as c:
        audit(c, "device.extract", f"{case}/{device}")
    return {"status": "started"}




@router.post("/api/device/package")
def device_package(req: DeviceActionReq):
    case, device = clean_name(req.case), clean_name(req.device)
    dest = UPLOADS / case / device
    if not dest.is_dir():
        raise HTTPException(400, "chưa có dữ liệu thiết bị để đóng gói")
    dev_common.claim(case, device)
    threading.Thread(target=acquisition.package_worker, args=(case, device, dest), daemon=True).start()
    with get_conn() as c:
        audit(c, "device.package", f"{case}/{device}")
    return {"status": "started"}

@router.get("/api/device/status")
def device_status():
    items = []
    for s in dev_common.all_states().values():
        d = dict(s)
        d["screen_apps"] = screen_agent.app_states_for(d.get("serial"))
        items.append(d)
    return {"items": items}


@router.post("/api/pull")
def pull_phone(req: PullReq):
    if any(s["running"] for s in dev_common.all_states().values()):
        raise HTTPException(409, "đang kéo dữ liệu, chờ xong")
    case, device = clean_name(req.case), clean_name(req.device)
    _not_extracted(case, device)
    serial = req.serial
    method, disk = acquisition.select_source(serial)
    _ensure_device(case, device, serial, "hdd" if disk else "phone")
    if shutil.disk_usage(DATA).free < MIN_FREE:
        raise HTTPException(507, "ổ dữ liệu sắp đầy (< 5 GB trống)")
    dest = UPLOADS / case / device
    dev_common.claim(case, device, serial)
    threading.Thread(target=acquisition.acquire_then_extract, args=(serial, case, device, dest, method), daemon=True).start()
    with get_conn() as c:
        audit(c, "pull.start", f"{case}/{device}", method)
    return {"status": "started", "serial": serial}


@router.get("/api/pull/status")
def pull_status():
    states = list(dev_common.all_states().values())
    active = next((s for s in states if s["running"]), None) or (states[-1] if states else None)
    if not active:
        return {
            "running": False, "device": None, "phase": None, "files": 0, "total_files": 0,
            "bytes": 0, "total_bytes": 0, "pct": 0, "done": False, "error": None, "log": "",
        }
    s = dict(active)
    if s["phase"] == "index":
        s["index"] = indexer.last_run() or {"status": "idle"}
    return s


class ScreenAgentReq(BaseModel):
    case: str
    device: str
    serial: str | None = None
    app: str = ""
    direction: Literal["up", "down"] = "up"
    max_steps: int = 30


@router.post("/api/device/screen-agent/start")
def screen_agent_start(req: ScreenAgentReq):
    case, device = clean_name(req.case), clean_name(req.device)
    serial = _resolve_serial(req.serial)
    _ensure_device(case, device, serial, "phone")
    dest = UPLOADS / case / device
    dest.mkdir(parents=True, exist_ok=True)
    steps = max(1, min(int(req.max_steps), 200))
    try:
        st = screen_agent.start(serial, case, device, dest, req.app.strip(), req.direction, steps)
    except RuntimeError as e:
        raise HTTPException(409, str(e)) from e
    with get_conn() as c:
        audit(c, "device.screen_agent", f"{case}/{device} app={req.app or 'current'} dir={req.direction}")
    return st


@router.post("/api/device/screen-agent/stop")
def screen_agent_stop():
    return screen_agent.stop()


@router.get("/api/device/screen-agent/status")
def screen_agent_status():
    return screen_agent.status()



class TelegramQrStartReq(BaseModel):
    case: str
    device: str
    api_id: int | None = None
    api_hash: str | None = None


class TelegramQrPwReq(BaseModel):
    password: str


@router.post("/api/telegram/qr/start")
def telegram_qr_start(req: TelegramQrStartReq):
    _ensure_device(req.case, req.device)
    try:
        st = telegram_qr.start_qr(req.case, req.device, req.api_id, req.api_hash)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    audit("telegram_qr_start", f"{req.case}/{req.device}")
    return st


@router.post("/api/telegram/qr/password")
def telegram_qr_password(req: TelegramQrPwReq):
    return telegram_qr.submit_password(req.password)


@router.get("/api/telegram/qr/status")
def telegram_qr_status():
    return telegram_qr.get_status()


@router.post("/api/telegram/qr/cancel")
def telegram_qr_cancel():
    return telegram_qr.cancel_qr()


@router.get("/api/device/physical-tools")
def device_physical_tools():
    from ..services import physical_ffs
    return physical_ffs.probe_tools()


@router.get("/api/sim/readers")
def sim_readers():
    from ..services import sim_reader
    return sim_reader.probe_sim_readers()


class CloudPullReq(BaseModel):
    case: str
    device: str
    provider: str  # icloud | google | meta
    username: str = ""
    password: str = ""
    twofa_code: str = ""
    token: str = ""


@router.post("/api/cloud/pull")
def cloud_pull_endpoint(req: CloudPullReq):
    from ..services import cloud_pull
    case, device = clean_name(req.case), clean_name(req.device)
    if case == "__all__":
        raise HTTPException(400, "Vui lòng vào một vụ án cụ thể trước khi thu thập Cloud")
    _ensure_device(case, device, f"cloud://{req.provider}", "other")
    dest = UPLOADS / case / device
    dest.mkdir(parents=True, exist_ok=True)
    res = (
        cloud_pull.pull_icloud(req.username, req.password, dest, req.twofa_code)
        if req.provider == "icloud"
        else cloud_pull.pull_token_json(req.provider, req.token, dest)
    )
    if res.get("ok"):
        threading.Thread(
            target=indexer.scan,
            args=(str(dest), str(DATA), None, case, device),
            kwargs={"ai": False},
            daemon=True,
        ).start()
    return res


class LaptopAcqReq(BaseModel):
    case: str
    device: str
    host: str
    port: int = 22
    username: str
    password: str = ""
    key_path: str = ""
    pull_logs: bool = True


@router.post("/api/laptop/acquire")
def laptop_acquire(req: LaptopAcqReq):
    case, device = clean_name(req.case), clean_name(req.device)
    if case == "__all__":
        raise HTTPException(400, "Vui lòng vào một vụ án cụ thể trước khi thu thập")
    _not_extracted(case, device)
    _ensure_device(case, device, f"ssh://{req.host}:{req.port}", "laptop")
    dest = UPLOADS / case / device
    for k in [k for k in _raw_cache if k[0] == str(dest)]:
        _raw_cache.pop(k, None)
    dev_common.claim(case, device, f"ssh://{req.host}:{req.port}")
    from ..services import laptop as laptop_svc
    threading.Thread(
        target=acquisition.acquire_custom_then_extract,
        args=(case, device, dest, "laptop_ssh", lambda st: laptop_svc.collect_laptop_ssh(
            req.host, req.port, req.username, dest, password=req.password, key_path=req.key_path, pull_logs=req.pull_logs, st=st
        )),
        daemon=True,
    ).start()
    with get_conn() as c:
        audit(c, "laptop.acquire", f"{case}/{device}", f"{req.username}@{req.host}:{req.port}")
    return {"status": "started", "device": device}


class VideoCaptureReq(BaseModel):
    case: str
    device: str
    url: str
    duration_sec: int = 30
    fps: float = 1.0


@router.post("/api/video/capture")
def video_capture(req: VideoCaptureReq):
    case, device = clean_name(req.case), clean_name(req.device)
    if case == "__all__":
        raise HTTPException(400, "Vui lòng vào một vụ án cụ thể trước khi thu thập")
    _not_extracted(case, device)
    _ensure_device(case, device, req.url[:80], "video")
    dest = UPLOADS / case / device
    for k in [k for k in _raw_cache if k[0] == str(dest)]:
        _raw_cache.pop(k, None)
    dev_common.claim(case, device, req.url[:80])
    from ..services import video_capture as vid_svc
    threading.Thread(
        target=acquisition.acquire_custom_then_extract,
        args=(case, device, dest, "video_stream", lambda st: vid_svc.capture_video_stream(
            req.url, dest, duration_sec=req.duration_sec, fps=req.fps, st=st
        )),
        daemon=True,
    ).start()
    with get_conn() as c:
        audit(c, "video.capture", f"{case}/{device}", req.url[:120])
    return {"status": "started", "device": device}
