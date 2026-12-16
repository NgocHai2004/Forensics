"""Evidence files browsing, stats, upload, indexing, and serving endpoints."""
import json
import os
import re
import shutil
import threading
import time
from pathlib import Path
from urllib.parse import quote

from fastapi import APIRouter, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, RedirectResponse
from pydantic import BaseModel

from data_pipeline.etl import indexer
from data_pipeline.rag import llm

from ..core.config import DATA, MIN_FREE, UPLOAD_MAX, UPLOADS, allowed, clean_name
from ..core.db import get_conn
from ..services import acquisition, common as dev_common
from .deps import FileId, audit, to_trash, with_urls

router = APIRouter()


class IndexReq(BaseModel):
    folder: str
    collection: str | None = None
    device: str | None = None


class FileDelReq(BaseModel):
    case: str
    id: int


_STORE_CASE = """CASE
  WHEN STRPOS(path, '/_chat/') > 0 THEN 'chat'
  WHEN STRPOS(path, '/_aqf/') > 0 OR name = 'sim.txt' THEN 'system'
  WHEN LOWER(LTRIM(ext, '.')) = 'apk' THEN 'apk'
  WHEN LOWER(LTRIM(ext, '.')) IN ('zip','rar','7z','tar','gz','tgz','bz2','xz') THEN 'archive'
  WHEN LOWER(LTRIM(ext, '.')) IN ('sqlite','sqlite3','db','plist','json','xml') THEN 'appdata'
  ELSE kind END"""
_STORE_SQL = "SELECT " + _STORE_CASE + " AS k, COUNT(*) AS n, COALESCE(SUM(size), 0) AS size FROM files WHERE collection = %s {dev} {cloud} GROUP BY k"
STORE_KEYS = ("chat", "image", "video", "audio", "document", "archive", "apk", "appdata", "system", "other")
_CLOUD_SQL = "AND (" + " OR ".join(
    f"LOWER(path) LIKE '%%{k}%%'"
    for k in ("cloud", "dropbox", "onedrive", "skydrive", "mobile documents", "com.google.android.apps.docs", "com.google.android.apps.photos")
) + ")"

OBJ_KW = {
    "person": ("người", "khuôn mặt", "trẻ em", "học sinh", "phụ nữ", "đàn ông", "em bé", "selfie", "khẩu trang", "đám đông"),
    "vehicle": ("xe máy", "ô tô", "xe hơi", "xe tải", "xe đạp", "biển số", "phương tiện"),
    "qr": ("qr", "mã vạch", "barcode"),
    "paper": ("tài liệu", "văn bản", "giấy tờ", "hóa đơn", "biên lai", "căn cước", "cccd", "chứng minh", "hợp đồng"),
    "money": ("chuyển tiền", "giao dịch", "ngân hàng", "momo", "thanh toán", "số tiền", "tiền mặt", "pos"),
    "screen": ("màn hình", "giao diện", "ứng dụng", "đăng nhập", "mật khẩu", "app"),
}
OBJ_KEYS = (*OBJ_KW, "gps", "text", "other")

_APPS = (
    ("zingalo", "Zalo"), ("zalo", "Zalo"), ("facebook.messenger", "Messenger"), ("facebook.orca", "Messenger"),
    ("facebook", "Facebook"), ("telegram", "Telegram"), ("whatsapp", "WhatsApp"), ("tencent.xin", "WeChat"),
    ("wechat", "WeChat"), ("tencent.mm", "WeChat"), ("linecorp", "LINE"), ("naver.line", "LINE"),
    ("instagram", "Instagram"), ("musically", "TikTok"), ("zhiliaoapp", "TikTok"), ("tiktok", "TikTok"),
    ("viber", "Viber"), ("skype", "Skype"), ("imessage", "Tin nhắn iMessage"),
)
_SRC_RE = re.compile(r"/_ios_files/([^/]+)/|/sdcard/(?:Android/(?:data|media|obb)/([^/]+)/|([^/]+)/)")


