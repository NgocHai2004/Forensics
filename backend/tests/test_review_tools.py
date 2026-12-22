import sqlite3
import hashlib
from PIL import Image
import pytest
from fastapi import HTTPException
from app.api.inspect_file import sqlite_page
from app.services import carving, parsers


def test_sqlite_scoped_read_only_and_paged(tmp_path):
    path = tmp_path / "t?#.db"
    db = sqlite3.connect(path)
    db.execute('create table "test table" (body, pic blob)')
    db.executemany('insert into "test table" values (?,?)', [(str(i), b"abc") for i in range(26)])
    db.commit()
    db.close()
    digest = hashlib.sha256(path.read_bytes()).digest()
    assert sqlite_page(path, "", 0)["more"]
    page = sqlite_page(path, "test table", 25)
    assert page["rows"] == [["25", "BLOB · 3 B · 616263"]]
    assert not page["more"]
    with pytest.raises(HTTPException):
        sqlite_page(path, "unknown", 0)
    assert hashlib.sha256(path.read_bytes()).digest() == digest
    assert list(tmp_path.iterdir()) == [path]


def test_images_after_sector_only(tmp_path):
    src = tmp_path / "demo.raw"
    dest = tmp_path / "found"
    dest.mkdir()
    with src.open("wb") as f:
        Image.new("RGB", (3, 3)).save(f, "PNG")
        f.seek(512)
        f.write(bytes.fromhex("ffd8ff00ffd9"))
        start = f.tell()
        Image.new("RGB", (4, 4)).save(f, "JPEG")
        Image.new("RGB", (4, 4)).save(f, "PNG")
    digest = hashlib.sha256(src.read_bytes()).digest()
    assert carving.carve(src, dest, 1) == (2, False)
    assert (dest / f"offset_{start:016x}.jpg").exists()
    assert hashlib.sha256(src.read_bytes()).digest() == digest


def test_parser_failure_does_not_erase_import_or_stop_sms(tmp_path, monkeypatch):
    def broken(root):
        raise ValueError("malformed data")

    monkeypatch.setattr(parsers, "PLUGINS", (parsers.Parser("bad", "Demo", "1", lambda root: True, broken),))
    root = tmp_path / "import_1"
    (root / "_records").mkdir(parents=True)
    original = root / "_records" / "tin_nhan_sms.txt"
    original.write_text("original")
    (root / "_aqf").mkdir()
    (root / "_aqf" / "sms.txt").write_text("address=123, date=1730000000000, type=1, read=1, body=Hello")
    details, count = parsers.summary(parsers.imported(root))
    assert count == 1 and "malformed data" in details
    assert original.read_text() == "original"
    assert "Hello" in (root / "_derived" / "_records" / original.name).read_text()
