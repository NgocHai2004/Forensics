"""Synthetic data only."""
import json

import pytest

from app.services import location_traces as lt

END = "--------- 0.1s was the duration of dumpsys x, ending at: 2026-01-02 12:00:00\n"
EVENTS = """Location Manager State:
  Event Log:
    01-02 08:01:00.000: gps provider +registration 101/com.a.maps/AA11 -> Request[@+1s0ms HIGH_ACCURACY, WorkSource{101 com.a.maps}]
    01-02 08:05:00.000: gps provider delivered location[1] to 101/com.a.maps/AA11
    01-02 08:09:00.000: gps provider delivered location[2] to 101/com.a.maps[tag]/AA11
    12-31 23:10:00.000: fused provider +registration 102/com.b.taxi/BB22 -> Request[@+5s0ms BALANCED, WorkSource{102 com.b.taxi}]
    01-02 08:10:00.000: passive provider +registration 103/com.c.idle/CC33 -> Request[PASSIVE, minUpdateInterval=0]
    01-02 08:11:00.000: gps provider delivered location[1] to 1000/android[X]/DD44
    01-02 08:12:00.000: gps provider received location[1]
"""
APPOPS = """DUMP OF SERVICE appops:
  Uid u0a1:
    Package com.d.bank:
      FINE_LOCATION (allow):
        null=[
          Access: [top-s] 2025-11-01 07:00:00.123 (-9d)
        ]
      MONITOR_LOCATION (allow / switch COARSE_LOCATION=allow):
        null=[
          Access: [top-s] 2025-11-02 07:00:00.123 (-9d) duration=+1s
          Access: [bg-s] 2025-11-02 07:30:00.123 (-9d) duration=+1s
          Reject: [cch-s] 2025-11-03 07:30:00.123 (-9d)
        ]
      CAMERA (allow):
        null=[
          Access: [top-s] 2025-11-04 07:00:00.123 (-9d)
        ]
"""
SLOC = """DUMP OF SERVICE HIGH sec_location:
[2025-12-20 08:31:00.101] L/57965ef/com.e.weather/0/30000/Bg/{Prm:Fn/Bg}
[2025-12-20 08:31:05.101] L/57965ef/com.e.weather/[N, A : 18.54, T : 1, ET : 2, h : 25/27]
[2025-12-20 09:31:05.101] L/57965ef/com.e.weather/REM
"""


@pytest.fixture
def dev(tmp_path):
    (tmp_path / "_aqf").mkdir()

    def write(tz="Asia/Ho_Chi_Minh", **files):
        for name, text in files.items():
            (tmp_path / "_aqf" / f"{name}.txt").write_text(text, encoding="utf-8")
        (tmp_path / "_aqf/getprop.txt").write_text(f"[persist.sys.timezone]: [{tz}]\n", encoding="utf-8")
        return tmp_path
    return write


def uses(points):
    return [(p["ts"], p["text"], p["source"]) for p in points]


def test_event_log_one_point_per_hour_and_year_from_the_dump(dev):
    locations, points, errors = lt.collect(dev(location=EVENTS, dumpsys="DUMP OF SERVICE x:\n" + END))
    assert (locations, errors) == ([], [])
    assert uses(points) == [("2025-12-31 23:10:00", "com.b.taxi", lt.REQUESTED), ("2026-01-02 08:05:00", "com.a.maps", lt.RECEIVED)]
    assert points[0] == {"ts": "2025-12-31 23:10:00", "metric": "location_use", "value": None, "text": "com.b.taxi",
                         "unit": "", "source": lt.REQUESTED}


def test_no_dump_date_means_no_points(dev):
    assert lt.collect(dev(location=EVENTS)) == ([], [], [f"{lt.USE}: 4 dòng bị bỏ vì không xác định được năm"])


def test_event_log_from_dumpsys_when_there_is_no_file(dev):
    _, points, errors = lt.collect(dev(dumpsys=APPOPS + END + "DUMP OF SERVICE location:\n" + EVENTS + END))
    assert {p["text"] for p in points} == {"com.a.maps", "com.b.taxi", "com.d.bank"} and errors == []


def test_app_ops_only_position_requests(dev):
    _, points, _ = lt.collect(dev(dumpsys=APPOPS + END))
    assert uses(points) == [("2025-11-02 07:00:00", "com.d.bank", lt.REQUESTED)]


