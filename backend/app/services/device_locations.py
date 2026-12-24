"""Positions a phone recorded itself, and places kept by its map apps. Read only.

A place in a map app does not show that the phone was there. Some coordinates were looked up
from the place name when the records were made; those points are marked approx.
Log and error messages carry counts only: the content is evidence.
"""
import logging
import re
from collections.abc import Iterator
from datetime import datetime
from pathlib import Path

from .common import vn_time

log = logging.getLogger(__name__)

DEVICE, PLACE = "Vị trí máy", "Địa điểm bản đồ"
APPLE_MAPS, APPLE_START, APPLE_SEARCH = "Apple Maps", "Apple Maps (điểm xuất phát)", "Apple Maps (Tìm kiếm)"
NO_CLOCK = f"{DEVICE}: thiếu mốc giờ của máy, các điểm không có thời gian"
_UNREADABLE = "không đọc được tệp nguồn"
_SLACK_MS = 60_000  # location.txt is taken alongside dumpsys.txt, not at the same instant

_SECTION = re.compile(r"DUMP OF SERVICE (?:[A-Z]+ )?(\S+):\s*$")
_CLOCK = re.compile(r"\bnowRTC=(\d+)=.*?\bnowELAPSED=(\d+)\b")
_LAST = "last location="
_FIX = re.compile(r"last location=Location\[(\w+) ([-+]?\d+[.,]\d+),([-+]?\d+[.,]\d+)(?=[\s\]])")  # some locales print decimal commas
_ACCURACY = re.compile(r"\bhAcc=(\d+(?:[.,]\d+)?)(?=[\s\]])")
_ET = re.compile(r"\bet=([^\s\]]+)")
_ELAPSED = re.compile(r"\+(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m(?!s))?(?:(\d+)s)?(?:(\d+)ms)?")
_COORD = re.compile(r"([-+]?\d+(?:\.\d+)?)\s*,\s*([-+]?\d+(?:\.\d+)?)")
_GENERIC = {"Lịch sử vị trí Apple Maps", "Địa điểm đã lưu"}  # written by records.py when there is no name


def _point(ts: str, lat: float, lon: float, source: str, kind: str, *,
           accuracy: float | None = None, approx: bool = False, label: str = "") -> dict:
    return {"ts": ts, "lat": lat, "lon": lon, "source": source, "kind": kind,
            "accuracy_m": accuracy, "approx": approx, "label": label}


def valid(lat: float, lon: float) -> bool:
    return -90 <= lat <= 90 and -180 <= lon <= 180 and not (abs(lat) < 0.01 and abs(lon) < 0.01)


def _number(text: str) -> float:
    return float(text.replace(",", "."))


def _elapsed_ms(text: str) -> int | None:
    m = _ELAPSED.fullmatch(text)
    if not m or not any(m.groups()):
        return None
    d, h, mins, s, ms = (int(x or 0) for x in m.groups())
    return (((d * 24 + h) * 60 + mins) * 60 + s) * 1000 + ms


def _section(path: Path, wanted: str) -> Iterator[str]:
    """Lines of one dumpsys service; stops reading where it ends."""
    inside = False
    with path.open(encoding="utf-8", errors="replace") as f:
        for line in f:
            if line.startswith("DUMP OF SERVICE "):
                if inside:
                    return
                m = _SECTION.match(line)
                inside = bool(m) and m[1] == wanted
            elif inside:
                yield line


def _clock(dumpsys: Path) -> tuple[int, int] | None:
    """(wall clock, time since boot) of the same instant, in ms."""
    try:
        for line in _section(dumpsys, "alarm"):
            if m := _CLOCK.search(line):
                return int(m[1]), int(m[2])
    except FileNotFoundError:
        pass
    except OSError:
        log.exception("dumpsys.txt: clock unreadable")
    return None


def _records(path: Path) -> Iterator[list[str]]:
    """time | lat, lon | source | detail"""
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines()[1:]:
        if line.strip():
            yield [x.strip() for x in line.split("|", 3)]


def _coordinates(parts: list[str]) -> tuple[float, float] | None:
    m = _COORD.fullmatch(parts[1]) if len(parts) == 4 else None
    at = (float(m[1]), float(m[2])) if m else None
    return at if at and valid(*at) else None


def _count(errors: list[str], label: str, unread: int, undated: int) -> None:
    if unread:
        errors.append(f"{label}: {unread} dòng không đọc được toạ độ")
    if undated:
        errors.append(f"{label}: {undated} điểm không xác định được giờ")


