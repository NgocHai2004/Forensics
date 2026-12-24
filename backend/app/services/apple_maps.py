"""History of the iPhone's Maps app: searches, places opened, directions asked for. Read only.

Names, addresses and the extent of a place sit in protobuf columns of MapsSync_0.0.1; only the
fields used here are decoded. Opening a place does not show that the phone was there. The one
position of the phone itself is the start of a route when it was "current location": that one
carries a fix time and an accuracy. History syncs between devices of one Apple account, so it is
used only when the change log shows that the Maps app on this phone created the row.
Log and error messages carry counts only: the content is evidence.
"""
import logging
import shutil
import sqlite3
import struct
import tempfile
from contextlib import closing
from functools import lru_cache
from pathlib import Path

from .common import APPLE_EPOCH, vn_time

log = logging.getLogger(__name__)

LABEL = "Apple Maps"
DB = "_ios_files/AppDomainGroup-group.com.apple.Maps/Maps/MapsSync_0.0.1"
_MAX = 1000             # newest items
_CURRENT_LOCATION = 4   # waypoint type
_DAMAGED = (ValueError, IndexError, TypeError, OverflowError, OSError, struct.error)
_FRESH_S = 600          # an older fix does not tell where the phone was when the route was asked for


def _varint(b: bytes, i: int) -> tuple[int, int]:
    value = shift = 0
    while True:
        x = b[i]
        i += 1
        value |= (x & 127) << shift
        shift += 7
        if x < 128:
            return value, i
        if shift > 63:
            raise ValueError("varint")


def _fields(b: bytes) -> dict[int, list]:
    out: dict[int, list] = {}
    i = 0
    while i < len(b):
        key, i = _varint(b, i)
        wire = key & 7
        if wire == 0:
            value, i = _varint(b, i)
        elif wire in (1, 5):
            size = 8 if wire == 1 else 4
            value = struct.unpack("<d" if wire == 1 else "<f", b[i:i + size])[0]
            i += size
        elif wire == 2:
            size, i = _varint(b, i)
            value = b[i:i + size]
            i += size
            if i > len(b):
                raise ValueError("length")
        else:
            raise ValueError("wire type")
        out.setdefault(key >> 3, []).append(value)
    return out


def _all(b, *path: int) -> list:
    """Every value at this path. Raises ValueError, IndexError or struct.error on damaged data."""
    found = [b]
    for f in path:
        found = [v for x in found if isinstance(x, bytes) for v in _fields(x).get(f, [])]
    return found


def _text(b: bytes, *path: int) -> str:
    for v in _all(b, *path):
        if isinstance(v, bytes) and (s := " ".join(v.decode("utf-8", "replace").split())):
            return s
    return ""


def _position(b: bytes, *path: int) -> tuple[float, float] | None:
    for v in _all(b, *path):
        lat, lon = _all(v, 1), _all(v, 2)
        if lat and lon and isinstance(lat[0], float) and isinstance(lon[0], float) and _valid(lat[0], lon[0]):
            return lat[0], lon[0]
    return None


def _valid(lat: float, lon: float) -> bool:
    return -90 <= lat <= 90 and -180 <= lon <= 180 and not (abs(lat) < 0.01 and abs(lon) < 0.01)


def _place(item: bytes) -> dict:
    """Name, type, address, position and extent of a stored map item."""
    parts = [v for v in _all(item, 4, 8) if isinstance(v, bytes)]

    def text(*path: int) -> str:
        return next((s for p in parts if (s := _text(p, *path))), "")

    at = next((x for p in parts if (x := _position(p, 2, 1))), None)
    area = None
    for box in (v for p in parts for v in _all(p, 4, 1)):
        edge = [_all(box, f) for f in (5, 6, 7, 8)]  # south, west, north, east
        if all(edge) and edge[0][0] < edge[2][0] and edge[1][0] < edge[3][0] and _valid(edge[0][0], edge[1][0]) and _valid(edge[2][0], edge[3][0]):
            area = [e[0] for e in edge]
            break
    return {"name": text(31, 1, 101, 1) or text(1, 10, 3), "address": text(31, 1, 101, 100, 11),
            "level": text(1, 27).rpartition(".")[2], "type": text(30, 2),
            "lat": at and at[0], "lon": at and at[1], "area": area}


def _start(stop: bytes, asked: float) -> dict | None:
    """The phone's own position when it asked for the route; None when the start was chosen or the fix is old."""
    fix = _all(stop, 1, 4, 1)
    if _CURRENT_LOCATION in _all(stop, 1, 1) and fix:
        at, when, accuracy = _position(fix[0], 1), _all(fix[0], 3), _all(fix[0], 5)
        if at and when and accuracy and 0 < accuracy[0] < 1e7 and abs(asked - when[0]) <= _FRESH_S:
            place = _place(m[0]) if (m := _all(stop, 2, 1)) else {"name": "", "address": ""}
            return {"ts": vn_time(APPLE_EPOCH + when[0]), "lat": at[0], "lon": at[1], "accuracy_m": round(accuracy[0], 1),
                    "name": place["name"], "address": place["address"]}
    return None


