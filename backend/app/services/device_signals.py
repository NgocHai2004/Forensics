"""Time series of device signals (battery, temperature, screen, Wi-Fi, traffic, activity).

Reads files that acquisition already produced and never writes. Each source is
parsed on its own, so a missing or damaged one only costs its own points.
A source that exists but could not be fully read is reported, never passed off as "no data".
Log and error messages carry counts only: the content is evidence.
"""
import logging
import re
from collections import defaultdict
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from .common import vn_time

log = logging.getLogger(__name__)

FMT = "%Y-%m-%d %H:%M:%S"
UNITS = {"battery_level": "%", "battery_temp": "°C", "device_temp": "°C", "screen": "", "wifi": "dBm",
         "net_rx": "B", "net_tx": "B", "steps": "bước", "distance": "m", "floors": "tầng"}
VN_ZONES = {"Asia/Ho_Chi_Minh", "Asia/Saigon", "Asia/Bangkok"}  # all UTC+7, no conversion needed
DEVICE_CLOCK = {"battery_level", "battery_temp", "screen", "device_temp", "wifi"}  # written in the device's local time
SCREEN_ON = 1 << 20  # HistoryItem.STATE_SCREEN_ON_FLAG

# Every error starts with one of these labels (or "Múi giờ"), which tells which metrics it affects.
BATTERY, THERMAL, NETWORK, WIFI = "Pin và màn hình", "Nhiệt độ thiết bị", "Lưu lượng mạng", "Wi-Fi"
STEPS, DISTANCE, FLOORS = "Số bước", "Quãng đường", "Số tầng"
ERROR_METRICS = {BATTERY: {"battery_level", "battery_temp", "screen"}, THERMAL: {"device_temp"},
                 NETWORK: {"net_rx", "net_tx"}, WIFI: {"wifi"},
                 STEPS: {"steps"}, DISTANCE: {"distance"}, FLOORS: {"floors"}}

_SECTION = re.compile(r"DUMP OF SERVICE (?:[A-Z]+ )?(\S+):\s*$")
_ENDING = re.compile(r"-{5,} .*ending at: (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)")
_HISTORY = re.compile(r"  (\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)\.(\d{3}) (.*)")
_ANCHOR = re.compile(r"(?:RESET:)?TIME: (\d{4})-(\d\d)-(\d\d)-(\d\d)-(\d\d)-(\d\d)")
_LEVEL = re.compile(r"(\d{3}) ([0-9a-f]+)(?: (.*))?$")
_QUOTED = re.compile(r'"[^"]*"')
_TEMPERATURE = re.compile(r"\s*Temperature\{mValue=([^,]+), mType=-?\d+, mName=(.*), mStatus=")
_BUCKET = re.compile(r"\s+st=(\d+) rb=(\d+) rp=\d+ tb=(\d+) ")
_WIFI = re.compile(
    r'startTime=(\d+)-(\d+) (\d+):(\d+):(\d+)\.\d+, SSID=(.*?), BSSID=.*?, durationMillis=(-?\d+),'
    r'.*?connectionResult=(\d+)(?:.*?level2FailureCode=(\w+))?(?:.*?connectivityLevelFailureCode=(\w+))?'
    r'.*?signalStrength=(-?\d+)')
_QUANTITY = re.compile(r"(-?\d+(?:\.\d+)?)\s*(.*)")
# Distance in anything but m is refused: the exporter pairs the canonical quantity (m) with the original
# unit, so "1500 km" may well be 1500 m.
_HEALTH = {"Số bước chân": ("steps", STEPS, {"", "bước", "count"}),
           "Quãng đường đi bộ/chạy": ("distance", DISTANCE, {"m"}),
           "Số tầng đã leo": ("floors", FLOORS, {"", "tầng", "count"})}


def _point(ts: str, metric: str, value: float | None, source: str, text: str = "") -> dict:
    return {"ts": ts, "metric": metric, "value": value, "text": text, "unit": UNITS[metric], "source": source}


def _with_year(parts: tuple, ref: datetime, *, past_only: bool = False) -> datetime | None:
    """Date the year-less (month, day, h, m, s[, us]) to the year that puts it closest to ref."""
    found = []
    for year in (ref.year - 1, ref.year, ref.year + 1):
        try:
            found.append(datetime(year, *parts))
        except ValueError:  # malformed, or 29 Feb outside a leap year
            pass
    if past_only:
        found = [d for d in found if d <= ref + timedelta(days=1)]
    return min(found, key=lambda d: abs(d - ref), default=None)


