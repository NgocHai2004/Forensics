"""iPhone activity parser tests. All fixtures are synthetic."""
import plistlib
import sqlite3
from datetime import datetime
from pathlib import Path

import pytest

from app.services import iphone_activity
from app.services.iphone_activity import APPLE_EPOCH, collect

T = 1904612400 - APPLE_EPOCH  # 2030-05-10 03:00:00 UTC, 10:00 in Vietnam
TEN = "2030-05-10 10:00:00"
CALLS = "_ios_files/HomeDomain/Library/CallHistoryDB/CallHistory.storedata"
SMS = "_ios_files/HomeDomain/Library/SMS/sms.db"
KNOWN = "_ios_files/SystemPreferencesDomain/com.apple.wifi.known-networks.plist"
OLD_WIFI = "_ios_files/SystemPreferencesDomain/SystemConfiguration/com.apple.wifi.plist"
LOW = """{"timestamp":"2030-05-10 10:00:01.00 +0700","bug_type":"120"}
Incident Identifier: X
Date:                2030-05-10 05:00:00.903 +0200
Foreground Applications: com.example.app
Capacity: 1
Voltage: 3205 mV
"""


def _file(root: Path, rel: str) -> Path:
    path = root / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def _db(root: Path, rel: str, table: str, columns: str, rows: list[tuple]) -> Path:
    path = _file(root, rel)
    c = sqlite3.connect(path)
    c.execute(f"CREATE TABLE {table} ({columns})")
    c.executemany(f"INSERT INTO {table} VALUES ({','.join('?' * len(columns.split(',')))})", rows)
    c.commit()
    c.close()
    return path


def _brief(points: list[dict]) -> list[tuple]:
    return [(p["ts"], p["metric"], p["value"], p["text"]) for p in points]


def _snapshot(root: Path) -> dict:
    return {p: (p.stat().st_mtime_ns, p.read_bytes()) for p in root.rglob("*") if p.is_file()}


def test_nothing_extracted_is_no_data(tmp_path):
    assert collect(tmp_path) == ([], [])


def test_calls(tmp_path):
    _db(tmp_path, CALLS, "ZCALLRECORD", "ZDATE, ZDURATION, ZORIGINATED, ZANSWERED, ZADDRESS, ZNAME", [
        (T, 61.24, 1, 0, "0900000001", "Secret Name"), (T + 60, 5.0, 0, 1, "0900000001", None),
        (T + 120, 0.0, 0, 0, "0900000001", None), (0, 9.0, 0, 1, "0900000001", None),
        (None, 9.0, 0, 1, None, None), (T + 180, None, None, None, None, None)])
    points, errors = collect(tmp_path)
    assert _brief(points) == [
        (TEN, "call", 61.2, "Gọi đi"), ("2030-05-10 10:01:00", "call", 5.0, "Gọi đến"),
        ("2030-05-10 10:02:00", "call", 0.0, "Gọi nhỡ"), ("2030-05-10 10:03:00", "call", None, "Không rõ chiều")]
    assert errors == ["Cuộc gọi: 2 bản ghi bị bỏ vì không rõ thời điểm"]
    assert set(points[0]) == {"ts", "metric", "value", "text", "unit", "source"}
    assert "0900000001" not in str(points) and "Secret" not in str(points)


def test_messages_in_seconds_and_nanoseconds(tmp_path):
    _db(tmp_path, SMS, "message", "date, is_from_me, item_type, associated_message_type, text", [
        (T, 0, 0, 0, "secret text"), ((T + 60) * 10**9, 1, 0, None, "secret text"),
        (T * 10**9, 0, 0, 2000, "reaction"), (T * 10**9, 0, 1, 0, "group event"), (0, 1, 0, 0, "undated")])
    points, errors = collect(tmp_path)
    assert _brief(points) == [(TEN, "sms", 1.0, "Nhận"), ("2030-05-10 10:01:00", "sms", 1.0, "Gửi")]
    assert errors == ["Tin nhắn: 1 bản ghi bị bỏ vì không rõ thời điểm"]
    assert "secret" not in str(points)


def test_old_message_table_without_newer_columns(tmp_path):
    _db(tmp_path, SMS, "message", "date, is_from_me", [(T, 1)])
    assert _brief(collect(tmp_path)[0]) == [(TEN, "sms", 1.0, "Gửi")]


