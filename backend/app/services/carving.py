"""Bounded multi-format file carving (JPEG, PNG, PDF, SQLite, MP4/MOV, ZIP/Office, OGG/WAV) + PhotoRec wrapper."""

from __future__ import annotations

import io
import mmap
from pathlib import Path
import re
import shutil
import subprocess
from PIL import Image
from ..core.config import MIN_FREE

HEAD = re.compile(
    b"\xff\xd8\xff"
    b"|\x89PNG\r\n\x1a\n"
    rb"|%PDF-1\."
    b"|SQLite format 3\x00"
    b"|PK\x03\x04"
    b"|OggS"
    b"|RIFF....WAVE"
    b"|\x00\x00\x00[\x14\x18\x1c\x20]ftyp",
    re.DOTALL,
)
MAX_FILE = 32 << 20
MAX_FILES = 10000


def _save_carved(output: Path, name: str, data: bytes) -> bool:
    if shutil.disk_usage(output).free < MIN_FREE + len(data):
        return False
    (output / name).write_bytes(data)
    return True


def carve(path: Path, output: Path, sector: int = 0) -> tuple[int, bool]:
    """Carve contiguous JPEG, PNG, PDF, SQLite, ZIP, OGG, WAV, and MP4 signatures from raw image."""
    pos = sector * 512
    size = path.stat().st_size
    if pos >= size:
        raise ValueError("Sector nằm ngoài ảnh RAW")
    output.mkdir(parents=True, exist_ok=True)
    count = 0
    with path.open("rb") as stream, mmap.mmap(stream.fileno(), 0, access=mmap.ACCESS_READ) as raw:
        while match := HEAD.search(raw, pos):
            if count >= MAX_FILES:
                return count, True
            start = match.start()
            pos = match.end()
            sig = raw[start : start + 12]
            data = None
            ext = ""

            if sig.startswith(b"\xff\xd8\xff") or sig.startswith(b"\x89PNG\r\n\x1a\n"):
                png = raw[start] == 137
                marker = b"\x00\x00\x00\x00IEND\xaeB\x60\x82" if png else b"\xff\xd9"
                end = raw.find(marker, pos, start + MAX_FILE)
                if end < 0:
                    continue
                end += len(marker)
                candidate = raw[start:end]
                try:
                    with Image.open(io.BytesIO(candidate), formats=["PNG" if png else "JPEG"]) as im:
                        if im.width * im.height > 32_000_000:
                            continue
                        im.verify()
                    with Image.open(io.BytesIO(candidate), formats=["PNG" if png else "JPEG"]) as im:
                        im.load()
                except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
                    continue
                data, ext = candidate, ("png" if png else "jpg")
                pos = end

            elif sig.startswith(b"%PDF-1."):
                end = raw.find(b"%%EOF", pos, min(size, start + MAX_FILE))
                if end < 0:
                    continue
                end = min(size, end + 7)
                data, ext = raw[start:end], "pdf"
                pos = end

            elif sig.startswith(b"SQLite format 3\x00") and start + 100 <= size:
                ps = int.from_bytes(raw[start + 16 : start + 18], "big")
                if ps == 1:
                    ps = 65536
                pc = int.from_bytes(raw[start + 28 : start + 32], "big")
                if 512 <= ps <= 65536 and 1 <= pc <= 16384 and start + ps * pc <= size:
                    end = min(size, start + min(ps * pc, MAX_FILE))
                    data, ext = raw[start:end], "sqlite"
                    pos = end
                else:
                    continue

            elif sig.startswith(b"PK\x03\x04"):
                eocd = raw.find(b"PK\x05\x06", pos, min(size, start + MAX_FILE))
                if eocd < 0:
                    continue
                end = min(size, eocd + 22)
                data, ext = raw[start:end], "zip"
                pos = end

            elif sig.startswith(b"RIFF") and sig[8:12] == b"WAVE" and start + 8 <= size:
                riff_sz = int.from_bytes(raw[start + 4 : start + 8], "little") + 8
                if 44 <= riff_sz <= MAX_FILE and start + riff_sz <= size:
                    data, ext = raw[start : start + riff_sz], "wav"
                    pos = start + riff_sz
                else:
                    continue

            elif sig.startswith(b"OggS"):
                end = min(size, start + (2 << 20))
                nxt = HEAD.search(raw, pos, end)
                if nxt:
                    end = nxt.start()
                if end - start >= 128:
                    data, ext = raw[start:end], "ogg"
                    pos = end
                else:
                    continue

            elif sig[4:8] == b"ftyp":
                # Bounded MP4/MOV: scan up to 16MB or next non-container signature
                end = min(size, start + (16 << 20))
                mdat = raw.find(b"mdat", pos, end)
                if mdat < 0:
                    continue
                msz = int.from_bytes(raw[mdat - 4 : mdat], "big")
                if 16 <= msz <= MAX_FILE and mdat - 4 + msz <= size:
                    end = max(mdat - 4 + msz, pos)
                    data, ext = raw[start : min(size, end)], "mp4"
                    pos = min(size, end)
                else:
                    continue

            if data is not None:
                if not _save_carved(output, f"offset_{start:016x}.{ext}", data):
                    return count, True
                count += 1
    return count, False


def photorec_carve(path: Path, output: Path) -> tuple[int, str]:
    """Run PhotoRec non-interactively if installed; returns (recovered_count, note)."""
    if not shutil.which("photorec"):
        return 0, "photorec chưa được cài đặt"
    output.mkdir(parents=True, exist_ok=True)
    res = subprocess.run(
        ["photorec", "/d", str(output / "recup"), "/cmd", str(path), "search"],
        capture_output=True, text=True, timeout=3600,
    )
    files = [p for p in output.rglob("*") if p.is_file()]
    return len(files), (res.stderr or res.stdout or "")[:200]
