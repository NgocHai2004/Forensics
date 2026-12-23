"""Case-local review, source tracking and evidence exports."""

import hashlib
import hmac
import io
import os
import re
from fastapi import UploadFile, APIRouter, Depends, HTTPException, Request, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field
from ..core.db import get_conn
from .sources import Source, enqueue
from .inspect_file import inspect_file
from ..services import parsers


def actor(request: Request):
    u = request.cookies.get("mf_session", "")
    token = request.cookies.get("mf_token", "")
    expected = hashlib.md5((u + os.getenv("MF_TOKEN_SALT", "mf")).encode()).hexdigest()
    if not u or not hmac.compare_digest(token.encode(), expected.encode()):
        raise HTTPException(401, "Vui lòng đăng nhập lại")
    with get_conn() as c:
        if not c.execute("SELECT 1 FROM users WHERE username=%s", (u,)).fetchone():
            raise HTTPException(401, "Phiên không hợp lệ")
    return u


router = APIRouter(prefix="/api/review", dependencies=[Depends(actor)])


router.add_api_route("/inspect/{fid}", inspect_file, methods=["GET"])


@router.get("/parsers")
def parser_list():
    return [dict(key=p.key, label=p.label, version=p.version) for p in parsers.PLUGINS] + [
        dict(key="records", label="Bản ghi hệ thống, Telegram, Messenger JSON và Takeout", version="1")
    ]


def case_id(c, case):
    row = c.execute("SELECT id FROM cases WHERE name=%s", (case,)).fetchone()
    if not row:
        raise HTTPException(404, "Không tìm thấy hồ sơ")
    return row["id"]


def event(c, cid, user, action, detail):
    c.execute(
        "INSERT INTO review_events(case_id,actor,action,detail) VALUES (%s,%s,%s,%s)",
        (cid, user, action, detail),
    )


class Mark(BaseModel):
    starred: bool
    note: str = Field(max_length=4000)
    tag: str = Field(max_length=100)
    sha256: str


@router.put("/marks/{fid}")
def mark(case: str, fid: int, item: Mark, user=Depends(actor)):
    with get_conn() as c:
        cid = case_id(c, case)
        row = c.execute(
            "SELECT sha256,name FROM files WHERE collection=%s AND id=%s FOR UPDATE", (case, fid)
        ).fetchone()
        if not row or item.sha256 != row["sha256"] or not item.sha256:
            raise HTTPException(409, "Nguồn đã thay đổi hoặc chưa có SHA-256")
        c.execute(
            """INSERT INTO review_notes VALUES (%s,%s,%s,%s,%s)
        ON CONFLICT(file_id) DO UPDATE SET digest=excluded.digest,starred=excluded.starred,note=excluded.note,tag=excluded.tag""",
            (fid, item.sha256, item.starred, item.note, item.tag),
        )
        event(
            c,
            cid,
            user,
            "Cập nhật ghi chú",
            f"#{fid} {row['name']} · {item.tag} · chọn báo cáo={item.starred}",
        )
    return item


class Transfer(BaseModel):
    device: str
    recipient: str = Field(min_length=1, max_length=120)
    reason: str = Field(min_length=1, max_length=600)


@router.post("/transfer")
def transfer(case: str, item: Transfer, user=Depends(actor)):
    with get_conn() as c:
        cid = case_id(c, case)
        if (
            not item.recipient.strip()
            or not item.reason.strip()
            or not c.execute(
                "SELECT 1 FROM devices WHERE case_name=%s AND name=%s", (case, item.device)
            ).fetchone()
        ):
            raise HTTPException(400, "Kiểm tra thiết bị, người nhận và lý do")
        event(c, cid, user, "Bàn giao", f"{item.device} → {item.recipient} · {item.reason}")
    return {"ok": True}


@router.post("/sources")
def source(case: str, item: Source, user=Depends(actor)):
    with get_conn() as c:
        cid = case_id(c, case)
    return enqueue(case, cid, user, item)


# Percent signs inside parameterized psycopg queries are escaped.
TYPE = """CASE WHEN strpos(f.path,'/_chat/')>0 OR f.name LIKE 'tin_nhan_sms%%' THEN 'chat'
 WHEN f.name LIKE 'danh_ba%%' THEN 'contacts' WHEN f.name LIKE 'cuoc_goi%%' THEN 'calls'
 WHEN f.name LIKE 'tai_khoan%%' THEN 'accounts' WHEN f.name LIKE 'vi_tri%%' THEN 'gps'
 ELSE f.kind END"""
