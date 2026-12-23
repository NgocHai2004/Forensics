"""Lab thử điều khiển + chụp màn hình điện thoại: K1 (Samsung, adb), K7 (scrcpy), K8 (iPhone, WDA/pymobiledevice3).

Chạy trên máy đang cắm điện thoại, không qua Docker:  python app.py  ->  http://127.0.0.1:8770
"""
import base64
import csv
import hashlib
import http.client
import io
import json
import os
import re
import shutil
import struct
import subprocess
import tempfile
import threading
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from collections import Counter
from datetime import date, datetime, timedelta
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from chat import Chat

HERE = Path(__file__).resolve().parent
RUNS = HERE / "runs"
RUNS.mkdir(exist_ok=True)
BUILD = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()  # app.py đổi sau khi server chạy -> báo trang web
BUNDLED = next(HERE.glob("tools/scrcpy-*/"), None)  # bản scrcpy tải về (có kèm adb), xem README


def tool(env: str, name: str) -> str:
    return os.environ.get(env) or (BUNDLED and shutil.which(name, path=str(BUNDLED))) or name


ADB = tool("ADB", "adb")
SCRCPY = tool("SCRCPY", "scrcpy")
PMD3 = os.environ.get("PMD3", "pymobiledevice3")
WDA = os.environ.get("WDA_URL", "http://127.0.0.1:8100")
WDA_MJPEG = os.environ.get("WDA_MJPEG_URL", "http://127.0.0.1:9100")  # luồng video của WDA, start-iphone.ps1 chuyển tiếp cổng
# "Gần đây" hàng nghìn dòng: cây đầy đủ 11 000 phần tử, 27-35 s (quá hạn 60 s thì "timed out"). Cắt ở độ sâu của ô (đo trên
# iPhone XS Max iOS 18.7: Table ở độ sâu 13, ô ở 14, chữ / nút trong ô ở 15-16; maxDepth 15 = tới hết ô): 3,6 s, nhãn ô đủ
# tên, loại cuộc gọi, giờ. Không ra dòng nào (iOS khác) thì ui() đọc lại đủ cây.
# Cây nông chứa cả danh sách (982 ô), còn mỗi cú vuốt / bấm trên màn này mất 17-50 s bất kể độ sâu, chờ rảnh hay luồng video
# (đo 16/12/2026): "Gần đây" không cuộn mà đọc cả danh sách từ một lần đọc cây, xem scan_tree.
CALLS_DEPTH, SNAPSHOT_DEPTH, SOURCE_TIMEOUT = 15, 50, 180
LAUNCH_SETTLE, LAUNCH_POLL = 6, 0.5  # giây: chờ iPhone báo app vừa mở đã ở phía trước; khoảng cách giữa hai lần hỏi
STREAM_CONNECT, STREAM_IDLE = 5, 120  # giây: chờ mở luồng; chờ khung hình kế tiếp (WDA đứng 10-20 s khi đọc cây giao diện lớn)
# Chờ màn hình đứng yên sau mỗi thao tác (giây)
WAIT_TAP, WAIT_SWIPE, WAIT_BACK, WAIT_LAUNCH = 1.5, 1.0, 1.2, 3.0
IOS_SCROLL = {"XCUIElementTypeTable", "XCUIElementTypeCollectionView", "XCUIElementTypeScrollView"}
SCROLLBAR = re.compile(r"(thanh cuon (doc|ngang)|(vertical|horizontal) scroll bar)\b")  # nhãn thanh cuộn của iOS
# App chat hay gặp: (tên, gói Android, bundle iOS). shortcut: bundle iOS lấy theo App Store, chưa thử trên iPhone thật
APPS = {
    "zalo": ("Zalo", "com.zing.zalo", "vn.com.vng.zingalo"),
    "messenger": ("Messenger", "com.facebook.orca", "com.facebook.Messenger"),
    "telegram": ("Telegram", "org.telegram.messenger", "ph.telegra.Telegraph"),
    "whatsapp": ("WhatsApp", "com.whatsapp", "net.whatsapp.WhatsApp"),
    "viber": ("Viber", "com.viber.voip", "com.viber"),
    "signal": ("Signal", "org.thoughtcrime.securesms", "org.whispersystems.signal"),
    "line": ("LINE", "jp.naver.line.android", "jp.naver.line"),
    "instagram": ("Instagram", "com.instagram.android", "com.burbn.instagram"),
}
# Danh bạ và cuộc gọi của máy: (tên, intent Android, bundle iOS, tab cần bấm sau khi mở, chữ đã bỏ dấu)
# shortcut: intent chuẩn của Android, chưa thử trên Samsung thật; app Điện thoại của iPhone mở ở tab dùng lần cuối nên bấm tab "Gần đây"
SYSTEM = {
    "danh_ba": ("Danh bạ", ["-a", "android.intent.action.VIEW", "-d", "content://contacts/people"],
                "com.apple.MobileAddressBook", ()),
    "cuoc_goi": ("Cuộc gọi gần đây", ["-a", "android.intent.action.VIEW", "-t", "vnd.android.cursor.dir/calls"],
                 "com.apple.mobilephone", ("gan day", "recents")),
}


def png_size(png: bytes) -> tuple[int, int]:
    return struct.unpack(">II", png[16:24])  # khối IHDR: rộng, cao


def bounds(s: str | None) -> tuple[int, int, int, int]:
    """'[x1,y1][x2,y2]' của uiautomator -> (x1, y1, x2, y2)."""
    b = tuple(map(int, re.findall(r"-?\d+", s or "")))
    return b if len(b) == 4 else (0, 0, 0, 0)


