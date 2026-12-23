"""Quét thư mục media -> SQLite (FTS5) + thumbnail + caption qua llm.describe_image
+ bảng chunks có vị trí (docs/CONTRACT-multimodal.md mục 3)."""
import base64
import csv
import hashlib
import json
import os
import pickle
import re
import shutil
import sqlite3
import stat
import subprocess
import sys
import tempfile
import threading
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from concurrent.futures import ThreadPoolExecutor

from app.core.db import get_conn, init_schema
from datetime import datetime, timedelta
from io import BytesIO, StringIO

from PIL import Image, ImageOps
from pillow_heif import register_heif_opener

register_heif_opener()  # ảnh iPhone HEIC/HEIF: Pillow không tự đọc được (trước đây lỗi UnidentifiedImageError)

Image.MAX_IMAGE_PIXELS = 40_000_000  # ảnh điện thoại < 50 Mpx; chặn decompression bomb (image_meta raise khi vượt)

KINDS = {
    "image": "jpg jpeg png gif webp bmp tif tiff heic heif",
    "video": "mp4 mov mkv avi webm 3gp m4v",
    "audio": "mp3 m4a wav aac ogg opus amr flac",
    "document": "txt md csv json log xml plist pdf doc docx xls xlsx ppt pptx rtf odt ods odp zip apk jar sqlite jwt",
}
EXT_KIND = {e: k for k, exts in KINDS.items() for e in exts.split()}
TEXT_EXTS = {"txt", "md", "csv", "json", "log", "xml"}
ARCHIVE_EXTS = {"zip", "apk", "jar"}
SNIFF_EXTS = {"db", "sqlite", "sqlite3", "sqlitedb", "storedata", "db3", "plist", "log"}  # đuôi hay không khớp nội dung (btsnoop .log là nhị phân): xem byte đầu
SNIFF = [(b"\xff\xd8\xff", "jpg"), (b"\x89PNG", "png"), (b"GIF8", "gif"), (b"BM", "bmp"), (b"%PDF", "pdf"),
         (b"SQLite format 3\x00", "sqlite"), (b"bplist00", "plist"), (b"PK\x03\x04", "zip"), (b"ID3", "mp3"), (b"OggS", "ogg"),
         (b"fLaC", "flac"), (b"#!AMR", "amr")]
CONVERT_EXTS = {"doc", "rtf", "odt", "xls", "ods", "ppt", "odp"}  # -> docx/xlsx/pptx qua dịch vụ convert
MAX_TEXT = 50000  # ký tự lưu vào files.text_content
MAX_EXTRACT = 2_000_000  # ponytail: tối đa 2M ký tự/file vào chunks; nâng nếu có tài liệu lớn hơn cần hỏi
MAX_OCR_PAGES = 50
MAX_FRAMES = 30
AI_MIN_SIDE = 256  # ảnh có cạnh dài <= 256px (icon, sticker, avatar) không gọi AI
# giai đoạn 2 làm trước: ảnh camera, ảnh chụp màn hình, ảnh/tệp nhận qua app chat
AI_FIRST = ("%/dcim/%", "%screenshot%", "%/pictures/%", "%zalo%", "%telegram%", "%whatsapp%", "%messenger%")
VIDEO_SIZE = re.compile(r"Stream #.*?Video: .*?\b(\d{2,5})x(\d{2,5})\b")
ASR_URL = os.environ.get("ASR_URL", "http://asr:9001")
CONVERT_URL = os.environ.get("CONVERT_URL", "http://convert:9002")
# dịch vụ asr/convert xử lý tuần tự: xếp hàng ở đây để timeout của client chỉ tính thời gian server làm việc
ASR_LOCK, CONVERT_LOCK = threading.Semaphore(1), threading.Semaphore(1)
PDF_TIMEOUT = 300  # pdfium chạy trong tiến trình con, file hỏng làm treo thì bị giết sau 300 s
OFFICE_PARTS = {  # phần XML chứa chữ trong từng loại Office
    "docx": r"word/(document|header\d*|footer\d*|footnotes)\.xml",
    "pptx": r"ppt/slides/slide\d+\.xml",
    "xlsx": r"xl/worksheets/sheet\d+\.xml",
}
# Thư mục app trong bản sao /sdcard điện thoại (android_backup_tool: adb pull, adb backup -shared)
APP_DIRS = {d.lower(): d for d in "Zalo Messenger Facebook Telegram Threads WhatsApp Viber Instagram TikTok Screenshots "
                                  "Camera Recordings Download Documents Bluetooth".split()}


# thùng rác (ảnh đã xoá) và .thumbnails (ảnh thu nhỏ còn lại sau khi ảnh gốc bị xoá) là chứng cứ -> quét
# _ios_backup: file tên hash, được index qua cây _ios_files có tên thật (main._ios_files)
SKIP_DIRS = {".git", ".svn", "__macosx", "system volume information", "_ios_backup", "_pending"}
SKIP_FILES = {".nomedia", ".ds_store", "thumbs.db", "desktop.ini"}

# Cache ứng dụng (Android/data/<pkg>/cache, code_cache, semicache của Zalo, spotifycache...): file tạm, rất nhiều,
# ít giá trị. Vẫn lập chỉ mục (tên, hash, EXIF, thumbnail) để khớp với image, nhưng KHÔNG gửi AI mô tả / ASR
# -> tiết kiệm hàng giờ GPU. Telegram lưu ảnh/video nhận được trong cache -> vẫn mô tả.
# INDEX_AI_CACHE=1 để mô tả cả cache.
CACHE_DIRS = {"cache", "code_cache", ".cache"}
KEEP_CACHE_APPS = {"org.telegram.messenger"}
AI_SKIP_CACHE = os.environ.get("INDEX_AI_CACHE", "0") != "1"


def is_cache_path(path):
    """True nếu file nằm trong thư mục cache ứng dụng (xem CACHE_DIRS), trừ app trong KEEP_CACHE_APPS."""
    parts = path.replace("\\", "/").lower().split("/")[:-1]
    if any(a in parts for a in KEEP_CACHE_APPS):
        return False
    return any(p in CACHE_DIRS or p.endswith("cache") for p in parts)


TRASH_DIRS = {".trash", ".trashes", ".thumbnails", "recycle", "$recycle.bin", "recently deleted"}


def is_trash_path(path):
    """True nếu là tệp thùng rác / đã xóa gần đây trên Android (.trashed-*, .Trash*, .thumbnails)."""
    norm = path.replace("\\", "/").lower()
    parts = norm.split("/")
    name = parts[-1] if parts else ""
    if name.startswith(".trashed-") or name.startswith(".trash"):
        return True
    return any(p in TRASH_DIRS or p.startswith(".trash") for p in parts[:-1])


def app_of(path):
    """Thư mục app gần file nhất: .../Download/Zalo/a.jpg -> 'Zalo'; không có -> None."""
    return next((APP_DIRS[d.lower()] for d in reversed(path.replace("\\", "/").split("/")[:-1]) if d.lower() in APP_DIRS), None)