APP = """CASE WHEN lower(f.path) LIKE '%%messenger%%' AND lower(f.path) NOT LIKE '%%telegram%%' THEN 'Messenger'
 WHEN lower(f.path) LIKE '%%facebook.orca%%' THEN 'Messenger'
 ELSE COALESCE(lower(substring(f.path from '(?i)(zalo|telegram|whatsapp_business|whatsapp|wechat|imessage|facebook|viber|instagram|tiktok|teams|linkedin|huawei|momo|grab|shopee|vietcombank|vietinbank)')),'') END"""
_RECOVERED_SQL = """(
    COALESCE((s.method IN ('deleted','carve') AND NOT starts_with(f.path,s.root||'/_derived')), FALSE)
    OR lower(f.path) LIKE '%%/_recovered_trash/%%'
    OR lower(f.path) LIKE '%%/_recovered_ott_cache/%%'
    OR lower(f.path) LIKE '%%/_records/thung_rac%%'
    OR lower(f.path) LIKE '%%/_records/cache_app_ott%%'
    OR lower(f.path) LIKE '%%/_records/sqlite_deleted%%'
    OR lower(f.path) LIKE '%%/_records/khoi_phuc_sqlite_deleted%%'
    OR lower(f.path) LIKE '%%/.trashed-%%'
    OR lower(f.path) LIKE '%%/.trash/%%'
    OR lower(f.path) LIKE '%%/$recycle.bin/%%'
)"""

BASE = """ FROM files f LEFT JOIN review_notes n ON n.file_id=f.id AND n.digest=f.sha256
 LEFT JOIN review_sources s ON s.case_id=%s AND starts_with(f.path,s.root||'/') WHERE f.collection=%s """
FIELDS = (
    """f.id,f.name,f.kind,f.path,f.device,f.size,f.sha256,f.mtime,f.taken_at,f.indexed_at,f.lat,f.lon,
 n.starred,n.note,n.tag,s.origin,CASE WHEN starts_with(f.path,s.root||'/_derived') THEN 'derived' ELSE s.method END AS method,s.sha256 AS source_hash,s.actor,s.started,
 """ + _RECOVERED_SQL + """ AS is_recovered,
 CASE WHEN s.method='carve' THEN 'Carving chữ ký'
 WHEN s.method='deleted' THEN 'Metadata ảnh RAW'
 WHEN lower(f.path) LIKE '%%/.trashed-%%' OR lower(f.path) LIKE '%%/_recovered_trash/%%' OR lower(f.path) LIKE '%%/_records/thung_rac%%' THEN 'Thùng rác thiết bị'
 WHEN lower(f.path) LIKE '%%/$recycle.bin/%%' OR lower(f.path) LIKE '%%/.trash/%%' OR lower(f.path) LIKE '%%/.trashes/%%' THEN 'Thùng rác PC'
 WHEN lower(f.path) LIKE '%%/_recovered_ott_cache/%%' OR lower(f.path) LIKE '%%/_records/cache_app_ott%%' THEN 'Cache app OTT'
 WHEN lower(f.path) LIKE '%%/_records/khoi_phuc_sqlite_deleted%%' OR lower(f.path) LIKE '%%/_records/sqlite_deleted%%' THEN 'SQLite Deleted'
 ELSE '' END AS recovery_source,
 left(f.text_content,3000) AS content,left(f.ocr_text,1500) AS ocr,left(f.caption,500) AS caption,
 """
    + TYPE
    + " AS category,"
    + APP
    + " AS app"
)


