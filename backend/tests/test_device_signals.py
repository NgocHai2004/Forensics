"""Device signal parser tests. All fixtures are synthetic."""
import calendar
import logging
from pathlib import Path

import pytest

from app.services.device_signals import collect, collect_with_errors, failed_metrics

HOUR = calendar.timegm((2030, 5, 10, 3, 0, 0))  # 10:00 in Vietnam


def _section(name: str, body: str, end: str = "2030-05-10 14:00:00") -> str:
    return (f"DUMP OF SERVICE {name}:\n{body.rstrip()}\n"
            f"--------- 0.010s was the duration of dumpsys {name}, ending at: {end}\n")


def _device(tmp_path: Path, dumpsys: str = "", wifi: str = "", health: dict | None = None) -> Path:
    for sub in ("_aqf", "_records"):
        (tmp_path / sub).mkdir()
    if dumpsys:
        (tmp_path / "_aqf/dumpsys.txt").write_text(dumpsys, encoding="utf-8")
    if wifi:
        (tmp_path / "_aqf/wifi.txt").write_text(wifi, encoding="utf-8")
    for name, text in (health or {}).items():
        (tmp_path / "_records" / name).write_text(text, encoding="utf-8")
    return tmp_path


def _of(points: list[dict], metric: str) -> list[tuple]:
    return [(p["ts"], p["value"]) for p in points if p["metric"] == metric]


BATTERY = """\
Battery History [Format: 2] (1% used, 1KB used of 4096KB, 3 strings using 1KB):
  05-10 08:00:00.100 RESET:TIME: 2030-05-10-08-00-00-100
  05-10 08:00:00.100 080 c4000001 status=discharging temp=290 volt=4000 -sub_screen -screen_doze
  05-10 08:01:00.000 080 c4100001 +screen +wake_lock=u0a1:"fake +screen temp=999 x"
                 Details: cpu=1u+1s
  05-10 08:02:00.000 079 c4100001 temp=301
  05-10 08:03:00.000 079 c4000001 -screen +sub_screen +screen_doze
  05-10 08:04:00.000 079 c4000001 temp=301
  05-10 08:05:00.000 080 c4000001 +plugged

Per-PID Stats:
  PID 1 wake time: +1s
"""


def test_battery_history(tmp_path):
    pts = collect(_device(tmp_path, _section("batterystats", BATTERY)))
    assert _of(pts, "battery_level") == [
        ("2030-05-10 08:00:00", 80.0), ("2030-05-10 08:02:00", 79.0), ("2030-05-10 08:05:00", 80.0)]
    assert _of(pts, "battery_temp") == [
        ("2030-05-10 08:00:00", 29.0), ("2030-05-10 08:02:00", 30.1), ("2030-05-10 08:04:00", 30.1)]
    assert _of(pts, "screen") == [
        ("2030-05-10 08:00:00", 0.0), ("2030-05-10 08:01:00", 1.0), ("2030-05-10 08:03:00", 0.0)]
    assert {(p["unit"], p["source"]) for p in pts if p["metric"] == "battery_temp"} == {("°C", "batterystats")}
    assert set(pts[0]) == {"ts", "metric", "value", "text", "unit", "source"}
    assert [p["ts"] for p in pts] == sorted(p["ts"] for p in pts)


def test_history_lines_of_other_services_are_ignored(tmp_path):
    assert collect(_device(tmp_path, _section("other", BATTERY))) == []


def test_older_history_block_is_merged_without_double_counting(tmp_path):
    older = """
Latest newbatterystats:
  05-10 07:00:00.000 RESET:TIME: 2030-05-10-07-00-00-000
  05-10 07:00:00.000 081 c4000001 temp=280
  05-10 07:30:00.000 080 c4100001 +screen
  05-10 08:00:00.050 080 c4100001 temp=290 +screen
"""
    repeated = BATTERY  # the same history printed a second time
    pts = collect(_device(tmp_path, _section("batterystats", BATTERY + older + "\n" + repeated)))
    assert _of(pts, "battery_level") == [
        ("2030-05-10 07:00:00", 81.0), ("2030-05-10 07:30:00", 80.0),
        ("2030-05-10 08:02:00", 79.0), ("2030-05-10 08:05:00", 80.0)]
    # 08:00:00.050 and 08:00:00.100 are the same reading around the history reset
    assert _of(pts, "battery_temp") == [
        ("2030-05-10 07:00:00", 28.0), ("2030-05-10 08:00:00", 29.0),
        ("2030-05-10 08:02:00", 30.1), ("2030-05-10 08:04:00", 30.1)]
    # the second history starts with the screen off, so it went off somewhere around the reset
    assert _of(pts, "screen") == [
        ("2030-05-10 07:00:00", 0.0), ("2030-05-10 07:30:00", 1.0), ("2030-05-10 08:00:00", 0.0),
        ("2030-05-10 08:01:00", 1.0), ("2030-05-10 08:03:00", 0.0)]


