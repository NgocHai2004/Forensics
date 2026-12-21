"""USB / SD card / block-device discovery and Sleuth Kit logical recovery service."""
import hashlib
import json
import re
import shutil
import subprocess
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from data_pipeline.etl import indexer
from .common import tree

# idVendor các hãng điện thoại phổ biến (nhận ở mọi chế độ USB, không cần adb).
PHONE_VENDORS = {
    "18d1",  # Google / Android
    "04e8",  # Samsung
    "2717",  # Xiaomi
    "22d9",  # Oppo / Oplus / realme
    "2d95",  # Vivo
    "12d1",  # Huawei
    "2a70",  # OnePlus
    "05ac",  # Apple
    "0fce",  # Sony
    "1004",  # LG
    "22b8",  # Motorola
    "0bb4",  # HTC
    "19d2",  # ZTE
    "17ef",  # Lenovo
    "0e8d",  # MediaTek (nhiều máy TQ)
}

_MMLS_ROW = re.compile(r"^\d+:\s+\d+(?::\d+)?\s+(\d+)\s+\d+\s+(\d+)\s+(.*)$")  # slot DOS "000:001" / GPT "000"
_disk_sig_lock = threading.Lock()
_disk_sig_cache: dict = {}


def usb_field(d: Path, name: str) -> str:
    try:
        return (d / name).read_text().strip()
    except OSError:
        return ""


def disk_sig(block: str, size: int) -> str:
    """8 ký tự hash của 64 KB đầu thẻ (MBR + boot sector có số serial phân vùng): đổi thẻ khác trong cùng khe -> khác thiết bị."""
    k = (block, size)
    with _disk_sig_lock:
        if k in _disk_sig_cache:
            return _disk_sig_cache[k]
    try:
        with open(f"/dev/{block}", "rb") as f:  # chỉ đọc
            sig = hashlib.sha1(f.read(65536)).hexdigest()[:8]
    except OSError:
        return ""  # chưa có quyền / thẻ lỗi: không cache, lần sau thử lại
    with _disk_sig_lock:
        _disk_sig_cache[k] = sig
    return sig


def blk_size(b: Path) -> int:
    try:
        return int((b / "size").read_text()) * 512
    except (OSError, ValueError):
        return 0



_disk_used_cache: dict[tuple[str, int], int] = {}
_disk_used_busy: set[tuple[str, int]] = set()


def _cached_disk_used(block_name: str | None, size: int) -> int | None:
    if not block_name or not size:
        return None
    key = (block_name, size)
    if key in _disk_used_cache:
        return _disk_used_cache[key]
    if key not in _disk_used_busy:
        _disk_used_busy.add(key)
        def _run():
            try:
                _disk_used_cache[key] = disk_used(f"/dev/{block_name}", size)
            except Exception:
                pass
            finally:
                _disk_used_busy.discard(key)
        threading.Thread(target=_run, daemon=True).start()
    return None


def usb_disk_items(d: Path, name: str, serial: str, usb_id: str) -> list:
    """Ổ khối của thiết bị USB lưu trữ: USB/ổ cứng 1 mục; đầu đọc thẻ mỗi khe có thẻ 1 mục (khe trống bỏ qua)."""
    real = str(d.resolve()) + "/"
    blocks = [b for b in sorted(Path("/sys/block").glob("sd*")) if str((b / "device").resolve()).startswith(real)]
    out = []
    for b in blocks or [None]:
        size = blk_size(b) if b else 0
        if not size and b:
            for k in [k for k in _disk_sig_cache if k[0] == b.name]:
                _disk_sig_cache.pop(k)  # rút thẻ: quên chữ ký cũ
        lun = (b / "device").resolve().name.rsplit(":", 1)[-1] if b else "0"
        card = bool(b) and usb_field(b, "removable") == "1"
        if card and not size:
            continue  # khe đầu đọc thẻ chưa cắm thẻ: không có gì để thu thập -> không hiện lên giao diện
        sig = disk_sig(b.name, size) if card and size else ""
        gb = f"{size / 1e9:.0f} GB" if size else ""
        slot = f" · khe {int(lun) + 1}" if len(blocks) > 1 and lun.isdigit() else ""
        label = (f"Thẻ nhớ {gb}" if size else "Đầu đọc thẻ (trống)") + slot if card else f"{name} {gb}".strip()
        out.append({"type": "hdd", "name": label[:60], "model": name[:60] or None,
                    "serial": f"{serial or usb_id}:L{lun}" + (f":{sig}" if sig else ""), "usb_id": usb_id,
                    "ios": False, "adb": None, "block": b.name if b else None, "size": size, "used": _cached_disk_used(b.name if b else None, size)})
    return out


