"""Background orchestration for device imaging, extraction, scanning, and AI pass."""
import threading
from pathlib import Path

from fastapi import HTTPException

from data_pipeline.etl import indexer
from data_pipeline.rag import retrieval

from ..core.config import DATA, PACKAGES
from ..core.db import get_conn
from . import android as android_svc
from . import common as dev_common
from . import ios as ios_svc
from . import packaging, records as records_svc, usb as usb_svc

scan_lock = threading.Lock()
current_thread: threading.Thread | None = None
ai_wake = threading.Event()


def is_scan_running() -> bool:
    return bool(current_thread and current_thread.is_alive())


def start_scan(folder, collection, busy_msg: str = "đang index, thử lại sau", device=None) -> dict:
    global current_thread
    with scan_lock:
        if current_thread and current_thread.is_alive():
            raise HTTPException(409, busy_msg)
        current_thread = threading.Thread(
            target=indexer.scan,
            args=(str(folder), str(DATA), None, collection, device),
            daemon=True,
        )
        current_thread.start()
    return {"status": "started", "folder": str(folder)}


def acquire_worker(serial: str, case: str, device: str, dest: Path) -> None:
    """ĐÓNG IMAGE: kéo dữ liệu thô + thu thập hệ thống, rồi đóng gói tar + manifest SHA256."""
    st = dev_common.dev_state(case, device)
    st.update(
        running=True, serial=serial, stage="imaging", phase="count", files=0, total_files=0,
        bytes=0, total_bytes=0, pct=0, done=False, error=None, log="Đang đếm dữ liệu trên máy…",
    )
    sess_id = None
    try:
        dest.mkdir(parents=True, exist_ok=True)
        with get_conn() as c:
            sess_id = c.execute(
                "INSERT INTO sessions(case_name, device, operator, started_at, finished_at, files, bytes, status, error) "
                "VALUES (%s, %s, NULL, %s, NULL, 0, 0, 'running', NULL) RETURNING id",
                (case, device, indexer.now()),
            ).fetchone()["id"]
        if disk := usb_svc.disk_of(serial, android_svc.adb_devices()):
            _n, s = usb_svc.collect_disk(disk, dest, st)
        elif ios_svc.is_ios(serial):
            _n, s = ios_svc.collect_ios(serial, dest, st, sess_id)
        else:
            _n, s, arc_path = android_svc.collect_android(serial, case, dest, st)
            if arc_path is not None:
                arc_size = arc_path.stat().st_size
                with get_conn() as c:
                    c.execute(
                        "INSERT INTO packages(case_name, source, name, size, sha256, status, error, log, created_at) "
                        "VALUES (%s, %s, %s, %s, '', 'done', NULL, %s, %s)",
                        (case, str(dest), arc_path.name, arc_size, f"Xong (stream): {arc_path.name} ({arc_size:,} bytes)", indexer.now()),
                    )
                    if sess_id is not None:
                        c.execute(
                            "UPDATE sessions SET status='done', bytes=%s, finished_at=%s WHERE id=%s",
                            (s, indexer.now(), sess_id),
                        )
                st.update(
                    stage="imaged", phase=None, running=False, done=True, pct=100,
                    image_sha256="", image_name=arc_path.name,
                    log=f"Đã đóng image: {arc_path.name} ({arc_size:,} bytes)",
                )
                return

        st.update(phase="package", pct=0, log="Đang đóng gói image (.tar)…")

        def pkg_progress(done, total):
            pct = min(100, round(100 * done / total))
            if pct != st.get("pct"):
                st.update(pct=pct, log=f"Đang đóng gói image: {done / 2**30:.1f} / {total / 2**30:.1f} GB · {pct}%")

        row_id, arc, _man = packaging.create_package(case, dest, PACKAGES, pkg_progress)
        with get_conn() as c:
            pkg = c.execute("SELECT sha256, name FROM packages WHERE id=%s", (row_id,)).fetchone()
            if sess_id is not None:
                c.execute(
                    "UPDATE sessions SET status='done', bytes=%s, finished_at=%s WHERE id=%s",
                    (s, indexer.now(), sess_id),
                )
        st.update(
            stage="imaged", phase=None, running=False, done=True, pct=100,
            image_sha256=(pkg["sha256"] if pkg else None),
            image_name=(pkg["name"] if pkg else None),
            log=f"Đã đóng image: {arc.name} ({arc.stat().st_size:,} bytes)",
        )
    except Exception as e:  # noqa: BLE001
        msg = dev_common.short_err(str(e))
        st.update(running=False, phase=None, stage="new", error=msg, log=f"Lỗi: {msg[:200]}")
        if sess_id is not None:
            with get_conn() as c:
                c.execute(
                    "UPDATE sessions SET status='error', error=%s, finished_at=%s WHERE id=%s",
                    (str(e)[:200], indexer.now(), sess_id),
                )


