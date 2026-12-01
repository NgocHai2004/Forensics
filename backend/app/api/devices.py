"""Device discovery, imaging, extraction, status, and CRUD endpoints."""
import shutil
import subprocess
import threading
import time
from typing import Literal

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel

from data_pipeline.etl import indexer

from ..core.config import DATA, MIN_FREE, UPLOADS, clean_name
from ..core.db import get_conn
from ..services import acquisition, android as android_svc, common as dev_common, device_info, ios as ios_svc, usb as usb_svc
from .deps import audit, to_trash, track_phone

router = APIRouter()

_raw_cache: dict = {}
_est_cache: dict = {}


class DeviceReq(BaseModel):
    case: str
    name: str
    type: Literal["laptop", "hdd", "phone", "camera", "video", "other"]
    note: str | None = None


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
    with get_conn() as c:
        if c.execute("SELECT 1 FROM files WHERE collection=%s AND device=%s LIMIT 1", (case, device)).fetchone():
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


@router.get("/api/device-image")
def device_picture(serial: str = "", ios: bool = False, name: str = ""):
    q = device_info.device_query(serial, ios, name)
    if not q:
        raise HTTPException(404, "no model")
    fp = device_info.model_file(q)
    miss = fp.with_suffix(".miss")
    if not fp.exists():
        if miss.exists() and time.time() - miss.stat().st_mtime < 3600:
            raise HTTPException(404, "no image")
        fp.parent.mkdir(parents=True, exist_ok=True)
        img = device_info.wiki_image(q)
        if not img:
            miss.touch()
            raise HTTPException(404, "no image")
        fp.write_bytes(img)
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


@router.get("/api/devices")
def list_devices(case: str):
    with get_conn() as c:
        r = indexer.devices(c, case)
        sizes = {}
        app_counts = {}
        for row in c.execute(
            """SELECT device, SUM(size) AS sz,
                      COUNT(*) FILTER (WHERE path ILIKE '%%/_chat/zalo/%%' OR path ILIKE '%%zalo%%') AS zalo,
                      COUNT(*) FILTER (WHERE path ILIKE '%%/_chat/messenger/%%' OR path ILIKE '%%messenger%%') AS messenger,
                      COUNT(*) FILTER (WHERE path ILIKE '%%facebook%%' OR path ILIKE '%%katana%%') AS facebook,
                      COUNT(*) FILTER (WHERE path ILIKE '%%telegram%%') AS telegram,
                      COUNT(*) FILTER (WHERE path ILIKE '%%/_chat/imessage/%%' OR path ILIKE '%%/_aqf/sms%%' OR path ILIKE '%%sms.db%%') AS sms,
                      COUNT(*) FILTER (WHERE kind = 'image') AS photo,
                      COUNT(*) FILTER (WHERE kind = 'video') AS video,
                      COUNT(*) FILTER (WHERE kind = 'audio') AS audio,
                      COUNT(*) FILTER (WHERE path ILIKE '%%/_records/cuoc_goi%%' OR path ILIKE '%%/_records/danh_ba%%' OR path ILIKE '%%call_log%%' OR path ILIKE '%%CallHistory%%' OR path ILIKE '%%contacts%%') AS call,
                      COUNT(*) FILTER (WHERE kind = 'document') AS doc
               FROM files WHERE collection=%s GROUP BY device""",
            (case,),
        ).fetchall():
            sizes[row["device"]] = row["sz"]
            app_counts[row["device"]] = {k: int(row[k] or 0) for k in ("zalo", "messenger", "facebook", "telegram", "sms", "photo", "video", "audio", "call", "doc")}
        for d in r["items"]:
            src = UPLOADS / case / d["name"]
            pkg = c.execute(
                "SELECT id, sha256, name FROM packages WHERE source=%s AND status='done' ORDER BY id DESC LIMIT 1",
                (str(src),),
            ).fetchone() or {}
            run = c.execute(
                "SELECT status, done, total, message FROM index_runs WHERE folder=%s ORDER BY id DESC LIMIT 1",
                (str(src),),
            ).fetchone()
            finished = bool(run and run["status"] == "done")
            d.update(
                image_id=pkg.get("id"), image_sha256=pkg.get("sha256"), image_name=pkg.get("name"),
                stage=("done" if finished else "partial") if d["count"] else "imaged" if pkg else "new",
                size=sizes.get(d["name"]) or 0, app_counts=app_counts.get(d["name"], {}), info=device_info.dev_info(src), index_run=dict(run) if run else None,
            )
            if not finished:
                key = (str(src), d["image_sha256"])
                if key not in _raw_cache:
                    _raw_cache[key] = dev_common.tree(src) if src.is_dir() else (0, 0)
                d["raw_count"], d["raw_size"] = _raw_cache[key]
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
            "INSERT INTO devices(case_name, name, type, note, created_at) VALUES (%s, %s, %s, %s, %s) "
            "ON CONFLICT (case_name, name) DO UPDATE SET type=EXCLUDED.type, "
            "note=COALESCE(EXCLUDED.note, devices.note)",
            (req.case, name, req.type, note, indexer.now()),
        )
        audit(c, "device.create", f"{req.case}/{name}", req.type)
        return next(d for d in indexer.devices(c, req.case)["items"] if d["name"] == name)


