"""Tín hiệu thiết bị theo thời gian (pin, nhiệt độ, Wi-Fi, vận động, vị trí) của một vụ án. Chỉ đọc."""
import logging
import math
import re
import threading
from collections import OrderedDict
from datetime import datetime, timedelta, timezone
from io import BytesIO
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException, Response
from PIL import Image, ImageOps

from data_pipeline.etl import indexer

from ..core.config import UPLOADS, allowed, clean_name
from ..core.db import get_conn
from ..services import android_activity, apple_maps, device_locations, device_messages, device_signals, iphone_activity, location_traces
from .deps import FileId

router = APIRouter()
log = logging.getLogger(__name__)

METRICS = ("battery_level", "battery_temp", "device_temp", "screen", "wifi", "net_rx", "net_tx", "steps", "distance", "floors")
DAILY = ("steps", "distance", "floors")
UNSUPPORTED = [
    {"metric": "humidity", "reason": "Dữ liệu đã trích xuất không có số đo độ ẩm."},
    {"metric": "ambient_temp", "reason": "Dữ liệu đã trích xuất chỉ có nhiệt độ pin và linh kiện, không phải nhiệt độ môi trường."},
]
LOCATION_NOTE = ("Máy ghi nhận là vị trí do chính máy lưu; GPS của ảnh là nơi chụp ảnh (ảnh có thể nhận từ người khác, giờ EXIF được coi là giờ Việt Nam). "
                 "Địa điểm trong ứng dụng hoặc tin nhắn không chứng minh máy đã đến đó, toạ độ có thể được tra từ tên địa danh.")
_VN = timezone(timedelta(hours=7))
_IOS_MEDIA = "/_ios_files/CameraRollDomain/Media/"
_NO_DEVICE = "Chưa phân thiết bị"
_COORD = re.compile(r"([-+]?\d+\.\d+)\s*,\s*([-+]?\d+\.\d+)")

_CACHE_MAX = 16
_cache: OrderedDict[str, tuple[tuple, tuple[list[dict], list[str]]]] = OrderedDict()  # thư mục thiết bị -> (chữ ký tệp nguồn, (điểm, lỗi))
_cache_lock = threading.Lock()
_parse_lock = threading.Lock()  # mỗi lúc chỉ đọc một thiết bị: tệp nguồn ~60 MB


def _signature(dev: Path) -> tuple:
    """Tên, mtime, size của các tệp mà bộ đọc có thể dùng; đổi tệp nào là tính lại."""
    files = [*dev.glob("_aqf/*"), *dev.glob("_records/suc_khoe_ios*.txt")]
    return tuple(sorted((str(f.relative_to(dev)), st.st_mtime_ns, st.st_size) for f in files if f.is_file() for st in (f.stat(),)))


def _cached(key: str, sig: tuple) -> tuple[list[dict], list[str]] | None:
    with _cache_lock:
        hit = _cache.get(key)
        if hit and hit[0] == sig:
            _cache.move_to_end(key)
            return hit[1]
    return None


def _points(dev: Path) -> tuple[list[dict], list[str]]:
    key, sig = str(dev), _signature(dev)
    if (hit := _cached(key, sig)) is not None:
        return hit
    with _parse_lock:
        if (hit := _cached(key, sig)) is not None:  # yêu cầu khác vừa đọc xong
            return hit
        pts, errors = device_signals.collect_with_errors(dev)
        if any(p["value"] is not None and not math.isfinite(p["value"]) for p in pts):
            raise ValueError("giá trị không hữu hạn")  # JSON không ghi được NaN: sẽ làm hỏng cả vụ
        if errors:  # có thể chỉ là lỗi tạm thời: lần sau đọc lại
            return pts, errors
        with _cache_lock:
            _cache[key] = (sig, (pts, errors))
            _cache.move_to_end(key)
            while len(_cache) > _CACHE_MAX:
                _cache.popitem(last=False)
        return pts, errors


