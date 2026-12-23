"""Application configuration, storage paths, and path-safety helpers."""
import os
import re
from pathlib import Path

DATA = Path(os.environ.get("MF_DATA", "./data")).resolve()
UPLOADS = DATA / "uploads"
PACKAGES = DATA / "packages"
DIST = Path(__file__).resolve().parent.parent / "static" / "dist"

UPLOAD_MAX = int(os.environ.get("UPLOAD_MAX_MB", "65536")) << 20  # 64 GiB mặc định
MIN_FREE = 5 << 30  # chừa 5 GB cho DB/ollama/docker

DATABASE_URL = os.environ.get(
    "DATABASE_URL",
    "postgresql://mf:mf_forensic@localhost:5432/mf",
)

CDS_URL = os.environ.get("CDS_URL", "").rstrip("/")
CDS_USER = os.environ.get("CDS_USER", "")
CDS_PASS = os.environ.get("CDS_PASS", "")
CDS_PART = 90 * 2**20
CDS_SYNC_EVERY = int(os.environ.get("CDS_SYNC_EVERY", "1800"))  # giây giữa 2 vòng đối chiếu .159 -> CDS


def allowed(p: Path) -> bool:
    """Chỉ index/phục vụ chứng cứ (/evidence, mount ro) và file tải lên; chặn /etc, /dev, symlink trỏ ra ngoài."""
    return p.is_relative_to("/evidence") or p.is_relative_to(UPLOADS)


def clean_name(s: str) -> str:
    """Tên thư mục/file an toàn: bỏ ký tự cấm của Windows, '..', NUL; cắt 60."""
    return re.sub(r'[\\/:*?"<>|\x00]|\.\.', "_", s.strip())[:60].strip(" .")