csv.field_size_limit(MAX_EXTRACT)  # mặc định 128 KB: ô dài/ngoặc kép lệch làm csv.Error

RECHUNK = "chưa chia đoạn (index bản cũ): scan lại"


def now():
    return datetime.now().isoformat(timespec="seconds")


def init_db(_db_path=None):
    """Ensure PostgreSQL + pgvector schema exists."""
    init_schema()


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def dms_to_deg(dms, ref):
    deg = float(dms[0]) + float(dms[1]) / 60 + float(dms[2]) / 3600
    return -deg if ref in ("S", "W") else deg


def image_meta(path, thumb_path):
    """Trả (width, height, taken_at, lat, lon, jpeg_1024_bytes). Ghi thumbnail 320px."""
    with Image.open(path) as im:
        if im.size[0] * im.size[1] > Image.MAX_IMAGE_PIXELS:  # Pillow chỉ cảnh báo tới 2x giới hạn
            raise Image.DecompressionBombError(f"ảnh {im.size[0]}x{im.size[1]} quá lớn")
        taken = lat = lon = None
        exif = im.getexif()
        try:
            taken = datetime.strptime(str(exif.get_ifd(0x8769).get(0x9003))[:19], "%Y:%m:%d %H:%M:%S").isoformat()
        except Exception:
            pass  # ponytail: ngày EXIF hỏng ('0000:00:00') -> None, GPS vẫn đọc tiếp
        try:
            gps = exif.get_ifd(0x8825)
            if gps.get(2) and gps.get(4):
                lat = dms_to_deg(gps[2], gps.get(1, "N"))
                lon = dms_to_deg(gps[4], gps.get(3, "E"))
        except Exception:
            pass
        rgb = ImageOps.exif_transpose(im).convert("RGB")  # ảnh dọc điện thoại (Orientation=6) xoay đúng chiều
    w, h = rgb.size
    rgb.thumbnail((1024, 1024))
    buf = BytesIO()
    rgb.save(buf, "JPEG", quality=85)
    rgb.thumbnail((320, 320))
    rgb.save(thumb_path, "JPEG", quality=85)
    return w, h, taken, lat, lon, buf.getvalue()


def clean(text):
    lines = (" ".join(l.split()) for l in text.splitlines())
    return "\n".join(l for l in lines if l)