def _activity(dev: Path) -> tuple[list[dict], list[str], set[str]]:
    """Ứng dụng, mở khoá, sạc, cuộc gọi, tin nhắn...: (điểm, lỗi, metric chưa rõ vì đọc lỗi). Đọc nhanh nên không lưu đệm."""
    points: list[dict] = []
    errors: list[str] = []
    failed: set[str] = set()
    for module in (android_activity, iphone_activity):
        try:
            found, bad = module.collect(dev)
        except Exception:  # noqa: BLE001 - hỏng nhóm này không được làm mất nhóm khác
            log.exception("signals: không đọc được hoạt động của thiết bị %s", dev.name)
            errors.append("Hoạt động: không đọc được tệp nguồn")
            continue
        points += [p for p in found if p["value"] is None or math.isfinite(p["value"])]
        errors += bad
        failed |= {m for e in bad for m in module.ERROR_METRICS.get(e.partition(":")[0], ())}
    return points, errors, failed


def _daily(points: list[dict]) -> list[dict]:
    """Tổng theo ngày; None = ngày đó không có mẫu đo, khác với đo được 0."""
    days: dict[str, dict[str, float | None]] = {}
    for p in points:
        if p["metric"] in DAILY and p["value"] is not None:
            day = days.setdefault(p["ts"][:10], dict.fromkeys(DAILY))
            day[p["metric"]] = (day[p["metric"]] or 0.0) + p["value"]
    return [{"date": d, **{k: None if v is None else round(v, 2) for k, v in days[d].items()}} for d in sorted(days)]


def _ts(raw: str) -> str | None:
    """Giờ Việt Nam. Giờ EXIF không kèm múi giờ nên giữ nguyên giờ máy ảnh."""
    try:
        t = datetime.fromisoformat(raw.strip())
    except ValueError:
        return None
    return (t.astimezone(_VN) if t.tzinfo else t).strftime("%Y-%m-%d %H:%M:%S")


def _media(r: dict) -> dict:
    """Tệp để giao diện mở qua /thumb/{id} và /file/{id}."""
    return {"id": r["id"], "kind": r["kind"], "thumb": bool(r["thumb"])}


def _location(ts: str | None, lat: float, lon: float, source: str, media: dict | None = None) -> dict | None:
    """Điểm GPS của ảnh/video. Ảnh không ghi giờ chụp thì ts rỗng; media None = chưa tìm được tệp."""
    t = _ts(ts) if ts else ""
    if t is None or not device_locations.valid(lat, lon):
        return None
    return {"ts": t, "lat": lat, "lon": lon, "source": source, "kind": "photo", "accuracy_m": None, "approx": False, "label": "",
            "media": media}


def _iphone_photos(dev: Path) -> dict[str, dict]:
    """{đường dẫn trong Media/: điểm} từ Photos.sqlite. records.py đã đổi giờ UTC sang +7 (vn_time).

    vi_tri_maps* không phải GPS của ảnh nên không đọc ở đây: device_locations trả về dạng "place", approx, không có giờ,
    vì giờ ở đó là lúc công cụ chụp màn hình và toạ độ được tra từ tên địa điểm, không phải nơi thiết bị đã đến.
    """
    out: dict[str, dict] = {}
    for f in sorted(dev.glob("_records/vi_tri_anh_ios*.txt")):
        for line in f.read_text(encoding="utf-8", errors="replace").splitlines():
            parts = [x.strip() for x in line.split("|", 3)]
            if len(parts) == 4 and (m := _COORD.fullmatch(parts[1])) and (p := _location(parts[0], float(m[1]), float(m[2]), parts[2])):
                out[parts[3]] = p
    return out


def _photo_rows(c, case: str) -> dict[str, list[dict]]:
    """GPS + giờ chụp mà indexer đã lưu, theo thiết bị; bỏ bản sao trong _recovered_*."""
    by_dev: dict[str, list[dict]] = {}
    for r in c.execute(
        "SELECT id, device, path, kind, thumb, sha256, taken_at, lat, lon FROM files WHERE collection=%s AND kind IN ('image', 'video') "
        "AND lat IS NOT NULL AND lon IS NOT NULL ORDER BY taken_at, id",
        (case,),
    ).fetchall():
        if not any(part.startswith("_recovered_") for part in Path(r["path"]).parts):
            by_dev.setdefault(r["device"] or _NO_DEVICE, []).append(r)
    return by_dev


