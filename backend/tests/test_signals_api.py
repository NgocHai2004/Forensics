"""GET /api/cases/{case}/signals và /sensors. Dữ liệu giả, không cần DB."""
import os
from contextlib import contextmanager

import pytest
from fastapi.testclient import TestClient

from app import main
from app.api import cases, signals

CASE = "Vụ án thử số 1"
AUTH = {"Authorization": "Bearer test-token"}
MEDIA = "_ios_files/CameraRollDomain/Media"


def pt(ts, metric, value, unit=""):
    return {"ts": ts, "metric": metric, "value": value, "text": "", "unit": unit, "source": "test"}


def photo_loc(ts, source, media):
    return {"ts": ts, "lat": 1.5, "lon": 2.5, "source": source, "kind": "photo", "accuracy_m": None, "approx": False, "label": "", "media": media}


def media(id, kind="image", thumb=True):
    return {"id": id, "kind": kind, "thumb": thumb}


class Conn:
    def __init__(self, rows):
        self.rows, self.sql, self.args, self.fail_media = rows, [], [], False

    def execute(self, sql, args=()):
        self.sql.append(sql)
        self.args.append(args)
        if self.fail_media and "strpos" in sql:
            raise RuntimeError("DB lỗi giả")
        return self

    def fetchall(self):
        # truy vấn tìm tệp trả về mọi dòng: lọc đúng đường dẫn phải đúng cả ở phía Python
        return [r for r in self.rows if "lat IS NOT NULL" not in self.sql[-1] or r["lat"] is not None]


@pytest.fixture
def env(tmp_path, monkeypatch):
    up = tmp_path / "data" / "uploads"
    (up / CASE / "Máy A" / "_aqf").mkdir(parents=True)
    (up / CASE / "Máy A" / "_aqf" / "wifi.txt").write_text("x")
    conn = Conn([])

    @contextmanager
    def get_conn():
        yield conn

    calls = []

    def collect(d):
        calls.append(d.name)
        return [pt("2026-01-02 08:00:00", "battery_level", 50.0, "%")], []

    monkeypatch.setattr(signals, "UPLOADS", up)
    monkeypatch.setattr(cases, "UPLOADS", up)
    monkeypatch.setattr(signals, "get_conn", get_conn)
    monkeypatch.setattr(signals.indexer, "cases", lambda c: [{"name": CASE}, {"name": ".."}])
    monkeypatch.setattr(cases, "get_conn", get_conn)
    monkeypatch.setattr(signals.device_signals, "collect_with_errors", collect)
    signals._cache.clear()

    class E:
        client = TestClient(main.app, headers=AUTH)
        uploads, db, parsed = up, conn, calls
        dev = up / CASE / "Máy A"

        def get(self, case=CASE):
            r = self.client.get(f"/api/cases/{case}/signals")
            assert r.status_code == 200, r.text
            return r.json()

        def photo(self, path, taken="2026-01-02T09:00:00", sha="h1", device="Máy A", lat=1.5, lon=2.5, kind="image", thumb="thumbs/x.jpg"):
            conn.rows.append(dict(id=len(conn.rows) + 1, thumb=thumb, device=device, path=path, kind=kind, sha256=sha, taken_at=taken, lat=lat, lon=lon))

        def record(self, name, *lines, device="Máy A"):
            rec = up / CASE / device / "_records"
            rec.mkdir(parents=True, exist_ok=True)
            (rec / name).write_text("\n".join(lines) + "\n", encoding="utf-8")

    yield E()
    signals._cache.clear()


def test_shape_and_vietnamese_case_name(env):
    body = env.get()
    assert set(body) == {"case", "devices", "location_note", "unsupported"}
    assert all(x in body["location_note"] for x in ("Máy ghi nhận", "nhận từ người khác", "không chứng minh"))
    assert body["case"] == CASE
    (d,) = body["devices"]
    assert set(d) == {"device", "points", "locations", "maps", "daily", "missing", "source_errors"}
    assert d["source_errors"] == []
    assert d["device"] == "Máy A"
    assert d["points"] == [pt("2026-01-02 08:00:00", "battery_level", 50.0, "%")]
    assert d["missing"] == ["battery_temp", "device_temp", "screen", "wifi", "net_rx", "net_tx", "steps", "distance", "floors"]
    assert [u["metric"] for u in body["unsupported"]] == ["humidity", "ambient_temp"]
    assert all(u["reason"] for u in body["unsupported"])


