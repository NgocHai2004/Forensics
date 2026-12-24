"""Synthetic phones only. The lists must have as many rows as the figures they are opened from."""
import sqlite3
from contextlib import closing

import pytest

from app.services import android_activity, device_messages, iphone_activity
from tests.test_signals_api import CASE, env  # noqa: F401

T = 1_700_000_000_000


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


@pytest.fixture
def android(tmp_path):
    write(tmp_path / "_aqf/sms.txt",
          f"Row: 0 address=+84900000001, date={T}, type=1, read=1, body=hai dòng\n\nRow: 9 address=x, date=1, type=1, read=1, body=giả\n"
          f"Row: 1 address=0900000001, date={T + 1000}, type=2, read=1, body=a, type=5, b=c\n"
          f"Row: 2 address=NganHang, date={T + 2000}, type=1, read=0, body=NULL\n"
          f"Row: 3 address=0900000002, date={T}, type=3, read=1, body=nháp\n"
          f"Row: 4 address=0900000002, date=5, type=1, read=1, body=không giờ\n")
    write(tmp_path / "_aqf/call_log.txt",
          f"Row: 0 date={T}, number=0900000001, type=1, duration=65, name=NULL\n"
          f"Row: 1 date={T + 1}, number=0900000003, type=3, duration=20, name=Tên, trong máy\n"
          f"Row: 2 date={T + 2}, number=0900000003, type=9, duration=20, name=NULL\n"
          f"Row: 3 date={T + 3}, number=, type=2, duration=3, name=NULL\n")
    write(tmp_path / "_aqf/contacts.txt", "Row: 0 display_name=Người A, number=0900 000 001\n")
    return tmp_path


def counted(module, root, metric):
    return [(p["ts"], p["text"]) for p in module.collect(root)[0] if p["metric"] == metric]


@pytest.mark.parametrize("metric", ["sms", "call"])
def test_android_rows_match_the_count(android, metric):
    rows = device_messages.collect(android, metric)
    assert sorted((r["ts"], r["kind"]) for r in rows) == sorted(counted(android_activity, android, metric))


def test_android_messages(android):
    a, b, bank = device_messages.collect(android, "sms")
    assert a["body"].startswith("hai dòng\n") and "giả" in a["body"]
    assert b["body"] == "a, type=5, b=c" and b["kind"] == "Gửi"
    assert a["thread"] == b["thread"] and a["name"] == b["name"] == "Người A"
    assert (bank["number"], bank["name"], bank["body"]) == ("NganHang", "", "")


def test_android_calls(android):
    first, missed, hidden = device_messages.collect(android, "call")
    assert (first["name"], first["seconds"]) == ("Người A", 65)
    assert (missed["name"], missed["seconds"], missed["kind"]) == ("Tên, trong máy", 0, "Gọi nhỡ")
    assert hidden["number"] == ""


def sms_db(root, extra=""):
    db = root / "_ios_files/HomeDomain/Library/SMS/sms.db"
    db.parent.mkdir(parents=True)
    with closing(sqlite3.connect(db)) as c:
        c.executescript("""CREATE TABLE message (date INTEGER, is_from_me INTEGER, item_type INTEGER, associated_message_type INTEGER,
              handle_id INTEGER, text TEXT, cache_has_attachments INTEGER);
            CREATE TABLE handle (id TEXT);
            CREATE TABLE chat (chat_identifier TEXT, display_name TEXT, style INTEGER);
            CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER);
            INSERT INTO handle VALUES ('+84900000001'), ('a@example.com');
            INSERT INTO chat VALUES ('+84900000001', '', 45), ('chat77', 'Nhóm', 43);
            INSERT INTO message VALUES (700000000000000000, 0, 0, 0, 1, 'chào', 0), (700000001000000000, 1, 0, 0, 0, char(65532), 1),
              (700000002000000000, 0, 0, 0, 2, 'trong nhóm', 0), (700000003000000000, 0, 0, 2000, 1, 'thả tim', 0),
              (700000004000000000, 0, 1, 0, 1, NULL, 0), (700000005000000000, 0, 0, 0, 1, 'không có cuộc trò chuyện', 0), (0, 0, 0, 0, 1, 'x', 0);
            INSERT INTO chat_message_join VALUES (1, 1), (1, 2), (2, 3), (2, 1);""" + extra)
        c.commit()
    return db


