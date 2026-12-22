"""Import read-only sources into a new directory per acquisition."""

import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import threading
import uuid
import zipfile
from fastapi import HTTPException
from pydantic import BaseModel, Field
from typing import Literal
from data_pipeline.etl import indexer
from ..core.config import DATA, UPLOADS, MIN_FREE, clean_name
from ..core.db import get_conn
from ..services.acquisition import ai_wake
from ..services import parsers, carving


class Source(BaseModel):
    device: str
    path: str = Field(min_length=1, max_length=1024)
    method: Literal["folder", "archive", "allocated", "deleted", "file", "carve"]
    md5: bool = False
    expected: str = Field(default="", pattern="^([a-fA-F0-9]{64})?$")
    offset: int = Field(default=0, ge=0, le=2**48)


slot = threading.Lock()


def reserve(root, size):
    if shutil.disk_usage(root).free < MIN_FREE + size:
        raise ValueError("Không đủ dung lượng, cần chừa tối thiểu 5 GiB")


def copy_stream(stream, target, size, digest=None, legacy=None):
    reserve(target.parent, size)
    with target.open("xb") as dst:
        while block := stream.read(2**20):
            dst.write(block)
            if digest:
                digest.update(block)
            if legacy:
                legacy.update(block)
        if dst.tell() != size:
            raise ValueError("Kích thước nguồn đã thay đổi")


def unpack(src, root):
    def save(name, size, stream):
        rel = Path(name)
        if rel.is_absolute() or ".." in rel.parts or not rel.name:
            raise ValueError("Đường dẫn trong gói không hợp lệ")
        dest = root / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        with stream:
            copy_stream(stream, dest, size)

    if zipfile.is_zipfile(src):
        with zipfile.ZipFile(src) as z:
            for entry in z.infolist():
                if not entry.is_dir():
                    save(entry.filename, entry.file_size, z.open(entry))
    else:
        with tarfile.open(src, "r:*") as t:
            for entry in t:
                if entry.isfile():
                    save(entry.name, entry.size, t.extractfile(entry))
                elif not entry.isdir():
                    raise ValueError("Gói chứa liên kết hoặc tệp đặc biệt")


def enqueue(case, cid, user, item, upload=None):
    if not case or clean_name(case) != case or not item.device or clean_name(item.device) != item.device:
        raise HTTPException(400, "Tên hồ sơ hoặc thiết bị không hợp lệ")
    with get_conn() as c:
        if not c.execute(
            "SELECT 1 FROM devices WHERE case_name=%s AND name=%s", (case, item.device)
        ).fetchone():
            raise HTTPException(400, "Chọn thiết bị đã đăng ký")
    if upload is None:
        base = Path("/evidence/case")
        src = (base / item.path).resolve()
        if (
            not src.is_relative_to(base)
            or src == base
            or not (src.is_dir() if item.method == "folder" else src.is_file())
        ):
            raise HTTPException(400, "Không tìm thấy nguồn trong /evidence/case")
    else:
        src = upload
    if not slot.acquire(False):
        raise HTTPException(409, "Đang nhập nguồn khác, vui lòng thử lại sau")
    try:
        root = (UPLOADS / case / item.device / ("import_" + uuid.uuid4().hex)).resolve()
        if not root.is_relative_to(UPLOADS.resolve()):
            raise HTTPException(400, "Thư mục đích không hợp lệ")
        root.mkdir(parents=True)
        with get_conn() as c:
            job = c.execute(
                """INSERT INTO review_sources(case_id,device,origin,root,actor,state,method,detail)
            VALUES (%s,%s,%s,%s,%s,'running',%s,%s) RETURNING id""",
                (cid, item.device, item.path, str(root), user, item.method, "Đang kiểm tra nguồn"),
            ).fetchone()["id"]
            c.execute(
                "INSERT INTO review_events(case_id,actor,action,detail) VALUES (%s,%s,'Tiếp nhận',%s)",
                (cid, user, f"#{job} · {item.device} · {item.path} · {item.method} · sector {item.offset}"),
            )
        threading.Thread(
            target=process, args=(src, root, job, case, item, upload is not None), daemon=True
        ).start()
        return {"id": job}
    except Exception:
        slot.release()
        raise