def test_unknown_case_404(env):
    r = env.client.get("/api/cases/khong-co/signals")
    assert r.status_code == 404
    assert r.json()["detail"] == "không có vụ án"


def test_requires_login(env):
    assert TestClient(main.app).get(f"/api/cases/{CASE}/signals").status_code == 401


@pytest.mark.parametrize("name", ["%2e%2e", "%2e%2e%2fsecret", "..%5csecret"])
def test_traversal_never_reads_outside_uploads(env, name):
    # '..' được khai là vụ có thật: chặn phải đến từ đường dẫn, không chỉ từ bước 404
    secret = env.uploads.parent / "secret" / "_records"
    secret.mkdir(parents=True)
    (secret / "suc_khoe_ios.txt").write_text("2026-01-01 00:00:00 | bí mật | 1\n", encoding="utf-8")
    for ep in ("signals", "sensors"):
        r = env.client.get(f"/api/cases/{name}/{ep}")
        assert r.status_code in (200, 404)
        assert "secret" not in r.text and "bí mật" not in r.text
    assert env.parsed == []


def test_symlinked_device_outside_case_is_skipped(env, tmp_path):
    outside = tmp_path / "outside"
    outside.mkdir()
    os.symlink(outside, env.uploads / CASE / "link")
    assert [d["device"] for d in env.get()["devices"]] == ["Máy A"]


def test_one_failing_device_is_visible_and_isolated(env, monkeypatch, caplog):
    (env.uploads / CASE / "Máy B").mkdir()
    good = signals.device_signals.collect_with_errors

    def collect(d):
        if d.name == "Máy A":
            raise ValueError(f"hỏng ở {d}")
        return good(d)

    monkeypatch.setattr(signals.device_signals, "collect_with_errors", collect)
    env.photo("/data/a.jpg")
    bad, ok = env.get()["devices"]
    assert len(bad["source_errors"]) == 1 and str(env.uploads) not in bad["source_errors"][0]
    assert bad["missing"] == []  # unknown, not absent
    assert bad["points"] == [] and len(bad["locations"]) == 1
    assert ok["source_errors"] == [] and len(ok["points"]) == 1
    assert "signals" in caplog.text and "ValueError" in caplog.text


def test_non_finite_value_only_fails_its_device(env, monkeypatch):
    monkeypatch.setattr(signals.device_signals, "collect_with_errors", lambda d: ([pt("2026-01-01 00:00:00", "battery_temp", float("nan"))], []))
    assert env.get()["devices"][0]["source_errors"]


def test_cache_until_source_changes_and_errors_not_cached(env, monkeypatch):
    env.get(), env.get()
    assert env.parsed == ["Máy A"]
    (env.dev / "_aqf" / "wifi.txt").write_text("longer")
    env.get()
    assert env.parsed == ["Máy A", "Máy A"]
    good = signals.device_signals.collect_with_errors
    signals._cache.clear()

    def boom(d):
        raise OSError("tạm thời")

    monkeypatch.setattr(signals.device_signals, "collect_with_errors", boom)
    assert env.get()["devices"][0]["source_errors"]
    monkeypatch.setattr(signals.device_signals, "collect_with_errors", good)
    assert not env.get()["devices"][0]["source_errors"]


def test_cache_is_bounded(env):
    for i in range(signals._CACHE_MAX + 3):
        (env.uploads / CASE / f"d{i}").mkdir()
    env.get()
    assert len(signals._cache) == signals._CACHE_MAX


def test_daily_sums_per_vietnam_date(env, monkeypatch):
    monkeypatch.setattr(signals.device_signals, "collect_with_errors", lambda d: ([
        pt("2026-01-01 23:59:59", "steps", 10.0), pt("2026-01-02 00:00:00", "steps", 20.0),
        pt("2026-01-02 07:00:00", "steps", 5.0), pt("2026-01-02 07:00:00", "distance", 1.25),
        pt("2026-01-02 08:00:00", "distance", 2.5), pt("2026-01-02 09:00:00", "floors", 3.0),
        pt("2026-01-02 09:00:00", "steps", None), pt("2026-01-03 09:00:00", "battery_level", 9.0),
        pt("2026-01-04 09:00:00", "steps", 0.0), pt("2026-01-05 09:00:00", "steps", None)], []))
    assert env.get()["devices"][0]["daily"] == [
        {"date": "2026-01-01", "steps": 10.0, "distance": None, "floors": None},
        {"date": "2026-01-02", "steps": 25.0, "distance": 3.75, "floors": 3.0},
        {"date": "2026-01-04", "steps": 0.0, "distance": None, "floors": None}]


