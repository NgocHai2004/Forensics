"""Android activity parser tests. All fixtures are synthetic."""
import calendar
from pathlib import Path

from app.services.android_activity import collect

T0 = calendar.timegm((2030, 5, 10, 3, 0, 0)) * 1000  # 10:00 in Vietnam
VN = "[persist.sys.timezone]: [Asia/Ho_Chi_Minh]\n"


def _device(tmp_path: Path, getprop: str = VN, **files: str) -> Path:
    (tmp_path / "_aqf").mkdir()
    for name, text in {"getprop": getprop, **files}.items():
        (tmp_path / "_aqf" / f"{name}.txt").write_text(text, encoding="utf-8")
    return tmp_path


def _of(points: list[dict], metric: str) -> list[tuple]:
    return [(p["ts"][11:], p["value"], p["text"]) for p in points if p["metric"] == metric]


def _event(time: str, kind: str, package: str = "android", instance: int | None = None) -> str:
    tail = f" class=x.Main instanceId={instance}" if instance is not None else ""
    return f'    time="2030-05-10 {time}" type={kind} package={package}{tail} flags=0x0 \n'


def _usage(*events: str) -> str:
    daily = '  In-memory daily stats\n    packages\n      package=a.one totalTimeUsed="10:00"\n'
    return "user=0 \n  Last 24 hour events (timeRange=\"x\" )\n" + "".join(events) + daily + "".join(events)


def test_app_use_is_paired_collapsed_and_not_counted_twice(tmp_path):
    pts, errors = collect(_device(tmp_path, usagestats=_usage(
        _event("08:00:00", "ACTIVITY_PAUSED", "a.zero", 9),  # resumed before the log starts
        _event("08:00:00", "ACTIVITY_RESUMED", "a.one", 1),
        _event("08:00:10", "ACTIVITY_PAUSED", "a.one", 1),
        _event("08:00:12", "ACTIVITY_RESUMED", "a.one", 2),  # same app, next screen
        _event("08:00:20", "ACTIVITY_RESUMED", "a.two", 3),
        _event("08:00:22", "ACTIVITY_PAUSED", "a.one", 2),  # late pause still belongs to a.one
        _event("08:01:00", "ACTIVITY_PAUSED", "a.two", 3),
        _event("08:02:00", "ACTIVITY_RESUMED", "a.one", 4))))
    assert errors == []
    assert _of(pts, "app_use") == [("08:00:00", 20.0, "a.one"), ("08:00:20", 40.0, "a.two"), ("08:02:00", None, "a.one")]
    assert set(pts[0]) == {"ts", "metric", "value", "text", "unit", "source"}
    assert pts[0]["ts"] == "2030-05-10 08:00:00" and pts[0]["unit"] == "s"


def test_unsafe_pairs_have_no_duration(tmp_path):
    pts, _ = collect(_device(tmp_path, usagestats=_usage(
        _event("08:00:00", "ACTIVITY_RESUMED", "a.one", 1),
        _event("08:00:05", "ACTIVITY_RESUMED", "a.one", 1),
        _event("08:00:10", "ACTIVITY_PAUSED", "a.one", 1),
        _event("08:01:00", "ACTIVITY_RESUMED", "a.two", 2),
        _event("08:01:30", "ACTIVITY_STOPPED", "a.two", 2),
        _event("08:02:00", "ACTIVITY_RESUMED", "a.three"),
        _event("08:03:00", "ACTIVITY_PAUSED", "a.three"))))
    assert [v for _, v, _ in _of(pts, "app_use")] == [None, None, None]


def test_same_app_after_screen_off_is_a_new_use_and_unlocks_are_counted_once(tmp_path):
    pts, _ = collect(_device(tmp_path, usagestats=_usage(
        _event("08:00:00", "ACTIVITY_RESUMED", "a.one", 1),
        _event("08:01:00", "SCREEN_NON_INTERACTIVE"),
        _event("08:01:01", "ACTIVITY_PAUSED", "a.one", 1),
        _event("16:00:00", "KEYGUARD_HIDDEN"),
        _event("16:00:01", "ACTIVITY_RESUMED", "a.one", 1),
        _event("16:00:31", "ACTIVITY_PAUSED", "a.one", 1))))
    assert _of(pts, "app_use") == [("08:00:00", 61.0, "a.one"), ("16:00:01", 30.0, "a.one")]
    assert _of(pts, "unlock") == [("16:00:00", 1.0, "")]


def test_unknown_or_damaged_usage_log_is_reported(tmp_path):
    pts, errors = collect(_device(tmp_path, usagestats="something else\n"))
    assert pts == [] and errors == ["Ứng dụng đã mở: không nhận ra định dạng nhật ký sử dụng",
                                    "Mở khóa: không nhận ra định dạng nhật ký sử dụng"]
    (tmp_path / "_aqf/usagestats.txt").write_text(
        '  Last 24 hour events (x)\n    time="?" type=KEYGUARD_HIDDEN package=android\n', encoding="utf-8")
    assert collect(tmp_path) == ([], ["Ứng dụng đã mở: 1 sự kiện không đọc được", "Mở khóa: 1 sự kiện không đọc được"])


