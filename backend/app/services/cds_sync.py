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

from ..core.config import CDS_PART, CDS_PASS, CDS_SYNC_EVERY, CDS_URL, CDS_USER, DATA, PACKAGES, UPLOADS
from ..core.db import get_conn
from .common import safe_name

sync_wake = threading.Event()
reconcile_now = threading.Event()  # trích xuất xong -> đối chiếu ngay, không chờ hết chu kỳ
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
    with get_conn() as c:
        r = c.execute("SELECT cds_id FROM cases WHERE name=%s", (case,)).fetchone()
    cid = _find_case(cds, case, r and r["cds_id"])
    with get_conn() as c:
        c.execute("UPDATE cases SET cds_id=%s WHERE name=%s", (cid, case))
    cds.req("PATCH", f"{F}/cases/{cid}", {"name": case})  # vụ đổi tên trên .159 -> đổi tên hồ sơ cũ
    return cid


def _find_case(cds: _Cds, case: str, saved: str | None) -> str:
    # Mã cố định theo tên vụ án -> lần sau tìm lại đúng hồ sơ (tên tiếng Việt không dùng làm mã được)
    code = "MF-" + hashlib.sha1(case.encode()).hexdigest()[:10].upper()
    cases = cds.req("GET", f"{F}/cases").get("cases", [])
    if saved and any(c.get("id") == saved for c in cases):
        return saved
    for c in cases:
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


def _source_id(cds: _Cds, case_id: str, device: str, base: Path, case: str = "") -> str:
    with get_conn() as c:
        r = c.execute("SELECT cds_id FROM devices WHERE case_name=%s AND name=%s", (case, device)).fetchone()
    sid = _find_source(cds, case_id, device, base, r and r["cds_id"])
    with get_conn() as c:
        c.execute("UPDATE devices SET cds_id=%s WHERE case_name=%s AND name=%s", (sid, case, device))
    cds.req("PATCH", f"{F}/sources/{sid}", {"name": device})  # thiết bị đổi tên trên .159 -> đổi tên nguồn cũ
    return sid


def _find_source(cds: _Cds, case_id: str, device: str, base: Path, saved: str | None) -> str:
    # Bỏ qua nguồn đã gỡ trên CDS (status removed) -> đồng bộ lại thì tạo nguồn mới thay vì nạp vào nguồn đã gỡ
    live = [s for s in cds.req("GET", f"{F}/cases/{case_id}/sources").get("sources", []) if s.get("status") != "removed"]
    if saved and any(s["id"] == saved for s in live):
        return saved
    for s in live:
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


# ---- Thông tin (không phải tệp): vụ án, thông số máy, đối tượng. MF là nơi nhập -> ghi sang trường tương ứng của CDS.
# Chỉ gửi giá trị có thật (không xoá trường người dùng tự nhập trên CDS). Cần CDS có migration 015_mf_fields.
_DEV_KEYS = ("name", "model", "os", "patch", "build", "serial", "imei", "phone", "sim", "storage_free", "storage_total")


def _device_info(case: str, device: str, base: Path) -> dict:
    from .device_info import dev_info

    info = {k: v for k, v in (dev_info(base) or {}).items() if k in _DEV_KEYS and v not in (None, "")}
    with get_conn() as c:
        d = c.execute(
            "SELECT d.type, d.serial, d.note, s.name AS subject FROM devices d LEFT JOIN subjects s ON s.id = d.subject_id "
            "WHERE d.case_name=%s AND d.name=%s",
            (case, device),
        ).fetchone() or {}
    out: dict = {k: info[k] for k in ("os", "patch", "build", "imei", "phone", "sim", "storage_free", "storage_total") if k in info}
    if info.get("name"):
        out["model"] = info["name"] + (f" ({info['model']})" if info.get("model") else "")
    serial = info.get("serial") or d.get("serial")
    if serial:
        out["serial"] = serial
    if d.get("serial") and d["serial"] != serial:
        out["udid"] = d["serial"]  # iPhone: devices.serial là UDID, dev_info cho số serial phần cứng
    for k_out, k_in in (("owner", "subject"), ("note", "note"), ("mf_type", "type")):
        if d.get(k_in):
            out[k_out] = d[k_in]
    return out


