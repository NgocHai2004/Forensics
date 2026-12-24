"""Activity points of an Android phone: apps in the foreground, unlocks, charging, calls, SMS, notifications.

Reads files that acquisition already produced and never writes. Each source is parsed on its own.
Points carry package names and fixed labels only: numbers, names and message text stay in the evidence.
Bluetooth is left out: the dumps seen so far hold scans and adapter states, no dated device connection.
"""
import logging
import re
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from .common import vn_time
from .device_signals import _ANCHOR, _ENDING, _HISTORY, _LEVEL, _QUOTED, _SECTION, FMT, VN_ZONES, _with_year

log = logging.getLogger(__name__)

UNITS = {"app_use": "s", "unlock": "", "charge": "", "call": "s", "sms": "", "notification": ""}
DEVICE_CLOCK = {"app_use", "unlock", "charge"}  # written in the device's local time, the others are epoch

APPS, UNLOCK, CHARGE = "Ứng dụng đã mở", "Mở khóa", "Sạc pin"
CALLS, SMS, NOTIFICATIONS = "Cuộc gọi", "Tin nhắn SMS", "Thông báo"
ERROR_METRICS = {APPS: {"app_use"}, UNLOCK: {"unlock"}, CHARGE: {"charge"},
                 CALLS: {"call"}, SMS: {"sms"}, NOTIFICATIONS: {"notification"}}

_EVENT = re.compile(r'\s+time="([^"]*)" type=(\w+) package=(\S+)(?:.*? instanceId=(-?\d+))?')
_DENIED = re.compile(r"No result found|Permission Den|SecurityException|Can't find service", re.I)
_ROW = re.compile(r"Row: (\d{1,9}) ")  # bounded: int() refuses thousands of digits, which a message may contain
# The free text (name, body) comes last, so nothing in it can pass for a field.
_CALL = re.compile(r"Row: \d+ date=(\d+), number=.*?, type=(\d+), duration=(\d+)(?:,|$)")
_SMS = re.compile(r"Row: \d+ address=.*?, date=(\d+), type=(\d+), read=")
_NOTIFICATION = re.compile(r"\s*NotificationRecord\(\w+: pkg=(\S+) ")
_CREATED = re.compile(r"\s*mCreationTimeMs=(\d+)")

# CallLog.Calls.TYPE. Rejected (5) and blocked (6) calls came in and were never answered.
_CALL_TYPES = {"1": "Gọi đến", "2": "Gọi đi", "3": "Gọi nhỡ", "5": "Gọi đến", "6": "Gọi đến"}
_NEVER_ANSWERED = {"3", "5", "6"}  # some phones store the ringing time as their duration
_SMS_TYPES = {"1": "Nhận", "2": "Gửi"}
_PLUGS = {"plug=ac": "Củ sạc", "plug=usb": "USB", "plug=wireless": "Không dây"}


def _point(ts: str, metric: str, value: float | None, source: str, text: str = "") -> dict:
    return {"ts": ts, "metric": metric, "value": value, "text": text, "unit": UNITS[metric], "source": source}


def _epoch(millis: str) -> str | None:
    seconds = int(millis) / 1000
    return vn_time(seconds) if 946684800 <= seconds < 4102444800 else None  # 2000 to 2100, else a broken clock


class _Use:
    """One stay of an app in the foreground, over one or more of its activities."""

    def __init__(self, when: datetime, package: str) -> None:
        self.when, self.package = when, package
        self.open: set[str] = set()
        self.since = when
        self.seconds = 0.0
        self.paired = True

    def resume(self, when: datetime, instance: str | None) -> None:
        if instance is None or instance in self.open:  # its pause is missing
            self.paired = False
        if not self.open:
            self.since = when
        self.open.add(instance or "")

    def pause(self, when: datetime, instance: str) -> None:
        self.open.discard(instance)
        if not self.open:
            self.seconds += (when - self.since).total_seconds()