def _made_here(c: sqlite3.Connection) -> set[tuple[int, int]]:
    """(entity, row) added by the Maps app on this phone; synced rows are written by a daemon, with an author."""
    try:
        return set(c.execute(
            "SELECT c.ZENTITY, c.ZENTITYPK FROM ACHANGE c JOIN ATRANSACTION t ON t.Z_PK = c.ZTRANSACTIONID "
            "JOIN ATRANSACTIONSTRING b ON b.Z_PK = t.ZBUNDLEIDTS WHERE c.ZCHANGETYPE = 0 AND b.ZNAME = 'com.apple.Maps' "
            "AND t.ZAUTHORTS IS NULL AND t.ZAUTHOR IS NULL").fetchall())
    except sqlite3.Error:  # other iOS versions: origin unknown
        return set()


def _rows(db: Path) -> list[tuple]:
    want = ("ZCREATETIME", "ZMODIFICATIONTIME", "ZQUERY", "ZLATITUDE", "ZLONGITUDE", "ZROUTEREQUESTSTORAGE", "ZMAPITEM")
    with closing(sqlite3.connect(f"{db.as_uri()}?mode=ro&immutable=1", uri=True)) as c:
        have = {r[1] for r in c.execute("PRAGMA table_info(ZHISTORYITEM)")}
        if "ZCREATETIME" not in have:
            raise sqlite3.DatabaseError("schema")  # an unknown layout is not an empty history
        linked = "ZMAPITEM" in have and "ZMAPITEMSTORAGE" in {r[1] for r in c.execute("PRAGMA table_info(ZMIXINMAPITEM)")}
        cols = ", ".join(f"h.{x}" if x in have else "NULL" for x in want[:-1])
        made = _made_here(c)
        entity = "h.Z_ENT, h.Z_PK" if {"Z_ENT", "Z_PK"} <= have else "NULL, NULL"
        rows = c.execute(f"SELECT {cols}, {'m.ZMAPITEMSTORAGE' if linked else 'NULL'}, {entity} FROM ZHISTORYITEM h "
                         f"{'LEFT JOIN ZMIXINMAPITEM m ON m.Z_PK = h.ZMAPITEM' if linked else ''} ORDER BY h.ZCREATETIME DESC LIMIT {_MAX}").fetchall()
    return [(*r[:-2], r[-2:] in made) for r in rows]


def _read(db: Path) -> list[tuple]:
    """Never opens the evidence file in a way that writes next to it; pending changes are read from a copy."""
    wal = db.with_name(db.name + "-wal")
    if not wal.is_file() or not wal.stat().st_size:
        return _rows(db)
    with tempfile.TemporaryDirectory() as tmp:
        copy = Path(tmp) / "maps.db"
        shutil.copyfile(db, copy)
        shutil.copyfile(wal, copy.with_name("maps.db-wal"))
        with closing(sqlite3.connect(copy)) as c:
            c.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        return _rows(copy)


@lru_cache(maxsize=16)
def _load(db: Path, _stamp: tuple) -> tuple[list[dict], int]:
    items, damaged = [], 0
    for created, modified, query, lat, lon, route, stored, here in _read(db):
        item = {"ts": "", "action": "route" if route else "place" if stored or lat is not None else "search", "query": " ".join(str(query or "").split()),
                "name": "", "address": "", "level": "", "type": "", "lat": None, "lon": None, "area": None, "start": None}
        failed = False
        try:
            if when := (created or modified) if route else (modified or created):
                item["ts"] = vn_time(APPLE_EPOCH + float(when))
        except _DAMAGED:
            failed = True
        try:
            if stored and not route and (blob := _all(stored, 1)):
                item |= _place(blob[0])
            stops = _all(route, 1) if route else []
            if len(stops) > 1 and (blob := _all(stops[-1], 2, 1)):
                item |= _place(blob[0])
        except _DAMAGED:
            failed, stops = True, []
        try:
            if len(stops) > 1 and here:
                item["start"] = _start(stops[0], float(created or 0))
        except _DAMAGED:
            failed = True
        if isinstance(lat, (int, float)) and isinstance(lon, (int, float)) and _valid(lat, lon):
            item |= {"lat": lat, "lon": lon}
        damaged += failed
        if item["query"] or item["name"] or item["lat"] is not None or item["start"]:
            items.append(item)
    return sorted(items, key=lambda x: x["ts"]), damaged


def _stamp(db: Path) -> tuple:
    files = (db, db.with_name(db.name + "-wal"))
    return tuple((s.st_mtime_ns, s.st_size) if f.is_file() and (s := f.stat()) else None for f in files)


def collect(dev: Path) -> tuple[list[dict], list[str]]:
    """What was done in Maps, oldest first, and what could not be read."""
    db = dev / DB
    if not db.is_file():
        return [], []
    try:
        items, damaged = _load(db.resolve(), _stamp(db))
    except (OSError, sqlite3.Error) as e:
        log.error("%s: source failed (%s)", LABEL, type(e).__name__)
        return [], [f"{LABEL}: không đọc được tệp nguồn"]
    return [dict(x) for x in items], [f"{LABEL}: {damaged} dòng không đọc được"] if damaged else []