def process(src, root, job, case, item, temporary):
    def update(state, detail):
        with get_conn() as c:
            c.execute("UPDATE review_sources SET state=%s,detail=%s WHERE id=%s", (state, detail, job))

    indexing = False
    try:
        h = hashlib.sha256()
        legacy = hashlib.md5() if item.md5 else None
        if item.method == "folder":
            for p in sorted(src.rglob("*")):
                if p.is_symlink() or not p.resolve().is_relative_to(src):
                    raise ValueError("Thư mục chứa liên kết")
                if not p.is_file():
                    continue
                rel = p.relative_to(src)
                dest = root / rel
                dest.parent.mkdir(parents=True, exist_ok=True)
                sha = hashlib.sha256()
                with p.open("rb") as stream:
                    copy_stream(stream, dest, p.stat().st_size, sha)
                shutil.copystat(p, dest)
                line = (json.dumps([str(rel), sha.hexdigest()], ensure_ascii=False) + "\n").encode()
                h.update(line)
                if legacy:
                    legacy.update(line)
        else:
            with src.open("rb") as stream:
                while block := stream.read(4 << 20):
                    h.update(block)
                    if legacy:
                        legacy.update(block)
        with get_conn() as c:
            c.execute(
                "UPDATE review_sources SET sha256=%s,md5=%s WHERE id=%s",
                (h.hexdigest(), legacy.hexdigest() if legacy else None, job),
            )
        if item.expected and h.hexdigest() != item.expected.lower():
            raise ValueError("SHA-256 nguồn không khớp")
        update("running", "Đang đọc dữ liệu")
        limited = False
        if item.method == "carve":
            update("running", "Đang tìm JPEG và PNG theo chữ ký…")
            found, limited = carving.carve(src, root, item.offset)
            if not found:
                raise ValueError("Không đủ chỗ lưu ảnh" if limited else "Không tìm thấy ảnh JPEG/PNG hợp lệ")
        elif item.method == "archive":
            unpack(src, root)
        elif item.method == "file":
            dest = root / Path(item.path).name
            with src.open("rb") as stream:
                copy_stream(stream, dest, src.stat().st_size)
            shutil.copystat(src, dest)
        elif item.method in ("allocated", "deleted"):
            reserve(root, src.stat().st_size)
            cmd = ["tsk_recover"] + (["-a"] if item.method == "allocated" else [])
            # Use inherited descriptors so the unprivileged child needs no access to other case folders.
            os.chown(root, 65534, 65534)
            try:
                with src.open("rb") as stream:
                    fd = stream.fileno()
                    result = subprocess.run(
                        cmd + ["-i", "raw", "-o", str(item.offset), f"/proc/self/fd/{fd}", "."],
                        pass_fds=(fd,),
                        user=65534,
                        group=65534,
                        extra_groups=(),
                        cwd=root,
                        capture_output=True,
                        timeout=21600,
                    )
                    if result.returncode:
                        raise ValueError(
                            result.stderr.decode(errors="replace")[:300] or "Không đọc được phân vùng"
                        )
            finally:
                os.chown(root, 0, 0)
        if item.method != "folder":
            with src.open("rb") as stream:
                if hashlib.file_digest(stream, "sha256").digest() != h.digest():
                    raise ValueError("Nguồn thay đổi trong quá trình nhập")
        if not any(p.is_file() for p in root.rglob("*")):
            raise ValueError("Không tìm thấy tệp phù hợp")
        update("running", "Đang phân tích ứng dụng và bản ghi")
        results = [] if item.method == "carve" else parsers.imported(root)
        detail, errors = parsers.summary(results)
        update("running", "Đang lập chỉ mục")
        indexing = True
        indexer.scan(str(root), str(DATA), None, case, item.device, ai=False)
        with get_conn() as c:
            run = c.execute(
                "SELECT status,message,done FROM index_runs WHERE folder=%s ORDER BY id DESC LIMIT 1",
                (str(root),),
            ).fetchone()
            counts = c.execute(
                "SELECT count(*) AS n,count(error) AS errors FROM files WHERE starts_with(path,%s)",
                (str(root) + "/",),
            ).fetchone()
        if not run or run["status"] != "done" or not counts["n"]:
            raise ValueError((run or {}).get("message") or "Chưa lập được chỉ mục")
        ai_wake.set()
        issues = counts["errors"] + errors
        if limited:
            detail = "Đã dừng do giới hạn số ảnh hoặc dung lượng"
        update(
            "partial" if issues or limited else "done",
            f"{counts['n']} tệp · {issues} lỗi · {detail}".rstrip(" ·"),
        )
    except Exception as exc:
        if not indexing and root.name.startswith("import_") and root.is_relative_to(UPLOADS.resolve()):
            # Keep failed input out of subsequent scans of the device.
            quarantine = DATA / ".review-failed"
            quarantine.mkdir(mode=0o700, exist_ok=True)
            if root.exists():
                root.rename(quarantine / root.name)
        update("error", str(exc)[:500])
    finally:
        slot.release()
        if temporary:
            src.unlink(missing_ok=True)
