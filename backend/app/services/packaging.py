"""Đóng gói chứng cứ thành forensic archive + manifest SHA256 + verify (PostgreSQL)."""

import hashlib
import json
import tarfile
import time
import uuid
from datetime import datetime
from pathlib import Path

from ..core.config import UPLOADS
from ..core.db import get_conn
from . import provenance


def _is_recovered_rel(rel: str) -> bool:
    """Dùng cho manifest cũ chưa ghi số lượng (system.list_images)."""
    return provenance.classify(rel)["origin"] == "recovered"


def _recovered_imports(source_root: Path) -> list[tuple[str, str]]:
    """(thư mục nguồn nhập tính từ source_root, phương thức) của các nguồn carve/deleted."""
    base = str(source_root.resolve()) + "/"
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT root, method FROM review_sources WHERE method = ANY(%s) AND starts_with(root, %s)",
            (list(provenance.METHODS), base),
        ).fetchall()
    return [(r["root"][len(base):] + "/", r["method"]) for r in rows]


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def _set(row_id: int, **cols) -> None:
    if not cols:
        return
    sets = ", ".join(f"{k} = %s" for k in cols)
    with get_conn() as conn:
        conn.execute(f"UPDATE packages SET {sets} WHERE id = %s", (*cols.values(), row_id))


def _file_entries(source: Path):
    """(relpath str, abs path, size) cho mọi file thường trong source (đệ quy)."""
    out = []
    for p in sorted(source.rglob("*")):
        if p.is_file() and not p.is_symlink():
            rel = str(p.relative_to(source)).replace("\\", "/")
            out.append((rel, p, p.stat().st_size))
    return out


class _HashWriter:
    """Ghi ra file đồng thời tính SHA256 của archive trong 1 lượt."""

    def __init__(self, f):
        self.f, self.h = f, hashlib.sha256()

    def write(self, b):
        self.f.write(b)
        self.h.update(b)
        return len(b)

    def flush(self):
        self.f.flush()


class _HashReader:
    """Đọc file nguồn cho tar đồng thời tính SHA256 từng file (manifest) trong 1 lượt."""

    def __init__(self, f):
        self.f, self.h = f, hashlib.sha256()

    def read(self, n=-1):
        b = self.f.read(n)
        self.h.update(b)
        return b


def create_package(case_name, source_root, dest_dir, progress=None, verifying=None):
    """Đóng gói thư mục nguồn -> dest/<case>-<ts>.tar + .manifest.json. Trả (row_id, archive, manifest)."""
    source_root = Path(source_root)
    dest_dir = Path(dest_dir)
    dest_dir.mkdir(parents=True, exist_ok=True)
    ts = time.strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:12]
    safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in case_name)
    arc = dest_dir / f"{safe}-{ts}.tar"
    man = dest_dir / f"{safe}-{ts}.manifest.json"
    with get_conn() as conn:
        row_id = conn.execute(
            "INSERT INTO packages(case_name, source, name, size, sha256, status, error, log, created_at) "
            "VALUES (%s, %s, %s, 0, '', 'running', NULL, NULL, %s) RETURNING id",
            (case_name, str(source_root), arc.name, _now()),
        ).fetchone()["id"]

    entries = _file_entries(source_root)
    total = sum(s for _, _, s in entries) or 1
    done = 0
    _set(row_id, log=f"Đang đóng gói {len(entries)} file…")
    manifest_files = []
    try:
        imports = _recovered_imports(source_root)
        # Gói cả hồ sơ: thành phần đầu là tên thiết bị, không phải dữ liệu của thiết bị.
        whole_case = source_root.resolve().parent == UPLOADS.resolve()
        with arc.open("wb", buffering=1 << 20) as raw:
            hw = _HashWriter(raw)
            with tarfile.open(fileobj=hw, mode="w|", format=tarfile.PAX_FORMAT, bufsize=1 << 20) as tf:
                tf.dereference = True
                tf.copybufsize = 1 << 20
                for rel, abs_path, size in entries:
                    ti = tf.gettarinfo(str(abs_path), arcname=rel)
                    with abs_path.open("rb") as f:
                        hr = _HashReader(f)
                        tf.addfile(ti, hr)
                    method = next((m for root, m in imports if rel.startswith(root)), None)
                    inner = rel.split("/", 1)[-1] if whole_case else rel
                    manifest_files.append({"rel": rel, "size": size, "sha256": hr.h.hexdigest(),
                                           **provenance.classify(inner, method)})
                    done += size
                    if progress:
                        progress(done, total)
        arc_sha = hw.h.hexdigest()
        arc_size = arc.stat().st_size
        man.write_text(
            json.dumps(
                {
                    "case_name": case_name,
                    "archive": arc.name,
                    "size": arc_size,
                    "sha256": arc_sha,
                    "extracted_count": sum(1 for x in manifest_files if x.get("origin") == "extracted"),
                    "recovered_count": sum(1 for x in manifest_files if x.get("origin") == "recovered"),
                    "trash_count": sum(1 for x in manifest_files if x.get("kind") == "trash"),
                    "files": manifest_files,
                },
                ensure_ascii=False,
                indent=1,
            ),
            encoding="utf-8",
        )
    except Exception as e:
        _set(row_id, status="error", error=str(e), log=f"Lỗi: {e}")
        arc.unlink(missing_ok=True)
        man.unlink(missing_ok=True)
        raise
    if verifying:
        verifying()
    ok, errors = verify_package(arc, man, arc_sha, arc_size)
    reason = ", ".join(errors[:10]) if errors else None
    _set(
        row_id,
        status="verified" if ok else "corrupt",
        size=arc_size,
        sha256=arc_sha,
        error=reason,
        log=reason or f"Đã xác minh {arc.name}",
    )
    if not ok:
        raise ValueError(f"Gói không toàn vẹn: {reason}")
    return row_id, arc, man


def verify_package(archive_path: Path, manifest_path: Path, expected_sha=None, expected_size=None):
    """Check the stored digest and the complete member set without extracting to disk."""
    errors = []
    try:
        man = json.loads(manifest_path.read_text(encoding="utf-8"))
        entries = {x["rel"]: x for x in man["files"]}
        if len(entries) != len(man["files"]):
            errors.append("manifest: trùng đường dẫn")
        with archive_path.open("rb") as src:
            digest = hashlib.file_digest(src, "sha256").hexdigest()
            size = archive_path.stat().st_size
            if digest != man["sha256"] or (expected_sha is not None and digest != expected_sha):
                errors.append("SHA-256 toàn gói")
            if size != man["size"] or (expected_size is not None and size != expected_size):
                errors.append("Kích thước gói")
            src.seek(0)
            seen = set()
            with tarfile.open(fileobj=src, mode="r|*") as tf:
                for member in tf:
                    name = member.name
                    if name in seen or not member.isfile() or name not in entries:
                        errors.append("Thừa, trùng hoặc sai loại: " + name)
                        continue
                    seen.add(name)
                    entry = entries[name]
                    stream = tf.extractfile(member)
                    h = hashlib.sha256()
                    for chunk in iter(lambda: stream.read(1 << 20), b""):
                        h.update(chunk)
                    if h.hexdigest() != entry["sha256"] or member.size != entry["size"]:
                        errors.append(name)
            errors.extend("Thiếu: " + name for name in sorted(entries.keys() - seen))
    except (OSError, ValueError, TypeError, KeyError, AttributeError, tarfile.TarError, EOFError) as exc:
        errors.append("Không đọc được gói hoặc manifest: " + str(exc)[:200])
    return not errors, errors