class _Battery:
    """batterystats. Samsung prints a second, older history after the statistics; blocks are put in time order."""

    def __init__(self) -> None:
        self.blocks: list[list[tuple]] = [[]]
        self.anchor: datetime | None = None
        self.in_history = False
        self.level: float | None = None
        self.seed = True  # take the screen state from the flags: the first record does not always restate it
        self.lines = 0
        self.bad = 0

    def feed(self, line: str) -> None:
        if line[:1].strip():  # an unindented heading starts a new block
            self.blocks.append([])
            self.anchor = self.level = None
            self.seed = True
            self.in_history = "istory" in line or "newbatterystats" in line
            return
        self.lines += self.in_history and bool(line.strip())
        m = _HISTORY.match(line)
        if not m:
            return
        *when, millis, rest = m.groups()
        anchor = _ANCHOR.match(rest)
        if anchor:
            try:
                self.anchor = datetime(*map(int, anchor.groups()))
            except ValueError:
                self.bad += 1
            self.seed = True
            return
        m = _LEVEL.match(rest)
        if not m:  # START, SHUTDOWN, ...
            self.seed = True
            return
        level, temp, screens = float(m[1]), None, []
        for token in _QUOTED.sub("", m[3] or "").split():
            if token.startswith("temp="):
                try:
                    temp = int(token[5:]) / 10
                except ValueError:
                    self.bad += 1
            elif token in ("+screen", "-screen"):
                screens.append(float(token[0] == "+"))
        if self.seed and not screens:
            screens.append(float(bool(int(m[2], 16) & SCREEN_ON)))
        self.seed = False
        if level != self.level or temp is not None or screens:
            self.level = level
            parts = (*map(int, when), int(millis) * 1000)
            self.blocks[-1].append((parts, self.anchor, level, temp, screens, rest))

    def finish(self, end: datetime | None) -> list[dict]:
        blocks = []
        for block in self.blocks:
            dated = []
            for parts, anchor, *event in block:
                ref = anchor or end
                when = _with_year(parts, ref, past_only=anchor is None) if ref else None
                if when:
                    dated.append((when, *event))
                else:
                    self.bad += 1
            if dated:
                blocks.append(dated)
        blocks.sort(key=lambda b: b[0][0])
        points, seen, temps, last, last_screen = [], set(), set(), None, None
        for when, level, temp, screens, raw in (e for b in blocks for e in b):
            if (when, raw) in seen:
                continue
            seen.add((when, raw))
            ts = when.strftime(FMT)
            if level != last:
                points.append(_point(ts, "battery_level", level, "batterystats"))
                last = level
            if temp is not None and (ts, temp) not in temps:  # repeated on both sides of a history reset
                temps.add((ts, temp))
                points.append(_point(ts, "battery_temp", temp, "batterystats"))
            for state in screens:
                if state != last_screen:  # a history reset restates the current state
                    points.append(_point(ts, "screen", state, "batterystats"))
                    last_screen = state
        return points

    def problem(self, found: bool) -> str | None:
        if self.lines and not found:
            return "không nhận ra định dạng lịch sử pin"
        return f"{self.bad} giá trị hoặc mốc giờ không đọc được" if self.bad else None


class _Thermal:
    """thermalservice: one snapshot, taken when the dump of the service ended."""

    def __init__(self) -> None:
        self.current: dict[str, float | None] = {}
        self.cached: dict[str, float | None] = {}
        self.target = self.current
        self.undated = 0

    def feed(self, line: str) -> None:
        if line.startswith("Cached temperatures"):
            self.target = self.cached
        elif line.startswith("Current temperatures"):
            self.target = self.current
        m = _TEMPERATURE.match(line)
        if m:
            try:
                value = float(m[1])
            except ValueError:
                value = None
            # -274, -127 and NaN mean "no reading"
            self.target[m[2]] = value if value is not None and -40 <= value <= 150 else None

    def finish(self, end: datetime | None) -> list[dict]:
        readings, dropped = {}, 0
        for name in {**self.cached, **self.current}:
            now, cached = self.current.get(name), self.cached.get(name)
            if now is not None:
                readings[name] = (now, False)
            elif cached is not None and not (cached == 0 and name in self.current):
                readings[name] = (cached, True)  # last known value, its age is not recorded
            else:
                dropped += 1
        if dropped:
            log.info("thermalservice: %d sensors without a usable reading", dropped)
        if readings and end is None:
            self.undated = len(readings)
            return []
        return [{**_point(end.strftime(FMT), "device_temp", v, "thermalservice", n), "cached": cached}
                for n, (v, cached) in readings.items()]

    def problem(self, found: bool) -> str | None:
        return f"{self.undated} số đo không rõ thời điểm" if self.undated else None


