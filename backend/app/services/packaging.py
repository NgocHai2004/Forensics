"""Đóng gói chứng cứ thành forensic archive + manifest SHA256 + verify (PostgreSQL)."""
import hashlib
import json
import tarfile
import time
from datetime import datetime
from pathlib import Path

from ..core.db import get_conn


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
        if p.is_file():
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


def create_package(case_name, source_root, dest_dir, progress=None):
    """Đóng gói thư mục nguồn -> dest/<case>-<ts>.tar + .manifest.json. Trả (row_id, archive, manifest)."""
    source_root = Path(source_root)
    dest_dir = Path(dest_dir)
    dest_dir.mkdir(parents=True, exist_ok=True)
    ts = time.strftime("%Y%m%d-%H%M%S")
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
        with arc.open("wb", buffering=1 << 20) as raw:
            hw = _HashWriter(raw)
            with tarfile.open(fileobj=hw, mode="w|", format=tarfile.PAX_FORMAT, bufsize=1 << 20) as tf:
                tf.copybufsize = 1 << 20
                for rel, abs_path, size in entries:
                    ti = tf.gettarinfo(str(abs_path), arcname=rel)
                    with abs_path.open("rb") as f:
                        hr = _HashReader(f)
                        tf.addfile(ti, hr)
                    manifest_files.append({"rel": rel, "size": size, "sha256": hr.h.hexdigest()})
                    done += size
                    if progress:
                        progress(done, total)
        arc_sha = hw.h.hexdigest()
        arc_size = arc.stat().st_size
        man.write_text(
            json.dumps(
                {"case_name": case_name, "archive": arc.name, "size": arc_size, "sha256": arc_sha, "files": manifest_files},
                ensure_ascii=False, indent=1,
            ),
            encoding="utf-8",
        )
        _set(
            row_id,
            status="done",
            size=arc_size,
            sha256=arc_sha,
            log=f"Xong: {arc.name} ({arc_size:,} bytes)",
        )
    except Exception as e:
        _set(row_id, status="error", error=str(e), log=f"Lỗi: {e}")
        arc.unlink(missing_ok=True)
        man.unlink(missing_ok=True)
        raise
    return row_id, arc, man


def verify_package(archive_path: Path, manifest_path: Path):
    """Xác minh archive vs manifest. Trả (ok, danh sách rel bị lệch hash)."""
    man = json.loads(manifest_path.read_text(encoding="utf-8"))
    mism = []
    with tarfile.open(archive_path, "r:*") as tf:
        for f in man["files"]:
            m = tf.extractfile(f["rel"])
            if m is None:
                mism.append(f["rel"])
                continue
            h = hashlib.sha256()
            for chunk in iter(lambda: m.read(1 << 20), b""):
                h.update(chunk)
            if h.hexdigest() != f["sha256"]:
                mism.append(f["rel"])
    return (not mism), mism
