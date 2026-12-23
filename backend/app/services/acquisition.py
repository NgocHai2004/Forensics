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
from . import packaging, parsers, usb as usb_svc

from collections import deque

scan_lock = threading.Lock()
current_thread: threading.Thread | None = None
_scan_queue: deque[tuple[str, str | None, str | None]] = deque()
ai_wake = threading.Event()


def is_scan_running() -> bool:
    return bool(current_thread and current_thread.is_alive())


def _scan_loop() -> None:
    while True:
        with scan_lock:
            if not _scan_queue:
                return
            folder_s, col, dev = _scan_queue.popleft()
        try:
            indexer.scan(folder_s, str(DATA), None, col, dev)
        except Exception as exc:  # noqa: BLE001
            print(f"scan_loop lỗi ({folder_s}): {exc}")


def start_scan(folder, collection, busy_msg: str = "đang index, thử lại sau", device=None) -> dict:
    global current_thread
    job = (str(folder), collection, device)
    with scan_lock:
        if job not in _scan_queue:
            _scan_queue.append(job)
        if current_thread and current_thread.is_alive():
            return {"status": "queued", "folder": str(folder), "position": len(_scan_queue)}
        current_thread = threading.Thread(target=_scan_loop, daemon=True)
        current_thread.start()
    return {"status": "started", "folder": str(folder)}


def _event(action: str, case: str, device: str, detail: str = "") -> None:
    """Sự kiện cho chuông thông báo (giao diện đọc audit_log, nên mọi trang/mọi máy đều thấy)."""
    try:
        with get_conn() as c:
            c.execute(
                "INSERT INTO audit_log(created_at, action, target, detail) VALUES (%s, %s, %s, %s)",
                (indexer.now(), action, f"{case}/{device}", detail or ""),
            )
    except Exception as e:  # noqa: BLE001
        print(f"audit {action} lỗi: {e}")


def select_source(serial):
    """Resolve one explicit device before claiming a job."""
    import subprocess

    if not serial:
        raise HTTPException(400, "Chọn thiết bị có số sê-ri trước khi thu thập")
    adb = android_svc.adb_devices()
    devices = [d for d in usb_svc.list_usb_devices(adb)["items"] if d["serial"] == serial]
    if len(devices) > 1:
        raise HTTPException(409, "Trùng số sê-ri, kiểm tra lại kết nối")
    item = devices[0] if devices else {}
    if item.get("type") == "hdd":
        if not item.get("block") or not item.get("size"):
            raise HTTPException(400, "Khe chưa có thẻ nhớ")
        return "disk", item
    if item.get("ios") or (not item and ios_svc.is_ios(serial)):
        try:
            result = subprocess.run(
                ["idevicepair", "-u", ios_svc.udid_for(serial), "validate"], capture_output=True, timeout=12
            )
        except (OSError, subprocess.SubprocessError) as exc:
            raise HTTPException(503, "Không kiểm tra được kết nối iOS") from exc
        if result.returncode:
            raise HTTPException(400, "Mở khóa iPhone/iPad và xác nhận tin cậy máy tính")
        return "ios", None
    if reason := android_svc.adb_ready(serial):
        raise HTTPException(400, reason)
    return "adb", None