def _iphone_media(c, case: str) -> dict[str, dict[str, dict | None]]:
    """{thiết bị: {đường dẫn trong Media/: tệp}}, kể cả tệp không có GPS trong DB.

    Chỉ nhận tệp nằm ngay trong thư mục của chính thiết bị (không lấy bản sao ở _recovered_* hay thư mục con);
    trùng khoá thì None: thà không có ảnh còn hơn hiện nhầm ảnh.
    """
    out: dict[str, dict[str, dict | None]] = {}
    for r in c.execute(
        "SELECT id, device, path, kind, thumb FROM files WHERE collection=%s AND kind IN ('image', 'video') AND strpos(path, %s) > 0",
        (case, _IOS_MEDIA),
    ).fetchall():
        root, found, key = r["path"].partition(_IOS_MEDIA)
        if found and r["device"] and Path(root).name == r["device"]:
            files = out.setdefault(r["device"], {})
            files[key] = None if key in files else _media(r)
    return out


def _find_iphone_media(case: str) -> dict[str, dict[str, dict | None]] | None:
    """None = tra cứu lỗi; các vị trí vẫn phải hiện. Dùng kết nối riêng để lỗi không ảnh hưởng truy vấn khác."""
    try:
        with get_conn() as c:
            return _iphone_media(c, case)
    except Exception:  # noqa: BLE001
        log.exception("signals: không tra được tệp ảnh iPhone")
        return None


def _locations(rows: list[dict], iphone: dict[str, dict]) -> list[dict]:
    """Ảnh có cả ở DB và Photos.sqlite: giữ Photos.sqlite vì có múi giờ. Còn lại mỗi hash một điểm."""
    def in_iphone(r: dict) -> bool:
        # chỉ tệp ngay trong thư mục của máy: ảnh khác trùng tên ở bản sao lưu lồng bên trong vẫn phải hiện
        root, _, key = r["path"].partition(_IOS_MEDIA)
        return key in iphone and Path(root).name == r["device"]

    seen = {r["sha256"] for r in rows if r["sha256"] and in_iphone(r)}
    out = list(iphone.values())
    for r in rows:
        if in_iphone(r) or r["sha256"] in seen:
            continue
        p = _location(r["taken_at"], float(r["lat"]), float(r["lon"]), "Video GPS" if r["kind"] == "video" else "Ảnh EXIF", _media(r))
        if p:
            out.append(p)
            if r["sha256"]:
                seen.add(r["sha256"])
    return out


def _device_dirs(case: str) -> dict[str, Path]:
    root = UPLOADS.resolve()
    base = (root / clean_name(case)).resolve()
    if base == root or not base.is_relative_to(root) or not base.is_dir():
        return {}
    out = {}
    for d in base.iterdir():
        if d.is_dir() and not d.name.startswith("."):
            if d.resolve().parent == base:
                out[d.name] = d.resolve()
            else:
                log.warning("signals: bỏ qua thư mục thiết bị trỏ ra ngoài vụ án: %s", d.name)
    return out


def _device(name: str, path: Path | None, rows: list[dict], media: dict[str, dict | None] | None) -> dict:
    points: list[dict] = []
    iphone: dict[str, dict] = {}
    recorded: list[dict] = []
    maps: list[dict] = []
    errors: list[str] = []
    failed: set[str] = set()
    if path:
        try:
            points, found = _points(path)
            errors += found
            failed = device_signals.failed_metrics(found)
        except Exception:  # noqa: BLE001 - một thiết bị hỏng không được làm mất các thiết bị khác
            log.exception("signals: không đọc được tín hiệu của thiết bị %s", name)
            errors.append("Không đọc được tín hiệu của thiết bị")
            failed = set(METRICS)
        more, found, unknown = _activity(path)
        points = sorted(points + more, key=lambda p: p["ts"])
        errors += found
        failed = failed | unknown
        try:
            iphone = {k: {**p, "media": (media or {}).get(k)} for k, p in _iphone_photos(path).items()}
        except OSError:
            log.exception("signals: không đọc được vị trí ảnh iPhone của thiết bị %s", name)
            errors.append("Không đọc được vị trí ảnh iPhone")
        if iphone and media is None:
            errors.append("Không tra được tệp ảnh iPhone")
        recorded, found = device_locations.collect(path)  # đọc nhanh nên không lưu đệm: luôn khớp với tệp hiện có
        errors += found
        try:
            maps, found = apple_maps.collect(path)
            recorded, errors = device_locations.with_maps(recorded, maps), errors + found
        except Exception as e:  # noqa: BLE001 - chỉ ghi loại lỗi: nội dung lỗi có thể chứa dữ liệu vụ án
            log.error("signals: không đọc được Apple Maps của thiết bị %s (%s)", name, type(e).__name__)
            maps = []
            errors.append("Apple Maps: không đọc được tệp nguồn")
        try:
            traces, uses, found = location_traces.collect(path)
            recorded, points, errors = recorded + traces, sorted(points + uses, key=lambda p: p["ts"]), errors + found
        except Exception:  # noqa: BLE001
            log.exception("signals: không đọc được dấu vết vị trí của thiết bị %s", name)
            errors.append("Ứng dụng dùng vị trí: không đọc được tệp nguồn")
    locations = sorted(_locations(rows, iphone) + recorded, key=lambda p: (not p["ts"], p["ts"]))
    have = {p["metric"] for p in points}
    return {"device": name, "points": points, "locations": locations, "maps": maps, "daily": _daily(points),
            # nguồn đọc lỗi: chưa biết có dữ liệu hay không, nên không được báo là "không có"
            "missing": [m for m in METRICS if m not in have and m not in failed], "source_errors": list(dict.fromkeys(errors))}


