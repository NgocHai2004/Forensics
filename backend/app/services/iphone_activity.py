"""Dated iPhone activity beyond health data: calls, messages, Wi-Fi joins and low-battery logs.

Works on what acquisition already extracted (_ios_files, _ios_crash) and never writes there: a database is copied
with its journal to a temporary folder and only the copy is opened. Points use the device_signals format.
Numbers, names and message text are never read. Records without a usable time are dropped and counted.

Left out on purpose, because one hour would be a lie: DataUsage.sqlite (running totals), battery temperature in
log-aggregated and Analytics logs (lifetime minimum, average and maximum), app launch counts (daily totals).
"""
import logging
import plistlib
import re
import shutil
import sqlite3
import tempfile
from collections.abc import Callable
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

from .common import vn_time

log = logging.getLogger(__name__)

APPLE_EPOCH = 978307200  # 2001-01-01 UTC
EARLIEST = 1167609600  # 2007-01-01 UTC: no iPhone existed, so anything older is an unset or damaged date
LATEST = 4102444800  # 2100-01-01 UTC

BATTERY, WIFI, CALLS, MESSAGES = "Pin và màn hình", "Wi-Fi", "Cuộc gọi", "Tin nhắn"
UNITS = {"battery_level": "%", "app_front": "", "wifi": "dBm", "call": "s", "sms": ""}
ERROR_METRICS = {BATTERY: {"battery_level", "app_front"}, WIFI: {"wifi"}, CALLS: {"call"}, MESSAGES: {"sms"}}

_CALL_DB = "_ios_files/HomeDomain/Library/CallHistoryDB/CallHistory.storedata"
_SMS_DB = "_ios_files/HomeDomain/Library/SMS/sms.db"
_WIFI_PLISTS = tuple(f"_ios_files/{folder}/{name}"
                     for folder in ("SystemPreferencesDomain", "SystemPreferencesDomain/SystemConfiguration",
                                    "SystemConfigurationDomain")
                     for name in ("com.apple.wifi.known-networks.plist", "com.apple.wifi.plist"))
# Only real joins. AddedAt, UpdatedAt and LastDiscoveredAt do not prove a connection.
_JOINS = ("JoinedByUserAt", "JoinedBySystemAt", "lastJoined", "lastAutoJoined")

_LOG_DATE = re.compile(r"^Date:\s+(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)(?:\.\d+)? ([+-]\d{4})\s*$", re.M)
_CAPACITY = re.compile(r"^Capacity:\s+(\d{1,3})\s*$", re.M)
_FOREGROUND = re.compile(r"^Foreground Applications:[ \t]*(.*)$", re.M)
_BUNDLE = re.compile(r"[A-Za-z][\w-]*(?:\.[\w-]+)+")


def _point(unix: float, metric: str, value: float | None, source: str, text: str = "") -> dict:
    return {"ts": vn_time(unix), "metric": metric, "value": value, "text": text,
            "unit": UNITS[metric], "source": source}


def _apple_time(raw) -> float | None:
    """Unix time of an Apple timestamp in seconds, or nanoseconds since iOS 11."""
    if not isinstance(raw, (int, float)):
        return None
    unix = (raw / 1e9 if abs(raw) > 1e11 else raw) + APPLE_EPOCH
    return unix if EARLIEST <= unix < LATEST else None


def _rows(db: Path, table: str, wanted: tuple[str, ...], required: set[str]) -> list[dict]:
    """The wanted columns of a table, read from a private copy. A column this iOS version lacks reads as None."""
    with tempfile.TemporaryDirectory(prefix="mf-ios-") as tmp:
        copy = Path(tmp) / "copy.db"
        for suffix in ("", "-wal", "-journal"):
            part = db.with_name(db.name + suffix)
            if not suffix or part.is_file():
                shutil.copyfile(part, copy.with_name(copy.name + suffix))
        with closing(sqlite3.connect(copy)) as c:
            present = {r[1] for r in c.execute(f"PRAGMA table_info({table})")}
            if not required <= present:
                raise ValueError(f"{table}: unexpected columns")
            columns = [name for name in wanted if name in present]
            return [{**dict.fromkeys(wanted), **dict(zip(columns, row))}
                    for row in c.execute(f"SELECT {', '.join(columns)} FROM {table}")]


def _undated(label: str, bad: int, errors: list[str]) -> None:
    if bad:
        errors.append(f"{label}: {bad} bản ghi bị bỏ vì không rõ thời điểm")


def _calls(root: Path, errors: list[str]) -> list[dict]:
    db = root / _CALL_DB
    if not db.is_file():
        return []
    points, bad = [], 0
    for r in _rows(db, "ZCALLRECORD", ("ZDATE", "ZDURATION", "ZORIGINATED", "ZANSWERED"), {"ZDATE", "ZORIGINATED"}):
        when = _apple_time(r["ZDATE"])
        if when is None:
            bad += 1
            continue
        if r["ZORIGINATED"] is None:
            kind = "Không rõ chiều"
        elif r["ZORIGINATED"]:
            kind = "Gọi đi"
        else:  # a declined call is stored like a missed one
            kind = "Gọi nhỡ" if r["ZANSWERED"] == 0 else "Gọi đến"
        seconds = r["ZDURATION"]
        points.append(_point(when, "call", round(float(seconds), 1) if seconds is not None else None,
                             "CallHistory.storedata", kind))
    _undated(CALLS, bad, errors)
    return points


