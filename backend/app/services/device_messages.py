"""Who and what behind the call and message counts: the rows android_activity and iphone_activity count, with content.

Reads what acquisition already produced and never writes there. The two filters must stay the same as in those modules,
so that a list always has as many rows as the figure it was opened from.
"""
import math
import re
import shutil
import sqlite3
import tempfile
import unicodedata
from collections.abc import Iterator
from contextlib import closing, contextmanager
from pathlib import Path

from .android_activity import _CALL_TYPES, _NEVER_ANSWERED, _ROW, _SMS_TYPES, _epoch
from .common import vn_time
from .iphone_activity import _CALL_DB, _SMS_DB, _apple_time

_CONTACTS_DB = "_ios_files/HomeDomain/Library/AddressBook/AddressBook.sqlitedb"
# Same single-line fields as the counting patterns; only the free text at the end may span lines.
_CALL = re.compile(r"Row: \d+ date=(\d+), number=(.*?), type=(\d+), duration=(\d+)(?:, name=((?s:.*)))?\Z")
_SMS = re.compile(r"Row: \d+ address=(.*?), date=(\d+), type=(\d+), read=[^,\n]*(?:, body=((?s:.*)))?\Z")
_CONTACT = re.compile(r"display_name=(.*?), number=(.*)")
_CONTACT_DATA = re.compile(r"display_name=(.*?), mimetype=\S*phone\S*, data1=(.*)")
_OBJECT = "\ufffc"  # stands for an attachment inside the text of an iMessage


def _value(raw: str | None) -> str:
    raw = (raw or "").strip()
    return "" if raw == "NULL" else raw


def _key(number: str) -> str:
    """One spelling per number: +84 and 0 are the same prefix. Numbers that merely end alike are different people."""
    number = "".join(ch for ch in number if unicodedata.category(ch) != "Cf").strip()
    if not re.fullmatch(r"\+?[\d\s().-]*\d[\d\s().-]*", number):
        return number.casefold()
    digits = re.sub(r"\D", "", number)
    if number.startswith("+") or digits.startswith("00"):
        digits = digits.removeprefix("00")
        return f"0{digits[2:]}" if digits.startswith("84") else f"+{digits}"
    return f"0{digits[2:]}" if digits.startswith("84") and len(digits) >= 11 else digits


def _join(names: dict[str, list[str]]) -> dict[str, str]:
    """A number saved under several names shows all of them."""
    return {key: " / ".join(dict.fromkeys(found)) for key, found in names.items()}


def _records(path: Path) -> Iterator[str]:
    """Whole rows of a content query. A body may span lines, and a line of it may look like a row out of sequence."""
    expected, row = 0, []
    with path.open(encoding="utf-8", errors="replace") as f:
        for line in f:
            m = _ROW.match(line)
            if m and int(m[1]) == expected:
                if row:
                    yield "".join(row).rstrip("\n")
                expected, row = expected + 1, []
            if expected:
                row.append(line)
    if row:
        yield "".join(row).rstrip("\n")


def _android_names(aqf: Path) -> dict[str, str]:
    names: dict[str, list[str]] = {}
    for file, pattern in (("contacts.txt", _CONTACT), ("contacts_full.txt", _CONTACT_DATA)):
        if (aqf / file).is_file():
            with (aqf / file).open(encoding="utf-8", errors="replace") as f:
                for m in filter(None, map(pattern.search, f)):
                    if _value(m[1]) and _value(m[2]):
                        names.setdefault(_key(_value(m[2])), []).append(_value(m[1]))
    return _join(names)


@contextmanager
def _copy(db: Path) -> Iterator[sqlite3.Connection]:
    """A private copy with its journal: opening the evidence itself could change it."""
    with tempfile.TemporaryDirectory(prefix="mf-ios-") as tmp:
        copy = Path(tmp) / "copy.db"
        for suffix in ("", "-wal", "-journal"):
            part = db.with_name(db.name + suffix)
            if not suffix or part.is_file():
                shutil.copyfile(part, copy.with_name(copy.name + suffix))
        with closing(sqlite3.connect(copy)) as c:
            c.row_factory = sqlite3.Row
            c.text_factory = lambda raw: raw.decode("utf-8", "replace")  # one damaged text must not hide the rest
            yield c