BATTERY = """\
Battery History [Format: 2]:
  12-31 08:00:00.000 RESET:TIME: 2029-12-31-08-00-00-000
  12-31 08:00:00.000 080 c4080001 status=charging plug=usb +plugged
  12-31 09:00:00.000 080 c4000001 plug=none -plugged
  12-31 10:00:00.000 079 c4000001 +wake_lock=u0a1:"fake +plugged x"
  01-01 07:00:00.500 078 c4080001 status=charging plug=ac +plugged
  01-01 08:00:00.000 START
  01-01 08:00:01.000 090 c4080001 plug=ac +plugged
"""
END = "--------- 0.010s was the duration of dumpsys batterystats, ending at: 2030-01-02 14:00:00\n"


def test_charge_crosses_the_year_and_skips_restated_state(tmp_path):
    older = "Older history:\n  12-30 07:00:00.000 079 c4000001\n  12-30 07:30:00.000 079 c4080001 +plugged\n"
    dump = f"DUMP OF SERVICE batterystats:\n{BATTERY}{older}{BATTERY}{END}DUMP OF SERVICE other:\n{BATTERY}"
    pts, errors = collect(_device(tmp_path, dumpsys=dump))
    assert errors == []
    assert [(p["ts"], p["value"], p["text"]) for p in pts] == [
        ("2029-12-30 07:30:00", 1.0, ""), ("2030-01-01 07:00:00", 1.0, "Củ sạc")]


def test_undatable_charge_is_dropped_and_counted(tmp_path):
    dump = "DUMP OF SERVICE batterystats:\n  05-10 07:00:00.000 079 c4000001\n  05-10 07:30:00.000 079 c4080001 +plugged\n"
    assert collect(_device(tmp_path, dumpsys=dump)) == ([], [
        "Sạc pin: tệp nguồn bị cắt hoặc đọc dở, dữ liệu có thể thiếu", "Sạc pin: 1 mốc giờ không đọc được"])


def test_calls(tmp_path):
    rows = [(T0, 1, 20), (T0 + 60000, 2, 0), (T0 + 120000, 3, 15), (T0 + 180000, 5, 9), (T0 + 240000, 51, 0), (0, 1, 5)]
    text = "".join(f"Row: {i} date={d}, number=SECRET, type={t}, duration={s}, name=SECRET, type=2\n"
                   for i, (d, t, s) in enumerate(rows))
    pts, errors = collect(_device(tmp_path, call_log=text))
    assert _of(pts, "call") == [("10:00:00", 20.0, "Gọi đến"), ("10:01:00", 0.0, "Gọi đi"),
                                ("10:02:00", 0.0, "Gọi nhỡ"), ("10:03:00", 0.0, "Gọi đến")]
    assert errors == ["Cuộc gọi: 1 cuộc gọi không rõ thời điểm", "Cuộc gọi: 1 cuộc gọi bị bỏ vì không rõ loại"]
    assert "SECRET" not in repr((pts, errors))


def test_sms_body_cannot_fake_rows(tmp_path):
    text = (f"Row: 0 address=SECRET, date={T0}, type=1, read=1, body=SECRET\n"
            f"Row: 0 address=x, date={T0}, type=1, read=1, body=quoted\ntype=2\n"
            f"Row: 1 address=SECRET, date={T0 + 1000}, type=2, read=1, body=ok\n"
            f"Row: 2 address=SECRET, date={T0 + 2000}, type=3, read=1, body=draft\n"
            "Row: 3 broken\n")
    pts, errors = collect(_device(tmp_path, sms=text))
    assert _of(pts, "sms") == [("10:00:00", 1.0, "Nhận"), ("10:00:01", 1.0, "Gửi")]
    assert errors == ["Tin nhắn SMS: 1 dòng không đọc được"]
    assert "SECRET" not in repr((pts, errors))


def test_notifications_use_the_post_time_only(tmp_path):
    def record(package, created):
        return (f"    NotificationRecord(0x0a: pkg={package} user=UserHandle{{0}} id=1)\n"
                f"            when=1/1\n            tickerText=SECRET\n{created}")
    text = (record("a.one", f"      mCreationTimeMs={T0}(x)\n      mUpdateTimeMs={T0 + 9000}\n")
            + record("a.one", f"      mCreationTimeMs={T0 + 5}\n") + record("a.two", "") + record("a.three", ""))
    pts, errors = collect(_device(tmp_path, notifications=text))
    assert _of(pts, "notification") == [("10:00:00", 1.0, "a.one")]
    assert errors == ["Thông báo: 2 thông báo không rõ thời điểm"]


def test_empty_and_denied_files_are_no_data(tmp_path):
    assert collect(tmp_path) == ([], [])
    device = _device(tmp_path, call_log="No result found.\n", usagestats="Permission Denial: can't dump\n", dumpsys="",
                     sms="Error while accessing provider:sms\njava.lang.SecurityException: Permission Denial\n",
                     notifications="")
    assert collect(device) == ([], [])


def test_device_clock_is_shifted_and_epoch_is_not(tmp_path):
    files = {"usagestats": _usage(_event("08:00:00", "KEYGUARD_HIDDEN")),
             "call_log": f"Row: 0 date={T0}, number=1, type=1, duration=20, name=\n"}
    pts, errors = collect(_device(tmp_path, "[persist.sys.timezone]: [Asia/Tokyo]\n", **files))
    assert [p["ts"][11:] for p in pts] == ["06:00:00", "10:00:00"] and errors == []
    (tmp_path / "_aqf/getprop.txt").unlink()
    pts, errors = collect(tmp_path)
    assert pts[0]["ts"][11:] == "08:00:00"
    assert errors == ["Múi giờ: không xác định được múi giờ của máy, giờ được giữ nguyên theo máy"]