def _case_meta(cds: _Cds, case_id: str, case: str) -> None:
    with get_conn() as c:
        r = c.execute("SELECT note, officer, place, seized_on FROM cases WHERE name=%s", (case,)).fetchone()
    if not r:
        return
    body = {k: v for k, v in {"officer": r["officer"], "seizedPlace": r["place"], "seizedOn": r["seized_on"], "notes": r["note"]}.items() if v}
    if body:
        cds.req("PATCH", f"{F}/cases/{case_id}", body)


def _subjects(cds: _Cds, case_id: str, case: str, sources: dict[str, str]) -> int:
    """Đối tượng .159 -> CDS: khớp theo mã đã lưu (đổi tên vẫn đúng người), rồi theo tên; tạo/cập nhật nhân thân.
    Thiết bị MF gắn đúng đối tượng như trên .159: gắn thêm, gỡ khỏi người cũ khi đổi chủ/bỏ gán."""
    with get_conn() as c:
        subs = c.execute("SELECT id, name, role, note, id_no, dob, phone, cds_id FROM subjects WHERE case_name=%s ORDER BY id", (case,)).fetchall()
        devs = c.execute("SELECT name, subject_id FROM devices WHERE case_name=%s", (case,)).fetchall()
    have = cds.req("GET", f"{F}/cases/{case_id}/subjects").get("items", [])
    by_id, by_label = {s["id"]: s for s in have}, {s["label"]: s for s in have}
    sub_cds: dict[int, str] = {}
    for s in subs:
        body = {"note": s["note"] or "", "role": s["role"] or "", "idNo": s["id_no"] or "", "dob": s["dob"] or "", "phone": s["phone"] or ""}
        cur = by_id.get(s["cds_id"]) or by_label.get(s["name"])
        if cur:
            cds.req("PATCH", f"{F}/cases/{case_id}/subjects/{cur['id']}", {"label": s["name"], **body})
            sid = cur["id"]
        else:
            sid = cds.req("POST", f"{F}/cases/{case_id}/subjects", {"label": s["name"], "kind": "person", **body})["id"]
        if sid != s["cds_id"]:
            with get_conn() as c:
                c.execute("UPDATE subjects SET cds_id=%s WHERE id=%s", (sid, s["id"]))
        sub_cds[s["id"]] = sid
    want = {sources[d["name"]]: sub_cds[d["subject_id"]] for d in devs if d["name"] in sources and d["subject_id"] in sub_cds}
    mf_src = set(sources.values())
    cur_owner: dict[str, str] = {}
    for s in have:
        for i in s.get("identifiers") or []:
            if i.get("type") != "source":
                continue
            if i["value"] in mf_src and want.get(i["value"]) != s["id"]:
                cds.req("DELETE", f"{F}/cases/{case_id}/subjects/{s['id']}/identifiers?type=source&value={i['value']}")
            else:
                cur_owner[i["value"]] = s["id"]
    for src, sid in want.items():
        if cur_owner.get(src) != sid:
            cds.req("POST", f"{F}/cases/{case_id}/subjects/{sid}/identifiers", {"type": "source", "value": src})
    return len(subs)


def sync_meta(case: str, cds: _Cds | None = None) -> dict:
    """Đẩy thông tin (không gửi tệp): hồ sơ, mọi thiết bị của vụ thành nguồn (kể cả chưa có dữ liệu), đối tượng + thiết bị của họ."""
    if cds is None:
        cds = _Cds()
        cds.login()
    case_id = _case_id(cds, case)
    _case_meta(cds, case_id, case)
    with get_conn() as c:
        names = [r["name"] for r in c.execute("SELECT name FROM devices WHERE case_name=%s ORDER BY name", (case,)).fetchall()]
    sources = {n: _source_id(cds, case_id, n, UPLOADS / case / n, case) for n in names}
    n = 0
    for name, src in sources.items():
        info = _device_info(case, name, UPLOADS / case / name)
        if info:
            cds.req("PATCH", f"{F}/sources/{src}", {"deviceInfo": info})
            n += 1
    nsub = _subjects(cds, case_id, case, sources)
    try:
        _sync_graph(cds, case, case_id)
    except Exception as e:  # noqa: BLE001 — sơ đồ phụ, lỗi không chặn đồng bộ
        print(f"cds_sync: đẩy sơ đồ {case} lỗi: {e}", flush=True)
    return {"case_id": case_id, "sources": n, "subjects": nsub}


