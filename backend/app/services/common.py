"""Shared paths, device-task state, and file/SQLite helpers for acquisition services."""
import os
import re
import shutil
import sqlite3
import threading
import time
from pathlib import Path

from fastapi import HTTPException

from ..core.config import DATA as DATA, UPLOADS as UPLOADS

APPLE_EPOCH = 978307200  # 2001-01-01 UTC
ZALO_PART = 45000  # < indexer.MAX_TEXT: mỗi phần hiện đủ trên trang vụ án; tìm kiếm vẫn trên toàn bộ chunk

# stage: new (chưa) -> imaging (đang đóng image) -> imaged (đã gói+hash) -> extracting (đang trích) -> done
# phase: count -> pull -> package -> index (đi qua các bước trong 1 stage)
_pull_lock = threading.Lock()
pull_states: dict[str, dict] = {}
REIMAGED: set[str] = set()


def dev_state(case: str, device: str) -> dict:
    with _pull_lock:
        return pull_states.setdefault(f"{case}/{device}", {
            "running": False, "case": case, "device": device, "serial": None, "stage": "new",
            "phase": None, "files": 0, "total_files": 0, "bytes": 0, "total_bytes": 0,
            "pct": 0, "done": False, "error": None, "log": "", "image_sha256": None, "image_name": None,
        })


def all_states() -> dict[str, dict]:
    with _pull_lock:
        return {k: dict(v) for k, v in pull_states.items()}


def rename_state(case: str, old_device: str, new_device: str) -> None:
    """Chuyển trạng thái in-memory sang tên thiết bị mới để UI không bị mất tiến độ/stage."""
    old_k, new_k = f"{case}/{old_device}", f"{case}/{new_device}"
    with _pull_lock:
        st = pull_states.pop(old_k, None)
        if st is not None:
            st["device"] = new_device
            pull_states[new_k] = st


def claim(case: str, device: str, serial: str | None = None) -> None:
    """Giữ chỗ trước khi chạy luồng: bấm 2 lần không được 2 luồng ghi chung một thư mục / kéo cùng một máy."""
    st = dev_state(case, device)
    with _pull_lock:
        if st["running"] or (serial and any(s["running"] and s["serial"] == serial for s in pull_states.values())):
            raise HTTPException(409, "thiết bị đang chạy, chờ xong")
        st["running"] = True


def tree(p: Path) -> tuple[int, int]:
    """(số file, tổng byte) trong thư mục; đo lại liên tục để tính % khi adb đang ghi."""
    n = s = 0
    for root, _, fs in os.walk(p):
        for f in fs:
            try:
                s += os.lstat(os.path.join(root, f)).st_size
                n += 1
            except OSError:
                pass
    return n, s


def short_err(e: str) -> str:
    """Lỗi adb/idevice thô -> câu ngắn cho người dùng; lỗi lạ giữ nguyên."""
    low = e.lower()
    if "unauthorized" in low:
        return "Chưa cho phép gỡ lỗi USB trên thiết bị"
    if any(k in low for k in ("not found", "offline", "no devices", "no device", "device not", "closed")):
        return "Không kết nối được thiết bị"
    if "timed out" in low:
        return "Thiết bị không phản hồi trong thời gian chờ — mở khoá máy, đồng ý các yêu cầu trên máy rồi thử lại"
    if e.startswith("Command '") or "returned non-zero exit status" in low:
        return "Lệnh thu thập trên thiết bị bị lỗi — kiểm tra kết nối rồi thử lại"  # không lộ dòng lệnh/mật khẩu lên giao diện
    return e[:300]


def vn_time(ts: float) -> str:
    return time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime(ts + 7 * 3600))


def ro_sqlite(p: Path) -> sqlite3.Connection:
    return sqlite3.connect(f"file:{p}?mode=ro", uri=True)


def safe_name(s: str) -> str:
    return re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", s)[:60]


def write_text(p: Path, text: str) -> None:
    if text.strip():
        p.write_text(text, encoding="utf-8")


def write_parts(stem: Path, header: str, lines: list) -> None:
    """Ghi stem.txt, quá ~45.000 ký tự thì stem_p1.txt, stem_p2.txt… (index chỉ giữ 50.000 ký tự mỗi tệp)."""
    parts, cur, size = [], [], 0
    for ln in lines:
        if cur and size + len(ln) > ZALO_PART:
            parts.append(cur)
            cur, size = [], 0
        cur.append(ln)
        size += len(ln) + 1
    parts.append(cur)
    for i, part in enumerate(parts, 1):
        (stem.parent / f"{stem.name}{f'_p{i}' if len(parts) > 1 else ''}.txt").write_text(
            header + "\n" + "\n".join(part) + "\n", encoding="utf-8")


def write_threads(out: Path, app_name: str, threads: dict) -> int:
    """threads: {(khoá, tiêu đề): [(ts, người gửi, nội dung)]} -> mỗi hội thoại 1+ tệp."""
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    total = 0
    for (key, title), msgs in threads.items():
        lines = [f"{vn_time(ts)} | {who} | {title} | {' '.join(str(body).split())}"
                 for ts, who, body in sorted(msgs, key=lambda m: m[0])]
        if lines:
            total += len(lines)
            write_parts(out / f"{app_name}_{safe_name(title)}_{safe_name(str(key))}", "Thời gian | Từ | Tới | Nội dung", lines)
    return total
