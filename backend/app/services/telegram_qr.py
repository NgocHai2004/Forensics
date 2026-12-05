"""Telethon QR login + full Telegram chat export to _chat/telegram."""
from __future__ import annotations

import asyncio
import base64
import io
import os
import threading
import time
from pathlib import Path
from zoneinfo import ZoneInfo

import qrcode
from telethon import TelegramClient
from telethon.tl.functions.contacts import GetContactsRequest
from telethon.tl.functions.messages import GetSearchCountersRequest
from telethon.tl.types import (
    InputMessagesFilterDocument,
    InputMessagesFilterGif,
    InputMessagesFilterMusic,
    InputMessagesFilterPhotos,
    InputMessagesFilterUrl,
    InputMessagesFilterVideo,
    InputMessagesFilterVoice,
)
from telethon.errors import PasswordHashInvalidError, SessionPasswordNeededError
from telethon.sessions import MemorySession

from ..core.config import UPLOADS, clean_name
from . import acquisition
from .common import safe_name, write_parts

_VN_TZ = ZoneInfo("Asia/Ho_Chi_Minh")
_lock = threading.Lock()
_cancel = False
_pw_value: str | None = None
_pw_ready = threading.Event()
_state: dict = {
    "running": False,
    "done": False,
    "phase": "idle",  # idle | qr | password | pulling | indexing | done | error
    "case": None,
    "device": None,
    "qr_url": None,
    "qr_data_uri": None,
    "account": None,
    "dialogs_done": 0,
    "dialogs_total": 0,
    "messages_count": 0,
    "files_written": 0,
    "current_chat": None,
    "error": None,
}


def has_env_creds() -> bool:
    return bool(os.getenv("TELEGRAM_API_ID", "").strip() and os.getenv("TELEGRAM_API_HASH", "").strip())


def get_status() -> dict:
    with _lock:
        return {**_state, "has_env_creds": has_env_creds()}


def cancel_qr() -> dict:
    global _cancel
    with _lock:
        _cancel = True
        _pw_ready.set()
        if _state["phase"] in ("qr", "password", "pulling"):
            _state["running"] = False
            _state["phase"] = "idle"
            _state["qr_url"] = None
            _state["qr_data_uri"] = None
    return get_status()


def submit_password(password: str) -> dict:
    global _pw_value
    with _lock:
        _pw_value = password
        _state["error"] = None
        _pw_ready.set()
    return get_status()


def _make_qr_uri(url: str) -> str:
    img = qrcode.make(url, box_size=8, border=2)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{b64}"


def _sender_name(sender, fallback: str) -> str:
    if sender is None:
        return fallback
    fn = getattr(sender, "first_name", None) or ""
    ln = getattr(sender, "last_name", None) or ""
    full = f"{fn} {ln}".strip()
    if full:
        return full
    title = getattr(sender, "title", None) or getattr(sender, "username", None)
    return str(title or fallback)


def _media_tag(msg) -> str:
    if getattr(msg, "photo", None):
        return "[Ảnh]"
    if getattr(msg, "voice", None):
        return "[Ghi âm]"
    if getattr(msg, "video_note", None) or getattr(msg, "video", None):
        return "[Video]"
    if getattr(msg, "sticker", None):
        return "[Sticker]"
    if getattr(msg, "document", None) or getattr(msg, "media", None):
        return "[Tệp]"
    return ""


