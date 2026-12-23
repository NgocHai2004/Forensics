from fastapi import Depends
from .review import actor
"""System telemetry, audit log, sessions, packaging, CDS sync, and CSV export endpoints."""
import json
import os
import shutil
import subprocess
import threading
import time

from fastapi import APIRouter, HTTPException, Query
from fastapi import Path as PathParam
from fastapi.responses import FileResponse
from pydantic import BaseModel

from data_pipeline.etl import indexer

from ..core.config import DATA, PACKAGES, UPLOADS, clean_name
from ..core.db import get_conn
from ..services import cds_sync, packaging
from .deps import audit, csv_response

router = APIRouter()


class ImageReq(BaseModel):
    case: str
    device: str | None = None


class SyncReq(BaseModel):
    case: str
    devices: list[str]
    files: dict[str, list[int]] | None = None


def _cpu_times():
    with open("/proc/stat") as f:
        v = [int(x) for x in f.readline().split()[1:]]
    return v[3] + v[4], sum(v)


@router.get("/api/system")
def system():
    i0, t0 = _cpu_times()
    time.sleep(0.25)
    i1, t1 = _cpu_times()
    with open("/proc/meminfo") as f:
        mem = {k: int(v.split()[0]) << 10 for k, v in (line.split(":", 1) for line in f)}
    disk = shutil.disk_usage(DATA)
    gpu = None
    try:
        out = subprocess.run(
            ["nvidia-smi", "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu", "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=3, check=True,
        ).stdout
        name, util, used, total, temp = [x.strip() for x in out.splitlines()[0].split(",")]
        gpu = {"name": name, "util": int(util), "mem_used": int(used) << 20, "mem_total": int(total) << 20, "temp": int(temp)}
    except (OSError, subprocess.SubprocessError, ValueError, IndexError):
        pass
    return {
        "cpu": round(100 * (1 - (i1 - i0) / max(t1 - t0, 1))),
        "cores": os.cpu_count(),
        "load": os.getloadavg()[0],
        "ram": {"used": mem["MemTotal"] - mem["MemAvailable"], "total": mem["MemTotal"]},
        "disk": {"used": disk.used, "total": disk.total},
        "gpu": gpu,
    }


@router.get("/api/sync")
def sync_list(case: str):
    with get_conn() as c:
        rows = c.execute("SELECT * FROM syncs WHERE case_name=%s ORDER BY id ASC", (clean_name(case),)).fetchall()
    last = {s["device"]: dict(s) for s in rows}
    return {"items": list(last.values())}


@router.get("/api/sync/state")
def sync_state(case: str | None = None):
    """sending = đang chờ/đang gửi; done = lần gửi xong gần nhất mới hơn mọi tệp đã lập chỉ mục; none = chưa gửi / có tệp mới."""
    sql = """SELECT d.case_name, d.name AS device, s.status, s.sent, s.total,
               (SELECT MAX(finished_at) FROM syncs x WHERE x.case_name=d.case_name AND x.device=d.name AND x.status='done') AS fin,
               (SELECT MAX(indexed_at) FROM files f WHERE f.collection=d.case_name AND f.device=d.name) AS idx
             FROM devices d
             LEFT JOIN LATERAL (SELECT status, sent, total FROM syncs x WHERE x.case_name=d.case_name AND x.device=d.name
                                ORDER BY id DESC LIMIT 1) s ON true""" + (" WHERE d.case_name=%s" if case else "")
    with get_conn() as c:
        rows = c.execute(sql, (clean_name(case),) if case else ()).fetchall()
    out = []
    for r in rows:
        st = "sending" if r["status"] in ("pending", "sending") else "done" if r["fin"] and (not r["idx"] or r["idx"] <= r["fin"]) else "none"
        out.append({"case_name": r["case_name"], "device": r["device"], "status": r["status"], "sent": r["sent"] or 0, "total": r["total"] or 0, "state": st})
    return {"items": out}


@router.post("/api/sync")
def sync_queue(req: SyncReq):
    case = clean_name(req.case)
    if not req.devices:
        raise HTTPException(400, "chưa chọn thiết bị")
    out = []
    with get_conn() as c:
        for device in dict.fromkeys(clean_name(d) for d in req.devices):
            pkg = c.execute(
                "SELECT id, name, sha256, size FROM packages WHERE source=%s AND status IN ('done','verified') ORDER BY id DESC LIMIT 1",
                (str(UPLOADS / case / device),),
            ).fetchone()
            fids = (req.files or {}).get(device)
            if not pkg:
                agg = c.execute(
                    "SELECT COUNT(*) AS cnt, COALESCE(SUM(size), 0) AS sz FROM files WHERE collection=%s AND device=%s",
                    (case, device),
                ).fetchone()
                if not agg["cnt"] and not (UPLOADS / case / device).is_dir():
                    out.append({"device": device, "status": "skipped", "error": "chưa có dữ liệu"})
                    continue
                pkg = {"id": None, "name": f"{device} (đã trích xuất)", "sha256": "", "size": int(agg["sz"] or 0)}
            if not fids:
                if pkg.get("sha256"):
                    dup = c.execute(
                        "SELECT * FROM syncs WHERE case_name=%s AND device=%s AND sha256=%s "
                        "AND status IN ('pending', 'sending') LIMIT 1",
                        (case, device, pkg["sha256"]),
                    ).fetchone()
                else:
                    dup = c.execute(
                        "SELECT * FROM syncs WHERE case_name=%s AND device=%s AND package_id IS NOT DISTINCT FROM %s "
                        "AND status IN ('pending', 'sending') LIMIT 1",
                        (case, device, pkg["id"]),
                    ).fetchone()
                if dup:
                    out.append(dict(dup))
                    continue
            row = c.execute(
                "INSERT INTO syncs(case_name, device, package_id, package_name, sha256, size, "
                "file_ids, file_count, status, error, created_at, finished_at) "
                "VALUES (%s, %s, %s, %s, %s, %s, %s::jsonb, %s, 'pending', NULL, %s, NULL) RETURNING *",
                (
                    case, device, pkg["id"], pkg["name"], pkg["sha256"], pkg.get("size", 0),
                    json.dumps(fids) if fids else None, len(fids) if fids else None, indexer.now(),
                ),
            ).fetchone()
            detail = f"{pkg['name']} ({len(fids)} tài liệu)" if fids else pkg["name"]
            audit(c, "sync.queue", f"{case}/{device}", detail)
            out.append(dict(row))
    cds_sync.sync_wake.set()
    return {"items": out}


@router.post("/api/image")
def create_image(req: ImageReq):
    case, device = clean_name(req.case), (clean_name(req.device) if req.device else "")
    src = UPLOADS / case if not device else UPLOADS / case / device
    if not src.is_dir():
        raise HTTPException(400, "không tìm thấy thư mục chứng cứ")

    def worker():
        try:
            packaging.create_package(case, src, PACKAGES)
        except Exception:  # noqa: BLE001
            pass

    threading.Thread(target=worker, daemon=True).start()
    with get_conn() as c:
        audit(c, "package.create", case)
    return {"status": "started"}


@router.get("/api/images")
def list_images(case: str):
    case = clean_name(case)
    with get_conn() as c:
        items = [
            dict(r) for r in c.execute(
                "SELECT id, source, name, size, sha256, status, error, created_at "
                "FROM packages WHERE case_name=%s ORDER BY id DESC",
                (case,),
            ).fetchall()
        ]
    for it in items:
        stem = it["name"].removesuffix(".tar.gz").removesuffix(".tar")
        man = PACKAGES / f"{stem}.manifest.json"
        ex_c, rec_c = None, None
        if man.is_file():
            try:
                m = json.loads(man.read_text(encoding="utf-8"))
                ex_c = m.get("extracted_count")
                rec_c = m.get("recovered_count")
                if ex_c is None and isinstance(m.get("files"), list):
                    rec_c = sum(1 for x in m["files"] if packaging._is_recovered_rel(x.get("rel", "")))
                    ex_c = len(m["files"]) - rec_c
            except Exception:
                pass
        it["extracted_count"] = ex_c
        it["recovered_count"] = rec_c
        if ex_c is not None and rec_c is not None:
            it["image_kind"] = "mixed" if (ex_c > 0 and rec_c > 0) else ("recovered" if rec_c > 0 else "extracted")
        else:
            it["image_kind"] = "extracted"
    return items


@router.get("/api/images/{img_id}/file")
def download_image(img_id: int = PathParam(ge=1)):
    with get_conn() as c:
        row = c.execute("SELECT name FROM packages WHERE id=%s", (img_id,)).fetchone()
    if not row:
        raise HTTPException(404, "không tồn tại")
    f = PACKAGES / row["name"]
    if not f.is_file():
        raise HTTPException(404, "chưa có file gói")
    return FileResponse(f, media_type="application/x-tar", filename=row["name"])


@router.post("/api/images/{img_id}/verify")
def verify_image(img_id: int = PathParam(ge=1), operator=Depends(actor)):
    with get_conn() as c:
        row = c.execute("SELECT name,sha256,size,case_name FROM packages WHERE id=%s", (img_id,)).fetchone()
    if not row:
        raise HTTPException(404, "không tồn tại")
    name = row["name"]
    arc = PACKAGES / name
    stem = name.removesuffix(".tar.gz").removesuffix(".tar")
    man = PACKAGES / f"{stem}.manifest.json"
    if not (arc.is_file() and man.is_file()):
        raise HTTPException(400, "chưa có file gói hoặc manifest")
    ok, mism = packaging.verify_package(arc, man, row['sha256'], row['size'])
    status = "verified" if ok else "corrupt"
    with get_conn() as c:
        c.execute(
            "UPDATE packages SET status=%s, error=%s WHERE id=%s",
            (status, ", ".join(mism[:50]) if mism else None, img_id),
        )
        c.execute("INSERT INTO review_events(case_id,actor,action,detail) SELECT id,%s,'Xác minh',%s FROM cases WHERE name=%s",
            (operator,name+" · "+status,row["case_name"]))
    return {"status": status, "mismatches": mism[:50], "count": len(mism)}


@router.get("/api/audit")
def list_audit(limit: int = Query(50, ge=1, le=200)):
    with get_conn() as c:
        return [dict(r) for r in c.execute("SELECT * FROM audit_log ORDER BY id DESC LIMIT %s", (limit,)).fetchall()]


@router.get("/api/sessions")
def list_sessions(case: str = ""):
    with get_conn() as c:
        if case:
            rows = c.execute(
                "SELECT id, case_name, device, operator, started_at, finished_at, bytes, status, error, "
                "backup_password, backup_encryption FROM sessions WHERE case_name=%s ORDER BY id DESC LIMIT 50",
                (clean_name(case),),
            ).fetchall()
        else:
            rows = c.execute(
                "SELECT id, case_name, device, operator, started_at, finished_at, bytes, status, error, "
                "backup_password, backup_encryption FROM sessions ORDER BY id DESC LIMIT 50"
            ).fetchall()
        return [dict(r) for r in rows]


@router.get("/api/export/report")
def export_report(case: str = ""):
    case = clean_name(case)
    with get_conn() as c:
        if case:
            rows = c.execute(
                "SELECT f.device, f.kind, COUNT(*) AS n, SUM(f.size) AS sz "
                "FROM files f WHERE f.collection=%s GROUP BY f.device, f.kind",
                (case,),
            ).fetchall()
        else:
            rows = c.execute(
                "SELECT f.device, f.kind, COUNT(*) AS n, SUM(f.size) AS sz "
                "FROM files f GROUP BY f.device, f.kind"
            ).fetchall()
    out, tot_f, tot_b = [], 0, 0
    for r in rows:
        out.append([r["device"] or "(chưa gán)", r["kind"], r["n"], r["sz"] or 0])
        tot_f += r["n"]
        tot_b += r["sz"] or 0
    if tot_f:
        out.append(["TỔNG", "", tot_f, tot_b])
    return csv_response(["Thiết bị", "Loại tài liệu", "Số file", "Dung lượng (byte)"], out)


@router.get("/api/export/devices")
def export_devices():
    with get_conn() as c:
        agg = {
            (r["collection"], r["device"]): (r["n"], r["sz"] or 0)
            for r in c.execute(
                "SELECT collection, device, COUNT(*) AS n, SUM(size) AS sz "
                "FROM files WHERE device IS NOT NULL GROUP BY collection, device"
            ).fetchall()
        }
        devs = c.execute(
            "SELECT case_name, name, type, note, created_at FROM devices ORDER BY case_name ASC, name ASC"
        ).fetchall()
    rows = [
        (d["case_name"], d["name"], d["type"], d["note"], d["created_at"], *agg.get((d["case_name"], d["name"]), (0, 0)))
        for d in devs
    ]
    return csv_response(["Vụ án", "Thiết bị", "Loại", "Ghi chú", "Tạo lúc", "Số file", "Dung lượng (Bytes)"], rows)


@router.get("/api/export/images")
def export_images():
    with get_conn() as c:
        pkgs = c.execute(
            "SELECT case_name, name, source, size, sha256, status, created_at, error FROM packages ORDER BY id DESC"
        ).fetchall()
    rows = [[p[k] for k in ("case_name", "name", "source", "size", "sha256", "status", "created_at", "error")] for p in pkgs]
    return csv_response(["Vụ án", "Tên gói", "Nguồn", "Kích thước (B)", "SHA-256", "Trạng thái", "Tạo lúc", "Lỗi"], rows)


@router.get("/api/export/audit")
def export_audit():
    with get_conn() as c:
        auds = c.execute("SELECT created_at, action, target, detail FROM audit_log ORDER BY id DESC").fetchall()
    rows = [[a[k] for k in ("created_at", "action", "target", "detail")] for a in auds]
    return csv_response(["Thời gian", "Hành động", "Đối tượng", "Chi tiết"], rows)


TRASH = DATA / "trash"


def _du(p) -> int:
    return sum(f.stat().st_size for f in p.rglob("*") if f.is_file() and not f.is_symlink()) if p.is_dir() else 0


@router.get("/api/trash")
def trash_info():
    return {"size": _du(TRASH)}


@router.post("/api/trash/purge")
def trash_purge():
    size = _du(TRASH)
    for p in list(TRASH.iterdir()) if TRASH.is_dir() else []:
        shutil.rmtree(p) if p.is_dir() and not p.is_symlink() else p.unlink()
    with get_conn() as c:
        audit(c, "trash.purge", str(TRASH), f"{size} bytes")
    return {"freed": size}


@router.get("/api/tiles/{z}/{x}/{y}.png")
def offline_map_tile(z: int, x: int, y: int):
    """Phục vụ tile bản đồ OpenStreetMap offline từ /data/tiles, tự phóng từ zoom cha nếu thiếu."""
    if z < 0 or z > 19 or x < 0 or y < 0:
        raise HTTPException(404)
    tiles_root = DATA / "tiles"
    exact = tiles_root / str(z) / str(x) / f"{y}.png"
    hdrs = {"Cache-Control": "public, max-age=604800"}
    if exact.is_file():
        return FileResponse(exact, media_type="image/png", headers=hdrs)
    from io import BytesIO
    from PIL import Image
    from fastapi.responses import Response
    for pz in range(z - 1, -1, -1):
        shift = z - pz
        px, py = x >> shift, y >> shift
        pf = tiles_root / str(pz) / str(px) / f"{py}.png"
        if pf.is_file():
            try:
                with Image.open(pf) as im:
                    im = im.convert("RGB")
                    span = 1 << shift
                    dx = x - (px << shift)
                    dy = y - (py << shift)
                    if span <= 256:
                        sz = 256.0 / span
                        box = (dx * sz, dy * sz, (dx + 1) * sz, (dy + 1) * sz)
                        crop = im.crop(box).resize((256, 256), Image.Resampling.BILINEAR)
                    else:
                        crop = im.resize((256, 256), Image.Resampling.BILINEAR)
                    buf = BytesIO()
                    crop.save(buf, format="PNG")
                    return Response(content=buf.getvalue(), media_type="image/png", headers=hdrs)
            except Exception:
                break
    buf = BytesIO()
    Image.new("RGB", (256, 256), (226, 232, 240)).save(buf, format="PNG")
    return Response(content=buf.getvalue(), media_type="image/png", headers=hdrs)
