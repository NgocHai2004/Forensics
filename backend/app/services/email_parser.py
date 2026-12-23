"""Email parser: .eml (MIME) + .mbox (single-file mailbox) -> _records/email thIng.
Oxy Apps.rules có mail block; .159 dùng Python stdlib email + mailbox."""

from __future__ import annotations
import mailbox
import re
from email import policy
from email.header import decode_header, make_header
from email.message import EmailMessage
from pathlib import Path


def _dec(s: str) -> str:
    """Decode header (RFC 2047) safely."""
    try:
        return str(make_header(decode_header(s)))
    except Exception:
        return s or ""


def _extract_email(msg: EmailMessage) -> dict:
    """Trả dict for one .eml / mbox message."""
    frm = _dec(msg.get("From", ""))
    to = _dec(msg.get("To", ""))
    date = msg.get("Date", "")
    subj = _dec(msg.get("Subject", ""))
    # body: prefer text/plain, fallback text/html
    body = ""
    if msg.is_multipart():
        for part in msg.walk():
            if part.get_content_type() == "text/plain":
                body = part.get_payload(decode=True).decode("utf-8", "replace")
                break
    else:
        body = msg.get_payload(decode=True).decode("utf-8", "replace")
    return {"from": frm, "to": to, "date": date, "subject": subj, "body": body.strip()[:2000]}


def _write_email_records(out: Path, stem: str, recs: list[dict]) -> int:
    """Write an email record file: _records/email_<stem>.txt."""
    if not recs:
        return 0
    path = out / f"email_{stem}.txt"
    with path.open("w", encoding="utf-8") as f:
        for r in recs:
            f.write(f"From: {r['from']}\nTo: {r['to']}\nDate: {r['date']}\nSubject: {r['subject']}\n{r['body']}\n{'-'*60}\n")
    return len(recs)


def export_email_records(dest: Path, out: Path) -> int:
    """Parse .eml and .mbox under dest. Returns count of email records written."""
    emls = [f for f in dest.rglob("*.eml") if f.is_file() and "_records" not in f.parts]
    mboxes = [f for f in dest.rglob("*.mbox") if f.is_file() and "_records" not in f.parts]
    total = 0
    for e in emls:
        try:
            with open(e, "rb") as fp:
                msg = EmailMessage()
                msg.set_content(fp.read().decode("utf-8", "replace"), policy=policy.default)
            rec = _extract_email(msg)
            total += _write_email_records(out, e.stem, [rec])
        except Exception:
            pass
    for m in mboxes:
        try:
            mb = mailbox.mbox(str(m))
            recs = [_extract_email(msg) for msg in mb]
            total += _write_email_records(out, m.stem, recs)
        except Exception:
            pass
    return total