def acquire_worker(serial: str, case: str, device: str, dest: Path, method: str, acq_mode: str = "logical", backup_password: str = "", loader_path: str = "", app_pkg: str = "", max_steps: int = 40, incremental: bool = False) -> None:
    """ĐÓNG IMAGE: kéo dữ liệu thô + thu thập hệ thống, rồi đóng gói tar + manifest SHA256."""
    st = dev_common.dev_state(case, device)
    st.update(
        running=True,
        serial=serial,
        stage="imaging",
        phase="count",
        files=0,
        total_files=0,
        bytes=0,
        total_bytes=0,
        pct=0,
        done=False,
        error=None,
        log="Đang đếm dữ liệu trên máy…",
    )
    sess_id = None
    try:
        dest.mkdir(parents=True, exist_ok=True)
        with get_conn() as c:
            sess_id = c.execute(
                "INSERT INTO sessions(case_name, device, operator, started_at, finished_at, files, bytes, status, error, backup_password, backup_encryption) "
                "VALUES (%s, %s, NULL, %s, NULL, 0, 0, 'running', NULL, %s, %s) RETURNING id",
                (case, device, indexer.now(), backup_password or None, "on" if backup_password else None),
            ).fetchone()["id"]
        if acq_mode in ("edl", "mtk", "heimdall", "fastboot") or (acq_mode == "physical" and method != "ios"):
            pmode = "edl" if acq_mode == "physical" else acq_mode
            from . import physical_ffs
            res = physical_ffs.acquire_physical(pmode, dest, loader_path=loader_path)
            if not res.get("ok"):
                raise RuntimeError(res.get("error") or res.get("stderr") or f"Lỗi {acq_mode}")
            _n, s = 1, Path(res["output"]).stat().st_size if res.get("output") else 0
            # nối FFS -> carving: raw image thiếu filesystem -> photorec lấy lại file đã mất
            _img = res.get("output")
            if _img and Path(_img).is_file():
                from . import carving
                try:
                    _c, _ = carving.photorec_carve(Path(_img), dest)
                    if _c:
                        _n += _c
                        st.update(log=f"Đã carving +{_c} file từ image {pmode} — sẵn sàng xem và đóng gói")
                except Exception:  # noqa: BLE001 - carving fail không giết acquisition
                    pass
        else:
            current, disk = select_source(serial)
            if current != method:
                raise RuntimeError("Kết nối thiết bị đã thay đổi")
            if disk:
                if acq_mode == "block_raw":
                    from . import block_acquire
                    _n, s = block_acquire.collect_disk_block_raw(disk, dest, st)
                else:
                    _n, s = usb_svc.collect_disk(disk, dest, st)
            elif method == "ios":
                if acq_mode in ("ffs", "physical"):
                    _n, s = ios_svc.collect_ios_ffs(serial, dest, st)
                else:
                    _n, s = ios_svc.collect_ios(serial, dest, st, sess_id, incremental=incremental)
            else:
                _n, s, _arc_path = android_svc.collect_android(serial, case, dest, st, acq_mode=acq_mode, app_pkg=app_pkg, max_steps=max_steps, incremental=incremental)
        with get_conn() as c:
            if sess_id is not None:
                c.execute(
                    "UPDATE sessions SET status='done', bytes=%s, finished_at=%s WHERE id=%s",
                    (s, indexer.now(), sess_id),
                )
        st.update(
            stage="imaged",
            phase=None,
            running=True,
            done=False,
            pct=100,
            log="Đã kéo xong dữ liệu — sẵn sàng xem & đóng gói",
        )
    except Exception as e:  # noqa: BLE001
        msg = dev_common.short_err(str(e))
        # chỉ có _ios_info.txt (thông tin máy) thì chưa thu được dữ liệu gì -> không coi là "thu dở"
        has_data = dest.is_dir() and any(f.is_file() and f.name != "_ios_info.txt" for f in dest.rglob("*"))
        st.update(
            running=has_data,
            phase=None,
            stage="partial" if has_data else "new",
            error=msg,
            log=f"Thu dở ({msg[:120]}) — đang lập chỉ mục dữ liệu đã kéo…"
            if has_data
            else f"Lỗi: {msg[:200]}",
        )
        if not has_data:  # có dữ liệu thì trích xuất phần đã kéo sẽ báo "thu dở"
            _event("acq.error", case, device, msg[:200])
        if sess_id is not None:
            with get_conn() as c:
                c.execute(
                    "UPDATE sessions SET status='error', error=%s, finished_at=%s WHERE id=%s",
                    (str(e)[:200], indexer.now(), sess_id),
                )