@router.get("/summary")
def summary(case: str):
    with get_conn() as c:
        cid = case_id(c, case)

        def rows(sql, *args):
            return c.execute(sql, args).fetchall()

        return dict(
            groups=rows(
                "SELECT "
                + TYPE
                + " AS category,"
                + APP
                + """ AS app,f.device,count(*) AS total,
            sum(f.size) AS bytes,count(*) FILTER(WHERE n.starred) AS marked,
            count(*) FILTER(WHERE f.ocr_text<>'') AS ocr,count(*) FILTER(WHERE f.ai_pending=1) AS pending,
            count(*) FILTER(WHERE """ + _RECOVERED_SQL + """) AS recovered,
            count(*) FILTER(WHERE NOT """ + _RECOVERED_SQL + """) AS extracted"""
                + BASE
                + " GROUP BY 1,2,3",
                cid,
                case,
            ),
            devices=rows("SELECT name,type,serial,note FROM devices WHERE case_name=%s ORDER BY name", case),
            sources=rows(
                "SELECT s.*,r.done,r.total FROM review_sources s LEFT JOIN LATERAL (SELECT done,total FROM index_runs WHERE folder=s.root ORDER BY id DESC LIMIT 1) r ON true WHERE s.case_id=%s ORDER BY s.id DESC",
                cid,
            ),
            events=rows("SELECT * FROM review_events WHERE case_id=%s ORDER BY id DESC LIMIT 300", cid),
            tasks=rows(
                """SELECT device,status,started_at,finished_at,files,bytes,error FROM sessions
            WHERE case_name=%s ORDER BY id DESC LIMIT 50""",
                case,
            ),
            sync=rows("SELECT device,status FROM syncs WHERE case_name=%s ORDER BY id DESC LIMIT 20", case),
        )


@router.get("/files")
def browse(
    case: str,
    q: str = "",
    category: str = "",
    device: str = "",
    app: str = "",
    start: str = "",
    end: str = "",
    mode: str = "",
    origin: str = "",
    page: int = Query(1, ge=1, le=1000000),
):
    with get_conn() as c:
        args = [case_id(c, case), case]
        sql = BASE
        for value, expr in [(category, TYPE), (device, "f.device"), (app, APP)]:
            if value:
                vals = [v for v in value.split(",") if v]
                if len(vals) == 1:
                    sql += " AND " + expr + "=%s"
                    args.append(vals[0])
                elif vals:
                    sql += " AND " + expr + " = ANY(%s)"
                    args.append(vals)
        if q.strip():
            sql += " AND strpos(lower(concat_ws(' ',f.name,f.path,f.text_content,f.ocr_text,f.caption,n.note,n.tag,f.sha256)),lower(%s))>0"
            args.append(q.strip())
        for value, op in [(start, ">="), (end, "<=")]:
            if value:
                sql += " AND left(coalesce(f.taken_at,f.mtime),10)" + op + "%s"
                args.append(value)
        sql += {
            "marked": " AND n.starred",
            "deleted": " AND " + _RECOVERED_SQL,
            "extracted": " AND NOT " + _RECOVERED_SQL,
            "databases": " AND (f.ext='sqlite' OR lower(f.name) ~ '[.](db|sqlite|sqlite3|sqlitedb)$')",
            "ocr": " AND f.ocr_text<>''",
            "duplicates": """ AND f.sha256<>'' AND EXISTS
                (SELECT 1 FROM files b WHERE b.collection=f.collection AND b.sha256=f.sha256 AND b.id<>f.id)""",
            "gps": " AND f.lat IS NOT NULL",
        }.get(mode, "")
        if origin == "recovered":
            sql += " AND " + _RECOVERED_SQL
        elif origin == "extracted":
            sql += " AND NOT " + _RECOVERED_SQL
        total = c.execute("SELECT count(*) AS n" + sql, args).fetchone()["n"]
        items = c.execute(
            "SELECT "
            + FIELDS
            + sql
            + " ORDER BY coalesce(f.taken_at,f.mtime) DESC,f.id DESC LIMIT 50 OFFSET %s",
            [*args, 50 * (page - 1)],
        ).fetchall()
        return dict(total=total, items=items)


FULL_FIELDS = (
    FIELDS.replace("left(f.text_content,3000)", "f.text_content")
    .replace("left(f.ocr_text,1500)", "f.ocr_text")
    .replace("left(f.caption,500)", "f.caption")
)


