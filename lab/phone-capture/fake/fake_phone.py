"""Điện thoại giả để demo / test lab khi không cắm máy thật.

  python fake_phone.py adb <tham số adb>   adb giả (fake/adb.cmd, fake/adb gọi vào đây)
  python fake_phone.py scrcpy --record=F   scrcpy giả: ghi file rồi thoát (như người dùng đóng cửa sổ)
  python fake_phone.py pmd3 ...            pymobiledevice3 giả: không có iPhone USB nào
  serve_wda(cổng)                          WebDriverAgent giả cho iPhone (demo.py / test_lab.py chạy trong luồng)

Hai app chat: Zalo 8 cuộc trò chuyện (danh sách hiện 5 dòng + 1 dòng bị cắt), Telegram 3 cuộc và một popup
"có bản cập nhật" ở lần mở đầu. Mỗi chat hiện 8 tin, mỗi lần vuốt trôi 4 tin. Máy có thể đang khoá (PIN 1234).
Thêm app Danh bạ, app Điện thoại (tab Bàn phím / Gần đây; bấm một dòng ở Gần đây = gọi đi) và trang thông tin nhóm:
Zalo có mục "Xem thành viên" nằm sau "Thêm thành viên", Telegram liệt kê thành viên ngay trong trang thông tin.
"""
import base64
import io
import json
import sys
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
W, H, SCALE = 540, 1170, 2          # pixel màn hình; iPhone giả dùng point = pixel / SCALE
TOP, ROW, BOTTOM = 160, 180, 1100   # khung danh sách / khung tin nhắn
PER_CHAT, STEP, LIST_STEP = 8, 4, 3
PIN = "1234"
CHATS = [("Nguyễn Văn An", 20), ("Trần Thị Bình", 3), ("Nhóm Dự án", 12), ("Lê Cường", 1),
         ("Gia đình", 9), ("Mẹ", 30), ("Phạm Dũng", 5), ("Hoàng Em", 2)]
APP_CHATS = {"com.zing.zalo": ("Zalo", CHATS),
             "org.telegram.messenger": ("Telegram", [("Nhóm Lớp 12A", 10), ("Bot Tin tức", 2), ("Chị Hoa", 6)])}
# "Gia đình" không có chữ "nhóm" trong tên: chỉ nhận ra là nhóm nhờ tin cuối "Hoa: ..."
GROUPS = {"Nhóm Dự án": ["An", "Bảo", "Chi", "Dũng", "Giang", "Hà", "Khoa", "Linh", "My", "Nam", "Oanh", "Phúc", "Quyên"], "Gia đình": ["Bố", "Mẹ", "Chị Hoa", "Em Long"],
          "Nhóm Lớp 12A": ["Cô Lan", "Minh", "Hùng", "Trang", "Quân", "Vy", "Đạt", "Ngân"]}
INLINE = {"org.telegram.messenger"}  # app liệt kê thành viên ngay trong trang thông tin nhóm
BOOK_PKG, DIALER_PKG = "com.android.contacts", "com.android.dialer"
# hai "Anh Tuấn" liền nhau nằm vắt qua hai trang: bỏ trùng theo tên sẽ mất một người
PHONEBOOK = ["An Bình", "Anh Ba", "Anh Hai", "Anh Tư", "Anh Tuấn", "Anh Tuấn", "Bác Sĩ Hòa", "Cô Hạnh", "Chú Hải",
             "Dì Lan", "=HYPERLINK(1)", "Hoàng Em", "Mẹ"]
CALLS = [("Mẹ", "Di động · gọi đến", "Hôm nay"), ("0912 345 678", "Việt Nam · nhỡ", "Hôm nay"),
         ("Anh Tuấn", "Di động · gọi đi", "Hôm qua"), ("+84 98 765 4321", "Việt Nam · gọi đến", "12/12/2026"),
         ("Chú Hải", "Nhà riêng · gọi đi", "10/12/2026"), ("Mẹ", "Di động · gọi đến", "09/12/2026"),
         ("0243 999 888", "Hà Nội · nhỡ", "05/12/2026"), ("Dì Lan", "Di động · gọi đi", "01/12/2026"),
         ("Hoàng Em", "Di động · gọi đến", "28/11/2026")]