def _objs(tags, ocr, lat):
    try:
        t = json.loads(tags or "[]")
    except ValueError:
        t = []
    t = "\n".join(str(x).lower() for x in t) if isinstance(t, list) else ""
    o = (ocr or "").lower()
    hit = [k for k, kw in OBJ_KW.items() if any(w in (f"{t}\n{o}" if k == "qr" else t) for w in kw)]
    if lat is not None:
        hit.append("gps")
    if o.strip():
        hit.append("text")
    return hit or ["other"]


def _src(path: str) -> str:
    if dk := re.search(r"/_disk_files/p\d+/(?:([^/]+)/)?", path):
        return {"dcim": "Camera / Ảnh", "$orphanfiles": "Tệp đã xoá"}.get((dk[1] or "").lower(), dk[1] or "Thư mục gốc")
    if "/_records/man_hinh_" in path or "/_aqf/screen/" in path:
        return "Agent"
    if "/_records/" in path:
        return "Ghi chú" if "/_records/ghi_chu/" in path else "Danh bạ & Cuộc gọi"
    if c := re.search(r"/_chat/([^/]+)", path):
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


def _scan_files(collection, device, store, cloud, q, date_from, date_to, src=None, gps=False):
    if store and store not in STORE_KEYS:
        raise HTTPException(400, "store không hợp lệ")
    w, a = (["1=1"], []) if collection == "__all__" else (["collection = %s"], [collection])
    for cond, v in (
        ("device = %s", device),
        ("substr(COALESCE(taken_at, mtime), 1, 10) >= %s", date_from),
        ("substr(COALESCE(taken_at, mtime), 1, 10) <= %s", date_to),
    ):
        if v:
            w.append(cond)
            a.append(v)
    if gps:
        w.append("lat IS NOT NULL AND lon IS NOT NULL")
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


@router.get("/api/stats")
def stats():
    with get_conn() as c:
        return indexer.stats(c)


@router.get("/api/files")
def files(
    kind: str | None = None,
    q: str | None = None,
    collection: str | None = None,
    device: str | None = None,
    path: str | None = None,
    app: str | None = None,
    page: int = Query(1, ge=1),
    limit: int = Query(60, ge=1, le=200),
):
    if app:
        from .devices import APP_SQL
        if app not in APP_SQL or not collection:
            raise HTTPException(400, "app/collection không hợp lệ")
        where = ("1=1" if collection == "__all__" else "collection=%s") + (" AND device=%s" if device else "") + f" AND ({APP_SQL[app]})"
        args = ([collection] if collection != "__all__" else []) + ([device] if device else [])
        with get_conn() as c:
            total = c.execute(f"SELECT COUNT(*) AS n FROM files WHERE {where}", args).fetchone()["n"]
            rows = c.execute(f"SELECT * FROM files WHERE {where} ORDER BY COALESCE(taken_at, mtime) DESC LIMIT %s OFFSET %s",
                             [*args, limit, (page - 1) * limit]).fetchall()
        return {"items": [with_urls(dict(x)) for x in rows], "total": total, "page": page, "limit": limit}
    with get_conn() as c:
        r = indexer.list_files(c, kind, q, page, limit, None if collection == "__all__" else collection, device, path)
    r["items"] = [with_urls(f) for f in r["items"]]
    return r


@router.get("/api/files/stats")
def files_stats(collection: str, device: str | None = None, cloud: bool = False):
    by = {k: {"n": 0, "size": 0} for k in STORE_KEYS}
    with get_conn() as c:
        if collection == "__all__":
            q_sql = _STORE_SQL.replace("WHERE collection = %s", "WHERE 1=1")
            rows = c.execute(
                q_sql.format(dev="AND device = %s" if device else "", cloud=_CLOUD_SQL if cloud else ""),
                [device] if device else [],
            ).fetchall()
        else:
            rows = c.execute(
                _STORE_SQL.format(dev="AND device = %s" if device else "", cloud=_CLOUD_SQL if cloud else ""),
                [collection] + ([device] if device else []),
            ).fetchall()
    for r in rows:
        k = r["k"]
        by[k if k in by else "other"] = {"n": r["n"], "size": r["size"]}
    return {"by": by, "n": sum(x["n"] for x in by.values()), "size": sum(x["size"] for x in by.values())}


