from collections import Counter
import shutil
"""Fast 2-phase Android Screen Agent: XML-first + fast screenshot burst -> background GPU Vision OCR."""
import base64
import hashlib
import io
import json
import os
import re
import subprocess
import threading
from concurrent.futures import ThreadPoolExecutor
import time
import unicodedata
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta
from pathlib import Path

import anthropic
from PIL import Image

from data_pipeline.rag import llm as rag_llm

from . import acquisition, android as android_svc
from .android import ADB
from .common import safe_name, write_parts

_lock = threading.Lock()
_serial_states: dict[str, dict[str, str]] = {}
_state: dict = {
    "running": False,
    "case": "",
    "device": "",
    "serial": "",
    "app": "",
    "direction": "up",
    "step": 0,
    "max_steps": 30,
    "lines": 0,
    "last_lines": [],
    "out_file": None,
    "done": False,
    "error": None,
    "stop": False,
    "app_states": {},
}

_NOISE_EXACT = {
    "trang chủ", "trình đơn", "đóng", "di chuyển lên", "điều hướng lên trên", "xoá khỏi nhật ký", "xóa khỏi nhật ký",
    "tìm kiếm bằng giọng nói", "tìm kiếm bằng máy ảnh", "chia sẻ ý kiến phản hồi", "lớp bản đồ", "đường đi",
    "khám phá", "nhà riêng", "nơi làm việc", "đặt vị trí", "khác", "bản đồ", "tìm hiểu thêm", "chọn trên bản đồ",
    "có thể bạn sẽ thích", "tìm trên youtube", "tìm kiếm ở đây", "bạn", "thư viện", "shorts", "đăng ký", "tạo", "hồ sơ",
    "home", "menu", "close", "navigate up", "explore", "directions", "saved", "chế độ ai", "tìm kiếm trực tiếp",
    "tìm kiếm", "quay lại", "hủy", "xóa", "thêm tuỳ chọn", "tin nhắn mới", "đăng tin", "chat", "danh bạ", "cài đặt",
    "nhắn tin", "gửi", "nhập tin nhắn", "message", "send", "gọi", "gọi video", "thông tin", "tệp đính kèm",
    "biểu tượng cảm xúc", "tin nhắn thoại", "ghi âm", "máy ảnh", "thư viện ảnh", "trở về",
    "xem thêm thông tin khác", "mở bàn phím biểu tượng cảm xúc", "mở nơi gửi các đính kèm khác",
    "mở nơi soạn tin nhắn thoại", "mở nơi gửi hình ảnh",
}
_NOISE_PFX = (
    "chỉnh sửa gợi ý ", "kích hoạt để nhập đề xuất ", "thông tin đề xuất là dựa trên",
    "đã tắt dịch vụ vị trí", "tính năng tìm kiếm ở chế độ live", "thêm địa điểm bị thiếu", "hình tượng trưng của google",
)

_BOUNDS_RE = re.compile(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]")
_TIME_ONLY_RE = re.compile(r"^\d{1,2}:\d{2}$")
_LOGIN_ACTIVITIES = ("startscreenactivity", "loginactivity", "authactivity", "welcomeactivity", "signinactivity")
_LOGIN_TEXTS = (
    "start messaging", "bắt đầu nhắn tin", "tạo tài khoản mới", "create new account",
    "đăng nhập bằng số điện thoại", "log in with", "forgot password", "quên mật khẩu",
    "đăng nhập", "đăng ký tài khoản", "tạo tài khoản", "tiếp tục với tư cách",
    "số điện thoại hoặc email", "nhập số điện thoại", "sign in", "log in", "continue as",
    "sử dụng tài khoản khác", "use another account", "agree and continue", "đồng ý và tiếp tục",
    "welcome to whatsapp", "chào mừng đến với", "enter your phone number", "đăng nhập wechat",
    "use wechat via", "sign up", "log in to",
)

_BADGE_MAP = {
    "zalo": "zalo",
    "messenger": "messenger",
    "facebook": "facebook",
    "telegram": "telegram",
    "wechat": "doc",
    "whatsapp": "doc",
    "viber": "doc",
    "instagram": "doc",
    "tiktok": "doc",
    "chrome": "doc",
    "heytap_browser": "doc",
    "maps": "doc",
    "google": "doc",
    "youtube": "doc",
}


def _is_noise(val: str) -> bool:
    low = val.strip().lower()
    return not low or len(low) <= 1 or low in _NOISE_EXACT or any(low.startswith(x) for x in _NOISE_PFX)


def app_states_for(serial: str | None) -> dict[str, str]:
    with _lock:
        if not serial:
            return {}
        return dict(_serial_states.get(serial) or {})


def _agent_client() -> tuple[anthropic.Anthropic, str]:
    token = os.environ.get("SCREEN_AGENT_AUTH_TOKEN", "").strip()
    base = os.environ.get("SCREEN_AGENT_BASE_URL", "").strip()
    model = os.environ.get("SCREEN_AGENT_MODEL", "").strip() or rag_llm.MODEL
    if token:
        kw = {"api_key": token}
        if base:
            kw["base_url"] = base
        return anthropic.Anthropic(**kw), model
    return rag_llm._get_client(), model


def status() -> dict:
    with _lock:
        return {k: v for k, v in _state.items() if k != "stop"}


def stop() -> dict:
    with _lock:
        _state["stop"] = True
        return {k: v for k, v in _state.items() if k != "stop"}


def _wm_size(serial: str) -> tuple[int, int]:
    out = android_svc.adb_shell(serial, "wm size", 10)
    m = re.search(r"(\d+)x(\d+)", out)
    return (int(m[1]), int(m[2])) if m else (1080, 1920)


def _is_unlocked(serial: str) -> bool:
    out = android_svc.adb_shell(serial, "dumpsys window policy 2>/dev/null | grep -E 'mShowingLockscreen|isStatusBarKeyguard'", 10)
    return not ("mShowingLockscreen=true" in out or "isStatusBarKeyguard=true" in out)


def _current_focus(serial: str) -> str:
    return android_svc.adb_shell(serial, "dumpsys window 2>/dev/null | grep -E 'mCurrentFocus|mFocusedApp' | head -n 3", 8).lower()


def _launch_app(serial: str, pkg: str) -> None:
    act = android_svc.adb_shell(serial, f"cmd package resolve-activity --brief {pkg} 2>/dev/null | tail -n 1", 10).strip()
    if "/" in act and not act.startswith("No activity"):
        android_svc.adb_shell(serial, f"am start -f 0x10000000 -n {act}", 12)
    else:
        android_svc.adb_shell(serial, f"monkey -p {pkg} -c android.intent.category.LAUNCHER 1", 15)


def _dump_ui_xml(serial: str) -> str:
    out = android_svc.adb_shell(serial, "uiautomator dump /dev/tty 2>/dev/null", 12)
    if "<?xml" in out:
        return out[out.index("<?xml"):]
    out = android_svc.adb_shell(
        serial,
        "uiautomator dump /data/local/tmp/_mf_ui.xml >/dev/null 2>&1 && cat /data/local/tmp/_mf_ui.xml; rm -f /data/local/tmp/_mf_ui.xml",
        20,
    )
    return out[out.index("<?xml"):] if "<?xml" in out else ""


def _screencap_jpeg(serial: str) -> tuple[bytes | None, str]:
    """Chụp màn hình nhanh thành JPEG <= 440px và trả về (jpeg_bytes, mid_crop_md5)."""
    try:
        r = subprocess.run([ADB, "-s", serial, "exec-out", "screencap", "-p"], capture_output=True, timeout=10)
        if r.returncode != 0 or not r.stdout:
            return None, ""
        with Image.open(io.BytesIO(r.stdout)) as im:
            im = im.convert("RGB")
            if im.width > 720:
                nh = int(im.height * (440 / im.width))
                im = im.resize((720, nh), Image.Resampling.BILINEAR)
            crop = im.crop((0, int(im.height * 0.16), im.width, int(im.height * 0.85)))
            sig = hashlib.md5(crop.tobytes()).hexdigest()
            buf = io.BytesIO()
            im.save(buf, format="JPEG", quality=70)
            return buf.getvalue(), sig
    except Exception:  # noqa: BLE001
        return None, ""


def _screencap_b64(serial: str) -> str | None:
    raw, _ = _screencap_jpeg(serial)
    return base64.b64encode(raw).decode("ascii") if raw else None


def _parse_bounds(b: str) -> tuple[int, int, int, int] | None:
    m = _BOUNDS_RE.search(b or "")
    return (int(m[1]), int(m[2]), int(m[3]), int(m[4])) if m else None


def _extract_lines(xml_text: str) -> list[tuple[str, str]]:
    if not xml_text:
        return []
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return []
    out: list[tuple[str, str]] = []
    for node in root.iter("node"):
        pkg = (node.attrib.get("package") or "").strip()
        if pkg in ("com.android.systemui", "com.android.backupconfirm", "com.oppo.launcher", "com.android.launcher3"):
            continue
        txt = (node.attrib.get("text") or "").strip()
        desc = (node.attrib.get("content-desc") or "").strip()
        val = txt if txt else desc
        if not val:
            continue
        clean = re.sub(r"\s+", " ", val)
        if not _is_noise(clean):
            out.append((pkg or "android", clean))
    return out


def _clickable_summary(xml_text: str) -> str:
    if not xml_text:
        return ""
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return ""
    rows: list[str] = []
    for node in root.iter("node"):
        if node.attrib.get("clickable") != "true":
            continue
        b = _parse_bounds(node.attrib.get("bounds", ""))
        if not b:
            continue
        lbl = (node.attrib.get("text") or node.attrib.get("content-desc") or "").strip()
        if not lbl:
            for c in node.iter("node"):
                t = (c.attrib.get("text") or c.attrib.get("content-desc") or "").strip()
                if t:
                    lbl = t
                    break
        if lbl:
            cx, cy = (b[0] + b[2]) // 2, (b[1] + b[3]) // 2
            rows.append(f"- ({cx},{cy}): {re.sub(r'\s+', ' ', lbl)[:70]}")
        if len(rows) >= 28:
            break
    return "\n".join(rows)