def test_uncheckpointed_rows_are_read_and_the_evidence_is_untouched(tmp_path):
    path = _db(tmp_path, SMS, "message", "date, is_from_me", [(T, 1)])
    writer = sqlite3.connect(path)
    writer.execute("PRAGMA journal_mode=WAL")
    writer.execute("PRAGMA wal_autocheckpoint=0")
    writer.execute("INSERT INTO message VALUES (?, 0)", (T + 60,))
    writer.commit()
    path.with_name("sms.db-shm").unlink()  # as in an extraction that carries only the -wal
    before = _snapshot(tmp_path)
    points, errors = collect(tmp_path)
    assert [p["text"] for p in points] == ["Gửi", "Nhận"] and errors == []
    assert _snapshot(tmp_path) == before
    writer.close()


def test_wifi_joins_of_both_layouts(tmp_path):
    ten = datetime(2030, 5, 10, 3, 0, 0)
    _file(tmp_path, KNOWN).write_bytes(plistlib.dumps({
        "wifi.network.ssid.Net A": {"SSID": b"Net A", "AddedAt": datetime(2030, 1, 1), "JoinedByUserAt": ten,
                                    "JoinedBySystemAt": datetime(2030, 5, 10, 4, 0, 0)},
        "wifi.network.ssid.Never joined": {"AddedAt": ten, "LastDiscoveredAt": ten},
        "wifi.network.ssid.Net B": {"JoinedByUserAt": datetime(2001, 1, 1)}}))
    _file(tmp_path, OLD_WIFI).write_bytes(plistlib.dumps({"List of known networks": [
        {"SSID_STR": "Net A", "lastJoined": ten}, {"SSID_STR": "Net C", "lastAutoJoined": datetime(2030, 5, 10, 20)}]}))
    points, errors = collect(tmp_path)
    assert _brief(points) == [
        (TEN, "wifi", None, "Net A · thành công"), ("2030-05-10 11:00:00", "wifi", None, "Net A · thành công"),
        ("2030-05-11 03:00:00", "wifi", None, "Net C · thành công")]
    assert errors == ["Wi-Fi: 1 bản ghi bị bỏ vì không rõ thời điểm"]


def test_low_battery_log(tmp_path):
    for rel in ("_ios_crash/LowBatteryLog-1.ips", "_ios_crash/Retired/LowBatteryLog-1.ips"):  # the same log twice
        _file(tmp_path, rel).write_text(LOW, encoding="utf-8")
    points, errors = collect(tmp_path)
    assert _brief(points) == [(TEN, "battery_level", 1.0, ""), (TEN, "app_front", None, "com.example.app")]
    assert points[0]["unit"] == "%" and errors == []


@pytest.mark.parametrize("old, new", [("Capacity: 1", "Capacity: 101"), ("Capacity: 1", ""), ("Date: ", "When: ")])
def test_low_battery_log_without_level_or_date(tmp_path, old, new):
    _file(tmp_path, "_ios_crash/LowBatteryLog-1.ips").write_text(LOW.replace(old, new), encoding="utf-8")
    assert collect(tmp_path) == ([], ["Pin và màn hình: 1 nhật ký pin yếu không đọc được"])


def test_damaged_sources_are_reported_and_cost_only_themselves(tmp_path):
    for rel in (CALLS, KNOWN):
        _file(tmp_path, rel).write_bytes(b"not what the name says")
    _db(tmp_path, SMS, "message", "date, is_from_me", [(T, 1)])
    points, errors = collect(tmp_path)
    assert [p["metric"] for p in points] == ["sms"]
    assert errors == ["Wi-Fi: không đọc được 1 tệp nguồn", "Cuộc gọi: không đọc được tệp nguồn"]


def test_unknown_table_layout_is_an_error(tmp_path):
    _db(tmp_path, SMS, "message", "other", [(1,)])
    assert collect(tmp_path) == ([], ["Tin nhắn: không đọc được tệp nguồn"])


def test_source_without_permission_is_an_error_not_no_data(tmp_path, monkeypatch):
    _db(tmp_path, SMS, "message", "date, is_from_me", [(T, 1)])

    def refuse(*_):
        raise PermissionError
    monkeypatch.setattr(iphone_activity.shutil, "copyfile", refuse)
    assert collect(tmp_path) == ([], ["Tin nhắn: không đọc được tệp nguồn"])