@router.get("/api/files/objects")
def files_objects(
    collection: str, device: str | None = None, store: str | None = None, cloud: bool = False,
    q: str | None = None, date_from: str | None = None, date_to: str | None = None, src: str | None = None,
    gps: bool = False,
):
    c = dict.fromkeys((*OBJ_KEYS, "all"), 0)
    for _, objs, _s in _scan_files(collection, device, store, cloud, q, date_from, date_to, src, gps):
        if objs:
            c["all"] += 1
            for k in objs:
                c[k] += 1
    return c


@router.get("/api/locations")
def api_locations(collection: str, device: str = ""):
    pts = []
    with get_conn() as c:
        sql = "SELECT path, name, lat, lon, mtime, taken_at, device FROM files WHERE " + ("1=1" if collection == "__all__" else "collection = %s") + " AND lat IS NOT NULL AND lon IS NOT NULL"
        args: list = [] if collection == "__all__" else [collection]
        if device:
            sql += " AND device = %s"
            args.append(device)
        sql += " ORDER BY COALESCE(taken_at, mtime) DESC LIMIT 2000"
        for row in c.execute(sql, args).fetchall():
            t = row["taken_at"] or row["mtime"] or ""
            pts.append({
                "time": str(t)[:19].replace("T", " "),
                "lat": float(row["lat"]),
                "lon": float(row["lon"]),
                "source": f"EXIF ({row['device'] or ''})".strip(),
                "detail": row["name"],
                "path": row["path"],
            })
    exif_paths = {p["path"] for p in pts}
    if collection == "__all__":
        dev_dirs = [p for cdir in (UPLOADS.iterdir() if UPLOADS.is_dir() else []) if cdir.is_dir() for p in cdir.iterdir() if p.is_dir() and (not device or p.name == device)]
    else:
        base = UPLOADS / collection
        dev_dirs = [base / device] if device else [d for d in base.iterdir() if d.is_dir()] if base.is_dir() else []
    for dd in dev_dirs:
        rec = dd / "_records"
        if rec.is_dir():
            for vf in sorted(rec.glob("vi_tri*.txt")):
                for line in vf.read_text(encoding="utf-8", errors="replace").splitlines()[1:]:
                    parts = [x.strip() for x in line.split("|")]
                    if len(parts) >= 2:
                        m = re.search(r"([-+]?\d+\.\d+)\s*,\s*([-+]?\d+\.\d+)", parts[1])
                        if m:
                            detail, path = parts[3] if len(parts) > 3 else "", str(vf)
                            if vf.name.startswith("vi_tri_anh_ios"):
                                img = dd / "_ios_files/CameraRollDomain/Media" / detail
                                if str(img) in exif_paths:
                                    continue  # đã có điểm EXIF của chính tệp này
                                # bật Ảnh iCloud: bản gốc chỉ có trên iCloud, máy giữ ảnh thu nhỏ Thumbnails/V2/<đường dẫn>/xxxx.JPG
                                thumbs = sorted((dd / "_ios_files/CameraRollDomain/Media/PhotoData/Thumbnails/V2" / detail).glob("*.JPG"))
                                path, detail = (str(img), img.name) if img.is_file() else (str(thumbs[0]), Path(detail).name) if thumbs else (path, Path(detail).name)
                            pts.append({
                                "time": parts[0],
                                "lat": float(m[1]),
                                "lon": float(m[2]),
                                "source": parts[2] if len(parts) > 2 else vf.stem,
                                "detail": detail,
                                "path": path,
                                "thumb": f"/api/fileref?p={quote(path)}&thumb=1",
                            })
        chat_dir = dd / "_chat"
        if chat_dir.is_dir():
            for cf in chat_dir.rglob("*.txt"):
                for line in cf.read_text(encoding="utf-8", errors="replace").splitlines()[1:]:
                    if "[Vị trí]" not in line and "latitude" not in line:
                        continue
                    m = re.search(r"\(?([-+]?\d+\.\d+)\s*,\s*([-+]?\d+\.\d+)\)?", line)  # Zalo/Telegram ghi "[Vị trí] lat, lon" không ngoặc
                    if m:
                        parts = [x.strip() for x in line.split("|", 3)]
                        pts.append({
                            "time": parts[0] if parts else "",
                            "lat": float(m[1]),
                            "lon": float(m[2]),
                            "source": f"Chat ({cf.parent.name})",
                            "detail": f"{parts[1]} -> {parts[2]}" if len(parts) >= 3 else cf.name,
                            "path": str(cf),
                        })
        for mdir in (dd / "_records", dd / "_aqf/screen"):
            if not mdir.is_dir():
                continue
            for mf in sorted(mdir.glob("man_hinh_maps*.txt")):
                for ts, place in _maps_search_entries(mf.read_text(encoding="utf-8", errors="replace")):
                    coords = _forward_geocode(place)
                    if coords:
                        pts.append({
                            "time": ts,
                            "lat": coords[0],
                            "lon": coords[1],
                            "source": "Google Maps",
                            "detail": place,
                            "path": str(mf),
                        })
                break
            else:
                continue
            break
    pts.sort(key=lambda x: x["time"], reverse=True)
    return {"points": pts[:8000]}


