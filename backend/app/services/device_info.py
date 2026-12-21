"""Device commercial name lookup, Wikipedia image cache, and extracted device info."""
import csv
import io
import json
import re
import subprocess
import threading
import urllib.parse
import urllib.request
from functools import lru_cache
from pathlib import Path

from ..core.config import DATA
from . import android as android_svc
from . import ios as ios_svc

IPHONE_PT = {
    "iPhone8,1": "iPhone 6s", "iPhone8,2": "iPhone 6s Plus", "iPhone8,4": "iPhone SE", "iPhone9,1": "iPhone 7",
    "iPhone9,2": "iPhone 7 Plus", "iPhone9,3": "iPhone 7", "iPhone9,4": "iPhone 7 Plus", "iPhone10,1": "iPhone 8",
    "iPhone10,4": "iPhone 8", "iPhone10,2": "iPhone 8 Plus", "iPhone10,5": "iPhone 8 Plus", "iPhone10,3": "iPhone X",
    "iPhone10,6": "iPhone X", "iPhone11,2": "iPhone XS", "iPhone11,4": "iPhone XS Max", "iPhone11,6": "iPhone XS Max",
    "iPhone11,8": "iPhone XR", "iPhone12,1": "iPhone 11", "iPhone12,3": "iPhone 11 Pro", "iPhone12,5": "iPhone 11 Pro Max",
    "iPhone12,8": "iPhone SE 2nd gen", "iPhone13,1": "iPhone 12 mini", "iPhone13,2": "iPhone 12", "iPhone13,3": "iPhone 12 Pro",
    "iPhone13,4": "iPhone 12 Pro Max", "iPhone14,2": "iPhone 13 Pro", "iPhone14,3": "iPhone 13 Pro Max", "iPhone14,4": "iPhone 13 mini",
    "iPhone14,5": "iPhone 13", "iPhone14,6": "iPhone SE 3rd gen", "iPhone14,7": "iPhone 14", "iPhone14,8": "iPhone 14 Plus",
    "iPhone15,2": "iPhone 14 Pro", "iPhone15,3": "iPhone 14 Pro Max", "iPhone15,4": "iPhone 15", "iPhone15,5": "iPhone 15 Plus",
    "iPhone16,1": "iPhone 15 Pro", "iPhone16,2": "iPhone 15 Pro Max", "iPhone17,1": "iPhone 16 Pro", "iPhone17,2": "iPhone 16 Pro Max",
    "iPhone17,3": "iPhone 16", "iPhone17,4": "iPhone 16 Plus", "iPhone17,5": "iPhone 16e",
}

IPAD_PT = {
    "iPad13,4": "iPad Pro 11 3rd gen", "iPad13,5": "iPad Pro 11 3rd gen",
    "iPad14,2": "iPad mini 6th gen", "iPad13,8": "iPad Pro 12.9 5th gen",
}

PLAY_CSV = "https://storage.googleapis.com/play_public/supported_devices.csv"
_play_lock = threading.Lock()
_play: dict[str, str] = {}
WIKI_UA = {"User-Agent": "MobileForensic-device-picture/1.0"}
MODEL_IMG = DATA / "deviceimg" / "models"


def market_name(model: str) -> str:
    """Mã model Android (vd TB305XU) -> tên thương mại chính thức theo danh sách thiết bị Google Play."""
    if not model or not model.strip():
        return ""
    with _play_lock:
        if not _play:
            try:
                fp = DATA / "deviceimg" / "supported_devices.csv"
                if not fp.exists():
                    fp.parent.mkdir(parents=True, exist_ok=True)
                    fp.write_bytes(urllib.request.urlopen(PLAY_CSV, timeout=60).read())
                raw = fp.read_bytes()
                text = raw.decode("utf-16" if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else "utf-8", "ignore")
                for row in csv.reader(io.StringIO(text)):
                    if len(row) == 4 and row[1].strip() and row[3].strip():
                        brand, market = row[0].strip(), row[1].split(" / ")[0].strip()
                        _play.setdefault(row[3].strip().upper(), market if market.lower().startswith(brand.lower()) else f"{brand} {market}")
            except Exception:  # noqa: BLE001
                _play.clear()
                return ""
    return _play.get(model.strip().upper(), "")


def device_query(serial: str, ios: bool, name: str) -> str:
    """Tra tên thương mại chính xác (cho query search ảnh)."""
    try:
        if ios and serial:
            pt = ios_svc.product_type(serial)
            if pt in IPAD_PT:
                return IPAD_PT[pt]
            if pt in IPHONE_PT:
                return IPHONE_PT[pt]
            if pt:
                return "iPad" if pt.startswith("iPad") else pt
        elif serial:
            brand = android_svc.getprop_value(serial, "ro.product.brand") or android_svc.getprop_value(serial, "ro.product.manufacturer")
            model = android_svc.getprop_value(serial, "ro.product.model")
            res = android_svc.getprop_value(serial, "ro.product.marketname") or market_name(model) or (brand + " " + model).strip()
            if res:
                return res
    except (OSError, subprocess.SubprocessError):
        pass
    for tok in reversed((name or "").split()):
        if len(tok) >= 5 and re.search(r"[A-Za-z]", tok) and re.search(r"\d", tok) and (m := market_name(tok)):
            return m
    return name or ""


