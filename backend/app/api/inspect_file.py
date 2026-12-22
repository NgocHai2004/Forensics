"""Paged, case-scoped inspection. No caller-provided SQL or filesystem paths."""

import math
import sqlite3
import time
from contextlib import closing
from pathlib import Path
from fastapi import HTTPException, Query
from ..core.config import allowed
from ..core.db import get_conn
from data_pipeline.etl import indexer


def cell(value):
    if isinstance(value, bytes):
        return f"BLOB · {len(value)} B · {value[:24].hex(' ')}" + (" …" if len(value) > 24 else "")
    if isinstance(value, float) and not math.isfinite(value):
        return str(value)
    if isinstance(value, str) and len(value) > 1024:
        return value[:1024] + "…"
    if isinstance(value, int) and abs(value) > 2**53 - 1:
        return str(value)
    return value


def sqlite_page(path, table, offset):
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        db.execute("PRAGMA query_only=ON")
        db.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 16 << 20)
        stop = time.monotonic() + 3
        db.set_progress_handler(lambda: time.monotonic() > stop, 10000)
        db.text_factory = lambda b: b.decode("utf-8", "replace")
        names = [
            r[0]
            for r in db.execute("""SELECT name FROM pragma_table_list
            WHERE schema='main' AND type='table' AND name NOT GLOB 'sqlite_*' ORDER BY name""")
        ]
        wal = path.with_name(path.name + "-wal").is_file()
        if not names:
            return dict(tables=[], columns=[], rows=[], more=False, wal=wal)
        table = table or names[0]
        if table not in names:
            raise HTTPException(400, "Bảng không tồn tại")

        def quote(name):
            return '"' + name.replace('"', '""') + '"'

        cols = [r[0] for r in db.execute("SELECT name FROM pragma_table_info(?)", (table,))]
        # Limit memory for databases with large media BLOBs.
        sql = []
        for name in cols:
            col = quote(name)
            sql.append(f"""CASE WHEN typeof({col})='blob' THEN 'BLOB · '||length({col})||' B · '||hex(substr({col},1,24))
                        WHEN typeof({col})='text' THEN substr({col},1,1025) ELSE {col} END""")
        cur = db.execute(f"SELECT {','.join(sql)} FROM {quote(table)} LIMIT 26 OFFSET ?", (offset,))
        rows = [[cell(x) for x in row] for row in cur]
        return dict(tables=names, table=table, columns=cols, rows=rows[:25], more=len(rows) > 25, wal=wal)


def inspect_file(
    case: str, fid: int, mode: str = "hex", table: str = "", offset: int = Query(0, ge=0, le=2**53 - 1)
):
    with get_conn() as c:
        row = c.execute("SELECT path,size FROM files WHERE collection=%s AND id=%s", (case, fid)).fetchone()
    if not row:
        raise HTTPException(404, "Không tìm thấy chứng cứ trong hồ sơ")
    path = Path(row["path"]).resolve()
    if not allowed(path) or not path.is_file():
        raise HTTPException(404, "Không đọc được tệp")
    try:
        size = path.stat().st_size
        if size != row["size"]:
            raise HTTPException(409, "Kích thước nguồn đã thay đổi")
        with path.open("rb") as stream:
            sqlite = stream.read(16) == b"SQLite format 3\x00"
            if mode == "hex":
                stream.seek(offset)
                data = stream.read(512)
                return dict(size=size, sqlite=sqlite, hex=data.hex(), more=offset + len(data) < size)
        if not sqlite:
            raise HTTPException(400, "Không có chữ ký SQLite")
        if mode == "sqlite":
            return sqlite_page(path, table, offset)
        if mode == "fragments":
            return dict(fragments=indexer._sqlite_carve_deleted(str(path)), more=False)
        raise HTTPException(400, "Chế độ xem không hợp lệ")
    except (OSError, sqlite3.Error, OverflowError) as exc:
        raise HTTPException(422, "Không thể đọc dữ liệu hoặc quá giới hạn truy vấn") from exc