def split_text(text, size=1000):
    """Chia ~size ký tự, cắt ở xuống dòng rồi khoảng trắng gần nhất; chỉ cắt giữa từ khi không có chỗ nào."""
    out = []
    while len(text) > size:
        cut = text.rfind("\n", size // 2, size)
        if cut < 0:
            cut = text.rfind(" ", size // 2, size)
        if cut < 0:
            cut = size
        out.append(text[:cut].strip())
        text = text[cut:].strip()
    return out + [text] if text.strip() else out


def group(units, source, merge=True, size=1000):
    """[(loc, text)] -> chunks [(loc, source, text)]. merge: gộp đơn vị liền nhau tới ~size ký tự, loc của đơn vị đầu."""
    out = []
    for loc, t in units:
        for piece in split_text(t, size):
            if merge and out and len(out[-1][2]) + len(piece) < size:
                out[-1][2] += "\n" + piece
            else:
                out.append([loc, source, piece])
    return [tuple(c) for c in out]


def hms(sec):
    s = int(sec)
    return f"{s // 3600:02d}:{s % 3600 // 60:02d}:{s % 60:02d}"


def set_chunks(conn, fid, chunks):
    conn.execute("DELETE FROM chunks WHERE file_id = %s", (fid,))
    if chunks:
        with conn.cursor() as cur:
            cur.executemany(
                "INSERT INTO chunks(file_id, seq, loc, source, text) VALUES (%s, %s, %s, %s, %s)",
                [(fid, i, loc, src, t) for i, (loc, src, t) in enumerate(chunks)],
            )


def post(url, body, timeout, lock):
    """POST JSON -> dict, xếp hàng theo lock của dịch vụ. HTTP lỗi -> RuntimeError kèm detail; không kết nối -> URLError."""
    req = urllib.request.Request(url, json.dumps(body).encode(), {"Content-Type": "application/json"})
    try:
        with lock, urllib.request.urlopen(req, timeout=timeout) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"{url} HTTP {e.code}: {e.read(300).decode('utf-8', 'replace')}") from None


def local(tag):
    return tag.rpartition("}")[2]  # "{ns}t" -> "t"


def xml_ends(zf, n):
    """(tên thẻ bỏ namespace, element) theo sự kiện 'end'. expat: tuyến tính, không entity ngoài.
    Tối đa 20 MB mỗi phần (chặn zip bomb); XML cụt/hỏng -> dừng ở chỗ hỏng, giữ phần đã đọc."""
    try:
        for _, el in ET.iterparse(BytesIO(zf.open(n).read(20 << 20))):
            yield local(el.tag), el
    except ET.ParseError:
        pass


def texts(el):
    return "".join(x.text or "" for x in el.iter() if local(x.tag) == "t")


def office_units(path, ext):
    """docx -> [(None, toàn văn)], pptx -> [("slide N", chữ)], xlsx -> [("Sheet1 dòng 5", "Sheet1 dòng 5: a | 3.5")].
    Zip hỏng... -> exception bay lên."""
    num = lambda n: int(re.sub(r"\D", "", n) or 0)  # slide10 sau slide2, không theo chữ cái
    units, total = [], 0
    with zipfile.ZipFile(path) as zf:
        names = set(zf.namelist())
        shared, sheets = [], []
        for tag, el in xml_ends(zf, "xl/sharedStrings.xml") if "xl/sharedStrings.xml" in names else ():
            if tag == "si":
                shared.append(clean(texts(el)))
                el.clear()
        # ponytail: sheetN.xml <-> tên sheet theo thứ tự trong workbook.xml (đúng với file Excel/LibreOffice tạo), không đọc rels
        epoch = datetime(1899, 12, 30)
        for tag, el in xml_ends(zf, "xl/workbook.xml") if "xl/workbook.xml" in names else ():
            if tag == "sheet":
                sheets.append(el.get("name") or "")
            elif tag == "workbookPr" and el.get("date1904") in ("1", "true"):  # file Mac Excel cũ
                epoch = datetime(1904, 1, 1)
        dates = date_styles(zf) if "xl/styles.xml" in names else set()
        for n in sorted((n for n in names if re.fullmatch(OFFICE_PARTS[ext], n)), key=lambda n: (num(n), n)):
            if ext == "xlsx":
                i = num(n)
                sheet = sheets[i - 1] if i <= len(sheets) else f"Sheet{i}"
                k = 0
                for tag, el in xml_ends(zf, n):
                    if tag != "row":
                        continue
                    k += 1
                    vals = [v for v in (cell_value(c, shared, dates, epoch) for c in el if local(c.tag) == "c") if v]
                    loc = f"{sheet} dòng {el.get('r') or k}"
                    el.clear()  # giải phóng bộ nhớ dòng đã đọc (xóa cả thuộc tính nên lấy r trước)
                    if vals:
                        units.append((loc, f"{loc}: " + " | ".join(vals)))
                        total += len(units[-1][1])
                    if total >= MAX_EXTRACT:
                        break
            else:  # w:t/a:t -> chữ; hết đoạn, w:br, w:cr, a:br -> xuống dòng; w:tab -> cách
                parts = []
                for tag, el in xml_ends(zf, n):
                    if tag == "t":
                        parts.append(el.text or "")
                    elif tag in ("p", "br", "cr"):
                        parts.append("\n")
                    elif tag == "tab":
                        parts.append(" ")
                t = clean("".join(parts))
                if t:
                    units.append((f"slide {num(n)}" if ext == "pptx" else None, t))
                    total += len(t)
            if total >= MAX_EXTRACT:
                break
    return units


def date_styles(zf):
    """Chỉ số cellXfs (thuộc tính s của ô) có định dạng ngày/giờ: numFmtId dựng sẵn 14–22, 45–47,
    hoặc numFmt tự định nghĩa có d/m/y/h/s ngoài "chuỗi", [màu/locale] và ký tự thoát (gạch chéo ngược + 1 ký tự)."""
    custom, out = {}, set()
    for tag, el in xml_ends(zf, "xl/styles.xml"):
        if tag == "numFmt":
            code = re.sub(r'"[^"]*"|\[[^\]]*\]|\\.', "", el.get("formatCode") or "").lower()
            custom[el.get("numFmtId")] = bool(re.search(r"[dmyhs]", code))
        elif tag == "cellXfs":  # cellStyleXfs cũng có <xf>, chỉ cellXfs ứng với s=
            out = {i for i, x in enumerate(c for c in el if local(c.tag) == "xf")
                   if (f := x.get("numFmtId") or "0").isdigit()
                   and (14 <= int(f) <= 22 or 45 <= int(f) <= 47 or custom.get(f))}
    return out


def cell_value(c, shared, dates=frozenset(), epoch=datetime(1899, 12, 30)):
    """Ô xlsx -> chuỗi: t="s" chỉ số sharedStrings, inlineStr, số có style ngày -> ISO, còn lại lấy nguyên <v>."""
    t = c.get("t")
    if t == "inlineStr":
        return clean(texts(c))
    v = next(((x.text or "").strip() for x in c if local(x.tag) == "v"), "")
    if t == "s":
        return shared[int(v)] if v.isdigit() and int(v) < len(shared) else ""
    s = c.get("s")
    if t in (None, "n") and s and s.isdigit() and int(s) in dates:
        try:
            d = epoch + timedelta(days=float(v))
        except (ValueError, OverflowError):
            return v
        d = d.replace(microsecond=0) + timedelta(seconds=round(d.microsecond / 1e6))
        if float(v) % 1 == 0:
            return d.date().isoformat()
        return d.time().isoformat() if float(v) < 1 else d.isoformat(sep=" ")
    return v


def sniff_ext(path):
    """Đuôi theo byte đầu file (file không đuôi / đuôi lạ trên điện thoại); không nhận ra -> ''."""
    with open(path, "rb") as f:
        head = f.read(16)
    if head[4:8] == b"ftyp":  # mp4/mov/m4a/3gp
        return "m4a" if head[8:11] == b"M4A" else "mp4"
    if head[:4] == b"RIFF":
        return {b"WEBP": "webp", b"WAVE": "wav", b"AVI ": "avi"}.get(head[8:12], "")
    return next((e for m, e in SNIFF if head.startswith(m)), "")


def sqlite_units(path):
    """CSDL SQLite của app -> [("bảng dòng N", "bảng dòng N: cột=giá trị | ...")]. Chép ra thư mục tạm cùng file -wal
    (dữ liệu mới chưa ghi vào file chính) rồi mở bản chép: không đụng file chứng cứ, không sinh -wal/-shm mới."""
    units, total = [], 0
    with tempfile.TemporaryDirectory() as tmp:
        db = os.path.join(tmp, "db")
        shutil.copyfile(path, db)
        for suf in ("-wal", "-shm"):
            if os.path.isfile(path + suf):
                shutil.copyfile(path + suf, db + suf)
        conn = sqlite3.connect(db)
        conn.text_factory = lambda b: b.decode("utf-8", "replace")
        try:
            tables = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table' "
                                                  "AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'android_metadata'")]
            # Apple NoteStore.sqlite: giải mã nội dung ghi chú (ZICNOTEDATA.ZDATA nén gzip) lên đầu để đọc được ngay
            if os.path.basename(path).lower() == "notestore.sqlite" and {"ZICCLOUDSYNCINGOBJECT", "ZICNOTEDATA"}.issubset(tables):
                import gzip
                for pk, title, snip, mod, data in conn.execute(
                    "SELECT o.Z_PK, o.ZTITLE1, o.ZSNIPPET, o.ZMODIFICATIONDATE1, d.ZDATA "
                    "FROM ZICCLOUDSYNCINGOBJECT o JOIN ZICNOTEDATA d ON d.ZNOTE = o.Z_PK "
                    "WHERE d.ZDATA IS NOT NULL AND COALESCE(o.ZISPASSWORDPROTECTED, 0) = 0 "
                    "ORDER BY o.ZMODIFICATIONDATE1 DESC"
                ):
                    try:
                        raw = gzip.decompress(data) if data[:2] == b"\x1f\x8b" else data
                    except OSError:
                        continue
                    txt = max(re.findall(rb"[^\x00-\x08\x0e-\x1f]{2,}", raw), key=len, default=b"").decode("utf-8", "replace").strip()
                    body = txt or str(snip or "").strip()
                    if title or body:
                        ts = (datetime(2001, 1, 1) + timedelta(seconds=float(mod or 0) + 7 * 3600)).strftime("%Y-%m-%d %H:%M:%S") if mod else "-"
                        loc = f"Ghi chú #{pk}"
                        units.append((loc, f"{loc} ({ts}): {title or 'Không tiêu đề'} — {body[:1000]}"))
                        total += len(units[-1][1])
            for t in tables:
                cur = conn.execute(f'SELECT * FROM "{t.replace(chr(34), chr(34) * 2)}"')
                cols = [d[0] for d in cur.description]
                for n, row in enumerate(cur, 1):
                    # blob (ảnh/khóa nhị phân) chỉ ghi kích thước; chữ dài cắt 500 ký tự
                    vals = [f"{c}=" + (f"<blob {len(v)} B>" if isinstance(v, bytes) else str(v)[:500])
                            for c, v in zip(cols, row) if v not in (None, "", b"")]
                    if vals:
                        loc = f"{t} dòng {n}"
                        units.append((loc, f"{loc}: " + " | ".join(vals)))
                        total += len(units[-1][1])
                    if total >= MAX_EXTRACT:
                        return units
            if not units and tables:
                units.append((None, f"CSDL SQLite ({len(tables)} bảng, không có dòng dữ liệu): " + ", ".join(tables[:50])))
        except sqlite3.DatabaseError:
            units.append((None, "[CSDL SQLite được mã hóa (SQLCipher) hoặc không đọc được cấu trúc bảng]"))
        finally:
            conn.close()
        if total < MAX_EXTRACT:
            carved = _sqlite_carve_deleted(db, max_chars=min(40000, MAX_EXTRACT - total))
            units.extend(carved)
    return units