def _usage(path: Path, errors: list[str]) -> list[dict]:
    """Only "Last 24 hour events": the daily to yearly sections sum up the same use again."""
    events, seen_section, inside, bad, content, denied = [], False, False, 0, False, False
    with path.open(encoding="utf-8", errors="replace") as f:
        for line in f:
            content = content or bool(line.strip())
            if line.startswith("  Last 24 hour events"):
                seen_section = inside = True
            elif line[:3].strip():  # any other heading
                inside = False
                denied = denied or bool(_DENIED.search(line))
            elif inside and "time=" in line:
                m = _EVENT.match(line)
                try:
                    events.append((datetime.strptime(m[1], FMT), *m.groups()[1:]))
                except (TypeError, ValueError):
                    bad += 1
    if content and not seen_section and not denied:
        errors += [f"{label}: không nhận ra định dạng nhật ký sử dụng" for label in (APPS, UNLOCK)]
    if bad:
        errors += [f"{label}: {bad} sự kiện không đọc được" for label in (APPS, UNLOCK)]
    events.sort(key=lambda e: e[0])  # stable: events of one second keep the order of the file

    uses: list[_Use] = []
    owner: dict[str, _Use] = {}  # activity instance -> the use it is open in
    current: _Use | None = None
    unlocks: dict[str, None] = {}
    for when, kind, package, instance in events:
        if kind == "ACTIVITY_RESUMED":
            if instance in owner and owner[instance] is not current:
                owner[instance].paired = False
            if current is None or current.package != package:
                current = _Use(when, package)
                uses.append(current)
            current.resume(when, instance)
            if instance:
                owner[instance] = current
        elif kind == "ACTIVITY_PAUSED" and instance in owner:
            owner.pop(instance).pause(when, instance)
        elif kind in ("ACTIVITY_STOPPED", "ACTIVITY_DESTROYED") and instance in owner:
            owner.pop(instance).paired = False
        elif kind in ("SCREEN_NON_INTERACTIVE", "DEVICE_SHUTDOWN"):
            current = None  # the same app after the screen went off is a new use
        elif kind == "KEYGUARD_HIDDEN":
            unlocks[when.strftime(FMT)] = None
    points = [_point(u.when.strftime(FMT), "app_use", u.seconds if u.paired and not u.open else None,
                     "usagestats", u.package) for u in uses if "launcher" not in u.package]  # the home screen is not an app being opened
    return points + [_point(ts, "unlock", 1.0, "usagestats") for ts in unlocks]


def _charge(path: Path, errors: list[str]) -> list[dict]:
    """batterystats "+plugged". The first record after a reset or a boot only restates the state, so it is skipped."""
    found, anchor, seed, inside, end, bad = [], None, True, False, None, 0
    with path.open(encoding="utf-8", errors="replace") as f:
        for line in f:
            if not inside:
                if line.startswith("DUMP OF SERVICE "):
                    m = _SECTION.match(line)
                    inside = bool(m) and m[1] == "batterystats"
                continue
            if line[:1].strip():
                m = _ENDING.match(line)
                if m:
                    end = datetime.strptime(m[1], FMT)
                    break
                anchor, seed = None, True
                continue
            m = _HISTORY.match(line)
            if not m:
                continue
            *when, millis, rest = m.groups()
            m = _ANCHOR.match(rest)
            if m:
                try:
                    anchor = datetime(*map(int, m.groups()))
                except ValueError:
                    bad += 1
            m = _LEVEL.match(rest)
            if m and not seed:
                tokens = _QUOTED.sub("", m[3] or "").split()
                if "+plugged" in tokens:
                    plug = next((_PLUGS[t] for t in tokens if t in _PLUGS), "")
                    found.append(((*map(int, when), int(millis) * 1000), anchor, plug))
            seed = not m
    if inside and end is None:
        errors.append(f"{CHARGE}: tệp nguồn bị cắt hoặc đọc dở, dữ liệu có thể thiếu")
    points = {}
    for parts, ref, plug in found:
        ref, past_only = ref or end, ref is None
        when = _with_year(parts, ref, past_only=past_only) if ref else None
        if when is None:
            bad += 1
        else:  # Samsung prints the history twice
            points.setdefault(when, _point(when.strftime(FMT), "charge", 1.0, "batterystats", plug))
    if bad:
        errors.append(f"{CHARGE}: {bad} mốc giờ không đọc được")
    return list(points.values())


def _rows(path: Path, pattern: re.Pattern, label: str, errors: list[str]):
    """Matches of the "Row: N ..." lines of a content query. A text line that looks like a row is out of sequence."""
    expected = bad = 0
    content = denied = False
    with path.open(encoding="utf-8", errors="replace") as f:
        for line in f:
            if not expected:
                content = content or bool(line.strip())
                denied = denied or bool(_DENIED.search(line))
            m = _ROW.match(line)
            if not m or int(m[1]) != expected:
                continue
            expected += 1
            m = pattern.match(line.rstrip("\n"))
            if m:
                yield m
            else:
                bad += 1
    if content and not expected and not denied:
        errors.append(f"{label}: không nhận ra định dạng")
    if bad:
        errors.append(f"{label}: {bad} dòng không đọc được")


