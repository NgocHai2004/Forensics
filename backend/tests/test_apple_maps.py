"""Lịch sử Apple Maps. Toàn bộ dữ liệu ở đây là giả."""
import sqlite3
import struct
from contextlib import closing

import pytest

from app.services import apple_maps as am
from app.services import device_locations as dl

ASKED = 800000000.0            # giây từ 2001-01-01 UTC = 2026-05-09 13:13:20 giờ VN


def vi(n):
    out = b""
    while n > 127:
        out, n = out + bytes([n & 127 | 128]), n >> 7
    return out + bytes([n])


def f(num, *values):
    out = b""
    for v in values:
        if isinstance(v, float):
            out += vi(num << 3 | 1) + struct.pack("<d", v)
        elif isinstance(v, int):
            out += vi(num << 3) + vi(v)
        else:
            v = v.encode() if isinstance(v, str) else v
            out += vi(num << 3 | 2) + vi(len(v)) + v
    return out


def at(lat, lon):
    return f(1, lat) + f(2, lon)


def place(name="P. Giả", level="neighborhoods", box=(10.0, 20.0, 11.0, 21.0), lat=10.5, lon=20.5):
    part = lambda b: f(4, f(2000, 1.0) + f(8, b))
    return (part(f(1, f(27, f"territories.territory.{level}"))) + part(f(30, f(2, "Vùng lân cận"))) + part(f(2, f(1, at(lat, lon))))
            + part(f(31, f(1, f(101, f(1, name) + f(100, f(11, f"{name}, Tỉnh Giả")))))) + part(f(4, f(1, b"".join(f(i + 5, v) for i, v in enumerate(box))))))


def route(kind=4, fixed=ASKED - 2, accuracy=35.0):
    fix = f(1, at(1.25, 2.5)) + f(3, fixed) + f(5, accuracy)
    start = f(1, f(1, kind) + f(4, f(1, fix))) + f(2, f(1, place("P. Xuất phát")))
    return f(1, start, f(1, f(1, 2)) + f(2, f(1, place("P. Đích")))) + f(2, 0)


@pytest.fixture
def dev(tmp_path):
    db = tmp_path / am.DB
    db.parent.mkdir(parents=True)

    def write(*rows, author=None, bundle="com.apple.Maps", log=True):
        with closing(sqlite3.connect(db)) as c, c:
            c.executescript("DROP TABLE IF EXISTS ZHISTORYITEM; DROP TABLE IF EXISTS ZMIXINMAPITEM;"
                            "DROP TABLE IF EXISTS ACHANGE; DROP TABLE IF EXISTS ATRANSACTION; DROP TABLE IF EXISTS ATRANSACTIONSTRING;"
                            "CREATE TABLE ZHISTORYITEM (Z_PK INTEGER, Z_ENT INTEGER, ZCREATETIME REAL, ZMODIFICATIONTIME REAL, ZQUERY TEXT, ZLATITUDE REAL, ZLONGITUDE REAL, ZROUTEREQUESTSTORAGE BLOB, ZMAPITEM INTEGER);"
                            "CREATE TABLE ZMIXINMAPITEM (Z_PK INTEGER, ZMAPITEMSTORAGE BLOB);")
            if log:
                c.executescript("CREATE TABLE ACHANGE (ZENTITY INTEGER, ZENTITYPK INTEGER, ZCHANGETYPE INTEGER, ZTRANSACTIONID INTEGER);"
                                "CREATE TABLE ATRANSACTION (Z_PK INTEGER, ZAUTHORTS INTEGER, ZAUTHOR TEXT, ZBUNDLEIDTS INTEGER);"
                                "CREATE TABLE ATRANSACTIONSTRING (Z_PK INTEGER, ZNAME TEXT);")
                c.execute("INSERT INTO ATRANSACTIONSTRING VALUES (3, ?)", (bundle,))
                c.execute("INSERT INTO ATRANSACTION VALUES (1, NULL, ?, 3)", (author,))
                c.executemany("INSERT INTO ACHANGE VALUES (14, ?, 0, 1)", [(i,) for i, _ in enumerate(rows, 1)])
            for i, r in enumerate(rows, 1):
                c.execute("INSERT INTO ZHISTORYITEM VALUES (?,14,?,?,?,?,?,?,?)", (i, r.get("t", ASKED), r.get("t", ASKED), r.get("query"), r.get("lat"), r.get("lon"), r.get("route"), i))
                if r.get("item"):
                    c.execute("INSERT INTO ZMIXINMAPITEM VALUES (?,?)", (i, f(1, r["item"])))
        return tmp_path
    return write


def test_opened_place_has_name_address_and_extent(dev):
    (m,), errors = am.collect(dev({"lat": 10.5, "lon": 20.5, "item": place()}))
    assert errors == []
    assert m == {"ts": "2026-05-09 13:13:20", "action": "place", "query": "", "name": "P. Giả", "address": "P. Giả, Tỉnh Giả", "level": "neighborhoods",
                 "type": "Vùng lân cận", "lat": 10.5, "lon": 20.5, "area": [10.0, 20.0, 11.0, 21.0], "start": None}