_CARVE_STR_RE = re.compile(rb"[\x20-\x7e\xc2-\xf4][\x20-\x7e\x80-\xbf]{5,}")


def _carve_strings(buf: bytes, seen: set[str]) -> list[str]:
    out = []
    for m in _CARVE_STR_RE.finditer(buf):
        txt = m.group(0).decode("utf-8", "ignore").strip()
        if len(txt) < 6 or not any(ch.isalnum() for ch in txt):
            continue
        if sum(1 for ch in txt if ch.isalnum() or ch in " .,:;/-_@") < len(txt) * 0.65:
            continue
        txt = txt[:300]
        if txt not in seen:
            seen.add(txt)
            out.append(txt)
            if len(out) >= 40:
                break
    return out


def _sqlite_carve_deleted(db_path: str, max_chars: int = 30000) -> list[tuple[str, str]]:
    """Quét trang freelist và vùng trống (unallocated) trong trang B-tree của SQLite để vớt bản ghi đã xóa."""
    if max_chars <= 0 or not os.path.isfile(db_path):
        return []
    try:
        with open(db_path, "rb") as f:
            hdr = f.read(100)
            if len(hdr) < 100 or not hdr.startswith(b"SQLite format 3\x00"):
                return []
            psz = int.from_bytes(hdr[16:18], "big")
            if psz == 1:
                psz = 65536
            if psz < 512 or psz > 65536:
                return []
            f.seek(0, os.SEEK_END)
            fsize = f.tell()
            n_pages = fsize // psz
            if n_pages <= 1:
                return []

            units: list[tuple[str, str]] = []
            seen: set[str] = set()
            total = 0

            def read_page(pno: int) -> bytes:
                if pno < 1 or pno > n_pages:
                    return b""
                f.seek((pno - 1) * psz)
                return f.read(psz)

            # 1) Quét freelist pages
            trunk = int.from_bytes(hdr[32:36], "big")
            visited: set[int] = set()
            free_pages: list[int] = []
            while trunk and trunk not in visited and len(visited) < 500:
                visited.add(trunk)
                pg = read_page(trunk)
                if len(pg) < 8:
                    break
                free_pages.append(trunk)
                nxt = int.from_bytes(pg[0:4], "big")
                cnt = min(int.from_bytes(pg[4:8], "big"), (psz - 8) // 4)
                for i in range(cnt):
                    lp = int.from_bytes(pg[8 + i * 4 : 12 + i * 4], "big")
                    if lp and lp not in visited and len(free_pages) < 1500:
                        free_pages.append(lp)
                        visited.add(lp)
                trunk = nxt

            for pno in free_pages:
                pg = read_page(pno)
                strs = _carve_strings(pg[8:] if len(pg) > 8 else pg, seen)
                if strs:
                    loc = f"SQLite freelist trang {pno}"
                    line = f"[Chuỗi còn sót trong SQLite · chưa xác minh · freelist trang {pno}] " + " | ".join(strs)
                    units.append((loc, line))
                    total += len(line)
                    if total >= max_chars:
                        return units

            # 2) Quét vùng trống (freeblocks + unallocated gap) trên các trang B-tree lá bảng (0x0D)
            for pno in range(2, min(n_pages + 1, 2001)):
                if pno in visited:
                    continue
                pg = read_page(pno)
                if len(pg) < 12 or pg[0] != 0x0D:
                    continue
                first_fb = int.from_bytes(pg[1:3], "big")
                ncells = int.from_bytes(pg[3:5], "big")
                cell_start = int.from_bytes(pg[5:7], "big") or 65536
                ptr_end = 8 + ncells * 2
                strs: list[str] = []
                if ptr_end < cell_start <= psz:
                    strs.extend(_carve_strings(pg[ptr_end:cell_start], seen))
                fb = first_fb
                fb_seen: set[int] = set()
                while 8 <= fb < psz - 4 and fb not in fb_seen and len(fb_seen) < 64:
                    fb_seen.add(fb)
                    nxt_fb = int.from_bytes(pg[fb : fb + 2], "big")
                    fb_sz = int.from_bytes(pg[fb + 2 : fb + 4], "big")
                    if fb_sz > 4 and fb + fb_sz <= psz:
                        strs.extend(_carve_strings(pg[fb + 4 : fb + fb_sz], seen))
                    fb = nxt_fb
                if strs:
                    loc = f"SQLite vùng trống trang {pno}"
                    line = f"[Chuỗi còn sót trong SQLite · chưa xác minh · trang {pno}] " + " | ".join(strs)
                    units.append((loc, line))
                    total += len(line)
                    if total >= max_chars:
                        return units
            return units
    except OSError:
        return []


def plist_text(path):
    """Giải mã Apple Property List (bplist00 nhị phân hoặc XML plist) sang JSON đọc được."""
    import plistlib
    with open(path, "rb") as f:
        data = plistlib.load(f)
    return json.dumps(data, ensure_ascii=False, indent=2, default=str)[:MAX_EXTRACT]


def archive_units(path):
    """zip/apk/jar -> danh sách file bên trong; apk thì kèm package/quyền đọc được từ chuỗi trong AndroidManifest.xml
    (manifest đã biên dịch nhị phân, không giải đầy đủ). Nén hỏng -> exception."""
    with zipfile.ZipFile(path) as zf:
        infos = zf.infolist()
        lines = [f"{len(infos)} mục trong file nén"] + [f"{i.filename} ({i.file_size} B)" for i in infos[:2000]]
        if "AndroidManifest.xml" in zf.namelist():
            raw = zf.open("AndroidManifest.xml").read(2 << 20).decode("utf-16-le", "ignore")
            words = sorted(set(re.findall(r"[a-zA-Z][\w]*(?:\.[\w]+){2,}", raw)))
            lines.insert(1, "Manifest: " + " ".join(w for w in words if "permission" in w.lower() or w.count(".") >= 2)[:5000])
    return [(None, "\n".join(lines))]


def jwt_text(path):
    """JWT (header.payload.sig, base64url) -> header + payload dạng JSON đọc được; chữ ký bỏ."""
    parts = read_text(path).strip().split(".")
    out = []
    for p in parts[:2]:
        try:
            out.append(base64.urlsafe_b64decode(p + "=" * (-len(p) % 4)).decode("utf-8", "replace"))
        except ValueError:
            pass
    if not out:
        raise ValueError("không phải JWT")
    return "\n".join(out)


def read_text(path):
    """txt/csv: UTF-16 khi có BOM (xuất từ Windows/công cụ forensic), còn lại UTF-8 (bỏ BOM nếu có)."""
    with open(path, "rb") as f:
        raw = f.read(MAX_EXTRACT * 2)
    enc = "utf-16" if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else "utf-8-sig"
    return raw.decode(enc, "replace").replace("\r\n", "\n")[:MAX_EXTRACT]


def csv_units(path):
    data = read_text(path)
    try:
        dialect = csv.Sniffer().sniff(data[:4096], ",;\t|")
    except csv.Error:
        dialect = csv.excel
    units = []
    try:
        for n, row in enumerate(csv.reader(StringIO(data), dialect), 1):
            vals = [v.strip() for v in row if v.strip()]
            if vals:
                units.append((f"csv dòng {n}", f"csv dòng {n}: " + " | ".join(vals)))
    except csv.Error:  # ngoặc kép lệch, ... -> coi như văn bản thường
        return [(None, data)]
    return units


def pdf_pages(path):
    """Chạy trong tiến trình con (pdfium không thread-safe, có thể treo với file hỏng).
    -> ([("trang N", chữ)], [("trang N", jpeg trang scan)])."""
    import pypdfium2 as pdfium
    pages, scans, total = [], [], 0
    pdf = pdfium.PdfDocument(path)
    try:
        for i in range(len(pdf)):
            page = pdf[i]
            t = clean(page.get_textpage().get_text_range())
            if len(t) >= 20:  # ponytail: trang chỉ có số trang/dấu mộc nhỏ coi như trang scan
                pages.append((f"trang {i + 1}", t))
                total += len(t)
            elif len(scans) < MAX_OCR_PAGES:  # ponytail: quá 50 trang scan thì bỏ phần sau
                buf = BytesIO()
                page.render(scale=1600 / max(page.get_size())).to_pil().convert("RGB").save(buf, "JPEG", quality=85)
                scans.append((f"trang {i + 1}", buf.getvalue()))
            if total >= MAX_EXTRACT:
                break
    finally:
        pdf.close()
    return pages, scans


def describe(llm, jpeg, fails):
    """llm.describe_image; lỗi -> ghi vào fails, trả None (bỏ khung/trang đó, giữ phần còn lại của file)."""
    try:
        return llm.describe_image(jpeg)
    except Exception as e:
        fails.append(f"{type(e).__name__}: {e}")


def same_image(conn, sha, dh=None):
    """Ảnh trùng nội dung (cùng SHA-256) đã có kết quả AI -> dùng lại, không gọi LLM lần nữa."""
    r = conn.execute(
        "SELECT caption, ocr_text, tags FROM files WHERE sha256 = %s AND kind = 'image' "
        "AND caption IS NOT NULL AND error IS NULL LIMIT 1",
        (sha,),
    ).fetchone()
    if r:
        return {"caption": r["caption"], "ocr_text": r["ocr_text"] or "", "tags": json.loads(r["tags"] or "[]")}
    if dh is None:
        return None
    return _dhash_match(dh)


# --- dhash 8x8: near-duplicate detection ---
_DHASH_CACHE: dict = {}


def _dhash_int(data):
    try:
        im = ImageOps.exif_transpose(Image.open(BytesIO(data))).convert("L")
    except Exception:
        return None
    w, h = im.size
    if w < 2 or h < 2:
        return None
    im = im.resize((9, 8))
    px = list(im.getdata())
    bits = sum(1 if px[i] < px[i + 1] else 0 for i in range(71))
    return bits


def _dhash_match(dh):
    for k, v in _DHASH_CACHE.items():
        if (k ^ dh).bit_count() <= 8:
            return v
    return None


def pdf_chunks(path, llm, fails, defer=None):
    """Trang có chữ -> source 'text'; trang scan (< 20 ký tự) -> render -> describe_image -> 'ocr'. loc "trang N".
    llm=None (giai đoạn 1): không mô tả trang scan, ghi loc của chúng vào `defer` để giai đoạn 2 làm."""
    # chạy dạng module (-m) từ thư mục cha của package để `from .db import` ở đầu file vẫn hợp lệ trong tiến trình con
    r = subprocess.run([sys.executable, "-m", f"{__package__}.{os.path.splitext(os.path.basename(__file__))[0]}", "--pdf", path],
                       capture_output=True, timeout=PDF_TIMEOUT, cwd=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    if r.returncode:
        raise RuntimeError(f"pdfium: {r.stderr.decode('utf-8', 'replace').strip().splitlines()[-1:]}")
    pages, scans = pickle.loads(r.stdout)  # dữ liệu từ chính tiến trình con của mình
    chunks = group(pages, "text", merge=False)
    for loc, jpeg in scans:
        if llm is None:
            defer.append(loc)
        elif d := describe(llm, jpeg, fails):
            chunks.append((loc, "ocr", f"{d['caption']}\n{d['ocr_text']}".strip()))
    return sorted(chunks, key=lambda c: int(c[0].split()[1]))


def video_frames(path):
    """-> (width, height, [(giây, jpeg)]): khung đầu + khung đổi cảnh, cách nhau >= 2 s, tối đa MAX_FRAMES."""
    with tempfile.TemporaryDirectory() as tmp:
        # ponytail: chỉ giải mã keyframe (-skip_frame nokey) cho nhanh; tối đa 300 ứng viên nên video rất dài
        # (hàng trăm lần đổi cảnh) chỉ lấy khung ở phần đầu; timeout 30 phút
        r = subprocess.run(
            ["ffmpeg", "-nostdin", "-hide_banner", "-skip_frame", "nokey", "-i", path, "-vf",
             "select='eq(n,0)+gt(scene,0.3)',showinfo,scale=1024:1024:force_original_aspect_ratio=decrease",
             "-fps_mode", "vfr", "-frames:v", "300", "-q:v", "3", os.path.join(tmp, "%04d.jpg")],
            capture_output=True, text=True, errors="replace", timeout=1800)
        size = VIDEO_SIZE.search(r.stderr)
        times = [float(t) for t in re.findall(r"\bpts_time:\s*(-?[\d.]+)", r.stderr)]
        frames, last = [], None
        for t, name in zip(times, sorted(os.listdir(tmp))):
            if last is None or t - last >= 2:
                with open(os.path.join(tmp, name), "rb") as f:
                    frames.append((max(t, 0.0), f.read()))
                last = t
    if len(frames) > MAX_FRAMES:  # rải đều, luôn giữ khung đầu
        frames = [frames[i * len(frames) // MAX_FRAMES] for i in range(MAX_FRAMES)]
    return (int(size[1]), int(size[2])) if size else (None, None), frames


def video_thumb(path, thumb_path):
    """Giai đoạn 1 (không AI): khung đầu làm thumbnail 320px -> ((width, height), có thumbnail không)."""
    r = subprocess.run(["ffmpeg", "-nostdin", "-hide_banner", "-i", path, "-frames:v", "1", "-vf",
                        "scale=320:320:force_original_aspect_ratio=decrease", "-y", thumb_path],
                       capture_output=True, text=True, errors="replace", timeout=120)
    size = VIDEO_SIZE.search(r.stderr)
    return ((int(size[1]), int(size[2])) if size else (None, None)), os.path.isfile(thumb_path)



def _update_run(run_id: int, **fields) -> None:
    if not fields:
        return
    sets = ", ".join(f"{k} = %s" for k in fields)
    with get_conn() as conn:
        conn.execute(f"UPDATE index_runs SET {sets} WHERE id = %s", (*fields.values(), run_id))


def scan(folder, data_dir, progress=None, collection=None, device=None, ai=True):
    """Quét thư mục chứng cứ và lưu metadata + chunks vào PostgreSQL."""
    from data_pipeline.rag import llm

    init_schema()
    if collection:
        with get_conn() as conn:
            ensure_case(conn, collection)
    os.makedirs(os.path.join(data_dir, "thumbs"), exist_ok=True)
    with get_conn() as conn:
        run_id = conn.execute(
            "INSERT INTO index_runs(folder, started_at, finished_at, total, done, status, message) "
            "VALUES (%s, %s, NULL, 0, 0, 'running', NULL) RETURNING id",
            (os.path.abspath(folder), now()),
        ).fetchone()["id"]
    processed = 0
    try:
        paths = []
        data_abs = os.path.normcase(os.path.abspath(data_dir))
        for root, dirs, names in os.walk(folder):
            dirs[:] = [
                d for d in dirs
                if d.lower() not in SKIP_DIRS
                and os.path.normcase(os.path.abspath(os.path.join(root, d))) != data_abs
            ]
            paths += [
                p for p in (
                    os.path.abspath(os.path.join(root, n))
                    for n in names
                    if n.lower() not in SKIP_FILES and not n.lower().endswith(("-wal", "-shm", "-journal"))
                )
                if stat.S_ISREG(os.lstat(p).st_mode)
            ]
        total = len(paths)
        _update_run(run_id, total=total)

        def work(c, path):
            try:
                return index_one(c, llm, path, data_dir, collection, device, ai)
            except Exception as e:  # file khóa, path > 260 ký tự, mtime lỗi... -> ghi lỗi, đi tiếp
                c.rollback()
                ext = os.path.splitext(path)[1][1:].lower()
                c.execute(
                    "INSERT INTO files(path,name,ext,kind,size,mtime,sha256,indexed_at,error) "
                    "VALUES (%s,%s,%s,%s,0,'','',%s,%s) "
                    "ON CONFLICT(path) DO UPDATE SET error=excluded.error, indexed_at=excluded.indexed_at",
                    (path, os.path.basename(path), ext, EXT_KIND.get(ext, "other"), now(), f"{type(e).__name__}: {e}"[:500]),
                )
                c.commit()
                return False

        for idx_i, ok in enumerate(_pool(paths, work), 1):
            processed += ok
            if progress:
                progress(idx_i, total)
            if idx_i % 5 == 0:
                _update_run(run_id, done=idx_i)
        if ai:
            try:
                from data_pipeline.rag import retrieval
                with get_conn() as conn:
                    retrieval.embed_pending(conn)
            except Exception as e:
                print(f"embed_pending lỗi: {type(e).__name__}: {e}")
        _update_run(run_id, done=total, status="done", finished_at=now())
    except Exception as e:
        _update_run(run_id, status="error", message=f"{type(e).__name__}: {e}"[:500], finished_at=now())
    return processed


def _pool(paths, fn):
    """fn(conn, path) cho từng path, INDEX_WORKERS luồng song song, mỗi lượt mượn 1 connection từ pool."""
    def work(path):
        with get_conn() as conn:
            return fn(conn, path)

    with ThreadPoolExecutor(max(1, int(os.environ.get("INDEX_WORKERS", "1")))) as pool:
        yield from pool.map(work, paths)


def ai_queue(conn):
    """[(vụ án, thiết bị)] còn tệp chờ giai đoạn 2; máy xong giai đoạn 1 trước làm trước."""
    rows = conn.execute(
        "SELECT collection, device FROM files WHERE ai_pending = 1 "
        "GROUP BY collection, device ORDER BY MIN(id)"
    ).fetchall()
    return [(r["collection"], r["device"]) for r in rows]


def ai_pass(data_dir, collection, device, progress=None):
    """Giai đoạn 2 cho một máy: AI mô tả ảnh/OCR, ASR, chuyển đổi tài liệu cho tệp ai_pending = 1."""
    from data_pipeline.rag import llm

    w = "collection IS NOT DISTINCT FROM %s AND device IS NOT DISTINCT FROM %s"
    prio = " OR ".join(["path LIKE %s"] * len(AI_FIRST))
    with get_conn() as conn:
        paths = [
            r["path"] for r in conn.execute(
                f"SELECT path FROM files WHERE {w} AND ai_pending = 1 "
                f"ORDER BY CASE WHEN {prio} THEN 0 ELSE 1 END, COALESCE(taken_at, mtime) DESC",
                (collection, device, *AI_FIRST),
            ).fetchall()
        ]
        total = conn.execute(
            f"SELECT COUNT(*) AS n FROM files WHERE {w} AND ai_pending IS NOT NULL",
            (collection, device),
        ).fetchone()["n"]

    def work(c, path):
        try:
            return index_one(c, llm, path, data_dir, collection, device, ai=True, force=True)
        except Exception as e:
            c.rollback()
            c.execute(
                "UPDATE files SET ai_pending = 0, error = %s WHERE path = %s",
                (f"{type(e).__name__}: {e}"[:500], path),
            )
            c.commit()
            return False

    for i, _ in enumerate(_pool(paths, work), 1):
        if progress:
            progress(total - len(paths) + i, total)
    return len(paths)


def index_one(conn, llm, path, data_dir, collection=None, device=None, ai=True, force=False):
    """Index một file; trả True nếu xử lý, False nếu không đổi."""
    st = os.stat(path)
    mtime = datetime.fromtimestamp(st.st_mtime).isoformat(timespec="seconds")
    if not force and conn.execute(
        "SELECT 1 FROM files WHERE path=%s AND size=%s AND mtime=%s AND error IS NULL",
        (path, st.st_size, mtime),
    ).fetchone():
        return False
    name = os.path.basename(path)
    ext = os.path.splitext(name)[1][1:].lower()
    if (ext not in EXT_KIND or ext in SNIFF_EXTS) and st.st_size:
        ext = sniff_ext(path) or ext
    kind = EXT_KIND.get(ext, "other")
    row = dict(
        path=path, name=name, ext=ext, kind=kind, size=st.st_size, mtime=mtime,
        sha256=sha256(path), indexed_at=now(), taken_at=None, lat=None, lon=None,
        width=None, height=None, caption=None, ocr_text=None, tags=None,
        text_content=None, thumb=None, error=None, collection=collection, device=device,
    )
    fid = conn.execute(
        "INSERT INTO files(path,name,ext,kind,size,mtime,sha256,indexed_at,error) "
        "VALUES (%(path)s,%(name)s,%(ext)s,%(kind)s,%(size)s,%(mtime)s,%(sha256)s,%(indexed_at)s,'đang index') "
        "ON CONFLICT(path) DO UPDATE SET ext=excluded.ext, kind=excluded.kind, "
        "size=excluded.size, mtime=excluded.mtime, sha256=excluded.sha256, "
        "indexed_at=excluded.indexed_at, error=excluded.error RETURNING id",
        row,
    ).fetchone()["id"]
    conn.commit()
    chunks, thumb, fails = [], f"thumbs/{fid}.jpg", []
    pending = False
    trashed = is_trash_path(path)
    no_ai = AI_SKIP_CACHE and not trashed and kind in ("image", "audio", "video") and is_cache_path(path)
    try:
        if kind == "image":
            row["width"], row["height"], row["taken_at"], row["lat"], row["lon"], jpeg = image_meta(
                path, os.path.join(data_dir, thumb)
            )
            row["thumb"] = thumb
            if no_ai:
                row["tags"] = '["cache"]'
            elif not ai:
                pending = max(row["width"], row["height"]) > AI_MIN_SIDE
            else:
                _dh = _dhash_int(jpeg)
                d = same_image(conn, row["sha256"], _dh) or llm.describe_image(jpeg)
                row["caption"], row["ocr_text"] = d["caption"], d["ocr_text"]
                row["tags"] = json.dumps(d["tags"], ensure_ascii=False)
                if _dh is not None:
                    _DHASH_CACHE[_dh] = {"caption": d["caption"], "ocr_text": d["ocr_text"], "tags": d["tags"]}
                chunks = [(None, "image", f"{d['caption']}\n{d['ocr_text']}")]
        elif no_ai:
            row["tags"] = '["cache"]'
        elif not ai and (kind in ("audio", "video") or ext in CONVERT_EXTS):
            pending = True
            if kind == "video":
                (row["width"], row["height"]), ok = video_thumb(path, os.path.join(data_dir, thumb))
                row["thumb"] = thumb if ok else None
        elif kind in ("audio", "video"):
            segs = post(f"{ASR_URL}/transcribe", {"path": path}, 1800, ASR_LOCK)["segments"]
            chunks = group([(hms(s["start"]), s["text"].strip()) for s in segs if s["text"].strip()], "asr")
            row["text_content"] = "\n".join(s["text"].strip() for s in segs)[:MAX_TEXT]
            if kind == "video":
                (row["width"], row["height"]), frames = video_frames(path)
                for i, (t, jpeg) in enumerate(frames):
                    if i == 0:
                        with Image.open(BytesIO(jpeg)) as im:
                            im.thumbnail((320, 320))
                            im.save(os.path.join(data_dir, thumb), "JPEG", quality=85)
                        row["thumb"] = thumb
                    if not (d := describe(llm, jpeg, fails)):
                        continue
                    if row["caption"] is None:
                        row["caption"], row["ocr_text"] = d["caption"], d["ocr_text"]
                        row["tags"] = json.dumps(d["tags"], ensure_ascii=False)
                    chunks.append((hms(t), "frame", f"[khung hình] {d['caption']} | chữ: {d['ocr_text']}"))
                chunks.sort(key=lambda c: c[0])
        elif ext == "csv":
            chunks = group(csv_units(path), "text")
        elif ext == "sqlite":
            chunks = group(sqlite_units(path), "text")
        elif ext in ARCHIVE_EXTS:
            chunks = group(archive_units(path), "text", merge=False)
        elif ext == "jwt":
            chunks = group([(None, jwt_text(path))], "text", merge=False)
        elif ext == "plist":
            chunks = group([(None, plist_text(path))], "text", merge=False)
        elif ext in TEXT_EXTS:
            chunks = group([(None, read_text(path))], "text", merge=False)
        elif ext == "pdf":
            scans = []
            chunks = pdf_chunks(path, llm if ai else None, fails, scans)
            pending = bool(scans)
        elif ext in CONVERT_EXTS or ext in OFFICE_PARTS:
            src = post(f"{CONVERT_URL}/convert", {"path": path}, 180, CONVERT_LOCK)["path"] if ext in CONVERT_EXTS else path
            sub = os.path.splitext(src)[1][1:].lower()
            chunks = group(office_units(src, sub), "text", merge=sub != "pptx")
    except Exception as e:
        row["error"] = f"{type(e).__name__}: {e}"[:500]
        chunks = []
    if trashed:
        try:
            cur_tags = json.loads(row["tags"] or "[]")
        except Exception:
            cur_tags = []
        if "trashed" not in cur_tags:
            cur_tags.append("trashed")
        row["tags"] = json.dumps(cur_tags, ensure_ascii=False)
    if chunks and (app := app_of(path)):
        chunks = [(loc, src_, f"[Nguồn: {app}] {t}") for loc, src_, t in chunks]
    if fails:
        print(f"{path}: {len(fails)} khung/trang mô tả lỗi, bỏ qua: {fails[0]}"[:500])
        if not chunks:
            row["error"] = f"{len(fails)} khung/trang lỗi: {fails[0]}"[:500]
    if kind != "image" and row["text_content"] is None and chunks:
        row["text_content"] = "\n".join(c[2] for c in chunks)[:MAX_TEXT]
        if ext=="txt" and ("/_chat/" in path or "/_records/" in path):
            # Preserve boundaries of long messages across search chunks.
            with open(path, encoding="utf-8",errors="replace") as stream:
                row["text_content"]=stream.read(MAX_TEXT).replace("\x00","")
    conn.execute(
        "UPDATE files SET taken_at=%(taken_at)s, lat=%(lat)s, lon=%(lon)s, width=%(width)s, height=%(height)s, "
        "caption=%(caption)s, ocr_text=%(ocr_text)s, tags=%(tags)s, text_content=%(text_content)s, "
        "thumb=%(thumb)s, error=%(error)s, collection=COALESCE(%(collection)s, collection), "
        "device=COALESCE(%(device)s, device), ai_pending=%(ai_pending)s WHERE id=%(id)s",
        {**row, "id": fid, "ai_pending": 1 if pending else (0 if force else None)},
    )
    set_chunks(conn, fid, chunks)
    conn.commit()
    return True


def by_day(conn, days=7):
    today = datetime.now().date()
    start = today - timedelta(days=days - 1)
    rows = conn.execute(
        "SELECT substr(COALESCE(taken_at, mtime),1,10) AS d, COUNT(*) AS n FROM files "
        "WHERE substr(COALESCE(taken_at, mtime),1,10) BETWEEN %s AND %s GROUP BY d",
        (start.isoformat(), today.isoformat()),
    ).fetchall()
    got = {r["d"]: r["n"] for r in rows}
    return [{"day": (start + timedelta(i)).isoformat(), "count": got.get((start + timedelta(i)).isoformat(), 0)}
            for i in range(days)]


def stats(conn):
    def count_val(sql):
        return conn.execute(sql).fetchone()["v"]

    by_kind_rows = conn.execute("SELECT kind, COUNT(*) AS n FROM files GROUP BY kind").fetchall()
    by_month_rows = conn.execute(
        "SELECT substr(COALESCE(taken_at, mtime),1,7) AS month, COUNT(*) AS count "
        "FROM files GROUP BY month ORDER BY month"
    ).fetchall()
    return {
        "total": count_val("SELECT COUNT(*) AS v FROM files"),
        "total_size": count_val("SELECT COALESCE(SUM(size), 0) AS v FROM files"),
        "by_kind": {r["kind"]: r["n"] for r in by_kind_rows},
        "by_month": [dict(r) for r in by_month_rows],
        "by_day": by_day(conn),
        "with_gps": count_val("SELECT COUNT(*) AS v FROM files WHERE lat IS NOT NULL"),
        "captioned": count_val("SELECT COUNT(*) AS v FROM files WHERE caption IS NOT NULL"),
        "errors": count_val("SELECT COUNT(*) AS v FROM files WHERE error IS NOT NULL"),
        "last_run": last_run(conn),
    }


def search(conn, keywords, limit=40):
    words = [w for k in keywords if k for w in re.findall(r"\w+", k.replace("\x00", "").lower()) if w]
    if not words:
        return []
    query_expr = " | ".join(words)
    rows = conn.execute(
        """
        SELECT f.*,
               ts_rank_cd(
                 to_tsvector('simple', mf_unaccent(
                   COALESCE(f.name,'') || ' ' || COALESCE(f.caption,'') || ' ' ||
                   COALESCE(f.ocr_text,'') || ' ' || COALESCE(f.tags,'') || ' ' || COALESCE(f.text_content,'')
                 )),
                 to_tsquery('simple', mf_unaccent(%s))
               ) AS rank
        FROM files f
        WHERE to_tsvector('simple', mf_unaccent(
          COALESCE(f.name,'') || ' ' || COALESCE(f.caption,'') || ' ' ||
          COALESCE(f.ocr_text,'') || ' ' || COALESCE(f.tags,'') || ' ' || COALESCE(f.text_content,'')
        )) @@ to_tsquery('simple', mf_unaccent(%s))
        ORDER BY rank DESC
        LIMIT %s
        """,
        (query_expr, query_expr, limit),
    ).fetchall()
    return [dict(r) for r in rows]


def list_files(conn, kind, q, page, limit, collection=None, device=None, path=None):
    if q:
        items = [
            r for r in search(conn, [q], 1000)
            if (kind is None or r["kind"] == kind)
            and (collection is None or r["collection"] == collection)
            and (device is None or r["device"] == device)
        ]
        total, items = len(items), items[(page - 1) * limit:page * limit]
    else:
        conds = [(c, v) for c, v in (("kind=%s", kind), ("collection=%s", collection), ("device=%s", device),
                                     ("path LIKE %s", path and f"%{path}%")) if v]
        where = "WHERE " + " AND ".join(c for c, _ in conds) if conds else ""
        args = [v for _, v in conds]
        total = conn.execute(f"SELECT COUNT(*) AS n FROM files {where}", args).fetchone()["n"]
        items = [
            dict(r) for r in conn.execute(
                f"SELECT * FROM files {where} ORDER BY COALESCE(taken_at, mtime) DESC LIMIT %s OFFSET %s",
                [*args, limit, (page - 1) * limit],
            ).fetchall()
        ]
    return {"items": items, "total": total, "page": page, "limit": limit}


def collections(conn):
    return [
        dict(r) for r in conn.execute(
            "SELECT collection, COUNT(*) AS count FROM files WHERE collection IS NOT NULL "
            "GROUP BY collection ORDER BY count DESC"
        ).fetchall()
    ]


def last_run(conn=None):
    if conn is None:
        with get_conn() as c:
            r = c.execute("SELECT * FROM index_runs ORDER BY id DESC LIMIT 1").fetchone()
            return dict(r) if r else None
    r = conn.execute("SELECT * FROM index_runs ORDER BY id DESC LIMIT 1").fetchone()
    return dict(r) if r else None


def ensure_case(conn, name):
    conn.execute(
        "INSERT INTO cases(name, note, created_at) VALUES (%s, NULL, %s) ON CONFLICT (name) DO NOTHING",
        (name, now()),
    )


def cases(conn):
    """Bảng cases + vụ án chỉ có trong files, kèm count/by_kind/device_count/subject_count/total_bytes."""
    kinds: dict[str, dict[str, int]] = {}
    sizes: dict[str, int] = {}
    for r in conn.execute(
        "SELECT collection, kind, COUNT(*) AS n, COALESCE(SUM(size), 0) AS sz FROM files WHERE collection IS NOT NULL GROUP BY collection, kind"
    ).fetchall():
        kinds.setdefault(r["collection"], {})[r["kind"]] = r["n"]
        sizes[r["collection"]] = sizes.get(r["collection"], 0) + int(r["sz"] or 0)
    devs = {
        r["case_name"]: r["n"]
        for r in conn.execute("SELECT case_name, COUNT(*) AS n FROM devices GROUP BY case_name").fetchall()
    }
    subjs = {
        r["case_name"]: r["n"]
        for r in conn.execute("SELECT case_name, COUNT(*) AS n FROM subjects GROUP BY case_name").fetchall()
    }
    rows = [dict(r) for r in conn.execute("SELECT name, code, note, officer, place, seized_on, created_at FROM cases").fetchall()]
    named = {r["name"] for r in rows}
    for r in conn.execute(
        "SELECT collection, MIN(indexed_at) AS first_at FROM files WHERE collection IS NOT NULL GROUP BY collection"
    ).fetchall():
        if r["collection"] not in named:
            rows.append({"name": r["collection"], "code": None, "note": None, "officer": None, "place": None, "seized_on": None, "created_at": r["first_at"]})
    rows.sort(key=lambda r: r["created_at"], reverse=True)
    return [
        {**r, "count": sum(kinds.get(r["name"], {}).values()), "by_kind": kinds.get(r["name"], {}),
         "device_count": devs.get(r["name"], 0), "subject_count": subjs.get(r["name"], 0),
         "total_bytes": sizes.get(r["name"], 0)}
        for r in rows
    ]


def devices(conn, case):
    """Thiết bị thu giữ của một vụ án, kèm số file; unassigned = file của vụ án chưa gán thiết bị."""
    counts = {
        r["device"]: r["n"]
        for r in conn.execute("SELECT device, COUNT(*) AS n FROM files WHERE collection=%s GROUP BY device", (case,)).fetchall()
    }
    rows = conn.execute(
        "SELECT name, type, serial, note, subject_id, created_at FROM devices WHERE case_name=%s ORDER BY created_at ASC, name ASC",
        (case,),
    ).fetchall()
    return {"items": [{**dict(r), "count": counts.get(r["name"], 0)} for r in rows], "unassigned": counts.get(None, 0)}


def get_file(conn, file_id):
    r = conn.execute("SELECT * FROM files WHERE id=%s", (file_id,)).fetchone()
    return dict(r) if r else None


if __name__ == "__main__" and sys.argv[1:2] == ["--pdf"]:
    sys.stdout.buffer.write(pickle.dumps(pdf_pages(sys.argv[2])))