def _sync_graph(cds: _Cds, case: str, case_id: str) -> None:
    """Đẩy nguyên sơ đồ quan hệ của .159 sang CDS để hai bên vẽ giống hệt."""
    from ..api.graph import forensic_graph
    cds.req("POST", f"{F}/cases/{case_id}/graph/sync", forensic_graph(case))


_meta_sig: dict[str, str] = {}
_skip_sig: dict[tuple[str, str], str] = {}  # lần cuối đã báo "có tệp mới chưa tự đồng bộ" cho mỗi thiết bị


def meta_changes(force: bool = False) -> tuple[list[str], dict[str, str]]:
    """Vụ án có thông tin (vụ, đối tượng, thiết bị, gán người) đổi so với lần đẩy trước -> cần sync_meta."""
    with get_conn() as c:
        rows = {r["name"]: [tuple(r.values())] for r in c.execute(
            "SELECT name, code, note, officer, place, seized_on FROM cases ORDER BY name").fetchall()}
        for r in c.execute("SELECT case_name, id, name, role, note, id_no, dob, phone FROM subjects ORDER BY id").fetchall():
            rows.setdefault(r["case_name"], []).append(tuple(r.values()))
        for r in c.execute("SELECT case_name, name, type, serial, note, subject_id FROM devices ORDER BY name").fetchall():
            rows.setdefault(r["case_name"], []).append(tuple(r.values()))
    sig = {k: hashlib.sha1(repr(v).encode()).hexdigest() for k, v in rows.items()}
    return [k for k, v in sig.items() if force or _meta_sig.get(k) != v], sig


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
    src = _source_id(cds, case_id, device, base, case)
    try:
        sync_meta(case, cds)
    except Exception as e:  # noqa: BLE001 — thông tin phụ, lỗi không được chặn việc gửi tệp
        print(f"cds_sync: không đồng bộ được thông tin vụ {case}: {e}", flush=True)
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
        done = {r["path"]: r["sha256"] for r in c.execute(
            "SELECT path, sha256 FROM cds_docs WHERE case_name=%s AND device=%s AND cds_folder=%s", (case, device, src),
        ).fetchall()}
    if not done:
        existing_ingests = cds.req("GET", f"{F}/sources/{src}/ingests").get("ingests", [])
        if any(i.get("status") in ("done", "partial") for i in existing_ingests):
            with get_conn() as c:
                c.execute(
                    "UPDATE syncs SET total=0, sent=0, failed=0, status='done', error=NULL, finished_at=%s WHERE id=%s",
                    (indexer.now(), sid),
                )
                c.execute(
                    "INSERT INTO audit_log(created_at, action, target, detail) VALUES (%s, %s, %s, %s)",
                    (indexer.now(), "sync.skip", f"{case}/{device}",
                     f"CDS Forensic hồ sơ {case_id} nguồn {src}: thiết bị đã có trên CDS trong cùng vụ án — bỏ qua đồng bộ trùng"),
                )
            return
    with get_conn() as c:
        c.execute("UPDATE syncs SET status='sending', total=%s, sent=0, failed=0 WHERE id=%s", (prog["total"], sid))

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
    last = 0.0
    while True:
        sync_wake.wait(60)
        sync_wake.clear()
        if not (CDS_URL and CDS_USER):
            continue
        has_retry = False
        if not reconcile_now.is_set() and time.time() - last < CDS_SYNC_EVERY:
            try:
                with get_conn() as c:
                    has_retry = bool(c.execute(
                        "SELECT 1 FROM (SELECT DISTINCT ON (case_name, device) status FROM syncs ORDER BY case_name, device, id DESC) t WHERE status='error' LIMIT 1"
                    ).fetchone())
            except Exception:
                pass
        full = reconcile_now.is_set() or has_retry or time.time() - last >= CDS_SYNC_EVERY
        # thông tin vụ án / đối tượng / thiết bị đổi -> đẩy sang CDS (≤ 60 s), mỗi chu kỳ đối chiếu thì đẩy lại tất cả
        try:
            changed, sig = meta_changes(force=full)
            for case in changed:
                try:
                    sync_meta(case)
                    _meta_sig[case] = sig[case]
                except Exception as e:  # noqa: BLE001
                    print(f"cds_sync: thông tin vụ {case} lỗi: {e}", flush=True)
        except Exception as e:  # noqa: BLE001
            print(f"cds_sync: đọc thông tin lỗi: {e}", flush=True)
        if full:
            reconcile_now.clear()
            last = time.time()
            try:
                n = reconcile()
                if n:
                    print(f"cds_sync: đối chiếu -> xếp hàng {n} thiết bị", flush=True)
            except Exception as e:  # noqa: BLE001
                print(f"cds_sync: đối chiếu lỗi: {e}", flush=True)
        batch_ok: list[str] = []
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
                batch_ok.append(f"{row['case_name']}/{row['device']}")
            except Exception as e:  # noqa: BLE001
                with get_conn() as c:
                    c.execute(
                        "UPDATE syncs SET status='error', error=%s, finished_at=%s WHERE id=%s",
                        (f"{e}"[:300], indexer.now(), row["id"]),
                    )
                    c.execute(
                        "INSERT INTO audit_log(created_at, action, target, detail) VALUES (%s, %s, %s, %s)",
                        (indexer.now(), "sync.error", f"{row['case_name']}/{row['device']}", f"{e}"[:200]),
                    )
        if batch_ok:
            with get_conn() as c:
                c.execute(
                    "INSERT INTO audit_log(created_at, action, target, detail) VALUES (%s, %s, %s, %s)",
                    (indexer.now(), "sync.all_done", batch_ok[-1], f"{len(batch_ok)} thiết bị"),
                )


