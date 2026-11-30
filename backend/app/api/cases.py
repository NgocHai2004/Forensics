"""Case management endpoints."""
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from data_pipeline.etl import indexer

from ..core.config import clean_name
from ..core.db import get_conn
from ..services import acquisition, common as dev_common
from .deps import audit, to_trash

router = APIRouter()


class CaseReq(BaseModel):
    name: str
    note: str | None = None


class CaseEditReq(BaseModel):
    name: str
    new_name: str
    note: str | None = None


class CaseDelReq(BaseModel):
    name: str


def _case_idle(c, name: str) -> None:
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
    with get_conn() as c:
        if any(item["name"] == name for item in indexer.cases(c)):
            raise HTTPException(409, "vụ án đã tồn tại")
        c.execute(
            "INSERT INTO cases(name, note, created_at) VALUES (%s, %s, %s)",
            (name, (req.note or "").strip()[:500] or None, indexer.now()),
        )
        audit(c, "case.create", name, (req.note or "").strip()[:200])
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
            note = (req.note or "").strip()[:500] or None
            c.execute(
                "INSERT INTO cases(name, note, created_at) VALUES (%s, %s, %s) ON CONFLICT (name) DO NOTHING",
                (req.name, note, created_at),
            )
            c.execute("UPDATE cases SET name=%s, note=%s WHERE name=%s", (new, note, req.name))
            c.execute("UPDATE devices SET case_name=%s WHERE case_name=%s", (new, req.name))
            c.execute("UPDATE sessions SET case_name=%s WHERE case_name=%s", (new, req.name))
            c.execute("UPDATE syncs SET case_name=%s WHERE case_name=%s", (new, req.name))
            c.execute("UPDATE files SET collection=%s WHERE collection=%s", (new, req.name))
            audit(c, "case.rename", f"{req.name} -> {new}")
            return next(item for item in indexer.cases(c) if item["name"] == new)


@router.post("/api/cases/delete")
def delete_case(req: CaseDelReq):
    with acquisition.scan_lock:
        with get_conn() as c:
            _case_idle(c, req.name)
            rows = c.execute("SELECT path, thumb FROM files WHERE collection=%s", (req.name,)).fetchall()
            c.execute("DELETE FROM files WHERE collection=%s", (req.name,))
            c.execute("DELETE FROM devices WHERE case_name=%s", (req.name,))
            c.execute("DELETE FROM cases WHERE name=%s", (req.name,))
            audit(c, "case.delete", req.name)
    return to_trash([(r["path"], r["thumb"]) for r in rows])