@router.get("/report/{fmt}")
def report(case: str, fmt: str, user=Depends(actor)):
    from docx import Document
    from openpyxl import Workbook
    from datetime import datetime, timezone

    if fmt == "jsonl":
        return full_export(case, user)
    if fmt not in ("docx", "xlsx", "pdf"):
        raise HTTPException(400, "Định dạng không hỗ trợ")
    with get_conn() as c:
        cid = case_id(c, case)
        rows = c.execute(
            "SELECT " + FULL_FIELDS + BASE + " AND n.starred ORDER BY f.id LIMIT 1001", (cid, case)
        ).fetchall()
        if not 1 <= len(rows) <= 1000:
            raise HTTPException(400, "Chọn từ 1 đến 1000 chứng cứ")
        title = f"Hồ sơ {case} · {user} · {datetime.now(timezone.utc).isoformat(timespec='seconds')}"
        cols = dict(
            id="ID",
            device="Thiết bị",
            name="Tên",
            path="Đường dẫn",
            sha256="SHA-256",
            origin="Nguồn nhập",
            source_hash="SHA-256 nguồn",
            method="Phương thức",
            actor="Tiếp nhận",
            started="Ngày nhập",
            mtime="Sửa đổi",
            taken_at="Thời gian ghi nhận",
            app="Ứng dụng",
            tag="Nhãn",
            note="Ghi chú",
            content="Nội dung đã lập chỉ mục",
            ocr="OCR (AI)",
        )
        out = io.BytesIO()

        def clean(v):
            return re.sub(r"[\x00-\x08\x0b-\x0c\x0e-\x1f]", "", str(v if v is not None else ""))

        if fmt == "pdf":
            from reportlab.pdfgen.canvas import Canvas
            from reportlab.pdfbase import pdfmetrics
            from reportlab.pdfbase.ttfonts import TTFont
            import textwrap

            pdfmetrics.registerFont(TTFont("DejaVu", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"))
            pdf = Canvas(out, pagesize=(595, 842))
            y = 0
            for row in rows:
                for k, label in cols.items():
                    if row[k] is None:
                        continue
                    for line in textwrap.wrap(label + " — " + clean(row[k]), 74):
                        if y < 50:
                            if y:
                                pdf.showPage()
                            pdf.setFont("DejaVu", 9)
                            y = 805
                            for head in textwrap.wrap(clean(title), 80):
                                pdf.drawString(36, y, head)
                                y -= 14
                            pdf.drawString(36, 25, str(pdf.getPageNumber()))
                            y -= 8
                        pdf.drawString(36, y, line)
                        y -= 13
                y = max(1, y - 14)
            pdf.save()
        elif fmt == "docx":
            doc = Document()
            doc.add_heading(clean(title), 0)
            for row in rows:
                doc.add_heading(clean(row["name"]), 1)
                for k, label in cols.items():
                    if row[k] is not None:
                        doc.add_paragraph(label + " — " + clean(row[k]))
            doc.save(out)
        else:
            book = Workbook()
            sheet = book.active
            sheet.append([clean(title)])
            sheet.append(list(cols.values()))
            for row in rows:
                values = [clean(row[k]) for k in cols]
                for start in range(0, max(map(len, values)), 32000):
                    sheet.append(
                        [
                            v[start : start + 32000] if start == 0 or i else str(row["id"])
                            for i, v in enumerate(values)
                        ]
                    )
                    for cell in sheet[sheet.max_row]:
                        cell.data_type = "s"
            book.save(out)
        event(
            c,
            cid,
            user,
            "Xuất " + fmt,
            str(len(rows)) + " chứng cứ · " + hashlib.sha256(out.getvalue()).hexdigest(),
        )
        return Response(
            out.getvalue(),
            media_type="application/octet-stream",
            headers={"Content-Disposition": f'attachment; filename="case-{cid}.{fmt}"'},
        )


@router.post("/upload")
def upload_source(
    case: str,
    device: str,
    method: str,
    file: UploadFile,
    expected: str = "",
    md5: bool = False,
    offset: int = 0,
    user=Depends(actor),
):
    from ..core.config import DATA, UPLOAD_MAX, MIN_FREE
    import shutil, tempfile
    from pathlib import Path
    from pydantic import ValidationError

    if method == "folder" or (file.size is not None and (file.size <= 0 or file.size > UPLOAD_MAX)):
        raise HTTPException(400, f"Kiểm tra loại tệp và giới hạn dung lượng tải lên (tối đa {UPLOAD_MAX >> 30} GB)")
    try:
        item = Source(
            path=Path(file.filename or "").name,
            device=device,
            method=method,
            expected=expected,
            md5=md5,
            offset=offset,
        )
    except ValidationError:
        raise HTTPException(400, "Thông tin nguồn không hợp lệ")
    with get_conn() as c:
        cid = case_id(c, case)
    if shutil.disk_usage(DATA).free < MIN_FREE + (file.size or 0):
        raise HTTPException(400, "Không đủ dung lượng")
    tmp_dir = DATA / "tmp"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=tmp_dir, delete=False) as f:
        path = Path(f.name)
        try:
            shutil.copyfileobj(file.file, f, 1 << 20)
            f.flush()
            if method in ("allocated", "deleted"):
                os.chown(path, 65534, 65534)
                os.chmod(path, 0o400)
            return enqueue(case, cid, user, item, path)
        except Exception:
            path.unlink(missing_ok=True)
            raise


@router.get("/timeline")
def timeline(
    case: str,
    mode: str = "timeline",
    peer: str = "",
    device: str = "",
    app: str = "",
    q: str = "",
    start: str = "",
    end: str = "",
    category: str = "",
    page: int = Query(1, ge=1, le=1000000),
):
    with get_conn() as c:
        args = [case_id(c, case), case]
        base = BASE
        for expr, value in (("f.device", device), (APP, app), (TYPE, category)):
            if value:
                vals = [v for v in value.split(",") if v]
                if len(vals) == 1:
                    base += " AND " + expr + "=%s"
                    args.append(vals[0])
                elif vals:
                    base += " AND " + expr + " = ANY(%s)"
                    args.append(vals)
        sql = """WITH events AS (SELECT f.id,coalesce(line.dt,f.taken_at,f.mtime) AS dt,line.body
        FROM files f LEFT JOIN LATERAL (
          SELECT left(t,19) AS dt,t AS body
          FROM regexp_split_to_table(CASE WHEN strpos(f.path,'/_records/')>0 OR strpos(f.path,'/_chat/')>0
            THEN regexp_replace(f.text_content,'^[[]Nguồn: [^]]+[]] *','','g') END, E'\\n') t
          WHERE t ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}'
        ) line ON true WHERE f.collection=%s),windowed AS (SELECT f.id,e.dt,e.body,count(*) OVER() AS total """ + base.replace(
            " WHERE f.collection", " JOIN events e ON e.id=f.id WHERE f.collection"
        )
        args.insert(0, case)
        if mode == "communications":
            sql += " AND (" + TYPE + ") IN ('calls','chat') AND e.body IS NOT NULL AND strpos(e.body,' | ')>0"
            if peer:
                sql += """ AND (split_part(e.body,' | ',2)=%s OR split_part(e.body,' | ',3)=%s
                  OR (f.name LIKE 'cuoc_goi%%' AND substring(split_part(e.body,' | ',2) from '[(]([^()]*)[)]$')=%s))"""
                args.extend([peer, peer, peer])
        if q:
            sql += " AND strpos(lower(concat_ws(' ',f.name,e.body,n.tag,n.note)),lower(%s))>0"
            args.append(q)
        for val, op in [(start, ">="), (end, "<=")]:
            if val:
                sql += " AND left(e.dt,10)" + op + "%s"
                args.append(val)
        # Paginate event IDs before fetching OCR, text and notes.
        sql += (
            " ORDER BY e.dt DESC,f.id DESC,e.body LIMIT 50 OFFSET %s) SELECT "
            + FIELDS
            + ",w.dt,w.body,w.total "
            + BASE.replace(" WHERE f.collection", " JOIN windowed w ON w.id=f.id WHERE f.collection")
        )
        rows = c.execute(
            sql + " ORDER BY w.dt DESC,f.id DESC,w.body", [*args, 50 * (page - 1), args[1], case]
        ).fetchall()
        return dict(items=rows, total=rows[0]["total"] if rows else 0)


def full_export(case, user):
    """Stream all marked index records without materializing the whole case."""
    import json
    from fastapi.responses import StreamingResponse

    with get_conn() as c:
        cid = case_id(c, case)

    def lines():
        digest = hashlib.sha256()
        count = 0
        with get_conn() as c:
            with c.transaction(), c.cursor(name="marked_export") as cur:
                cur.itersize = 25
                cur.execute("SELECT " + FULL_FIELDS + BASE + " AND n.starred ORDER BY f.id", (cid, case))
                for record in cur:
                    data = (json.dumps(record, ensure_ascii=False, default=str) + "\n").encode()
                    digest.update(data)
                    count += 1
                    yield data
            event(c, cid, user, "Xuất JSONL", f"{count} chứng cứ · {digest.hexdigest()}")

    return StreamingResponse(
        lines(),
        media_type="application/x-ndjson",
        headers={"Content-Disposition": f'attachment; filename="case-{cid}.jsonl"'},
    )


@router.get("/analysis")
def analysis(case: str, device: str = ""):
    """Phân tích tự động kiểu Oxygen Image Analyzer: CCCD/Thẻ, Tiền tệ, Tài liệu OCR, Ảnh chụp chat, Trùng lặp, GPS, SĐT & URL."""
    with get_conn() as c:
        cid = case_id(c, case)
        dev_sql = ""
        args = [cid, case]
        if device:
            vals = [v for v in device.split(",") if v]
            if len(vals) == 1:
                dev_sql = " AND f.device=%s"
                args.append(vals[0])
            elif vals:
                dev_sql = " AND f.device = ANY(%s)"
                args.append(vals)

        rules = [
            ("id_cards", "CCCD / CMND / Thẻ",
             "(f.kind='image' OR f.kind='document') AND concat_ws(' ',f.ocr_text,f.caption,f.name) ~* '(cccd|cmnd|căn cước|chứng minh|passport|hộ chiếu|visa|mastercard|thẻ tín dụng|công dân|\\m0[0-9]{11}\\M)'"),
            ("currency", "Tiền tệ / Giao dịch",
             "concat_ws(' ',f.ocr_text,f.caption,f.text_content,f.name) ~* '(\\mvnd\\M|\\mvnđ\\M|chuyển khoản|số tài khoản|tài khoản ngân hàng|momo|vietcombank|vietinbank|techcombank|bidv|agribank|tpbank|mb bank|ngân hàng)'"),
            ("documents", "Tài liệu / Văn bản OCR",
             "f.kind='document' OR (f.kind='image' AND length(f.ocr_text) >= 40)"),
            ("screenshots", "Ảnh chụp màn hình / Chat",
             "f.kind='image' AND (lower(f.path) ~ '(screenshot|screen_|zalo|messenger|telegram|whatsapp)' OR lower(f.caption) ~ '(screenshot|chat|tin nhắn|hội thoại)')"),
            ("duplicates", "Trùng lặp SHA-256",
             "f.sha256 <> '' AND f.sha256 IN (SELECT sha256 FROM files WHERE collection=%s AND sha256<>'' GROUP BY sha256 HAVING count(*)>1)"),
            ("gps", "Có tọa độ GPS",
             "f.lat IS NOT NULL AND f.lon IS NOT NULL"),
        ]

        categories = []
        for key, label, cond in rules:
            q_args = list(args)
            if key == "duplicates":
                q_args.append(case)
            cnt = c.execute(f"SELECT count(*) AS n {BASE} {dev_sql} AND ({cond})", q_args).fetchone()["n"]
            samples = c.execute(
                f"SELECT {FIELDS} {BASE} {dev_sql} AND ({cond}) ORDER BY f.id DESC LIMIT 20",
                q_args,
            ).fetchall()
            categories.append({"key": key, "label": label, "count": cnt, "items": samples})

        # Trích xuất số điện thoại VN & URL phổ biến từ OCR / text_content
        txt_rows = c.execute(
            f"SELECT left(f.ocr_text,2000) AS ocr, left(f.text_content,2000) AS txt {BASE} {dev_sql} AND (f.ocr_text<>'' OR f.text_content<>'') ORDER BY f.id DESC LIMIT 500",
            args,
        ).fetchall()
        phones: dict[str, int] = {}
        urls: dict[str, int] = {}
        phone_re = re.compile(r"(?:\+84|0)(?:3|5|7|8|9)\d{8}\b")
        url_re = re.compile(r"https?://[^\s<>\x22\x27\)\]]{4,120}", re.I)
        for r in txt_rows:
            blob = (r.get("ocr") or "") + " " + (r.get("txt") or "")
            for m in phone_re.findall(blob):
                phones[m] = phones.get(m, 0) + 1
            for u in url_re.findall(blob):
                urls[u] = urls.get(u, 0) + 1

        top_phones = [{"value": k, "count": v} for k, v in sorted(phones.items(), key=lambda x: -x[1])[:30]]
        top_urls = [{"value": k, "count": v} for k, v in sorted(urls.items(), key=lambda x: -x[1])[:30]]
        return {"categories": categories, "phones": top_phones, "urls": top_urls}
