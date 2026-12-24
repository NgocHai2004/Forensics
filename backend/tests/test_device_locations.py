"""Vị trí máy và địa điểm bản đồ. Toàn bộ dữ liệu ở đây là giả."""
import pytest

from app.services import device_locations as dl

# 2026-01-10 10:00:00 giờ VN; máy đã chạy 2 ngày
RTC = 1768014000000
ELAPSED = 2 * 86400 * 1000
CLOCK = f"  nowRTC={RTC}=2026-01-10 10:00:00.000 nowELAPSED={ELAPSED}"
HEAD = "Thời gian | Tọa độ | Nguồn | Chi tiết"


def loc(provider="gps", at="10.500000,20.250000", acc="40.2", et="+1d23h30m0s500ms"):
    return f"      last location=Location[{provider} {at} hAcc={acc} et={et} alt=1.0 vAcc=2.0]"


def dump(*alarm, location=()):
    return "\n".join(["DUMP OF SERVICE CRITICAL activity:", "  x",
                      "DUMP OF SERVICE alarm:", *alarm, "--------- 0.0s was the duration of dumpsys alarm, ending at: 2026-01-10 10:00:00",
                      "DUMP OF SERVICE location:", *location, "--------- 0.0s was the duration of dumpsys location, ending at: 2026-01-10 10:00:01",
                      "DUMP OF SERVICE sec_location:", loc("other"), ""])


@pytest.fixture
def dev(tmp_path):
    def write(name, *lines):
        p = tmp_path / name
        p.parent.mkdir(exist_ok=True)
        p.write_text("\n".join(lines) + "\n", encoding="utf-8")
    write.path = tmp_path
    return write


def test_elapsed_becomes_vietnam_time(dev):
    dev("_aqf/dumpsys.txt", dump(CLOCK))
    dev("_aqf/location.txt", loc())
    pts, errors = dl.collect(dev.path)
    assert errors == []
    assert pts == [{"ts": "2026-01-10 09:30:00", "lat": 10.5, "lon": 20.25, "source": "Android (gps)",
                    "kind": "device", "accuracy_m": 40.2, "approx": False, "label": ""}]


@pytest.mark.parametrize("text,ms", [
    ("+19d1h34m27s156ms", 1647267156), ("+5ms", 5), ("+3m", 180000), ("+2s7ms", 2007), ("0", None), ("?", None), ("-5s", None)])
def test_elapsed(text, ms):
    assert dl._elapsed_ms(text) == ms


def test_null_and_repeated_providers(dev):
    dev("_aqf/dumpsys.txt", dump(CLOCK))
    dev("_aqf/location.txt", loc("network"), loc("network"), loc("fused"), "      last location=null", loc("network", et="+1d23h40m0s"))
    pts, errors = dl.collect(dev.path)
    assert [(p["source"], p["ts"][11:]) for p in pts] == [
        ("Android (network)", "09:30:00"), ("Android (fused)", "09:30:00"), ("Android (network)", "09:40:00")]
    assert errors == []


def test_only_null_is_no_data_not_an_error(dev):
    dev("_aqf/location.txt", "  last location=null")
    assert dl.collect(dev.path) == ([], [])


def test_comma_decimals(dev):
    dev("_aqf/dumpsys.txt", dump(CLOCK))
    dev("_aqf/location.txt", loc(at="10,500000,-20,250000", acc="17,5"))
    (p,), _ = dl.collect(dev.path)
    assert (p["lat"], p["lon"], p["accuracy_m"]) == (10.5, -20.25, 17.5)


@pytest.mark.parametrize("alarm", [(), ("  nowRTC=abc nowELAPSED=1",)])
def test_missing_clock_keeps_point_without_time(dev, alarm):
    dev("_aqf/dumpsys.txt", dump(*alarm))
    dev("_aqf/location.txt", loc())
    (p,), errors = dl.collect(dev.path)
    assert p["ts"] == "" and errors == [dl.NO_CLOCK]


def test_no_dumpsys_keeps_point_without_time(dev):
    dev("_aqf/location.txt", loc())
    (p,), errors = dl.collect(dev.path)
    assert p["ts"] == "" and errors == [dl.NO_CLOCK]


def test_time_after_dump(dev):
    dev("_aqf/dumpsys.txt", dump(CLOCK))
    dev("_aqf/location.txt", loc("gps", et="+2d0h0m59s"), loc("fused", et="+2d0h1m1s"))
    (a, b), errors = dl.collect(dev.path)
    assert a["ts"] == "2026-01-10 10:00:59" and b["ts"] == ""
    assert errors == ["Vị trí máy: 1 điểm không xác định được giờ"]