DIALER_TABS = {"keypad": "Bàn phím", "calls": "Gần đây"}
SUB = {"book": "Danh bạ", "calls": "Gần đây", "keypad": "Bàn phím", "info": "Tùy chọn", "members": "Thành viên"}
DANGER = {"Thêm thành viên", "Rời nhóm", "Chặn tin nhắn"}
BUNDLES = {"vn.com.vng.zingalo": "com.zing.zalo", "ph.telegra.Telegraph": "org.telegram.messenger",
           "com.apple.MobileAddressBook": BOOK_PKG, "com.apple.mobilephone": DIALER_PKG}
POPUP_APP = "org.telegram.messenger"
TABS = {"list": "Tin nhắn", "contacts": "Danh bạ", "me": "Cá nhân"}  # vuốt ngang để chuyển tab, như Zalo
CONTACTS = ["Anh Tuấn", "Bảo Ngọc", "Chú Hải", "Dì Lan", "Hoàng Em"]


def pages_of(n: int) -> int:
    """Số trang một chat n tin phải ra (dùng để test kiểm kết quả)."""
    return 1 + -(-max(0, n - PER_CHAT) // STEP)


# --- Trạng thái lưu ra file vì mỗi lệnh adb là một tiến trình mới ---
def load(dev: str) -> dict:
    try:
        return json.loads((HERE / f"state_{dev}.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"screen": "list", "app": "com.zing.zalo", "list_off": 0, "chat": 0, "msg_off": 0, "wrong_taps": 0,
                "locked": False, "typed": "", "wrong_pins": 0, "airplane": 0, "stayon": "false", "popup_seen": False,
                "sub_off": 0, "called": 0, "danger": 0}


def save(dev: str, s: dict):
    (HERE / f"state_{dev}.json").write_text(json.dumps(s), encoding="utf-8")


def reset():
    for dev in ("android", "ios"):
        save(dev, load("__none__"))


def chats(s):
    return APP_CHATS[s["app"]][1]


def msg_date(i: int, k: int) -> date:
    """Ngày của tin k trong chat thứ i: mỗi chat bắt đầu cách nhau 10 ngày từ 25/07/2026, 2 ngày một tin."""
    return date(2026, 7, 25) + timedelta(days=10 * i + 2 * k)


def msg_text(chat_list, i: int, k: int) -> str:
    name, n = chat_list[i]
    who = "Tôi" if k % 2 else name.split()[-1]
    return f"{who}: tin {k + 1} · {msg_date(i, k):%d/%m/%Y} {8 + k % 12:02}:{k * 7 % 60:02}"


def preview(cl, i: int) -> str:
    """Tin cuối hiện ở danh sách chat: tin của mình có "Bạn: ", tin trong nhóm có tên người gửi, chat 1-1 thì không."""
    name, n = cl[i]
    k = n - 1
    who = "Bạn: " if k % 2 else f"{GROUPS[name][k % len(GROUPS[name])].split()[-1]}: " if name in GROUPS else ""
    return f"{who}tin {k + 1}"


def window(n: int, off: int):
    """(chỉ số dòng, y trên, y dưới đã cắt theo khung) của các dòng đang thấy."""
    return [(off + k, TOP + k * ROW, min(TOP + (k + 1) * ROW, BOTTOM))
            for k in range(6) if off + k < n and TOP + k * ROW < BOTTOM]


def rows(s):
    return window(len(chats(s)), s["list_off"])


def sub_items(s):
    """Các dòng của màn danh sách phụ: danh bạ, cuộc gọi, trang thông tin nhóm, thành viên."""
    if s["screen"] == "book":
        if s.get("lists_root"):  # Danh bạ iPhone mở ở màn "Danh sách" (gốc), chưa vào "Tất cả liên hệ"
            return [[f"Tất cả liên hệ, {len(PHONEBOOK)}"], ["iCloud"], [f"Tất cả iCloud, {len(PHONEBOOK)}"]]
        # như iPhone thật: dòng "Thẻ của tôi" ở đầu và chân trang đếm "N liên hệ" ở cuối không phải liên hệ
        return [["Thẻ của tôi"], *[[p] for p in PHONEBOOK], [f"{len(PHONEBOOK)} liên hệ"]]
    if s["screen"] == "calls":
        return [list(c) for c in CALLS]
    if s["screen"] == "keypad":
        return []
    members = GROUPS.get(chats(s)[s["chat"]][0])
    if s["screen"] == "members":
        return [[m] for m in members]
    if not members:
        return [["Trang cá nhân"], ["Chặn tin nhắn"]]
    if s["app"] in INLINE:
        return [[f"{len(members)} thành viên"], *[[m] for m in members]]
    return [["Ảnh, file, link"], ["Thêm thành viên"], [f"Xem thành viên ({len(members)})"], ["Rời nhóm"]]


def screen(s):
    """(tiêu đề, có ô tìm kiếm, có khung cuộn, [(các dòng chữ, y1, y2)])."""
    if s["locked"]:
        return "Màn hình khoá", False, False, [(["Nhập mã PIN" + " •" * len(s["typed"])], 400, 500)]
    if s["screen"] == "home":
        return "Màn hình chính", False, False, [(["Zalo"], 400, 600)]
    if s["screen"] in SUB:
        items = sub_items(s)
        return SUB[s["screen"]], False, s["screen"] != "keypad", [(items[i], y1, y2)
                                                                   for i, y1, y2 in window(len(items), s["sub_off"])]
    name = APP_CHATS[s["app"]][0]
    if s["screen"] == "popup":
        return name, False, False, [(["Có bản cập nhật mới"], 400, 500), (["Để sau"], 520, 600)]
    if s["screen"] == "search":
        return "Tìm kiếm", False, False, [(["Gõ để tìm..."], 200, 280)]
    if s["screen"] == "contacts":
        return "Danh bạ", False, False, [([c], TOP + 20 + j * 120, TOP + 120 + j * 120) for j, c in enumerate(CONTACTS)]
    if s["screen"] == "me":
        return "Cá nhân", False, False, [(["Tài khoản: Người dùng thử"], 300, 400), (["Cài đặt"], 420, 500)]
    cl = chats(s)
    if s["screen"] == "list":
        return name, True, True, [([cl[i][0], preview(cl, i), f"{msg_date(i, cl[i][1] - 1):%d/%m/%Y}"], y1, y2)
                                  for i, y1, y2 in rows(s)]
    n = cl[s["chat"]][1]
    end = n - s["msg_off"]
    return cl[s["chat"]][0], False, True, [([msg_text(cl, s["chat"], k)], TOP + j * 110, TOP + j * 110 + 100)
                                           for j, k in enumerate(range(max(0, end - PER_CHAT), end))]


# --- Thao tác ---
def tap(s, x, y):
    if s["locked"]:
        return
    if s["screen"] == "list":
        if 60 <= y < 140:
            s.update(screen="search", wrong_taps=s["wrong_taps"] + 1)  # bấm nhầm ô tìm kiếm
        for i, y1, y2 in rows(s):
            if y1 <= y < y2:
                s.update(screen="chat", chat=i, msg_off=0)
    elif s["screen"] == "chat" and y < 60:  # bấm tên trên đầu chat: mở trang thông tin
        s.update(screen="info", sub_off=0)
    elif s["screen"] in SUB:
        if y >= BOTTOM and s["app"] == DIALER_PKG:  # thanh tab của app Điện thoại
            s.update(screen=list(DIALER_TABS)[min(int(x) * len(DIALER_TABS) // W, len(DIALER_TABS) - 1)], sub_off=0)
            return
        items = sub_items(s)
        for i, y1, y2 in window(len(items), s["sub_off"]):
            if y1 <= y < y2:
                t = items[i][0]
                if s["screen"] == "calls":
                    s["called"] += 1  # bấm một dòng ở Gần đây = gọi đi
                elif t.startswith("Xem thành viên"):
                    s.update(screen="members", sub_off=0)
                elif t in DANGER:
                    s["danger"] += 1
                elif s["screen"] == "book" and s.get("lists_root") and t.startswith("Tất cả liên hệ"):
                    s.update(lists_root=False, sub_off=0)
                elif s["screen"] == "book":
                    s["wrong_taps"] += 1  # chưa cần mở từng người trong danh bạ
    elif s["screen"] == "popup":
        s["wrong_taps"] += 1  # bấm vào popup thay vì đóng nó
    elif s["screen"] == "home" and 400 <= y < 600:
        launch(s, "com.zing.zalo")


def swipe(s, x1, y1, x2, y2):
    if s["locked"]:
        return  # vuốt lên ở màn khoá chỉ để hiện bàn phím PIN
    if x1 <= 5 and x2 - x1 > W * 0.3:  # vuốt từ mép trái = quay lại (iPhone), không thoát app
        return back(s, root_exits=False)
    if abs(x2 - x1) > abs(y2 - y1):  # vuốt ngang: chuyển tab (ngón tay sang trái = sang tab bên phải)
        if s["screen"] in ("book", "calls"):
            s["called"] += 1  # Samsung: vuốt ngang trên một dòng danh bạ / cuộc gọi = gọi hoặc nhắn tin
        if s["screen"] in TABS:
            keys = list(TABS)
            s["screen"] = keys[min(max(keys.index(s["screen"]) + (1 if x2 < x1 else -1), 0), len(keys) - 1)]
        return
    down = y2 > y1
    if s["screen"] == "list":
        s["list_off"] = min(max(s["list_off"] + (-LIST_STEP if down else LIST_STEP), 0), max(0, len(chats(s)) - 5))
    elif s["screen"] == "chat":
        s["msg_off"] = min(max(s["msg_off"] + (STEP if down else -STEP), 0), max(0, chats(s)[s["chat"]][1] - PER_CHAT))
    elif s["screen"] in SUB:
        s["sub_off"] = min(max(s["sub_off"] + (-LIST_STEP if down else LIST_STEP), 0), max(0, len(sub_items(s)) - 5))


def back(s, root_exits=True):
    up = {"members": "info", "info": "chat"}
    if s["screen"] in up:
        s.update(screen=up[s["screen"]], sub_off=0)
    elif s["screen"] in ("chat", "search", "popup", "contacts", "me"):
        s.update(screen="list", popup_seen=s["popup_seen"] or s["screen"] == "popup")
    elif s["screen"] in ("list", "book", "calls", "keypad") and root_exits:
        s["screen"] = "home"  # Back ở màn chính của app = thoát app, như máy thật


def home(s):
    s["screen"] = "home"


def launch(s, pkg, start=None, resume=False):
    first = pkg == POPUP_APP and not s["popup_seen"]
    start = {BOOK_PKG: "book", DIALER_PKG: start or "keypad"}.get(pkg, "list")  # app Điện thoại mở ở tab dùng lần cuối
    sub_off = s["sub_off"] if resume and pkg in (BOOK_PKG, DIALER_PKG) else 0  # iPhone thật: terminate báo False với app hệ thống, mở lại đúng chỗ cuộn dở
    s.update(app=pkg, screen="popup" if first else start, list_off=0, msg_off=0, sub_off=sub_off)


def key(s, code):
    if code == 66 and s["locked"]:  # Enter sau khi gõ PIN
        if s["typed"] == PIN:
            s["locked"] = False
        else:
            s["wrong_pins"] += 1
        s["typed"] = ""
    elif not s["locked"]:
        {4: back, 3: home}.get(code, lambda _: None)(s)


# --- Đầu ra: XML Android, XML WebDriverAgent, ảnh PNG ---
def android_xml(s) -> str:
    title, search, scroll, items = screen(s)

    def n(parent, b, text="", cls="android.view.View", **kw):
        return ET.SubElement(parent, "node", {"text": text, "content-desc": "", "class": cls, "scrollable": "false",
                                              "bounds": "[%d,%d][%d,%d]" % b, **kw})

    root = ET.Element("hierarchy", rotation="0")
    app = n(root, (0, 0, W, H), cls="android.widget.FrameLayout")
    n(app, (0, 0, W, 60), title, "android.widget.TextView")
    if search:
        n(app, (20, 60, W - 20, 140), "Tìm kiếm", "android.widget.EditText")
    box = n(app, (0, TOP, W, BOTTOM), cls="androidx.recyclerview.widget.RecyclerView", scrollable="true") if scroll else app
    for texts, y1, y2 in items:
        row = n(box, (0, y1, W, y2), cls="android.view.ViewGroup", clickable="true")
        for t in texts:
            n(row, (20, y1, W - 20, y2), t, "android.widget.TextView")
    return "<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>" + ET.tostring(root, encoding="unicode")


def ios_xml(s) -> str:
    title, search, scroll, items = screen(s)

    def el(parent, tag, b, label=""):
        x1, y1, x2, y2 = (v // SCALE for v in b)
        return ET.SubElement(parent, tag, {"type": tag, "label": label, "x": str(x1), "y": str(y1),  # như WDA thật khi bỏ visible
                                           "width": str(x2 - x1), "height": str(y2 - y1)})

    root = ET.Element("AppiumAUT")
    app = el(root, "XCUIElementTypeApplication", (0, 0, W, H))
    el(app, "XCUIElementTypeNavigationBar", (0, 0, W, 60), title)
    if search:
        el(app, "XCUIElementTypeSearchField", (20, 60, W - 20, 140), "Tìm kiếm")
    if s["app"] == DIALER_PKG and s["screen"] in DIALER_TABS and not s["locked"]:
        bar = el(app, "XCUIElementTypeTabBar", (0, BOTTOM, W, H))
        for j, label in enumerate(DIALER_TABS.values()):
            el(bar, "XCUIElementTypeButton", (j * W // len(DIALER_TABS), BOTTOM, (j + 1) * W // len(DIALER_TABS), H), label)
    box = el(app, "XCUIElementTypeTable", (0, TOP, W, BOTTOM)) if scroll else app
    shallow = s.get("max_depth", 50) <= 15  # WDA thật cắt cây ở độ sâu của ô: ô không có con, nhãn là chữ gộp "a, b, c"
    if shallow and s["screen"] in SUB:  # và có đủ mọi ô của danh sách, kể cả ô ngoài màn hình
        items = [(it, TOP + i * ROW, TOP + (i + 1) * ROW) for i, it in enumerate(sub_items(s))]
    for texts, y1, y2 in items:
        cell = el(box, "XCUIElementTypeCell", (0, y1, W, y2), ", ".join(texts) if shallow else "")
        for t in () if shallow else texts:
            el(cell, "XCUIElementTypeStaticText", (20, y1, W - 20, y2), t)
    return '<?xml version="1.0" encoding="UTF-8"?>' + ET.tostring(root, encoding="unicode")


def font(size):
    for name in ("arial.ttf", "DejaVuSans.ttf", "Arial.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            pass
    return ImageFont.load_default(size)


F20, F24, F28 = font(20), font(24), font(28)


def png(s) -> bytes:
    title, search, scroll, items = screen(s)
    im = Image.new("RGB", (W, H), "#222" if s["locked"] else "white")
    d = ImageDraw.Draw(im)
    for j, (texts, y1, y2) in enumerate(items):
        if len(texts) == 3 or s["screen"] in SUB:  # dòng danh sách
            d.ellipse((20, y1 + 50, 80, y1 + 110), fill=("#4a90e2", "#e94e77", "#50b86c", "#f5a623")[j % 4])
            d.text((100, y1 + 45), texts[0], fill="black", font=F28)
            if len(texts) > 1:
                d.text((100, y1 + 95), texts[1], fill="#666", font=F20)
                d.text((W - 130, y1 + 50), texts[2], fill="#999", font=F20)
            d.line((100, y2 - 1, W, y2 - 1), fill="#e5e5e5")
        else:  # bong bóng tin nhắn / nút / popup
            mine = texts[0].startswith("Tôi")
            x1, x2 = (150, W - 20) if mine else (20, W - 150)
            d.rounded_rectangle((x1, y1 + 10, x2, y2 - 10), 18, fill="#d4e8ff" if mine else "#eeeeee")
            d.text((x1 + 16, y1 + 38), texts[0], fill="black", font=F20)
    d.rectangle((0, 0, W, 60), fill="#333" if s["locked"] else "#0068ff")
    d.text((20, 14), title, fill="white", font=F28)
    d.text((W - 110, 18), datetime.now().strftime("%H:%M:%S"), fill="white", font=F20)  # đồng hồ: ảnh luôn khác nhau như máy thật
    if search:
        d.rectangle((0, 60, W, TOP), fill="white")
        d.rounded_rectangle((20, 70, W - 20, 130), 25, fill="#efefef")
        d.text((45, 86), "Tìm kiếm", fill="#888", font=F24)
    if not s["locked"]:
        d.rectangle((0, BOTTOM, W, H), fill="#f6f6f6")
        if s["screen"] == "chat":
            d.text((20, BOTTOM + 25), "Nhập tin nhắn...", fill="#999", font=F24)
        else:  # thanh tab: tab đang mở tô xanh
            for j, (k, label) in enumerate((DIALER_TABS if s["app"] == DIALER_PKG else TABS).items()):
                d.text((20 + j * 175, BOTTOM + 25), label, fill="#0068ff" if s["screen"] == k else "#999", font=F24)
    buf = io.BytesIO()
    im.save(buf, "PNG")
    return buf.getvalue()


# --- adb giả ---
def adb(args: list[str]):
    if args[:1] == ["devices"]:
        print("List of devices attached\nFAKE01         device product:fake model:SM_Fake_Demo device:fake transport_id:1\n")
        return
    if args[:1] == ["-s"]:
        args = args[2:]
    s = load("android")
    sh = args[1:] if args[:1] == ["shell"] else []
    if args[:3] == ["exec-out", "screencap", "-p"]:
        return sys.stdout.buffer.write(png(s))
    if args[:3] == ["exec-out", "uiautomator", "dump"]:
        return sys.stdout.buffer.write(android_xml(s).encode("utf-8") + b"UI hierchary dumped to: /dev/tty\n")
    if sh[:1] == ["input"]:
        op, v = sh[1], sh[2:]
        if op == "text":
            if s["locked"]:
                s["typed"] += v[0]
        elif op == "tap":
            tap(s, *(int(float(x)) for x in v[:2]))
        elif op == "swipe":
            swipe(s, *(int(float(x)) for x in v[:4]))
        elif op == "keyevent":
            key(s, int(v[0]))
    elif sh[:3] == ["svc", "power", "stayon"]:
        s["stayon"] = sh[3]
    elif sh[:3] == ["cmd", "connectivity", "airplane-mode"]:
        s["airplane"] = int(sh[3] == "enable")
    elif sh == ["settings", "get", "global", "airplane_mode_on"]:
        print(s["airplane"])
    elif sh == ["pm", "list", "packages"]:
        print("\n".join(f"package:{p}" for p in [*APP_CHATS, "com.android.settings"]))
    elif sh[:3] == ["cmd", "package", "resolve-activity"]:
        pkg = sh[-1]
        print(f"priority=0 preferredOrder=0 match=0x108000\n{pkg}/.MainActivity" if pkg in APP_CHATS else "No activity found")
    elif sh[:2] == ["am", "start"]:
        if "content://contacts/people" in sh:
            launch(s, BOOK_PKG)
        elif "vnd.android.cursor.dir/calls" in sh:
            launch(s, DIALER_PKG, "calls")
        else:
            launch(s, sh[-1].split("/")[0])
    elif sh == ["dumpsys", "window"]:
        print(f"  mDreamingLockscreen={'true' if s['locked'] else 'false'}")
    else:
        sys.stderr.write(f"adb giả không hiểu lệnh: {args}\n")
        sys.exit(1)
    save("android", s)


# --- WebDriverAgent giả ---
class WDA(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, value, **extra):
        body = json.dumps({"value": value, **extra}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        s = load("ios")
        if self.path.startswith("/source") and s.get("max_depth", 50) <= 15:
            s["shallow_reads"] = s.get("shallow_reads", 0) + 1
            save("ios", s)
        if self.path.startswith("/wda/activeAppInfo") and s.get("settling"):  # máy thật: mở app xong vẫn báo màn hình chính một lúc
            s["settling"] -= 1
            save("ios", s)
            return self.reply({"bundleId": "com.apple.springboard"})
        out = {"/status": lambda: {"ready": True},
               "/screenshot": lambda: base64.b64encode(png(s)).decode(),
               "/source": lambda: ios_xml(s),
               "/window/size": lambda: {"width": W // SCALE, "height": H // SCALE},
               "/wda/screen": lambda: {"scale": SCALE},
               "/wda/locked": lambda: s["locked"],
               "/wda/activeAppInfo": lambda: {"bundleId": "com.apple.springboard" if s["screen"] == "home" else
                                              next(b for b, p in BUNDLES.items() if p == s["app"])}}.get(self.path.split("?")[0])
        return self.reply(out()) if out else self.send_error(404)

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
        s, p = load("ios"), self.path
        if p == "/session":
            return self.reply({"sessionId": "S1"}, sessionId="S1")
        if p == "/wda/homescreen":
            home(s)
        elif p.endswith("/wda/apps/launch") or p.endswith("/wda/apps/terminate"):
            pkg = BUNDLES.get(body.get("bundleId"))
            if not pkg:
                return self.send_error(500, "app not installed")  # dòng trạng thái HTTP chỉ nhận ASCII
            if p.endswith("launch"):
                launch(s, pkg, resume=True)
                s["settling"] = 2
            else:
                home(s)
        elif p.endswith("/appium/settings"):
            s["max_depth"] = body.get("settings", {}).get("snapshotMaxDepth", s.get("max_depth", 50))
        elif p.endswith("/wda/tap"):
            tap(s, body["x"] * SCALE, body["y"] * SCALE)
        elif p.endswith("/actions"):  # W3C actions: chỉ giả lập chạm một ngón (di tới điểm rồi nhấn, nhả)
            move = body["actions"][0]["actions"][0]
            tap(s, move["x"] * SCALE, move["y"] * SCALE)
        elif p.endswith("/wda/dragfromtoforduration"):
            swipe(s, *(body[k] * SCALE for k in ("fromX", "fromY", "toX", "toY")))
        else:
            return self.send_error(404)
        save("ios", s)
        self.reply(None)


def serve_wda(port: int = 8100):
    ThreadingHTTPServer(("127.0.0.1", port), WDA).serve_forever()


def claude(argv: list[str]):
    """Claude Code giả (-p, stream-json): nhắc lại câu nhận được, giả lập lưu ảnh / tool lỗi / chết / chậm chờ interrupt."""
    import re
    (HERE / "state_claude_args.json").write_text(json.dumps(argv, ensure_ascii=False), encoding="utf-8")
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")

    def out(o):
        print(json.dumps(o, ensure_ascii=False), flush=True)

    def tool(i, name, inp, err=False):
        out({"type": "assistant", "message": {"content": [{"type": "tool_use", "id": i, "name": "mcp__mobile-mcp__mobile_" + name,
                                                          "input": inp}]}})
        out({"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": i, "is_error": err,
                                                     "content": "lỗi giả" if err else "ok"}]}})

    done = {"type": "result", "subtype": "success", "total_cost_usd": 0.01, "duration_ms": 5}
    waiting = False
    for line in sys.stdin:
        o = json.loads(line)
        if o.get("type") == "control_request":
            if waiting:
                out({**done, "subtype": "error_during_execution"})
                waiting = False
            continue
        t = o["message"]["content"]
        out({"type": "system", "subtype": "init", "tools": []})
        out({"type": "stream_event", "event": {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "đã nhận: " + t}}})
        if m := re.search(r"(\S+\.png)", t):
            Path(m[1]).parent.mkdir(parents=True, exist_ok=True)
            Path(m[1]).write_bytes(b"PNG anh gia")
            tool("t1", "save_screenshot", {"device": "x", "saveTo": m[1]})
        if "LỖI_TOOL" in t:
            tool("t2", "click_on_screen_at_coordinates", {"x": 1, "y": 2}, err=True)
        if "CHẾT" in t:
            print("giả lập chết", file=sys.stderr, flush=True)
            sys.exit(1)
        if "CHẬM" in t:
            waiting = True
            continue
        out(done)


if __name__ == "__main__":
    cmd, rest = sys.argv[1], sys.argv[2:]
    if cmd == "adb":
        adb(rest)
    elif cmd == "scrcpy":
        out = next(a.split("=", 1)[1] for a in rest if a.startswith("--record="))
        Path(out).write_bytes(b"\x1aE\xdf\xa3 video gia lap\n")
    elif cmd == "pmd3":  # pymobiledevice3 giả: không có iPhone USB nào, iPhone giả đi qua WDA giả
        print("[]")
    elif cmd == "claude":
        claude(rest)
    elif cmd == "wda":
        serve_wda(int(rest[0]) if rest else 8100)