def test_photo_locations_skip_recovered_and_duplicate_hashes(env):
    env.photo("/data/uploads/c/m/_recovered_trash/a.jpg", taken="2026-01-01T01:00:00", sha="gone")
    env.photo("/data/uploads/c/m/sdcard/a.jpg")
    env.photo("/data/uploads/c/m/sdcard/copy.jpg")
    env.photo("/data/uploads/c/m/sdcard/nohash1.jpg", sha="", taken="2026-01-01T09:00:00")
    env.photo("/data/uploads/c/m/sdcard/nohash2.jpg", sha="", taken="2026-01-03T09:00:00", kind="video")
    env.photo("/data/uploads/c/m/sdcard/zero.jpg", sha="h3", lat=0.0, lon=0.0)
    env.photo("/data/uploads/c/m/sdcard/far.jpg", sha="h4", lat=91.0)
    env.photo("/data/uploads/c/m/sdcard/bad.jpg", sha="h5", taken="0000:00:00")
    assert env.get()["devices"][0]["locations"] == [
        photo_loc("2026-01-01 09:00:00", "Ảnh EXIF", media(4)),
        photo_loc("2026-01-02 09:00:00", "Ảnh EXIF", media(2)),
        photo_loc("2026-01-03 09:00:00", "Video GPS", media(5, "video"))]
    sql = " ".join(env.db.sql)
    assert "taken_at IS NOT NULL" not in sql and "mtime" not in sql
    assert all(s.lstrip().upper().startswith("SELECT") for s in env.db.sql)


def test_iphone_photo_in_db_and_record_counted_once(env):
    env.photo(f"/data/uploads/c/Máy A/{MEDIA}/DCIM/100APPLE/IMG_0001.HEIC", taken="2026-01-02T05:00:00")
    env.photo("/data/uploads/c/Máy A/other/IMG_copy.HEIC", taken="2026-01-02T05:00:00")          # cùng hash
    env.photo("/data/uploads/c/Máy A/other/DCIM/IMG_0001.HEIC", taken="2026-01-05T05:00:00", sha="h2")  # trùng tên, ảnh khác
    env.record("vi_tri_anh_ios_p1.txt", "Thời gian | Tọa độ | Nguồn | Chi tiết",
               "2026-01-02 07:00:00 | 1.500000, 2.500000 | Ảnh iPhone (Photos.sqlite) | DCIM/100APPLE/IMG_0001.HEIC",
               "- | 3.500000, 4.500000 | Ảnh iPhone (Photos.sqlite) | DCIM/100APPLE/IMG_0002.HEIC")
    locs = env.get()["devices"][0]["locations"]
    assert [(p["ts"], p["source"]) for p in locs] == [
        ("2026-01-02 07:00:00", "Ảnh iPhone (Photos.sqlite)"), ("2026-01-05 05:00:00", "Ảnh EXIF")]


def test_same_name_in_a_nested_backup_is_still_shown(env):
    env.photo(f"/data/uploads/c/Máy A/cu/{MEDIA}/DCIM/100APPLE/IMG_0001.HEIC", taken="2026-01-05T05:00:00", sha="h2")
    env.record("vi_tri_anh_ios_p1.txt", "Thời gian | Tọa độ | Nguồn | Chi tiết",
               "2026-01-02 07:00:00 | 1.500000, 2.500000 | Ảnh iPhone (Photos.sqlite) | DCIM/100APPLE/IMG_0001.HEIC")
    assert [p["source"] for p in env.get()["devices"][0]["locations"]] == ["Ảnh iPhone (Photos.sqlite)", "Ảnh EXIF"]


def test_undated_record_does_not_hide_dated_db_photo(env):
    env.photo(f"/data/uploads/c/m/{MEDIA}/DCIM/100APPLE/IMG_0002.HEIC")
    env.record("vi_tri_anh_ios.txt", "Thời gian | Tọa độ | Nguồn | Chi tiết",
               "- | 1.500000, 2.500000 | Ảnh iPhone (Photos.sqlite) | DCIM/100APPLE/IMG_0002.HEIC")
    assert [p["source"] for p in env.get()["devices"][0]["locations"]] == ["Ảnh EXIF"]


IMG = "DCIM/100APPLE/IMG_0001.HEIC"


