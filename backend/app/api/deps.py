"""Shared FastAPI router dependencies and response helpers."""
import csv
import io
import shutil
from pathlib import Path

from fastapi import Path as PathParam
from fastapi.responses import PlainTextResponse

from data_pipeline.etl import indexer

from ..core.config import DATA, UPLOADS
from ..core.db import get_conn

FileId = PathParam(ge=1, le=2**62)
_last_phone = {"serial": None}


def with_urls(f: dict) -> dict:
    out = dict(f)
    out["thumb_url"] = f"/thumb/{out['id']}" if out.get("thumb") else None
    out["file_url"] = f"/file/{out['id']}"
    return out


def audit(c, action: str, target: str, detail: str = "") -> None:
    c.execute(
        "INSERT INTO audit_log(created_at, action, target, detail) VALUES (%s, %s, %s, %s)",
        (indexer.now(), action, target, detail or ""),
    )


def track_phone(serial: str | None) -> None:
    """Ghi audit khi serial thiết bị ADB thay đổi (connect/disconnect)."""
    prev = _last_phone["serial"]
    if serial and serial != prev:
        with get_conn() as c:
            audit(c, "phone.connect", serial)
    elif not serial and prev:
        with get_conn() as c:
            audit(c, "phone.disconnect", prev)
    _last_phone["serial"] = serial


def to_trash(rows: list[tuple[str, str | None]], trash: Path | None = None) -> dict:
    """Chuyển bản tải lên của file đã xoá vào data/trash/; /evidence chỉ đọc nên không đụng."""
    trash, moved = trash or DATA / "trash" / indexer.now().replace(":", ""), 0
    for path, thumb in rows:
        if thumb:
            (DATA / thumb).unlink(missing_ok=True)
        p = Path(path).resolve()
        if p.is_relative_to(UPLOADS.resolve()) and p.is_file():
            dst = trash / p.relative_to(UPLOADS.resolve())
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(p, dst)
            moved += 1
    return {"deleted": len(rows), "trashed": moved, "trash": str(trash) if moved else None}


def csv_response(headers: list[str], rows: list) -> PlainTextResponse:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(headers)
    w.writerows(rows)
    return PlainTextResponse(buf.getvalue(), media_type="text/csv; charset=utf-8-sig")