def reconcile() -> int:
    """Gương .159 -> CDS: thiết bị nào có tệp chưa gửi hoặc đã đổi thì tự xếp hàng đồng bộ.
    Một chiều: CDS là kho lưu trữ, xoá trên .159 không xoá/gỡ gì bên CDS."""
    from ..api.system import SyncReq, sync_queue
    from . import acquisition
    from .common import all_states

    if acquisition.is_scan_running():
        return 0
    busy = {(s.get("case"), s.get("device")) for s in all_states().values() if s.get("running")}
    with get_conn() as c:
        devs = [(r["case_name"], r["name"]) for r in c.execute("SELECT case_name, name FROM devices ORDER BY case_name, name").fetchall()]
        queued = {(r["case_name"], r["device"]) for r in c.execute("SELECT case_name, device FROM syncs WHERE status IN ('pending','sending')").fetchall()}
        # Tự động chỉ gửi lần đầu: thiết bị đã đồng bộ xong trước đó thì không xếp hàng lại (muốn gửi bổ sung thì vào vụ án bấm Đồng bộ).
        synced = {(r["case_name"], r["device"]) for r in c.execute("SELECT DISTINCT case_name, device FROM syncs WHERE status='done'").fetchall()}
    todo: dict[str, list[str]] = {}
    skip_new: list[tuple[str, str, int, int]] = []  # (vụ, thiết bị, số tệp mới, mtime mới nhất)
    for case, device in devs:
        base = UPLOADS / case / device
        if (case, device) in busy or (case, device) in queued or not base.is_dir():
            continue
        already = (case, device) in synced
        with get_conn() as c:
            done = {r["path"]: r["sha256"] for r in c.execute(
                "SELECT path, sha256 FROM cds_docs WHERE case_name=%s AND device=%s", (case, device)).fetchall()}
        changed = newest = 0
        for p in _sync_files({"case_name": case, "device": device}, base):
            try:
                st = p.stat()
            except OSError:
                continue
            mt = int(st.st_mtime_ns)
            if done.get(str(p)) != f"{st.st_size}:{mt}":
                changed += 1
                newest = max(newest, mt)
                if not already:
                    todo.setdefault(case, []).append(device)
                    break
        if already and changed:
            skip_new.append((case, device, changed, newest))
    for case, devices in todo.items():
        sync_queue(SyncReq(case=case, devices=devices))
    for case, device, n, newest in skip_new:
        sig = f"{n}:{newest}"
        if _skip_sig.get((case, device)) == sig:
            continue
        _skip_sig[(case, device)] = sig
        with get_conn() as c:
            c.execute(
                "INSERT INTO audit_log(created_at, action, target, detail) VALUES (%s, %s, %s, %s)",
                (indexer.now(), "sync.skip", f"{case}/{device}", f"{n} tệp mới"),
            )
    return sum(len(v) for v in todo.values())