def ios_path(device="Máy A", key=IMG, media_dir=MEDIA):
    return f"/data/uploads/{CASE}/{device}/{media_dir}/{key}"


def ios_record(env, key=IMG, device="Máy A"):
    env.record("vi_tri_anh_ios.txt", "Thời gian | Tọa độ | Nguồn | Chi tiết",
               f"2026-01-02 07:00:00 | 1.500000, 2.500000 | Ảnh iPhone (Photos.sqlite) | {key}", device=device)


def iphone_media(env):
    """{thiết bị: media của điểm Photos.sqlite duy nhất}"""
    out = {}
    for d in env.get()["devices"]:
        (p,) = [p for p in d["locations"] if "Photos.sqlite" in p["source"]]
        out[d["device"]] = p["media"]
    return out


@pytest.mark.parametrize("thumb", ["", None])
def test_db_media_without_thumb(env, thumb):
    env.photo("/data/a.jpg", thumb=thumb)
    assert env.get()["devices"][0]["locations"][0]["media"] == media(1, thumb=False)


@pytest.mark.parametrize("kind", ["image", "video"])
def test_iphone_media_found_without_db_gps(env, kind):
    env.photo(ios_path(), lat=None, lon=None, kind=kind)
    ios_record(env)
    assert iphone_media(env) == {"Máy A": media(1, kind)}
    i = next(i for i, s in enumerate(env.db.sql) if "strpos" in s)
    assert "LIKE" not in env.db.sql[i] and env.db.args[i] == (CASE, f"/{MEDIA}/")


def test_iphone_media_same_path_on_two_devices(env):
    env.photo(ios_path("Máy B"), device="Máy B", lat=None, lon=None)
    ios_record(env)
    ios_record(env, device="Máy B")
    assert iphone_media(env) == {"Máy A": None, "Máy B": media(1)}
    env.photo(ios_path(), lat=None, lon=None)
    assert iphone_media(env) == {"Máy A": media(2), "Máy B": media(1)}


@pytest.mark.parametrize("path, device", [
    (ios_path(key="DCIM/100APPLE/IMG_0002.HEIC"), "Máy A"),
    (ios_path(key="DCIM/100APPLE/IMGx0001.HEIC"), "Máy A"),
    (ios_path(key=f"x/{IMG}"), "Máy A"),
    (ios_path(key=f"{IMG}.jpg"), "Máy A"),
    (ios_path(media_dir=MEDIA.replace("_ios_files", "xiosxfiles")), "Máy A"),  # "_" không phải ký tự đại diện
    (ios_path("Máy A/_recovered_backup"), "Máy A"),
    (ios_path("Máy B"), "Máy A"),  # cột device và thư mục mâu thuẫn
    (ios_path(), None),
])
def test_iphone_media_is_null_without_exact_file(env, path, device):
    env.photo(path, device=device, lat=None, lon=None)
    ios_record(env)
    assert iphone_media(env) == {"Máy A": None}


def test_iphone_media_ambiguous_is_null(env):
    for root in ("", "/old", "/older"):
        env.photo(root + ios_path(), lat=None, lon=None)
    ios_record(env)
    assert iphone_media(env) == {"Máy A": None}


def test_failed_media_lookup_keeps_locations(env):
    env.db.fail_media = True
    env.photo("/data/a.jpg")
    ios_record(env)
    d = env.get()["devices"][0]
    assert [p["media"] for p in d["locations"]] == [None, media(1)]
    assert d["source_errors"] == ["Không tra được tệp ảnh iPhone"]


def test_maps_screen_scrape_is_an_undated_place_after_dated_points(env):
    # giờ trong vi_tri_maps là lúc công cụ chụp màn hình, toạ độ được tra từ tên địa điểm
    env.photo("/data/a.jpg")
    env.record("vi_tri_maps.txt", "Thời gian | Tọa độ | Nguồn | Chi tiết",
               "2026-01-02 07:00:00 | 1.500000, 2.500000 | Google Maps (Gần đây) | Địa chỉ giả")
    photo, place = env.get()["devices"][0]["locations"]
    assert photo["kind"] == "photo"
    assert (place["kind"], place["ts"], place["approx"], place["label"]) == ("place", "", True, "Địa chỉ giả")