def _device(dev: Path, errors: list[str]) -> list[dict]:
    raw, dumpsys, record = dev / "_aqf/location.txt", dev / "_aqf/dumpsys.txt", dev / "_records/vi_tri.txt"
    if raw.exists():
        with raw.open(encoding="utf-8", errors="replace") as f:
            text = f.read()
        lines = [line for line in text.splitlines() if _LAST in line]
        if text.strip() and not lines:
            errors.append(f"{DEVICE}: không nhận ra định dạng")
    else:
        lines = [line for line in _section(dumpsys, "location") if _LAST in line] if dumpsys.exists() else []
        if not lines and record.exists():
            return [_point("", *at, p[2], "device") for p in _records(record)
                    if p[0] == "Gần nhất" and (at := _coordinates(p))]
    fixes, unread = {}, 0
    for line in lines:
        if "last location=null" in line:
            continue
        m = _FIX.search(line)
        lat, lon = (_number(m[2]), _number(m[3])) if m else (0.0, 0.0)
        if not valid(lat, lon):
            unread += 1
            continue
        et, acc = _ET.search(line), _ACCURACY.search(line)
        # the passive provider repeats the last fix of another one, under that provider's name
        fixes.setdefault((m[1], lat, lon, et and et[1]), _number(acc[1]) if acc else None)
    clock = _clock(dumpsys) if fixes else None
    points, undated = [], 0
    for (provider, lat, lon, et), accuracy in fixes.items():
        ts, elapsed = "", _elapsed_ms(et) if et else None
        if clock and elapsed is not None and elapsed <= clock[1] + _SLACK_MS:
            ts = vn_time((clock[0] - clock[1] + elapsed) / 1000)
        undated += not ts
        points.append(_point(ts, lat, lon, f"Android ({provider})", "device", accuracy=accuracy))
    if fixes and not clock:
        errors.append(NO_CLOCK)
        undated = 0
    _count(errors, DEVICE, unread, undated)
    return points


def _places(path: Path, errors: list[str], *, google: bool) -> list[dict]:
    points, unread, undated = [], 0, 0
    for parts in _records(path):
        at = _coordinates(parts)
        if not at:
            unread += 1
            continue
        when, _, source, detail = parts
        ts = ""
        if not google and when not in ("", "-"):  # Google recents: the time is when the screen was captured
            try:
                ts = datetime.strptime(when, "%Y-%m-%d %H:%M:%S").strftime("%Y-%m-%d %H:%M:%S")
            except ValueError:
                undated += 1
        # other sources of this file ("iOS Maps (x.plist)") put the app's folder in detail, not a name
        named = google or source.startswith("Apple Maps")
        points.append(_point(ts, *at, source, "place", approx=google or source == APPLE_SEARCH,
                             label=detail if named and detail not in _GENERIC else ""))
    _count(errors, PLACE, unread, undated)
    return points


def with_maps(points: list[dict], maps: list[dict]) -> list[dict]:
    """Names for the places opened in Apple Maps, the visits the records left out, and where the phone was when it asked for directions."""
    out = [dict(p) for p in points]
    known = {(p["ts"], p["lat"], p["lon"]): p for p in out if p["source"] == APPLE_MAPS}
    for m in maps:
        if m["action"] == "place" and m["lat"] is not None:
            hit = known.get((m["ts"], m["lat"], m["lon"]))
            if hit:
                hit["label"] = hit["label"] or m["name"]
            else:
                # the records looked the text up because the row itself had no position: the stored one is right
                out = [p for p in out if not (p["approx"] and p["source"] == APPLE_SEARCH and p["ts"] == m["ts"])]
                out.append(_point(m["ts"], m["lat"], m["lon"], APPLE_MAPS, "place", label=m["name"] or m["query"]))
        if s := m["start"]:
            out.append(_point(s["ts"], s["lat"], s["lon"], APPLE_START, "device", accuracy=s["accuracy_m"], label=s["name"]))
    return [p for i, p in enumerate(out) if p not in out[:i]]


def collect(dev: Path) -> tuple[list[dict], list[str]]:
    """Points of one device (ts "" = time unknown) and what could not be read."""
    points: list[dict] = []
    errors: list[str] = []
    jobs = [(DEVICE, lambda: _device(dev, errors))]
    for pattern, google in (("vi_tri_ios_maps*.txt", False), ("vi_tri_maps*.txt", True)):
        jobs += [(PLACE, lambda f=f, g=google: _places(f, errors, google=g)) for f in sorted(dev.glob(f"_records/{pattern}"))]
    for label, read in jobs:
        try:
            points += [p for p in read() if p not in points]  # parts left over from an earlier export repeat rows
        except Exception:  # noqa: BLE001 - one bad source must not lose the others
            log.exception("%s: source failed", label)
            errors.append(f"{label}: {_UNREADABLE}")
    return points, list(dict.fromkeys(errors))