class _Netstats:
    """netstats, "Xt stats" only: Dev, UID and tag sections count the same traffic again."""

    def __init__(self) -> None:
        self.in_xt = False
        self.kind = ""
        self.histories = 0
        self.hours: dict[str, dict[int, list[int]]] = defaultdict(lambda: defaultdict(lambda: [0, 0]))

    def feed(self, line: str) -> None:
        if line[:1].strip():
            self.in_xt = line.startswith("Xt stats:")
            self.kind = ""
        elif self.in_xt:
            m = _BUCKET.match(line)
            if m:
                start, rx, tx = map(int, m.groups())
                total = self.hours[self.kind][start - start % 3600]
                total[0] += rx
                total[1] += tx
            elif line.startswith(("  History since boot", "  Complete history")):
                self.kind = line.split()[0]
            elif "NetworkStatsHistory" in line:
                self.histories += 1

    def finish(self, end: datetime | None) -> list[dict]:
        # The complete history already contains what was counted since boot.
        hours = self.hours.get("Complete") or self.hours.get("History") or self.hours.get("") or {}
        return [_point(vn_time(start), metric, float(value), "netstats")
                for start, total in hours.items() for metric, value in zip(("net_rx", "net_tx"), total)]

    def problem(self, found: bool) -> str | None:
        return "không nhận ra định dạng" if self.histories and not found else None


def _dumpsys(path: Path, errors: list[str]) -> tuple[list[dict], datetime | None]:
    """Points of the dump and the time its last section ended."""
    parsers = {"batterystats": _Battery(), "thermalservice": _Thermal(), "netstats": _Netstats()}
    labels = {"batterystats": BATTERY, "thermalservice": THERMAL, "netstats": NETWORK}
    timed_out = set()
    ends: dict[str, datetime] = {}
    last_end = name = parser = None
    try:
        with path.open(encoding="utf-8", errors="replace") as f:
            for line in f:
                if line.startswith("DUMP OF SERVICE "):
                    m = _SECTION.match(line)
                    name = m[1] if m else None
                    parser = parsers.get(name)
                elif line.startswith("-----") and (m := _ENDING.match(line)):
                    last_end = datetime.strptime(m[1], FMT)
                    if name:
                        ends[name] = last_end
                    name = parser = None
                elif parser:
                    if line.startswith("*** SERVICE") and "TIMEOUT" in line:
                        timed_out.add(name)
                    parser.feed(line)
        complete = name is None  # a dump that stops inside a section was cut off
    except Exception:
        log.exception("%s: reading stopped early, keeping what was parsed", path.name)
        complete = False
    points: list[dict] = []
    for name, parser in parsers.items():
        try:
            found = parser.finish(ends.get(name) or last_end)
            problem = parser.problem(bool(found))
        except Exception:
            log.exception("%s: section failed", name)
            errors.append(f"{labels[name]}: không phân tích được dữ liệu")
            continue
        if not complete and name not in ends:
            problem = "tệp nguồn bị cắt hoặc đọc dở, dữ liệu có thể thiếu"
        elif name in timed_out:
            problem = "máy hết giờ khi xuất, dữ liệu có thể thiếu"
        if problem:
            errors.append(f"{labels[name]}: {problem}")
        points += found
    return points, last_end


def _wifi(path: Path, dumped: datetime | None, errors: list[str]) -> list[dict]:
    if dumped is None:
        dumped = datetime.strptime(vn_time(path.stat().st_mtime), FMT)
        log.warning("wifi.txt: dump date unknown, year taken from the file time")
    points, bad = [], 0
    with path.open(encoding="utf-8", errors="replace") as f:
        for line in f:
            if not line.lstrip().startswith("startTime="):
                continue
            m = _WIFI.match(line.lstrip())
            when = _with_year(tuple(map(int, m.groups()[:5])), dumped, past_only=True) if m else None
            if when is None:
                bad += 1
                continue
            ssid, millis, result, *failures, signal = m.groups()[5:]
            if result == "1":
                outcome = "thành công"
            else:
                why = ", ".join(c for c in failures if c and c != "NONE")
                outcome = f"thất bại ({why})" if why else "thất bại"
            if ssid[:1] == ssid[-1:] == '"':
                ssid = ssid[1:-1]
            dbm = float(signal)
            points.append(_point(when.strftime(FMT), "wifi", dbm if -127 < dbm < 0 else None,  # 0, -127: unknown
                                 "wifi.txt mConnectionEvents", f"{ssid} · {int(millis) / 1000:.1f} s · {outcome}"))
    if bad:
        errors.append(f"{WIFI}: {bad} lần kết nối không đọc được")
    return points