def _dismiss_backup_dialog(serial: str) -> None:
    xml_text = _dump_ui_xml(serial)
    if "com.android.backupconfirm" not in xml_text:
        return
    try:
        root = ET.fromstring(xml_text)
        for node in root.iter("node"):
            txt = (node.attrib.get("text") or "").strip().lower()
            if "không sao lưu" in txt or "do not back up" in txt:
                b = _parse_bounds(node.attrib.get("bounds", ""))
                if b:
                    android_svc.adb_shell(serial, f"input tap {(b[0]+b[2])//2} {(b[1]+b[3])//2}", 10)
                    time.sleep(0.8)
                    return
    except ET.ParseError:
        pass
    android_svc.adb_shell(serial, "input keyevent KEYCODE_BACK", 10)
    time.sleep(0.8)


def _dismiss_dual_app_picker(serial: str, app_label: str) -> None:
    xml_text = unicodedata.normalize("NFC", _dump_ui_xml(serial))
    focus = _current_focus(serial)
    if "nhân bản" not in xml_text.lower() and "chooseractivity" not in focus:
        return
    try:
        root = ET.fromstring(xml_text)
        for node in root.iter("node"):
            txt = unicodedata.normalize("NFC", (node.attrib.get("text") or "")).strip().lower()
            if txt == app_label.lower() or (app_label.lower() in txt and "nhân bản" not in txt and "hủy" not in txt):
                b = _parse_bounds(node.attrib.get("bounds", ""))
                if b:
                    android_svc.adb_shell(serial, f"input tap {(b[0]+b[2])//2} {(b[1]+b[3])//2}", 10)
                    time.sleep(2.2)
                    return
    except ET.ParseError:
        pass


def _looks_like_login(focus_str: str, xml_text: str) -> bool:
    if any(k in focus_str for k in _LOGIN_ACTIVITIES):
        return True
    low = xml_text.lower()
    return any(k in low for k in _LOGIN_TEXTS)


_NAV_LOCAL_APPS = (
    "chrome", "chrome_bookmarks", "heytap_browser", "opera", "coccoc", "sbrowser",
    "maps", "google", "youtube", "keep", "oppo_notes", "heytap_notes", "samsung_notes", "miui_notes",
)