def _messages(root: Path, errors: list[str]) -> list[dict]:
    db = root / _SMS_DB
    if not db.is_file():
        return []
    points, bad = [], 0
    for r in _rows(db, "message", ("date", "is_from_me", "item_type", "associated_message_type"),
                   {"date", "is_from_me"}):
        if r["item_type"] or r["associated_message_type"]:  # group events and reactions are not messages
            continue
        when = _apple_time(r["date"])
        if when is None:
            bad += 1
            continue
        points.append(_point(when, "sms", 1.0, "sms.db", "Gửi" if r["is_from_me"] else "Nhận"))
    _undated(MESSAGES, bad, errors)
    return points


def _networks(data) -> list[tuple[str, dict]]:
    """(name, record) of both layouts: one key per network (iOS 14+) or a "List of known networks"."""
    if not isinstance(data, dict):
        return []
    items = [(k, v) for k, v in data.items() if isinstance(v, dict)]
    items += [("", v) for v in data.get("List of known networks") or () if isinstance(v, dict)]
    found = []
    for key, record in items:
        name = record.get("SSID_STR") or record.get("SSID") or key.removeprefix("wifi.network.ssid.")
        found.append((name.decode("utf-8", "replace") if isinstance(name, bytes) else str(name), record))
    return found


def _wifi(root: Path, errors: list[str]) -> list[dict]:
    points, seen, bad, unreadable = [], set(), 0, 0
    for path in (root / p for p in _WIFI_PLISTS):
        if not path.is_file():
            continue
        try:
            networks = _networks(plistlib.loads(path.read_bytes()))
        except Exception:
            log.exception("%s: unreadable", path.name)
            unreadable += 1
            continue
        for name, record in networks:
            for key in _JOINS:
                if key not in record:
                    continue
                joined = record[key]
                # plist dates are UTC and come without a timezone
                unix = joined.replace(tzinfo=timezone.utc).timestamp() if isinstance(joined, datetime) else None
                if unix is None or not EARLIEST <= unix < LATEST:
                    bad += 1
                # one join can be stored under several keys a few seconds apart
                elif not any(n == name and abs(t - unix) < 60 for n, t in seen):
                    seen.add((name, unix))
                    # neither duration nor signal is recorded, so neither is shown
                    points.append(_point(unix, "wifi", None, path.name, f"{name} · thành công"))
    if unreadable:
        errors.append(f"{WIFI}: không đọc được {unreadable} tệp nguồn")
    _undated(WIFI, bad, errors)
    return points


def _low_battery(root: Path, errors: list[str]) -> list[dict]:
    """LowBatteryLog, written when the phone runs flat: battery percentage and the app on screen at that time."""
    points, seen, bad = [], set(), 0
    for path in sorted((root / "_ios_crash").rglob("LowBatteryLog*.ips")):
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
            date, capacity = _LOG_DATE.search(text), _CAPACITY.search(text)
            unix = datetime.strptime(f"{date[1]} {date[2]}", "%Y-%m-%d %H:%M:%S %z").timestamp()
            level = int(capacity[1])
            if level > 100:
                raise ValueError("percentage out of range")
        except (OSError, TypeError, ValueError):  # TypeError: a line is missing
            log.warning("a LowBatteryLog could not be read")
            bad += 1
            continue
        if unix in seen:  # the same log can sit in _ios_crash and in Retired
            continue
        seen.add(unix)
        points.append(_point(unix, "battery_level", float(level), "LowBatteryLog"))
        foreground = _FOREGROUND.search(text)
        for bundle in dict.fromkeys(_BUNDLE.findall(foreground[1] if foreground else "")):
            points.append(_point(unix, "app_front", None, "LowBatteryLog", bundle))
    if bad:
        errors.append(f"{BATTERY}: {bad} nhật ký pin yếu không đọc được")
    return points


_SOURCES: tuple[tuple[str, Callable[[Path, list[str]], list[dict]]], ...] = (
    (BATTERY, _low_battery), (WIFI, _wifi), (CALLS, _calls), (MESSAGES, _messages))


def collect(device_dir: Path) -> tuple[list[dict], list[str]]:
    """Activity points sorted by Vietnam time, and what could not be read. A missing source is not an error."""
    points: list[dict] = []
    errors: list[str] = []
    for label, parse in _SOURCES:
        try:
            points += parse(Path(device_dir), errors)
        except Exception:
            log.exception("%s: failed", label)
            errors.append(f"{label}: không đọc được tệp nguồn")
    points.sort(key=lambda p: p["ts"])
    return points, errors
