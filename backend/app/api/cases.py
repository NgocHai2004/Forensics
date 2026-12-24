"""Case and subject management endpoints."""
import re
import shutil
from pathlib import Path
from typing import Literal

import psycopg
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from data_pipeline.etl import indexer

from ..core.config import DATA, PACKAGES, UPLOADS, clean_name
from ..core.db import get_conn
from ..services import acquisition, common as dev_common
from .deps import audit, to_trash

router = APIRouter()


CASE_EXTRA = ("officer", "place", "seized_on")      # người phụ trách, địa điểm thu giữ, ngày thu giữ
SUBJECT_EXTRA = ("id_no", "dob", "phone")          # CCCD/hộ chiếu, ngày sinh, số điện thoại


def _extra(req: BaseModel, keys: tuple[str, ...]) -> dict:
    """Chỉ các trường bổ sung mà client gửi lên -> nơi khác gọi update (đổi tên...) không xoá mất."""
    return {k: (getattr(req, k) or "").strip()[:200] or None for k in keys if k in req.model_fields_set}


class CaseReq(BaseModel):
    name: str
    code: str | None = None
    note: str | None = None
    officer: str | None = None
    place: str | None = None
    seized_on: str | None = None


class CaseEditReq(BaseModel):
    name: str
    new_name: str
    code: str | None = None
    note: str | None = None
    officer: str | None = None
    place: str | None = None
    seized_on: str | None = None


class CaseDelReq(BaseModel):
    name: str


class SubjectReq(BaseModel):
    name: str
    role: Literal["suspect", "related", "victim", "other"] = "suspect"
    note: str | None = None
    id_no: str | None = None
    dob: str | None = None
    phone: str | None = None


class SubjectEditReq(BaseModel):
    id: int
    name: str
    role: Literal["suspect", "related", "victim", "other"] = "suspect"
    note: str | None = None
    id_no: str | None = None
    dob: str | None = None
    phone: str | None = None


class SubjectDelReq(BaseModel):
    id: int


class AssignSubjectReq(BaseModel):
    case: str
    device: str
    subject_id: int | None = None


def _case_idle(c, name: str) -> None:
    if c.execute("SELECT 1 FROM review_sources r JOIN cases c ON c.id=r.case_id WHERE c.name=%s AND r.state='running'",(name,)).fetchone():
        raise HTTPException(409,"Đang nhập chứng cứ")
    if acquisition.is_scan_running() or any(
        s["running"] and s["case"] == name for s in dev_common.all_states().values()
    ):
        raise HTTPException(409, "đang index hoặc kéo dữ liệu, thử lại sau")
    if not any(item["name"] == name for item in indexer.cases(c)):
        raise HTTPException(404, "không có vụ án")


@router.get("/api/collections")
def list_collections():
    with get_conn() as c:
        return indexer.collections(c)


@router.get("/api/cases")
def list_cases():
    with get_conn() as c:
        return indexer.cases(c)


@router.post("/api/cases")
def create_case(req: CaseReq):
    name = clean_name(req.name)
    if not name:
        raise HTTPException(400, "thiếu tên vụ án")
    code = (req.code or "").strip()[:64] or None
    note = (req.note or "").strip()[:500] or None
    with get_conn() as c:
        if any(item["name"] == name for item in indexer.cases(c)):
            raise HTTPException(409, "vụ án đã tồn tại")
        c.execute(
            "INSERT INTO cases(name, code, note, created_at) VALUES (%s, %s, %s, %s)",
            (name, code, note, indexer.now()),
        )
        if extra := _extra(req, CASE_EXTRA):
            c.execute(f"UPDATE cases SET {', '.join(f'{k}=%s' for k in extra)} WHERE name=%s", (*extra.values(), name))
        audit(c, "case.create", name, (note or "")[:200])
        return next(item for item in indexer.cases(c) if item["name"] == name)