@router.get("/api/files/apps")
def files_apps(collection: str, device: str | None = None, cloud: bool = False):
    w, a = ("1=1", []) if collection == "__all__" else ("collection = %s", [collection])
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
    _HIGH_APPS = (
        "agent", "danh bạ & cuộc gọi", "zalo", "messenger", "facebook", "telegram",
        "whatsapp", "wechat", "viber", "skype", "imessage", "tin nhắn",
    )
    _MEDIA_DIRS = (
        "camera / ảnh", "dcim", "pictures", "video", "movies", "documents",
        "tài liệu", "tải về", "download", "recordings", "ghi âm", "music",
    )
    _LOW_PFX = (
        "com.heytap.", "com.coloros.", "com.oplus.", "com.miui.", "com.xiaomi.",
        "com.samsung.", "com.android.", "com.google.android.", "com.mediatek.",
        "com.qualcomm.", "hệ thống", "khác", "cache", ".thumb", "android",
    )

    _GOOGLE_BROWSER = ("maps", "googlequicksearchbox", "youtube", "chrome", "opera", "coccoc", "browser")

    def _app_rank(r: dict):
        name_l = r["src"].lower()
        by = r["by"]
        if name_l == "khác":
            tier = 3
        elif "chat" in by or any(k in name_l for k in _HIGH_APPS):
            tier = 0
        elif any(k in name_l for k in _GOOGLE_BROWSER) or any(k in name_l for k in _MEDIA_DIRS):
            tier = 1
        elif any(name_l.startswith(px) or px in name_l for px in _LOW_PFX):
            tier = 3
        elif any(k in by for k in ("image", "video", "audio", "document")):
            tier = 2
        else:
            tier = 2
        return (tier, -r["size"], -r["n"], name_l)

    return sorted(({"src": s, **o} for s, o in out.items()), key=_app_rank)


@router.get("/api/files/sources")
def files_sources(
    collection: str, device: str | None = None, store: str | None = None, obj: str | None = None,
    cloud: bool = False, q: str | None = None, date_from: str | None = None, date_to: str | None = None,
    gps: bool = False,
):
    c: dict[str, int] = {}
    for _, objs, s in _scan_files(collection, device, store, cloud, q, date_from, date_to, gps=gps):
        if not obj or obj in (objs or ()):
            c[s] = c.get(s, 0) + 1
    return sorted(c.items(), key=lambda x: -x[1])