def test_screen_state_is_seeded_from_flags_after_reset(tmp_path):
    body = """\
Battery History:
  05-10 07:00:00.000 RESET:TIME: 2030-05-10-07-00-00-000
  05-10 07:00:00.000 080 c4100001 temp=280
  05-10 07:10:00.000 080 c4100001 +wifi
  05-10 08:00:00.000 RESET:TIME: 2030-05-10-08-00-00-000
  05-10 08:00:00.000 080 c4100001 temp=290 +screen
  05-10 09:00:00.000 RESET:TIME: 2030-05-10-09-00-00-000
  05-10 09:00:00.000 080 c4000001 temp=291
  05-10 09:30:00.000 080 c4100001 +screen
"""
    pts = collect(_device(tmp_path, _section("batterystats", body)))
    assert _of(pts, "screen") == [
        ("2030-05-10 07:00:00", 1.0), ("2030-05-10 09:00:00", 0.0), ("2030-05-10 09:30:00", 1.0)]


def test_battery_new_year_rollover(tmp_path):
    body = """\
Battery History [Format: 2]:
  12-31 23:00:00.000 RESET:TIME: 2029-12-31-23-00-00
  12-31 23:00:00.000 050 c4100001 temp=250
  01-01 00:30:00.000 049 c4100001 temp=251
"""
    pts = collect(_device(tmp_path, _section("batterystats", body, "2030-01-01 01:00:00")))
    assert _of(pts, "battery_level") == [("2029-12-31 23:00:00", 50.0), ("2030-01-01 00:30:00", 49.0)]


def test_battery_without_anchor_uses_dump_date(tmp_path):
    body = "Battery History:\n  12-31 23:00:00.000 050 c4100001\n  01-01 00:30:00.000 049 c4100001\n"
    pts = collect(_device(tmp_path, _section("batterystats", body, "2030-01-01 01:00:00")))
    assert [t for t, _ in _of(pts, "battery_level")] == ["2029-12-31 23:00:00", "2030-01-01 00:30:00"]


def test_thermal_snapshot(tmp_path):
    body = """\
Cached temperatures:
\tTemperature{mValue=55.5, mType=0, mName=CPU, mStatus=0}
\tTemperature{mValue=44.1, mType=3, mName=SKIN, mStatus=1}
\tTemperature{mValue=0.0, mType=4, mName=USB_PORT, mStatus=0}
Current temperatures from HAL:
\tTemperature{mValue=-274.0, mType=0, mName=CPU, mStatus=0}
\tTemperature{mValue=37.4, mType=3, mName=SKIN, mStatus=0}
\tTemperature{mValue=-127.0, mType=4, mName=USB_PORT, mStatus=0}
\tTemperature{mValue=NaN, mType=9, mName=NPU, mStatus=0}
Temperature static thresholds from HAL:
\tTemperatureThreshold{mType=0, mName=CPU, mHotThrottlingThresholds=[NaN, 60.0]}
"""
    pts = collect(_device(tmp_path, _section("thermalservice", body, "2030-05-10 14:00:09")))
    assert {(p["ts"], p["text"], p["value"], p["cached"]) for p in pts} == {
        ("2030-05-10 14:00:09", "SKIN", 37.4, False),            # current reading wins over the cached one
        ("2030-05-10 14:00:09", "CPU", 55.5, True)}   # only a cached reading exists
    assert {p["metric"] for p in pts} == {"device_temp"}


def test_netstats_sums_xt_idents_only(tmp_path):
    def block(rb, tb, st=HOUR):
        return ("  ident=[{type=1, wifiNetworkKey=\"net\"}] uid=-1 set=ALL tag=0x0\n"
                "    NetworkStatsHistory: bucketDuration=3600\n"
                f"      st={st} rb={rb} rp=1 tb={tb} tp=1 op=0\n")
    body = ("Dev stats:\n  History since boot:\n" + block(9000, 9000)
            + "Xt stats:\n  Pending bytes: 5\n  History since boot:\n"
            + block(100, 10) + block(200, 20) + block(5, 6, HOUR + 3600)
            + "UID stats:\n  History since boot:\n" + block(7000, 7000)
            + "UID tag stats:\n  History since boot:\n" + block(7000, 7000))
    pts = collect(_device(tmp_path, _section("netstats", body)))
    assert _of(pts, "net_rx") == [("2030-05-10 10:00:00", 300.0), ("2030-05-10 11:00:00", 5.0)]
    assert _of(pts, "net_tx") == [("2030-05-10 10:00:00", 30.0), ("2030-05-10 11:00:00", 6.0)]