async def _run_qr_flow(case: str, device: str, api_id: int, api_hash: str) -> None:
    global _pw_value
    client = TelegramClient(MemorySession(), api_id, api_hash)
    try:
        await client.connect()
        qr_login = await client.qr_login()
        with _lock:
            _state["phase"] = "qr"
            _state["qr_url"] = qr_login.url
            _state["qr_data_uri"] = _make_qr_uri(qr_login.url)

        while not _cancel:
            try:
                await qr_login.wait(timeout=25)
                break
            except asyncio.TimeoutError:
                if _cancel:
                    return
                await qr_login.recreate()
                with _lock:
                    _state["qr_url"] = qr_login.url
                    _state["qr_data_uri"] = _make_qr_uri(qr_login.url)
            except SessionPasswordNeededError:
                while not _cancel:
                    with _lock:
                        _state["phase"] = "password"
                        _state["qr_url"] = None
                        _state["qr_data_uri"] = None
                        _pw_ready.clear()
                        _pw_value = None
                    while not _cancel and not _pw_ready.is_set():
                        await asyncio.sleep(0.2)
                    if _cancel:
                        return
                    pw = _pw_value or ""
                    try:
                        await client.sign_in(password=pw)
                        break
                    except PasswordHashInvalidError:
                        with _lock:
                            _state["error"] = "Mật khẩu 2FA không đúng, vui lòng thử lại"
                break

        if _cancel:
            return

        me = await client.get_me()
        acc_label = _sender_name(me, "Telegram User")
        if getattr(me, "username", None):
            acc_label = f"{acc_label} (@{me.username})"

        with _lock:
            _state["phase"] = "pulling"
            _state["qr_url"] = None
            _state["qr_data_uri"] = None
            _state["account"] = acc_label

        dialogs = await client.get_dialogs()
        with _lock:
            _state["dialogs_total"] = len(dialogs)

        dest = UPLOADS / clean_name(case) / clean_name(device)
        tg_dir = dest / "_chat/telegram"
        tg_dir.mkdir(parents=True, exist_ok=True)
        media_dir = tg_dir / "media"
        media_dir.mkdir(parents=True, exist_ok=True)
        files_written = 0
        rec_dir = dest / "_records"
        rec_dir.mkdir(parents=True, exist_ok=True)
        try:
            cres = await client(GetContactsRequest(hash=0))
            c_rows = []
            for u in getattr(cres, "users", []) or []:
                nm = _sender_name(u, "").replace("|", "/").strip()
                ph = getattr(u, "phone", None) or "-"
                un = f"@{u.username}" if getattr(u, "username", None) else "Telegram"
                if nm:
                    c_rows.append(f"{nm} | {ph} | {un}")
            if c_rows:
                write_parts(rec_dir / "danh_ba_telegram", "Tên | Số điện thoại | Nguồn", c_rows)
        except Exception:
            pass
        grp_member_rows: list[str] = []

        sem = asyncio.Semaphore(max(1, min(len(dialogs), 32)))
        _COUNTERS_FILTERS = [
            InputMessagesFilterPhotos(),
            InputMessagesFilterVideo(),
            InputMessagesFilterDocument(),
            InputMessagesFilterMusic(),
            InputMessagesFilterVoice(),
            InputMessagesFilterUrl(),
            InputMessagesFilterGif(),
        ]
        stat_rows: list[str] = []

        async def _pull_dialog_stats(dialog) -> str | None:
            async with sem:
                title = (dialog.name or f"chat_{dialog.id}").replace("|", "/").strip() or f"chat_{dialog.id}"
                p_cnt = getattr(dialog.entity, "participants_count", None) or 0
                counts = [0] * 7
                try:
                    res = await client(GetSearchCountersRequest(peer=dialog.entity, filters=_COUNTERS_FILTERS))
                    for i, c_obj in enumerate(res[:7]):
                        counts[i] = getattr(c_obj, "count", 0) or 0
                except Exception:
                    pass
                return f"{title} | {p_cnt} | {counts[0]} | {counts[1]} | {counts[2]} | {counts[3]} | {counts[4]} | {counts[5]} | {counts[6]}"

        stat_res = await asyncio.gather(*(_pull_dialog_stats(d) for d in dialogs))
        stat_rows = [r for r in stat_res if r]
        if stat_rows:
            write_parts(
                rec_dir / "thong_ke_telegram",
                "Hội thoại | Thành viên | Ảnh | Video | Tệp | Âm thanh | Ghi âm | Link | GIF",
                stat_rows,
            )

        async def _thread_agent(dialog) -> None:
            nonlocal files_written
            if _cancel:
                return
            async with sem:
                if _cancel:
                    return
                title = (dialog.name or f"chat_{dialog.id}").replace("|", "/").strip() or f"chat_{dialog.id}"
                with _lock:
                    _state["current_chat"] = title

                async def _pull_members() -> list[str]:
                    m_rows: list[str] = []
                    if getattr(dialog, "is_group", False):
                        try:
                            async for p in client.iter_participants(dialog.entity, limit=500):
                                p_nm = _sender_name(p, "").replace("|", "/").strip()
                                p_ph = getattr(p, "phone", None) or "-"
                                p_un = f"@{p.username}" if getattr(p, "username", None) else ""
                                if p_nm:
                                    m_rows.append(f"{p_nm} | {p_ph} | Telegram - Nhóm: {title} {p_un}".strip())
                        except Exception:
                            pass
                    return m_rows

                async def _pull_messages() -> list[str]:
                    m_lines: list[str] = []
                    async for msg in client.iter_messages(dialog.entity, reverse=True):
                        if _cancel:
                            break
                        dt = msg.date.astimezone(_VN_TZ).strftime("%Y-%m-%d %H:%M:%S") if msg.date else ""
                        if not dt:
                            continue
                        if msg.out:
                            who = "Chủ máy"
                        else:
                            sender = await msg.get_sender()
                            who = _sender_name(sender, title).replace("|", "/").strip() or title
                        parts = []
                        if msg.message:
                            parts.append(" ".join(msg.message.split()))
                        tag = _media_tag(msg)
                        if tag:
                            fsize = getattr(getattr(msg, "file", None), "size", 0) or 0
                            if getattr(msg, "photo", None) or (0 < fsize <= 10 * 1024 * 1024):
                                try:
                                    dl = await client.download_media(msg, file=str(media_dir))
                                    if dl:
                                        tag = f"{tag} ⟦{dl}⟧"
                                except Exception:
                                    pass
                            parts.append(tag)
                        body = " ".join(parts).replace("|", "/").strip()
                        if body:
                            m_lines.append(f"{dt} | {who} | {title} | {body}")
                    return m_lines

                m_rows, lines = await asyncio.gather(_pull_members(), _pull_messages())
                with _lock:
                    if m_rows:
                        grp_member_rows.extend(m_rows)
                    _state["dialogs_done"] += 1
                    if lines:
                        write_parts(tg_dir / f"telegram_{safe_name(title)}_{abs(int(dialog.id))}", "Thời gian | Từ | Tới | Nội dung", lines)
                        files_written += 1
                        _state["messages_count"] += len(lines)
                        _state["files_written"] = files_written

        await asyncio.gather(*(_thread_agent(d) for d in dialogs))

        if grp_member_rows:
            write_parts(rec_dir / "danh_ba_nhom_telegram", "Tên | Số điện thoại | Nguồn", grp_member_rows)

        with _lock:
            _state["phase"] = "indexing"
            _state["current_chat"] = None

        try:
            acquisition.start_scan(str(dest), case, device=device)
        except Exception:
            pass

        with _lock:
            _state["phase"] = "done"
            _state["running"] = False
            _state["done"] = True
    except Exception as exc:
        with _lock:
            _state["phase"] = "error"
            _state["running"] = False
            _state["error"] = str(exc)
    finally:
        try:
            await client.disconnect()
        except Exception:
            pass


