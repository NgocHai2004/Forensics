"""Đồng bộ vụ án sang module Forensic của CDS: vụ án -> hồ sơ, thiết bị -> nguồn, mỗi tệp gửi theo khúc (gửi tiếp được)."""
import hashlib
import json
import re
import tarfile
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from data_pipeline.etl import indexer

from ..core.config import CDS_PART, CDS_PASS, CDS_URL, CDS_USER, DATA, PACKAGES, UPLOADS
from ..core.db import get_conn
from .common import safe_name

sync_wake = threading.Event()
F = "/api/cds/forensic"
OUTBOX = DATA / "cds_outbox"  # ngoài uploads/ để indexer không lập chỉ mục gói tạm
WORKERS = 4


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_CDS_HTTP = urllib.request.build_opener(_NoRedirect)


class CdsError(RuntimeError):
    def __init__(self, code: int, body: str):
        super().__init__(f"CDS {code}: {body[:200]}")
        self.code, self.body = code, body


class _Cds:
    def __init__(self):
        self.cookie = ""

    def login(self):
        r = urllib.request.Request(
            CDS_URL + "/api/auth/login",
            method="POST",
            headers={"Content-Type": "application/json"},
            data=json.dumps({"username": CDS_USER, "password": CDS_PASS}).encode(),
        )
        with _CDS_HTTP.open(r, timeout=30) as resp:
            m = re.search(r"cds_session=[^;]+", " ".join(resp.headers.get_all("Set-Cookie") or []))
        if not m:
            raise RuntimeError("CDS không trả cookie đăng nhập")
        self.cookie = m.group(0)

    def req(self, method, path, body=None, headers=None, retry=True):
        headers = dict(headers or {})
        if isinstance(body, dict):
            body = json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
        r = urllib.request.Request(CDS_URL + path, data=body, method=method, headers={"Cookie": self.cookie, **headers})
        try:
            with _CDS_HTTP.open(r, timeout=300) as resp:
                return json.loads(resp.read() or b"{}")
        except urllib.error.HTTPError as e:
            if e.code in (307, 401) and retry:
                self.login()
                return self.req(method, path, body, headers, False)
            if e.code in (502, 503, 504) and retry:
                time.sleep(3)
                return self.req(method, path, body, headers, False)
            raise CdsError(e.code, e.read()[:500].decode("utf-8", "replace")) from None
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            if retry:
                for wait_s in (3, 6, 12):
                    time.sleep(wait_s)
                    try:
                        with _CDS_HTTP.open(r, timeout=300) as resp:
                            return json.loads(resp.read() or b"{}")
                    except (urllib.error.URLError, TimeoutError, OSError):
                        continue
            raise


def _case_id(cds: _Cds, case: str) -> str:
    # Mã cố định theo tên vụ án -> lần sau tìm lại đúng hồ sơ (tên tiếng Việt không dùng làm mã được)
    code = "MF-" + hashlib.sha1(case.encode()).hexdigest()[:10].upper()
    for c in cds.req("GET", f"{F}/cases").get("cases", []):
        if c.get("code") == code or str(c.get("code", "")).startswith(code + "-"):
            return c["id"]
    # Mã hồ sơ duy nhất kể cả hồ sơ đã xoá trên CDS -> xoá rồi đồng bộ lại thì thêm hậu tố -2, -3…
    for n in range(1, 50):
        body = {"code": code if n == 1 else f"{code}-{n}", "name": case, "description": "Đồng bộ từ hệ thống trích xuất Mobile Forensic"}
        try:
            return cds.req("POST", f"{F}/cases", body)["case"]["id"]
        except CdsError as e:
            if e.code != 409:
                raise
    raise RuntimeError("không tạo được mã hồ sơ CDS")


def _source_id(cds: _Cds, case_id: str, device: str, base: Path) -> str:
    for s in cds.req("GET", f"{F}/cases/{case_id}/sources").get("sources", []):
        if s.get("name") == device:
            return s["id"]
    kind = (
        "ios" if (base / "_ios_files").is_dir()
        else "android" if (base / "_aqf").is_dir() or (base / "sdcard").is_dir()
        else "usb_sdcard" if (base / "_disk_files").is_dir()
        else "other"
    )
    body = {"name": device, "deviceType": kind, "extractionTool": "Mobile Forensic"}
    return cds.req("POST", f"{F}/cases/{case_id}/sources", body)["source"]["id"]


