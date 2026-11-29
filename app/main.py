import csv
import hashlib
import hmac
import io
import json
import os
import re
import shutil
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from contextlib import asynccontextmanager
from functools import lru_cache
from pathlib import Path
from typing import Literal

import psycopg
from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi import Path as PathParam
from fastapi.responses import FileResponse, PlainTextResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import indexer, llm, packaging, retrieval
from .db import close_pool, get_conn, init_schema
from .services import android as android_svc, common as dev_common, ios as ios_svc, records as records_svc, usb as usb_svc


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    init_schema()
    with get_conn() as c:
        c.execute(
            "UPDATE index_runs SET status='error', message='bị ngắt', finished_at=%s WHERE status='running'",
            (indexer.now(),),
        )
    _ai_wake.set()
    threading.Thread(target=_ai_loop, daemon=True, name="ai-loop").start()
    threading.Thread(target=_sync_loop, daemon=True, name="cds-sync").start()
    yield
    close_pool()


app = FastAPI(lifespan=_lifespan)
DATA = dev_common.DATA
DIST = Path(__file__).parent / "static" / "dist"  # build React: cd web && npm run build
if (DIST / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")
lock = threading.Lock()  # ponytail: one global index lock; per-folder locks if parallel scans ever matter
current_thread = None
FileId = PathParam(ge=1, le=2**62)
UPLOADS = dev_common.UPLOADS
PACKAGES = dev_common.PACKAGES
UPLOAD_MAX = int(os.environ.get("UPLOAD_MAX_MB", "2048")) << 20
MIN_FREE = 5 << 30  # chừa 5 GB cho DB/ollama/docker


def allowed(p: Path) -> bool:
    """Chỉ index/phục vụ chứng cứ (/evidence, mount ro) và file tải lên; chặn /etc, /dev, symlink trỏ ra ngoài."""
    return p.is_relative_to("/evidence") or p.is_relative_to(UPLOADS)


class IndexReq(BaseModel):
    folder: str
    collection: str | None = None
    device: str | None = None  # thiết bị thu giữ (devices.name) của vụ án


class Msg(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class AskReq(BaseModel):
    question: str
    history: list[Msg] = []
    collection: str | None = None
    extra: list[str] = []  # vụ án khác được thêm vào để hỏi cùng


class CaseReq(BaseModel):
    name: str
    note: str | None = None


class DeviceReq(BaseModel):
    case: str
    name: str
    type: Literal["laptop", "hdd", "phone", "camera", "video", "other"]  # 6 nhóm thiết bị theo sơ đồ thu thập
    note: str | None = None


def with_urls(f):
    f = dict(f)
    f["thumb_url"] = f"/thumb/{f['id']}" if f.get("thumb") else None
    f["file_url"] = f"/file/{f['id']}"
    return f


@app.get("/")
def home():
    return FileResponse(DIST / "index.html")  # dist được build trong Dockerfile stage 1


@app.get("/api/stats")
def stats():
    with get_conn() as c:
        return indexer.stats(c)


@app.get("/api/files")
def files(kind: str | None = None, q: str | None = None, collection: str | None = None, device: str | None = None,
          page: int = Query(1, ge=1), limit: int = Query(60, ge=1, le=200)):
    with get_conn() as c:
        r = indexer.list_files(c, kind, q, page, limit, collection, device)
    r["items"] = [with_urls(f) for f in r["items"]]
    return r


# Khớp storeOf() ở CaseDetail.tsx: system > apk > archive > appdata > kind
_STORE_CASE = """CASE
  WHEN STRPOS(path, '/_chat/') > 0 THEN 'chat'
  WHEN STRPOS(path, '/_aqf/') > 0 OR name = 'sim.txt' THEN 'system'
  WHEN LOWER(LTRIM(ext, '.')) = 'apk' THEN 'apk'
  WHEN LOWER(LTRIM(ext, '.')) IN ('zip','rar','7z','tar','gz','tgz','bz2','xz') THEN 'archive'
  WHEN LOWER(LTRIM(ext, '.')) IN ('sqlite','sqlite3','db','plist','json','xml') THEN 'appdata'
  ELSE kind END"""
_STORE_SQL = "SELECT " + _STORE_CASE + " AS k, COUNT(*) AS n, COALESCE(SUM(size), 0) AS size FROM files WHERE collection = %s {dev} {cloud} GROUP BY k"
STORE_KEYS = ("chat", "image", "video", "audio", "document", "archive", "apk", "appdata", "system", "other")


_CLOUD_SQL = "AND (" + " OR ".join(f"LOWER(path) LIKE '%%{k}%%'" for k in (
    "cloud", "dropbox", "onedrive", "skydrive", "mobile documents", "com.google.android.apps.docs", "com.google.android.apps.photos")) + ")"


@app.get("/api/files/stats")
def files_stats(collection: str, device: str | None = None, cloud: bool = False):
    by = {k: {"n": 0, "size": 0} for k in STORE_KEYS}
    with get_conn() as c:
        rows = c.execute(
            _STORE_SQL.format(dev="AND device = %s" if device else "", cloud=_CLOUD_SQL if cloud else ""),
            [collection] + ([device] if device else []),
        ).fetchall()
    for r in rows:
        k = r["k"]
        by[k if k in by else "other"] = {"n": r["n"], "size": r["size"]}
    return {"by": by, "n": sum(x["n"] for x in by.values()), "size": sum(x["size"] for x in by.values())}


# Nhóm "Đối tượng" của ảnh/video kiểu app Ảnh iPhone: tag AI (khớp chuỗi con), OCR, GPS; không thuộc nhóm nào -> "other".
# Nguồn duy nhất: CaseDetail.tsx chỉ giữ key + nhãn, số đếm và danh sách lấy từ /api/files/objects và /api/files/browse.
OBJ_KW = {
    "person": ("người", "khuôn mặt", "trẻ em", "học sinh", "phụ nữ", "đàn ông", "em bé", "selfie", "khẩu trang", "đám đông"),
    "vehicle": ("xe máy", "ô tô", "xe hơi", "xe tải", "xe đạp", "biển số", "phương tiện"),
    "qr": ("qr", "mã vạch", "barcode"),
    "paper": ("tài liệu", "văn bản", "giấy tờ", "hóa đơn", "biên lai", "căn cước", "cccd", "chứng minh", "hợp đồng"),
    "money": ("chuyển tiền", "giao dịch", "ngân hàng", "momo", "thanh toán", "số tiền", "tiền mặt", "pos"),
    "screen": ("màn hình", "giao diện", "ứng dụng", "đăng nhập", "mật khẩu", "app"),
}
OBJ_KEYS = (*OBJ_KW, "gps", "text", "other")


def _objs(tags, ocr, lat):
    try:
        t = json.loads(tags or "[]")
    except ValueError:
        t = []  # tag hỏng: coi như không có tag
    t = "\n".join(str(x).lower() for x in t) if isinstance(t, list) else ""
    o = (ocr or "").lower()
    hit = [k for k, kw in OBJ_KW.items() if any(w in (f"{t}\n{o}" if k == "qr" else t) for w in kw)]
    if lat is not None:
        hit.append("gps")
    if o.strip():
        hit.append("text")
    return hit or ["other"]


# Nguồn của tệp = app/thư mục lấy được: iOS theo domain trong _ios_files, Android theo thư mục dưới /sdcard
_APPS = (("zingalo", "Zalo"), ("zalo", "Zalo"), ("facebook.messenger", "Messenger"), ("facebook.orca", "Messenger"),
         ("facebook", "Facebook"), ("telegram", "Telegram"), ("whatsapp", "WhatsApp"), ("tencent.xin", "WeChat"), ("wechat", "WeChat"),
         ("tencent.mm", "WeChat"), ("linecorp", "LINE"), ("naver.line", "LINE"), ("instagram", "Instagram"),
         ("musically", "TikTok"), ("zhiliaoapp", "TikTok"), ("tiktok", "TikTok"), ("viber", "Viber"), ("skype", "Skype"),
         ("imessage", "Tin nhắn iMessage"))
_SRC_RE = re.compile(r"/_ios_files/([^/]+)/|/sdcard/(?:Android/(?:data|media|obb)/([^/]+)/|([^/]+)/)")


def _src(path: str) -> str:
    if dk := re.search(r"/_disk_files/p\d+/(?:([^/]+)/)?", path):  # ổ USB / thẻ nhớ: theo thư mục gốc trên ổ
        return {"dcim": "Camera / Ảnh", "$orphanfiles": "Tệp đã xoá"}.get((dk[1] or "").lower(), dk[1] or "Thư mục gốc")
    if "/_records/" in path:  # danh bạ / cuộc gọi / ghi chú do _records_export xuất
        return "Ghi chú" if "/_records/ghi_chu/" in path else "Danh bạ & Cuộc gọi"
    if c := re.search(r"/_chat/([^/]+)/", path):  # hội thoại xuất từ CSDL app (_zalo_export)
        return next((label for k, label in _APPS if k in c[1].lower()), c[1])
    m = _SRC_RE.search(path)
    if not m:
        return "Khác"
    ios, pkg, top = m.groups()
    sid = (ios or pkg or top).lower()
    for k, label in _APPS:
        if k in sid:
            return label
    if ios:
        if sid == "camerarolldomain":
            return "Camera / Ảnh"
        if sid == "mediadomain" and "/library/sms/" in path.lower():
            return "Tin nhắn iMessage"
        if not sid.startswith("appdomain"):
            return "Hệ thống iOS"
        return re.sub(r"^appdomain(group|plugin)?-(group\.)?", "", sid)
    if pkg:
        return pkg
    return {"dcim": "Camera / Ảnh", "download": "Tải về"}.get(sid, top)


def _scan_files(collection, device, store, cloud, q, date_from, date_to, src=None):
    """(id, nhóm đối tượng hoặc None nếu không phải ảnh/video) của mọi tệp khớp bộ lọc, mới nhất trước."""
    if store and store not in STORE_KEYS:
        raise HTTPException(400, "store không hợp lệ")
    w, a = ["collection = %s"], [collection]
    for cond, v in (("device = %s", device), ("substr(COALESCE(taken_at, mtime), 1, 10) >= %s", date_from),
                    ("substr(COALESCE(taken_at, mtime), 1, 10) <= %s", date_to)):
        if v:
            w.append(cond)
            a.append(v)
    if store == "other":
        known = [k for k in STORE_KEYS if k != "other"]
        w.append(f"({_STORE_CASE}) != ALL(%s)")
        a.append(known)
    elif store:
        w.append(f"({_STORE_CASE}) = %s")
        a.append(store)
    sql = (
        f"SELECT id, kind, tags, ocr_text, lat, path, name, caption, substr(text_content, 1, 160) AS snippet "
        f"FROM files WHERE {' AND '.join(w)} {_CLOUD_SQL if cloud else ''} ORDER BY COALESCE(taken_at, mtime) DESC"
    )
    ql = (q or "").strip().lower()
    with get_conn() as c:
        rows = c.execute(sql, a).fetchall()
    for r in rows:
        if ql and not any(ql in (s or "").lower() for s in (r["ocr_text"], r["name"], r["caption"], r["snippet"])):
            continue
        s = _src(r["path"])
        if src and s != src:
            continue
        yield r["id"], (_objs(r["tags"], r["ocr_text"], r["lat"]) if r["kind"] in ("image", "video") else None), s


@app.get("/api/files/objects")
def files_objects(collection: str, device: str | None = None, store: str | None = None, cloud: bool = False,
                  q: str | None = None, date_from: str | None = None, date_to: str | None = None, src: str | None = None):
    """Số ảnh/video mỗi nhóm đối tượng; "all" = tổng ảnh/video (một ảnh có thể thuộc nhiều nhóm)."""
    c = dict.fromkeys((*OBJ_KEYS, "all"), 0)
    for _, objs, _s in _scan_files(collection, device, store, cloud, q, date_from, date_to, src):
        if objs:
            c["all"] += 1
            for k in objs:
                c[k] += 1
    return c


@app.get("/api/files/apps")
def files_apps(collection: str, device: str | None = None, cloud: bool = False):
    """Cây Nguồn -> loại tệp: [{src, n, size, by: {loại: [số tệp, byte]}}], nguồn nhiều tệp nhất trước."""
    w, a = "collection = %s", [collection]
    if device:
        w, a = w + " AND device = %s", a + [device]
    out: dict[str, dict] = {}
    with get_conn() as c:
        rows = c.execute(f"SELECT path, size, {_STORE_CASE} AS k FROM files WHERE {w} {_CLOUD_SQL if cloud else ''}", a).fetchall()
    for r in rows:
        o = out.setdefault(_src(r["path"]), {"n": 0, "size": 0, "by": {}})
        k = r["k"] if r["k"] in STORE_KEYS else "other"
        x = o["by"].setdefault(k, [0, 0])
        x[0] += 1
        x[1] += r["size"] or 0
        o["n"] += 1
        o["size"] += r["size"] or 0
    return sorted(({"src": s, **o} for s, o in out.items()),
                  key=lambda r: (not ("chat" in r["by"] or r["src"] == "Danh bạ & Cuộc gọi"), -r["n"]))


@app.get("/api/files/sources")
def files_sources(collection: str, device: str | None = None, store: str | None = None, obj: str | None = None,
                  cloud: bool = False, q: str | None = None, date_from: str | None = None, date_to: str | None = None):
    """Số tệp theo nguồn (app / thư mục lấy được) cho bộ lọc hiện tại, nhiều nhất trước."""
    c: dict[str, int] = {}
    for _, objs, s in _scan_files(collection, device, store, cloud, q, date_from, date_to):
        if not obj or obj in (objs or ()):
            c[s] = c.get(s, 0) + 1
    return sorted(c.items(), key=lambda x: -x[1])


@app.get("/api/files/browse")
def files_browse(collection: str, device: str | None = None, store: str | None = None, obj: str | None = None,
                 cloud: bool = False, q: str | None = None, date_from: str | None = None, date_to: str | None = None,
                 src: str | None = None, page: int = Query(1, ge=1), limit: int = Query(200, ge=1, le=200)):
    """Một trang tệp khớp bộ lọc (loại tệp, đối tượng, ngày, từ khóa) trên toàn bộ vụ án, mới nhất trước."""
    if obj and obj not in OBJ_KEYS:
        raise HTTPException(400, "obj không hợp lệ")
    ids = [i for i, objs, _s in _scan_files(collection, device, store, cloud, q, date_from, date_to, src) if not obj or obj in (objs or ())]
    pick = ids[(page - 1) * limit:page * limit]
    rows: dict[int, dict] = {}
    if pick:
        with get_conn() as c:
            rows = {r["id"]: r for r in c.execute("SELECT * FROM files WHERE id = ANY(%s)", (pick,)).fetchall()}
    return {"items": [with_urls(rows[i]) for i in pick if i in rows], "total": len(ids), "page": page, "limit": limit}


@app.get("/api/collections")
def list_collections():
    with get_conn() as c:
        return indexer.collections(c)


@app.get("/api/cases")
def list_cases():
    with get_conn() as c:
        return indexer.cases(c)


@app.post("/api/cases")
def create_case(req: CaseReq):
    name = clean_name(req.name)
    if not name:
        raise HTTPException(400, "thiếu tên vụ án")
    with get_conn() as c:
        if any(item["name"] == name for item in indexer.cases(c)):
            raise HTTPException(409, "vụ án đã tồn tại")
        c.execute(
            "INSERT INTO cases(name, note, created_at) VALUES (%s, %s, %s)",
            (name, (req.note or "").strip()[:500] or None, indexer.now()),
        )
        _audit(c, "case.create", name, (req.note or "").strip()[:200])
        return next(item for item in indexer.cases(c) if item["name"] == name)


class CaseEditReq(BaseModel):
    name: str
    new_name: str
    note: str | None = None


class CaseDelReq(BaseModel):
    name: str


def _case_idle(c, name: str):
    """Gọi trong `with lock`: luồng index/pull đang chạy giữ tên vụ án cũ nên không cho sửa/xoá giữa chừng."""
    if (current_thread and current_thread.is_alive()) or any(
        s["running"] and s["case"] == name for s in _all_states().values()
    ):
        raise HTTPException(409, "đang index hoặc kéo dữ liệu, thử lại sau")
    if not any(item["name"] == name for item in indexer.cases(c)):
        raise HTTPException(404, "không có vụ án")


@app.post("/api/cases/update")
def update_case(req: CaseEditReq):
    new = clean_name(req.new_name)
    if not new:
        raise HTTPException(400, "thiếu tên vụ án")
    with lock:
        with get_conn() as c:
            _case_idle(c, req.name)
            if new != req.name and any(item["name"] == new for item in indexer.cases(c)):
                raise HTTPException(409, "vụ án đã tồn tại")
            first_row = c.execute("SELECT MIN(indexed_at) AS first_at FROM files WHERE collection=%s", (req.name,)).fetchone()
            created_at = (first_row["first_at"] if first_row else None) or indexer.now()
            note = (req.note or "").strip()[:500] or None
            c.execute(
                "INSERT INTO cases(name, note, created_at) VALUES (%s, %s, %s) ON CONFLICT (name) DO NOTHING",
                (req.name, note, created_at),
            )
            c.execute("UPDATE cases SET name=%s, note=%s WHERE name=%s", (new, note, req.name))
            c.execute("UPDATE devices SET case_name=%s WHERE case_name=%s", (new, req.name))
            c.execute("UPDATE sessions SET case_name=%s WHERE case_name=%s", (new, req.name))
            c.execute("UPDATE syncs SET case_name=%s WHERE case_name=%s", (new, req.name))
            c.execute("UPDATE files SET collection=%s WHERE collection=%s", (new, req.name))
            _audit(c, "case.rename", f"{req.name} -> {new}")
            return next(item for item in indexer.cases(c) if item["name"] == new)


@app.post("/api/cases/delete")
def delete_case(req: CaseDelReq):
    """Xoá vụ án khỏi hệ thống. Dữ liệu gốc ở /evidence (chỉ đọc) không đụng tới; bản tải lên chuyển vào data/trash/."""
    with lock:
        with get_conn() as c:
            _case_idle(c, req.name)
            rows = c.execute("SELECT path, thumb FROM files WHERE collection=%s", (req.name,)).fetchall()
            c.execute("DELETE FROM files WHERE collection=%s", (req.name,))
            c.execute("DELETE FROM devices WHERE case_name=%s", (req.name,))
            c.execute("DELETE FROM cases WHERE name=%s", (req.name,))
            _audit(c, "case.delete", req.name)
    return _to_trash([(r["path"], r["thumb"]) for r in rows])


def _to_trash(rows):
    """rows (path, thumb) đã xoá khỏi DB: bỏ thumbnail, chuyển bản tải lên vào data/trash/; /evidence chỉ đọc nên không đụng."""
    trash, moved = DATA / "trash" / indexer.now().replace(":", ""), 0
    for path, thumb in rows:
        if thumb:
            (DATA / thumb).unlink(missing_ok=True)
        p = Path(path).resolve()
        if p.is_relative_to(UPLOADS.resolve()) and p.is_file():
            dst = trash / p.relative_to(UPLOADS.resolve())
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(p, dst)
            moved += 1
    return {"deleted": len(rows), "trashed": moved, "trash": str(trash) if moved else None}


@app.get("/api/devices")
def list_devices(case: str):
    with get_conn() as c:
        r = indexer.devices(c, case)
        sizes = {
            row["device"]: row["sz"]
            for row in c.execute(
                "SELECT device, SUM(size) AS sz FROM files WHERE collection=%s GROUP BY device",
                (case,),
            ).fetchall()
        }
        for d in r["items"]:
            src = UPLOADS / case / d["name"]
            pkg = c.execute(
                "SELECT sha256, name FROM packages WHERE source=%s AND status='done' ORDER BY id DESC LIMIT 1",
                (str(src),),
            ).fetchone() or {}
            run = c.execute(
                "SELECT status, done, total, message FROM index_runs WHERE folder=%s ORDER BY id DESC LIMIT 1",
                (str(src),),
            ).fetchone()
            finished = bool(run and run["status"] == "done")
            d.update(
                image_sha256=pkg.get("sha256"), image_name=pkg.get("name"),
                stage=("done" if finished else "partial") if d["count"] else "imaged" if pkg else "new",
                size=sizes.get(d["name"]) or 0, info=_dev_info(src), index_run=dict(run) if run else None,
            )
            if not finished:
                key = (str(src), d["image_sha256"])
                if key not in _raw_cache:
                    _raw_cache[key] = dev_common.tree(src) if src.is_dir() else (0, 0)
                d["raw_count"], d["raw_size"] = _raw_cache[key]
    return r


_raw_cache: dict = {}  # shortcut: không bao giờ xoá, nhỏ (1 mục / thiết bị / image); đổi sang LRU nếu số vụ án rất lớn


@app.post("/api/devices")
def create_device(req: DeviceReq):
    name = clean_name(req.name)
    if not name:
        raise HTTPException(400, "thiếu tên thiết bị")
    note = (req.note or "").strip()[:200] or None
    with get_conn() as c:
        if not any(item["name"] == req.case for item in indexer.cases(c)):
            raise HTTPException(404, "không có vụ án")
        c.execute(
            "INSERT INTO devices(case_name, name, type, note, created_at) VALUES (%s, %s, %s, %s, %s) "
            "ON CONFLICT (case_name, name) DO UPDATE SET type=EXCLUDED.type, "
            "note=COALESCE(EXCLUDED.note, devices.note)",
            (req.case, name, req.type, note, indexer.now()),
        )
        _audit(c, "device.create", f"{req.case}/{name}", req.type)
        return next(d for d in indexer.devices(c, req.case)["items"] if d["name"] == name)


class DeviceDelReq(BaseModel):
    case: str
    name: str


@app.post("/api/devices/delete")
def delete_device(req: DeviceDelReq):
    """Xoá thiết bị khỏi vụ án cùng tài liệu của nó; bản tải lên/kéo về chuyển vào data/trash/."""
    with lock:
        if (current_thread and current_thread.is_alive()) or any(s["running"] for s in _all_states().values()):
            raise HTTPException(409, "đang index hoặc kéo dữ liệu, thử lại sau")
        with get_conn() as c:
            if req.name not in [d["name"] for d in indexer.devices(c, req.case)["items"]]:
                raise HTTPException(404, "không có thiết bị")
            key = (req.case, req.name)
            rows = c.execute("SELECT path, thumb FROM files WHERE collection=%s AND device=%s", key).fetchall()
            c.execute("DELETE FROM files WHERE collection=%s AND device=%s", key)
            c.execute("DELETE FROM devices WHERE case_name=%s AND name=%s", key)
            _audit(c, "device.delete", f"{req.case}/{req.name}")
    return _to_trash([(r["path"], r["thumb"]) for r in rows])


class DeviceRenameReq(BaseModel):
    case: str
    name: str
    new_name: str


@app.post("/api/devices/rename")
def rename_device(req: DeviceRenameReq):
    """Đổi tên thiết bị trong vụ án."""
    new_name = clean_name(req.new_name)
    if not new_name:
        raise HTTPException(400, "thiếu tên thiết bị mới")
    if new_name == req.name:
        return {"renamed": False, "name": new_name}
    with lock:
        if (current_thread and current_thread.is_alive()) or any(s["running"] for s in _all_states().values()):
            raise HTTPException(409, "đang index hoặc kéo dữ liệu, thử lại sau")
        with get_conn() as c:
            existing = [d["name"] for d in indexer.devices(c, req.case)["items"]]
            if req.name not in existing:
                raise HTTPException(404, "không có thiết bị")
            if new_name in existing:
                raise HTTPException(409, "tên thiết bị đã tồn tại")
            c.execute("UPDATE files SET device=%s WHERE collection=%s AND device=%s", (new_name, req.case, req.name))
            c.execute("UPDATE devices SET name=%s WHERE case_name=%s AND name=%s", (new_name, req.case, req.name))
            c.execute("UPDATE sessions SET device=%s WHERE case_name=%s AND device=%s", (new_name, req.case, req.name))
            c.execute("UPDATE syncs SET device=%s WHERE case_name=%s AND device=%s", (new_name, req.case, req.name))
            _audit(c, "device.rename", f"{req.case}/{req.name} -> {new_name}")
    return {"renamed": True, "name": new_name}


class FileDelReq(BaseModel):
    case: str
    id: int


@app.post("/api/files/delete")
def delete_file(req: FileDelReq):
    """Xoá một tài liệu khỏi vụ án; bản tải lên chuyển vào data/trash/."""
    with lock:
        if (current_thread and current_thread.is_alive()) or any(s["running"] for s in _all_states().values()):
            raise HTTPException(409, "đang index hoặc kéo dữ liệu, thử lại sau")
        with get_conn() as c:
            r = c.execute("SELECT path, thumb FROM files WHERE collection=%s AND id=%s", (req.case, req.id)).fetchone()
            if not r:
                raise HTTPException(404, "không có tài liệu")
            c.execute("DELETE FROM files WHERE id=%s", (req.id,))
            _audit(c, "file.delete", f"{req.case}/{req.id}")
    return _to_trash([(r["path"], r["thumb"])])


# --- Anh thuc te cua thiet bi: tra model chuan (adb/ideviceinfo) roi query DDG Images, cache xuong disk ---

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
    "iPad13,1": "iPad Air 4th gen", "iPad13,2": "iPad Air 4th gen", "iPad13,16": "iPad Air 5th gen", "iPad13,17": "iPad Air 5th gen",
    "iPad13,4": "iPad Pro 11 3rd gen", "iPad13,5": "iPad Pro 11 3rd gen", "iPad14,2": "iPad mini 6th gen", "iPad13,8": "iPad Pro 12.9 5th gen",
}

def _device_query(serial: str, ios: bool, name: str) -> str:
    """Tra ten thuong mai chinh xac (cho query search anh). Tra ve chuoi co the rong."""
    try:
        if ios and serial:  # chỉ hỏi đúng máy; không serial thì không hỏi (sẽ trả nhầm iPhone khác đang cắm)
            pt = ios_svc.product_type(serial)
            if pt in IPAD_PT:
                return IPAD_PT[pt]
            if pt in IPHONE_PT:
                return IPHONE_PT[pt]
            if pt:
                return "iPad" if pt.startswith("iPad") else pt
        elif serial:  # Android; iPhone đã rút cáp không được rơi vào đây (adb với serial iPhone -> tên rỗng)
            brand = android_svc.getprop_value(serial, "ro.product.brand") or android_svc.getprop_value(serial, "ro.product.manufacturer")
            model = android_svc.getprop_value(serial, "ro.product.model")
            res = android_svc.getprop_value(serial, "ro.product.marketname") or _market_name(model) or (brand + " " + model).strip()
            if res:
                return res
    except (OSError, subprocess.SubprocessError):
        pass
    # máy đã rút cáp: mã model nằm trong tên thiết bị (vd "LENOVO TB305XU") -> tra tên thương mại
    for tok in reversed((name or "").split()):
        # chỉ tra chữ giống mã model (TB305XU, SM-A556E): "Max", "K30", "K9" từng khớp nhầm máy khác (Smart Max, Hafury K30...)
        if len(tok) >= 5 and re.search(r"[A-Za-z]", tok) and re.search(r"\d", tok) and (m := _market_name(tok)):
            return m
    return name or ""


PLAY_CSV = "https://storage.googleapis.com/play_public/supported_devices.csv"
_play_lock = threading.Lock()
_play: dict[str, str] = {}


def _market_name(model: str) -> str:
    """Mã model Android (vd TB305XU) -> tên thương mại chính thức theo danh sách thiết bị Google Play (tải 1 lần ~5 MB)."""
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
            except Exception:  # noqa: BLE001 - không có mạng / CSV hỏng: coi như không tra được, lần sau thử lại
                _play.clear()
                return ""
    return _play.get(model.strip().upper(), "")


WIKI_UA = {"User-Agent": "MobileForensic-device-picture/1.0"}


def _wiki_image(name: str):
    """Ảnh thật của đúng model từ Wikipedia (API chính thức). Chỉ nhận trang có tiêu đề chứa đủ các từ của tên máy;
    không chắc chắn -> None để FE hiện icon (Bing hay trả ảnh sai: slide sinh học, bia...)."""
    words = {w for w in re.findall(r"[a-z0-9]+", name.lower()) if w not in ("inc", "co", "ltd", "corp")}
    q = urllib.parse.urlencode({"action": "query", "format": "json", "generator": "search", "gsrsearch": name, "gsrlimit": 5,
                                "prop": "pageimages", "piprop": "thumbnail", "pithumbsize": 400})
    try:
        r = json.load(urllib.request.urlopen(urllib.request.Request("https://en.wikipedia.org/w/api.php?" + q, headers=WIKI_UA), timeout=20))
        for p in sorted(r.get("query", {}).get("pages", {}).values(), key=lambda p: p.get("index", 99)):
            src = (p.get("thumbnail") or {}).get("source", "")
            title = set(re.findall(r"[a-z0-9]+", p.get("title", "").lower()))
            nums = {w for w in words if re.search(r"\d", w)} - {"4g", "5g", "lte"}  # mạng không phải số hiệu máy
            # khớp đủ tên; hoặc trang dòng máy: tên trang nằm trong tên máy và có đủ số hiệu (11, k30, 5g...) — tránh trang "iPhone" chung
            if words and src and (words <= title or (len(title) >= 2 and title <= words and nums and nums <= title)):
                return urllib.request.urlopen(urllib.request.Request(src, headers=WIKI_UA), timeout=20).read()
    except Exception:  # noqa: BLE001 - không có mạng: FE hiện icon
        pass
    return None


@lru_cache(maxsize=128)
def _android_info(aqf: str, _mtime: float) -> dict:
    """Thông tin máy Android từ getprop.txt + dòng Data-Free (diskstats) trong dumpsys.txt đã thu. Cache theo mtime."""
    p = dict(re.findall(r"^\[([^\]]+)\]: \[(.*)\]\r?$", (Path(aqf) / "getprop.txt").read_text(errors="replace"), re.M))
    model = p.get("ro.product.model", "")
    info = {"name": p.get("ro.product.marketname") or _market_name(model) or f"{p.get('ro.product.brand', '')} {model}".strip() or None,
            "model": model or None,
            "os": f"Android {p['ro.build.version.release']}" if p.get("ro.build.version.release") else None,
            "patch": p.get("ro.build.version.security_patch") or None,
            "build": p.get("ro.build.display.id") or None,
            "serial": p.get("ro.serialno") or None,
            "sim": p.get("gsm.sim.operator.alpha") or p.get("gsm.operator.alpha") or None}
    ds = Path(aqf) / "dumpsys.txt"
    if ds.exists():
        with ds.open("rb") as f:  # ~20 MB: đọc từng dòng tới dòng diskstats rồi dừng
            for line in f:
                if m := re.match(rb"Data-Free: (\d+)K / (\d+)K total", line):
                    info["storage_free"], info["storage_total"] = int(m[1]) << 10, int(m[2]) << 10
                    break
    return info


@lru_cache(maxsize=128)
def _ios_info(path: str, _mtime: float) -> dict:
    """Thông tin iPhone từ _ios_info.txt (ideviceinfo) đã thu. Cache theo mtime."""
    d = dict(re.findall(r"^(\w+): (.*?)\r?$", Path(path).read_text(errors="replace"), re.M))
    pt = d.get("ProductType", "")
    return {"name": IPHONE_PT.get(pt) or IPAD_PT.get(pt) or d.get("DeviceName") or pt or None,
            "model": d.get("ModelNumber") or pt or None,
            "os": f"iOS {d['ProductVersion']}" if d.get("ProductVersion") else None,
            "serial": d.get("SerialNumber") or None,
            "imei": d.get("InternationalMobileEquipmentIdentity") or None,
            "phone": d.get("PhoneNumber") or None}


def _dev_info(folder: Path) -> dict:
    """Thông tin máy đọc từ dữ liệu đã thu (không cần cắm lại máy); chưa thu / tệp hỏng -> {}."""
    try:
        gp = folder / "_aqf" / "getprop.txt"
        if gp.exists():
            ds = gp.parent / "dumpsys.txt"  # khóa cache gồm cả dumpsys: tệp này ghi sau getprop trong lúc đóng image
            return _android_info(str(gp.parent), max(gp.stat().st_mtime, ds.stat().st_mtime if ds.exists() else 0))
        ios = folder / "_ios_info.txt"
        if ios.exists():
            return _ios_info(str(ios), ios.stat().st_mtime)
    except Exception:  # noqa: BLE001 - đang ghi dở / tệp hỏng: thẻ vẫn hiện, chỉ thiếu thông tin máy
        pass
    return {}


MODEL_IMG = DATA / "deviceimg" / "models"


def _model_file(q: str):
    """Ảnh trong thư mục models khớp tên máy: tên tệp trùng hẳn, hoặc các từ của tên tệp nằm trong tên máy và
    có đủ số hiệu model (vd tệp "Redmi K30 5G" cho máy "Xiaomi Redmi K30 5G"). Nhiều tệp khớp -> tên dài nhất."""
    tok = lambda s: set(re.findall(r"[a-z0-9]+", s.lower()))
    want = tok(q)
    nums = {w for w in want if re.search(r"\d", w)} - {"4g", "5g", "lte"}
    best = None
    for f in MODEL_IMG.rglob("*") if MODEL_IMG.is_dir() else ():
        if f.suffix.lower() not in (".jpg", ".jpeg", ".png", ".webp"):
            continue
        have = tok(f.stem)
        if have == want or (have and have <= want and nums <= have):
            if best is None or len(have) > len(tok(best.stem)):
                best = f
    return best


@app.get("/api/device-image")
def device_picture(serial: str = "", ios: bool = False, name: str = ""):
    """Ảnh thật đúng model: mã model -> tên thương mại (Google Play) -> ảnh trang Wikipedia khớp tên. 404 => FE hiện icon."""
    q = _device_query(serial, ios, name)
    if not q:
        raise HTTPException(404, "no model")
    ddir = DATA / "deviceimg"
    ddir.mkdir(parents=True, exist_ok=True)
    if own := _model_file(q):
        return FileResponse(own, headers={"Cache-Control": "public, max-age=3600"})
    fp = ddir / (hashlib.md5(("wiki|" + q).encode()).hexdigest() + ".img")  # khóa mới: bỏ qua ảnh Bing sai đã cache
    miss = fp.with_suffix(".none")
    if not fp.exists():
        if miss.exists() and time.time() - miss.stat().st_mtime < 3600:
            raise HTTPException(404, "no image")
        img = _wiki_image(q)
        if not img:
            miss.touch()  # không có ảnh chắc chắn đúng: 1 giờ sau mới tìm lại
            raise HTTPException(404, "no image")
        fp.write_bytes(img)
    head = fp.read_bytes()[:8]
    ctype = "image/jpeg"
    if head.startswith(b"\x89PNG"):
        ctype = "image/png"
    elif head.startswith(b"GIF"):
        ctype = "image/gif"
    elif head.startswith(b"\xff\xd8"):
        ctype = "image/jpeg"
    return Response(content=fp.read_bytes(), media_type=ctype,
                    headers={"Cache-Control": "public, max-age=86400"})

@app.get("/api/usb")
def usb_devices():
    """Thiết bị USB đang cắm trên máy chủ, đọc /sys (không cần adb). Chỉ trả điện thoại và ổ lưu trữ để tự điền form."""
    return usb_svc.list_usb_devices(android_svc.adb_devices())


_dev_state = dev_common.dev_state
_all_states = dev_common.all_states
_claim = dev_common.claim


class ImageReq(BaseModel):
    case: str
    device: str | None = None


class PullReq(BaseModel):
    case: str
    device: str
    serial: str | None = None


def _parse_estimate(ios: bool, out: str) -> dict:
    """iPhone: dung lượng đã dùng từ com.apple.disk_usage; Android: du -sk + số file của /sdcard."""
    if ios:
        kv = dict(l.split(": ", 1) for l in out.splitlines() if ": " in l)
        cap, free = kv.get("TotalDataCapacity", ""), kv.get("TotalDataAvailable", "")
        return {"bytes": int(cap) - int(free) if cap.isdigit() and free.isdigit() else 0, "files": None}
    w = out.split()
    return {"bytes": int(w[0]) << 10 if w and w[0].isdigit() else 0,
            "files": int(w[-1]) if len(w) > 1 and w[-1].isdigit() else None}


_est_cache: dict = {}  # shortcut: theo serial, không hết hạn; dữ liệu máy đổi nhiều thì thêm TTL


@app.get("/api/device/estimate")
def device_estimate(serial: str):
    """Dự kiến dữ liệu lấy được từ máy đang cắm, trước khi đóng image."""
    if serial in _est_cache:
        return _est_cache[serial]
    if disk := usb_svc.disk_of(serial, android_svc.adb_devices()):  # ổ USB / thẻ nhớ: chỉ phần đang dùng (không chép vùng trống)
        if not disk["size"]:
            raise HTTPException(503, "Khe chưa có thẻ nhớ")
        _est_cache[serial] = r = {"bytes": usb_svc.disk_used(f"/dev/{disk['block']}", disk["size"]), "files": None}
        return r
    ios = ios_svc.is_ios(serial)
    if not ios:
        why = android_svc.adb_ready(serial)
        if why:
            raise HTTPException(503, why)
    try:
        r = ios_svc.estimate_ios(serial) if ios else android_svc.estimate_android(serial)
    except (OSError, subprocess.SubprocessError) as e:
        raise HTTPException(503, dev_common.short_err(str(e)))
    if r.returncode:
        raise HTTPException(503, dev_common.short_err(r.stderr or r.stdout))
    est = _parse_estimate(ios, r.stdout)
    if est["bytes"]:
        _est_cache[serial] = est
    return est


def _acquire_worker(serial: str, case: str, device: str, dest: Path):
    """ĐÓNG IMAGE: kéo dữ liệu thô + thu thập hệ thống (androidqf), rồi đóng gói tar + manifest SHA256."""
    st = _dev_state(case, device)
    st.update(running=True, serial=serial, stage="imaging", phase="count", files=0, total_files=0, bytes=0,
              total_bytes=0, pct=0, done=False, error=None, log="Đang đếm dữ liệu trên máy…")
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
            n, s = usb_svc.collect_disk(disk, dest, st)
        elif ios_svc.is_ios(serial):
            n, s = ios_svc.collect_ios(serial, dest, st, sess_id)
        else:
            n, s, arc_path = android_svc.collect_android(serial, case, dest, st)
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
                st.update(stage="imaged", phase=None, running=False, done=True, pct=100,
                          image_sha256="", image_name=arc_path.name,
                          log=f"Đã đóng image: {arc_path.name} ({arc_size:,} bytes)")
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
        st.update(stage="imaged", phase=None, running=False, done=True, pct=100,
                  image_sha256=(pkg["sha256"] if pkg else None), image_name=(pkg["name"] if pkg else None),
                  log=f"Đã đóng image: {arc.name} ({arc.stat().st_size:,} bytes)")
    except Exception as e:  # noqa: BLE001
        msg = dev_common.short_err(str(e))
        st.update(running=False, phase=None, stage="new", error=msg, log=f"Lỗi: {msg[:200]}")
        if sess_id is not None:
            with get_conn() as c:
                c.execute(
                    "UPDATE sessions SET status='error', error=%s, finished_at=%s WHERE id=%s",
                    (str(e)[:200], indexer.now(), sess_id),
                )


def _extract_worker(case: str, device: str, dest: Path):
    """TRÍCH XUẤT: lập chỉ mục dữ liệu đã kéo về -> thành bằng chứng xem được (danh bạ, cuộc gọi, file...)."""
    st = _dev_state(case, device)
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
        _ai_wake.set()
    except Exception as e:  # noqa: BLE001 - báo nguyên trạng cho UI
        st.update(running=False, phase=None, stage="error", error=str(e)[:300], log=f"Lỗi trích xuất: {str(e)[:200]}")


_ai_wake = threading.Event()


def _ai_loop():
    while True:
        _ai_wake.wait(600)
        _ai_wake.clear()
        try:
            with get_conn() as c:
                retrieval.embed_pending(c)
                queue = indexer.ai_queue(c)
            while queue:
                case, device = queue[0]
                st = _dev_state(case, device)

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
        except Exception as e:  # noqa: BLE001 - lỗi một lượt không giết luồng nền; lần đánh thức sau làm tiếp
            print(f"AI nền lỗi: {type(e).__name__}: {e}")


@app.get("/api/phone/status")
def phone_status():
    """Trạng thái kết nối thiết bị ADB (cảnh báo chủ động): device sẵn sàng, unauthorized/offline = lỗi cần chú ý."""
    devs = android_svc.adb_devices()
    bad = [d for d in devs if d["state"] != "device"]
    return {"devices": devs, "bad": bad}


@app.get("/api/disk")
def block_devices():
    """Ổ đĩa vật lý máy chủ (NVMe/M.2, SATA, USB) đọc từ /sys/block. Chỉ nhận diện model/serial/dung lượng, không đọc nội dung."""
    return usb_svc.list_block_devices()


@app.get("/api/phone/sim")
def phone_sim(serial: str | None = None):
    """Thông tin: SIM/IMEI của thiết bị đang cắm (qua getprop, không cần root). serial bắt buộc khi nhiều thiết bị."""
    if not serial:
        serial = android_svc.adb_phone()
    _track_phone(serial)
    if not serial:
        raise HTTPException(400, "Chưa có điện thoại nào cho phép gỡ lỗi USB. Bấm 'Cho phép' trên màn hình điện thoại rồi thử lại.")
    return {"serial": serial, "props": android_svc.sim_props(serial)}


class DeviceActionReq(BaseModel):
    case: str
    device: str
    serial: str | None = None


def _resolve_serial(serial: str | None) -> str:
    serial = serial or android_svc.adb_phone()
    if not serial:
        raise HTTPException(400, "Chưa có điện thoại nào cho phép gỡ lỗi USB. Bấm 'Cho phép' trên màn hình điện thoại rồi thử lại.")
    return serial


def _ensure_device(case: str, device: str, serial: str, dtype: str = "phone"):
    """Thiết bị vào vụ án khi đóng image; lưu serial để nhận lại đúng máy sau khi rút cáp."""
    with get_conn() as c:
        old = c.execute(
            "SELECT serial FROM devices WHERE case_name=%s AND name=%s",
            (case, device),
        ).fetchone()
        if old and old.get("serial") and old["serial"] != serial:
            raise HTTPException(409, f"tên '{device}' đã dùng cho máy khác (serial {old['serial']}) trong vụ án này")
        c.execute(
            "INSERT INTO devices(case_name, name, type, serial, note, created_at) "
            "VALUES (%s, %s, %s, %s, NULL, %s) "
            "ON CONFLICT (case_name, name) DO UPDATE SET type=EXCLUDED.type, serial=EXCLUDED.serial",
            (case, device, dtype, serial, indexer.now()),
        )
        if not old:
            _audit(c, "device.create", f"{case}/{device}", dtype)


def _acquire_then_extract(serial: str, case: str, device: str, dest: Path):
    _acquire_worker(serial, case, device, dest)
    if _dev_state(case, device)["stage"] == "imaged":
        _extract_worker(case, device, dest)


def _not_extracted(case: str, device: str):
    """Máy đã trích xuất (có tệp trong index) thì không đóng image / kéo lại: cắm lại chỉ để xem, không tạo image mới."""
    with get_conn() as c:
        if c.execute("SELECT 1 FROM files WHERE collection=%s AND device=%s LIMIT 1", (case, device)).fetchone():
            raise HTTPException(409, "thiết bị đã trích xuất, không trích xuất lại")


@app.post("/api/device/image")
def device_image(req: DeviceActionReq):
    """ĐÓNG IMAGE: kéo dữ liệu thô + thu thập hệ thống, rồi đóng gói tar + manifest SHA256."""
    case, device = clean_name(req.case), clean_name(req.device)
    _not_extracted(case, device)
    serial = _resolve_serial(req.serial)
    disk = usb_svc.disk_of(serial, android_svc.adb_devices())
    if disk and not disk["size"]:
        raise HTTPException(400, "Khe chưa có thẻ nhớ")
    need = MIN_FREE + (2 * usb_svc.disk_used(f"/dev/{disk['block']}", disk["size"]) if disk else 0)
    if shutil.disk_usage(DATA).free < need:
        raise HTTPException(507, f"ổ dữ liệu không đủ chỗ (cần {need / 2**30:.0f} GB trống)")
    _ensure_device(case, device, serial, "hdd" if disk else "phone")
    dest = UPLOADS / case / device
    _claim(case, device, serial)
    threading.Thread(target=_acquire_then_extract, args=(serial, case, device, dest), daemon=True).start()
    with get_conn() as c:
        _audit(c, "device.image", f"{case}/{device}")
    return {"status": "started", "serial": serial}


class SyncReq(BaseModel):
    case: str
    devices: list[str]
    files: dict[str, list[int]] | None = None


# Đồng bộ về hệ thống trung tâm (Module 8): mỗi thiết bị gửi bản image (gói tar + manifest SHA-256) + metadata.
# shortcut: mới có hàng chờ (collection syncs, status pending); chưa gửi thật vì chưa có tài liệu API trung tâm —
# khi có API: luồng nền đọc syncs pending -> gửi từng khúc -> nhận xác nhận -> status done/error.
@app.get("/api/sync")
def sync_list(case: str):
    """Lần đồng bộ gần nhất của từng thiết bị trong vụ án."""
    with get_conn() as c:
        rows = c.execute("SELECT * FROM syncs WHERE case_name=%s ORDER BY id ASC", (clean_name(case),)).fetchall()
    last = {s["device"]: dict(s) for s in rows}
    return {"items": list(last.values())}


@app.post("/api/sync")
def sync_queue(req: SyncReq):
    """Đưa các thiết bị đã chọn vào hàng chờ đồng bộ: mỗi máy lấy gói image mới nhất đã xong."""
    case = clean_name(req.case)
    if not req.devices:
        raise HTTPException(400, "chưa chọn thiết bị")
    out = []
    with get_conn() as c:
        for device in dict.fromkeys(clean_name(d) for d in req.devices):
            pkg = c.execute(
                "SELECT id, name, sha256, size FROM packages WHERE source=%s AND status='done' ORDER BY id DESC LIMIT 1",
                (str(UPLOADS / case / device),),
            ).fetchone()
            fids = (req.files or {}).get(device)
            if not pkg:
                agg = c.execute(
                    "SELECT COUNT(*) AS cnt, COALESCE(SUM(size), 0) AS sz FROM files WHERE collection=%s AND device=%s",
                    (case, device),
                ).fetchone()
                if not agg["cnt"] and not (UPLOADS / case / device).is_dir():
                    out.append({"device": device, "status": "skipped", "error": "chưa có dữ liệu"})
                    continue
                pkg = {"id": None, "name": f"{device} (đã trích xuất)", "sha256": "", "size": int(agg["sz"] or 0)}
            if not fids:
                if pkg.get("sha256"):
                    dup = c.execute(
                        "SELECT * FROM syncs WHERE case_name=%s AND device=%s AND sha256=%s "
                        "AND status IN ('pending', 'sending') LIMIT 1",
                        (case, device, pkg["sha256"]),
                    ).fetchone()
                else:
                    dup = c.execute(
                        "SELECT * FROM syncs WHERE case_name=%s AND device=%s AND package_id IS NOT DISTINCT FROM %s "
                        "AND status IN ('pending', 'sending') LIMIT 1",
                        (case, device, pkg["id"]),
                    ).fetchone()
                if dup:
                    out.append(dict(dup))
                    continue
            row = c.execute(
                "INSERT INTO syncs(case_name, device, package_id, package_name, sha256, size, "
                "file_ids, file_count, status, error, created_at, finished_at) "
                "VALUES (%s, %s, %s, %s, %s, %s, %s::jsonb, %s, 'pending', NULL, %s, NULL) RETURNING *",
                (
                    case, device, pkg["id"], pkg["name"], pkg["sha256"], pkg.get("size", 0),
                    json.dumps(fids) if fids else None, len(fids) if fids else None, indexer.now(),
                ),
            ).fetchone()
            detail = f"{pkg['name']} ({len(fids)} tài liệu)" if fids else pkg["name"]
            _audit(c, "sync.queue", f"{case}/{device}", detail)
            out.append(dict(row))
    _sync_wake.set()
    return {"items": out}


# --- Gửi hàng chờ sang CDS: tài liệu nằm thẳng trong thư mục mang tên vụ án ---
CDS_URL = os.environ.get("CDS_URL", "").rstrip("/")
CDS_USER, CDS_PASS = os.environ.get("CDS_USER", ""), os.environ.get("CDS_PASS", "")
CDS_VAULT = os.environ.get("CDS_VAULT_ID") or None
CDS_PART = 90 * 2**20   # CDS nhận ≤95 MB mỗi request (trần tunnel); tệp lớn hơn gửi theo khúc
CDS_MAX = 500 * 2**20   # trần một tệp ghép khúc phía CDS
_sync_wake = threading.Event()


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):  # phiên hết hạn CDS trả 307 về /login: coi là lỗi để đăng nhập lại
        return None