@router.post("/api/cases/update")
def update_case(req: CaseEditReq):
    new = clean_name(req.new_name)
    if not new:
        raise HTTPException(400, "thiếu tên vụ án")
    with acquisition.scan_lock:
        with get_conn() as c:
            _case_idle(c, req.name)
            if new != req.name and any(item["name"] == new for item in indexer.cases(c)):
                raise HTTPException(409, "vụ án đã tồn tại")
            first_row = c.execute("SELECT MIN(indexed_at) AS first_at FROM files WHERE collection=%s", (req.name,)).fetchone()
            created_at = (first_row["first_at"] if first_row else None) or indexer.now()
            code = (req.code or "").strip()[:64] or None
            note = (req.note or "").strip()[:500] or None
            c.execute(
                "INSERT INTO cases(name, code, note, created_at) VALUES (%s, %s, %s, %s) ON CONFLICT (name) DO NOTHING",
                (req.name, code, note, created_at),
            )
            c.execute("UPDATE cases SET name=%s, code=%s, note=%s WHERE name=%s", (new, code, note, req.name))
            if extra := _extra(req, CASE_EXTRA):
                c.execute(f"UPDATE cases SET {', '.join(f'{k}=%s' for k in extra)} WHERE name=%s", (*extra.values(), new))
            c.execute("UPDATE subjects SET case_name=%s WHERE case_name=%s", (new, req.name))
            c.execute("UPDATE devices SET case_name=%s WHERE case_name=%s", (new, req.name))
            c.execute("UPDATE packages SET case_name=%s WHERE case_name=%s", (new, req.name))
            c.execute("UPDATE sessions SET case_name=%s WHERE case_name=%s", (new, req.name))
            c.execute("UPDATE syncs SET case_name=%s WHERE case_name=%s", (new, req.name))
            old_dir = (UPLOADS / clean_name(req.name)).resolve()
            new_dir = (UPLOADS / clean_name(new)).resolve()
            if old_dir != new_dir and old_dir.is_dir() and not new_dir.exists():
                old_dir.rename(new_dir)
                op, np = f"{old_dir}/", f"{new_dir}/"
                c.execute(
                    "UPDATE files SET collection=%s, "
                    "path=CASE WHEN LEFT(path, %s)=%s THEN %s || SUBSTRING(path FROM %s) ELSE path END "
                    "WHERE collection=%s",
                    (new, len(op), op, np, len(op) + 1, req.name),
                )
                c.execute("UPDATE index_runs SET folder=%s WHERE folder=%s", (str(new_dir), str(old_dir)))
                c.execute("UPDATE index_runs SET folder=%s || SUBSTRING(folder FROM %s) WHERE LEFT(folder, %s)=%s", (np, len(op) + 1, len(op), op))
                c.execute("UPDATE packages SET source=%s WHERE source=%s", (str(new_dir), str(old_dir)))
                c.execute("UPDATE packages SET source=%s || SUBSTRING(source FROM %s) WHERE LEFT(source, %s)=%s", (np, len(op) + 1, len(op), op))
                c.execute("UPDATE review_sources SET root=%s || SUBSTRING(root FROM %s) WHERE LEFT(root, %s)=%s", (np, len(op) + 1, len(op), op))
            else:
                c.execute("UPDATE files SET collection=%s WHERE collection=%s", (new, req.name))
            audit(c, "case.rename", f"{req.name} -> {new}")
            return next(item for item in indexer.cases(c) if item["name"] == new)