def _columns(c: sqlite3.Connection, table: str) -> set[str]:
    return {r[1] for r in c.execute(f"PRAGMA table_info({table})")}


def _select(c: sqlite3.Connection, table: str, wanted: tuple[str, ...]) -> str:
    """Column list for a SELECT; a column this iOS version lacks reads as NULL."""
    have = _columns(c, table)
    return ", ".join(name if name in have else f"NULL AS {name}" for name in wanted)


def _iphone_names(root: Path) -> dict[str, str]:
    db = root / _CONTACTS_DB
    names: dict[str, list[str]] = {}
    if not db.is_file():
        return {}
    try:
        with _copy(db) as c:
            for r in c.execute("SELECT p.First, p.Last, p.Organization, v.value FROM ABPerson p "
                               "JOIN ABMultiValue v ON v.record_id = p.ROWID WHERE v.property IN (3, 4)"):
                name = " ".join(x for x in (r["Last"], r["First"]) if x) or r["Organization"]
                if name and r["value"]:
                    names.setdefault(_key(str(r["value"])), []).append(str(name))
    except sqlite3.Error:  # without contacts the numbers are still shown
        pass
    return _join(names)


def _body(blob) -> str:
    """Text of an attributedBody (typedstream): "+", then a length in one byte, or 0x81 / 0x82 and two / four bytes."""
    if not isinstance(blob, bytes):
        return ""
    at = blob.find(b"NSString")
    at = blob.find(b"+", at) + 1 if at >= 0 else 0
    if not at or at >= len(blob):
        return ""
    wide = {0x81: 2, 0x82: 4}.get(blob[at], 0)
    size = int.from_bytes(blob[at + 1:at + 1 + wide], "little") if wide else blob[at]
    start = at + 1 + wide
    return blob[start:start + size].decode("utf-8", "replace")


def _seconds(raw) -> int | None:
    return round(raw) if isinstance(raw, (int, float)) and math.isfinite(raw) else None


def _row(ts: str, thread: str, number: str, name: str, **more) -> dict:
    return {"ts": ts, "thread": thread, "number": number, "name": name, **more}


def _android_messages(aqf: Path, names: dict[str, str]) -> Iterator[dict]:
    for m in filter(None, map(_SMS.match, _records(aqf / "sms.txt"))):
        ts, kind, number = _epoch(m[2]), _SMS_TYPES.get(m[3]), _value(m[1])
        if ts and kind:
            yield _row(ts, _key(number), number, names.get(_key(number), ""), kind=kind, sender="", body=_value(m[4]), attachment=False)