def _quick_check_logged_in(serial: str, app_name: str, focus_str: str, xml_text: str) -> bool:
    """Kiểm tra nhanh (~1-2s) xem app đã đăng nhập chưa; chưa đăng nhập -> False để bỏ qua ngay."""
    if app_name not in _NAV_LOCAL_APPS and _looks_like_login(focus_str, xml_text):
        return False
    if app_name in _NAV_LOCAL_APPS:
        return not any(k in focus_str for k in _LOGIN_ACTIVITIES)
    img_b64 = _screencap_b64(serial)
    if not img_b64:
        return True
    try:
        client, model = _agent_client()
        resp = client.with_options(timeout=15.0).messages.create(
            model=model,
            max_tokens=80,
            messages=[{
                "role": "user",
                "content": [
                    {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": img_b64}},
                    {"type": "text", "text": (
                        f"App: {app_name}. Is this screen a login / sign-in / welcome / phone-input / create-account screen "
                        "(i.e. user is NOT logged in)? Reply JSON only: {\"logged_in\": true} or {\"logged_in\": false}."
                    )},
                ],
            }],
        )
        raw = "".join(b.text for b in resp.content if getattr(b, "type", None) == "text")
        m = re.search(r"\{.*\}", raw, re.S)
        if m:
            d = json.loads(m.group(0))
            if d.get("logged_in") is False:
                return False
    except Exception:
        pass
    return True


def _vision_step(
    client: anthropic.Anthropic, model: str, img_b64: str | None,
    w: int, h: int, app_name: str, goal: str, clickables: str,
    step_no: int, history_actions: list[str],
) -> dict | None:
    content: list[dict] = []
    if img_b64:
        content.append({
            "type": "image",
            "source": {"type": "base64", "media_type": "image/jpeg", "data": img_b64},
        })
    prompt = (
        f"UI screen {w}x{h}, app: {app_name}, step {step_no}.\n"
        f"Navigation target: {goal}\n"
        f"Recent actions: {', '.join(history_actions[-4:]) or 'none'}\n"
        f"Clickable nodes:\n{clickables or '(none)'}\n\n"
        'Reply ONLY JSON: {"logged_in": true|false, "action": "tap"|"scroll"|"back"|"done", "x": int, "y": int, "dir": "down"|"up"}'
    )
    content.append({"type": "text", "text": prompt})
    for attempt in range(2):
        c_use, m_use = (client, model) if attempt == 0 else (rag_llm._get_client(), rag_llm.MODEL)
        try:
            r = c_use.with_options(timeout=45.0).messages.create(
                model=m_use,
                max_tokens=1024,
                system="UI navigation assistant. Output ONLY valid JSON.",
                messages=[{"role": "user", "content": content}],
            )
            if getattr(r, "stop_reason", "") == "refusal":
                continue
            txt = "".join(getattr(b, "text", "") or "" for b in r.content)
            m = re.search(r"\{.*\}", txt, re.S)
            if m:
                return json.loads(m.group(0))
        except Exception:  # noqa: BLE001
            pass
        time.sleep(0.5)
    return None


def _vision_chat_read_b64(img_b64: str, w: int, h: int, app_name: str, step_hint: str) -> dict | None:
    if not img_b64:
        return None
    prompt = (
        f"Screen {w}x{h}, {app_name}. {step_hint}\n"
        "List EVERY visible chat row if on a chat list.\n"
        'If on a login/welcome screen (not logged in), return {"logged_in": false, "thread": "", "messages": []}.\n'
        "If inside a chat conversation, read ALL visible message bubbles top-to-bottom: "
        'right-aligned bubbles are sent by "Chủ máy", left-aligned bubbles are sent by the sender name (or chat title).\n'
        "Return ONLY valid JSON: "
        '{"logged_in": true|false, "thread": "<chat title>", "messages": [{"who": "Chủ máy"|"<sender>", "text": "<message>"}], "chats": [{"title": "<name>", "y": int}]}'
    )
    ollama_url = os.getenv("OLLAMA_URL", "").rstrip("/")
    if ollama_url:
        try:
            import urllib.request
            payload = json.dumps({
                "model": rag_llm.MODEL,
                "stream": False,
                "think": False,
                "format": "json",
                "options": {"num_predict": 800, "temperature": 0},
                "messages": [{"role": "user", "content": prompt, "images": [img_b64]}],
            }).encode("utf-8")
            req = urllib.request.Request(
                f"{ollama_url}/api/chat",
                data=payload,
                headers={"Content-Type": "application/json"},
            )
            with urllib.request.urlopen(req, timeout=60) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            txt = (data.get("message") or {}).get("content", "")
            m = re.search(r"\{.*\}", txt, re.S)
            if m:
                return json.loads(m.group(0))
        except Exception:
            pass
    try:
        r = rag_llm._get_client().with_options(timeout=90.0).messages.create(
            model=rag_llm.MODEL,
            max_tokens=1536,
            system="UI accessibility reader. Output ONLY valid JSON.",
            messages=[{"role": "user", "content": [
                {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": img_b64}},
                {"type": "text", "text": prompt},
            ]}],
        )
        txt = "".join(getattr(b, "text", "") or "" for b in r.content)
        m = re.search(r"\{.*\}", txt, re.S)
        return json.loads(m.group(0)) if m else None
    except Exception:  # noqa: BLE001
        return None


def _find_chat_rows_with_titles(xml_text: str, w: int, h: int, limit: int = 20) -> list[tuple[str, int, int]]:
    if not xml_text:
        return []
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return []
    rows: list[tuple[str, int, int]] = []
    y_min, y_max = int(h * 0.16), int(h * 0.88)
    def _scan_rows(require_clickable: bool) -> None:
        for node in root.iter("node"):
            if require_clickable and node.attrib.get("clickable") != "true":
                continue
            if not require_clickable and (node.attrib.get("class") or "") not in (
                "android.view.ViewGroup", "android.widget.LinearLayout",
                "android.widget.RelativeLayout", "android.widget.FrameLayout",
            ):
                continue
            if (node.attrib.get("package") or "") in ("com.android.systemui", "com.oppo.launcher"):
                continue
            b = _parse_bounds(node.attrib.get("bounds", ""))
            if not b:
                continue
            x1, y1, x2, y2 = b
            rw, rh = x2 - x1, y2 - y1
            cy = (y1 + y2) // 2
            if rw < int(w * 0.55) or rh < 55 or rh > int(h * 0.25) or not (y_min <= cy <= y_max):
                continue
            texts: list[str] = []
            for c in node.iter("node"):
                t = re.sub(r"\s+", " ", (c.attrib.get("text") or c.attrib.get("content-desc") or "").strip())
                if t and not _is_noise(t):
                    texts.append(t)
            if not texts:
                continue
            title = texts[0][:60]
            cx = (x1 + x2) // 2
            if all(abs(cy - py) > 45 for _, _, py in rows):
                rows.append((title, cx, cy))
            if len(rows) >= limit:
                break

    _scan_rows(True)
    if not rows:
        _scan_rows(False)
    return rows


def _extract_chat_screen_msgs(xml_text: str, w: int, h: int, thread_name: str) -> tuple[str, list[tuple[str, str]]]:
    if not xml_text:
        return thread_name, []
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return thread_name, []

    header_candidates: list[str] = []
    items: list[tuple[int, int, int, str]] = []
    y_hdr, y_inp = int(h * 0.12), int(h * 0.88)

    for node in root.iter("node"):
        pkg = (node.attrib.get("package") or "").strip()
        if pkg in ("com.android.systemui", "com.oppo.launcher"):
            continue
        b = _parse_bounds(node.attrib.get("bounds", ""))
        if not b:
            continue
        x1, y1, x2, y2 = b
        txt = re.sub(r"\s+", " ", (node.attrib.get("text") or "").strip())
        desc = re.sub(r"\s+", " ", (node.attrib.get("content-desc") or "").strip())
        val = txt or desc
        if not val or _is_noise(val) or _TIME_ONLY_RE.match(val):
            continue
        if y1 < y_hdr and x1 > int(w * 0.12) and x2 < int(w * 0.85):
            if not any(k in val.lower() for k in ("thành viên", "members", "online", "trực tuyến", "đang hoạt động", "vừa truy cập", "ảnh đại diện", "quay lại", "tùy chọn")):
                header_candidates.append(val)
            continue
        if y1 >= y_hdr and y2 <= y_inp:
            if val:
                items.append((y1, x1, x2, val))

    title = header_candidates[0] if header_candidates else thread_name
    items.sort(key=lambda t: (t[0], t[1]))
    msgs: list[tuple[str, str]] = []
    seen_txt: set[str] = set()
    for y1, x1, x2, val in items:
        if val in seen_txt or val == title:
            continue
        seen_txt.add(val)
        cx = (x1 + x2) / 2
        who = "Chủ máy" if cx > w * 0.54 else title
        msgs.append((who, val))
    return title, msgs


_STOP_NAME_WORDS = {"gắn", "thì", "chưa", "là", "cũng", "đã", "đang", "có", "không", "ko", "mà", "nhưng", "với", "cho", "của", "và", "trả", "lời"}


def _split_group_senders(ordered: list[tuple[str, str]], thread_title: str) -> list[tuple[str, str]]:
    """Tách tên người gửi ở đầu nội dung Telegram group XML (vd '<Sender> <text> Đã nhận lúc HH:MM')."""
    c1: Counter[str] = Counter()
    c2: Counter[str] = Counter()
    explicit: Counter[str] = Counter()
    for who, body in ordered:
        if who == "Chủ máy" or "Đã nhận lúc" not in body:
            continue
        if body.startswith(("Trả lời,", "Tin nhắn đã ghim")):
            continue
        m = re.match(r"^([A-Za-zÀ-ỹ0-9_. -]{2,28}?)\s+gắn thẻ\b", body)
        if m:
            explicit[m.group(1).strip()] += 5
        toks = body.split()
        if len(toks) >= 2:
            w1 = toks[0]
            if not re.search(r"[.!?,:;()=]$", w1) and w1.lower() not in _STOP_NAME_WORDS and re.search(r"[A-Za-zÀ-ỹ0-9]", w1):
                c1[w1] += 1
        if len(toks) >= 3:
            w1, w2 = toks[0], toks[1]
            if (
                not re.search(r"[.!?,:;()=]$", w2)
                and w1.lower() not in _STOP_NAME_WORDS
                and w2.lower() not in _STOP_NAME_WORDS
                and re.search(r"^[A-Za-zÀ-ỹ0-9_.-]+$", w2)
                and len(f"{w1} {w2}") <= 28
            ):
                c2[f"{w1} {w2}"] += 1

    senders: list[str] = list(explicit.keys())
    for k2, cnt2 in c2.items():
        if cnt2 >= 2:
            w1 = k2.split()[0]
            if c1[w1] <= cnt2 * 1.5 and k2 not in senders:
                senders.append(k2)
    for k1, cnt1 in c1.items():
        if cnt1 >= 2 and not any(s.startswith(k1 + " ") for s in senders) and k1 not in senders:
            senders.append(k1)
    senders.sort(key=len, reverse=True)
    if not senders:
        return ordered

    out: list[tuple[str, str]] = []
    for who, body in ordered:
        if who != "Chủ máy" and "Đã nhận lúc" in body:
            for s in senders:
                if body.startswith(s + " "):
                    who = s
                    body = body[len(s) + 1:].strip()
                    break
        out.append((who, body))
    return out


def _flush_chat_thread(chat_dir: Path, fname: str, thread_title: str, pages_msgs: list[list[tuple[str, str]]], base_dt: datetime) -> list[str]:
    ordered: list[tuple[str, str]] = []
    seen_msg: set[str] = set()
    for page in reversed(pages_msgs):
        for who, txt in page:
            k = f"{who}|{txt}"
            if k not in seen_msg:
                seen_msg.add(k)
                ordered.append((who, txt))
    if not ordered:
        return []
    ordered = _split_group_senders(ordered, thread_title)
    total_m = len(ordered)
    chat_lines = []
    for m_i, (who, txt) in enumerate(ordered):
        ts = (base_dt - timedelta(seconds=(total_m - m_i) * 5)).strftime("%Y-%m-%d %H:%M:%S")
        chat_lines.append(f"{ts} | {who} | {thread_title} | {txt}")
    write_parts(chat_dir / fname, "Thời gian | Từ | Tới | Nội dung", chat_lines)
    return chat_lines


def _tesseract_chat_read(img_bytes: bytes, thread_title: str) -> list[tuple[str, str]]:
    """OCR siêu nhẹ bằng Tesseract (vie+eng) + phân biệt Chủ máy/đối phương theo tọa độ X."""
    try:
        from PIL import Image
        with Image.open(io.BytesIO(img_bytes)) as im:
            im = im.convert("L")
            if im.width < 700:
                scale = 720 / im.width
                im = im.resize((720, int(im.height * scale)), Image.Resampling.BILINEAR)
            iw, ih = im.size
            buf = io.BytesIO()
            im.save(buf, format="PNG")
        env = {**os.environ, "OMP_THREAD_LIMIT": "1"}
        r = subprocess.run(
            ["tesseract", "stdin", "stdout", "-l", "vie+eng", "--psm", "6", "tsv"],
            input=buf.getvalue(),
            capture_output=True,
            timeout=10,
            env=env,
        )
        if r.returncode != 0:
            return []
        tsv = r.stdout.decode("utf-8", errors="replace").splitlines()
    except Exception:
        return []

    lines_map: dict[tuple[str, str, str], dict] = {}
    for row in tsv[1:]:
        cols = row.split("	")
        if len(cols) < 12 or cols[0] != "5":
            continue
        txt = cols[11].strip()
        if not txt:
            continue
        try:
            conf = float(cols[10])
            left, top, width, height = int(cols[6]), int(cols[7]), int(cols[8]), int(cols[9])
        except ValueError:
            continue
        if conf < 25:
            continue
        if top < ih * 0.11 or top > ih * 0.90:
            continue
        key = (cols[2], cols[3], cols[4])
        entry = lines_map.get(key)
        if entry is None:
            lines_map[key] = {
                "left": left,
                "right": left + width,
                "top": top,
                "bottom": top + height,
                "words": [txt],
            }
        else:
            entry["left"] = min(entry["left"], left)
            entry["right"] = max(entry["right"], left + width)
            entry["top"] = min(entry["top"], top)
            entry["bottom"] = max(entry["bottom"], top + height)
            entry["words"].append(txt)

    ordered = sorted(lines_map.values(), key=lambda x: (x["top"], x["left"]))
    bubbles: list[tuple[str, str, int, int]] = []
    for ln in ordered:
        text = " ".join(ln["words"]).strip()
        if not text or _is_noise(text):
            continue
        x_mid = (ln["left"] + ln["right"]) / 2
        who = "Chủ máy" if (ln["left"] > iw * 0.28 and x_mid > iw * 0.52) else thread_title
        if bubbles and bubbles[-1][0] == who and (ln["top"] - bubbles[-1][3]) <= max(24, int((ln["bottom"] - ln["top"]) * 1.6)):
            prev_who, prev_txt, prev_top, _ = bubbles[-1]
            bubbles[-1] = (prev_who, f"{prev_txt} {text}", prev_top, ln["bottom"])
        else:
            bubbles.append((who, text, ln["top"], ln["bottom"]))
    return [(w_who, w_txt) for w_who, w_txt, _, _ in bubbles]


def _process_one_thread_vision(app_name: str, chat_dir: Path, thread_dir: Path, w: int, h: int, base_dt: datetime) -> None:
    meta_f = thread_dir / "meta.json"
    meta = json.loads(meta_f.read_text(encoding="utf-8")) if meta_f.is_file() else {}
    thread_title = meta.get("title") or thread_dir.name
    fname = meta.get("fname") or thread_dir.name
    pages_msgs: list[list[tuple[str, str]]] = []
    imgs = sorted(thread_dir.glob("page_*.jpg"))
    for p_i, img_p in enumerate(imgs, 1):
        raw_img = img_p.read_bytes()
        page_msgs = _tesseract_chat_read(raw_img, thread_title)
        if not page_msgs:
            b64 = base64.b64encode(raw_img).decode("ascii")
            vc = _vision_chat_read_b64(b64, w, h, app_name, f"Inside chat '{thread_title}'. Extract ALL visible message bubbles.")
            if vc:
                t_name = str(vc.get("thread") or thread_title).strip()
                if t_name:
                    thread_title = t_name
                page_msgs = [
                    (str(m.get("who") or thread_title).strip() or thread_title, re.sub(r"\s+", " ", str(m.get("text") or "")).strip())
                    for m in (vc.get("messages") or [])
                    if str(m.get("text") or "").strip()
                ]
        if page_msgs:
            pages_msgs.append(page_msgs)
        if p_i % 3 == 0 or p_i == len(imgs):
            _flush_chat_thread(chat_dir, fname, thread_title, pages_msgs, base_dt)
    shutil.rmtree(thread_dir, ignore_errors=True)


def _process_pending_vision(dest: Path, w: int, h: int) -> None:
    """Pha 2 đa luồng: mỗi worker agent xử lý song song 1 nhóm/cuộc trò chuyện."""
    pending_root = dest / "_aqf/screen/_pending"
    if not pending_root.is_dir():
        return
    base_dt = datetime.now()
    jobs: list[tuple[str, Path, Path]] = []
    for app_dir in sorted(pending_root.iterdir()):
        if not app_dir.is_dir():
            continue
        chat_dir = dest / "_chat" / app_dir.name
        chat_dir.mkdir(parents=True, exist_ok=True)
        for thread_dir in sorted(app_dir.iterdir()):
            if thread_dir.is_dir():
                jobs.append((app_dir.name, chat_dir, thread_dir))
    if jobs:
        with ThreadPoolExecutor(max_workers=max(1, min(len(jobs), 64))) as ex:
            list(ex.map(lambda j: _process_one_thread_vision(j[0], j[1], j[2], w, h, base_dt), jobs))


def _find_node_center(xml_text: str, keywords: tuple[str, ...], y_min: int = 0, y_max: int = 99999) -> tuple[int, int] | None:
    if not xml_text:
        return None
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return None
    for node in root.iter("node"):
        b = _parse_bounds(node.attrib.get("bounds", ""))
        if not b:
            continue
        x1, y1, x2, y2 = b
        cy = (y1 + y2) // 2
        if not (y_min <= cy <= y_max):
            continue
        txt = ((node.attrib.get("text") or "") + " " + (node.attrib.get("content-desc") or "")).lower().strip()
        if txt and any(k in txt for k in keywords):
            return (x1 + x2) // 2, cy
    return None


_AD_BOT_KEYWORDS = (
    "quảng cáo", "khuyến mãi", "ưu đãi", "voucher", "chúc mừng", "thông báo sản phẩm",
    "chứng khoán", "vcbs", "shs", "vietcredit", "zalopay", "momo", "shopee", "lazada",
    "zstyle", "gamee", "recommendations", "schedule", "telegram", "cskh", "tổng đài",
    "official", "support", "hỗ trợ api", "store mmo", "premium acc",
)


def _is_ad_or_bot_chat(title: str) -> bool:
    tl = (title or "").strip().lower()
    return any(k in tl for k in _AD_BOT_KEYWORDS)


def _is_broadcast_channel(xml_text: str, h: int) -> bool:
    if not xml_text:
        return False
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return False
    for node in root.iter("node"):
        b = _parse_bounds(node.attrib.get("bounds", ""))
        if not b or b[1] > int(h * 0.20):
            continue
        txt = ((node.attrib.get("text") or "") + " " + (node.attrib.get("content-desc") or "")).lower()
        if any(k in txt for k in ("người đăng ký", "subscribers", "kênh", "channel")):
            return True
    return False


def _is_group_header(xml_text: str, h: int) -> bool:
    if not xml_text:
        return False
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return False
    for node in root.iter("node"):
        b = _parse_bounds(node.attrib.get("bounds", ""))
        if not b or b[1] > int(h * 0.20):
            continue
        txt = ((node.attrib.get("text") or "") + " " + (node.attrib.get("content-desc") or "")).lower()
        if any(k in txt for k in ("thành viên", "members")):
            return True
    return False


def _collect_list_names(serial: str, w: int, h: int, pages: int = 10) -> list[str]:
    names: list[str] = []
    seen: set[str] = set()
    empty_cnt = 0
    x_mid, y_bot, y_top = w // 2, int(h * 0.78), int(h * 0.36)
    for _ in range(pages):
        xml = _dump_ui_xml(serial)
        added = 0
        for _, txt in _extract_lines(xml):
            t = txt.strip()
            if not t or _is_noise(t) or _TIME_ONLY_RE.match(t) or len(t) > 70:
                continue
            for sep in (", người sở hữu", ", admin", ", hoạt động", ", lâu rồi", ", trực tuyến", ", vừa", ", last seen", ", online"):
                idx_s = t.lower().find(sep)
                if idx_s > 0:
                    t = t[:idx_s].strip()
                    break
            tl = t.lower()
            if any(k in tl for k in (
                "thêm bạn", "add friend", "tìm kiếm", "search", "danh bạ", "contacts",
                "mời bạn", "invite", "tạo nhóm", "thêm thành viên", "add member",
                "trực tuyến", "online", "last seen", "vừa truy cập", "truy cập",
                "hoạt động trong", "lâu rồi chưa", "xếp theo", "tìm liên hệ",
                "đổi cách sắp xếp", "tạo liên lạc", "thẻ web", "tìm người dùng",
                "thông báo", "notifications", "chủ sở hữu", "người sở hữu", "owner", "nhắn tin", "tắt âm", "rời khỏi", "quay lại", "thêm tuỳ chọn", "mô tả", "thẻ web", "người đăng ký", "link mời", "lấy mã qr", "ảnh đại diện",
                "quản trị", "trưởng nhóm", "phó nhóm", "tất cả", "bật", "tắt",
                "chia sẻ", "shared", "liên kết", "thành viên", "members", "gần đây",
            )):
                continue
            if t and tl not in ("admin", "sửa", "media", "file", "link", "âm thanh") and t not in seen:
                seen.add(t)
                names.append(t)
                added += 1
        if added == 0:
            empty_cnt += 1
            if empty_cnt >= 2:
                break
        else:
            empty_cnt = 0
        android_svc.adb_shell(serial, f"input swipe {x_mid} {y_bot} {x_mid} {y_top} 240", 10)
        time.sleep(0.45)
    return names


def _collect_tab_items(serial: str, w: int, h: int, pages: int = 4) -> list[str]:
    items: list[str] = []
    seen: set[str] = set()
    x_mid, y_bot, y_top = w // 2, int(h * 0.85), int(h * 0.30)
    for _ in range(pages):
        xml = _dump_ui_xml(serial)
        added = 0
        for _, txt in _extract_lines(xml):
            t = txt.strip()
            if not t or _is_noise(t) or len(t) > 160:
                continue
            tl = t.lower()
            if tl in ("thành viên", "media", "file", "link", "âm thanh", "quay lại", "sửa", "thêm tuỳ chọn", "thẻ web"):
                continue
            if t not in seen:
                seen.add(t)
                items.append(t)
                added += 1
        if added == 0:
            break
        android_svc.adb_shell(serial, f"input swipe {x_mid} {y_bot} {x_mid} {y_top} 220", 10)
        time.sleep(0.35)
    return items


def _crawl_group_members(
    serial: str, w: int, h: int, app_name: str, group_title: str,
    group_links: list[str] | None = None, group_files: list[str] | None = None,
    is_group: bool = True,
) -> list[str]:
    rows: list[str] = []
    app_lbl = app_name.capitalize()
    g_safe = group_title.replace("|", "/")
    if app_name == "telegram":
        android_svc.adb_shell(serial, f"input tap {w // 2} {int(h * 0.07)}", 10)
        time.sleep(0.7)
        android_svc.adb_shell(serial, f"input swipe {w // 2} {int(h * 0.78)} {w // 2} {int(h * 0.25)} 240", 10)
        time.sleep(0.4)
        info_xml = _dump_ui_xml(serial)
        m_pt = _find_node_center(info_xml, ("thành viên", "members"), y_min=int(h * 0.15), y_max=int(h * 0.90))
        l_pt = _find_node_center(info_xml, ("link", "liên kết"), y_min=int(h * 0.15), y_max=int(h * 0.90))
        f_pt = _find_node_center(info_xml, ("file", "tệp"), y_min=int(h * 0.15), y_max=int(h * 0.90))
        if group_links is not None and l_pt:
            android_svc.adb_shell(serial, f"input tap {l_pt[0]} {l_pt[1]}", 10)
            time.sleep(0.45)
            for it in _collect_tab_items(serial, w, h, pages=4):
                if "http" in it.lower():
                    group_links.append(f"- | {app_lbl} | {g_safe} | {it.replace('|', '/')}")
        if group_files is not None and f_pt:
            android_svc.adb_shell(serial, f"input tap {f_pt[0]} {f_pt[1]}", 10)
            time.sleep(0.45)
            for it in _collect_tab_items(serial, w, h, pages=4):
                if "." in it and it != group_title:
                    group_files.append(f"- | {app_lbl} | {g_safe} | {it.replace('|', '/')}")
        if is_group:
            if m_pt:
                android_svc.adb_shell(serial, f"input tap {m_pt[0]} {m_pt[1]}", 10)
                time.sleep(0.45)
            for nm in _collect_list_names(serial, w, h, pages=10):
                if nm != group_title:
                    rows.append(f"{nm.replace('|', '/')} | - | {app_lbl} - Nhóm: {g_safe}")
        android_svc.adb_shell(serial, "input keyevent KEYCODE_BACK", 10)
        time.sleep(0.4)
    elif app_name == "zalo" and is_group:
        android_svc.adb_shell(serial, f"input tap {int(w * 0.93)} {int(h * 0.07)}", 10)
        time.sleep(0.6)
        menu_xml = _dump_ui_xml(serial)
        pt = _find_node_center(menu_xml, ("xem thành viên", "thành viên", "members"))
        if pt:
            android_svc.adb_shell(serial, f"input tap {pt[0]} {pt[1]}", 10)
            time.sleep(0.6)
            for nm in _collect_list_names(serial, w, h, pages=5):
                if nm != group_title:
                    rows.append(f"{nm.replace('|', '/')} | - | {app_lbl} - Nhóm: {group_title.replace('|', '/')}")
            android_svc.adb_shell(serial, "input keyevent KEYCODE_BACK", 10)
            time.sleep(0.4)
        android_svc.adb_shell(serial, "input keyevent KEYCODE_BACK", 10)
        time.sleep(0.4)
    elif app_name in ("messenger", "wechat", "whatsapp", "viber") and is_group:
        android_svc.adb_shell(serial, f"input tap {int(w * 0.45)} {int(h * 0.07)}", 10)
        time.sleep(0.55)
        info_xml = _dump_ui_xml(serial)
        m_pt = _find_node_center(
            info_xml,
            ("xem thành viên", "thành viên", "members", "see members", "người tham gia", "participants", "chat members"),
            y_min=int(h * 0.12), y_max=int(h * 0.90),
        )
        if not m_pt:
            android_svc.adb_shell(serial, f"input tap {int(w * 0.93)} {int(h * 0.07)}", 10)
            time.sleep(0.55)
            info_xml = _dump_ui_xml(serial)
            m_pt = _find_node_center(
                info_xml,
                ("xem thành viên", "thành viên", "members", "see members", "người tham gia", "participants", "chat members"),
                y_min=int(h * 0.12), y_max=int(h * 0.90),
            )
        if m_pt:
            android_svc.adb_shell(serial, f"input tap {m_pt[0]} {m_pt[1]}", 10)
            time.sleep(0.55)
            for nm in _collect_list_names(serial, w, h, pages=8):
                if nm != group_title:
                    rows.append(f"{nm.replace('|', '/')} | - | {app_lbl} - Nhóm: {group_title.replace('|', '/')}")
            android_svc.adb_shell(serial, "input keyevent KEYCODE_BACK", 10)
            time.sleep(0.35)
        android_svc.adb_shell(serial, "input keyevent KEYCODE_BACK", 10)
        time.sleep(0.35)
    return rows


def _crawl_social_contacts(serial: str, dest: Path, w: int, h: int, app_name: str) -> None:
    rec_dir = dest / "_records"
    rec_dir.mkdir(parents=True, exist_ok=True)
    names: list[str] = []
    if app_name in ("zalo", "messenger", "wechat", "viber"):
        xml = _dump_ui_xml(serial)
        pt = _find_node_center(xml, ("danh bạ", "contacts", "mọi người", "people", "bạn bè", "friends"), y_min=int(h * 0.84), y_max=h)
        if pt:
            android_svc.adb_shell(serial, f"input tap {pt[0]} {pt[1]}", 10)
            time.sleep(0.7)
            names = _collect_list_names(serial, w, h, pages=40)
    elif app_name == "whatsapp":
        xml = _dump_ui_xml(serial)
        pt = _find_node_center(xml, ("trò chuyện mới", "new chat", "danh bạ", "contacts"))
        if pt:
            android_svc.adb_shell(serial, f"input tap {pt[0]} {pt[1]}", 10)
            time.sleep(0.7)
            names = _collect_list_names(serial, w, h, pages=40)
            android_svc.adb_shell(serial, "input keyevent KEYCODE_BACK", 10)
            time.sleep(0.4)
    elif app_name == "telegram":
        android_svc.adb_shell(serial, f"input tap {int(w * 0.08)} {int(h * 0.07)}", 10)
        time.sleep(0.5)
        xml = _dump_ui_xml(serial)
        pt = _find_node_center(xml, ("danh bạ", "contacts"))
        if pt:
            android_svc.adb_shell(serial, f"input tap {pt[0]} {pt[1]}", 10)
            time.sleep(0.7)
            names = _collect_list_names(serial, w, h, pages=40)
        android_svc.adb_shell(serial, "input keyevent KEYCODE_BACK", 10)
        time.sleep(0.4)
    if names:
        rows = [f"{n.replace('|', '/')} | - | Bạn bè {app_name.capitalize()}" for n in names]
        write_parts(rec_dir / f"danh_ba_{app_name}", "Tên | Số điện thoại | Nguồn", rows)


def _crawl_chat_peers(
    serial: str, dest: Path, w: int, h: int, app_name: str, xml0: str, max_pages: int = 40,
) -> list[str]:
    """Ưu tiên 2: quét hết danh sách người/nhóm đã từng nhắn tin trước khi vào đọc nội dung chi tiết."""
    x_mid, y_top, y_bot = w // 2, int(h * 0.22), int(h * 0.84)
    peers: list[str] = []
    seen: set[str] = set()
    no_new = 0
    for page_i in range(max_pages):
        cur_xml = xml0 if page_i == 0 else _dump_ui_xml(serial)
        rows = _find_chat_rows_with_titles(cur_xml, w, h, limit=25)
        if not rows:
            b64 = _screencap_b64(serial)
            v0 = _vision_chat_read_b64(b64, w, h, app_name, "List ALL visible chat rows with their center y coordinate.") if b64 else None
            if not v0 or v0.get("logged_in") is False:
                break
            for c_item in (v0.get("chats") or []):
                title = str(c_item.get("title") or "").strip()
                cy = int(c_item.get("y") or 0)
                if title and int(h * 0.16) <= cy <= int(h * 0.88):
                    rows.append((title[:60], w // 2, cy))
        added = 0
        for row_title, _, _ in rows:
            t = row_title.strip()
            if not t or _is_ad_or_bot_chat(t) or t in seen:
                continue
            seen.add(t)
            peers.append(t)
            added += 1
        if added == 0:
            no_new += 1
            if no_new >= 2:
                break
        else:
            no_new = 0
        android_svc.adb_shell(serial, f"input swipe {x_mid} {y_bot} {x_mid} {y_top} 320", 10)
        time.sleep(0.4)
    if peers:
        rec_dir = dest / "_records"
        rec_dir.mkdir(parents=True, exist_ok=True)
        ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        out_rows = [f"{ts} | {app_name.capitalize()} | {p.replace('|', '/')}" for p in peers]
        write_parts(rec_dir / f"da_nhan_tin_{app_name}", "Thời gian | Ứng dụng | Đối tượng / Nhóm", out_rows)
        print(f"[screen_agent] {app_name} peers: {len(peers)}")
    return peers


def _run_chat_priority_phase(
    serial: str, dest: Path, w: int, h: int, app_name: str, pkg: str, max_chats: int = 100,
) -> bool:
    """Pha 1 ưu tiên: kiểm tra đăng nhập -> lấy hết danh bạ -> lấy hết người/nhóm đã nhắn -> lấy hết thành viên các nhóm."""
    _launch_app(serial, pkg)
    time.sleep(1.4)
    _dismiss_backup_dialog(serial)
    _dismiss_dual_app_picker(serial, app_name)

    xml0 = _dismiss_optional_signin(serial, _dump_ui_xml(serial))
    focus = _current_focus(serial)
    if not _quick_check_logged_in(serial, app_name, focus, xml0):
        return False

    # Ưu tiên 1: Lấy hết danh bạ
    _crawl_social_contacts(serial, dest, w, h, app_name)
    _launch_app(serial, pkg)
    time.sleep(1.2)
    _dismiss_dual_app_picker(serial, app_name)
    _dismiss_backup_dialog(serial)
    xml0 = _dismiss_optional_signin(serial, _dump_ui_xml(serial))
    if not _quick_check_logged_in(serial, app_name, _current_focus(serial), xml0):
        return False

    # Ưu tiên 2: Quét hết danh sách người và nhóm đã từng nhắn tin
    _crawl_chat_peers(serial, dest, w, h, app_name, xml0)
    android_svc.adb_shell(serial, f"am force-stop {pkg}", 10)
    _launch_app(serial, pkg)
    time.sleep(1.4)
    xml0 = _dump_ui_xml(serial)

    # Ưu tiên 3: Vào nhanh các nhóm để lấy hết thành viên nhóm (chưa cuộn đọc tin nhắn)
    x_mid, y_top, y_bot = w // 2, int(h * 0.20), int(h * 0.85)
    group_member_rows: list[str] = []
    group_link_rows: list[str] = []
    group_file_rows: list[str] = []
    seen_threads: set[str] = set()
    no_new_pages = 0

    for list_page in range(25):
        if len(seen_threads) >= max_chats:
            break
        cur_xml = xml0 if list_page == 0 else _dump_ui_xml(serial)
        rows = _find_chat_rows_with_titles(cur_xml, w, h, limit=20)
        if not rows:
            break
        new_in_page = [r for r in rows if r[0] not in seen_threads]
        if not new_in_page:
            no_new_pages += 1
            if no_new_pages >= 2:
                break
        else:
            no_new_pages = 0
        for row_title, cx, cy in new_in_page:
            if len(seen_threads) >= max_chats:
                break
            seen_threads.add(row_title)
            if _is_ad_or_bot_chat(row_title):
                continue
            if pkg not in _current_focus(serial):
                _launch_app(serial, pkg)
                time.sleep(1.0)
            android_svc.adb_shell(serial, f"input tap {cx} {cy}", 10)
            time.sleep(0.5)
            c_xml = _dump_ui_xml(serial)
            t_name, page_msgs = _extract_chat_screen_msgs(c_xml, w, h, row_title)
            thread_title = t_name or row_title
            if not _is_broadcast_channel(c_xml, h):
                is_group_chat = _is_group_header(c_xml, h)
                if not is_group_chat and page_msgs:
                    split_p = _split_group_senders(page_msgs, thread_title)
                    if len({w_s for w_s, _ in split_p if w_s not in ("Chủ máy", thread_title)}) >= 2:
                        is_group_chat = True
                if is_group_chat:
                    got_members = _crawl_group_members(
                        serial, w, h, app_name, thread_title,
                        group_link_rows, group_file_rows, is_group=is_group_chat,
                    )
                    if got_members:
                        group_member_rows.extend(got_members)
            android_svc.adb_shell(serial, "input keyevent KEYCODE_BACK", 10)
            time.sleep(0.35)
        android_svc.adb_shell(serial, f"input swipe {x_mid} {y_bot} {x_mid} {y_top} 220", 10)
        time.sleep(0.35)

    if group_member_rows or group_link_rows or group_file_rows or seen_threads:
        rec_dir = dest / "_records"
        rec_dir.mkdir(parents=True, exist_ok=True)
        if group_member_rows:
            write_parts(rec_dir / f"danh_ba_nhom_{app_name}", "Tên | Số điện thoại | Nguồn", group_member_rows)
        if group_link_rows:
            write_parts(rec_dir / f"link_nhom_{app_name}", "Thời gian | Ứng dụng | Nhóm | Liên kết", group_link_rows)
        if group_file_rows:
            write_parts(rec_dir / f"tep_nhom_{app_name}", "Thời gian | Ứng dụng | Nhóm | Tệp", group_file_rows)
        if seen_threads:
            write_parts(rec_dir / f"danh_sach_hoi_thoai_{app_name}", "Tên hội thoại | Ứng dụng", [f"{t.replace('|', '/')} | {app_name}" for t in sorted(seen_threads)])
    return True


def _run_full_chat_agent(
    serial: str, dest: Path, w: int, h: int, app_name: str, pkg: str,
    max_chats: int = 100, scroll_pages: int = 10, wait_vision: bool = False,
    vision_pool: ThreadPoolExecutor | None = None, vision_futures: list | None = None,
    deadline: float | None = None, skip_priority: bool = False,
) -> list[str] | None:
    """Pha 1 siêu nhanh: bỏ qua XML thừa trên app Canvas, cuộn nhanh + stream sang Pha 2 GPU ngay."""
    _launch_app(serial, pkg)
    time.sleep(1.4)
    _dismiss_backup_dialog(serial)
    _dismiss_dual_app_picker(serial, app_name)

    xml0 = _dismiss_optional_signin(serial, _dump_ui_xml(serial))
    focus = _current_focus(serial)
    if not _quick_check_logged_in(serial, app_name, focus, xml0):
        return None

    if not skip_priority:
        # Bước 1: Lấy hết danh bạ bạn bè trước rồi quay lại danh sách chat
        _crawl_social_contacts(serial, dest, w, h, app_name)
        _launch_app(serial, pkg)
        time.sleep(1.2)
        _dismiss_dual_app_picker(serial, app_name)
        _dismiss_backup_dialog(serial)
        xml0 = _dump_ui_xml(serial)
        if not _quick_check_logged_in(serial, app_name, _current_focus(serial), xml0):
            return None
        # Bước 2 (Ưu tiên): Quét hết danh sách đã từng nhắn với ai trước khi vào từng hội thoại
        _crawl_chat_peers(serial, dest, w, h, app_name, xml0)
        android_svc.adb_shell(serial, f"am force-stop {pkg}", 10)
        _launch_app(serial, pkg)
        time.sleep(1.4)
        xml0 = _dump_ui_xml(serial)

    x_mid, y_top, y_bot = w // 2, int(h * 0.20), int(h * 0.85)
    chat_dir = dest / "_chat" / app_name
    scr_dir = dest / "_aqf/screen"
    pending_app = scr_dir / "_pending" / app_name
    chat_dir.mkdir(parents=True, exist_ok=True)
    scr_dir.mkdir(parents=True, exist_ok=True)

    summary_lines: list[str] = []
    group_member_rows: list[str] = []
    group_link_rows: list[str] = []
    group_file_rows: list[str] = []
    base_dt = datetime.now()
    seen_threads: set[str] = set()
    chat_idx = 0
    no_new_pages = 0
    canvas_streak = 0
    app_canvas = False

    for list_page in range(25):
        if len(seen_threads) >= max_chats or (deadline is not None and time.monotonic() >= deadline):
            break
        cur_xml = xml0 if list_page == 0 else _dump_ui_xml(serial)
        rows = _find_chat_rows_with_titles(cur_xml, w, h, limit=20)
        if not rows:
            b64 = _screencap_b64(serial)
            v0 = _vision_chat_read_b64(b64, w, h, app_name, "List ALL visible chat rows with their center y coordinate.") if b64 else None
            if not v0 or v0.get("logged_in") is False:
                break
            for c_item in (v0.get("chats") or []):
                title = str(c_item.get("title") or "").strip()
                cy = int(c_item.get("y") or 0)
                if title and int(h * 0.16) <= cy <= int(h * 0.88):
                    rows.append((title[:60], w // 2, cy))
            if not rows:
                for r_i, ry in enumerate((0.22, 0.31, 0.40, 0.49, 0.58, 0.67, 0.76), 1):
                    rows.append((f"{app_name}_chat_{list_page+1}_{r_i}", w // 2, int(h * ry)))

        new_in_page = [r for r in rows if r[0] not in seen_threads]
        if not new_in_page:
            no_new_pages += 1
            if no_new_pages >= 2:
                break
        else:
            no_new_pages = 0

        for row_title, cx, cy in new_in_page:
            if len(seen_threads) >= max_chats or (deadline is not None and time.monotonic() >= deadline):
                break
            if _is_ad_or_bot_chat(row_title):
                seen_threads.add(row_title)
                continue
            if pkg not in _current_focus(serial):
                _launch_app(serial, pkg)
                time.sleep(1.0)
            seen_threads.add(row_title)
            chat_idx += 1
            fname = f"{safe_name(row_title)}_{chat_idx}"

            android_svc.adb_shell(serial, f"input tap {cx} {cy}", 10)
            time.sleep(0.55)

            pages_msgs: list[list[tuple[str, str]]] = []
            prev_xml_sig: tuple[str, ...] = ()
            prev_img_sig = ""
            same_cnt = 0
            thread_title = row_title
            t_dir: Path | None = None
            thread_canvas = app_canvas
            is_group_chat = False
            group_info_done = False

            for p_idx in range(scroll_pages):
                if thread_canvas:
                    page_msgs = []
                else:
                    c_xml = _dump_ui_xml(serial)
                    t_name, page_msgs = _extract_chat_screen_msgs(c_xml, w, h, thread_title)
                    if t_name and t_name != row_title:
                        thread_title = t_name
                    if p_idx == 0 and _is_broadcast_channel(c_xml, h):
                        break
                    if p_idx == 0 and _is_group_header(c_xml, h):
                        is_group_chat = True
                    if not is_group_chat and page_msgs:
                        split_p = _split_group_senders(page_msgs, thread_title)
                        if len({w_s for w_s, _ in split_p if w_s not in ("Chủ máy", thread_title)}) >= 2:
                            is_group_chat = True
                    if p_idx == 0 and not group_info_done:
                        group_info_done = True
                        got_members = _crawl_group_members(serial, w, h, app_name, thread_title, group_link_rows, group_file_rows, is_group=is_group_chat)
                        if got_members:
                            group_member_rows.extend(got_members)
                    if not page_msgs:
                        thread_canvas = True

                if page_msgs:
                    sig = tuple(m[1] for m in page_msgs)
                    if sig == prev_xml_sig:
                        same_cnt += 1
                        if same_cnt >= 2:
                            break
                    else:
                        same_cnt = 0
                        pages_msgs.append(page_msgs)
                    prev_xml_sig = sig
                    if (p_idx + 1) % 3 == 0:
                        _flush_chat_thread(chat_dir, fname, thread_title, pages_msgs, base_dt)
                else:
                    jpg, img_sig = _screencap_jpeg(serial)
                    if not jpg:
                        break
                    if img_sig and img_sig == prev_img_sig:
                        same_cnt += 1
                        if same_cnt >= 2:
                            break
                    else:
                        same_cnt = 0
                        if t_dir is None:
                            t_dir = pending_app / f"{chat_idx:03d}_{safe_name(row_title)}"
                            t_dir.mkdir(parents=True, exist_ok=True)
                            (t_dir / "meta.json").write_text(json.dumps({"title": thread_title, "fname": fname}, ensure_ascii=False), encoding="utf-8")
                        (t_dir / f"page_{p_idx:03d}.jpg").write_bytes(jpg)
                    prev_img_sig = img_sig

                android_svc.adb_shell(serial, f"input swipe {x_mid} {y_top} {x_mid} {y_bot} 340", 10)
                time.sleep(0.32)

            if pages_msgs:
                canvas_streak = 0
                flushed = _flush_chat_thread(chat_dir, fname, thread_title, pages_msgs, base_dt)
                summary_lines.extend(flushed)
                for fl in flushed:
                    for u in re.findall(r"https?://\S+", fl):
                        group_link_rows.append(f"- | {app_name.capitalize()} | {thread_title.replace('|', '/')} | {u.replace('|', '/')}")
            elif t_dir is not None:
                canvas_streak += 1
                if canvas_streak >= 999:
                    app_canvas = True
                if vision_pool is not None and vision_futures is not None:
                    vision_futures.append(
                        vision_pool.submit(_process_one_thread_vision, app_name, chat_dir, t_dir, w, h, base_dt)
                    )

            android_svc.adb_shell(serial, "input keyevent KEYCODE_BACK", 10)
            time.sleep(0.4)

        android_svc.adb_shell(serial, f"input swipe {x_mid} {y_bot} {x_mid} {y_top} 220", 10)
        time.sleep(0.4)

    if group_member_rows or group_link_rows or group_file_rows:
        rec_dir = dest / "_records"
        rec_dir.mkdir(parents=True, exist_ok=True)
        if group_member_rows:
            write_parts(rec_dir / f"danh_ba_nhom_{app_name}", "Tên | Số điện thoại | Nguồn", group_member_rows)
        if group_link_rows:
            write_parts(rec_dir / f"link_nhom_{app_name}", "Thời gian | Ứng dụng | Nhóm | Liên kết", group_link_rows)
        if group_file_rows:
            write_parts(rec_dir / f"tep_nhom_{app_name}", "Thời gian | Ứng dụng | Nhóm | Tệp", group_file_rows)
    if seen_threads:
        rec_dir = dest / "_records"
        rec_dir.mkdir(parents=True, exist_ok=True)
        write_parts(rec_dir / f"danh_sach_hoi_thoai_{app_name}", "Tên hội thoại | Ứng dụng", [f"{t.replace('|', '/')} | {app_name}" for t in sorted(seen_threads)])
    if wait_vision and pending_app.is_dir():
        _process_pending_vision(dest, w, h)
    if summary_lines:
        write_parts(scr_dir / f"man_hinh_{app_name}", "Thời gian | Từ | Tới | Nội dung", summary_lines)
    return summary_lines


def _dismiss_optional_signin(serial: str, xml_text: str) -> str:
    """Bấm bỏ qua popup gợi ý đăng nhập/đồng bộ tùy chọn (Chrome, Google, Maps) để đọc lịch sử cục bộ."""
    kws = (
        "không, cảm ơn", "no thanks", "dùng không cần tài khoản", "use without an account",
        "bỏ qua", "skip", "để sau", "not now", "tiếp tục không cần",
    )
    pt = _find_node_center(xml_text, kws)
    if pt:
        android_svc.adb_shell(serial, f"input tap {pt[0]} {pt[1]}", 10)
        time.sleep(1.2)
        return _dump_ui_xml(serial)
    return xml_text


def _crawl_google_maps(serial: str, pkg: str, w: int, h: int) -> list[str] | None:
    """Mở Google Maps, bỏ qua popup nếu có, mở thanh tìm kiếm và cuộn đọc lịch sử tìm kiếm gần đây."""
    android_svc.adb_shell(serial, f"am force-stop {pkg}", 10)
    _launch_app(serial, pkg)
    time.sleep(4.0)
    xml_m = _dump_ui_xml(serial)
    pt = _find_node_center(xml_m, ("tìm kiếm ở đây", "search here"))
    if not pt:
        xml_m = _dismiss_optional_signin(serial, xml_m)
        pt = _find_node_center(xml_m, ("tìm kiếm ở đây", "search here"))
    if not pt:
        time.sleep(1.5)
        xml_m = _dump_ui_xml(serial)
        pt = _find_node_center(xml_m, ("tìm kiếm ở đây", "search here"))
    if not _quick_check_logged_in(serial, "maps", _current_focus(serial), xml_m):
        return None
    # Luôn bấm vào phần chữ bên trái/giữa thanh tìm kiếm (tránh icon micro "Tìm kiếm bằng giọng nói" bên phải)
    ty = pt[1] if pt else int(h * 0.075)
    tx = pt[0] if (pt and pt[0] < int(w * 0.65)) else int(w * 0.36)
    for _try in range(3):
        android_svc.adb_shell(serial, f"input tap {tx} {ty}", 10)
        time.sleep(2.0)
        chk = _dump_ui_xml(serial)
        if _find_node_center(chk, ("gần đây", "recent", "tìm kiếm gần đây", "recent searches")):
            android_svc.adb_shell(serial, "input keyevent KEYCODE_BACK", 10)
            time.sleep(0.8)
            break

    lines: list[str] = []
    seen_m: set[str] = set()
    ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    stop_kws = (
        "nhà hàng", "khách sạn", "trạm xăng",
        "nhật ký hiện không được lưu", "share current location", "chia sẻ vị trí hiện tại", "la bàn", "khám phá",
    )
    x_mid, y_top, y_bot = w // 2, int(h * 0.25), int(h * 0.78)
    seen_recent = False
    for scroll_idx in range(3):
        x_now = _dump_ui_xml(serial)
        in_recent = seen_recent
        added = 0
        hit_stop = False
        for _, val in _extract_lines(x_now):
            low = val.strip().lower()
            if low in ("gần đây", "recent", "tìm kiếm gần đây", "recent searches"):
                in_recent = True
                seen_recent = True
                continue
            if not in_recent:
                continue
            if "đề xuất là dựa trên nhật ký" in low or "nhật ký tìm kiếm của bạn" in low or low in ("hoạt động gần tôi", "activity near me", "recent activity"):
                continue
            if any(k in low for k in stop_kws):
                hit_stop = True
                break
            if val not in seen_m:
                seen_m.add(val)
                lines.append(f"{ts} | maps | {val}")
                added += 1
        if scroll_idx == 0 and not in_recent:
            time.sleep(1.2)
            x_now2 = _dump_ui_xml(serial)
            for _, val in _extract_lines(x_now2):
                low = val.strip().lower()
                if low in ("gần đây", "recent", "tìm kiếm gần đây", "recent searches"):
                    in_recent = True
                    seen_recent = True
                    continue
                if not in_recent:
                    continue
                if "đề xuất là dựa trên nhật ký" in low or "nhật ký tìm kiếm của bạn" in low or low in ("hoạt động gần tôi", "activity near me", "recent activity"):
                    continue
                if any(k in low for k in stop_kws):
                    hit_stop = True
                    break
                if val not in seen_m:
                    seen_m.add(val)
                    lines.append(f"{ts} | maps | {val}")
                    added += 1
        if hit_stop or (scroll_idx > 0 and added == 0):
            break
        android_svc.adb_shell(serial, f"input swipe {x_mid} {y_bot} {x_mid} {y_top} 500", 10)
        time.sleep(1.0)
    # Quay lại màn hình chính Maps (có thể cần BACK 2 lần để đóng bàn phím + thoát tìm kiếm) để mở tab "Đã lưu" / "Bạn"
    saved_pt = None
    android_svc.adb_shell(serial, f"am force-stop {pkg}", 10)
    _launch_app(serial, pkg)
    time.sleep(5.5)
    for _w in range(3):
        xml_home = _dump_ui_xml(serial)
        saved_pt = _find_node_center(xml_home, ("đã lưu", "saved", "bạn", "you"), y_min=int(h * 0.35))
        if saved_pt:
            break
        time.sleep(1.5)
    if saved_pt:
        android_svc.adb_shell(serial, f"input tap {saved_pt[0]} {saved_pt[1]}", 10)
        time.sleep(3.0)
        x_sav = _dump_ui_xml(serial)
        sav_lines = [v for _, v in _extract_lines(x_sav)]
        for label, opt_kws in (
            ("Nhà riêng", ("các tùy chọn cho nhà riêng", "home options")),
            ("Cơ quan", ("các tùy chọn cho cơ quan", "các tùy chọn cho nơi làm việc", "work options")),
        ):
            for idx_s, val in enumerate(sav_lines):
                if any(k in val.lower() for k in opt_kws) and idx_s > 0:
                    addr = sav_lines[idx_s - 1].strip()
                    if not addr or any(k in addr.lower() for k in ("đặt địa chỉ", "set home", "set work")):
                        break
                    coord_str = ""
                    pt_addr = _find_node_center(x_sav, (addr.lower(),), y_max=int(h * 0.65))
                    if pt_addr:
                        android_svc.adb_shell(serial, f"input tap {pt_addr[0]} {pt_addr[1]}", 10)
                        time.sleep(1.6)
                        x_lbl = _dump_ui_xml(serial)
                        for _, lv in _extract_lines(x_lbl):
                            m_ll = re.search(r"(-?\d{1,2}\.\d{4,})\s*,\s*(-?\d{1,3}\.\d{4,})", lv)
                            if m_ll:
                                coord_str = f" ({m_ll.group(1)}, {m_ll.group(2)})"
                                break
                        android_svc.adb_shell(serial, "input keyevent KEYCODE_BACK", 10)
                        time.sleep(1.0)
                    tag = f"[{label}] {addr}{coord_str}"
                    if tag not in seen_m:
                        seen_m.add(tag)
                        lines.append(f"{ts} | maps | {tag}")
                    break
    if not lines:
        sample = [v for _, v in _extract_lines(x_now)][:12]
        print(f"[screen_agent] maps 0 lines (pt={pt}) sample={sample}")
    return lines


def _run_opus_app_agent(
    serial: str, w: int, h: int, app_name: str, pkg: str,
    goal: str, max_steps: int = 8, start_uri: str | None = None,
) -> list[str]:
    client, model = _agent_client()
    if start_uri:
        android_svc.adb_shell(serial, f"am start -f 0x10000000 -a android.intent.action.VIEW -d {start_uri} {pkg}", 15)
    else:
        _launch_app(serial, pkg)
    time.sleep(2.0)
    _dismiss_backup_dialog(serial)
    _dismiss_dual_app_picker(serial, app_name)

    focus = _current_focus(serial)
    xml0 = _dump_ui_xml(serial)
    if not _quick_check_logged_in(serial, app_name, focus, xml0):
        return None

    seen: set[str] = set()
    captured: list[str] = []
    hist: list[str] = []
    x_mid, y_top, y_bot = w // 2, int(h * 0.28), int(h * 0.78)

    for step_no in range(1, max_steps + 1):
        xml_text = xml0 if step_no == 1 else _dump_ui_xml(serial)
        if step_no > 1 and app_name not in _NAV_LOCAL_APPS and _looks_like_login(_current_focus(serial), xml_text):
            break
        img_b64 = _screencap_b64(serial)
        clickables = _clickable_summary(xml_text)
        res = _vision_step(client, model, img_b64, w, h, app_name, goal, clickables, step_no, hist)
        if not res:
            break
        if res.get("logged_in") is False or (res.get("status") or "").lower() == "not_logged_in":
            return None if not captured else captured

        ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        for _, val in _extract_lines(xml_text):
            if val not in seen:
                seen.add(val)
                captured.append(f"{ts} | {app_name} | {val}")
        for txt in (res.get("texts") or res.get("items") or []):
            v = str(txt).strip()
            if v and not _is_noise(v) and v not in seen:
                seen.add(v)
                captured.append(f"{ts} | {app_name} | {v}")

        act = (res.get("action") or "done").lower()
        if act == "done":
            break
        if act == "tap":
            tx, ty = int(res.get("x") or x_mid), int(res.get("y") or h // 2)
            tx = max(1, min(w - 1, tx))
            ty = max(1, min(h - 1, ty))
            hist.append(f"tap({tx},{ty})")
            android_svc.adb_shell(serial, f"input tap {tx} {ty}", 10)
            time.sleep(1.2)
        elif act == "scroll":
            d = (res.get("dir") or "down").lower()
            hist.append(f"scroll({d})")
            if d == "up":
                android_svc.adb_shell(serial, f"input swipe {x_mid} {y_top} {x_mid} {y_bot} 360", 10)
            else:
                android_svc.adb_shell(serial, f"input swipe {x_mid} {y_bot} {x_mid} {y_top} 360", 10)
            time.sleep(0.8)
        elif act == "back":
            hist.append("back")
            android_svc.adb_shell(serial, "input keyevent KEYCODE_BACK", 10)
            time.sleep(0.8)
        else:
            break

    return captured


def _save_screen_output(dest: Path, name: str, captured: list[str]) -> None:
    if not captured:
        return
    scr_dir = dest / "_aqf/screen"
    rec_dir = dest / "_records"
    scr_dir.mkdir(parents=True, exist_ok=True)
    rec_dir.mkdir(parents=True, exist_ok=True)
    write_parts(scr_dir / f"man_hinh_{name}", "Thời gian | Ứng dụng | Nội dung", captured)
    write_parts(rec_dir / f"man_hinh_{name}", "Thời gian | Ứng dụng | Nội dung", captured)


def crawl_installed_apps(serial: str, dest: Path, case: str = "", device: str = "") -> None:
    """Pha 1 chụp/cuộn siêu nhanh toàn bộ app -> trả máy về Home -> Pha 2 đọc ảnh nền trên GPU."""
    if not _is_unlocked(serial):
        return
    _dismiss_backup_dialog(serial)
    pkgs_raw = android_svc.adb_shell(serial, "pm list packages", 20)
    installed = {ln.strip().removeprefix("package:") for ln in pkgs_raw.splitlines() if ln.strip()}
    w, h = _wm_size(serial)

    chat_apps = [
        ("zalo", "com.zing.zalo"),
        ("messenger", "com.facebook.orca"),
        ("telegram", "org.telegram.messenger"),
        ("wechat", "com.tencent.mm"),
        ("whatsapp", "com.whatsapp"),
        ("viber", "com.viber.voip"),
        ("instagram", "com.instagram.android"),
        ("tiktok", "com.ss.android.ugc.trill"),
    ]
    nav_apps = [
        ("chrome", "com.android.chrome", 10, "chrome://history",
         "Read Chrome browsing history and scroll down."),
        ("chrome_bookmarks", "com.android.chrome", 6, "chrome://bookmarks",
         "Read Chrome saved bookmarks and scroll down."),
        ("heytap_browser", "com.heytap.browser", 10, None,
         "Dismiss prompts if any, open History / Bookmarks / Recent searches and scroll."),
        ("opera", "com.opera.browser", 8, None,
         "Dismiss prompts if any, open History / Bookmarks / Speed Dial and scroll."),
        ("coccoc", "com.coccoc.trinhduyet", 8, None,
         "Dismiss prompts if any, open History / Bookmarks and scroll."),
        ("sbrowser", "com.sec.android.app.sbrowser", 8, None,
         "Dismiss prompts if any, open History / Bookmarks and scroll."),
        ("maps", "com.google.android.apps.maps", 12, None,
         "Dismiss sign-in/location prompt if shown, tap the text search bar at top (not voice mic) to view all recent searched addresses/places, scroll down, and tap 'Bạn'/'Đã lưu'."),
        ("google", "com.google.android.googlequicksearchbox", 10, None,
         "Tap the text search bar (not voice mic) to view recent searches."),
        ("youtube", "com.google.android.youtube", 10, None,
         "Open You / Library -> History or text search bar (not voice mic) and scroll."),
        ("keep", "com.google.android.keep", 8, None,
         "Dismiss prompts if any, read all visible notes and scroll down."),
        ("oppo_notes", "com.coloros.note", 8, None,
         "Dismiss prompts if any, read all visible notes and scroll down."),
        ("heytap_notes", "com.heytap.notes", 8, None,
         "Dismiss prompts if any, read all visible notes and scroll down."),
        ("samsung_notes", "com.samsung.android.app.notes", 8, None,
         "Dismiss prompts if any, read all visible notes and scroll down."),
        ("miui_notes", "com.miui.notes", 8, None,
         "Dismiss prompts if any, read all visible notes and scroll down."),
        ("momo", "com.mservice.momotransfer", 8, None,
         "If unlocked/logged in, open Transaction History (Lịch sử giao dịch) and scroll down to capture recent transfers."),
        ("grab", "com.grabtaxi.passenger", 8, None,
         "If logged in, open Activity / History (Hoạt động) and Saved places, scroll down."),
        ("shopee", "com.shopee.vn", 8, None,
         "If logged in, open Tôi -> Đơn mua / Lịch sử đơn hàng and Chat messages, scroll down."),
        ("vietcombank", "com.VCB", 6, None,
         "If unlocked, capture visible recent transaction history or notifications."),
        ("vietinbank", "com.vietinbank.ipay", 6, None,
         "If unlocked, capture visible recent transaction history or notifications."),
    ]

    vision_pool = ThreadPoolExecutor(max_workers=32)
    vision_futures: list = []
    with _lock:
        _serial_states[serial] = {}
        _state.update(serial=serial, running=True, app_states={})
    try:
        logged_in_apps: list[tuple[str, str]] = []

        # Pha 1 (Ưu tiên tuyệt đối cho mọi app đã đăng nhập): Danh bạ -> Người/Nhóm đã nhắn -> Thành viên nhóm
        for name, pkg in chat_apps:
            if pkg not in installed:
                continue
            bkey = _BADGE_MAP.get(name, "doc")
            with _lock:
                _state["app"] = name
                _serial_states.setdefault(serial, {})[bkey] = "running"
                _state["app_states"][bkey] = "running"
            ok_login = _run_chat_priority_phase(serial, dest, w, h, name, pkg, max_chats=100)
            if not ok_login:
                print(f"[screen_agent] {name}: not_logged_in (skipped)")
                with _lock:
                    _serial_states.setdefault(serial, {})[bkey] = "not_logged_in"
                    _state["app_states"][bkey] = "not_logged_in"
                continue
            logged_in_apps.append((name, pkg))
            print(f"[screen_agent] {name}: priority_done")
            with _lock:
                _serial_states.setdefault(serial, {})[bkey] = "done"
                _state["app_states"][bkey] = "done"

        # Pha 2 (cuộn đọc nội dung tin nhắn) tạm thời tắt: chỉ lấy danh bạ, người/nhóm đã nhắn và thành viên nhóm.

        for name, pkg, steps, uri, goal in nav_apps:
            if pkg not in installed:
                continue
            bkey = _BADGE_MAP.get(name, "doc")
            with _lock:
                _state["app"] = name
                _serial_states.setdefault(serial, {})[bkey] = "running"
                _state["app_states"][bkey] = "running"
            if name == "maps":
                lines = _crawl_google_maps(serial, pkg, w, h)
            else:
                lines = _run_opus_app_agent(serial, w, h, name, pkg, goal, max_steps=steps, start_uri=uri)
            if lines is None:
                st_val = "not_logged_in"
            else:
                _save_screen_output(dest, name, lines)
                st_val = "done"
            print(f"[screen_agent] {name}: {st_val} ({0 if lines is None else len(lines)} lines)")
            with _lock:
                if _serial_states.get(serial, {}).get(bkey) != "done" or st_val == "done":
                    _serial_states.setdefault(serial, {})[bkey] = st_val
                    _state["app_states"][bkey] = st_val
    finally:
        with _lock:
            _state["running"] = False

    android_svc.adb_shell(serial, "input keyevent KEYCODE_HOME", 10)
    def _bg():
        for fut in vision_futures:
            try:
                fut.result()
            except Exception:
                pass
        vision_pool.shutdown(wait=False)
        if not vision_futures and (dest / "_aqf/screen/_pending").is_dir():
            _process_pending_vision(dest, w, h)
        if case and device:
            try:
                acquisition.start_scan(str(dest), case, device=device)
            except Exception:
                pass
    threading.Thread(target=_bg, daemon=True).start()


def start(serial: str, case: str, device: str, dest: Path, app_pkg: str = "", direction: str = "up", max_steps: int = 30) -> dict:
    with _lock:
        if _state["running"]:
            raise RuntimeError("Agent màn hình đang chạy")
        _state.update(
            running=True, case=case, device=device, serial=serial,
            app=app_pkg or "current", direction=direction, step=0,
            max_steps=max_steps, lines=0, last_lines=[], out_file=None,
            done=False, error=None, stop=False,
        )
    threading.Thread(
        target=_worker,
        args=(serial, case, device, dest, app_pkg, direction, max_steps),
        daemon=True,
    ).start()
    return status()


def _worker(serial: str, case: str, device: str, dest: Path, app_pkg: str, direction: str, max_steps: int) -> None:
    captured: list[str] = []
    seen: set[str] = set()
    try:
        if app_pkg:
            _launch_app(serial, app_pkg)
            time.sleep(2.0)
        w, h = _wm_size(serial)
        x = w // 2
        y_top, y_bot = int(h * 0.28), int(h * 0.78)
        prev_sig: tuple[str, ...] = ()
        same_count = 0

        for step in range(1, max_steps + 1):
            with _lock:
                if _state["stop"]:
                    break
                _state["step"] = step

            xml_text = _dump_ui_xml(serial)
            items = _extract_lines(xml_text)
            sig = tuple(v for _, v in items)
            ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            for pkg, val in items:
                key = f"{pkg}|{val}"
                if key not in seen:
                    seen.add(key)
                    captured.append(f"{ts} | {pkg} | {val}")

            with _lock:
                _state["lines"] = len(captured)
                _state["last_lines"] = [x.split(" | ", 2)[-1] for x in captured[-8:]]

            if sig and sig == prev_sig:
                same_count += 1
                if same_count >= 3:
                    break
            else:
                same_count = 0
            prev_sig = sig

            with _lock:
                if _state["stop"] or step >= max_steps:
                    break

            if direction == "up":
                android_svc.adb_shell(serial, f"input swipe {x} {y_top} {x} {y_bot} 380", 10)
            else:
                android_svc.adb_shell(serial, f"input swipe {x} {y_bot} {x} {y_top} 380", 10)
            time.sleep(0.9)

        out_name = None
        if captured:
            rec_dir = dest / "_records"
            rec_dir.mkdir(parents=True, exist_ok=True)
            tag = safe_name(app_pkg or "man_hinh")
            stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
            base = rec_dir / f"man_hinh_{tag}_{stamp}"
            write_parts(base, "Thời gian | Ứng dụng | Nội dung", captured)
            out_name = f"_records/man_hinh_{tag}_{stamp}_p1.txt" if (rec_dir / f"man_hinh_{tag}_{stamp}_p1.txt").exists() else f"_records/man_hinh_{tag}_{stamp}.txt"
            try:
                acquisition.start_scan(str(dest), case, device=device)
            except Exception:
                pass

        with _lock:
            _state.update(running=False, done=True, out_file=out_name)
    except Exception as e:  # noqa: BLE001
        with _lock:
            _state.update(running=False, done=True, error=str(e)[:200])