@router.post("/api/cases/delete")
def delete_case(req: CaseDelReq):
    with acquisition.scan_lock:
        with get_conn() as c:
            _case_idle(c, req.name)
            rows = c.execute("SELECT path, thumb FROM files WHERE collection=%s", (req.name,)).fetchall()
            pkgs = {r["name"] for r in c.execute("SELECT name FROM packages WHERE case_name=%s", (req.name,)).fetchall()}
            for t in ("files WHERE collection", "devices WHERE case_name", "subjects WHERE case_name", "sessions WHERE case_name",
                      "packages WHERE case_name", "syncs WHERE case_name", "cds_docs WHERE case_name", "cases WHERE name"):
                c.execute(f"DELETE FROM {t}=%s", (req.name,))
            # thư mục vụ = UPLOADS/<tên> + thư mục gốc của từng file (vụ đã đổi tên vẫn nằm ở thư mục cũ)
            up = UPLOADS.resolve()
            dirs = {up / clean_name(req.name)}
            for r in rows:
                p = Path(r["path"]).resolve()
                if p.is_relative_to(up) and p != up:
                    dirs.add(up / p.relative_to(up).parts[0])
            # thư mục còn file của vụ khác thì chỉ chuyển từng file của vụ này, không chuyển cả thư mục
            esc = lambda d: str(d).replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            whole = {d for d in dirs if not c.execute("SELECT 1 FROM files WHERE path LIKE %s LIMIT 1", (esc(d) + "/%",)).fetchone()}
            audit(c, "case.delete", req.name)
        trash = DATA / "trash" / f"{indexer.now().replace(':', '')}-{clean_name(req.name)}"
        loose = [(r["path"], r["thumb"]) for r in rows if not any(Path(r["path"]).resolve().is_relative_to(d) for d in whole)]
        to_trash(loose, trash)
        for r in rows:
            if r["thumb"]:
                (DATA / r["thumb"]).unlink(missing_ok=True)
        for d in whole:
            if d.is_dir():
                (trash / "uploads").mkdir(parents=True, exist_ok=True)
                shutil.move(d, trash / "uploads" / d.name)
        safe = re.escape("".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in req.name))
        for f in list(PACKAGES.glob("*")) if PACKAGES.is_dir() else []:
            if f.name in pkgs or re.fullmatch(rf"{safe}-\d{{8}}-\d{{6}}\.(tar|manifest\.json)", f.name):
                (trash / "packages").mkdir(parents=True, exist_ok=True)
                shutil.move(f, trash / "packages" / f.name)
    return {"deleted": len(rows), "trashed": len(rows), "trash": str(trash) if trash.exists() else None}


@router.get("/api/cases/{case}/sensors")
def sensor_data(case: str):
    """Chỉ số cảm biến/sức khoẻ từ file _records của từng thiết bị trong vụ án."""
    folder = clean_name(case)  # tên như '..' không được thoát khỏi UPLOADS, tên rỗng sẽ là chính UPLOADS
    with get_conn() as c:
        if not folder or not any(item["name"] == case for item in indexer.cases(c)):
            raise HTTPException(404, "không có vụ án")
    out: list[dict] = []
    dev_dir = UPLOADS / folder
    if dev_dir.is_dir():
        for dev in sorted(d.name for d in dev_dir.iterdir() if d.is_dir()):
            rec = dev_dir / dev / "_records"
            if not rec.is_dir():
                continue
            items, seen = [], set()
            for f in sorted(rec.glob("*.txt")):
                if not any(x in f.name.lower() for x in ("suc_khoe", "sensor", "nhip_tin", "gio_xuc", "sleep", "ngu_luc")):
                    continue
                for line in f.read_text(errors="replace").splitlines():
                    parts = [c.strip() for c in line.split("|")]
                    if len(parts) < 2 or not parts[1] or parts[0] in ("Thời gian", "Thơi gian", "Timestamp"):
                        continue
                    ts, label, val = (parts[0], parts[1], parts[2] if len(parts) > 2 else "")
                    k = (ts, label, val)
                    if k not in seen:
                        seen.add(k)
                        items.append({"ts": ts, "label": label, "value": val})
            if items:
                out.append({"device": dev, "items": items})
    return {"items": out, "devices": [o["device"] for o in out]}


@router.get("/api/cases/{case}/subjects")
def list_subjects(case: str):
    with get_conn() as c:
        if case == "__all__":
            counts = {
                r["subject_id"]: r["n"]
                for r in c.execute("SELECT subject_id, COUNT(*) AS n FROM devices GROUP BY subject_id").fetchall()
            }
            rows = c.execute(
                "SELECT id, case_name, name, role, note, id_no, dob, phone, created_at FROM subjects ORDER BY created_at ASC, id ASC"
            ).fetchall()
            subjects = [{**dict(r), "device_count": counts.get(r["id"], 0)} for r in rows]
            return {"case": {"name": "__all__", "code": ""}, "subjects": subjects, "unassigned_devices": counts.get(None, 0)}
        case_info = next((item for item in indexer.cases(c) if item["name"] == case), None)
        if not case_info:
            raise HTTPException(404, "không có vụ án")
        counts = {
            r["subject_id"]: r["n"]
            for r in c.execute(
                "SELECT subject_id, COUNT(*) AS n FROM devices WHERE case_name=%s GROUP BY subject_id",
                (case,),
            ).fetchall()
        }
        rows = c.execute(
            "SELECT id, case_name, name, role, note, id_no, dob, phone, created_at FROM subjects WHERE case_name=%s ORDER BY created_at ASC, id ASC",
            (case,),
        ).fetchall()
        subjects = [{**dict(r), "device_count": counts.get(r["id"], 0)} for r in rows]
        return {"case": case_info, "subjects": subjects, "unassigned_devices": counts.get(None, 0)}


