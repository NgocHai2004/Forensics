"""Bounded contiguous JPEG/PNG carving from a readable raw image."""

import io
import mmap
import re
import shutil
from PIL import Image
from ..core.config import MIN_FREE

HEAD = re.compile(b"\xff\xd8\xff|\x89PNG\r\n\x1a\n")
MAX_FILE = 32 << 20
MAX_FILES = 10000


def carve(path, output, sector=0):
    pos = sector * 512
    if pos >= path.stat().st_size:
        raise ValueError("Sector nằm ngoài ảnh RAW")
    count = 0
    with path.open("rb") as stream, mmap.mmap(stream.fileno(), 0, access=mmap.ACCESS_READ) as raw:
        while match := HEAD.search(raw, pos):
            start = match.start()
            pos = match.end()
            png = raw[start] == 137
            marker = b"\x00\x00\x00\x00IEND\xaeB\x60\x82" if png else b"\xff\xd9"
            end = raw.find(marker, pos, start + MAX_FILE)
            if end < 0:
                continue
            end += len(marker)
            data = raw[start:end]
            try:
                with Image.open(io.BytesIO(data), formats=["PNG" if png else "JPEG"]) as im:
                    if im.width * im.height > 32_000_000:
                        continue
                    im.verify()
                with Image.open(io.BytesIO(data), formats=["PNG" if png else "JPEG"]) as im:
                    im.load()
            except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
                continue
            if count >= MAX_FILES or shutil.disk_usage(output).free < MIN_FREE + len(data):
                return count, True
            suffix = "png" if png else "jpg"
            with (output / f"offset_{start:016x}.{suffix}").open("xb") as target:
                target.write(data)
            count += 1
            pos = end
    return count, False