def test_netstats_complete_history_replaces_since_boot(tmp_path):
    body = (f"Xt stats:\n  History since boot:\n      st={HOUR} rb=1 rp=1 tb=1 tp=1 op=0\n"
            f"  Complete history:\n      st={HOUR} rb=8 rp=1 tb=9 tp=1 op=0\n")
    pts = collect(_device(tmp_path, _section("netstats", body)))
    assert [v for _, v in _of(pts, "net_rx") + _of(pts, "net_tx")] == [8.0, 9.0]


WIFI = """\
WifiMetrics:
mConnectionEvents:
startTime=12-30 7:5:3.66, SSID="Cafe, tang 2", BSSID=02:00:00:00:00:01, durationMillis=7790, roamType=X, connectionResult=1, level2FailureCode=NONE, connectivityLevelFailureCode=NONE, signalStrength=-57, wifiState=X
startTime=1-2 17:5:30.666, SSID="Lab", BSSID=02:00:00:00:00:02, durationMillis=265, roamType=X, connectionResult=0, level2FailureCode=ASSOCIATION_REJECTION, connectivityLevelFailureCode=NONE, signalStrength=0, wifiState=X
startTime=<null>, SSID="Lab", BSSID=02:00:00:00:00:02, durationMillis=1, connectionResult=0, signalStrength=-50
"""


def test_wifi_events(tmp_path, caplog):
    with caplog.at_level(logging.WARNING):
        pts = collect(_device(tmp_path, _section("x", "y", "2030-01-03 09:00:00"), WIFI))
    assert _of(pts, "wifi") == [("2029-12-30 07:05:03", -57.0), ("2030-01-02 17:05:30", None)]
    assert "Cafe, tang 2" in pts[0]["text"] and "7.8 s" in pts[0]["text"] and "thành công" in pts[0]["text"]
    assert "thất bại" in pts[1]["text"] and "ASSOCIATION_REJECTION" in pts[1]["text"]
    assert "Wi-Fi: 1 lần" in caplog.text and "Lab" not in caplog.text


HEALTH = """\
Thời gian | Chỉ số sức khỏe | Giá trị
2030-05-10 20:00:00 | Số bước chân | 12 bước
2030-05-10 19:00:00 | Số bước chân | 12 bước
2030-05-10 20:00:00 | Quãng đường đi bộ/chạy | 5.38 m
2030-05-10 18:00:00 | Quãng đường đi bộ/chạy | 1.5 km
2030-05-10 17:00:00 | Quãng đường đi bộ/chạy | 7
2030-05-10 16:00:00 | Số tầng đã leo | 2 tầng
2030-05-10 16:00:00 | Nhịp tim (BPM) | 80 lần/phút
- | Số bước chân | 3 bước
2030-05-10 15:00:00 | Số bước chân | -
"""


def test_health_utc_to_vietnam_and_units(tmp_path):
    pts, errors = collect_with_errors(_device(tmp_path, health={"suc_khoe_ios.txt": HEALTH}))
    assert _of(pts, "steps") == [("2030-05-11 02:00:00", 12.0), ("2030-05-11 03:00:00", 12.0)]
    assert _of(pts, "distance") == [("2030-05-11 03:00:00", 5.38)]  # km and no unit: scale unknown
    assert any(e.startswith("Quãng đường:") and "2 dòng" in e for e in errors)
    assert _of(pts, "floors") == [("2030-05-10 23:00:00", 2.0)]
    assert {p["source"] for p in pts} == {"_records/suc_khoe_ios.txt"}


def test_health_parts_and_stale_single_file(tmp_path):
    head = "Thời gian | Chỉ số sức khỏe | Giá trị\n"
    a, b = "2030-05-10 01:00:00 | Số bước chân | 5 bước\n", "2030-05-10 02:00:00 | Số bước chân | 5 bước\n"
    pts = collect(_device(tmp_path, health={
        "suc_khoe_ios.txt": head + a, "suc_khoe_ios_p1.txt": head + a, "suc_khoe_ios_p2.txt": head + b}))
    assert len(_of(pts, "steps")) == 2


def test_missing_and_malformed_inputs(tmp_path, caplog):
    assert collect_with_errors(tmp_path / "nowhere") == ([], [])  # absent is not an error
    bad = _section("batterystats", "Battery History:\n  13-45 99:00:00.000 RESET:TIME: 2030-13-45-99-00-00\n"
                                   "  13-45 08:00:00.000 050 c4100001 temp=abc\n")
    bad += _section("thermalservice", "\tTemperature{mValue=31.0, mType=3, mName=SKIN, mStatus=0}")
    with caplog.at_level(logging.WARNING):
        pts = collect(_device(tmp_path, bad))
    assert [p["metric"] for p in pts] == ["device_temp"]
    assert "Pin và màn hình:" in caplog.text