@router.get("/api/files/browse")
def files_browse(
    collection: str, device: str | None = None, store: str | None = None, obj: str | None = None,
    cloud: bool = False, q: str | None = None, date_from: str | None = None, date_to: str | None = None,
    src: str | None = None, page: int = Query(1, ge=1), limit: int = Query(200, ge=1, le=200), gps: bool = False,
):
    if obj and obj not in OBJ_KEYS:
        raise HTTPException(400, "obj không hợp lệ")
    ids = [i for i, objs, _s in _scan_files(collection, device, store, cloud, q, date_from, date_to, src, gps) if not obj or obj in (objs or ())]
    pick = ids[(page - 1) * limit:page * limit]
    rows: dict[int, dict] = {}
    if pick:
        with get_conn() as c:
            rows = {r["id"]: r for r in c.execute("SELECT * FROM files WHERE id = ANY(%s)", (pick,)).fetchall()}
    return {"items": [with_urls(rows[i]) for i in pick if i in rows], "total": len(ids), "page": page, "limit": limit}


@router.get("/api/files/{file_id}")
def file_detail(file_id: int = FileId):
    with get_conn() as c:
        f = indexer.get_file(c, file_id)
    if not f:
        raise HTTPException(404, "không có file")
    return with_urls(f)


@router.post("/api/files/delete")
def delete_file(req: FileDelReq):
    with acquisition.scan_lock:
        if acquisition.is_scan_running() or any(s["running"] for s in dev_common.all_states().values()):
            raise HTTPException(409, "đang index hoặc kéo dữ liệu, thử lại sau")
        with get_conn() as c:
            r = c.execute("SELECT path, thumb FROM files WHERE collection=%s AND id=%s", (req.case, req.id)).fetchone()
            if not r:
                raise HTTPException(404, "không có tài liệu")
            c.execute("DELETE FROM files WHERE id=%s", (req.id,))
            audit(c, "file.delete", f"{req.case}/{req.id}")
    return to_trash([(r["path"], r["thumb"])])


@router.post("/api/index")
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
    return acquisition.start_scan(folder, col, device=req.device or None)


@router.post("/api/upload")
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
        r = acquisition.start_scan(
            folder, collection, f"đã lưu {len(files)} file vào {folder}, nhưng đang index; bấm Index lại sau", device or None
        )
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


@router.get("/api/index/status")
def index_status():
    return indexer.last_run() or {"status": "idle"}


@router.get("/file/{file_id}")
def serve_file(file_id: int = FileId):
    with get_conn() as c:
        f = indexer.get_file(c, file_id)
    p = Path(f["path"]).resolve() if f else None
    if not p or not allowed(p) or not p.is_file():
        raise HTTPException(404, "file không tồn tại")
    return FileResponse(p, headers={"Content-Security-Policy": "sandbox"})


@router.get("/api/fileref")
def file_ref(p: str, thumb: bool = False):
    with get_conn() as c:
        r = c.execute("SELECT id, thumb FROM files WHERE path = %s", (p,)).fetchone()
    if not r:
        raise HTTPException(404, "tệp chưa được index")
    return RedirectResponse(f"/thumb/{r['id']}" if thumb and r["thumb"] else f"/file/{r['id']}")


@router.get("/thumb/{file_id}")
def serve_thumb(file_id: int = FileId):
    with get_conn() as c:
        f = indexer.get_file(c, file_id)
    p = DATA / f["thumb"] if f and f["thumb"] else None
    if not p or not p.is_file():
        raise HTTPException(404, "không có thumbnail")
    return FileResponse(p)



_COORD_RE = re.compile(r"([-+]?\d{1,2}\.\d{3,})\s*,\s*([-+]?\d{1,3}\.\d{3,})")
_GEO_CACHE_FILE = DATA / "geo_cache.json"
_geo_lock = threading.Lock()
_geo_cache: dict[str, list[str]] | None = None
_geo_pending: set[str] = set()


def _load_geo_cache() -> dict[str, list[str]]:
    global _geo_cache
    if _geo_cache is not None:
        return _geo_cache
    try:
        if _GEO_CACHE_FILE.is_file():
            _geo_cache = json.loads(_GEO_CACHE_FILE.read_text(encoding="utf-8"))
            return _geo_cache
    except Exception:
        pass
    _geo_cache = {}
    return _geo_cache