def _sync_files(row: dict, base: Path) -> list[Path]:
    if ids := row.get("file_ids"):
        with get_conn() as c:
            rows = c.execute(
                "SELECT path FROM files WHERE id = ANY(%s) AND collection = %s AND device = %s",
                (ids, row["case_name"], row["device"]),
            ).fetchall()
        files = [Path(r["path"]) for r in rows]
    else:
        has_ios_files = (base / "_ios_files").is_dir()
        files = sorted(
            p for p in base.rglob("*")
            if p.is_file() and not p.is_symlink() and not _junk(p, base)
            and not (has_ios_files and "_ios_backup" in p.relative_to(base).parts)
        )
    with get_conn() as c:
        pkg = c.execute(
            "SELECT name FROM packages WHERE case_name=%s AND source=%s AND status IN ('done','verified') ORDER BY id DESC LIMIT 1",
            (row["case_name"], str(base)),
        ).fetchone()
    if pkg:
        arc = PACKAGES / pkg["name"]
        if arc.is_file():
            files.append(arc)
        man = PACKAGES / f"{pkg['name'].removesuffix('.tar.gz').removesuffix('.tar')}.manifest.json"
        if man.is_file():
            files.append(man)
    return files


# Không gửi sang CDS (vẫn giữ nguyên trên máy trích): bộ đệm/icon app hệ thống, dữ liệu game, tệp cài đặt, tệp cấu hình rác.
# Dữ liệu app chat/mạng xã hội (Zalo, Telegram, Messenger…) KHÔNG khớp nên vẫn gửi.
_JUNK_DIR = re.compile(
    r"/Android/obb/|/Android/(?:data|media)/(?:com\.(?:heytap|coloros|oppo|realme|oplus|android|miui|xiaomi|samsung\.android|sec\.android)"
    r"|com\.google\.android\.(?:gms|gsf|webview|tts|inputmethod))[^/]*/"
)
_JUNK_EXT = {".apk", ".apks", ".xapk", ".obb", ".nomedia", ".cfg-v5", ".dog3", ".mmap2", ".xlog", ".odex", ".vdex", ".so"}


def _junk(p: Path, base: Path) -> bool:
    return p.stat().st_size == 0