def extract_worker(case: str, device: str, dest: Path, partial_acq: bool = False) -> None:
    """TRÍCH XUẤT: lập chỉ mục dữ liệu đã kéo về -> thành bằng chứng xem được."""
    st = dev_common.dev_state(case, device)
    partial_err = st.get("error") if partial_acq else None
    st.update(
        running=True,
        stage="extracting",
        phase="index",
        files=0,
        pct=0,
        done=False,
        error=partial_err,
        log="Đang lập chỉ mục dữ liệu thu dở…" if partial_acq else "Đang trích xuất & lập chỉ mục…",
    )
    try:

        def progress(done, total):
            st.update(
                files=done,
                total_files=total,
                pct=round(100 * done / total) if total else 0,
                log=f"Đang trích xuất {done:,}/{total:,} tệp…",
            )

        if (dest / "_ios_backup").is_dir():
            st.update(log="Đang dựng lại tên tệp iPhone từ dữ liệu backup…")
            ios_svc.reconstruct_files(dest, case, device)
            with get_conn() as c:
                c.execute("DELETE FROM files WHERE path LIKE %s", (f"{dest}/_ios_backup/%",))
                if (dest / "_ios_files").is_dir():
                    c.execute("DELETE FROM files WHERE path LIKE %s", (f"{dest}/_ios_partial/%",))
        if str(dest) in dev_common.REIMAGED:
            dev_common.REIMAGED.discard(str(dest))
            with get_conn() as c:
                for d in ("_ios_files", "_chat", "_records"):
                    c.execute("DELETE FROM files WHERE path LIKE %s", (f"{dest}/{d}/%",))
        st.update(log="Đang phân tích ứng dụng và bản ghi…")
        detail, errors = parsers.summary(parsers.run(dest))
        _event("parser.partial" if errors else "parser.done", case, device, detail)
        if errors:
            partial_acq = True
            partial_err = " · ".join(filter(None, [partial_err, detail]))
        indexer.scan(str(dest), str(DATA), progress, case, device, ai=False)
        if partial_acq:
            with get_conn() as c:
                c.execute(
                    "UPDATE index_runs SET status='partial' WHERE id = (SELECT id FROM index_runs WHERE folder=%s ORDER BY id DESC LIMIT 1)",
                    (str(dest),),
                )
            st.update(
                stage="partial",
                phase=None,
                running=False,
                done=False,
                error=partial_err,
                log=partial_err or "Chưa thu thập đủ dữ liệu",
            )
            _event("acq.partial", case, device, (partial_err or "")[:200])
        else:
            st.update(
                stage="done",
                phase=None,
                running=False,
                done=True,
                pct=100,
                log="Đã trích xuất xong; AI phân tích chạy nền",
            )
            _event("acq.done", case, device)
            ai_wake.set()
        from . import cds_sync  # thu xong hoặc thu dở -> tự đồng bộ sang CDS ngay khi CDS online

        cds_sync.reconcile_now.set()
        cds_sync.sync_wake.set()
    except Exception as e:  # noqa: BLE001
        st.update(
            running=False,
            phase=None,
            stage="error",
            error=str(e)[:300],
            log=f"Lỗi trích xuất: {str(e)[:200]}",
        )
        _event("acq.error", case, device, str(e)[:200])


def acquire_then_extract(serial: str, case: str, device: str, dest: Path, method: str, acq_mode: str = "logical", backup_password: str = "", loader_path: str = "", app_pkg: str = "", max_steps: int = 40, incremental: bool = False) -> None:
    acquire_worker(serial, case, device, dest, method, acq_mode=acq_mode, backup_password=backup_password, loader_path=loader_path, app_pkg=app_pkg, max_steps=max_steps, incremental=incremental)
    st = dev_common.dev_state(case, device)
    cur_stage = st["stage"]
    if cur_stage in ("imaged", "partial"):
        acquisition_error = st.get("error")
        if not package_worker(case, device, dest, chained=True):
            return
        st["error"] = acquisition_error
        extract_worker(case, device, dest, partial_acq=(cur_stage == "partial"))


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
                    st.update(
                        phase="ai",
                        pct=round(100 * done / total) if total else 100,
                        log=f"AI đang phân tích {done:,}/{total:,} tệp (ảnh, ghi âm, video, tài liệu scan)…",
                    )

                st.update(phase="ai", pct=0, log="AI bắt đầu phân tích…")
                if not indexer.ai_pass(str(DATA), case, device, progress):
                    break
                st.update(phase=None, pct=100, log="AI phân tích xong")
                with get_conn() as c:
                    retrieval.embed_pending(c)
                    queue = indexer.ai_queue(c)
        except Exception as e:  # noqa: BLE001
            print(f"AI nền lỗi: {type(e).__name__}: {e}")