def _errors(dev):
    points, errors = collect_with_errors(dev)
    assert points == collect(dev)
    assert not any("/" in e or "Error" in e or "tmp" in e for e in errors), errors
    return points, failed_metrics(errors), errors


BATTERY_METRICS = {"battery_level", "battery_temp", "screen"}
DUMP_METRICS = BATTERY_METRICS | {"device_temp", "net_rx", "net_tx"}


def test_clean_sources_and_absent_sections_are_not_errors(tmp_path):
    points, failed, errors = _errors(_device(tmp_path, _section("batterystats", BATTERY), WIFI.rsplit("startTime", 1)[0]))
    assert points and errors == ["Múi giờ: không xác định được múi giờ của máy, giờ được giữ nguyên theo máy"]
    assert failed == set()


def test_truncated_dump_is_reported_and_keeps_battery(tmp_path):
    points, failed, _ = _errors(_device(tmp_path, "DUMP OF SERVICE batterystats:\n" + BATTERY))
    assert len(_of(points, "battery_level")) == 3
    assert failed == DUMP_METRICS  # the sections after the cut are lost too


def test_service_timeout_is_reported(tmp_path):
    body = "*** SERVICE 'netstats' DUMP TIMEOUT (10000ms) EXPIRED ***\n"
    assert _errors(_device(tmp_path, _section("netstats", body)))[1] == {"net_rx", "net_tx"}


@pytest.mark.parametrize("name,body,metrics", [
    ("batterystats", "Battery History:\n   +1h02m03s004ms (2) 084 +screen\n", BATTERY_METRICS),
    ("netstats", "Xt stats:\n    NetworkStatsHistory: bucketDuration=3600\n      bucketStart=1 rxBytes=2\n", {"net_rx", "net_tx"}),
])
def test_unknown_format_is_an_error_not_missing(tmp_path, name, body, metrics):
    assert _errors(_device(tmp_path, _section(name, body)))[1] == metrics


def test_unreadable_files_are_reported(tmp_path):
    dev = _device(tmp_path, health={"suc_khoe_ios.txt": HEALTH})
    for path in ("_aqf/dumpsys.txt", "_aqf/wifi.txt", "_records/suc_khoe_ios_p2.txt"):
        (dev / path).mkdir()
    points, failed, _ = _errors(dev)
    assert _of(points, "steps")
    assert failed == DUMP_METRICS | {"wifi", "steps", "distance", "floors"}


def _tz(dev, value):
    (dev / "_aqf/getprop.txt").write_text(f"[persist.sys.timezone]: [{value}]\n", encoding="utf-8")
    return dev


def test_device_local_times_are_converted(tmp_path):
    thermal = _section("thermalservice", "\tTemperature{mValue=31.0, mType=3, mName=SKIN, mStatus=0}")
    net = _section("netstats", f"Xt stats:\n      st={HOUR} rb=1 rp=1 tb=1 tp=1 op=0\n")
    dev = _tz(_device(tmp_path, _section("batterystats", BATTERY) + thermal + net, WIFI, {"suc_khoe_ios.txt": HEALTH}), "Europe/Paris")
    points, errors = collect_with_errors(dev)
    assert _of(points, "battery_level")[0][0] == "2030-05-10 13:00:00"  # summer, UTC+2
    assert _of(points, "screen")[1][0] == "2030-05-10 13:01:00"
    assert _of(points, "device_temp")[0][0] == "2030-05-10 19:00:00"
    assert _of(points, "wifi")[1][0] == "2030-01-02 23:05:30"  # winter, UTC+1
    assert _of(points, "net_rx")[0][0] == "2030-05-10 10:00:00"  # already absolute
    assert _of(points, "steps")[0][0] == "2030-05-11 02:00:00"
    assert not any(e.startswith("Múi giờ") for e in errors)
    assert [p["ts"] for p in points] == sorted(p["ts"] for p in points)


@pytest.mark.parametrize("tz,reported", [("Asia/Ho_Chi_Minh", False), ("Asia/Saigon", False), ("Mars/Base", True), ("../x", True)])
def test_invalid_timezone_keeps_time_and_is_reported(tmp_path, tz, reported):
    points, errors = collect_with_errors(_tz(_device(tmp_path, _section("batterystats", BATTERY)), tz))
    assert _of(points, "battery_level")[0][0] == "2030-05-10 08:00:00"
    assert any(e.startswith("Múi giờ") for e in errors) is reported