def extract_worker(case: str, device: str, dest: Path) -> None:
    """TRÍCH XUẤT: lập chỉ mục dữ liệu đã kéo về -> thành bằng chứng xem được."""
    st = dev_common.dev_state(case, device)
    st.update(running=True, stage="extracting", phase="index", files=0, pct=0, done=False, error=None,
              log="Đang trích xuất & lập chỉ mục…")
    try:
        def progress(done, total):
            st.update(files=done, total_files=total, pct=round(100 * done / total) if total else 0,
                      log=f"Đang trích xuất {done:,}/{total:,} tệp…")

        if (dest / "_ios_backup").is_dir():
            st.update(log="Đang dựng lại tên tệp iPhone từ Manifest.db…")
            ios_svc.reconstruct_files(dest, case, device)
            st.update(log="Đang đọc tin nhắn Zalo, iMessage, WhatsApp…")
            ios_svc.export_chats(dest)
            with get_conn() as c:
                c.execute("DELETE FROM files WHERE path LIKE %s", (f"{dest}/_ios_backup/%",))
        elif (dest / "_root_data").is_dir():
            try:
                ios_svc.export_messenger(dest)
            except Exception as e:  # noqa: BLE001
                print(f"export_messenger lỗi: {e}")
        if str(dest) in dev_common.REIMAGED:
            dev_common.REIMAGED.discard(str(dest))
            with get_conn() as c:
                for d in ("_ios_files", "_chat", "_records"):
                    c.execute("DELETE FROM files WHERE path LIKE %s", (f"{dest}/{d}/%",))
        try:
            records_svc.export_records(dest)
        except Exception as e:  # noqa: BLE001
            print(f"export_records lỗi: {e}")
        indexer.scan(str(dest), str(DATA), progress, case, device, ai=False)
        st.update(stage="done", phase=None, running=False, done=True, pct=100, log="Đã trích xuất xong; AI phân tích chạy nền")
        ai_wake.set()
    except Exception as e:  # noqa: BLE001
        st.update(running=False, phase=None, stage="error", error=str(e)[:300], log=f"Lỗi trích xuất: {str(e)[:200]}")


def acquire_then_extract(serial: str, case: str, device: str, dest: Path) -> None:
    acquire_worker(serial, case, device, dest)
    if dev_common.dev_state(case, device)["stage"] == "imaged":
        extract_worker(case, device, dest)


def ai_loop() -> None:
    while True:
        ai_wake.wait(600)
        ai_wake.clear()
        try:
            with get_conn() as c:
                retrieval.embed_pending(c)
                queue = indexer.ai_queue(c)
            while queue:
                case, device = queue[0]
                st = dev_common.dev_state(case, device)

                def progress(done, total, st=st):
                    st.update(phase="ai", pct=round(100 * done / total) if total else 100,
                              log=f"AI đang phân tích {done:,}/{total:,} tệp (ảnh, ghi âm, video, tài liệu scan)…")

                st.update(phase="ai", pct=0, log="AI bắt đầu phân tích…")
                if not indexer.ai_pass(str(DATA), case, device, progress):
                    break
                st.update(phase=None, pct=100, log="AI phân tích xong")
                with get_conn() as c:
                    retrieval.embed_pending(c)
                    queue = indexer.ai_queue(c)
        except Exception as e:  # noqa: BLE001
            print(f"AI nền lỗi: {type(e).__name__}: {e}")
