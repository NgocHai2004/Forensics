"""Hàng đợi điều phối 10 Simulator Android chạy song song (Worker Pool)."""
from __future__ import annotations

import queue
import threading
import time
import uuid
from datetime import datetime
from pathlib import Path

from ..core.config import UPLOADS
from . import android as android_svc
from . import acquisition, screen_agent

MAX_SLOTS = 10
DEFAULT_SERIALS = [f"127.0.0.1:{5555 + i}" for i in range(MAX_SLOTS)]
OLLAMA_SEM = threading.Semaphore(4)

_lock = threading.Lock()
_job_q: queue.Queue[str] = queue.Queue()
_jobs: dict[str, dict] = {}
_slots: dict[str, dict] = {
    s: {"slot": i + 1, "serial": s, "busy": False, "online": False, "job_id": None, "app": None}
    for i, s in enumerate(DEFAULT_SERIALS)
}
_workers_started = False
_stop_event = threading.Event()


def _now_iso() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def _probe_adb_online() -> set[str]:
    try:
        out = android_svc._adb(["devices"], timeout=5)
        online = set()
        for ln in out.splitlines()[1:]:
            parts = ln.strip().split()
            if len(parts) >= 2 and parts[1] == "device":
                online.add(parts[0])
        return online
    except Exception:
        return set()


def _run_job_on_serial(serial: str, job: dict) -> tuple[int, str | None]:
    """Chạy 1 tác vụ screen_agent độc lập trên simulator `serial` (không đụng _state toàn cục)."""
    case = job["case"]
    device = job.get("device") or f"sim-{serial.split(':')[-1]}"
    app_pkg = job.get("app_pkg") or ""
    direction = job.get("direction") or "up"
    max_steps = int(job.get("max_steps") or 20)
    dest = UPLOADS / case / device / "_screen"
    dest.mkdir(parents=True, exist_ok=True)

    captured: list[str] = []
    seen: set[str] = set()

    if app_pkg:
        screen_agent._launch_app(serial, app_pkg)
        time.sleep(2.0)

    w, h = screen_agent._wm_size(serial)
    x = w // 2
    y_top, y_bot = int(h * 0.28), int(h * 0.78)
    prev_sig: tuple[str, ...] = ()
    same_count = 0

    for _step in range(1, max_steps + 1):
        if _stop_event.is_set() or job.get("cancel"):
            break
        xml_text = screen_agent._dump_ui_xml(serial)
        items = screen_agent._extract_lines(xml_text)
        sig = tuple(v for _, v in items)
        ts = _now_iso()
        for pkg, val in items:
            key = f"{pkg}|{val}"
            if key not in seen:
                seen.add(key)
                captured.append(f"{ts} | {pkg} | {val}")
        if sig and sig == prev_sig:
            same_count += 1
            if same_count >= 2:
                break
        else:
            same_count = 0
        prev_sig = sig
        if direction == "down":
            android_svc.adb_shell(serial, f"input swipe {x} {y_top} {x} {y_bot} 350", 10)
        else:
            android_svc.adb_shell(serial, f"input swipe {x} {y_bot} {x} {y_top} 350", 10)
        time.sleep(1.0)

    out_file: str | None = None
    if captured:
        name = (app_pkg.split(".")[-1] if app_pkg else "screen").lower()
        screen_agent._save_screen_output(dest, name, captured)
        out_file = str(dest / f"man_hinh_{name}.txt")
        if case and device:
            try:
                acquisition.start_scan(str(dest), case, device=device)
            except Exception:
                pass

    android_svc.adb_shell(serial, "input keyevent KEYCODE_HOME", 10)
    return len(captured), out_file


def _worker_loop(serial: str) -> None:
    while True:
        try:
            job_id = _job_q.get(timeout=1.0)
        except queue.Empty:
            continue

        with _lock:
            job = _jobs.get(job_id)
            if not job or job.get("cancel") or _stop_event.is_set():
                if job and job["status"] == "queued":
                    job["status"] = "cancelled"
                _job_q.task_done()
                continue
            job["status"] = "running"
            job["serial"] = serial
            job["slot"] = _slots[serial]["slot"]
            job["started_at"] = _now_iso()
            _slots[serial].update(busy=True, job_id=job_id, app=job.get("app_pkg") or "current")

        t0 = time.monotonic()
        try:
            # Đảm bảo ADB kết nối tới simulator trước khi chạy
            android_svc._adb(["connect", serial], timeout=5)
            lines_cnt, out_file = _run_job_on_serial(serial, job)
            with _lock:
                job["status"] = "done"
                job["lines"] = lines_cnt
                job["out_file"] = out_file
        except Exception as exc:
            with _lock:
                job["status"] = "error"
                job["error"] = str(exc)[:300]
        finally:
            with _lock:
                job["finished_at"] = _now_iso()
                job["elapsed_s"] = round(time.monotonic() - t0, 2)
                _slots[serial].update(busy=False, job_id=None, app=None)
            _job_q.task_done()


def ensure_workers() -> None:
    global _workers_started
    with _lock:
        if _workers_started:
            return
        for s in DEFAULT_SERIALS:
            threading.Thread(target=_worker_loop, args=(s,), daemon=True, name=f"sim-{s.split(':')[-1]}").start()
        _workers_started = True


def enqueue(items: list[dict]) -> dict:
    _stop_event.clear()
    ensure_workers()
    added: list[str] = []
    with _lock:
        for it in items:
            jid = uuid.uuid4().hex[:10]
            _jobs[jid] = {
                "id": jid,
                "case": it.get("case") or "default",
                "device": it.get("device") or "",
                "app_pkg": it.get("app_pkg") or "",
                "direction": it.get("direction") or "up",
                "max_steps": int(it.get("max_steps") or 20),
                "status": "queued",
                "slot": None,
                "serial": None,
                "lines": 0,
                "error": None,
                "out_file": None,
                "created_at": _now_iso(),
                "started_at": None,
                "finished_at": None,
                "elapsed_s": None,
            }
            _job_q.put(jid)
            added.append(jid)
    return {"enqueued": len(added), "job_ids": added[:20]}


def stop_all() -> dict:
    _stop_event.set()
    with _lock:
        cancelled = 0
        for j in _jobs.values():
            if j["status"] == "queued":
                j["cancel"] = True
                j["status"] = "cancelled"
                cancelled += 1
            elif j["status"] == "running":
                j["cancel"] = True
    return {"stopped": True, "cancelled_queued": cancelled}


def clear_finished() -> dict:
    with _lock:
        drop = [jid for jid, j in _jobs.items() if j["status"] in ("done", "error", "cancelled")]
        for jid in drop:
            del _jobs[jid]
    return {"cleared": len(drop)}


def status() -> dict:
    online = _probe_adb_online()
    with _lock:
        slots = []
        for s in DEFAULT_SERIALS:
            sl = dict(_slots[s])
            sl["online"] = s in online
            slots.append(sl)
        counts = {"queued": 0, "running": 0, "done": 0, "error": 0, "cancelled": 0}
        for j in _jobs.values():
            st = j["status"]
            counts[st] = counts.get(st, 0) + 1
        recent = list(_jobs.values())[-50:]
    return {
        "max_slots": MAX_SLOTS,
        "online_simulators": sum(1 for sl in slots if sl["online"]),
        "slots": slots,
        "counts": counts,
        "total": len(_jobs),
        "jobs": recent,
    }