def wiki_image(name: str):
    """Ảnh thật của đúng model từ Wikipedia."""
    words = {w for w in re.findall(r"[a-z0-9]+", name.lower()) if w not in ("inc", "co", "ltd", "corp")}
    q = urllib.parse.urlencode({
        "action": "query", "format": "json", "generator": "search", "gsrsearch": name, "gsrlimit": 5,
        "prop": "pageimages", "piprop": "thumbnail", "pithumbsize": 400,
    })
    try:
        r = json.load(urllib.request.urlopen(urllib.request.Request("https://en.wikipedia.org/w/api.php?" + q, headers=WIKI_UA), timeout=20))
        for p in sorted(r.get("query", {}).get("pages", {}).values(), key=lambda p: p.get("index", 99)):
            src = (p.get("thumbnail") or {}).get("source", "")
            title = set(re.findall(r"[a-z0-9]+", p.get("title", "").lower()))
            nums = {w for w in words if re.search(r"\d", w)} - {"4g", "5g", "lte"}
            if words and src and (words <= title or (len(title) >= 2 and title <= words and nums and nums <= title)):
                return urllib.request.urlopen(urllib.request.Request(src, headers=WIKI_UA), timeout=20).read()
    except Exception:  # noqa: BLE001
        pass
    return None


def model_file(q: str) -> Path:
    return MODEL_IMG / (re.sub(r"[^a-z0-9]+", "-", q.lower()).strip("-")[:80] or "unknown")


@lru_cache(maxsize=128)
def _android_info(aqf: str, _mtime: float) -> dict:
    p = dict(re.findall(r"^\[([^\]]+)\]: \[(.*)\]\r?$", (Path(aqf) / "getprop.txt").read_text(errors="replace"), re.M))
    model = p.get("ro.product.model", "")
    info = {
        "name": p.get("ro.product.marketname") or market_name(model) or f"{p.get('ro.product.brand', '')} {model}".strip() or None,
        "brand": p.get("ro.product.brand") or p.get("ro.product.manufacturer") or None,
        "manufacturer": p.get("ro.product.manufacturer") or None,
        "model": model or None,
        "chipset": p.get("ro.soc.model") or p.get("ro.board.platform") or p.get("ro.hardware") or None,
        "os": f"Android {p['ro.build.version.release']}" if p.get("ro.build.version.release") else None,
        "sdk": p.get("ro.build.version.sdk") or None,
        "patch": p.get("ro.build.version.security_patch") or None,
        "build": p.get("ro.build.display.id") or None,
        "serial": p.get("ro.serialno") or p.get("ro.boot.serialno") or None,
        "imei": p.get("persist.radio.imei") or p.get("ro.ril.oem.imei") or None,
        "sim": p.get("gsm.sim.operator.alpha") or p.get("gsm.operator.alpha") or None,
        "cpu_abi": p.get("ro.product.cpu.abilist") or p.get("ro.product.cpu.abi") or None,
        "board": p.get("ro.product.board") or None,
        "hardware": p.get("ro.hardware") or None,
        "crypto": p.get("ro.crypto.type") or p.get("ro.crypto.state") or None,
        "timezone": p.get("persist.sys.timezone") or None,
        "locale": p.get("persist.sys.locale") or p.get("ro.product.locale") or None,
        "baseband": p.get("gsm.version.baseband") or None,
        "wifi_mac": p.get("ro.boot.wifimacaddr") or None,
        "root_state": p.get("ro.boot.verifiedbootstate") or None,
    }
    ds = Path(aqf) / "dumpsys.txt"
    if ds.exists():
        with ds.open("rb") as f:
            for line in f:
                if m := re.match(rb"Data-Free: (\d+)K / (\d+)K total", line):
                    info["storage_free"], info["storage_total"] = int(m[1]) << 10, int(m[2]) << 10
                    break
    return info


@lru_cache(maxsize=128)
def _ios_info(path: str, _mtime: float) -> dict:
    d = dict(re.findall(r"^(\w+): (.*?)\r?$", Path(path).read_text(errors="replace"), re.M))
    pt = d.get("ProductType", "")
    return {
        "name": IPHONE_PT.get(pt) or IPAD_PT.get(pt) or d.get("DeviceName") or pt or None,
        "brand": "Apple",
        "model": d.get("ModelNumber") or pt or None,
        "product_type": pt or None,
        "os": f"iOS {d['ProductVersion']}" if d.get("ProductVersion") else None,
        "build": d.get("BuildVersion") or None,
        "serial": d.get("SerialNumber") or None,
        "udid": d.get("UniqueDeviceID") or None,
        "imei": d.get("InternationalMobileEquipmentIdentity") or None,
        "iccid": d.get("IntegratedCircuitCardIdentity") or None,
        "phone": d.get("PhoneNumber") or None,
        "cpu_abi": d.get("CPUArchitecture") or None,
        "hardware": d.get("HardwareModel") or None,
        "wifi_mac": d.get("WiFiAddress") or None,
        "bt_mac": d.get("BluetoothAddress") or None,
        "timezone": d.get("TimeZone") or None,
    }


def dev_info(folder: Path) -> dict:
    """Thông tin máy đọc từ dữ liệu đã thu (không cần cắm lại máy)."""
    try:
        gp = folder / "_aqf" / "getprop.txt"
        if gp.exists():
            ds = gp.parent / "dumpsys.txt"
            return _android_info(str(gp.parent), max(gp.stat().st_mtime, ds.stat().st_mtime if ds.exists() else 0))
        ios = folder / "_ios_info.txt"
        if ios.exists():
            return _ios_info(str(ios), ios.stat().st_mtime)
    except Exception:  # noqa: BLE001
        pass
    return {}
