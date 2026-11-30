"""CDS synchronization background client and queue processor."""
import json
import mimetypes
import re
import threading
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

from data_pipeline.etl import indexer

from ..core.config import CDS_MAX, CDS_PART, CDS_PASS, CDS_URL, CDS_USER, CDS_VAULT, UPLOADS
from ..core.db import get_conn

sync_wake = threading.Event()


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_CDS_HTTP = urllib.request.build_opener(_NoRedirect)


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

    def req(self, method, path, body=None, ctype="application/json", retry=True):
        if isinstance(body, dict):
            body = json.dumps(body).encode()
        r = urllib.request.Request(
            CDS_URL + path,
            data=body,
            method=method,
            headers={"Cookie": self.cookie, **({"Content-Type": ctype} if body else {})},
        )
        try:
            with _CDS_HTTP.open(r, timeout=300) as resp:
                return json.loads(resp.read() or b"{}")
        except urllib.error.HTTPError as e:
            if e.code in (307, 401) and retry:
                self.login()
                return self.req(method, path, body, ctype, False)
            raise RuntimeError(f"CDS {e.code}: {e.read()[:200].decode('utf-8', 'replace')}") from None

    def folder(self, name, parent):
        for f in self.req("GET", "/api/cds/folders").get("folders", []):
            if f.get("name") == name and (f.get("parentId") or None) == parent:
                return f["id"]
        body = {"name": name, "parentId": parent, **({"vaultId": CDS_VAULT} if CDS_VAULT and not parent else {})}
        return self.req("POST", "/api/cds/folders", body)["folder"]["id"]

    def _form(self, fields: dict, name: str, data: bytes):
        b = uuid.uuid4().hex
        ct = mimetypes.guess_type(name)[0] or "application/octet-stream"
        parts = [f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in fields.items()]
        parts += [
            f'--{b}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\nContent-Type: {ct}\r\n\r\n'.encode(),
            data,
            f"\r\n--{b}--\r\n".encode(),
        ]
        return b"".join(parts), f"multipart/form-data; boundary={b}"

    def upload(self, path: Path, folder_id: str, name: str) -> dict:
        sz = path.stat().st_size
        if sz <= CDS_PART:
            body, ct = self._form({"folderId": folder_id}, name, path.read_bytes())
            return self.req("POST", "/api/cds/documents", body, ct)["document"]
        if sz > CDS_MAX:
            raise ValueError(f"{name}: vượt giới hạn {CDS_MAX >> 20} MB của CDS")
        uid = self.req("POST", "/api/cds/documents/upload/init", {
            "folderId": folder_id,
            "filename": name,
            "fileSize": sz,
            "mimeType": mimetypes.guess_type(name)[0] or "application/octet-stream",
            "totalChunks": (sz + CDS_PART - 1) // CDS_PART,
        })["uploadId"]
        off = 0
        with path.open("rb") as f:
            while chunk := f.read(CDS_PART):
                body, ct = self._form({"uploadId": uid, "index": str(off // CDS_PART)}, name, chunk)
                r = self.req("POST", "/api/cds/documents/upload/chunk", body, ct)
                off += len(chunk)
        return r["document"]


def _sync_files(row: dict) -> list[Path]:
    if ids := row.get("file_ids"):
        with get_conn() as c:
            rows = c.execute(
                "SELECT path FROM files WHERE id = ANY(%s) AND collection = %s AND device = %s",
                (ids, row["case_name"], row["device"]),
            ).fetchall()
        return [Path(r["path"]) for r in rows]
    base = UPLOADS / row["case_name"] / row["device"]
    return sorted(p for sub in ("_chat", "_records") for p in (base / sub).rglob("*.txt"))


def sync_send(row: dict) -> None:
    case, device, sid = row["case_name"], row["device"], row["id"]
    cds = _Cds()
    cds.login()
    folder = cds.folder(case, None)
    paths = _sync_files(row)
    prog = {"total": len(paths), "sent": 0, "failed": 0}
    with get_conn() as c:
        c.execute(
            "UPDATE syncs SET status='sending', cds_folder=%s, total=%s, sent=0, failed=0 WHERE id=%s",
            (folder, prog["total"], sid),
        )
    errs, wait = [], {}
    for p in paths:
        try:
            sha = indexer.sha256(p)
            with get_conn() as c:
                old = c.execute("SELECT * FROM cds_docs WHERE path=%s", (str(p),)).fetchone()
            if old and old["sha256"] == sha and old.get("cds_folder") == folder:
                prog["sent"] += 1
            else:
                wait[cds.upload(p, folder, p.name)["id"]] = (p, sha, old)
        except Exception as e:  # noqa: BLE001
            prog["failed"] += 1
            errs.append(f"{p.name}: {e}")
        with get_conn() as c:
            c.execute("UPDATE syncs SET total=%s, sent=%s, failed=%s WHERE id=%s", (prog["total"], prog["sent"], prog["failed"], sid))
    last = time.time()
    while wait and time.time() - last < 1800:
        time.sleep(5)
        for did, (p, sha, old) in list(wait.items()):
            d = cds.req("GET", f"/api/cds/documents/{did}")
            d = d.get("document", d)
            if d.get("status") not in ("ready", "error"):
                continue
            del wait[did]
            last = time.time()
            if d["status"] == "error":
                prog["failed"] += 1
                errs.append(f"{p.name}: CDS lỗi học tài liệu {d.get('error') or ''}")
                continue
            prog["sent"] += 1
            with get_conn() as c:
                c.execute(
                    "INSERT INTO cds_docs(path, case_name, device, sha256, cds_doc_id, cds_folder, sent_at) "
                    "VALUES (%s, %s, %s, %s, %s, %s, %s) "
                    "ON CONFLICT (path) DO UPDATE SET case_name=EXCLUDED.case_name, device=EXCLUDED.device, "
                    "sha256=EXCLUDED.sha256, cds_doc_id=EXCLUDED.cds_doc_id, cds_folder=EXCLUDED.cds_folder, sent_at=EXCLUDED.sent_at",
                    (str(p), case, device, sha, str(did), folder, indexer.now()),
                )
            if old and old.get("cds_doc_id") != str(did):
                try:
                    cds.req("DELETE", f"/api/cds/documents/{old['cds_doc_id']}")
                except Exception:
                    pass
        with get_conn() as c:
            c.execute("UPDATE syncs SET total=%s, sent=%s, failed=%s WHERE id=%s", (prog["total"], prog["sent"], prog["failed"], sid))
    for p, _, _ in wait.values():
        prog["failed"] += 1
        errs.append(f"{p.name}: CDS chưa học xong sau 30 phút")
    err = "; ".join(errs[:5]) + (f" … (+{len(errs) - 5} lỗi)" if len(errs) > 5 else "")
    with get_conn() as c:
        c.execute(
            "UPDATE syncs SET total=%s, sent=%s, failed=%s, status=%s, error=%s, finished_at=%s WHERE id=%s",
            (prog["total"], prog["sent"], prog["failed"], "error" if prog["failed"] else "done", err or None, indexer.now(), sid),
        )
        c.execute(
            "INSERT INTO audit_log(created_at, action, target, detail) VALUES (%s, %s, %s, %s)",
            (indexer.now(), "sync.send", f"{case}/{device}", f"CDS: {prog['sent']}/{prog['total']} tệp, lỗi {prog['failed']}"),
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