def _calls(path: Path, errors: list[str]) -> list[dict]:
    points, undated, unknown = [], 0, 0
    for m in _rows(path, _CALL, CALLS, errors):
        ts, text = _epoch(m[1]), _CALL_TYPES.get(m[2])
        if ts is None:
            undated += 1
        elif text is None:
            unknown += 1
        else:
            points.append(_point(ts, "call", 0.0 if m[2] in _NEVER_ANSWERED else float(m[3]), "call_log.txt", text))
    if undated:
        errors.append(f"{CALLS}: {undated} cuộc gọi không rõ thời điểm")
    if unknown:
        errors.append(f"{CALLS}: {unknown} cuộc gọi bị bỏ vì không rõ loại")
    return points


def _sms(path: Path, errors: list[str]) -> list[dict]:
    points, undated = [], 0
    for m in _rows(path, _SMS, SMS, errors):
        ts, text = _epoch(m[1]), _SMS_TYPES.get(m[2])
        if text is None:  # draft, outbox, failed: nothing was sent or received
            continue
        if ts is None:
            undated += 1
        else:
            points.append(_point(ts, "sms", 1.0, "sms.txt", text))
    if undated:
        errors.append(f"{SMS}: {undated} tin nhắn không rõ thời điểm")
    return points


def _notifications(path: Path, errors: list[str]) -> list[dict]:
    """Notifications still on the phone when it was read; mCreationTimeMs is when each was first posted."""
    points, package, undated = {}, None, 0
    with path.open(encoding="utf-8", errors="replace") as f:
        for line in f:
            m = _NOTIFICATION.match(line)
            if m:
                undated += package is not None
                package = m[1]
            elif package and (m := _CREATED.match(line)):
                ts = _epoch(m[1])
                if ts:  # one per app and second: a group and its summary are posted together
                    points[ts, package] = _point(ts, "notification", 1.0, "notifications.txt", package)
                else:
                    undated += 1
                package = None
    undated += package is not None
    if undated:
        errors.append(f"{NOTIFICATIONS}: {undated} thông báo không rõ thời điểm")
    return list(points.values())


def _to_vietnam(points: list[dict], getprop: Path, errors: list[str]) -> None:
    """Same rule as device_signals: the phone's current timezone is applied to its whole history."""
    local = [p for p in points if p["metric"] in DEVICE_CLOCK]
    if not local:
        return
    try:
        text = getprop.read_text(encoding="utf-8", errors="replace")
        name = re.search(r"\[persist\.sys\.timezone\]: \[([^\]]+)\]", text)[1]
        if name in VN_ZONES:
            return
        zone = ZoneInfo(name)
    except (OSError, TypeError, KeyError, ValueError):
        errors.append("Múi giờ: không xác định được múi giờ của máy, giờ được giữ nguyên theo máy")
        return
    for p in local:
        p["ts"] = vn_time(datetime.strptime(p["ts"], FMT).replace(tzinfo=zone).timestamp())


def collect(device_dir: Path) -> tuple[list[dict], list[str]]:
    """Activity points of one device sorted by Vietnam time, and what could not be read. Read only."""
    aqf = Path(device_dir) / "_aqf"
    points: list[dict] = []
    errors: list[str] = []
    for name, labels, parse in (("usagestats.txt", (APPS, UNLOCK), _usage), ("dumpsys.txt", (CHARGE,), _charge),
                                ("call_log.txt", (CALLS,), _calls), ("sms.txt", (SMS,), _sms),
                                ("notifications.txt", (NOTIFICATIONS,), _notifications)):
        if not (aqf / name).exists():
            continue
        try:
            points += parse(aqf / name, errors)
        except Exception as e:  # the type only: a message or traceback may quote the evidence
            log.error("%s: failed (%s)", name, type(e).__name__)
            errors += [f"{label}: không đọc được tệp nguồn" for label in labels]
    _to_vietnam(points, aqf / "getprop.txt", errors)
    points.sort(key=lambda p: p["ts"])
    return points, list(dict.fromkeys(errors))