@router.post("/api/devices/delete")
def delete_device(req: DeviceDelReq):
    with acquisition.scan_lock:
        if acquisition.is_scan_running() or any(s["running"] for s in dev_common.all_states().values()):
            raise HTTPException(409, "đang index hoặc kéo dữ liệu, thử lại sau")
        with get_conn() as c:
            if req.name not in [d["name"] for d in indexer.devices(c, req.case)["items"]]:
                raise HTTPException(404, "không có thiết bị")
            key = (req.case, req.name)
            rows = c.execute("SELECT path, thumb FROM files WHERE collection=%s AND device=%s", key).fetchall()
            c.execute("DELETE FROM files WHERE collection=%s AND device=%s", key)
            c.execute("DELETE FROM devices WHERE case_name=%s AND name=%s", key)
            audit(c, "device.delete", f"{req.case}/{req.name}")
    return to_trash([(r["path"], r["thumb"]) for r in rows])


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
    _not_extracted(case, device)
    serial = _resolve_serial(req.serial)
    disk = usb_svc.disk_of(serial, android_svc.adb_devices())
    if disk and not disk["size"]:
        raise HTTPException(400, "Khe chưa có thẻ nhớ")
    need = MIN_FREE + (2 * usb_svc.disk_used(f"/dev/{disk['block']}", disk["size"]) if disk else 0)
    if shutil.disk_usage(DATA).free < need:
        raise HTTPException(507, f"ổ dữ liệu không đủ chỗ (cần {need / 2**30:.0f} GB trống)")
    _ensure_device(case, device, serial, "hdd" if disk else "phone")
    dest = UPLOADS / case / device
    dev_common.claim(case, device, serial)
    threading.Thread(target=acquisition.acquire_then_extract, args=(serial, case, device, dest), daemon=True).start()
    with get_conn() as c:
        audit(c, "device.image", f"{case}/{device}")
    return {"status": "started", "serial": serial}


@router.post("/api/device/extract")
def device_extract(req: DeviceActionReq):
    case, device = clean_name(req.case), clean_name(req.device)
    dest = UPLOADS / case / device
    if not dest.is_dir():
        raise HTTPException(400, "chưa đóng image cho thiết bị này")
    dev_common.claim(case, device)
    threading.Thread(target=acquisition.extract_worker, args=(case, device, dest), daemon=True).start()
    with get_conn() as c:
        audit(c, "device.extract", f"{case}/{device}")
    return {"status": "started"}


@router.get("/api/device/status")
def device_status():
    return {"items": list(dev_common.all_states().values())}


@router.post("/api/pull")
def pull_phone(req: PullReq):
    if any(s["running"] for s in dev_common.all_states().values()):
        raise HTTPException(409, "đang kéo dữ liệu, chờ xong")
    case, device = clean_name(req.case), clean_name(req.device)
    _not_extracted(case, device)
    serial = _resolve_serial(req.serial)
    _ensure_device(case, device, serial)
    if shutil.disk_usage(DATA).free < MIN_FREE:
        raise HTTPException(507, "ổ dữ liệu sắp đầy (< 5 GB trống)")
    dest = UPLOADS / case / device
    dev_common.claim(case, device, serial)
    threading.Thread(target=acquisition.acquire_then_extract, args=(serial, case, device, dest), daemon=True).start()
    with get_conn() as c:
        audit(c, "pull.start", f"{case}/{device}")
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