@router.get("/api/cases/{case}/signals")
def case_signals(case: str):
    with get_conn() as c:
        if not any(item["name"] == case for item in indexer.cases(c)):
            raise HTTPException(404, "không có vụ án")
        photos = _photo_rows(c, case)
    dirs = _device_dirs(case)
    media = _find_iphone_media(case)
    return {"case": case,
            "devices": [_device(n, dirs.get(n), photos.get(n, []), None if media is None else media.get(n, {})) for n in sorted(dirs.keys() | photos.keys())],
            "location_note": LOCATION_NOTE,
            "unsupported": UNSUPPORTED}


_RECORDS_MAX = 20_000  # bản ghi mới nhất gửi về một lần
_NO_STORE = {"Cache-Control": "no-store"}  # nội dung tin nhắn không được nằm lại trong bộ nhớ đệm
_records_lock = threading.Lock()  # mỗi lúc chỉ đọc một danh sách, để nhiều yêu cầu cùng lúc không chiếm hết bộ nhớ


@router.get("/api/cases/{case}/signals/records")
def case_records(case: str, device: str, metric: Literal["sms", "call"], response: Response):
    """Nội dung từng tin nhắn hoặc cuộc gọi của một máy, cũ trước. Chỉ đọc."""
    with get_conn() as c:
        if not any(item["name"] == case for item in indexer.cases(c)):
            raise HTTPException(404, "không có vụ án")
    path = _device_dirs(case).get(device)
    if path is None:
        raise HTTPException(404, "không có thiết bị")
    try:
        with _records_lock:
            rows = device_messages.collect(path, metric)
    except Exception as e:  # noqa: BLE001 - chỉ ghi loại lỗi: nội dung lỗi có thể chứa dữ liệu vụ án
        log.error("signals: không đọc được nội dung %s (%s)", metric, type(e).__name__)
        raise HTTPException(500, "Không đọc được tệp nguồn", _NO_STORE) from None
    response.headers.update(_NO_STORE)
    return {"total": len(rows), "records": rows[-_RECORDS_MAX:]}


_PREVIEW_MAX = 2048


@router.get("/api/signals/preview/{file_id}")
def photo_preview(file_id: int = FileId):
    """Ảnh trình duyệt không đọc được (HEIC của iPhone): trả bản JPEG tạo trong bộ nhớ, không ghi gì ra đĩa."""
    with get_conn() as c:
        f = indexer.get_file(c, file_id)
    p = Path(f["path"]).resolve() if f and f["kind"] == "image" else None
    if not p or not allowed(p) or not p.is_file():
        raise HTTPException(404, "ảnh không tồn tại")
    out = BytesIO()
    try:
        with Image.open(p) as im:
            im.thumbnail((_PREVIEW_MAX, _PREVIEW_MAX))
            ImageOps.exif_transpose(im).convert("RGB").save(out, "JPEG", quality=88)
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
        log.warning("signals: không tạo được bản xem của ảnh %s", file_id)
        raise HTTPException(415, "không đọc được ảnh") from None
    return Response(out.getvalue(), media_type="image/jpeg", headers={"Cache-Control": "private, max-age=600"})