def _send(cds: _Cds, ingest: str, p: Path, rel: str, on_progress=None) -> dict | None:
    """Gửi một tệp theo khúc; đứt giữa chừng thì CDS trả offset đang có và gửi tiếp từ đó."""
    size = p.stat().st_size
    up = cds.req("POST", f"{F}/uploads", {"ingestId": ingest, "relPath": rel, "size": size})
    if up.get("alreadyDone"):
        return None
    uid, off = up["id"], up["offset"]
    with p.open("rb") as f:
        for _ in range(size // CDS_PART + 10):
            f.seek(off)
            chunk = f.read(min(CDS_PART, size - off))
            hdr = {"Upload-Offset": str(off), "Content-Type": "application/offset+octet-stream"}
            try:
                r = cds.req("PATCH", f"{F}/uploads/{uid}", chunk, hdr)
            except CdsError as e:
                if e.code != 409 or '"offset"' not in e.body:
                    raise
                off = json.loads(e.body)["offset"]
                continue
            if r.get("done"):
                if on_progress:
                    on_progress(size, size)
                return r
            off = r["offset"]
            if on_progress:
                on_progress(off, size)
    raise RuntimeError("gửi khúc lặp quá nhiều lần")


def sync_send(row: dict) -> None:
    case, device, sid = row["case_name"], row["device"], row["id"]
    base = UPLOADS / case / device
    cds = _Cds()
    cds.login()
    case_id = _case_id(cds, case)
    src = _source_id(cds, case_id, device, base)
    paths = _sync_files(row, base)
    prog = {"total": len(paths), "sent": 0, "failed": 0}
    errs: list[str] = []
    lock = threading.Lock()
    last = [0.0]

    def flush(force=False):
        if force or time.time() - last[0] > 2:
            last[0] = time.time()
            with get_conn() as c:
                c.execute("UPDATE syncs SET total=%s, sent=%s, failed=%s WHERE id=%s", (prog["total"], prog["sent"], prog["failed"], sid))

    def fail(p: Path, e: Exception):
        with lock:
            prog["failed"] += 1
            errs.append(f"{p.name}: {e}")
        flush()

    with get_conn() as c:
        c.execute("UPDATE syncs SET status='sending', total=%s, sent=0, failed=0 WHERE id=%s", (prog["total"], sid))
        done = {r["path"]: r["sha256"] for r in c.execute(
            "SELECT path, sha256 FROM cds_docs WHERE case_name=%s AND device=%s AND cds_folder=%s", (case, device, src),
        ).fetchall()}

    # Bước 1: băm SHA-256, bỏ qua tệp đã có trên CDS mà nội dung không đổi
    todo: list[tuple[Path, str]] = []

    def check(p: Path):
        try:
            st = p.stat()
            sha = f"{st.st_size}:{int(st.st_mtime_ns)}"
        except OSError as e:
            return fail(p, e)
        with lock:
            if done.get(str(p)) == sha:
                prog["sent"] += 1
            else:
                todo.append((p, sha))
        flush()

    with ThreadPoolExecutor(WORKERS) as ex:
        list(ex.map(check, paths))

    audit_extra = ""
    # Bước 2: một lượt nạp cho cả lần đồng bộ; khởi động lại giữa chừng thì dùng lại lượt nạp còn mở (cds_folder)
    if todo:
        ingest = row.get("cds_folder")
        running = {i["id"] for i in cds.req("GET", f"{F}/sources/{src}/ingests").get("ingests", []) if i.get("status") == "running"}
        if ingest not in running:
            ingest = cds.req("POST", f"{F}/sources/{src}/ingests", {"method": "upload"})["ingest"]["id"]
            with get_conn() as c:
                c.execute("UPDATE syncs SET cds_folder=%s WHERE id=%s", (ingest, sid))

        # Gói mọi tệp cần gửi vào một .tar không nén (CDS tự giải nén): 1 phiên upload thay vì hàng nghìn.
        # tarfile ghi theo stat của tệp -> dựng lại ra đúng từng byte, nên đứt giữa chừng vẫn gửi tiếp được.
        OUTBOX.mkdir(parents=True, exist_ok=True)
        tar_p = OUTBOX / f"{sid}_{safe_name(device)}.tar"
        already_sent = prog["sent"]
        todo_n = len(todo)
        try:
            with tarfile.open(tar_p, "w", format=tarfile.PAX_FORMAT) as tar:
                for idx, (p, _) in enumerate(todo, 1):
                    tar.add(p, arcname=f'_packages/{p.name}' if p.is_relative_to(PACKAGES) else (p.relative_to(base).as_posix() if p.is_relative_to(base) else p.name), recursive=False)
                    if idx % 200 == 0 or idx == todo_n:
                        prog["sent"] = already_sent + int(todo_n * 0.4 * idx / max(1, todo_n))
                        flush()

            def _up_prog(off_b: int, total_b: int):
                if total_b > 0:
                    prog["sent"] = already_sent + int(todo_n * (0.4 + 0.6 * min(1.0, off_b / total_b)))
                    flush(True)

            r = _send(cds, ingest, tar_p, tar_p.name, on_progress=_up_prog) or {}
            tar_sha = r.get("sha256") or "" 
        finally:
            tar_p.unlink(missing_ok=True)
        cds.req("POST", f"{F}/ingests/{ingest}")
        with get_conn() as c:
            for p, sha in todo:
                c.execute(
                    "INSERT INTO cds_docs(path, case_name, device, sha256, cds_doc_id, cds_folder, sent_at) "
                    "VALUES (%s, %s, %s, %s, %s, %s, %s) ON CONFLICT (path) DO UPDATE SET case_name=EXCLUDED.case_name, "
                    "device=EXCLUDED.device, sha256=EXCLUDED.sha256, cds_doc_id=EXCLUDED.cds_doc_id, "
                    "cds_folder=EXCLUDED.cds_folder, sent_at=EXCLUDED.sent_at",
                    (str(p), case, device, sha, str(r.get("fileId") or ""), src, indexer.now()),
                )
        prog["sent"] = already_sent + len(todo)
        audit_extra = f", gói {tar_p.name}"

    err = "; ".join(errs[:5]) + (f" … (+{len(errs) - 5} lỗi)" if len(errs) > 5 else "")
    with get_conn() as c:
        c.execute(
            "UPDATE syncs SET total=%s, sent=%s, failed=%s, status=%s, error=%s, finished_at=%s WHERE id=%s",
            (prog["total"], prog["sent"], prog["failed"], "error" if prog["failed"] else "done", err or None, indexer.now(), sid),
        )
        c.execute(
            "INSERT INTO audit_log(created_at, action, target, detail) VALUES (%s, %s, %s, %s)",
            (indexer.now(), "sync.send", f"{case}/{device}",
             f"CDS Forensic hồ sơ {case_id} nguồn {src}: {prog['sent']}/{prog['total']} tệp, lỗi {prog['failed']}{audit_extra}"),
        )


def sync_loop() -> None:
    with get_conn() as c:
        c.execute("UPDATE syncs SET status='pending' WHERE status='sending'")
    while True:
        sync_wake.wait(60)
        sync_wake.clear()
        if not (CDS_URL and CDS_USER):
            continue
        while True:
            with get_conn() as c:
                row = c.execute(
                    "UPDATE syncs SET status='sending' WHERE id = ("
                    "  SELECT id FROM syncs WHERE status='pending' ORDER BY id ASC LIMIT 1 FOR UPDATE SKIP LOCKED"
                    ") RETURNING *"
                ).fetchone()
            if not row:
                break
            try:
                sync_send(dict(row))
            except Exception as e:  # noqa: BLE001
                with get_conn() as c:
                    c.execute(
                        "UPDATE syncs SET status='error', error=%s, finished_at=%s WHERE id=%s",
                        (f"{e}"[:300], indexer.now(), row["id"]),
                    )