def start_qr(case: str, device: str, api_id: int | None = None, api_hash: str | None = None) -> dict:
    global _cancel
    eid = api_id or int(os.getenv("TELEGRAM_API_ID", "0") or 0)
    ehash = (api_hash or os.getenv("TELEGRAM_API_HASH", "")).strip()
    if not eid or not ehash:
        raise ValueError("Thiếu Telegram API ID / API Hash (lấy tại my.telegram.org)")

    with _lock:
        if _state["running"]:
            return {**_state, "has_env_creds": has_env_creds()}
        _cancel = False
        _pw_ready.clear()
        _state.update({
            "running": True,
            "done": False,
            "phase": "qr",
            "case": case,
            "device": device,
            "qr_url": None,
            "qr_data_uri": None,
            "account": None,
            "dialogs_done": 0,
            "dialogs_total": 0,
            "messages_count": 0,
            "files_written": 0,
            "current_chat": None,
            "error": None,
        })

    def _worker():
        asyncio.run(_run_qr_flow(case, device, eid, ehash))

    threading.Thread(target=_worker, daemon=True, name="telegram-qr").start()
    # Wait briefly for initial QR code generation
    for _ in range(30):
        with _lock:
            if _state["qr_data_uri"] or _state["phase"] in ("error", "done"):
                break
        time.sleep(0.1)
    return get_status()