def android_ui(xml: str):
    """(các mục của danh sách cuộn lớn nhất, chữ đang hiện trong danh sách đó).
    Mỗi mục: (chữ, x, y, mép) với mép = 1 nếu chạm đáy khung, -1 nếu chạm đỉnh: có thể chỉ hiện một phần,
    uiautomator bỏ chữ bị khuất nên dòng đó chưa đủ chữ."""
    root = ET.fromstring(xml.encode("utf-8"))
    area = lambda b: (b[2] - b[0]) * (b[3] - b[1])
    box = max((n for n in root.iter("node") if n.get("scrollable") == "true"),
              key=lambda n: area(bounds(n.get("bounds"))), default=root)
    bx = bounds(box.get("bounds"))
    texts = lambda e: [t for n in e.iter("node") for t in [n.get("text") or n.get("content-desc")] if t]
    entries = []
    for c in box.findall("node") if box is not root else []:  # không có danh sách cuộn (popup, màn hình chính): không bấm gì
        x1, y1, x2, y2 = bounds(c.get("bounds"))
        sig = "|".join(texts(c))
        # chỉ mục nằm trọn trong khung và có chữ, để nhận ra lại sau khi cuộn
        if sig and y2 > y1 and (box is root or (y1 >= bx[1] and y2 <= bx[3])):
            entries.append((sig, (x1 + x2) // 2, (y1 + y2) // 2, 1 if y2 >= bx[3] else -1 if y1 <= bx[1] else 0))
    return entries, tuple(texts(box))


def on_screen(e, sw: float, sh: float) -> bool:
    """Phần tử iOS đang hiện. Cây lấy kèm visible thì dùng nó; lấy không kèm (nhanh gấp ~9 lần) thì xét khung nằm trong màn hình."""
    if e.get("visible") is not None:
        return e.get("visible") == "true"
    x, y, w, h = (float(e.get(k) or 0) for k in ("x", "y", "width", "height"))
    return w > 0 and h > 0 and x < sw and x + w > 0 and y < sh and y + h > 0


def ios_ui(xml: str, split_label: bool = False):
    """Như android_ui nhưng đọc cây giao diện của WebDriverAgent; toạ độ tính bằng point.
    Danh sách = khung có nhiều dòng rộng (từ nửa màn hình) có chữ nhất, ưu tiên Table / CollectionView / ScrollView.
    Đo trên iPhone thật (15/12/2026): Zalo bọc CollectionView trong ScrollView; Telegram không dùng loại khung nào trong số đó;
    app Điện thoại đánh dấu mọi dòng ở Gần đây là không hiện, chỉ chữ bên trong là hiện.
    split_label: cây đã cắt nông, ô không còn chữ con mà chỉ có nhãn gộp "Tên, 1 cuộc gọi, Loại, lúc ...": tách ở dấu ", " đầu tiên
    thành tên và phần còn lại (giờ, số cuộc gọi, loại)."""
    root = ET.fromstring(xml.encode("utf-8"))
    rect = lambda e: tuple(int(float(e.get(k) or 0)) for k in ("x", "y", "width", "height"))
    label = lambda e: e.get("label") or e.get("value")
    sw, sh = rect(next(iter(root), root))[2:]  # cỡ màn hình = khung của Application
    vis = lambda e: on_screen(e, sw, sh)
    memo = {}

    def row_texts(e):
        """Chữ của một dòng, trái sang phải rồi trên xuống dưới. Chỉ lấy StaticText nếu có (ô và khung bọc lặp lại cùng chữ);
        dòng không có StaticText thì phải có đúng một phần tử có chữ (dòng Telegram là một Button). Ô tìm kiếm, hàng
        "đang hoạt động" của Messenger (nhiều nút, không có StaticText) không phải dòng."""
        if e not in memo:
            els = [n for n in e.iter() if n is not e and vis(n) and label(n) and not SCROLLBAR.match(fold(label(n)))]
            pick = [n for n in els if n.tag == "XCUIElementTypeStaticText"] or (els if len(els) == 1 else [])
            if not els and vis(e) and label(e):
                pick = [e]
                if split_label:
                    memo[e] = label(e).split(", ", 1)
                    return memo[e]
            if any(n.tag in ("XCUIElementTypeSearchField", "XCUIElementTypeTextField") for n in e.iter()):
                pick = []
            pick.sort(key=lambda n: (round((rect(n)[1] + rect(n)[3] / 2) / 10), rect(n)[0]))
            memo[e] = list(dict.fromkeys(label(n) for n in pick))
            if len(pick) == 1 and pick[0].tag == "XCUIElementTypeButton" and pick[0].get("label") and pick[0].get("value"):
                # dòng Telegram (một Button, có khung bọc): label = "Tên\nGhim / Tắt thông báo / chưa đọc",
                # value = "Tin nhắn\nTừ: người gửi\ntin\ngiờ"
                memo[e].append(pick[0].get("value"))
        return memo[e]

    def rows_of(e):
        return [c for c in e if rect(c)[2] >= sw / 2 and rect(c)[3] > 0 and 0 <= rect(c)[1] < sh and row_texts(c)  # ô cao 0: đã thu gọn
                and not SCROLLBAR.match(fold(label(c) or ""))]

    def tabs(e):  # thanh tab: TabBar / Toolbar, hoặc thanh nổi tự vẽ (Messenger, Telegram) có từ 3 nút
        return e.tag in ("XCUIElementTypeTabBar", "XCUIElementTypeToolbar") or (
            rect(e)[2] >= sw / 2 and rect(e)[3] <= 120 and sum(c.tag == "XCUIElementTypeButton" for c in e) >= 3)

    groups = [e for e in root.iter() if len(e) > 1]
    box = max((e for e in groups if e.tag in IOS_SCROLL), key=lambda e: len(rows_of(e)), default=None)
    if box is None or len(rows_of(box)) < 2:
        # không có khung cuộn chuẩn (Telegram): khung phải dài quá đáy màn hình (hoặc cao hơn màn hình: cuộn tới cuối thì khung
        # kết thúc ngay trên thanh tab, không còn quá đáy) và có từ 3 dòng, để popup vài nút không bị coi là danh sách rồi bị bấm
        box = max((e for e in groups if (sum(rect(e)[1::2]) > sh or rect(e)[3] > sh) and len(rows_of(e)) >= 3),
                  key=lambda e: len(rows_of(e)), default=None)
    if box is None:
        return [], tuple(t for n in root.iter() if vis(n) for t in [label(n)] if t)
    _, by, _, bh = rect(box)
    top, bottom = max(by, 0), min(by + bh, sh)
    for bar in root.iter():  # thanh tiêu đề / thanh tab đè lên danh sách: dòng nằm dưới đó không coi là hiện đủ
        _, b_y, _, b_h = rect(bar)
        mid = (top + bottom) / 2
        if bar.tag == "XCUIElementTypeNavigationBar" and vis(bar) and b_y < mid and b_y + b_h > top:
            top = b_y + b_h
        if vis(bar) and mid < b_y < bottom and tabs(bar):
            bottom = b_y
    entries = []
    for c in rows_of(box):
        x, y, w, h = rect(c)
        if y >= top - 4 and y + h <= bottom + 4:  # WDA cho khung đầy đủ: dòng khuất một phần bị loại ở đây; lệch 1-2 point vẫn tính
            entries.append(("|".join(row_texts(c)), x + w // 2, y + h // 2, 0))
    return entries, tuple(t for c in rows_of(box) for t in row_texts(c))


def ios_all_rows(xml: str) -> list[tuple[str, bool]]:
    """Mọi ô của khung cuộn nhiều ô nhất, từ trên xuống (kể cả ô ngoài màn hình): ("tên|phần còn lại", đang hiện trên màn hình).
    Dùng với cây đọc nông, ô chỉ có nhãn gộp "Tên, 1 cuộc gọi, Loại, lúc ...": tách ở dấu ", " đầu tiên."""
    root = ET.fromstring(xml.encode("utf-8"))
    rect = lambda e: tuple(float(e.get(k) or 0) for k in ("x", "y", "width", "height"))
    sw, sh = rect(next(iter(root), root))[2:]
    box = max((e for e in root.iter() if e.tag in IOS_SCROLL), key=len, default=None)
    out = []
    for c in box if box is not None else ():
        text = c.get("label") or c.get("value")
        if c.tag == "XCUIElementTypeCell" and text and rect(c)[3] > 0:
            x, y, w, h = rect(c)
            out.append(("|".join(text.split(", ", 1)), y >= 0 and y + h <= sh))
    return out


class Android:
    def __init__(self, serial: str):
        self.serial, self._size = serial, None

    def adb(self, *args: str, timeout: int = 30) -> bytes:
        r = subprocess.run([ADB, "-s", self.serial, *args], capture_output=True, timeout=timeout)
        if r.returncode:
            raise RuntimeError(r.stderr.decode(errors="replace").strip() or f"adb lỗi {r.returncode}")
        return r.stdout

    def shot(self) -> bytes:
        return self.adb("exec-out", "screencap", "-p")

    def size(self):
        self._size = self._size or png_size(self.shot())
        return self._size

    def tap(self, x, y):
        self.adb("shell", "input", "tap", str(int(x)), str(int(y)))

    def tap_px(self, x, y):
        self.tap(x, y)  # ảnh xem trước cùng toạ độ pixel với máy

    def swipe(self, x1, y1, x2, y2, ms=800):
        # mặc định 800 ms: đủ chậm để Android không trượt quán tính qua nội dung
        self.adb("shell", "input", "swipe", *(str(int(v)) for v in (x1, y1, x2, y2, ms)))

    def swipe_px(self, x1, y1, x2, y2, ms=800):
        self.swipe(x1, y1, x2, y2, ms)

    def back(self):
        self.adb("shell", "input", "keyevent", "4")

    def home(self):
        self.adb("shell", "input", "keyevent", "3")

    def sh(self, *args: str) -> str:
        return self.adb("shell", *args).decode("utf-8", errors="replace")

    def stay_awake(self, on: bool):
        if on:
            self.sh("input", "keyevent", "224")  # bật màn hình nếu đang tắt
        self.sh("svc", "power", "stayon", "usb" if on else "false")

    def is_locked(self) -> bool:
        # shortcut: tên cờ màn khoá khác nhau theo bản Android; chưa thử trên Samsung thật
        return bool(re.search(r"(mDreamingLockscreen|mShowingLockscreen|isKeyguardShowing|mKeyguardShowing)=true",
                              self.sh("dumpsys", "window")))

    def unlock(self, pin: str):
        w, h = self.size()
        self.sh("input", "keyevent", "224")
        time.sleep(0.5)
        self.swipe(w / 2, h * 0.85, w / 2, h * 0.25)  # vuốt lên để hiện bàn phím mã PIN
        time.sleep(1)
        self.sh("input", "text", pin)
        self.sh("input", "keyevent", "66")  # Enter
        time.sleep(1.5)

    def airplane(self) -> bool:
        self.sh("cmd", "connectivity", "airplane-mode", "enable")  # Android 11+
        return self.sh("settings", "get", "global", "airplane_mode_on").strip() == "1"

    def installed(self) -> set[str]:
        pkgs = {line.strip()[8:] for line in self.sh("pm", "list", "packages").splitlines() if line.startswith("package:")}
        return {k for k, (_, pkg, _) in APPS.items() if pkg in pkgs}

    def launch(self, key: str):
        if key in SYSTEM:  # -S: đóng app rồi mở lại để danh sách bắt đầu từ đầu
            out = self.sh("am", "start", "-S", "-W", *SYSTEM[key][1])
            if "Error" in out:
                raise RuntimeError(out.strip()[-200:])
            return
        pkg = APPS[key][1]
        comp = self.sh("cmd", "package", "resolve-activity", "--brief", "-c", "android.intent.category.LAUNCHER",
                       pkg).strip().splitlines()[-1].strip()
        if "/" not in comp:
            raise RuntimeError(f"không tìm thấy màn hình khởi động của {pkg}")
        # -S: dừng app rồi mở lại, để vào màn hình chính (danh sách chat) chứ không vào chat đang mở dở
        self.sh("am", "start", "-S", "-W", "-n", comp)

    def ui(self):
        return android_ui(self.xml())

    def xml(self) -> str:
        out = ""
        for _ in range(2):  # đang chạy hiệu ứng thì uiautomator báo "could not get idle state"
            out = self.adb("exec-out", "uiautomator", "dump", "/dev/tty").decode("utf-8", errors="replace")
            i, j = out.find("<?xml"), out.rfind("</hierarchy>")
            if i >= 0 and j > i:
                return out[i:j + len("</hierarchy>")]
            time.sleep(1)
        # shortcut: không tự ghi XML ra /sdcard (ghi lên máy chứng cứ); máy nào không hỗ trợ /dev/tty thì báo lỗi
        raise RuntimeError("uiautomator dump /dev/tty không trả XML: " + out[-200:])


class IOS:
    def __init__(self, udid: str):
        self.udid, self.sid, self.scale, self._size = udid, None, None, None
        self.depth = None  # độ sâu cây giao diện khi đọc (None = đủ); chỉ đặt cho "Gần đây", xem CALLS_DEPTH

    def wda(self, method, path, body=None, timeout=60):
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(WDA + path, data=data, method=method, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read() or b"{}")

    def act(self, path, body):
        """Lệnh cần phiên WDA; phiên hết hạn thì tạo lại một lần."""
        for _ in range(2):
            if not self.sid:
                r = self.wda("POST", "/session", {"capabilities": {}})
                self.sid = r.get("sessionId") or r["value"]["sessionId"]
            try:
                return self.wda("POST", f"/session/{self.sid}{path}", body)
            except urllib.error.HTTPError:
                self.sid = None
        raise RuntimeError(f"WDA từ chối {path}")

    def shot(self) -> bytes:
        if wda_ok():
            return base64.b64decode(self.wda("GET", "/screenshot")["value"])
        # shortcut: pymobiledevice3 tự chọn iPhone duy nhất đang cắm; cắm nhiều iPhone thì phải chạy tunneld và truyền --tunnel UDID
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / "s.png"
            r = subprocess.run([PMD3, "developer", "dvt", "screenshot", str(f)], capture_output=True, text=True, timeout=120)
            if r.returncode or not f.exists():
                raise RuntimeError(r.stderr.strip()[-300:] or "pymobiledevice3 không chụp được (cần bật Developer Mode)")
            return f.read_bytes()

    def size(self):
        if not self._size:
            v = self.wda("GET", "/window/size")["value"]
            self._size = (v["width"], v["height"])
        return self._size

    def tap(self, x, y):
        # W3C actions thay /wda/tap: ~0,63 s so với ~1 s mỗi lần bấm (đo 15/12/2026, iPhone XS Max iOS 18.7).
        # Nhấn 50 ms: đủ ngắn để không thành nhấn giữ
        self.act("/actions", {"actions": [{"type": "pointer", "id": "f1", "parameters": {"pointerType": "touch"}, "actions": [
            {"type": "pointerMove", "duration": 0, "x": x, "y": y}, {"type": "pointerDown"},
            {"type": "pause", "duration": 50}, {"type": "pointerUp"}]}]})

    def px(self) -> float:
        """Số pixel ảnh chụp trên mỗi point: ảnh tính bằng pixel, WDA bấm theo point."""
        self.scale = self.scale or self.wda("GET", "/wda/screen")["value"]["scale"]
        return self.scale

    def tap_px(self, x, y):
        s = self.px()
        self.tap(x / s, y / s)

    def swipe(self, x1, y1, x2, y2, ms=None):
        # duration = thời gian giữ trước khi kéo (không phải tốc độ kéo); ngắn để không mở menu nhấn giữ trong chat
        self.act("/wda/dragfromtoforduration", {"fromX": x1, "fromY": y1, "toX": x2, "toY": y2, "duration": 0.1})

    def swipe_px(self, x1, y1, x2, y2, ms=None):
        s = self.px()
        self.swipe(x1 / s, y1 / s, x2 / s, y2 / s)

    def back(self):
        w, h = self.size()
        # shortcut: iPhone không có nút Back, vuốt từ mép trái; app không nhận cử chỉ này thì bấm nút Back trên ảnh
        self.swipe(1, h / 2, w * 0.7, h / 2)

    def home(self):
        self.wda("POST", "/wda/homescreen", {})

    def is_locked(self) -> bool:
        return bool(self.wda("GET", "/wda/locked")["value"])

    def installed(self):
        return None  # WDA không liệt kê app đã cài: cứ thử mở, lỗi thì bỏ qua app đó

    def launch(self, key: str):
        bundle = (APPS.get(key) or SYSTEM[key])[2]
        self.act("/wda/apps/terminate", {"bundleId": bundle})  # mở lại từ đầu để vào màn danh sách chat
        self.act("/wda/apps/launch", {"bundleId": bundle})
        end = time.time() + LAUNCH_SETTLE
        while (front := self.wda("GET", "/wda/activeAppInfo")["value"].get("bundleId")) != bundle:
            # app đang chạy nền (Danh bạ, Điện thoại: terminate không đóng được) mở lại xong vẫn báo màn hình chính một lúc
            if time.time() > end:  # đã từng vuốt nhầm vào Spotlight và app khác: app đang mở không đúng thì không thao tác
                raise RuntimeError(f"app đang mở là {front}, không phải {bundle}")
            time.sleep(LAUNCH_POLL)

    def ui(self):
        entries, texts = ios_ui(self.xml(), split_label=bool(self.depth))
        if not entries and self.depth:  # đọc nông không tới các dòng (iOS khác, cây sâu hơn): đọc lại đủ cây
            return ios_ui(self.xml(full=True))
        return entries, texts

    def xml(self, full: bool = False) -> str:
        # bỏ visible: WDA tính nó rất chậm (Messenger 6,7 s -> 0,7 s; Gần đây 1104 dòng thì quá 60 s), xem on_screen
        read = lambda: self.wda("GET", "/source?excluded_attributes=visible", timeout=SOURCE_TIMEOUT)["value"]
        return read() if full else self.shallow(read)

    def shallow(self, fn):
        """Chạy fn() với cây giao diện cắt ở self.depth (không đặt thì chạy thẳng). snapshotMaxDepth là cài đặt chung của WDA:
        trả về mặc định ngay sau mỗi lệnh để công cụ khác (mobile-mcp) không bị cắt cây."""
        if not self.depth:
            return fn()
        self.act("/appium/settings", {"settings": {"snapshotMaxDepth": self.depth}})
        try:
            return fn()
        finally:
            try:
                self.act("/appium/settings", {"settings": {"snapshotMaxDepth": SNAPSHOT_DEPTH}})
            except (OSError, RuntimeError):
                pass  # WDA đã chết: lỗi của fn() mới là lỗi cần báo


def wda_ok() -> bool:
    try:
        urllib.request.urlopen(WDA + "/status", timeout=2).close()
        return True
    except (OSError, ValueError):
        return False


DEVS: dict[str, Android | IOS] = {}


def list_devices():
    devs, missing = [], []
    try:
        out = subprocess.run([ADB, "devices", "-l"], capture_output=True, text=True, timeout=10).stdout
        for line in out.splitlines()[1:]:
            p = line.split()
            if len(p) >= 2:
                model = next((x[6:] for x in p if x.startswith("model:")), "")
                devs.append({"id": f"android:{p[0]}", "label": f"Android {model} {p[0]}", "state": p[1]})
    except (OSError, subprocess.SubprocessError):
        missing.append("adb")
    try:
        out = subprocess.run([PMD3, "usbmux", "list"], capture_output=True, text=True,
                             encoding="utf-8", errors="replace", timeout=30).stdout
        for d in json.loads(out or "[]"):
            dev_id = "ios:" + (d.get("UniqueDeviceID") or d.get("Identifier") or d.get("SerialNumber") or "")
            if dev_id not in {x["id"] for x in devs}:  # cùng máy có thể hiện cả qua USB lẫn Wi-Fi
                devs.append({"id": dev_id, "label": f"iPhone {d.get('DeviceName', '')} iOS {d.get('ProductVersion', '')}",
                             "state": "device"})
    except (OSError, subprocess.SubprocessError):
        missing.append("pymobiledevice3")
    except ValueError:
        pass  # pymobiledevice3 in ra chữ thay vì JSON: coi như không có iPhone
    wda = wda_ok()
    if wda and not any(x["id"].startswith("ios:") for x in devs):  # WDA đã chạy (go-ios forward) dù usbmux không thấy máy
        devs.append({"id": "ios:wda", "label": f"iPhone qua WDA {WDA}", "state": "device"})
    stale = hashlib.sha256(Path(__file__).read_bytes()).hexdigest() != BUILD
    return {"devices": devs, "missing": missing, "wda": wda, "stale": stale}


def get_dev(dev_id: str):
    if dev_id not in DEVS:
        kind, _, ident = dev_id.partition(":")
        if kind not in ("android", "ios") or not ident:
            raise HTTPException(400, "id thiết bị không hợp lệ")
        DEVS[dev_id] = Android(ident) if kind == "android" else IOS(ident)
    return DEVS[dev_id]


# --- Lưu chứng cứ: mỗi máy một thư mục phiên, ảnh + hashes.sha256 + log.jsonl ---
LOCK = threading.Lock()
SESS: dict[str, Path] = {}


def sess_dir(dev_id: str) -> Path:
    if dev_id not in SESS:
        safe = re.sub(r"[^\w.-]", "_", dev_id)
        base = RUNS / f"{datetime.now():%Y%m%d-%H%M%S}_{safe}"
        d, k = base, 1
        while d.exists():  # bấm "Phiên mới" 2 lần trong 1 giây: không gộp vào phiên cũ
            k += 1
            d = base.with_name(f"{base.name}-{k}")
        d.mkdir(parents=True)
        SESS[dev_id] = d
    return SESS[dev_id]


def log(dev_id: str, action: str, **kw):
    line = {"t": datetime.now().astimezone().isoformat(timespec="seconds"), "action": action, **kw}
    with open(sess_dir(dev_id) / "log.jsonl", "a", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(line, ensure_ascii=False) + "\n")


def add_file(dev_id: str, path: Path, action: str, **extra):
    """Băm SHA-256, ghi hashes.sha256 ở gốc phiên (kiểm lại được bằng sha256sum -c chạy ở gốc phiên) và nhật ký.
    Tên file là đường dẫn tương đối so với gốc phiên: ảnh Claude lưu nằm trong thư mục con shots/..."""
    root = sess_dir(dev_id)
    name = path.relative_to(root).as_posix()
    with open(path, "rb") as f:
        h = hashlib.file_digest(f, "sha256").hexdigest()
    # newline="\n": Windows mặc định ghi \r\n, sha256sum -c sẽ không đọc được tên file
    with open(root / "hashes.sha256", "a", encoding="utf-8", newline="\n") as f:
        f.write(f"{h}  {name}\n")
    log(dev_id, action, file=name, sha256=h, **extra)
    return {"file": f"{root.name}/{name}", "sha256": h}


def save_shot(dev_id: str, label: str, texts=()):
    png = get_dev(dev_id).shot()
    # chữ đầu / cuối đang hiện: biết trang này chứa từ tin nào tới tin nào
    extra = {"dau": texts[0][:80], "cuoi": texts[-1][:80]} if texts else {}
    with LOCK:  # bấm tay và vòng tự động có thể chụp cùng lúc
        d = sess_dir(dev_id)
        p = d / f"{len(list(d.glob('*.png'))) + 1:04}_{label}.png"
        p.write_bytes(png)
        return add_file(dev_id, p, "chụp", **extra)


def scroll(dev, way: str):
    """older: ngón tay vuốt xuống để hiện tin cũ hơn ở trên; newer: ngược lại; left / right: hướng ngón tay kéo ngang."""
    w, h = dev.size()
    a, b = 0.30, 0.75
    if way in ("left", "right"):
        x1, x2 = (w * b, w * a) if way == "left" else (w * a, w * b)
        dev.swipe(x1, h / 2, x2, h / 2)
    else:
        y1, y2 = (h * a, h * b) if way == "older" else (h * b, h * a)
        dev.swipe(w / 2, y1, w / 2, y2)


def to_top(dev_id: str, max_swipes: int = 60):
    """Vuốt xuống tới khi ảnh màn hình không đổi nữa = đã ở đầu danh sách. iPhone: WDA không đóng được app hệ thống
    (terminate báo False), Danh bạ / Điện thoại mở lại đúng chỗ đã cuộn dở lần trước, thường là cuối danh sách."""
    dev = get_dev(dev_id)
    prev = dev.shot()
    for n in range(max_swipes):
        if JOB["stop"]:
            return
        scroll(dev, "older")
        wait(WAIT_SWIPE)
        cur = dev.shot()
        if cur == prev:
            if n:
                log(dev_id, "cuộn về đầu danh sách", so_lan_vuot=n)
            return
        prev = cur
    log(dev_id, "vuốt về đầu danh sách nhưng chưa tới đầu, chụp từ chỗ đang đứng", so_lan_vuot=max_swipes)


def find_text(dev, match, y0: float, y1: float):
    """Tâm (toạ độ bấm của máy) của phần tử đầu tiên có chữ thoả match, nằm trong dải [y0, y1] chiều cao màn hình."""
    w, h = dev.size()
    for e in ET.fromstring(dev.xml().encode("utf-8")).iter():
        if isinstance(dev, Android):
            t, (xa, ya, xb, yb) = e.get("text") or e.get("content-desc"), bounds(e.get("bounds"))
        else:
            if not on_screen(e, w, h):
                continue
            t = e.get("label") or e.get("value")
            xa, ya, w_, h_ = (float(e.get(k) or 0) for k in ("x", "y", "width", "height"))
            xb, yb = xa + w_, ya + h_
        if t and y0 * h <= (ya + yb) / 2 <= y1 * h and match(t):
            return (xa + xb) / 2, (ya + yb) / 2
    return None


# --- Bộ lọc của lượt tự động: chỉ vài người, chỉ một khoảng ngày, tốc độ ---
FILTER = {"names": [], "since": None, "until": None, "speed": 1.0}
DATE_RES = (
    re.compile(r"\b(\d{4})-(\d{1,2})-(\d{1,2})\b"),                                         # 2026-09-15
    re.compile(r"\b(\d{1,2})[/.](\d{1,2})(?:[/.](\d{4}|\d{2}))?\b"),                        # 15/09/2026, 15/9
    re.compile(r"\b(\d{1,2})\s*(?:tháng|thg|th)\.?\s*(\d{1,2})(?:,?\s*(\d{4}))?", re.I),   # 15 tháng 9, 15 Thg 9 2026
)


def fold(s: str) -> str:
    """Bỏ dấu, chữ thường: "Mẹ" -> "me", "Đức" -> "duc"."""
    s = unicodedata.normalize("NFD", s.replace("đ", "d").replace("Đ", "D"))
    return "".join(c for c in s if not unicodedata.combining(c)).lower()


def parse_dates(texts) -> list[date]:
    """Các ngày đọc được trong chữ trên màn hình.
    shortcut: số kiểu "8.5" hay "3/12" trong nội dung tin cũng bị hiểu là ngày; sai thì lấy dư, không mất trang."""
    today, out = date.today(), []
    for t in texts:
        f = fold(t)
        if "hom nay" in f:
            out.append(today)
        if "hom qua" in f:
            out.append(today - timedelta(days=1))
        for i, rx in enumerate(DATE_RES):
            for g in rx.findall(t):
                y, mo, d = g if i == 0 else (g[2], g[1], g[0])
                try:
                    dt = date(int(y) + (2000 if len(y) == 2 else 0) if y else today.year, int(mo), int(d))
                    if not y and dt > today:  # không ghi năm: ngày sau hôm nay là của năm trước
                        dt = dt.replace(year=dt.year - 1)
                except ValueError:
                    continue
                out.append(dt)
    return out


def row_name(sig: str) -> tuple[str, list[str]]:
    """(tên, các chữ còn lại) của một dòng. Bỏ qua chữ cái / con số của ảnh đại diện đứng trước tên
    (ảnh nhóm Zalo trên iPhone có chữ "F" và số thành viên "12" đứng trước tên nhóm)."""
    parts = [ln for p in sig.split("|") for ln in p.split("\n")]  # dòng Telegram: tên, rồi "Pinned", "Muted"... cách nhau bằng xuống dòng
    i = next((k for k, p in enumerate(parts) if len(p.strip()) > 1 and not p.strip().isdigit()), 0)
    return parts[i], parts[:i] + parts[i + 1:]


def wanted(sig: str) -> str | None:
    """Tên trong bộ lọc khớp với tên chat (đoạn chữ đầu của mục), so cả từ.
    Gõ có dấu ("Văn An", "Mẹ") thì khớp đúng dấu; gõ không dấu ("an") thì bỏ dấu cả hai bên ("an" khớp cả "Án")."""
    title = unicodedata.normalize("NFC", row_name(sig)[0]).lower()
    for orig in FILTER["names"]:
        n = unicodedata.normalize("NFC", orig).lower()
        a, b = (n, title) if fold(n) != n else (n, fold(title))
        if re.search(rf"(?<!\w){re.escape(a)}(?!\w)", b):
            return orig  # trả đúng tên đã nhập: dùng để biết đã tìm đủ người chưa
    return None


def wait(s: float):
    time.sleep(s * FILTER["speed"])


# --- K1 (Android) / K8 (iPhone): vòng lặp tự động, chạy nền, một lượt một lúc ---
JOB = {"running": False, "stop": False, "status": "chưa chạy", "warn": []}  # warn: việc còn thiếu, hiện ở trạng thái thay cho "xong"


def capture_chat(dev_id: str, max_pages: int, tag: str):
    """Chụp trang đang hiện, cuộn về tin cũ hơn, lặp tới khi chữ trong khung không đổi (đã tới đầu).
    Có lọc ngày: bỏ qua trang mới hơn khoảng ngày, dừng khi đã cuộn qua ngày bắt đầu (lấy dư tối đa khoảng 1 trang mỗi đầu)."""
    dev = get_dev(dev_id)
    since, until = FILTER["since"], FILTER["until"]
    started = until is None  # có "đến ngày": chưa thấy ngày thuộc khoảng thì chưa lưu
    prev, saved, page = None, 0, 0
    while saved < max_pages:
        if JOB["stop"]:
            return
        if page:
            scroll(dev, "older")
            log(dev_id, "cuộn", tag=tag, huong="cũ hơn")
            wait(WAIT_SWIPE)
        page += 1
        texts = dev.ui()[1]
        if texts == prev:
            log(dev_id, "hết nội dung", tag=tag, pages=saved)
            return
        prev = texts
        days = parse_dates(texts) if since or until else []
        if since and days and max(days) < since:
            log(dev_id, "đã cuộn qua ngày bắt đầu lọc, dừng chat này", tag=tag, pages=saved)
            return
        # thấy một ngày <= "đến ngày" + 1: phần phía trên ngày đó đã thuộc khoảng lọc
        if not started and days and min(days) <= until + timedelta(days=1):
            started = True
        if started:
            saved += 1
            save_shot(dev_id, f"{tag}_S{saved:04}", texts)
            JOB["status"] = f"{tag}: trang {saved}"
    log(dev_id, "dừng vì đủ số trang tối đa, có thể chưa hết", tag=tag, pages=max_pages)


def report_gaps(dev_id: str, src: str, rows: list):
    """Nhóm cần lấy thành viên mà bảng không có thành viên nào (không mở được, trang thông tin không đọc được, quá số chat tối đa):
    ghi nhật ký và nhắc ở trạng thái lượt chạy, không để thành "xong".
    shortcut: nhóm mà tin cuối do chính mình gửi không nhận ra được là nhóm, nên không thể biết là thiếu."""
    got = {g for g, _, _ in rows if g}
    want = [row_name(s)[0] for g, s, _ in rows if not g and (wanted(s) if FILTER["names"] else looks_group(s))]
    miss = [w for w in dict.fromkeys(want) if w not in got]
    if miss:
        log(dev_id, "chưa lấy được thành viên của nhóm", app=src, nhom=miss)
        JOB["warn"].append(f"{src}: chưa lấy thành viên của {len(miss)} nhóm ({', '.join(miss)})")


def same_list(before: set, entries: list) -> bool:
    """Màn hình đang là danh sách đã thấy trước khi bấm vào chat: còn hiện ít nhất nửa số tên dòng lúc đó.
    So tên các dòng chứ không so từng chữ: tin mới đến làm dòng đổi tin cuối, giờ, thứ tự."""
    return len(before & {row_name(e[0])[0] for e in entries}) >= max(1, len(before) // 2)


def back_button(dev) -> bool:
    """Bấm nút "Quay lại" ở góc trên trái (toạ độ đọc từ cây giao diện, chỉ iPhone). False nếu màn hình không có nút đó."""
    hit = find_text(dev, lambda t: fold(t).strip() in ("quay lai", "back"), 0, 0.15)
    if hit:
        dev.tap(*hit)
    return bool(hit)


def capture_list(dev_id: str, max_entries: int, max_pages: int, prefix: str = "", members: list | None = None):
    """Mở từng mục của danh sách đang hiện, chụp hết, quay lại; hết mục mới thì cuộn danh sách xuống.
    Lọc người: chỉ mở chat có tên khớp, tìm đủ thì dừng. Lọc ngày: bỏ qua chat có tin cuối trước ngày bắt đầu.
    members: không chụp tin mà lấy thành viên nhóm ghi vào đây; chỉ mở dòng trông như nhóm, hoặc đúng tên trong bộ lọc."""
    dev = get_dev(dev_id)
    names, since = FILTER["names"], FILTER["since"]
    done, found, n, before = set(), set(), 0, set()  # before: tên các dòng trên danh sách ngay trước khi bấm vào chat
    while n < max_entries and not JOB["stop"]:
        if names and found >= set(names):
            log(dev_id, "đã tìm đủ người cần chụp", names=names)
            return
        entries, texts = dev.ui()
        for k in range(4):  # iPhone: vuốt Back hay hụt (màn hình vẫn là chat / trang thông tin), mà cứ tin là đã về danh sách thì
            # đọc nhầm bong bóng tin nhắn thành dòng, rồi báo "hết danh sách": phải thấy lại đúng danh sách lúc trước khi bấm vào
            if not before or not isinstance(dev, IOS) or same_list(before, entries):
                break
            if k == 3:
                raise RuntimeError("không về được danh sách chat sau 3 lần Quay lại: dừng, không báo là đã đủ")
            how = "bấm nút Quay lại" if back_button(dev) else "vuốt Back lại"  # không có nút thì vuốt lại, không đoán là đã ở gốc
            if how == "vuốt Back lại":
                dev.back()
            log(dev_id, f"chưa về tới danh sách, {how}", lan=k + 1, man_hinh=[row_name(e[0])[0][:30] for e in entries[:3]])
            wait(WAIT_BACK)
            entries, texts = dev.ui()
        before = set()
        pick = None
        for e in entries:
            sig = e[0]
            if sig in done:
                continue
            if names and not wanted(sig) or members is not None and not names and not looks_group(sig):
                done.add(sig)
                continue
            days = parse_dates(sig.split("|")[1:]) if since else []  # bỏ tên, chỉ xét chữ tin cuối và giờ
            if days and max(days) < since:
                done.add(sig)
                log(dev_id, "bỏ qua chat: tin cuối trước ngày bắt đầu lọc", entry=sig[:120])
                continue
            pick = e
            break
        if not pick:
            scroll(dev, "newer")
            log(dev_id, "cuộn danh sách")
            wait(WAIT_SWIPE)
            if dev.ui()[1] == texts:
                log(dev_id, "hết danh sách", entries=n)
                return
            continue
        sig, x, y, _ = pick  # mỗi vòng chỉ mở một mục rồi đọc lại màn hình: quay lại xong danh sách có thể xê dịch
        before = {row_name(e[0])[0] for e in entries}
        done.add(sig)
        if names:
            found.add(wanted(sig))
        n += 1
        tag = f"{prefix}E{n:04}"
        JOB["status"] = f"{tag}: {sig[:40]}"
        dev.tap(x, y)
        log(dev_id, "mở mục", tag=tag, entry=sig[:200], x=x, y=y)
        wait(WAIT_TAP)
        if members is None:
            capture_chat(dev_id, max_pages, tag)
        else:
            fetch_members(dev_id, tag, sig, members, max_pages)
        dev.back()
        log(dev_id, "quay lại", tag=tag)
        wait(WAIT_BACK)  # đầu vòng sau so màn hình với `before` để biết đã về tới danh sách chưa


def capture_all(dev_id: str, apps: list[str], pin: str, airplane: bool, max_entries: int, max_pages: int,
                people: bool = False, members: bool = False):
    """Một nút: giữ màn hình sáng, mở khoá, bật chế độ máy bay, rồi lần lượt mở từng app và chụp hết danh sách chat.
    people: chỉ đọc danh sách (danh bạ, cuộc gọi, danh sách chat) ra bảng, không mở tin; members: mở thêm từng nhóm lấy thành viên."""
    dev = get_dev(dev_id)
    android = isinstance(dev, Android)
    if android:
        dev.stay_awake(True)
        log(dev_id, "bật màn hình, giữ sáng khi cắm USB (svc power stayon usb)")
    try:
        if dev.is_locked():
            if not (android and pin):
                raise RuntimeError("máy đang khoá: " + ("nhập mã PIN" if android else "mở khoá iPhone bằng tay") + " rồi chạy lại")
            dev.unlock(pin)
            log(dev_id, "nhập mã PIN để mở khoá")  # không ghi PIN vào nhật ký
            if dev.is_locked():
                # không thử lại: nhập sai nhiều lần có thể khoá máy hoặc xoá dữ liệu
                raise RuntimeError("mở khoá không thành công, không thử lại")
        if airplane and not android:
            log(dev_id, "iPhone: không bật được chế độ máy bay tự động, cần bật bằng tay")
        elif airplane:
            if not dev.airplane():
                raise RuntimeError("không bật được chế độ máy bay (cần Android 11+); dừng để tránh gửi 'đã xem'")
            log(dev_id, "bật chế độ máy bay")
        have = dev.installed()
        for key in apps:
            if JOB["stop"]:
                return
            name = (APPS.get(key) or SYSTEM[key])[0]
            if have is not None and key in APPS and key not in have:
                log(dev_id, "bỏ qua app chưa cài", app=name)
                continue
            JOB["status"] = f"{name}: mở app"
            if not android:
                dev.depth = CALLS_DEPTH if key == "cuoc_goi" else None
            try:
                dev.launch(key)
            except (RuntimeError, OSError) as e:  # một app lỗi (chưa cài, WDA mất kết nối) thì bỏ qua, chạy tiếp app sau
                log(dev_id, "không mở được app", app=name, detail=str(e))
                continue
            log(dev_id, "đóng rồi mở lại app ở màn hình chính", app=name)
            wait(WAIT_LAUNCH)
            tabs = SYSTEM[key][3] if key in SYSTEM else ()
            hit = tabs and find_text(dev, lambda t: fold(t) in tabs, 0.8, 1)  # chỉ tìm ở thanh tab dưới cùng
            if hit:
                dev.tap(*hit)
                log(dev_id, "bấm tab", app=name, tab=tabs[0])
                wait(WAIT_TAP)
            if key == "danh_ba" and not android and (
                    hit := find_text(dev, lambda t: fold(t).startswith(ALL_CONTACTS), 0, 1)):
                dev.tap(*hit)  # Danh bạ iPhone mở ở màn "Danh sách" (gốc), chưa phải danh sách liên hệ
                log(dev_id, 'đang ở màn Danh sách, bấm "Tất cả liên hệ"', app=name)
                wait(WAIT_TAP)
            if not dev.ui()[0]:  # popup (quảng cáo, cập nhật...) che danh sách: thử Back đúng một lần
                dev.back()
                log(dev_id, "không thấy danh sách chat, bấm Back một lần để đóng popup", app=name)
                wait(WAIT_BACK)
                if not dev.ui()[0]:
                    log(dev_id, "bỏ qua app: không tìm thấy danh sách chat", app=name)
                    continue
            if not people:
                capture_list(dev_id, max_entries, max_pages, prefix=f"{key}_")
                continue
            rows = []
            tree = key == "cuoc_goi" and not android  # vuốt trên "Gần đây" mất ~50 s: đọc cả danh sách từ cây thay vì cuộn
            if key in SYSTEM and not android and not tree:
                to_top(dev_id)
            try:  # dừng giữa chừng hay lỗi vẫn ghi bảng phần đã đọc
                scan_tree(dev_id, f"{key}_DS", rows) if tree else scan(dev_id, f"{key}_DS", rows, max_pages)
                if members and key in APPS and not JOB["stop"]:
                    dev.launch(key)  # mở lại để về đầu danh sách
                    wait(WAIT_LAUNCH)
                    capture_list(dev_id, max_entries, max_pages, prefix=f"{key}_", members=rows)
                    if not JOB["stop"]:
                        report_gaps(dev_id, name, rows)
            finally:
                write_table(dev_id, key, rows)
        dev.home()
        log(dev_id, "về màn hình chính")
    finally:
        if not android:
            dev.depth = None
        if android:
            dev.stay_awake(False)
            log(dev_id, "trả lại cài đặt màn hình (svc power stayon false)")


# --- Danh bạ, cuộc gọi, người đã nhắn, thành viên nhóm: chỉ đọc danh sách ra bảng ---
ME = {"ban", "toi", "you"}
ALL_CONTACTS = ("tat ca lien he", "all contacts")  # dòng ở màn "Danh sách" của Danh bạ iPhone, bấm để vào danh sách liên hệ
# dòng trong danh sách Danh bạ iPhone không phải liên hệ: thẻ của chủ máy và chân trang đếm ("32 liên hệ")
NOT_CONTACT = re.compile(r"the cua toi|my card|[\d .,]+ (lien he|contacts?)")
MEMBERS = re.compile(r"\b(thanh vien|members?|participants?|nguoi tham gia)\b")
# chữ trên nút có thể thay đổi nhóm hoặc gửi gì đó đi: không bao giờ bấm
DENY = re.compile(r"\b(them|add|moi|invite|roi|leave|xoa|delete|chan|block|bao cao|report|duyet|link)\b")
TABLE_HEAD = ["nguồn", "loại", "thuộc nhóm", "tên / số", "ghim", "tắt thông báo", "chưa đọc", "tin cuối từ", "tin cuối",
              "giờ", "trạng thái", "chữ khác trên dòng", "ảnh"]
PIN = re.compile(r"pinned|da ghim")
MUTE = re.compile(r"muted|da tat thong bao")
UNREAD = re.compile(r"(\d+ tin nhan )?chua doc|unread( reactions?| mentions?)?")
SENT = ("tin nhan gui di", "outgoing message")  # Telegram: tin cuối do chủ máy gửi
STATUS = re.compile(r"da doc|da gui|da nhan|read|sent|delivered|seen")
TIME = re.compile(r"\d{1,2}:\d{2}( ?[ap]m)?|\d{1,2}[/.]\d{1,2}([/.]\d{2,4})?|t\.?[2-7]|cn|chu nhat|hom nay|hom qua|today|"
                  r"yesterday|mon|tue|wed|thu|fri|sat|sun")


def row_fields(sig: str) -> dict:
    """Tách chữ của một dòng chat thành cột: ghim, tắt thông báo, chưa đọc, người gửi tin cuối, tin cuối, giờ, trạng thái.
    App không gắn sẵn các nhãn này (Zalo, Messenger...): chữ sau tên vào "tin cuối", trừ giờ nếu đứng cuối."""
    name, rest = row_name(sig)
    f, left = dict.fromkeys(("pin", "mute", "unread", "sender", "status", "text", "time"), ""), []
    f["name"] = name
    for t in rest:
        k = fold(t).strip()
        if PIN.fullmatch(k):
            f["pin"] = "có"
        elif MUTE.fullmatch(k):
            f["mute"] = "có"
        elif UNREAD.fullmatch(k):
            f["unread"] = t.strip()
        elif k in ("tin nhan", "message", "messages"):
            pass
        elif k in SENT:
            f["sender"] = "Bạn"
        elif k.startswith(("tu: ", "from: ")):
            f["sender"] = t.split(": ", 1)[1].strip()
        elif STATUS.fullmatch(k) and not left:
            f["status"] = t.strip()
        elif t.strip():
            left.append(t.strip())
    if left and TIME.fullmatch(fold(left[-1])):
        f["time"] = left.pop()
    f["text"] = " ".join(left)
    return f


def looks_group(sig: str) -> bool:
    """Đoán dòng chat là nhóm: tên có chữ "nhóm"/"group", hoặc tin cuối của người khác tên chat (Telegram: "Từ: người gửi";
    Zalo...: "Tên: ..." mà Tên không phải mình).
    shortcut: chỉ đoán theo chữ trên dòng; nhóm có tin cuối do mình gửi hay tin hệ thống thì sót, gõ tên nhóm vào bộ lọc để lấy chắc."""
    f = row_fields(sig)
    n = fold(f["name"]).strip()
    if re.search(r"\b(nhom|group)\b", n):
        return True
    if f["sender"]:  # chat 1-1: người gửi là chính tên chat ("BotFather, Verified" thì người gửi là "BotFather")
        s = fold(f["sender"]).strip()
        return s not in ME and s != n.split(",")[0].strip()
    return any((m := re.match(r"([^:]{1,30}):\s", t)) and fold(m[1]).strip() not in ME for t in row_name(sig)[1])


def overlap(a: list, b: list) -> int:
    """Số dòng cuối của a lặp lại ở đầu b: phần danh sách vẫn còn thấy sau khi cuộn.
    So cả dãy chứ không bỏ trùng theo tên, để hai người cùng tên vẫn đủ hai dòng."""
    return next((k for k in range(min(len(a), len(b)), 0, -1) if a[-k:] == b[:k]), 0)


def scan(dev_id: str, label: str, out: list, max_pages: int, group: str = ""):
    """Đọc chữ từng trang của danh sách đang hiện (từ cây giao diện, không chụp ảnh) rồi cuộn xuống tới khi hết. Không bấm vào
    dòng nào (bấm một dòng ở Gần đây là gọi đi). Thêm (nhóm, chữ của dòng, "") vào out, mỗi dòng một lần."""
    dev = get_dev(dev_id)
    n0, last, prev, edge = len(out), [], None, []
    for page in range(1, max_pages + 1):
        if JOB["stop"]:
            return
        entries, texts = dev.ui()
        if texts == prev:  # cuộn không đi nữa: dòng chạm đáy của trang cuối là dòng cuối cùng, hiện đủ
            out.extend(edge)
            log(dev_id, "đã đọc hết danh sách", tag=label, dong=len(out) - n0)
            return
        prev = texts
        shot = ""  # chữ đã đọc từ cây giao diện nên không chụp ảnh: nhanh hơn, ảnh chỉ để đối chiếu mà người dùng không cần
        rows = [e for e in entries if any(len(p.strip()) > 1 for p in e[0].split("|"))]  # bỏ chữ cái đầu mục "A", "B" của danh bạ
        # dòng chạm đáy: để trang sau mới ghi; dòng chạm đỉnh từ trang 2 trở đi: đã ghi đủ ở trang trước
        sigs = [e[0] for e in rows if not (e[3] > 0 or e[3] < 0 and page > 1)]
        edge = [(group, e[0], shot) for e in rows if e[3] > 0]
        k = overlap(last, sigs)
        if last and sigs and not k:
            log(dev_id, "trang này không khớp dòng nào với trang trước: có thể sót hoặc lặp dòng", tag=label, page=page)
        out.extend((group, s, shot) for s in sigs[k:])
        last = sigs
        JOB["status"] = f"{label}: trang {page}, {len(out) - n0} dòng"
        scroll(dev, "newer")
        wait(WAIT_SWIPE)
    log(dev_id, "dừng vì đủ số trang tối đa, có thể chưa hết", tag=label, pages=max_pages)


def scan_tree(dev_id: str, label: str, out: list):
    """Như scan() nhưng không cuộn: đọc cả danh sách từ một lần đọc cây giao diện (iPhone, cây nông). Không chụp ảnh."""
    dev = get_dev(dev_id)
    rows, n = [], -1
    for _ in range(6):  # app nạp danh sách theo đợt: lần đọc đầu có thể chưa đủ (957 dòng so với 1166 đo trên máy thật)
        rows = ios_all_rows(dev.xml())
        if len(rows) == n:
            break
        n = len(rows)
    out.extend(("", sig, "") for sig, _ in rows)
    log(dev_id, "đọc cả danh sách từ cây giao diện, không cuộn, không chụp ảnh", tag=label, dong=len(rows))


def fetch_members(dev_id: str, tag: str, sig: str, rows: list, max_pages: int):
    """Đang ở trong chat: bấm tên nhóm ở đầu, tìm mục "thành viên", đọc hết danh sách, rồi quay về chat.
    Không thấy mục thành viên: coi là chat 1-1, quay về."""
    dev = get_dev(dev_id)
    name = row_name(sig)[0]
    head = find_text(dev, lambda t: fold(t).startswith(fold(name)), 0, 0.2)
    if not head:
        log(dev_id, "không thấy tên nhóm ở đầu chat, bỏ qua", tag=tag)
        return
    dev.tap(*head)
    log(dev_id, "mở trang thông tin nhóm", tag=tag)
    wait(WAIT_TAP)
    depth, down = 1, 0
    while not (hit := find_text(dev, lambda t: MEMBERS.search(fold(t)) and not DENY.search(fold(t)), 0.15, 0.95)) \
            and down < 2:  # mục thành viên có thể nằm thấp hơn một màn hình
        scroll(dev, "newer")
        down += 1
        wait(WAIT_SWIPE)
    if not hit:
        log(dev_id, "không thấy mục thành viên: không phải nhóm", tag=tag)
    else:
        before = dev.ui()[1]
        dev.tap(*hit)
        wait(WAIT_TAP)
        if dev.ui()[1] != before:
            depth = 2
            log(dev_id, "mở danh sách thành viên", tag=tag)
        else:  # thành viên nằm ngay trong trang thông tin (Telegram): cuộn về đầu trang rồi đọc
            for _ in range(down):
                scroll(dev, "older")
                wait(WAIT_SWIPE)
        found = []
        scan(dev_id, f"{tag}_TV", found, max_pages, group=name)
        # bỏ dòng tiêu đề / dòng đếm: "12 thành viên", "Xem thành viên (13)", "Members"; và nút "Thêm người" (Telegram)
        rows.extend(r for r in found if not re.fullmatch(
            r"(xem )?([\d .,]+ )?(thanh vien|members?)( \([\d .,]+\))?|them nguoi|add people|them thanh vien|add members?",
            fold(r[1]).strip()))
    for _ in range(depth):
        dev.back()
        wait(WAIT_BACK)


def xl(v: str) -> str:
    """Ô bắt đầu bằng = + - @ bị Excel chạy như công thức (tên danh bạ do người khác đặt): thêm ' phía trước."""
    return "'" + v if v[:1] in ("=", "+", "-", "@") else v


def write_table(dev_id: str, key: str, rows: list):
    """Bảng CSV của một nguồn (mở bằng Excel): mỗi dòng một người / số / chat / thành viên, kèm ảnh chứa dòng đó."""
    src = (APPS.get(key) or SYSTEM[key])[0]
    if key == "danh_ba":
        kept = [r for r in rows if not any(NOT_CONTACT.fullmatch(fold(p).strip()) for p in r[1].split("|"))]
        if len(kept) < len(rows):
            log(dev_id, "bỏ dòng không phải liên hệ (thẻ của tôi, chân trang đếm liên hệ)", dong=len(rows) - len(kept))
        rows = kept
    groups = {g for g, _, _ in rows if g}
    p = sess_dir(dev_id) / f"danh_sach_{key}.csv"
    with open(p, "w", encoding="utf-8-sig", newline="") as f:  # có BOM thì Excel mới đọc đúng chữ có dấu
        w = csv.writer(f)
        w.writerow(TABLE_HEAD)
        for g, sig, shot in rows:
            first, rest = row_name(sig)
            kind = (src.lower() if key in SYSTEM else "thành viên" if g else "nhóm" if first in groups
                    else "nhóm?" if looks_group(sig) else "chat")
            if key in SYSTEM or g:  # danh bạ, cuộc gọi, thành viên: giữ nguyên chữ, không có cột chat
                extra = [""] * 7 + [" · ".join(rest)]
            else:
                f = row_fields(sig)
                extra = [f[k] for k in ("pin", "mute", "unread", "sender", "text", "time", "status")] + [""]
            w.writerow([xl(v) for v in (src, kind, g, first, *extra, shot)])
    add_file(dev_id, p, "lưu bảng", app=src, dong=len(rows))


def run_job(dev_id: str, fn, *args):
    try:
        fn(dev_id, *args)
        JOB["status"] = ("đã dừng theo yêu cầu" if JOB["stop"] else
                         "xong nhưng thiếu: " + "; ".join(JOB["warn"]) if JOB["warn"] else "xong")
    except Exception as e:  # luồng nền: đưa lỗi lên giao diện và nhật ký thay vì chết lặng
        JOB["status"] = f"lỗi: {e}"
        log(dev_id, "lỗi", detail=str(e))
    finally:
        JOB["running"] = False


# --- Web ---
class Act(BaseModel):
    dev: str
    x: float = 0
    y: float = 0
    x2: float = 0
    y2: float = 0
    ms: int = Field(800, ge=50, le=5000)
    key: str = ""
    text: str = Field("", max_length=20000)  # câu hỏi gửi Claude
    full: bool = False  # Claude không giới hạn tool
    dir: str = "older"
    mode: str = "chat"
    max_pages: int = Field(50, ge=1, le=1000)
    max_entries: int = Field(20, ge=1, le=1000)
    apps: list[str] = []
    # PIN đi vào lệnh "adb shell input text" (chạy qua shell trên máy): chỉ cho chữ và số
    pin: str = Field("", max_length=16, pattern=r"^[0-9A-Za-z]*$")
    airplane: bool = False
    names: str = Field("", max_length=500)  # tên người, cách nhau bằng dấu phẩy
    date_from: date | None = None
    date_to: date | None = None
    speed: float = Field(1.0, ge=0.25, le=4)  # nhân thời gian chờ: 0,5 = nhanh gấp đôi
    members: bool = False  # chế độ people: mở từng nhóm để lấy thành viên


app = FastAPI(title="Lab chụp màn hình điện thoại")
app.mount("/runs", StaticFiles(directory=RUNS), name="runs")


async def tool_error(_, e: Exception):
    return JSONResponse({"detail": f"{type(e).__name__}: {e}"}, status_code=502)


for exc in (RuntimeError, OSError, subprocess.SubprocessError, KeyError):
    app.add_exception_handler(exc, tool_error)


@app.get("/")
def index():
    return FileResponse(HERE / "index.html")


@app.get("/api/devices")
def devices():
    return list_devices()


@app.get("/api/apps")
def apps(dev: str):
    """App chat đã biết; installed = None khi không liệt kê được (iPhone)."""
    have = get_dev(dev).installed()
    return [{"key": k, "name": v[0], "installed": None if have is None else k in have} for k, v in APPS.items()]


@app.get("/api/preview")
def preview(dev: str):
    return Response(get_dev(dev).shot(), media_type="image/png")


@app.get("/api/stream")
def stream(dev: str):
    """iPhone: chuyển tiếp luồng MJPEG của WDA (~10 khung/giây, trần của máy) thay cho xin từng ảnh PNG (~1 khung/giây).
    Không có luồng thì 404, trang tự quay về /api/preview."""
    d = get_dev(dev)
    if not isinstance(d, IOS):
        raise HTTPException(404, "chỉ iPhone có luồng video")
    u = urllib.parse.urlsplit(WDA_MJPEG)
    conn = http.client.HTTPConnection(u.hostname, u.port or 80, timeout=STREAM_CONNECT)
    try:
        conn.request("GET", u.path or "/")
        sock = conn.sock  # getresponse() bỏ conn.sock với luồng không có Content-Length, nên giữ lại trước
        up = conn.getresponse()
        sock.settimeout(STREAM_IDLE)  # hạn mở luồng không được áp cho từng lần đọc: WDA im quá 5 s là luồng bị cắt, trang đen
    except OSError as e:
        conn.close()
        raise HTTPException(404, f"không mở được luồng WDA ({e}), chạy lại start-iphone.ps1") from e
    try:  # 100%: khung hình cùng cỡ ảnh chụp, toạ độ bấm trên trang giữ nguyên
        d.act("/appium/settings", {"settings": {"mjpegScalingFactor": 100, "mjpegServerFramerate": 30}})
    except (OSError, RuntimeError):
        pass  # vẫn xem được, chỉ là theo cài đặt cũ của WDA

    def chunks():
        try:
            while b := up.read1(65536):
                yield b
        except OSError:
            pass  # WDA đóng luồng hoặc im quá STREAM_IDLE: kết thúc êm, trang tự nối lại
        finally:
            conn.close()

    return StreamingResponse(chunks(), media_type=up.getheader("Content-Type"))


# --- Khung chat Claude (chat.py): một bên điều khiển máy, chụp tự động và Claude không chạy cùng lúc ---
CHAT = Chat(on_tool=lambda d, n, a: log(d, "claude", tool=n, args=a),
            on_saved=lambda d, p: add_file(d, p, "claude lưu ảnh"))


@app.post("/api/chat")
def chat_send(a: Act):
    if not a.text.strip():
        raise HTTPException(400, "câu hỏi trống")
    get_dev(a.dev)  # kiểm id
    if JOB["running"]:
        raise HTTPException(409, "đang chụp tự động")
    try:
        CHAT.send(a.text, a.dev, sess_dir(a.dev), a.full)
    except RuntimeError as e:
        raise HTTPException(409, str(e)) from e
    return {"ok": True}


@app.get("/api/chat/events")
def chat_events(since: int = 0):
    return {"busy": CHAT.busy, "events": CHAT.since(since)}


@app.post("/api/chat/stop")
def chat_stop():
    CHAT.stop()
    return {"ok": True}


@app.post("/api/chat/new")
def chat_new():
    CHAT.new()
    return {"ok": True}


@app.post("/api/tap")
def tap(a: Act):
    get_dev(a.dev).tap_px(a.x, a.y)
    log(a.dev, "bấm", x=round(a.x), y=round(a.y))
    return {"ok": True}


@app.post("/api/swipe")
def swipe(a: Act):
    if a.dir not in ("older", "newer", "left", "right"):
        raise HTTPException(400, "hướng chỉ nhận older, newer, left, right")
    scroll(get_dev(a.dev), a.dir)
    log(a.dev, "vuốt", huong={"older": "xem tin cũ hơn", "newer": "xem tin mới hơn",
                              "left": "sang trái", "right": "sang phải"}[a.dir])
    return {"ok": True}


@app.post("/api/drag")
def drag(a: Act):
    """Kéo chuột trên ảnh xem trước = vuốt trên máy (toạ độ pixel của ảnh)."""
    get_dev(a.dev).swipe_px(a.x, a.y, a.x2, a.y2, a.ms)
    log(a.dev, "vuốt", tu=[round(a.x), round(a.y)], den=[round(a.x2), round(a.y2)], ms=a.ms)
    return {"ok": True}


@app.post("/api/key")
def key(a: Act):
    if a.key not in ("back", "home"):
        raise HTTPException(400, "phím chỉ nhận back hoặc home")
    getattr(get_dev(a.dev), a.key)()
    log(a.dev, "phím", key=a.key)
    return {"ok": True}


@app.post("/api/shot")
def shot(a: Act):
    return save_shot(a.dev, "tay")


@app.post("/api/session/new")
def new_session(a: Act):
    SESS.pop(a.dev, None)
    return {"dir": sess_dir(a.dev).name}


@app.get("/api/log")
def get_log(dev: str):
    d = SESS.get(dev)
    if not d or not (d / "log.jsonl").exists():
        return {"dir": d.name if d else None, "items": []}
    lines = (d / "log.jsonl").read_text(encoding="utf-8").splitlines()[-40:]
    return {"dir": d.name, "items": [json.loads(x) for x in reversed(lines)]}


_SUM: dict = {}   # (đường dẫn bảng, giờ sửa) -> [nguồn, số dòng chính, số thành viên]: bảng đã đọc thì không đọc lại
_MODE: dict = {}  # tên phiên -> chế độ chạy, lấy từ dòng "bắt đầu tự động" trong nhật ký (ghi một lần, không đổi nữa)


def session_info(p: Path) -> dict:
    """Tóm tắt một phiên để chọn trong danh sách: số ảnh, mỗi bảng (nguồn, số dòng, số thành viên), chế độ chạy."""
    tables = []
    for t in sorted(p.glob("danh_sach_*.csv"), key=lambda t: t.stat().st_mtime):
        k = (str(t), t.stat().st_mtime_ns)
        if k not in _SUM:
            with open(t, encoding="utf-8-sig", newline="") as f:
                rows = [r for r in list(csv.reader(f))[1:] if len(r) > 2]
            _SUM[k] = [rows[0][0] if rows else t.stem[len("danh_sach_"):], sum(not r[2] for r in rows), sum(bool(r[2]) for r in rows)]
        tables.append(_SUM[k])
    if p.name not in _MODE and (p / "log.jsonl").exists():
        with open(p / "log.jsonl", encoding="utf-8") as f:
            for _, line in zip(range(20), f):
                if '"bắt đầu tự động"' in line:
                    _MODE[p.name] = json.loads(line).get("mode", "")
                    break
    return {"dir": p.name, "shots": len(list(p.glob("*.png"))), "tables": tables, "mode": _MODE.get(p.name, "")}


@app.get("/api/sessions")
def sessions():
    """Các phiên đã chụp, mới nhất trước (tên thư mục bắt đầu bằng ngày giờ)."""
    ds = sorted((p for p in RUNS.iterdir() if p.is_dir()), key=lambda p: p.name, reverse=True)
    return [session_info(p) for p in ds]


def run_dir(name: str) -> Path:
    if name not in {p.name for p in RUNS.iterdir() if p.is_dir()}:  # chỉ nhận đúng tên thư mục có trong runs/
        raise HTTPException(404, "không có phiên này")
    return RUNS / name


def read_rows(d: Path) -> list[list[str]]:
    """Dòng của mọi bảng danh_sach_*.csv trong một phiên, theo thứ tự đã chạy; bỏ dấu ' đã thêm cho Excel."""
    rows = []
    for p in sorted(d.glob("danh_sach_*.csv"), key=lambda p: p.stat().st_mtime):
        with open(p, encoding="utf-8-sig", newline="") as f:
            data = list(csv.reader(f))
        old = len(data[0]) == 6 if data else False  # bảng của bản cũ: nguồn, loại, nhóm, tên, chữ khác, ảnh
        for r in data[1:]:
            r = [v[1:] if v[:1] == "'" and v[1:2] in ("=", "+", "-", "@") else v for v in r]
            rows.append(r[:4] + [""] * 7 + r[4:] if old else r)
    return rows


@app.get("/api/table")
def table(dir: str):
    """Các bảng danh bạ / cuộc gọi / người đã nhắn của một phiên, gộp lại."""
    return {"head": TABLE_HEAD, "rows": read_rows(run_dir(dir))}


GROUP_KINDS = ("nhóm", "nhóm?")
# việc trong nhật ký cho biết bảng có thể thiếu hoặc lặp dòng: đưa lên sheet Tổng kết
CAVEATS = ("dừng vì đủ số trang tối đa, có thể chưa hết",
           "trang này không khớp dòng nào với trang trước: có thể sót hoặc lặp dòng", "bỏ qua app chưa cài",
           "không mở được app", "bỏ qua app: không tìm thấy danh sách chat", "không thấy tên nhóm ở đầu chat, bỏ qua",
           "không thấy mục thành viên: không phải nhóm", "chưa lấy được thành viên của nhóm",
           "chưa về tới danh sách, bấm nút Quay lại", "lỗi")


def ordered(rows: list) -> list:
    """Dòng thành viên đứng ngay dưới dòng nhóm của nó."""
    kids = {}
    for r in rows:
        if r[2]:
            kids.setdefault((r[0], r[2]), []).append(r)
    out = []
    for r in rows:
        if not r[2]:
            out += [r, *kids.pop((r[0], r[3]), [])]
    return out + [r for v in kids.values() for r in v]


def build_xlsx(d: Path) -> bytes:
    """Excel tổng kết một phiên: Tổng kết, Theo người, Nhóm, rồi mỗi nguồn một sheet (kèm SHA-256 của ảnh)."""
    try:
        from openpyxl import Workbook  # chỉ cần khi xuất Excel: thiếu thì server vẫn chạy
        from openpyxl.styles import Font
    except ImportError:
        raise HTTPException(501, "chưa cài openpyxl: chạy pip install -r requirements.txt")
    rows = read_rows(d)
    if not rows:
        raise HTTPException(400, "phiên này chưa có bảng: chạy chế độ 'Danh bạ · người đã nhắn' trước")
    lp = d / "log.jsonl"
    log = [json.loads(x) for x in lp.read_text(encoding="utf-8").splitlines()] if lp.exists() else []
    sha = {x["file"]: x["sha256"] for x in log if x.get("file") and x.get("sha256")}
    sources = list(dict.fromkeys(r[0] for r in rows))
    system = {v[0] for v in SYSTEM.values()}
    wb = Workbook()

    def put(ws, vals, bold=False):
        ws.append(list(vals))
        for c in ws[ws.max_row]:
            if c.data_type == "f":  # chữ bắt đầu bằng "=" (tên danh bạ do người khác đặt): giữ là chữ, không thành công thức
                c.data_type = "s"
            if bold:
                c.font = Font(bold=True)

    def table_sheet(title, head, data):
        ws = wb.create_sheet(title)
        put(ws, head, bold=True)
        for v in data:
            put(ws, v)
        for col in ws.columns:
            ws.column_dimensions[col[0].column_letter].width = min(60, 2 + max(len(str(c.value or "")) for c in col))
        ws.freeze_panes, ws.auto_filter.ref = "A2", ws.dimensions

    ws = wb.active
    ws.title = "Tổng kết"
    when = [x["t"] for x in log if x.get("t")]
    for k, v in (("Phiên", d.name), ("Bắt đầu", when[0] if when else ""), ("Kết thúc", when[-1] if when else ""),
                 ("Xuất lúc", datetime.now().astimezone().isoformat(timespec="seconds"))):
        put(ws, [k, v])
    put(ws, [])
    put(ws, ["Nguồn", "Số dòng", "Chat 1-1", "Nhóm", "Thành viên đã lấy"], bold=True)
    for s in sources:
        kinds = Counter(r[1] for r in rows if r[0] == s)
        put(ws, [s, sum(kinds.values())] + ([None] * 3 if s in system else
                                             [kinds["chat"], kinds["nhóm"] + kinds["nhóm?"], kinds["thành viên"]]))
    put(ws, ["Tổng", len(rows)], bold=True)
    put(ws, [])
    put(ws, ["Lưu ý khi đọc"], bold=True)
    for t in ("Bảng đọc từ chữ hiện trên màn hình, không phải từ dữ liệu bên trong app. Ảnh gốc và SHA-256 ở từng sheet nguồn.",
              "Danh bạ, Gần đây: người đã lưu chỉ hiện tên, số chưa lưu hiện là số. Chưa mở trang chi tiết để xem số.",
              "nhóm? = đoán là nhóm theo chữ trên dòng chat, chưa mở nhóm để kiểm.",
              "Sheet Theo người ghép theo tên (bỏ dấu, không phân biệt hoa thường): hai người trùng tên thành một dòng."):
        put(ws, [t])
    put(ws, [])
    put(ws, ["Cảnh báo trong nhật ký"], bold=True)
    warns = [x for x in log if x.get("action") in CAVEATS]
    if warns:
        put(ws, ["Giờ", "Việc", "Chi tiết"], bold=True)
    for x in warns:
        put(ws, [x["t"][11:19], x["action"], ", ".join(f"{k}={v}" for k, v in x.items() if k not in ("t", "action"))])
    if not warns:
        put(ws, ["Không có"])
    for col, w in zip("ABCDE", (22, 34, 12, 10, 18)):
        ws.column_dimensions[col].width = w

    people = {}
    for r in rows:
        if r[1] in GROUP_KINDS:
            continue
        p = people.setdefault(fold(r[3]).strip(), {"name": r[3], "n": Counter(), "groups": []})
        if r[2]:
            p["groups"].append(f"{r[0]}: {r[2]}")
        else:
            p["n"][r[0]] += 1
    table_sheet("Theo người", ["Tên / số", *sources, "Là thành viên nhóm"],
                [[p["name"], *[p["n"][s] or None for s in sources], ", ".join(dict.fromkeys(p["groups"])) or None]
                 for p in sorted(people.values(), key=lambda p: (-len(p["n"]) - bool(p["groups"]), fold(p["name"])))])
    groups = dict.fromkeys((r[0], r[2] or r[3]) for r in rows if r[2] or r[1] in GROUP_KINDS)
    table_sheet("Nhóm", ["Nguồn", "Nhóm", "Số thành viên đã lấy", "Thành viên", "Ghi chú"],
                [[s, g, len(m), ", ".join(m) or None, None if m else "chưa lấy thành viên"]
                 for s, g in groups for m in [[r[3] for r in rows if r[0] == s and r[2] == g]]])
    for s in sources:
        table_sheet(s, ["Loại", "Thuộc nhóm", "Tên / số", "Ghim", "Tắt thông báo", "Chưa đọc", "Tin cuối từ", "Tin cuối", "Giờ",
                        "Trạng thái", "Chữ khác trên dòng", "Ảnh", "SHA-256 của ảnh"],
                    [[r[1], r[2] or None, r[3], *(v or None for v in r[4:12]), r[12], sha.get(r[12])]
                     for r in ordered([r for r in rows if r[0] == s])])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


@app.get("/api/excel")
def excel(dir: str):
    """Tải file Excel tổng kết của một phiên (tạo lúc bấm, không lưu vào thư mục phiên)."""
    return Response(build_xlsx(run_dir(dir)), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="tong_ket_{dir}.xlsx"'})


@app.get("/api/shots")
def shots(dir: str):
    """Ảnh của một phiên kèm giờ chụp, SHA-256, tin đầu / tin cuối lấy từ nhật ký."""
    d = run_dir(dir)
    log = (d / "log.jsonl").read_text(encoding="utf-8").splitlines() if (d / "log.jsonl").exists() else []
    info = {x["file"]: x for x in map(json.loads, log) if x.get("file")}
    return [{"file": f.name, **{k: info.get(f.name, {}).get(k) for k in ("t", "sha256", "dau", "cuoi")}}
            for f in sorted(d.glob("*.png"))]


@app.post("/api/auto/start")
def auto_start(a: Act):
    if JOB["running"]:
        raise HTTPException(409, "đang có một lượt tự động chạy")
    if CHAT.busy:
        raise HTTPException(409, "Claude đang thao tác")
    get_dev(a.dev)  # kiểm id trước khi chạy nền
    if a.date_from and a.date_to and a.date_from > a.date_to:
        raise HTTPException(400, "\"từ ngày\" phải trước hoặc bằng \"đến ngày\"")
    if a.mode in ("all", "people"):
        if not a.apps or set(a.apps) - APPS.keys() - (SYSTEM.keys() if a.mode == "people" else set()):
            raise HTTPException(400, "chọn ít nhất 1 app trong danh sách")
        SESS.pop(a.dev, None)  # mỗi lượt "chụp tất cả" là một phiên riêng
        fn, args = capture_all, (a.apps, a.pin, a.airplane, a.max_entries, a.max_pages, a.mode == "people", a.members)
    elif a.mode == "list":
        fn, args = capture_list, (a.max_entries, a.max_pages)
    else:
        fn, args = capture_chat, (a.max_pages, f"C{datetime.now():%H%M%S}")
    FILTER.update(names=[n.strip() for n in a.names.split(",") if n.strip()], since=a.date_from, until=a.date_to,
                  speed=a.speed)
    JOB.update(running=True, stop=False, status="đang chạy", warn=[])
    log(a.dev, "bắt đầu tự động", mode=a.mode, apps=a.apps, airplane=a.airplane, members=a.members, max_pages=a.max_pages,
        max_entries=a.max_entries, nguoi=FILTER["names"], tu_ngay=str(a.date_from or ""), den_ngay=str(a.date_to or ""),
        toc_do=a.speed)
    threading.Thread(target=run_job, args=(a.dev, fn, *args), daemon=True).start()
    return JOB


@app.post("/api/auto/stop")
def auto_stop():
    JOB["stop"] = True
    return JOB


@app.get("/api/auto")
def auto_status():
    return JOB


# --- K7: scrcpy mở cửa sổ trên máy này để bấm tay, quay video cả phiên ---
SCR: dict[str, tuple[subprocess.Popen, Path]] = {}


@app.post("/api/scrcpy/start")
def scrcpy_start(a: Act):
    kind, _, serial = a.dev.partition(":")
    if kind != "android":
        raise HTTPException(400, "scrcpy chỉ dùng cho Android")
    if a.dev in SCR and SCR[a.dev][0].poll() is None:
        raise HTTPException(409, "scrcpy đang chạy")
    # mkv: bị ngắt giữa chừng vẫn xem được, mp4 thì hỏng
    out = sess_dir(a.dev) / f"phien_{datetime.now():%H%M%S}.mkv"
    SCR[a.dev] = (subprocess.Popen([SCRCPY, "-s", serial, f"--record={out}"]), out)
    log(a.dev, "mở scrcpy + quay video", file=out.name)
    return {"file": out.name}


@app.post("/api/scrcpy/stop")
def scrcpy_stop(a: Act):
    p, out = SCR.pop(a.dev, (None, None))
    if not p:
        raise HTTPException(404, "chưa mở scrcpy")
    if p.poll() is None:  # người dùng đã tự đóng cửa sổ thì tiến trình đã thoát sẵn
        p.terminate()
        p.wait(timeout=10)
    if not out.exists():
        raise HTTPException(500, "scrcpy không tạo được file video")
    return add_file(a.dev, out, "kết thúc quay video")


if __name__ == "__main__":
    import uvicorn

    # chỉ nghe trên máy này: ai mở được trang là điều khiển được điện thoại
    uvicorn.run(app, host="127.0.0.1", port=int(os.environ.get("PORT", 8770)))