def _health(records: Path, errors: list[str]) -> list[dict]:
    points, seen, bad = [], set(), defaultdict(int)
    for path in sorted(records.glob("suc_khoe_ios*.txt")):
        rows = []
        try:
            with path.open(encoding="utf-8", errors="replace") as f:
                next(f, None)
                rows = [tuple(c.strip() for c in line.split("|")) for line in f if line.strip()]
        except OSError:
            log.exception("%s: unreadable", path.name)
            errors += [f"{label}: không đọc được tệp nguồn" for label in (STEPS, DISTANCE, FLOORS)]
        for row in rows:
            if len(row) != 3 or row[1] not in _HEALTH or row in seen:  # seen: left over from an earlier export
                continue
            metric, label, units = _HEALTH[row[1]]
            m = _QUANTITY.fullmatch(row[2])
            try:
                when = datetime.strptime(row[0], FMT) + timedelta(hours=7)
            except ValueError:
                when = None
            if not m or when is None:
                bad[f"{label}: %d dòng không đọc được giờ hoặc giá trị"] += 1
            elif m[2] not in units:
                bad[f"{label}: %d dòng bị bỏ vì đơn vị không chắc chắn"] += 1
            else:
                points.append(_point(when.strftime(FMT), metric, float(m[1]), f"_records/{path.name}"))
        seen.update(rows)
    errors += [message % n for message, n in bad.items()]
    return points


def _to_vietnam(points: list[dict], getprop: Path, errors: list[str]) -> None:
    """Shift device-clock times in place. Only the current timezone is known, so it is applied to the whole history."""
    local = [p for p in points if p["metric"] in DEVICE_CLOCK]
    if not local:
        return
    try:
        text = getprop.read_text(encoding="utf-8", errors="replace")
        name = re.search(r"\[persist\.sys\.timezone\]: \[([^\]]+)\]", text)[1]
        if name in VN_ZONES:
            return
        zone = ZoneInfo(name)
    except (OSError, TypeError, KeyError, ValueError):  # no file, no property, unknown zone, malformed name
        errors.append("Múi giờ: không xác định được múi giờ của máy, giờ được giữ nguyên theo máy")
        return
    for p in local:
        p["ts"] = vn_time(datetime.strptime(p["ts"], FMT).replace(tzinfo=zone).timestamp())


def failed_metrics(errors: list[str]) -> set[str]:
    """Metrics an error speaks about: without points they are unknown, not absent."""
    return {m for e in errors for m in ERROR_METRICS.get(e.partition(":")[0], ())}


def collect_with_errors(device_dir: Path) -> tuple[list[dict], list[str]]:
    """Every signal point of one device sorted by Vietnam time, and what could not be read. Read only."""
    aqf, records = Path(device_dir) / "_aqf", Path(device_dir) / "_records"
    points: list[dict] = []
    errors: list[str] = []
    dumped = None
    if (aqf / "dumpsys.txt").exists():
        points, dumped = _dumpsys(aqf / "dumpsys.txt", errors)
    for path, labels, parse in ((aqf / "wifi.txt", (WIFI,), lambda p: _wifi(p, dumped, errors)),
                                (records, (STEPS, DISTANCE, FLOORS), lambda p: _health(p, errors))):
        if not path.exists():
            continue
        try:
            points += parse(path)
        except Exception:
            log.exception("%s: failed", path.name)
            errors += [f"{label}: không đọc được tệp nguồn" for label in labels]
    _to_vietnam(points, aqf / "getprop.txt", errors)
    points.sort(key=lambda p: p["ts"])
    errors = list(dict.fromkeys(errors))
    if errors:
        log.warning("sources not fully read: %s", "; ".join(errors))
    return points, errors


def collect(device_dir: Path) -> list[dict]:
    return collect_with_errors(device_dir)[0]