def test_broken_lines_do_not_lose_the_others(dev):
    dev("_aqf/dumpsys.txt", dump(CLOCK))
    dev("_aqf/location.txt", loc(at="hỏng"), loc(at="95.0,20.0"), loc(acc="???", et="?"), loc("fused"))
    pts, errors = dl.collect(dev.path)
    assert [(p["source"], p["accuracy_m"], bool(p["ts"])) for p in pts] == [("Android (gps)", None, False), ("Android (fused)", 40.2, True)]
    assert errors == ["Vị trí máy: 2 dòng không đọc được toạ độ", "Vị trí máy: 1 điểm không xác định được giờ"]


def test_falls_back_to_location_section_only(dev):
    dev("_aqf/dumpsys.txt", dump(CLOCK, location=(loc("fused"),)))
    pts, errors = dl.collect(dev.path)
    assert [p["source"] for p in pts] == ["Android (fused)"] and pts[0]["ts"] and errors == []


def test_location_file_wins_over_section_and_vi_tri(dev):
    dev("_aqf/dumpsys.txt", dump(CLOCK, location=(loc("fused"),)))
    dev("_aqf/location.txt", loc("gps"))
    dev("_records/vi_tri.txt", HEAD, "Gần nhất | 1.500000, 2.500000 | Android (network) | location.txt")
    assert [p["source"] for p in dl.collect(dev.path)[0]] == ["Android (gps)"]


def test_vi_tri_only_when_raw_files_are_absent(dev):
    dev("_records/vi_tri.txt", HEAD, "Gần nhất | 1.500000, 2.500000 | Android (network) | location.txt",
        "2026-01-01 00:00:00 | 3.500000, 4.500000 | Ảnh MediaStore | a.jpg", "- | - | iOS Wi-Fi | x")
    pts, errors = dl.collect(dev.path)
    assert [(p["ts"], p["lat"], p["source"], p["kind"], p["accuracy_m"]) for p in pts] == [("", 1.5, "Android (network)", "device", None)]
    assert errors == []


def test_unknown_location_format_is_reported(dev):
    dev("_aqf/location.txt", "something else")
    assert dl.collect(dev.path) == ([], ["Vị trí máy: không nhận ra định dạng"])


def test_apple_maps_rules(dev):
    dev("_records/vi_tri_ios_maps_p1.txt", HEAD,
        "2026-01-02 07:00:00 | 1.5000001, 2.5 | Apple Maps | Quán giả",
        "2026-01-02 08:00:00 | 1.6, 2.6 | Apple Maps | Lịch sử vị trí Apple Maps",
        "- | 1.7, 2.7 | Apple Maps (Đã lưu) | Địa điểm đã lưu",
        "- | 1.8, 2.8 | Apple Maps (Tìm kiếm) | Chợ giả")
    dev("_records/vi_tri_ios_maps_p2.txt", HEAD, "- | 1.8, 2.8 | Apple Maps (Tìm kiếm) | Chợ giả")
    pts, errors = dl.collect(dev.path)
    assert [(p["ts"], p["approx"], p["label"]) for p in pts] == [
        ("2026-01-02 07:00:00", False, "Quán giả"), ("2026-01-02 08:00:00", False, ""), ("", False, ""), ("", True, "Chợ giả")]
    assert {p["kind"] for p in pts} == {"place"} and {p["accuracy_m"] for p in pts} == {None}
    assert errors == []


def test_google_recents_never_have_a_time(dev):
    dev("_records/vi_tri_maps.txt", HEAD, "2026-01-02 07:00:00 | 1.5, 2.5 | Google Maps (Gần đây) | Địa chỉ giả")
    assert dl.collect(dev.path) == ([{"ts": "", "lat": 1.5, "lon": 2.5, "source": "Google Maps (Gần đây)", "kind": "place",
                                      "accuracy_m": None, "approx": True, "label": "Địa chỉ giả"}], [])


def test_broken_place_lines_and_unreadable_file(dev):
    dev("_records/vi_tri_ios_maps.txt", HEAD, "hỏng", "- | a, b | Apple Maps | x", "- | 1.5, 200.0 | Apple Maps | x",
        "hôm qua | 1.5, 2.5 | Apple Maps | Quán giả")
    (dev.path / "_records/vi_tri_maps.txt").mkdir()
    (dev.path / "_aqf/location.txt").mkdir(parents=True)
    pts, errors = dl.collect(dev.path)
    assert [(p["ts"], p["label"]) for p in pts] == [("", "Quán giả")]
    assert errors == ["Vị trí máy: không đọc được tệp nguồn", "Địa điểm bản đồ: 3 dòng không đọc được toạ độ",
                      "Địa điểm bản đồ: 1 điểm không xác định được giờ", "Địa điểm bản đồ: không đọc được tệp nguồn"]