@router.post("/api/cases/{case}/subjects")
def create_subject(case: str, req: SubjectReq):
    name = clean_name(req.name)
    if not name:
        raise HTTPException(400, "thiếu tên đối tượng")
    note = (req.note or "").strip()[:300] or None
    created = indexer.now()
    with get_conn() as c:
        if not any(item["name"] == case for item in indexer.cases(c)):
            raise HTTPException(404, "không có vụ án")
        try:
            row = c.execute(
                "INSERT INTO subjects(case_name, name, role, note, id_no, dob, phone, created_at) VALUES (%s, %s, %s, %s, %s, %s, %s, %s) "
                "RETURNING id, case_name, name, role, note, id_no, dob, phone, created_at",
                (case, name, req.role, note, *(_extra(req, SUBJECT_EXTRA).get(k) for k in SUBJECT_EXTRA), created),
            ).fetchone()
        except psycopg.errors.UniqueViolation:
            raise HTTPException(409, "đối tượng đã tồn tại trong vụ án")
        audit(c, "subject.create", f"{case}/{name}", req.role)
        return {**dict(row), "device_count": 0}


@router.post("/api/subjects/update")
def update_subject(req: SubjectEditReq):
    name = clean_name(req.name)
    if not name:
        raise HTTPException(400, "thiếu tên đối tượng")
    note = (req.note or "").strip()[:300] or None
    with get_conn() as c:
        old = c.execute("SELECT id, case_name, name FROM subjects WHERE id=%s", (req.id,)).fetchone()
        if not old:
            raise HTTPException(404, "không có đối tượng")
        try:
            row = c.execute(
                "UPDATE subjects SET name=%s, role=%s, note=%s WHERE id=%s "
                "RETURNING id, case_name, name, role, note, id_no, dob, phone, created_at",
                (name, req.role, note, req.id),
            ).fetchone()
            if extra := _extra(req, SUBJECT_EXTRA):
                row = c.execute(
                    f"UPDATE subjects SET {', '.join(f'{k}=%s' for k in extra)} WHERE id=%s "
                    "RETURNING id, case_name, name, role, note, id_no, dob, phone, created_at",
                    (*extra.values(), req.id),
                ).fetchone()
        except psycopg.errors.UniqueViolation:
            raise HTTPException(409, "đối tượng đã tồn tại trong vụ án")
        audit(c, "subject.update", f"{old['case_name']}/{name}", req.role)
        cnt = c.execute("SELECT COUNT(*) AS n FROM devices WHERE subject_id=%s", (req.id,)).fetchone()["n"]
        return {**dict(row), "device_count": cnt}


@router.post("/api/subjects/delete")
def delete_subject(req: SubjectDelReq):
    with get_conn() as c:
        old = c.execute("SELECT id, case_name, name FROM subjects WHERE id=%s", (req.id,)).fetchone()
        if not old:
            raise HTTPException(404, "không có đối tượng")
        c.execute("UPDATE devices SET subject_id=NULL WHERE subject_id=%s", (req.id,))
        c.execute("DELETE FROM subjects WHERE id=%s", (req.id,))
        audit(c, "subject.delete", f"{old['case_name']}/{old['name']}")
    return {"ok": True}


@router.post("/api/devices/assign-subject")
def assign_device_subject(req: AssignSubjectReq):
    with get_conn() as c:
        dev = c.execute(
            "SELECT id FROM devices WHERE case_name=%s AND name=%s",
            (req.case, req.device),
        ).fetchone()
        if not dev:
            raise HTTPException(404, "không có thiết bị")
        if req.subject_id is not None:
            subj = c.execute(
                "SELECT id FROM subjects WHERE id=%s AND case_name=%s",
                (req.subject_id, req.case),
            ).fetchone()
            if not subj:
                raise HTTPException(404, "không có đối tượng trong vụ án")
        c.execute("UPDATE devices SET subject_id=%s WHERE id=%s", (req.subject_id, dev["id"]))
        audit(c, "device.assign_subject", f"{req.case}/{req.device}", str(req.subject_id or ""))
    return {"ok": True}
