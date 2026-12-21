"""Unit tests for forensic parsers and core helpers (no DB/hardware required)."""
import sqlite3
from pathlib import Path

from app.core.config import clean_name
from app.services import records
from data_pipeline.rag.retrieval import cite


def test_clean_name():
    assert clean_name("  vu_an/../1:test*  ") == "vu_an___1_test_"


def test_cite_filters_hallucinated_ids():
    chunks = [{"file_id": 11, "loc": None}, {"file_id": 13, "loc": "00:00:10"}]
    assert cite("[#11@00:02:10] và [#13@00:00:10] và [#13@00:09:99]", chunks) == {11: None, 13: "00:00:10"}


def test_export_android_sms_and_notifications(tmp_path: Path):
    aqf = tmp_path / "_aqf"
    aqf.mkdir()
    (aqf / "sms.txt").write_text(
        "Row: 0 address=+84912345678, date=1730000000000, type=1, read=1, body=Hen gap luc 5h\n",
        encoding="utf-8",
    )
    (aqf / "notifications.txt").write_text(
        "NotificationRecord(0x123 pkg=com.facebook.orca user=0) postTime=1730000000000 "
        "android.title=String (Nguyen Van A) android.text=String (Ok ban)\n",
        encoding="utf-8",
    )
    count = records.export_records(tmp_path)
    assert count == 2
    assert "Hen gap luc 5h" in (tmp_path / "_records/tin_nhan_sms.txt").read_text(encoding="utf-8")
    assert "com.facebook.orca" in (tmp_path / "_records/thong_bao.txt").read_text(encoding="utf-8")


def test_export_ios_safari_and_calls(tmp_path: Path):
    safari_dir = tmp_path / "_ios_files/HomeDomain/Library/Safari"
    safari_dir.mkdir(parents=True)
    with sqlite3.connect(safari_dir / "History.db") as c:
        c.execute("CREATE TABLE history_items(id INTEGER PRIMARY KEY, url TEXT)")
        c.execute("CREATE TABLE history_visits(id INTEGER PRIMARY KEY, history_item INTEGER, visit_time REAL, title TEXT)")
        c.execute("INSERT INTO history_items VALUES (1, 'https://example.com')")
        c.execute("INSERT INTO history_visits VALUES (1, 1, 750000000, 'Example')")
    assert records.export_records(tmp_path) == 1
    assert "https://example.com" in (tmp_path / "_records/trinh_duyet_safari.txt").read_text(encoding="utf-8")


def test_export_locations_comma_decimal(tmp_path: Path):
    aqf = tmp_path / "_aqf"
    aqf.mkdir()
    (aqf / "location.txt").write_text(
        """Location[network 20,984011,105,741490
Location[gps 10,500000,106,650000
Location[network 20,984011,105,741490
""",
        encoding="utf-8",
    )
    records.export_records(tmp_path)
    txt = (tmp_path / "_records" / "vi_tri.txt").read_text(encoding="utf-8")
    assert "Gần nhất | 20.984011, 105.741490 | Android (network)" in txt
    assert "Gần nhất | 10.500000, 106.650000 |" in txt