def package_worker(case: str, device: str, dest: Path, chained=False) -> bool:
    """ĐÓNG GÓI RIÊNG: nén dữ liệu đã thu thành .tar + manifest SHA-256."""
    st = dev_common.dev_state(case, device)
    prev_stage = st.get("stage") or "done"
    st.update(running=True, phase="package", pct=0, error=None, log="Đang đóng gói image (.tar + SHA-256)…")
    try:

        def pkg_progress(done, total):
            pct = min(100, round(100 * done / total)) if total else 0
            if pct != st.get("pct"):
                st.update(pct=pct, log=f"Đang đóng gói: {done / 2**30:.1f} / {total / 2**30:.1f} GB · {pct}%")

        def verifying():
            st.update(phase="verify", pct=0, log="Đang xác minh SHA-256 toàn gói và từng tệp…")

        row_id, arc, _man = packaging.create_package(case, dest, PACKAGES, pkg_progress, verifying)
        with get_conn() as c:
            pkg = c.execute("SELECT sha256, name FROM packages WHERE id=%s", (row_id,)).fetchone()
        st.update(
            stage=prev_stage,
            phase=None,
            running=chained,
            done=(prev_stage == "done"),
            pct=100,
            image_id=row_id,
            image_sha256=(pkg["sha256"] if pkg else None),
            image_name=(pkg["name"] if pkg else arc.name),
            log=f"Đã đóng gói: {arc.name} ({arc.stat().st_size:,} bytes)",
        )
        return True
    except Exception as e:  # noqa: BLE001
        st.update(
            stage="error" if chained else prev_stage,
            phase=None,
            running=False,
            done=False,
            error=dev_common.short_err(str(e)),
            log=f"Lỗi đóng gói: {dev_common.short_err(str(e))}",
        )
        return False


def acquire_custom_then_extract(case: str, device: str, dest: Path, kind: str, fn) -> None:
    """Chạy thu thập tuỳ chỉnh (Laptop SSH / Video stream) rồi đóng gói + trích xuất như luồng chính."""
    st = dev_common.dev_state(case, device)
    st.update(running=True, serial=kind, stage="imaging", phase="pull", files=0, total_files=0, bytes=0, total_bytes=0, pct=0, done=False, error=None, log=f"Bắt đầu thu thập {kind}…")
    sess_id = None
    try:
        dest.mkdir(parents=True, exist_ok=True)
        with get_conn() as c:
            sess_id = c.execute(
                "INSERT INTO sessions(case_name, device, operator, started_at, finished_at, files, bytes, status, error) "
                "VALUES (%s, %s, NULL, %s, NULL, 0, 0, 'running', NULL) RETURNING id",
                (case, device, indexer.now()),
            ).fetchone()["id"]
        n, s = fn(st)
        with get_conn() as c:
            if sess_id is not None:
                c.execute("UPDATE sessions SET finished_at=%s, files=%s, bytes=%s, status='ok' WHERE id=%s", (indexer.now(), n, s, sess_id))
            c.execute("UPDATE devices SET stage='imaged', files=%s, bytes=%s, error=NULL WHERE case_name=%s AND name=%s", (n, s, case, device))
        st.update(stage="imaged", files=n, total_files=n, bytes=s, pct=100, running=False)
        _event("acq.imaged", case, device, f"{kind} {n} tệp, {s} byte")
    except Exception as e:
        if sess_id is not None:
            with get_conn() as c:
                c.execute("UPDATE sessions SET finished_at=%s, status='error', error=%s WHERE id=%s", (indexer.now(), str(e)[:300], sess_id))
        with get_conn() as c:
            c.execute("UPDATE devices SET stage='error', error=%s WHERE case_name=%s AND name=%s", (str(e)[:300], case, device))
        st.update(running=False, phase=None, stage="error", error=str(e)[:300], log=f"Lỗi thu thập {kind}: {str(e)[:200]}")
        _event("acq.error", case, device, str(e)[:200])
        return

    if package_worker(case, device, dest, chained=True):
        extract_worker(case, device, dest, partial_acq=False)