def mmc_items() -> list:
    """Khe thẻ SD gắn trong máy chủ (mmcblk): thẻ có số serial riêng (CID)."""
    out = []
    for b in sorted(Path("/sys/block").glob("mmcblk*")):
        if "boot" in b.name or "rpmb" in b.name:
            continue
        size = blk_size(b)
        cid = usb_field(b / "device", "serial") or b.name
        out.append({"type": "hdd", "name": f"Thẻ nhớ {usb_field(b / 'device', 'name')} {size / 1e9:.0f} GB".replace("  ", " ")[:60],
                    "model": usb_field(b / "device", "name") or None, "serial": f"mmc:{cid}", "usb_id": None,
                    "ios": False, "adb": None, "block": b.name, "size": size, "used": _cached_disk_used(b.name, size)})
    return out


def list_usb_devices(adb_devices_list: list[dict]) -> dict:
    """Thiết bị USB đang cắm trên máy chủ, đọc /sys (không cần adb). Chỉ trả điện thoại và ổ lưu trữ để tự điền form."""
    root = Path("/sys/bus/usb/devices")
    out = []
    adb_state = {x["serial"].lower(): x["state"] for x in adb_devices_list}  # serial adb thường = serial USB
    for d in sorted(root.glob("*")):
        if ":" in d.name or not (d / "idVendor").exists():
            continue  # bỏ interface, chỉ lấy node thiết bị
        if usb_field(d, "bDeviceClass") == "09":
            continue  # hub
        vendor = usb_field(d, "idVendor").lower()
        iface = {usb_field(i, "bInterfaceClass") for i in d.glob(f"{d.name}:*")}
        if "08" in iface:
            dtype = "hdd"  # mass storage: USB/ổ cứng
        elif vendor in PHONE_VENDORS or "06" in iface:
            dtype = "phone"  # vendor điện thoại, hoặc MTP/PTP
        else:
            continue  # webcam, bluetooth, bàn phím, RGB...
        product, maker = usb_field(d, "product"), usb_field(d, "manufacturer")
        serial = usb_field(d, "serial")
        name = product or maker or f"USB {vendor}"
        if maker and product and maker.split()[0].lower() not in product.lower():
            name = f"{maker} {product}"
        if dtype == "hdd":
            out += usb_disk_items(d, name.strip(), serial, f"{vendor}:{usb_field(d, 'idProduct')}")
            continue
        out.append({"type": dtype, "name": name.strip()[:60], "model": product.strip()[:60] or None,
                    "serial": serial[:40] or None, "usb_id": f"{vendor}:{usb_field(d, 'idProduct')}",
                    "ios": vendor == "05ac",
                    # adb: device = đã bật gỡ lỗi USB và cho phép; unauthorized = chờ bấm Cho phép trên máy;
                    # None = chỉ sạc/MTP, chưa bật gỡ lỗi USB (không đọc được gì qua adb)
                    "adb": adb_state.get(serial.lower()) if dtype == "phone" else None})
    return {"items": out + mmc_items()}


def disk_of(serial: str | None, adb_devices_list: list[dict] | None = None):
    """Ổ USB / thẻ nhớ đang cắm có serial này (None nếu là điện thoại hoặc đã rút)."""
    items = list_usb_devices(adb_devices_list or [])["items"]
    return next((x for x in items if x["type"] == "hdd" and x["serial"] == serial and x.get("block")), None)


def list_block_devices() -> dict:
    """Ổ đĩa vật lý máy chủ (NVMe/M.2, SATA, USB) đọc từ /sys/block. Chỉ nhận diện model/serial/dung lượng, không đọc nội dung."""
    out = []
    for b in sorted(Path("/sys/block").glob("*")):
        if b.name.startswith("loop") or b.name.startswith("ram") or b.name.startswith("fd"):
            continue
        try:
            size = int((b / "size").read_text().strip()) * 512
        except (OSError, ValueError):
            continue
        dev = b / "device"
        rd = lambda n: (lambda f: f.read_text().strip() if f else "")((dev / n) if (dev / n).exists() else None)
        transport = rd("transport") or ("usb" if "usb" in str(dev.resolve()) else ("sata" if b.name.startswith("sd") else "unknown"))
        parts = sorted(x.name for x in b.glob(f"{b.name}p*"))
        out.append({
            "name": b.name, "size": size,
            "model": rd("model").strip()[:60] or None,
            "serial": rd("serial").strip()[:40] or None,
            "transport": transport,
            "partitions": len(parts),
        })
    return {"disks": out}


