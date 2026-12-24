"""Further traces of location in an extracted phone. Read only.

locations: places in map links inside SMS, and the coordinates an app wrote in its own hang report. Neither shows
that the phone was there: a link is shared, and an app may report a chosen address or an old position.
points ("location_use"): an app asked the phone for its position, or received it, at a dated moment. No coordinates.
App-ops FINE/COARSE_LOCATION entries are not used: they are also written for Wi-Fi and Bluetooth scans.
Log and error messages carry counts only: the content is evidence.
"""
import json
import logging
import re
from collections.abc import Iterator
from datetime import datetime
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from zoneinfo import ZoneInfo

from .common import vn_time
from .device_locations import valid
from .device_signals import FMT, VN_ZONES, _with_year

log = logging.getLogger(__name__)

USE, SMS, REPORT = "Ứng dụng dùng vị trí", "Địa điểm trong tin nhắn", "Toạ độ trong báo cáo lỗi"
RECEIVED, REQUESTED = "Android: ứng dụng nhận vị trí", "Android: ứng dụng yêu cầu vị trí"
_UNREADABLE = "không đọc được tệp nguồn"

_SYSTEM = "android"  # the system itself, not an app
_HEADER = b"DUMP OF SERVICE "
_ENDING = re.compile(rb"^-{5,} .*ending at: (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)", re.M)
_EVENT = re.compile(r"\s+(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)\.\d+: (.*)")
_DELIVERED = re.compile(r"\w+ provider delivered location\[\d+\] to \d+/([\w.]+)")
_REGISTERED = re.compile(r"\w+ provider \+registration \d+/([\w.]+).* -> Request\[(?!PASSIVE)")  # passive: only listens
_GPS_REQUEST = re.compile(r"\s*\[(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)\]: ProviderRequest\[@.*?WorkSource\{([^}]*)\}")  # Samsung
_WORK = re.compile(r"\d+ ([A-Za-z][\w.]*)")
_PACKAGE = re.compile(r"    Package (\S+):$")
_OP = re.compile(r"      ([A-Z][A-Z0-9_]*) \(")
_ACCESS = re.compile(r"\s+Access: \[[^\]]*\] (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)\.\d+ ")
_REQUEST_OPS = {"MONITOR_LOCATION", "MONITOR_HIGH_POWER_LOCATION", "GPS"}  # written only while a request is running
_SLOCATION = re.compile(r"\[(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)[^\]]*\] L/[0-9a-f]+/([\w.]+)/(\[[A-Z], A : |\d)")  # Samsung
_SMS = re.compile(r"Row: \d+ .*?\bdate=(\d+), type=(\d+)")
_LINK = re.compile(r"https?://maps\.apple\.com/[^\s\"'<>]+")
_COORD = re.compile(r"([-+]?\d+(?:\.\d+)?),([-+]?\d+(?:\.\d+)?)")

_REPORTS = "sdcard/Android/data/*/files/anr/portal_info_stub.txt"  # written by the monitoring SDK of Shopee apps

Event = tuple[datetime, str, bool]  # device's local time, package, position received


def _section(dump: bytes, wanted: str) -> str:
    """Text of one dumpsys service, "" when it is not there."""
    at = 0 if dump.startswith(_HEADER) else dump.find(b"\n" + _HEADER) + 1
    while at or dump.startswith(_HEADER):
        line_end = dump.find(b"\n", at)
        if line_end < 0:
            return ""
        following = dump.find(b"\n" + _HEADER, line_end)
        if dump[at:line_end].split()[-1] == f"{wanted}:".encode():
            return dump[line_end + 1:following if following >= 0 else None].decode("utf-8", "replace")
        if following < 0:
            return ""
        at = following + 1
    return ""


def _location_log(text: str, dumped: datetime | None, errors: list[str]) -> Iterator[Event]:
    """Event log (month and day only) and, on Samsung, the history of GPS requests (full date)."""
    dated = no_year = 0
    for line in text.splitlines():
        if m := _EVENT.match(line):
            dated += 1
            received = _DELIVERED.match(m[6])
            app = received or _REGISTERED.match(m[6])
            if not app or app[1] == _SYSTEM:
                continue
            when = _with_year(tuple(map(int, m.groups()[:5])), dumped, past_only=True) if dumped else None
            if when:
                yield when, app[1], bool(received)
            else:
                no_year += 1
        elif m := _GPS_REQUEST.match(line):
            for package in _WORK.findall(m[2]):
                yield datetime.strptime(m[1], FMT), package, False
    if text.strip() and not dated:
        errors.append(f"{USE}: không nhận ra định dạng nhật ký vị trí")
    if no_year:
        errors.append(f"{USE}: {no_year} dòng bị bỏ vì không xác định được năm")


def _app_ops(text: str) -> Iterator[Event]:
    """Last request of each app, one for each state (foreground, background...)."""
    package = op = ""
    for line in text.splitlines():
        if m := _PACKAGE.match(line):
            package, op = m[1], ""
        elif m := _OP.match(line):
            op = m[1]
        elif op in _REQUEST_OPS and package and (m := _ACCESS.match(line)):
            yield datetime.strptime(m[1], FMT), package, False


def _samsung(text: str) -> Iterator[Event]:
    for m in _SLOCATION.finditer(text):
        yield datetime.strptime(m[1], FMT), m[2], m[3].startswith("[")