def _fetch_nominatim(lat: float, lon: float) -> tuple[str, str]:
    import urllib.request
    url = f"https://nominatim.openstreetmap.org/reverse?lat={lat}&lon={lon}&format=jsonv2&accept-language=vi"
    req = urllib.request.Request(url, headers={"User-Agent": "MobileForensic/1.0"})
    with urllib.request.urlopen(req, timeout=4) as resp:
        addr = json.loads(resp.read().decode("utf-8")).get("address") or {}
    loc1 = addr.get("city") or addr.get("state") or addr.get("province") or addr.get("country") or ""
    loc2 = (
        addr.get("city_district")
        or addr.get("district")
        or addr.get("county")
        or addr.get("town")
        or addr.get("suburb")
        or addr.get("village")
        or ""
    )
    return str(loc1).strip(), str(loc2).strip()


def _forward_geocode(query: str) -> tuple[float, float] | None:
    import urllib.request
    key = "fwd:" + query.strip().lower()
    cache = _load_geo_cache()
    if key in cache:
        val = cache[key]
        return (float(val[0]), float(val[1])) if isinstance(val, list) and len(val) >= 2 else None
    res: tuple[float, float] | None = None
    try:
        url = (
            "https://nominatim.openstreetmap.org/search?q="
            + quote(query.strip())
            + "&format=jsonv2&limit=1&countrycodes=vn&accept-language=vi"
        )
        req = urllib.request.Request(url, headers={"User-Agent": "MobileForensic/1.0"})
        with urllib.request.urlopen(req, timeout=4) as resp:
            arr = json.loads(resp.read().decode("utf-8"))
        if arr and isinstance(arr, list):
            lat, lon = float(arr[0]["lat"]), float(arr[0]["lon"])
            if -90 <= lat <= 90 and -180 <= lon <= 180:
                res = (lat, lon)
    except Exception:
        res = None
    try:
        with _geo_lock:
            cache[key] = [res[0], res[1]] if res else []
            _GEO_CACHE_FILE.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
    except Exception:
        pass
    time.sleep(1.0)
    return res


def _maps_search_entries(text: str) -> list[tuple[str, str]]:
    """Tách (time, place) từ man_hinh_maps*.txt; bỏ tên ngắn trùng nếu ngay sau có dòng 'tên ngắn, ...'."""
    raw: list[tuple[str, str]] = []
    for line in (text or "").splitlines()[1:]:
        parts = [x.strip() for x in line.split("|", 2)]
        if len(parts) >= 3 and parts[2]:
            raw.append((parts[0], parts[2]))
    out: list[tuple[str, str]] = []
    seen_q: set[str] = set()
    for i, (ts, place) in enumerate(raw):
        low = place.lower()
        if i + 1 < len(raw) and raw[i + 1][1].lower().startswith(low + ","):
            continue
        if low in seen_q:
            continue
        seen_q.add(low)
        out.append((ts, place))
    return out


def _warm_geo_cells(cells: list[tuple[str, float, float]]) -> None:
    cache = _load_geo_cache()
    changed = False
    for key, lat, lon in cells:
        try:
            l1, l2 = _fetch_nominatim(lat, lon)
            if l1 or l2:
                with _geo_lock:
                    cache[key] = [l1, l2]
                changed = True
        except Exception:
            pass
        finally:
            with _geo_lock:
                _geo_pending.discard(key)
        time.sleep(1.1)  # Nominatim chỉ cho ~1 yêu cầu/giây; nhanh hơn sẽ bị chặn (HTTP 629)
    if changed:
        try:
            with _geo_lock:
                _GEO_CACHE_FILE.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass


def _ios_photo_thumb(col: str, device: str | None, rel: str) -> str:
    """Ảnh thu nhỏ cho điểm GPS lấy từ Photos.sqlite: tệp gốc nếu còn trong máy, không thì ảnh thu nhỏ iCloud (Thumbnails/V2)."""
    media = UPLOADS / col / (device or "") / "_ios_files/CameraRollDomain/Media"
    t = media / "PhotoData/Thumbnails/V2" / rel
    # ảnh iCloud: Thumbnails/V2 giữ đúng đường dẫn tệp gốc, có khi là tệp .JPG, có khi là thư mục chứa xxxx.JPG
    for q in (media / rel, t, *(t.glob("*.JPG") if t.is_dir() else ())):
        if q.is_file():
            return f"/api/fileref?p={quote(str(q))}&thumb=1"
    return ""


_maploc_cache: dict[tuple, tuple] = {}  # (vụ, thiết bị) -> (chữ ký tệp, kết quả)


@router.get("/api/map/locations")
def list_locations(case: str, device: str | None = None):
    col = clean_name(case)
    # Quét toàn bộ chat (Zalo ~200k dòng) mất ~2 phút: chỉ tính lại khi tệp của vụ thay đổi.
    with get_conn() as c:
        sg = c.execute("SELECT COUNT(*) AS n, COALESCE(MAX(id), 0) AS mx, MAX(indexed_at) AS ix FROM files" + ("" if col == "__all__" else " WHERE collection=%s"), () if col == "__all__" else (col,)).fetchone()
    sig = (sg["n"], sg["mx"], str(sg["ix"]))
    hit = _maploc_cache.get((col, device))
    if hit and hit[0] == sig:
        return hit[1]
    out = _list_locations(col, device)
    _maploc_cache[(col, device)] = (sig, out)
    return out