def disk_parts(src: str, size: int) -> list:
    """Phân vùng trên ổ (mmls): [(offset sector, số byte)]; không có bảng phân vùng -> cả ổ là 1 hệ tệp.
    shortcut: coi sector = 512 B; ổ 4Kn cần đọc dòng "Units are in" của mmls."""
    r = subprocess.run(["mmls", src], capture_output=True, text=True, timeout=300)
    rows = (_MMLS_ROW.match(l.strip()) for l in r.stdout.splitlines())
    return [(m[1], int(m[2]) * 512) for m in rows if m] or [(None, size)]


def disk_used(src: str, size: int) -> int:
    """Byte đang dùng trên ổ, không mount: fsstat từng phân vùng = tổng - trống.
    shortcut: chỉ ext2/3/4 và FAT32 có số trống; hệ tệp khác (exFAT, NTFS...) tính cả phân vùng, cần chính xác thì đọc bitmap."""
    used = 0
    for off, length in disk_parts(src, size):
        out = subprocess.run(["fsstat", *(["-o", off] if off else []), src], capture_output=True, text=True, timeout=120).stdout
        for keys in (("Block Range", "Free Blocks", "Block Size"),  # ext2/3/4
                     ("Total Range", "Free Sector Count (FS Info)", "Sector Size")):  # FAT32
            ms = [re.search(rf"^{re.escape(k)}:\s*(?:\d+ - )?(\d+)", out, re.M) for k in keys]
            if all(ms):
                end, free, unit = (int(x[1]) for x in ms)
                used += (end + 1 - free) * unit
                break
        else:
            used += length
    return used


def collect_disk(disk: dict, dest: Path, st: dict) -> tuple[int, int]:
    """Ổ USB / thẻ nhớ: chỉ lấy tệp, không chép vùng trống. The Sleuth Kit đọc thẳng /dev/<ổ> (O_RDONLY, không mount):
    mỗi phân vùng -> _disk_files/p<n>/, -e: cả tệp đã xoá còn metadata. Sau đó đóng gói tar + SHA-256 như điện thoại.
    Không có bản nguyên khối (.dd) nên về sau không carving vùng trống được."""
    src = f"/dev/{disk['block']}"
    subprocess.run(["blockdev", "--setro", src], capture_output=True)  # có quyền thì khoá ghi thêm ở kernel
    parts, total = disk_parts(src, disk["size"]), disk_used(src, disk["size"])
    out = dest / "_disk_files"
    out.mkdir(parents=True, exist_ok=True)
    info = {
        "device": src, "name": disk["name"], "model": disk.get("model"), "serial": disk["serial"], "size": disk["size"],
        "used_estimate": total, "partitions": [{"offset_sector": o, "bytes": b} for o, b in parts],
        "method": "tsk_recover -e từng phân vùng: tệp hiện có + tệp đã xoá còn metadata; không chép vùng trống",
        "created_at": indexer.now(),
    }
    (dest / "_disk_info.json").write_text(json.dumps(info, ensure_ascii=False, indent=1), encoding="utf-8")
    st.update(phase="pull", total_bytes=total, total_files=0, log="Đang lấy tệp trên ổ (không chép vùng trống)…")
    stop = threading.Event()

    def watch():
        while not stop.wait(2):
            n, s = tree(out)
            st.update(files=n, bytes=s, pct=min(99, s * 100 // total) if total else 0,
                      log=f"Đang lấy tệp: {s / 2**30:.1f} / ~{total / 2**30:.1f} GB")

    watcher = threading.Thread(target=watch, daemon=True)
    watcher.start()
    try:
        def _recover_part(item):
            i, (off, _) = item
            d = out / f"p{i}"
            done_mark = d / ".done"
            if done_mark.exists() and any(p.name != ".done" for p in d.iterdir()):
                return  # phân vùng đã thu xong ở lần trước: giữ nguyên khi tiếp tục thu thập
            if d.exists():
                shutil.rmtree(d)
            d.mkdir(parents=True, exist_ok=True)
            r = subprocess.run(["tsk_recover", "-e", *(["-o", off] if off else []), src, str(d)], capture_output=True, timeout=6 * 3600)
            if r.returncode == 0 and Path(src).exists():
                done_mark.touch()

        with ThreadPoolExecutor(max_workers=min(4, max(1, len(parts)))) as ex:
            list(ex.map(_recover_part, enumerate(parts, 1)))
    finally:
        stop.set()
        watcher.join(timeout=2)
    if not Path(src).exists():
        raise RuntimeError("Ổ / thẻ nhớ bị rút giữa chừng: cắm lại rồi bấm Tiếp tục thu thập")
    n, s = tree(out)
    if not n:
        raise RuntimeError("Không lấy được tệp nào: ổ trống hoặc hệ tệp không hỗ trợ")
    return n, s