def test_samsung_sources(dev):
    gps = ("Location Manager State:\n      [2025-12-16 10:01:15]: ProviderRequest[@+997ms, HIGH_ACCURACY, WorkSource{101 com.a.maps, 102 com.b.taxi}] WorkSource{}, \n"
           "      [2025-12-16 11:01:15]: ProviderRequest[OFF] WorkSource{}, \n    01-02 08:12:00.000: gps provider received location[1]\n")
    _, points, errors = lt.collect(dev(location=gps, dumpsys=SLOC + END))
    assert uses(points) == [("2025-12-16 10:01:15", "com.a.maps", lt.REQUESTED), ("2025-12-16 10:01:15", "com.b.taxi", lt.REQUESTED),
                            ("2025-12-20 08:31:05", "com.e.weather", lt.RECEIVED)]
    assert errors == []


def test_timezone(dev):
    _, points, _ = lt.collect(dev(tz="UTC", dumpsys=APPOPS + END))
    assert points[0]["ts"] == "2025-11-02 14:00:00"
    _, points, errors = lt.collect(dev(tz="Nowhere/X", dumpsys=APPOPS + END))
    assert points[0]["ts"] == "2025-11-02 07:00:00" and errors[0].startswith("Múi giờ:")


def test_unknown_format(dev):
    assert lt.collect(dev(location="something else\n"))[2] == [f"{lt.USE}: không nhận ra định dạng nhật ký vị trí"]


def test_sms_map_links(dev):
    url = "https://maps.apple.com/place?coordinate=1.500000,2.500000&name=Qu%C3%A1n%20X&span=0.1,0.1"
    sms = (f"Row: 0 _id=1, address=1, date=1767312000000, type=1, read=1, body=xem\n{url}\n"
           f"Row: 1 _id=2, address=1, date=1767312000000, type=2, read=1, body={url} {url}\n"
           "Row: 2 _id=3, address=1, date=0, type=1, read=1, body=https://maps.apple.com/place?coordinate=1.5,2.5\n"
           "Row: 3 _id=4, address=1, date=1767312000000, type=1, read=1, body=https://maps.apple.com/?q=a https://maps.apple.com/place?coordinate=95,2\n")
    locations, points, errors = lt.collect(dev(sms=sms))
    assert points == [] and errors == []
    assert [(p["ts"], p["source"], p["label"]) for p in locations] == [
        ("2026-01-02 07:00:00", "Liên kết bản đồ trong SMS nhận được", ""),
        ("2026-01-02 07:00:00", "Liên kết bản đồ trong SMS đã gửi", ""),
        ("", "Liên kết bản đồ trong SMS nhận được", "")]
    assert locations[0] | {"ts": "", "label": ""} == {"ts": "", "lat": 1.5, "lon": 2.5, "source": "Liên kết bản đồ trong SMS nhận được",
                                                       "kind": "place", "accuracy_m": None, "approx": False, "label": ""}


def test_app_hang_report(tmp_path):
    def report(package, text):
        folder = tmp_path / f"sdcard/Android/data/{package}/files/anr"
        folder.mkdir(parents=True)
        (folder / "portal_info_stub.txt").write_text(text, encoding="utf-8")

    info = {"latitude": 1.5, "longitude": 2.5, "current_time": 1767312000000}
    report("com.a.food", json.dumps({"events": [{"commonInfo": info}, {}]}))
    report("com.b.shop", json.dumps({"events": [{"commonInfo": info | {"latitude": 0.0, "longitude": 0.0}}]}))
    report("com.c.cut", '{"events": [')
    locations, points, errors = lt.collect(tmp_path)
    assert points == [] and errors == [f"{lt.REPORT}: không đọc được tệp nguồn"]
    assert locations == [{"ts": "2026-01-02 07:00:00", "lat": 1.5, "lon": 2.5, "source": "Báo cáo lỗi ứng dụng (com.a.food)",
                          "kind": "place", "accuracy_m": None, "approx": False, "label": ""}]


def test_empty_and_unreadable(tmp_path):
    assert lt.collect(tmp_path) == ([], [], [])
    for name in ("dumpsys", "location", "sms"):
        (tmp_path / f"_aqf/{name}.txt").mkdir(parents=True)
    assert lt.collect(tmp_path) == ([], [], [f"{lt.USE}: không đọc được tệp nguồn", f"{lt.SMS}: không đọc được tệp nguồn"])