def test_new_location_files_are_seen_without_restart(env):
    raw = env.dev / "_aqf" / "location.txt"
    assert env.get()["devices"][0]["locations"] == []
    raw.write_text("last location=Location[gps 1.500000,2.500000 hAcc=5.0 et=+1s]\n")
    d = env.get()["devices"][0]
    assert [(p["kind"], p["accuracy_m"]) for p in d["locations"]] == [("device", 5.0)]
    assert d["source_errors"] == ["Vị trí máy: thiếu mốc giờ của máy, các điểm không có thời gian",
                                  "Ứng dụng dùng vị trí: không nhận ra định dạng nhật ký vị trí"]
    assert len(d["points"]) == 1
    raw.write_text("last location=null\n")
    assert env.get()["devices"][0]["locations"] == []


def test_device_only_in_db_is_listed(env):
    env.photo("/evidence/x.jpg", device="Máy ngoài")
    d = next(d for d in env.get()["devices"] if d["device"] == "Máy ngoài")
    assert len(d["locations"]) == 1 and len(d["missing"]) == 10


def test_sensors_dedupe_keeps_same_value_at_other_times_and_skips_headers(env):
    row = "2026-01-02 07:00:00 | Số bước chân | 10 bước"
    env.record("suc_khoe_ios.txt", "Thời gian | Chỉ số sức khỏe | Giá trị", row, row,
               "2026-01-02 08:00:00 | Số bước chân | 10 bước")
    env.record("sensor_x.txt", "Thơi gian | a | b", "Timestamp | a | b")
    body = env.client.get(f"/api/cases/{CASE}/sensors").json()
    assert [i["ts"] for i in body["items"][0]["items"]] == ["2026-01-02 07:00:00", "2026-01-02 08:00:00"]
    assert body["devices"] == ["Máy A"]


def test_failed_source_is_not_missing_and_not_cached(env, monkeypatch):
    calls = []

    def partial(d):
        calls.append(d)
        return [], ["Wi-Fi: không đọc được tệp nguồn"]

    monkeypatch.setattr(signals.device_signals, "collect_with_errors", partial)
    d = env.get()["devices"][0]
    assert d["source_errors"] == ["Wi-Fi: không đọc được tệp nguồn"]
    assert "wifi" not in d["missing"] and "steps" in d["missing"]
    env.get()
    assert len(calls) == 2


def test_unreadable_iphone_locations_are_reported(env):
    (env.dev / "_records" / "vi_tri_anh_ios.txt").mkdir(parents=True)
    d = env.get()["devices"][0]
    assert len(d["source_errors"]) == 1 and len(d["points"]) == 1


@pytest.mark.parametrize("name", [".", "%2e", "khong-co"])
def test_sensors_unknown_or_empty_case_404(env, name):
    r = env.client.get(f"/api/cases/{name}/sensors")
    assert r.status_code == 404


def test_sensors_never_lists_uploads_root(env, monkeypatch):
    # even if such a case name were registered
    monkeypatch.setattr(signals.indexer, "cases", lambda c: [{"name": "."}])
    with pytest.raises(cases.HTTPException) as e:
        cases.sensor_data(".")
    assert e.value.status_code == 404


def test_photo_preview_is_a_jpeg_and_leaves_the_file_alone(env, monkeypatch, tmp_path):
    import io

    from PIL import Image

    def heic(path):
        exif = Image.Exif()
        exif[0x0112] = 6  # ảnh dọc
        Image.new("RGB", (3000, 1000), "red").save(path, "PNG", exif=exif)
        return path

    inside, outside = heic(env.dev / "a.heic"), heic(tmp_path / "b.heic")
    bad = env.dev / "c.heic"
    bad.write_bytes(b"hong")
    files = {1: (inside, "image"), 2: (outside, "image"), 3: (bad, "image"), 4: (inside, "video")}
    monkeypatch.setattr(signals, "allowed", lambda p: p.is_relative_to(env.uploads.resolve()))
    monkeypatch.setattr(signals.indexer, "get_file", lambda c, i: {"path": str(files[i][0]), "kind": files[i][1]} if i in files else None)
    before = inside.read_bytes(), sorted(env.dev.rglob("*"))
    r = env.client.get("/api/signals/preview/1")
    assert r.status_code == 200 and r.headers["content-type"] == "image/jpeg"
    w, h = Image.open(io.BytesIO(r.content)).size
    assert h > w and h <= 2048
    assert (inside.read_bytes(), sorted(env.dev.rglob("*"))) == before
    assert [env.client.get(f"/api/signals/preview/{i}").status_code for i in (2, 3, 4, 5)] == [404, 415, 404, 404]
    assert TestClient(main.app).get("/api/signals/preview/1").status_code == 401