def _iphone_messages(root: Path, names: dict[str, str]) -> Iterator[dict]:
    with _copy(root / _SMS_DB) as c:
        tables = {r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
        handles = {r[0]: r[1] or "" for r in c.execute("SELECT ROWID, id FROM handle")} if "handle" in tables else {}
        chats, chat_of = {}, {}
        if {"chat", "chat_message_join"} <= tables:
            chats = {r["id"]: r for r in c.execute(f"SELECT ROWID AS id, {_select(c, 'chat', ('chat_identifier', 'display_name', 'style'))} FROM chat")}
            for table in ("chat_message_join", "chat_recoverable_message_join"):  # the second holds recently deleted messages
                if table in tables:
                    for message, chat in c.execute(f"SELECT message_id, chat_id FROM {table} ORDER BY chat_id"):
                        chat_of.setdefault(message, []).append(chat)
        wanted = ("date", "is_from_me", "item_type", "associated_message_type", "handle_id", "text", "attributedBody", "cache_has_attachments", "cache_roomnames")
        if not {"date", "is_from_me"} <= _columns(c, "message"):  # the count refuses such a table too
            raise ValueError("message: unexpected columns")
        for r in c.execute(f"SELECT ROWID AS id, {_select(c, 'message', wanted)} FROM message"):
            when = None if r["item_type"] or r["associated_message_type"] else _apple_time(r["date"])
            if when is None:
                continue
            handle = handles.get(r["handle_id"], "")
            within = [chats[i] for i in chat_of.get(r["id"], ()) if i in chats]
            # Listed under several chats: the one of its own sender says who wrote it
            chat = next((x for x in within if handle and _key(x["chat_identifier"] or "") == _key(handle)), within[0] if within else None)
            ident = (chat["chat_identifier"] if chat is not None else r["cache_roomnames"]) or ""
            title = (chat["display_name"] if chat is not None else "") or ""
            group = bool(title or re.fullmatch(r"chat\d+", ident) or (chat is not None and chat["style"] == 43) or (chat is None and ident))
            number = ident or handle
            body = (str(r["text"] or "") or _body(r["attributedBody"])).replace(_OBJECT, "").strip()
            other = group or (bool(handle) and _key(handle) != _key(number))
            sender = names.get(_key(handle), handle) if other and not r["is_from_me"] else ""
            yield _row(vn_time(when), f"group:{ident or chat['id']}" if group else _key(number), "" if group else number,
                       title if group else names.get(_key(number), ""), kind="Gửi" if r["is_from_me"] else "Nhận",
                       sender=sender, body=body, attachment=bool(r["cache_has_attachments"]))


def _android_calls(aqf: Path, names: dict[str, str]) -> Iterator[dict]:
    for m in filter(None, map(_CALL.match, _records(aqf / "call_log.txt"))):
        ts, kind, number = _epoch(m[1]), _CALL_TYPES.get(m[3]), _value(m[2])
        if ts and kind:
            yield _row(ts, _key(number), number, _value(m[5]) or names.get(_key(number), ""), kind=kind,
                       seconds=0 if m[3] in _NEVER_ANSWERED else int(m[4]))


def _iphone_calls(root: Path, names: dict[str, str]) -> Iterator[dict]:
    with _copy(root / _CALL_DB) as c:
        for r in c.execute(f"SELECT {_select(c, 'ZCALLRECORD', ('ZDATE', 'ZDURATION', 'ZORIGINATED', 'ZANSWERED', 'ZADDRESS', 'ZNAME'))} FROM ZCALLRECORD"):
            when = _apple_time(r["ZDATE"])
            if when is None:
                continue
            if r["ZORIGINATED"] is None:
                kind = "Không rõ chiều"
            else:
                kind = "Gọi đi" if r["ZORIGINATED"] else "Gọi nhỡ" if r["ZANSWERED"] == 0 else "Gọi đến"
            number = r["ZADDRESS"] or ""
            number = number.decode("utf-8", "replace") if isinstance(number, bytes) else str(number)
            yield _row(vn_time(when), _key(number), number, names.get(_key(number), "") or r["ZNAME"] or "", kind=kind,
                       seconds=_seconds(r["ZDURATION"]))


def collect(device_dir: Path, metric: str) -> list[dict]:
    """The messages ("sms") or calls ("call") of one device, oldest first, in Vietnam time."""
    root = Path(device_dir)
    aqf = root / "_aqf"
    file, db, android, iphone = {"sms": ("sms.txt", _SMS_DB, _android_messages, _iphone_messages),
                                 "call": ("call_log.txt", _CALL_DB, _android_calls, _iphone_calls)}[metric]
    rows: list[dict] = []
    for source in (aqf / file, root / db):
        if source.is_file() and not source.resolve().is_relative_to(root.resolve()):
            raise ValueError("source file outside the device folder")
    if (aqf / file).is_file():
        rows += android(aqf, _android_names(aqf))
    if (root / db).is_file():
        rows += iphone(root, _iphone_names(root))
    rows.sort(key=lambda r: r["ts"])
    return rows