def _zone(getprop: Path, errors: list[str]) -> ZoneInfo | None:
    """The device's timezone, None when its clock already shows Vietnam time. Applied to the whole history."""
    try:
        name = re.search(r"\[persist\.sys\.timezone\]: \[([^\]]+)\]", getprop.read_text(encoding="utf-8", errors="replace"))[1]
        return None if name in VN_ZONES else ZoneInfo(name)
    except (OSError, TypeError, KeyError, ValueError):
        errors.append("Múi giờ: không xác định được múi giờ của máy, giờ được giữ nguyên theo máy")
        return None


def _use(aqf: Path, errors: list[str]) -> list[dict]:
    """At most one point per app per hour: the first receipt in that hour, else the first request."""
    events: list[Event] = []

    def read(source: Iterator[Event]) -> None:
        try:
            for event in source:
                events.append(event)
        except Exception:  # noqa: BLE001 - one bad source must not lose the others
            log.exception("location use: source failed")
            errors.append(f"{USE}: không phân tích được dữ liệu")

    dump, text = b"", None
    try:
        dump = (aqf / "dumpsys.txt").read_bytes()
    except FileNotFoundError:
        pass
    except OSError:
        log.exception("dumpsys.txt unreadable")
        errors.append(f"{USE}: {_UNREADABLE}")
    try:
        text = (aqf / "location.txt").read_text(encoding="utf-8", errors="replace")
    except FileNotFoundError:
        pass
    except OSError:
        log.exception("location.txt unreadable")
        errors.append(f"{USE}: {_UNREADABLE}")
    ends = _ENDING.findall(dump)
    dumped = datetime.strptime(ends[-1].decode(), FMT) if ends else None
    read(_location_log(_section(dump, "location") if text is None else text, dumped, errors))
    read(_app_ops(_section(dump, "appops")))
    read(_samsung(_section(dump, "sec_location")))

    events = [e for e in events if e[1] != _SYSTEM]
    zone = _zone(aqf / "getprop.txt", errors) if events else None
    hours: dict[tuple[str, str], tuple[bool, str]] = {}
    for when, package, received in events:
        ts = vn_time(when.replace(tzinfo=zone).timestamp()) if zone else when.strftime(FMT)
        key, value = (package, ts[:13]), (not received, ts)
        hours[key] = min(hours.get(key, value), value)
    return [{"ts": ts, "metric": "location_use", "value": None, "text": package, "unit": "",
             "source": REQUESTED if only_asked else RECEIVED} for (package, _), (only_asked, ts) in hours.items()]


def _place(ts: str, lat: float, lon: float, source: str, label: str = "") -> dict:
    return {"ts": ts, "lat": lat, "lon": lon, "source": source, "kind": "place", "accuracy_m": None, "approx": False, "label": label}


def _report_places(path: Path) -> list[dict]:
    """The time is that of the report; the age of the position is not recorded. 0, 0 means the app had none."""
    points = []
    for event in json.loads(path.read_text(encoding="utf-8", errors="replace"))["events"]:
        info = event.get("commonInfo") or {}
        lat, lon, when = info.get("latitude"), info.get("longitude"), info.get("current_time")
        if isinstance(lat, (int, float)) and isinstance(lon, (int, float)) and valid(lat, lon):
            points.append(_place(vn_time(when / 1000) if when else "", lat, lon, f"Báo cáo lỗi ứng dụng ({path.parts[-4]})"))
    return points


def _sms_places(path: Path) -> list[dict]:
    """Apple Maps links that carry coordinates; the time is that of the message."""
    points: list[dict] = []
    ts = kind = ""
    with path.open(encoding="utf-8", errors="replace") as f:
        for line in f:  # a message body may run over several lines
            if line.startswith("Row: "):
                m = _SMS.match(line)
                ts, kind = (vn_time(int(m[1]) / 1000) if int(m[1]) else "", m[2]) if m else ("", "")
            for url in _LINK.findall(line):
                query = parse_qs(urlsplit(url).query)
                m = _COORD.fullmatch(query.get("coordinate", [""])[0])
                if not m or not valid(lat := float(m[1]), lon := float(m[2])):
                    continue
                way = {"1": " nhận được", "2": " đã gửi"}.get(kind, "")
                point = _place(ts, lat, lon, f"Liên kết bản đồ trong SMS{way}")  # the name in the link is message text: left out
                if point not in points:
                    points.append(point)
    return points


def collect(device_dir: Path) -> tuple[list[dict], list[dict], list[str]]:
    """(locations, location_use points sorted by time, what could not be read)."""
    dev = Path(device_dir)
    aqf = dev / "_aqf"
    errors: list[str] = []
    points: list[dict] = []
    locations: list[dict] = []
    jobs = [(USE, points, lambda: _use(aqf, errors)), (SMS, locations, lambda: _sms_places(aqf / "sms.txt"))]
    jobs += [(REPORT, locations, lambda f=f: _report_places(f)) for f in sorted(dev.glob(_REPORTS))]
    for label, found, read in jobs:
        try:
            found += read()
        except FileNotFoundError:
            pass
        except Exception:  # noqa: BLE001 - one bad source must not lose the others
            log.exception("%s: source failed", label)
            errors.append(f"{label}: {_UNREADABLE}")
    return locations, sorted(points, key=lambda p: (p["ts"], p["text"])), list(dict.fromkeys(errors))