_CDS_HTTP = urllib.request.build_opener(_NoRedirect)


class _Cds:
    def __init__(self):
        self.cookie = ""

    def login(self):
        r = urllib.request.Request(CDS_URL + "/api/auth/login", method="POST", headers={"Content-Type": "application/json"},
                                   data=json.dumps({"username": CDS_USER, "password": CDS_PASS}).encode())
        with _CDS_HTTP.open(r, timeout=30) as resp:
            # cookie có cờ Secure, gọi qua http nội bộ nên tự lấy từ Set-Cookie rồi gửi tay
            m = re.search(r"cds_session=[^;]+", " ".join(resp.headers.get_all("Set-Cookie") or []))
        if not m:
            raise RuntimeError("CDS không trả cookie đăng nhập")
        self.cookie = m.group(0)

    def req(self, method, path, body=None, ctype="application/json", retry=True):
        if isinstance(body, dict):
            body = json.dumps(body).encode()
        r = urllib.request.Request(CDS_URL + path, data=body, method=method,
                                   headers={"Cookie": self.cookie, **({"Content-Type": ctype} if body else {})})
        try:
            with _CDS_HTTP.open(r, timeout=300) as resp:
                return json.loads(resp.read() or b"{}")
        except urllib.error.HTTPError as e:
            if e.code in (307, 401) and retry:
                self.login()
                return self.req(method, path, body, ctype, False)
            raise RuntimeError(f"CDS {e.code}: {e.read()[:200].decode('utf-8', 'replace')}") from None

    def folder(self, name, parent):
        """Thư mục đúng tên dưới parent; có rồi thì dùng lại (kể cả do người tạo tay)."""
        for f in self.req("GET", "/api/cds/folders").get("folders", []):
            if f.get("name") == name and (f.get("parentId") or None) == parent:
                return f["id"]
        body = {"name": name, "parentId": parent, **({"vaultId": CDS_VAULT} if CDS_VAULT and not parent else {})}
        return self.req("POST", "/api/cds/folders", body)["folder"]["id"]

    def _form(self, fields, name, mime, data):
        b = uuid.uuid4().hex
        head = "".join(f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n' for k, v in fields.items())
        head += f'--{b}\r\nContent-Disposition: form-data; name="file"; filename="{name.replace(chr(34), "_")}"\r\nContent-Type: {mime}\r\n\r\n'
        return self.req("POST", "/api/cds/documents/upload", head.encode() + data + f"\r\n--{b}--\r\n".encode(),
                        f"multipart/form-data; boundary={b}")

    def upload(self, p: Path, folder, name: str):
        size, mime = p.stat().st_size, mimetypes.guess_type(p.name)[0] or "application/octet-stream"
        base = {"folderId": folder, "createdBy": "mf-96"}
        if size <= CDS_PART:
            return self._form(base, name, mime, p.read_bytes())["document"]
        if size > CDS_MAX:
            raise RuntimeError(f"{size >> 20} MB, vượt trần 500 MB của CDS")
        uid, off = uuid.uuid4().hex, 0
        with open(p, "rb") as f:
            while chunk := f.read(CDS_PART):
                last = off + len(chunk) >= size
                fields = {**base, "uploadId": uid, "offset": off, "total": size,
                          **({"final": "1", "name": name, "mimeType": mime} if last else {})}
                r = self._form(fields, name, mime, chunk)
                off += len(chunk)
        return r["document"]


def _sync_files(row) -> list[Path]:
    """Tệp đã tick; không tick -> tin nhắn, danh bạ, cuộc gọi, ghi chú đã trích."""
    if ids := row.get("file_ids"):
        with get_conn() as c:
            rows = c.execute(
                "SELECT path FROM files WHERE id = ANY(%s) AND collection = %s AND device = %s",
                (ids, row["case_name"], row["device"]),
            ).fetchall()
        return [Path(r["path"]) for r in rows]
    base = UPLOADS / row["case_name"] / row["device"]
    return sorted(p for sub in ("_chat", "_records") for p in (base / sub).rglob("*.txt"))


def _sync_send(row):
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
        except Exception as e:  # noqa: BLE001 - một tệp lỗi không dừng cả lượt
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
        _audit(c, "sync.send", f"{case}/{device}", f"CDS: {prog['sent']}/{prog['total']} tệp, lỗi {prog['failed']}")


def _sync_loop():
    with get_conn() as c:
        c.execute("UPDATE syncs SET status='pending' WHERE status='sending'")
    while True:
        _sync_wake.wait(60)
        _sync_wake.clear()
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
                _sync_send(dict(row))
            except Exception as e:  # noqa: BLE001
                with get_conn() as c:
                    c.execute(
                        "UPDATE syncs SET status='error', error=%s, finished_at=%s WHERE id=%s",
                        (f"{e}"[:300], indexer.now(), row["id"]),
                    )


@app.post("/api/device/extract")
def device_extract(req: DeviceActionReq):
    """TRÍCH XUẤT: lập chỉ mục dữ liệu đã kéo về -> thành bằng chứng xem được."""
    case, device = clean_name(req.case), clean_name(req.device)
    dest = UPLOADS / case / device
    if not dest.is_dir():
        raise HTTPException(400, "chưa đóng image cho thiết bị này")
    _claim(case, device)  # dữ liệu đã nằm trên máy chủ: không cần cắm máy
    threading.Thread(target=_extract_worker, args=(case, device, dest), daemon=True).start()
    with get_conn() as c:
        _audit(c, "device.extract", f"{case}/{device}")
    return {"status": "started"}


@app.get("/api/device/status")
def device_status():
    """Trạng thái đang/vừa chạy của TỪNG thiết bị (song song được), khóa theo vụ án/thiết bị.
    Trạng thái lâu dài (đã có image / đã trích xuất) nằm ở /api/devices, suy từ dữ liệu thật."""
    return {"items": list(_all_states().values())}


# Giữ /api/pull + /api/pull/status cho tương thích với CaseDetail cũ.
@app.post("/api/pull")
def pull_phone(req: PullReq):
    if any(s["running"] for s in _all_states().values()):
        raise HTTPException(409, "đang kéo dữ liệu, chờ xong")
    case, device = clean_name(req.case), clean_name(req.device)
    _not_extracted(case, device)
    serial = _resolve_serial(req.serial)
    _ensure_device(case, device, serial)
    if shutil.disk_usage(DATA).free < MIN_FREE:
        raise HTTPException(507, "ổ dữ liệu sắp đầy (< 5 GB trống)")
    dest = UPLOADS / case / device
    _claim(case, device, serial)
    threading.Thread(target=_acquire_then_extract, args=(serial, case, device, dest), daemon=True).start()
    with get_conn() as c:
        _audit(c, "pull.start", f"{case}/{device}")
    return {"status": "started", "serial": serial}


@app.get("/api/pull/status")
def pull_status():
    """Tương thích cũ: trả trạng thái của thiết bị đang chạy (hoặc mới nhất)."""
    states = [s for s in _all_states().values()]
    active = next((s for s in states if s["running"]), None) or (states[-1] if states else None)
    if not active:
        return {"running": False, "device": None, "phase": None, "files": 0, "total_files": 0, "bytes": 0,
                "total_bytes": 0, "pct": 0, "done": False, "error": None, "log": ""}
    s = dict(active)
    if s["phase"] == "index":
        s["index"] = index_status()
    return s


# Thực thể lấy bằng regex (không gọi LLM): nhanh, không bịa. Mỗi liên kết giữ dòng bằng chứng (file, vị trí, câu gốc).
ENTITY_RE = {
    "phone": re.compile(r"(?<![\d.])(?:\+84|84|0)(?:[ .-]?\d){9}(?![\d])"),
    "email": re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+"),
    "plate": re.compile(r"\b\d{2}[A-Z]{1,2}\d?[- ]?\d{3}\.?\d{2}\b"),
    "imei": re.compile(r"IMEI\D{0,8}(\d{15})\b", re.I),
}
CONTACT_RE = re.compile(r'"name"\s*:\s*"([^"]{1,60})"\s*,\s*"phone"\s*:\s*"([^"]{6,20})"')  # danh bạ JSON
LOC_RE = re.compile(r"^(.{1,80}? dòng \d+):\s*")  # "csv dòng 3: ..." / "Sheet1 dòng 5: ..." do indexer thêm
CONTACT = "Lưu trong danh bạ"
RELS = [(n, re.compile(rx, re.I)) for n, rx in (  # loại liên kết, xét theo thứ tự trên "tên file + dòng"
    (CONTACT, r"danh.?b[aạ]|contact"),
    ("Thông tin máy", r"th[oô]ng.?tin.?m[aá]y|thuê bao|\bsim\b|imei|tài khoản (icloud|google|zalo)"),
    ("Email", r"e-?mail|thư điện tử"),
    ("Tin nhắn", r"tin.?nh[aắ]n|\bsms\b|zalo|messenger"),
    ("Cuộc gọi", r"cu[oộ]c.?g[oọ]i|g[oọ]i (đi|đến|nhỡ)|\bcall"),
    ("Giao dịch", r"giao.?d[iị]ch|chuy[eể]n (kho[aả]n|ti[eề]n)|momo|s[oố] ti[eề]n"),
    ("Ghi hình", r"camera|ghi h[iì]nh"),
)]
RANK = {n: i for i, (n, _) in enumerate(RELS)}


def norm_entity(t, v):
    if t == "phone":
        d = re.sub(r"\D", "", v)
        return "0" + d[2:] if d.startswith("84") else d
    if t == "plate":
        return re.sub(r"[\s.-]", "", v).upper()
    return v.lower() if t == "email" else v


def line_links(fname, line):
    """Một dòng dữ liệu -> (thực thể, loại liên kết, tên danh bạ {giá trị: tên}, câu gốc, vị trí trong file)."""
    found = list(dict.fromkeys((t, norm_entity(t, m.group(m.lastindex or 0)))
                               for t, rx in ENTITY_RE.items() for m in rx.finditer(line)))
    if not found:
        return None
    m = LOC_RE.match(line)
    text = line[m.end():] if m else line
    rel = next((n for n, rx in RELS if rx.search(fname + " " + line)), "Nhắc tới")
    names = {norm_entity("phone", p): n for n, p in CONTACT_RE.findall(line)}
    if rel == CONTACT and not names:  # danh bạ CSV "Lan | 0987654321 | lan@x.com": ô chữ đầu tiên là tên
        name = next((c.strip() for c in text.split(" | ") if re.search(r"[^\W\d_]", c) and not re.search(r"[\d@]", c)), None)
        names = {v: name[:60] for _, v in found} if name else {}
    return found, rel, names, text[:300], m.group(1) if m else None


def build_graph(case, devs, rows):
    """rows: (file_id, tên file, thiết bị, loc đoạn, chữ đoạn). Cạnh: thiết bị -> thực thể nó chứa;
    thực thể <-> thực thể cùng một dòng (cuộc gọi, giao dịch, danh bạ có cả SĐT + email...)."""
    known = {d["name"] for d in devs}
    ents, names, links = {}, {}, {}

    def link(a, b, rel, ev):
        e = links.setdefault((a, b) if a < b else (b, a), {"rels": {}, "ev": []})
        e["rels"][rel] = e["rels"].get(rel, 0) + 1
        if len(e["ev"]) < 30:  # đủ để đọc; tổng số vẫn đếm trong rels
            e["ev"].append(ev)

    for fid, fname, device, loc, text in rows:
        src = f"d:{device}" if device in known else "c"
        for line in text.split("\n"):
            r = line_links(fname, line)
            if not r:
                continue
            found, rel, nm, quote, line_loc = r
            names.update(nm)
            ev = {"id": fid, "file": fname, "loc": line_loc or loc, "text": quote}
            for t, v in found:
                ents.setdefault((t, v), set()).add(fid)
                link(src, f"e:{t}:{v}", rel, ev)
            # danh sách nhiều số trên một dòng (danh bạ JSON, liệt kê) không phải quan hệ giữa các số đó
            if 1 < len(found) <= 3 and not (rel == CONTACT and sum(t == "phone" for t, _ in found) > 1):
                for i, (t1, v1) in enumerate(found):
                    for t2, v2 in found[i + 1:]:
                        link(f"e:{t1}:{v1}", f"e:{t2}:{v2}", rel, ev)
    nodes = [{"id": "c", "type": "case", "label": case}]
    nodes += [{"id": f"d:{d['name']}", "type": "device", "dtype": d["type"], "label": d["name"], "files": d["count"]}
              for d in devs]
    nodes += [{"id": f"e:{t}:{v}", "type": t, "label": v, "name": names.get(v), "files": len(fs)}
              for (t, v), fs in ents.items()]
    edges = [{"from": "c", "to": f"d:{d['name']}", "rels": [["Thu giữ", 1]], "n": 1, "ev": []} for d in devs]
    edges += [{"from": a, "to": b, "rels": sorted(e["rels"].items(), key=lambda x: RANK.get(x[0], 99)),
               "n": sum(e["rels"].values()), "ev": e["ev"]} for (a, b), e in links.items()]
    return {"nodes": nodes, "edges": edges}


@app.get("/api/graph")
def graph(case: str):
    """Sơ đồ quan hệ của vụ án: vụ án -> thiết bị -> SĐT/email/biển số/IMEI; bấm cạnh xem dòng bằng chứng."""
    with get_conn() as c:
        devs = indexer.devices(c, case)["items"]
        if not devs and not any(item["name"] == case for item in indexer.cases(c)):
            raise HTTPException(404, "không có vụ án")
        rows = c.execute(
            "SELECT f.id, f.name, f.device, c.loc, c.text FROM chunks c JOIN files f ON f.id = c.file_id "
            "WHERE f.collection = %s ORDER BY f.id, c.seq LIMIT 20000",
            (case,),
        ).fetchall()
    return build_graph(case, devs, [(r["id"], r["name"], r["device"], r["loc"], r["text"]) for r in rows])


@app.get("/api/graph/all")
def graph_all():
    """Sơ đồ mọi vụ án: vụ án -> thiết bị -> SĐT/email/biển số/IMEI."""
    nodes, edges, seen = {}, {}, {}
    with get_conn() as c:
        all_cases = indexer.cases(c)
    for item in all_cases:
        case = item["name"]

        def ren(i):
            return f"c:{case}" if i == "c" else f"d:{case}:{i[2:]}" if i.startswith("d:") else i

        g = graph(case)
        for n in g["nodes"]:
            i = ren(n["id"])
            if i in nodes:
                nodes[i]["files"] = (nodes[i].get("files") or 0) + (n.get("files") or 0)
                nodes[i]["name"] = nodes[i].get("name") or n.get("name")
            else:
                nodes[i] = {**n, "id": i}
            if i.startswith("e:"):
                seen.setdefault(i, set()).add(case)
        for e in g["edges"]:
            k = (ren(e["from"]), ren(e["to"]))
            old = edges.get(k)
            if old:
                rels = dict(old["rels"])
                for r, n in e["rels"]:
                    rels[r] = rels.get(r, 0) + n
                old.update(rels=sorted(rels.items(), key=lambda x: RANK.get(x[0], 99)), n=old["n"] + e["n"],
                           ev=(old["ev"] + e["ev"])[:30])
            else:
                edges[k] = {**e, "from": k[0], "to": k[1]}
    for i, cs in seen.items():
        nodes[i]["cases"] = len(cs)
    return {"nodes": list(nodes.values()), "edges": list(edges.values())}


@app.get("/api/files/{file_id}")
def file_detail(file_id: int = FileId):
    with get_conn() as c:
        f = indexer.get_file(c, file_id)
    if not f:
        raise HTTPException(404, "không có file")
    return with_urls(f)


def start_scan(folder, collection, busy_msg="đang index, thử lại sau", device=None):
    global current_thread
    with lock:
        if current_thread and current_thread.is_alive():
            raise HTTPException(409, busy_msg)
        current_thread = threading.Thread(target=indexer.scan, args=(str(folder), str(DATA), None, collection, device),
                                          daemon=True)
        current_thread.start()
    return {"status": "started", "folder": str(folder)}


def clean_name(s):
    """Tên thư mục/file an toàn: bỏ ký tự cấm của Windows, '..', NUL; cắt 60."""
    return re.sub(r'[\\/:*?"<>|\x00]|\.\.', "_", s.strip())[:60].strip(" .")


@app.post("/api/index")
def start_index(req: IndexReq):
    folder = Path(req.folder.replace("\x00", "").strip()).resolve()
    if not req.folder.strip() or not folder.is_dir():
        raise HTTPException(400, "thư mục không tồn tại")
    if not allowed(folder):
        raise HTTPException(400, "chỉ index thư mục dưới /evidence hoặc thư mục tải lên")
    col = (req.collection or "").strip()[:60] or None
    if req.device:
        with get_conn() as c:
            if not col or req.device not in [d["name"] for d in indexer.devices(c, col)["items"]]:
                raise HTTPException(400, "thiết bị không thuộc vụ án")
    return start_scan(folder, col, device=req.device or None)


@app.post("/api/upload")
def upload(collection: str = Form(...), device: str | None = Form(None), files: list[UploadFile] = File([])):
    collection = clean_name(collection)
    if not collection:
        raise HTTPException(400, "thiếu tên bộ dữ liệu")
    if not files:
        raise HTTPException(400, "chưa chọn file")
    if device:
        with get_conn() as c:
            if device not in [d["name"] for d in indexer.devices(c, collection)["items"]]:
                raise HTTPException(400, "thiết bị không thuộc vụ án")
    if shutil.disk_usage(DATA).free < MIN_FREE:
        raise HTTPException(507, "ổ dữ liệu sắp đầy (< 5 GB trống)")
    uploads = UPLOADS
    folder = uploads / collection / device if device else uploads / collection
    folder.mkdir(parents=True, exist_ok=True)
    saved_paths: list[str] = []
    for f in files:
        parts = [p for p in (clean_name(x) for x in (f.filename or "").replace("\\", "/").split("/")) if p] or ["file"]
        sub, name = folder.joinpath(*parts[:-1]), parts[-1]
        stem, ext = os.path.splitext(name)
        dest, n = sub / name, 1
        while dest.exists():
            n += 1
            dest = sub / f"{stem}_{n}{ext}"
        if not dest.resolve().is_relative_to(uploads):
            raise HTTPException(400, "tên file không hợp lệ")
        sub.mkdir(parents=True, exist_ok=True)
        size = 0
        with dest.open("wb") as out:
            while buf := f.file.read(1 << 20):
                size += len(buf)
                if size > UPLOAD_MAX:
                    break
                out.write(buf)
        if size > UPLOAD_MAX:
            dest.unlink()
            raise HTTPException(413, f"{name} vượt quá {UPLOAD_MAX >> 20} MB")
        saved_paths.append(str(dest))
    with get_conn() as c:
        indexer.ensure_case(c, collection)
    try:
        r = start_scan(folder, collection, f"đã lưu {len(files)} file vào {folder}, nhưng đang index; bấm Index lại sau",
                       device or None)
    except HTTPException as e:
        if e.status_code != 409:
            raise
        def _index_uploaded():
            with get_conn() as c:
                for p in saved_paths:
                    try:
                        indexer.index_one(c, llm, p, str(DATA), collection, device or None, ai=False)
                    except Exception:
                        pass
        threading.Thread(target=_index_uploaded, daemon=True).start()
        r = {"status": "started", "folder": str(folder)}
    return {"saved": len(files), **r}


@app.get("/api/index/status")
def index_status():
    return indexer.last_run() or {"status": "idle"}


# câu hỏi tổng quan/đếm: chunk truy hồi không đủ -> kèm danh mục rút gọn
OVERVIEW = re.compile(r"bao nhiêu|mấy (file|ảnh|video|tài liệu|tệp)|tóm tắt|tổng quan|liệt kê|danh sách|thống kê|đếm|tất cả", re.I)


@app.post("/api/ask")
def ask(req: AskReq):
    cols = list(dict.fromkeys(c for c in [req.collection, *req.extra[:10]] if c)) or None
    where = "WHERE collection = ANY(%s)" if cols else ""
    with get_conn() as c:
        counts = {
            r["kind"]: r["n"]
            for r in c.execute(f"SELECT kind, COUNT(*) AS n FROM files {where} GROUP BY kind", (cols,) if cols else ()).fetchall()
        }
        if cols and not counts:
            raise HTTPException(400, "vụ án chưa có tài liệu")
        chunks = retrieval.search(c, req.question, cols)
        catalog = (
            [f for col in cols for f in indexer.list_files(c, None, None, 1, 150, col)["items"]][:150]
            if cols else indexer.list_files(c, None, None, 1, 150)["items"]
        ) if not chunks or OVERVIEW.search(req.question) else []
    try:
        answer, sent = llm.answer(req.question, chunks, [m.model_dump() for m in req.history[-6:]], catalog, counts)
    except llm.LLMError as e:
        raise HTTPException(502, str(e))
    sources = []
    cited = retrieval.cite(answer, sent, [f["id"] for f in catalog])
    if cited:
        with get_conn() as c:
            for i, loc in cited.items():
                f = indexer.get_file(c, i)
                if f:
                    f = with_urls(f)
                    sources.append({**{k: f.get(k) for k in ("id", "name", "kind", "thumb_url", "file_url", "caption")}, "loc": loc})
    return {"answer": answer, "sources": sources}


@app.get("/file/{file_id}")
def serve_file(file_id: int = FileId):
    with get_conn() as c:
        f = indexer.get_file(c, file_id)
    p = Path(f["path"]).resolve() if f else None
    if not p or not allowed(p) or not p.is_file():
        raise HTTPException(404, "file không tồn tại")
    return FileResponse(p, headers={"Content-Security-Policy": "sandbox"})


@app.get("/api/fileref")
def file_ref(p: str, thumb: bool = False):
    """Tệp đã index theo đường dẫn (ảnh/video/thoại gắn trong tin nhắn) -> chuyển tới /thumb hoặc /file."""
    with get_conn() as c:
        r = c.execute("SELECT id, thumb FROM files WHERE path = %s", (p,)).fetchone()
    if not r:
        raise HTTPException(404, "tệp chưa được index")
    return RedirectResponse(f"/thumb/{r['id']}" if thumb and r["thumb"] else f"/file/{r['id']}")


@app.get("/thumb/{file_id}")
def serve_thumb(file_id: int = FileId):
    with get_conn() as c:
        f = indexer.get_file(c, file_id)
    p = DATA / f["thumb"] if f and f["thumb"] else None
    if not p or not p.is_file():
        raise HTTPException(404, "không có thumbnail")
    return FileResponse(p)


def _cpu_times():
    with open("/proc/stat") as f:
        v = [int(x) for x in f.readline().split()[1:]]
    return v[3] + v[4], sum(v)  # (idle + iowait, tổng)


@app.get("/api/system")
def system():
    """Trạng thái máy cho Dashboard; /proc trong container là của host nên đây là số của cả máy."""
    i0, t0 = _cpu_times()
    time.sleep(0.25)
    i1, t1 = _cpu_times()
    with open("/proc/meminfo") as f:
        mem = {k: int(v.split()[0]) << 10 for k, v in (line.split(":", 1) for line in f)}
    disk = shutil.disk_usage(DATA)
    gpu = None
    try:  # GPU cấp qua docker-compose; NVML có thể mất khi host reload systemd -> trả None thay vì 500
        out = subprocess.run(["nvidia-smi", "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu",
                              "--format=csv,noheader,nounits"], capture_output=True, text=True, timeout=3, check=True).stdout
        name, util, used, total, temp = [x.strip() for x in out.splitlines()[0].split(",")]
        gpu = {"name": name, "util": int(util), "mem_used": int(used) << 20, "mem_total": int(total) << 20, "temp": int(temp)}
    except (OSError, subprocess.SubprocessError, ValueError, IndexError):
        pass
    return {
        "cpu": round(100 * (1 - (i1 - i0) / max(t1 - t0, 1))),
        "cores": os.cpu_count(),
        "load": os.getloadavg()[0],
        "ram": {"used": mem["MemTotal"] - mem["MemAvailable"], "total": mem["MemTotal"]},
        "disk": {"used": disk.used, "total": disk.total},
        "gpu": gpu,
    }


USERNAME = re.compile(r"[a-z0-9._-]{3,32}")


def _pw_hash(pw: str, salt: bytes) -> str:
    return salt.hex() + ":" + hashlib.scrypt(pw.encode(), salt=salt, n=2**14, r=8, p=1).hex()


class UserReq(BaseModel):
    username: str
    password: str


@app.get("/api/users")
def list_users():
    with get_conn() as c:
        return [dict(r) for r in c.execute("SELECT username, created_at FROM users ORDER BY created_at ASC").fetchall()]


@app.post("/api/users")
def create_user(req: UserReq):
    u = req.username.strip().lower()
    if not USERNAME.fullmatch(u):
        raise HTTPException(400, "tên đăng nhập 3-32 ký tự: chữ không dấu, số, dấu . _ -")
    if not 8 <= len(req.password) <= 128:
        raise HTTPException(400, "mật khẩu 8-128 ký tự")
    created = indexer.now()
    try:
        with get_conn() as c:
            c.execute(
                "INSERT INTO users(username, pw_hash, created_at) VALUES (%s, %s, %s)",
                (u, _pw_hash(req.password, os.urandom(16)), created),
            )
    except psycopg.errors.UniqueViolation:
        raise HTTPException(409, "tên đăng nhập đã tồn tại")
    return {"username": u, "created_at": created}


@app.post("/api/login")
def login(req: UserReq):
    with get_conn() as c:
        if not c.execute("SELECT 1 FROM users LIMIT 1").fetchone():
            return {"username": req.username.strip(), "open": True}
        u = req.username.strip().lower()
        row = c.execute("SELECT username, pw_hash FROM users WHERE username=%s", (u,)).fetchone()
    if not row or not hmac.compare_digest(row["pw_hash"], _pw_hash(req.password, bytes.fromhex(row["pw_hash"].partition(":")[0]))):
        raise HTTPException(401, "sai tên đăng nhập hoặc mật khẩu")
    return {"username": u, "open": False}


@app.post("/api/image")
def create_image(req: ImageReq):
    """Đóng gói thư mục chứng cứ của vụ (toàn vụ hoặc 1 thiết bị) thành tar + manifest SHA256."""
    case, device = clean_name(req.case), (clean_name(req.device) if req.device else "")
    src = UPLOADS / case if not device else UPLOADS / case / device
    if not src.is_dir():
        raise HTTPException(400, "không tìm thấy thư mục chứng cứ")

    def worker():
        try:
            packaging.create_package(case, src, PACKAGES)
        except Exception:  # noqa: BLE001
            pass

    threading.Thread(target=worker, daemon=True).start()
    with get_conn() as c:
        _audit(c, "package.create", case)
    return {"status": "started"}


@app.get("/api/images")
def list_images(case: str):
    case = clean_name(case)
    with get_conn() as c:
        return [
            dict(r) for r in c.execute(
                "SELECT id, source, name, size, sha256, status, error, created_at "
                "FROM packages WHERE case_name=%s ORDER BY id DESC",
                (case,),
            ).fetchall()
        ]


@app.get("/api/images/{img_id}/file")
def download_image(img_id: int = PathParam(ge=1)):
    with get_conn() as c:
        row = c.execute("SELECT name FROM packages WHERE id=%s", (img_id,)).fetchone()
    if not row:
        raise HTTPException(404, "không tồn tại")
    f = PACKAGES / row["name"]
    if not f.is_file():
        raise HTTPException(404, "chưa có file gói")
    return FileResponse(f, media_type="application/x-tar", filename=row["name"])


@app.post("/api/images/{img_id}/verify")
def verify_image(img_id: int = PathParam(ge=1)):
    """So manifest vs archive; cập nhật trạng thái package."""
    with get_conn() as c:
        row = c.execute("SELECT name FROM packages WHERE id=%s", (img_id,)).fetchone()
    if not row:
        raise HTTPException(404, "không tồn tại")
    name = row["name"]
    arc = PACKAGES / name
    stem = name.removesuffix(".tar.gz").removesuffix(".tar")
    man = PACKAGES / f"{stem}.manifest.json"
    if not (arc.is_file() and man.is_file()):
        raise HTTPException(400, "chưa có file gói hoặc manifest")
    ok, mism = packaging.verify_package(arc, man)
    status = "verified" if ok else "corrupt"
    with get_conn() as c:
        c.execute(
            "UPDATE packages SET status=%s, error=%s WHERE id=%s",
            (status, ", ".join(mism) if mism else None, img_id),
        )
    return {"status": status, "mismatches": mism[:50], "count": len(mism)}


def _audit(c, action, target, detail=""):
    c.execute(
        "INSERT INTO audit_log(created_at, action, target, detail) VALUES (%s, %s, %s, %s)",
        (indexer.now(), action, target, detail or ""),
    )


_last_phone = {"serial": None}


def _track_phone(serial):
    """Ghi audit khi serial thiết bị ADB thay đổi (connect/disconnect)."""
    prev = _last_phone["serial"]
    if serial and serial != prev:
        with get_conn() as c:
            _audit(c, "phone.connect", serial)
    elif not serial and prev:
        with get_conn() as c:
            _audit(c, "phone.disconnect", prev)
    _last_phone["serial"] = serial


@app.get("/api/audit")
def list_audit(limit: int = Query(50, ge=1, le=200)):
    with get_conn() as c:
        return [dict(r) for r in c.execute("SELECT * FROM audit_log ORDER BY id DESC LIMIT %s", (limit,)).fetchall()]


def _csv(headers, rows):
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(headers)
    w.writerows(rows)
    return PlainTextResponse(buf.getvalue(), media_type="text/csv; charset=utf-8-sig")


@app.get("/api/sessions")
def list_sessions(case: str = ""):
    with get_conn() as c:
        if case:
            rows = c.execute(
                "SELECT id, case_name, device, operator, started_at, finished_at, bytes, status, error, "
                "backup_password, backup_encryption FROM sessions WHERE case_name=%s ORDER BY id DESC LIMIT 50",
                (clean_name(case),),
            ).fetchall()
        else:
            rows = c.execute(
                "SELECT id, case_name, device, operator, started_at, finished_at, bytes, status, error, "
                "backup_password, backup_encryption FROM sessions ORDER BY id DESC LIMIT 50"
            ).fetchall()
        return [dict(r) for r in rows]


@app.get("/api/export/report")
def export_report(case: str = ""):
    """Báo cáo thu tập 1 vụ án: từng thiết bị + loại tài liệu, số file, dung lượng."""
    case = clean_name(case)
    with get_conn() as c:
        if case:
            rows = c.execute(
                "SELECT f.device, f.kind, COUNT(*) AS n, SUM(f.size) AS sz "
                "FROM files f WHERE f.collection=%s GROUP BY f.device, f.kind",
                (case,),
            ).fetchall()
        else:
            rows = c.execute(
                "SELECT f.device, f.kind, COUNT(*) AS n, SUM(f.size) AS sz "
                "FROM files f GROUP BY f.device, f.kind"
            ).fetchall()
    out, tot_f, tot_b = [], 0, 0
    for r in rows:
        out.append([r["device"] or "(chưa gán)", r["kind"], r["n"], r["sz"] or 0])
        tot_f += r["n"]
        tot_b += r["sz"] or 0
    if tot_f:
        out.append(["TỔNG", "", tot_f, tot_b])
    return _csv(["Thiết bị", "Loại tài liệu", "Số file", "Dung lượng (byte)"], out)


@app.get("/api/export/devices")
def export_devices():
    with get_conn() as c:
        agg = {
            (r["collection"], r["device"]): (r["n"], r["sz"] or 0)
            for r in c.execute(
                "SELECT collection, device, COUNT(*) AS n, SUM(size) AS sz "
                "FROM files WHERE device IS NOT NULL GROUP BY collection, device"
            ).fetchall()
        }
        devs = c.execute(
            "SELECT case_name, name, type, note, created_at FROM devices ORDER BY case_name ASC, name ASC"
        ).fetchall()
    rows = [(d["case_name"], d["name"], d["type"], d["note"], d["created_at"], *agg.get((d["case_name"], d["name"]), (0, 0)))
            for d in devs]
    return _csv(["Vụ án", "Thiết bị", "Loại", "Ghi chú", "Tạo lúc", "Số file", "Dung lượng (Bytes)"], rows)


@app.get("/api/export/images")
def export_images():
    with get_conn() as c:
        pkgs = c.execute(
            "SELECT case_name, name, source, size, sha256, status, created_at, error FROM packages ORDER BY id DESC"
        ).fetchall()
    rows = [[p[k] for k in ("case_name", "name", "source", "size", "sha256", "status", "created_at", "error")] for p in pkgs]
    return _csv(["Vụ án", "Tên gói", "Nguồn", "Kích thước (B)", "SHA-256", "Trạng thái", "Tạo lúc", "Lỗi"], rows)


@app.get("/api/export/audit")
def export_audit():
    with get_conn() as c:
        auds = c.execute("SELECT created_at, action, target, detail FROM audit_log ORDER BY id DESC").fetchall()
    rows = [[a[k] for k in ("created_at", "action", "target", "detail")] for a in auds]
    return _csv(["Thời gian", "Hành động", "Đối tượng", "Chi tiết"], rows)


@app.get("/{path:path}")  # SPA fallback: /chat, /evidence... trả index.html của React; phải khai báo cuối cùng
def spa(path: str):
    if not (DIST / "index.html").is_file() or path.startswith(("api/", "file/", "thumb/", "assets/")):
        raise HTTPException(404)
    f = (DIST / path).resolve()
    if f.is_file() and f.is_relative_to(DIST.resolve()):  # file tĩnh ở gốc dist: chat-bg.png, favicon.svg...
        return FileResponse(f)
    return FileResponse(DIST / "index.html")