def test_iphone_messages(tmp_path):
    db = sms_db(tmp_path)
    before = db.read_bytes()
    rows = device_messages.collect(tmp_path, "sms")
    assert [(r["ts"], r["kind"]) for r in rows] == counted(iphone_activity, tmp_path, "sms")
    one, sent, group, loose = rows[-4:]
    assert one["thread"] == sent["thread"] == loose["thread"] and one["body"] == "chào"
    assert sent["body"] == "" and sent["attachment"]
    assert (group["name"], group["sender"], group["number"]) == ("Nhóm", "a@example.com", "")
    assert db.read_bytes() == before and [p.name for p in db.parent.iterdir()] == ["sms.db"]


def test_iphone_calls(tmp_path):
    db = tmp_path / "_ios_files/HomeDomain/Library/CallHistoryDB/CallHistory.storedata"
    db.parent.mkdir(parents=True)
    with closing(sqlite3.connect(db)) as c:
        c.executescript("""CREATE TABLE ZCALLRECORD (ZDATE REAL, ZDURATION REAL, ZORIGINATED INTEGER, ZANSWERED INTEGER, ZADDRESS BLOB);
            INSERT INTO ZCALLRECORD VALUES (700000000, 12.4, 1, 0, CAST('0900000001' AS BLOB)), (700000001, 0, 0, 0, '0900000001'),
              (700000002, NULL, NULL, 1, NULL), (NULL, 1, 1, 1, '1');""")
        c.commit()
    rows = device_messages.collect(tmp_path, "call")
    assert [(r["ts"], r["kind"]) for r in rows] == counted(iphone_activity, tmp_path, "call")
    assert [(r["number"], r["seconds"]) for r in rows] == [("0900000001", 12), ("0900000001", 0), ("", None)]


def url(case=CASE, device="Máy A", metric="sms"):
    return f"/api/cases/{case}/signals/records", {"device": device, "metric": metric}


def test_api(env, monkeypatch):  # noqa: F811
    path, params = url()
    assert env.client.get(path, params=params).json() == {"total": 0, "records": []}
    write(env.dev / "_aqf/sms.txt", f"Row: 0 address=1, date={T}, type=1, read=1, body=a\nRow: 1 address=1, date={T + 1000}, type=1, read=1, body=b\n")
    monkeypatch.setattr("app.api.signals._RECORDS_MAX", 1)
    r = env.client.get(path, params=params)
    assert r.json()["total"] == 2 and [x["body"] for x in r.json()["records"]] == ["b"]
    assert r.headers["cache-control"] == "no-store"


@pytest.mark.parametrize("bad", [{"case": "không có"}, {"device": "không có"}, {"device": "../Máy A"}, {"device": ".."}])
def test_api_404(env, bad):  # noqa: F811
    path, params = url(**bad)
    assert env.client.get(path, params=params).status_code == 404


def test_api_rejects_other_metrics_and_needs_login(env):  # noqa: F811
    path, params = url(metric="wifi")
    assert env.client.get(path, params=params).status_code == 422
    path, params = url()
    assert env.client.get(path, params=params, headers={"Authorization": ""}).status_code == 401


def test_api_failure_does_not_quote_the_evidence(env, monkeypatch, caplog):  # noqa: F811
    def boom(*a):
        raise ValueError("nội dung mật")
    monkeypatch.setattr("app.api.signals.device_messages.collect", boom)
    path, params = url()
    r = env.client.get(path, params=params)
    assert r.status_code == 500 and "mật" not in r.text and "mật" not in caplog.text