def test_route_from_current_location_gives_the_phone_position(dev):
    (m,), _ = am.collect(dev({"route": route()}))
    assert (m["action"], m["name"], m["lat"]) == ("route", "P. Đích", 10.5)
    assert m["start"] == {"ts": "2026-05-09 13:13:18", "lat": 1.25, "lon": 2.5, "accuracy_m": 35.0, "name": "P. Xuất phát", "address": "P. Xuất phát, Tỉnh Giả"}
    (p,) = dl.with_maps([], [m])
    assert (p["kind"], p["accuracy_m"], p["source"], p["ts"]) == ("device", 35.0, dl.APPLE_START, "2026-05-09 13:13:18")


@pytest.mark.parametrize("bad", [{"kind": 2}, {"fixed": ASKED - 3600}, {"accuracy": -1.0}])
def test_a_chosen_or_stale_start_is_not_the_phone_position(dev, bad):
    (m,), _ = am.collect(dev({"route": route(**bad)}))
    assert m["start"] is None and m["name"] == "P. Đích"
    assert dl.with_maps([], [m]) == []


@pytest.mark.parametrize("origin", [{"author": "NSCloudKitMirroringDelegate.import"}, {"bundle": "com.apple.MapsSupport"}, {"log": False}])
def test_a_route_not_proven_to_be_made_on_this_phone_gives_no_position(dev, origin):
    (m,), errors = am.collect(dev({"route": route()}, **origin))
    assert (m["start"], m["name"], errors) == (None, "P. Đích", [])


def test_stored_position_replaces_the_looked_up_one(dev):
    maps, _ = am.collect(dev({"query": "quán giả", "item": place()}))
    looked_up = dl._point("2026-05-09 13:13:20", 1.0, 2.0, dl.APPLE_SEARCH, "place", approx=True, label="quán giả")
    assert [(p["lat"], p["approx"]) for p in dl.with_maps([looked_up], maps)] == [(10.5, False)]


def test_search_without_position_is_kept_as_an_action_only(dev):
    maps, _ = am.collect(dev({"query": " quán  giả "}))
    assert [(m["action"], m["query"], m["lat"]) for m in maps] == [("search", "quán giả", None)]
    assert dl.with_maps([], maps) == []


def test_places_name_the_existing_points_and_add_missing_visits(dev):
    maps, _ = am.collect(dev({"lat": 10.5, "lon": 20.5, "item": place()}, {"t": ASKED - 60, "lat": 10.5, "lon": 20.5, "item": place()}))
    old = dl._point("2026-05-09 13:13:20", 10.5, 20.5, "Apple Maps", "place")
    points = dl.with_maps([old], maps)
    assert [(p["ts"], p["label"], p["kind"]) for p in points] == [("2026-05-09 13:13:20", "P. Giả", "place"), ("2026-05-09 13:12:20", "P. Giả", "place")]
    assert old["label"] == ""


def test_damaged_item_is_counted_and_keeps_its_position(dev):
    maps, errors = am.collect(dev({"lat": 10.5, "lon": 20.5, "item": f(4, f(8, b"\x0f\xff"))}, {"query": "b"}))
    assert len(maps) == 2 and errors == ["Apple Maps: 1 dòng không đọc được"]


@pytest.mark.parametrize("bad", [{"t": float("inf")}, {"t": 1e18}, {"t": "abc"}, {"lat": "x", "lon": "y"}, {"route": route(accuracy=float("inf"))},
                                 {"route": f(1, f(1, f(1, 4) + f(4, b"\x0f")), f(2, f(1, place("P. Đích"))))}])
def test_one_damaged_row_never_hides_the_others(dev, bad):
    maps, _ = am.collect(dev({"query": "tốt"}, {"query": "hỏng", **bad}))
    assert {m["query"] for m in maps} == {"tốt", "hỏng"} and all(m["start"] is None for m in maps)
    if "route" in bad:
        assert maps[-1]["name"] == "P. Đích"


def test_unknown_layout_is_reported_not_shown_as_empty(dev, tmp_path):
    dev()
    with closing(sqlite3.connect(tmp_path / am.DB)) as c, c:
        c.execute("DROP TABLE ZHISTORYITEM")
    assert am.collect(tmp_path) == ([], ["Apple Maps: không đọc được tệp nguồn"])


def test_unreadable_database_is_reported(dev, tmp_path):
    dev()
    (tmp_path / am.DB).write_bytes(b"not a database" * 100)
    assert am.collect(tmp_path) == ([], ["Apple Maps: không đọc được tệp nguồn"])
    assert am.collect(tmp_path / "khác") == ([], [])


def test_pending_changes_are_read_without_touching_the_evidence(dev, tmp_path):
    root = dev({"query": "cũ"})
    db = root / am.DB
    c = sqlite3.connect(db)
    c.execute("PRAGMA journal_mode=WAL")
    c.execute("PRAGMA wal_autocheckpoint=0")
    c.execute("UPDATE ZHISTORYITEM SET ZQUERY='mới'")
    c.commit()
    kept = {n: db.with_name(db.name + n).read_bytes() for n in ("", "-wal")}
    c.close()
    for n, b in kept.items():
        db.with_name(db.name + n).write_bytes(b)
    db.with_name(db.name + "-shm").unlink(missing_ok=True)
    assert [m["query"] for m in am.collect(root)[0]] == ["mới"]
    assert sorted(p.name for p in db.parent.iterdir()) == [db.name, db.name + "-wal"]
    assert {n: db.with_name(db.name + n).read_bytes() for n in kept} == kept