def _list_locations(col: str, device: str | None) -> dict:
    items: list[dict] = []
    seen: set[tuple] = set()
    devs: set[str] = set()
    photo_paths: set[str] = set()  # ảnh đã có điểm EXIF -> điểm Photos.sqlite của chính ảnh đó không thêm nữa

    with get_conn() as c:
        sql_media = (
            "SELECT id, device, name, kind, mtime, lat, lon, thumb FROM files "
            "WHERE " + ("1=1" if col == "__all__" else "collection = %s") + " AND lat IS NOT NULL AND lon IS NOT NULL"
        )
        params: list = [] if col == "__all__" else [col]
        if device:
            sql_media += " AND device = %s"
            params.append(device)
        sql_media += " ORDER BY mtime ASC LIMIT 5000"
        for r in c.execute(sql_media, params):
            fid, dev, name, kind, mtime, lat, lon, thumb = r["id"], r["device"], r["name"], r["kind"], r["mtime"], r["lat"], r["lon"], r["thumb"]
            if not (-90 <= lat <= 90 and -180 <= lon <= 180) or (abs(lat) < 0.01 and abs(lon) < 0.01):
                continue
            d_lbl = dev or "Chưa phân thiết bị"
            t_str = str(mtime or "")[:19].replace("T", " ")
            k = (d_lbl, round(lat, 5), round(lon, 5), t_str[:16])
            if k in seen:
                continue
            seen.add(k)
            devs.add(d_lbl)
            photo_paths.add(name)
            items.append({
                "id": fid,
                "device": d_lbl,
                "lat": float(lat),
                "lon": float(lon),
                "time": t_str,
                "source": "Ảnh EXIF" if kind == "image" else ("Video GPS" if kind == "video" else kind),
                "detail": name,
                "thumb": f"/thumb/{fid}" if thumb else None,
                "url": f"/file/{fid}",
            })

        sql_txt = (
            "SELECT id, device, name, path, text_content FROM files "
            "WHERE collection = %s AND text_content IS NOT NULL "
            "AND (name LIKE 'vi_tri%%' OR path LIKE '%%/_chat/%%')"
        )
        t_params: list = [col]
        if device:
            sql_txt += " AND device = %s"
            t_params.append(device)
        for r in c.execute(sql_txt, t_params):
            fid, dev, name, fpath, txt = r["id"], r["device"], r["name"], r["path"], r["text_content"]
            d_lbl = dev or "Chưa phân thiết bị"
            is_chat = "/_chat/" in (fpath or "")
            for ln in str(txt).splitlines()[1:]:
                pts = [p.strip() for p in ln.split(" | ")]
                if len(pts) < 3:
                    continue
                t_str = pts[0] if len(pts[0]) >= 10 and pts[0][0].isdigit() else ""
                m = _COORD_RE.search(ln)
                if not m:
                    continue
                if name.startswith("vi_tri_anh_ios") and pts[-1].rsplit("/", 1)[-1] in photo_paths:
                    continue
                lat, lon = float(m[1]), float(m[2])
                if not (-90 <= lat <= 90 and -180 <= lon <= 180) or (abs(lat) < 0.01 and abs(lon) < 0.01):
                    continue
                k = (d_lbl, round(lat, 5), round(lon, 5), t_str[:16])
                if k in seen:
                    continue
                seen.add(k)
                devs.add(d_lbl)
                items.append({
                    "id": fid,
                    "device": d_lbl,
                    "lat": lat,
                    "lon": lon,
                    "time": t_str,
                    "source": f"Chat ({pts[1]})" if is_chat else (pts[2] if len(pts) > 2 else name),
                    "detail": pts[-1][:140],
                    "thumb": _ios_photo_thumb(col, dev, pts[-1]) if name.startswith("vi_tri_anh_ios") else None,
                    # điểm GPS của ảnh: mở đúng tệp ảnh (tệp gốc, không có thì ảnh thu nhỏ iCloud), không mở bảng vị trí
                    "url": (t.replace("/api/fileref?p=", "/api/fileref?p=").replace("&thumb=1", "") if (t := _ios_photo_thumb(col, dev, pts[-1])) else f"/file/{fid}") if name.startswith("vi_tri_anh_ios") else f"/file/{fid}",
                })

        sql_maps = (
            "SELECT id, device, name, path, text_content FROM files "
            "WHERE " + ("1=1" if col == "__all__" else "collection = %s") + " AND name LIKE 'man_hinh_maps%%' AND text_content IS NOT NULL"
        )
        m_params: list = [] if col == "__all__" else [col]
        if device:
            sql_maps += " AND device = %s"
            m_params.append(device)
        for r in c.execute(sql_maps, m_params):
            fid, dev, fname, fpath, txt = r["id"], r["device"], r["name"], r["path"], r["text_content"]
            d_lbl = dev or "Chưa phân thiết bị"
            for ts, place in _maps_search_entries(txt):
                m_ll = re.search(r"\((-?\d{1,2}\.\d{4,})\s*,\s*(-?\d{1,3}\.\d{4,})\)", place)
                coords = (float(m_ll.group(1)), float(m_ll.group(2))) if m_ll else _forward_geocode(place)
                if not coords:
                    continue
                lat, lon = coords
                k = (d_lbl, round(lat, 4), round(lon, 4), place.lower())
                if k in seen:
                    continue
                seen.add(k)
                devs.add(d_lbl)
                items.append({
                    "id": fid,
                    "device": d_lbl,
                    "lat": lat,
                    "lon": lon,
                    "time": ts,
                    "source": "Google Maps",
                    "detail": place[:140],
                    "thumb": None,
                    "url": f"/file/{fid}",
                })

    cache = _load_geo_cache()
    missing: list[tuple[str, float, float]] = []
    seen_missing: set[str] = set()
    for it in items:
        gkey = f"{it['lat']:.2f},{it['lon']:.2f}"
        pair = cache.get(gkey)
        if pair:
            it["loc1"], it["loc2"] = pair[0], pair[1]
        else:
            it["loc1"], it["loc2"] = "", ""
            if gkey not in seen_missing:
                seen_missing.add(gkey)
                with _geo_lock:
                    if gkey not in _geo_pending:
                        _geo_pending.add(gkey)
                        missing.append((gkey, it["lat"], it["lon"]))
    if missing:
        threading.Thread(target=_warm_geo_cells, args=(missing[:60],), daemon=True).start()
    items.sort(key=lambda x: x.get("time") or "")
    return {"items": items, "devices": sorted(devs)}