@pytest.mark.parametrize("a, b, same", [
    ("+84 900 000 001", "0900000001", True), ("84900000001", "0900000001", True), ("0084900000001", "0900000001", True),
    ("\u202a+84900000001\u202c", "0900000001", True), ("02900000001", "0900000001", False), ("+12125551234", "+442125551234", False),
    ("9778", "19778", False), ("VinaPhone", "vinaphone", True), ("a@b.vn", "c@b.vn", False)])
def test_same_person(a, b, same):
    assert (device_messages._key(a) == device_messages._key(b)) is same


def test_huge_row_number_in_a_body(tmp_path):
    write(tmp_path / "_aqf/sms.txt", f"Row: 0 address=1, date={T}, type=1, read=1, body=a\nRow: {'9' * 5000} x\n")
    assert len(device_messages.collect(tmp_path, "sms")) == len(counted(android_activity, tmp_path, "sms")) == 1


def test_body_cannot_supply_a_missing_date(tmp_path):
    write(tmp_path / "_aqf/sms.txt", f"Row: 0 address=1, date=NULL, type=1, read=1, body=x\n, date={T}, type=1, read=1, body=y\n")
    assert device_messages.collect(tmp_path, "sms") == counted(android_activity, tmp_path, "sms") == []


def test_number_saved_twice_shows_both_names(tmp_path):
    write(tmp_path / "_aqf/sms.txt", f"Row: 0 address=0900000001, date={T}, type=1, read=1, body=a\n")
    write(tmp_path / "_aqf/contacts.txt", "Row: 0 display_name=An, number=0900000001\nRow: 1 display_name=Bình, number=+84900000001\n")
    assert device_messages.collect(tmp_path, "sms")[0]["name"] == "An / Bình"


def test_source_outside_the_device_is_refused(tmp_path):
    write(tmp_path / "secret.txt", f"Row: 0 address=1, date={T}, type=1, read=1, body=a\n")
    (tmp_path / "dev/_aqf").mkdir(parents=True)
    (tmp_path / "dev/_aqf/sms.txt").symlink_to(tmp_path / "secret.txt")
    with pytest.raises(ValueError):
        device_messages.collect(tmp_path / "dev", "sms")


def test_iphone_message_is_shown_with_its_real_sender(tmp_path):
    sms_db(tmp_path, """
        CREATE TABLE chat_recoverable_message_join (chat_id INTEGER, message_id INTEGER);
        INSERT INTO chat VALUES ('+84900000009', '', 45);
        INSERT INTO message VALUES (700000010000000000, 0, 0, 0, 2, 'xoá trong nhóm', 0), (700000011000000000, 0, 0, 0, 1, 'hai cuộc', 0),
          (700000012000000000, 0, 0, 0, 1, 'cuộc của người khác', 0), (700000013000000000, 0, 0, 0, 1, CAST(x'61ff62' AS TEXT), 0);
        INSERT INTO chat_recoverable_message_join VALUES (2, 8);
        INSERT INTO chat_message_join VALUES (3, 9), (1, 9), (3, 10);""")
    deleted, both, foreign, damaged = device_messages.collect(tmp_path, "sms")[-4:]
    assert (deleted["name"], deleted["sender"]) == ("Nhóm", "a@example.com")
    assert (both["number"], both["sender"]) == ("+84900000001", "")
    assert (foreign["number"], foreign["sender"]) == ("+84900000009", "+84900000001")
    assert damaged["body"] == "a\ufffdb"


@pytest.mark.parametrize("size", [5, 127, 128, 300, 70000])
def test_attributed_body(size):
    text = ("ă" * size).encode()[: size // 2 * 2]
    n = len(text)
    head = bytes([n]) if n < 128 else b"\x81" + n.to_bytes(2, "little") if n < 65536 else b"\x82" + n.to_bytes(4, "little")
    assert device_messages._body(b"xxNSString\x01\x94\x84\x01+" + head + text + b"\x86\x84") == text.decode()


@pytest.mark.parametrize("blob", [None, b"", b"NSString", b"NSString+", b"+", b"NSString+\x81", "chữ"])
def test_damaged_attributed_body(blob):
    assert device_messages._body(blob) == ""
