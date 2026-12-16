"""Test lab trên điện thoại giả (Android qua adb giả, iPhone qua WDA giả):  python test_lab.py"""
import hashlib
import json
import os
import sys
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
FAKE = HERE / "fake"
EXT = ".cmd" if os.name == "nt" else ""
# Toàn bộ là máy giả (kể cả pymobiledevice3) để kết quả không phụ thuộc máy thật đang cắm
os.environ.update(ADB=str(FAKE / f"adb{EXT}"), SCRCPY=str(FAKE / f"scrcpy{EXT}"), PMD3=str(FAKE / f"pmd3{EXT}"),
                  CLAUDE=str(FAKE / f"claude{EXT}"), WDA_URL="http://127.0.0.1:18101")
sys.path.insert(0, str(FAKE))
import fake_phone  # noqa: E402
import app  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

app.LAUNCH_POLL = 0.02  # fake WDA báo màn hình chính 2 lần sau mỗi lần mở app, như máy thật
app.WAIT_TAP = app.WAIT_SWIPE = app.WAIT_BACK = app.WAIT_LAUNCH = 0  # máy giả không có hiệu ứng chuyển màn
threading.Thread(target=fake_phone.serve_wda, args=(18101,), daemon=True).start()
c = TestClient(app.app)


def ok(r, code=200):
    assert r.status_code == code, (r.status_code, r.text[:300])
    return r.json() if "json" in r.headers.get("content-type", "") else r


def wait_job():
    for _ in range(2400):
        j = c.get("/api/auto").json()
        if not j["running"]:
            return j
        time.sleep(0.05)
    raise AssertionError("lượt tự động bị treo")


def run_auto(dev, mode):
    ok(c.post("/api/auto/start", json={"dev": dev, "mode": mode}))
    j = wait_job()
    assert j["status"] == "xong", j
    return sorted(p.name for p in app.SESS[dev].glob("*.png"))


def check_hashes(d: Path) -> int:
    raw = (d / "hashes.sha256").read_bytes()
    assert b"\r" not in raw, "hashes.sha256 có \\r: sha256sum -c sẽ không đọc được tên file"
    lines = raw.decode("utf-8").splitlines()
    for line in lines:
        h, name = line.split("  ", 1)
        assert hashlib.sha256((d / name).read_bytes()).hexdigest() == h, name
    return len(lines)


def scenario(dev: str, kind: str):
    t0 = time.time()
    fake_phone.reset()
    r = ok(c.get(f"/api/preview?dev={dev}"))
    assert r.content[:8] == b"\x89PNG\r\n\x1a\n"

    # K1/K8 "chụp hết chat đang mở": bấm dòng đầu trên ảnh (pixel) -> chat 20 tin
    ok(c.post("/api/session/new", json={"dev": dev}))
    ok(c.post("/api/tap", json={"dev": dev, "x": 270, "y": fake_phone.TOP + 90}))
    assert fake_phone.load(kind)["screen"] == "chat"
    files = run_auto(dev, "chat")
    assert len(files) == fake_phone.pages_of(20), files
    ok(c.post("/api/key", json={"dev": dev, "key": "back"}))
    assert fake_phone.load(kind)["screen"] == "list"

    # K1/K8 "chụp hết danh sách": phải mở đủ 8 chat đúng thứ tự, đủ số trang, không bấm nhầm ô tìm kiếm
    ok(c.post("/api/session/new", json={"dev": dev}))
    files = run_auto(dev, "list")
    log = [json.loads(x) for x in (app.SESS[dev] / "log.jsonl").read_text(encoding="utf-8").splitlines()]
    opened = [x["entry"].split("|")[0] for x in log if x["action"] == "mở mục"]
    assert opened == [name for name, _ in fake_phone.CHATS], opened
    want = sum(fake_phone.pages_of(n) for _, n in fake_phone.CHATS)
    assert len(files) == want, (len(files), want)
    s = fake_phone.load(kind)
    assert s["wrong_taps"] == 0 and s["screen"] == "list", s
    assert any(x["action"] == "hết danh sách" for x in log)
    print(f"  {dev}: mở {len(opened)}/8 chat, {len(files)}/{want} ảnh, {check_hashes(app.SESS[dev])} hash khớp, "
          f"{time.time() - t0:.1f}s")


def scenario_all(dev: str, kind: str):
    """'Chụp tất cả': máy đang khoá ở màn hình chính -> mở khoá, chế độ máy bay, Zalo + Telegram (có popup) + WhatsApp (chưa cài)."""
    t0 = time.time()
    android = kind == "android"
    fake_phone.reset()
    s = fake_phone.load(kind)
    s.update(locked=True, screen="home")
    fake_phone.save(kind, s)
    run = {"dev": dev, "mode": "all", "apps": ["zalo", "telegram", "whatsapp"], "pin": "1234", "airplane": True}
    if android:
        # Sai PIN: dừng sau đúng 1 lần thử, vẫn trả lại cài đặt màn hình
        ok(c.post("/api/auto/start", json={**run, "pin": "0000"}))
        j = wait_job()
        s = fake_phone.load(kind)
        assert "mở khoá không thành công" in j["status"] and s["wrong_pins"] == 1 and s["stayon"] == "false", (j, s)
        ok(c.post("/api/auto/start", json={**run, "pin": "1;reboot"}), 422)  # PIN đi vào shell: chỉ chữ và số
        ok(c.post("/api/auto/start", json={**run, "apps": ["khong-co"]}), 400)
    else:
        ok(c.post("/api/auto/start", json=run))
        assert "mở khoá iPhone bằng tay" in wait_job()["status"]
        s = fake_phone.load(kind)
        s["locked"] = False  # iPhone: người mở khoá bằng tay
        fake_phone.save(kind, s)

    ok(c.post("/api/auto/start", json=run))
    j = wait_job()
    assert j["status"] == "xong", j
    s = fake_phone.load(kind)
    d = app.SESS[dev]
    log = [json.loads(x) for x in (d / "log.jsonl").read_text(encoding="utf-8").splitlines()]
    acts = [x["action"] for x in log]
    opened = [x["tag"].split("_")[0] for x in log if x["action"] == "mở mục"]
    assert opened.count("zalo") == 8 and opened.count("telegram") == 3, opened
    assert "không thấy danh sách chat, bấm Back một lần để đóng popup" in acts, acts
    assert ("bỏ qua app chưa cài" if android else "không mở được app") in acts, acts  # WhatsApp
    assert s["wrong_taps"] == 0 and not s["locked"], s
    if android:
        assert s["airplane"] == 1 and s["stayon"] == "false" and "bật chế độ máy bay" in acts, s
    else:
        assert "iPhone: không bật được chế độ máy bay tự động, cần bật bằng tay" in acts, acts
    want = sum(fake_phone.pages_of(n) for _, chats in fake_phone.APP_CHATS.values() for _, n in chats)
    files = list(d.glob("*.png"))
    assert len(files) == want, (len(files), want)
    # bỏ trường sha256: mã băm (hex) có thể tình cờ chứa "1234"
    assert not any("1234" in json.dumps({k: v for k, v in x.items() if k != "sha256"}) for x in log), \
        "PIN không được ghi vào nhật ký"
    print(f"  {dev} chụp tất cả: {'mở khoá bằng PIN, bật chế độ máy bay, ' if android else ''}đóng popup, "
          f"11 chat / 2 app, bỏ qua app chưa cài, {len(files)}/{want} ảnh, {check_hashes(d)} hash khớp, "
          f"{time.time() - t0:.1f}s")


def scenario_filters(dev: str, kind: str):
    """Bộ lọc người, lọc ngày (tháng 9) và vuốt / kéo trên ảnh."""
    import re
    from datetime import date
    t0 = time.time()
    names = [n for n, _ in fake_phone.CHATS]

    def run_list(**filters):
        fake_phone.reset()
        ok(c.post("/api/session/new", json={"dev": dev}))
        ok(c.post("/api/auto/start", json={"dev": dev, "mode": "list", **filters}))
        assert wait_job()["status"] == "xong"
        d = app.SESS[dev]
        return d, [json.loads(x) for x in (d / "log.jsonl").read_text(encoding="utf-8").splitlines()]

    # Chỉ 2 người (gõ có dấu để khớp đúng): mở đúng 2 chat rồi dừng, không cuộn hết danh sách
    d, log = run_list(names="Văn An, Mẹ")
    opened = [x["entry"].split("|")[0] for x in log if x["action"] == "mở mục"]
    assert opened == ["Nguyễn Văn An", "Mẹ"], opened
    assert any(x["action"] == "đã tìm đủ người cần chụp" for x in log)
    assert len(list(d.glob("*.png"))) == fake_phone.pages_of(20) + fake_phone.pages_of(30)

    # Chỉ tháng 9: bỏ chat có tin cuối trước 1/9; mọi tin tháng 9 phải nằm trong ảnh đã lưu, lấy dư không quá 2 trang/chat
    since, until = date(2026, 9, 1), date(2026, 9, 30)
    d, log = run_list(date_from=str(since), date_to=str(until))
    skipped = [x["entry"].split("|")[0] for x in log if x["action"].startswith("bỏ qua chat")]
    assert skipped == ["Trần Thị Bình", "Lê Cường"], skipped
    tag_chat = {x["tag"]: names.index(x["entry"].split("|")[0]) for x in log if x["action"] == "mở mục"}
    pages = {}
    for x in log:
        if x["action"] == "chụp":
            nums = [int(v) for v in re.findall(r"tin (\d+)", x["dau"] + " " + x["cuoi"])]
            pages.setdefault(x["file"].split("_")[1], []).append(range(min(nums), max(nums) + 1))
    for tag, i in tag_chat.items():
        n = fake_phone.CHATS[i][1]
        need = {k + 1 for k in range(n) if since <= fake_phone.msg_date(i, k) <= until}
        got = {k for r in pages.get(tag, []) for k in r}
        assert need <= got, (names[i], sorted(need - got))
        min_pages = -(-len(need) // fake_phone.PER_CHAT)
        assert len(pages.get(tag, [])) <= min_pages + 2, (names[i], len(pages.get(tag, [])), min_pages)
    total = sum(len(v) for v in pages.values())

    # Vuốt ngang bằng nút (chuyển tab), kéo chuột trên ảnh (pixel), hướng sai bị từ chối
    fake_phone.reset()
    ok(c.post("/api/swipe", json={"dev": dev, "dir": "left"}))
    assert fake_phone.load(kind)["screen"] == "contacts"  # ngón tay sang trái: sang tab Danh bạ
    ok(c.post("/api/drag", json={"dev": dev, "x": 100, "y": 600, "x2": 450, "y2": 620, "ms": 300}))
    assert fake_phone.load(kind)["screen"] == "list"  # kéo chuột sang phải: về tab Tin nhắn
    ok(c.post("/api/swipe", json={"dev": dev, "dir": "right"}))
    assert fake_phone.load(kind)["screen"] == "list"  # đã ở tab đầu: không đi đâu
    ok(c.post("/api/drag", json={"dev": dev, "x": 270, "y": 900, "x2": 270, "y2": 300, "ms": 300}))
    assert fake_phone.load(kind)["list_off"] == fake_phone.LIST_STEP  # kéo lên: danh sách cuộn xuống
    ok(c.post("/api/swipe", json={"dev": dev, "dir": "cheo"}), 400)
    print(f"  {dev} bộ lọc: 2 người -> 2 chat; tháng 9 -> bỏ 2 chat cũ, đủ mọi tin tháng 9 trong {total} trang; "
          f"vuốt trái/phải/kéo OK, {time.time() - t0:.1f}s")


def scenario_people(dev: str, kind: str):
    """Danh bạ, cuộc gọi, người đã nhắn, thành viên nhóm: chỉ đọc danh sách, không bấm dòng nào ở Gần đây / Danh bạ."""
    t0 = time.time()
    fake_phone.reset()
    run = {"dev": dev, "mode": "people", "apps": ["danh_ba", "cuoc_goi", "zalo", "telegram"], "members": True,
           "airplane": True}
    ok(c.post("/api/auto/start", json={**run, "mode": "all"}), 400)  # danh bạ, cuộc gọi chỉ có ở chế độ people
    ok(c.post("/api/auto/start", json=run))
    j = wait_job()
    assert j["status"] == "xong", j
    d = app.SESS[dev]
    s = fake_phone.load(kind)
    assert s["called"] == 0 and s["danger"] == 0 and s["wrong_taps"] == 0 and s["screen"] == "home", s
    t = ok(c.get(f"/api/table?dir={d.name}"))
    col = lambda src, kind_: [r[3] for r in t["rows"] if r[0] == src and r[1] == kind_]
    assert col("Danh bạ", "danh bạ") == fake_phone.PHONEBOOK, col("Danh bạ", "danh bạ")  # đủ cả hai "Anh Tuấn"
    assert col("Cuộc gọi gần đây", "cuộc gọi gần đây") == [x[0] for x in fake_phone.CALLS]
    zalo = {r[3]: r[1] for r in t["rows"] if r[0] == "Zalo" and not r[2]}
    assert list(zalo) == [n for n, _ in fake_phone.CHATS], zalo
    assert zalo["Nhóm Dự án"] == zalo["Gia đình"] == "nhóm" and zalo["Mẹ"] == "chat", zalo
    for src, g in (("Zalo", "Nhóm Dự án"), ("Zalo", "Gia đình"), ("Telegram", "Nhóm Lớp 12A")):
        got = [r[3] for r in t["rows"] if r[0] == src and r[2] == g]
        assert got == fake_phone.GROUPS[g], (g, got)
    pngs = list(d.glob("*.png"))
    assert all("_DS_" in p.name or "_TV_" in p.name for p in pngs), "không được chụp trang tin nhắn"
    # ô bắt đầu bằng = hoặc + có thêm ' để Excel không chạy như công thức; /api/table trả lại nguyên chữ
    csv_book = (d / "danh_sach_danh_ba.csv").read_text(encoding="utf-8-sig")
    assert "Thẻ của tôi" not in csv_book and " liên hệ" not in csv_book, "dòng không phải liên hệ không được vào bảng"
    if kind == "ios":  # "Gần đây" đọc cây nông (ô không con) rồi trả độ sâu về mặc định
        st = fake_phone.load("ios")
        assert st.get("shallow_reads", 0) > 0 and st["max_depth"] == 50, st
    assert "'=HYPERLINK(1)" in (d / "danh_sach_danh_ba.csv").read_text(encoding="utf-8-sig")
    assert "'+84 98" in (d / "danh_sach_cuoc_goi.csv").read_text(encoding="utf-8-sig")
    assert check_hashes(d) == len(pngs) + 4  # ảnh + 4 bảng
    acts = [json.loads(x)["action"] for x in (d / "log.jsonl").read_text(encoding="utf-8").splitlines()]
    assert kind == "android" or "bấm tab" in acts, acts  # iPhone: app Điện thoại mở ở Bàn phím, phải sang tab Gần đây
    n = len(t["rows"])

    # Excel tổng kết: sheet Tổng kết / Theo người / Nhóm / mỗi nguồn; ô "=..." vẫn là chữ chứ không thành công thức
    import io
    from openpyxl import load_workbook
    xr = ok(c.get(f"/api/excel?dir={d.name}"))
    assert xr.headers["content-disposition"].startswith("attachment"), xr.headers
    wb = load_workbook(io.BytesIO(xr.content))
    assert wb.sheetnames == ["Tổng kết", "Theo người", "Nhóm", "Danh bạ", "Cuộc gọi gần đây", "Zalo", "Telegram"], wb.sheetnames
    counts = {r[0]: r[1:5] for r in wb["Tổng kết"].iter_rows(values_only=True) if r[0] in ("Danh bạ", "Zalo", "Telegram", "Tổng")}
    assert counts["Danh bạ"][0] == 13 and counts["Zalo"] == (25, 6, 2, 17) and counts["Telegram"] == (11, 2, 1, 8), counts
    assert counts["Tổng"][0] == n, counts
    grp = {r[:2]: r for r in wb["Nhóm"].iter_rows(min_row=2, values_only=True)}
    assert grp[("Zalo", "Nhóm Dự án")][2] == 13 and grp[("Telegram", "Nhóm Lớp 12A")][2] == 8, grp
    assert grp[("Zalo", "Gia đình")][2:4] == (4, "Bố, Mẹ, Chị Hoa, Em Long"), grp
    head = [x.value for x in wb["Theo người"][1]]
    who = {r[0]: dict(zip(head, r)) for r in wb["Theo người"].iter_rows(min_row=2, values_only=True)}
    assert who["Mẹ"]["Danh bạ"] == 1 and who["Mẹ"]["Cuộc gọi gần đây"] == 2 and who["Mẹ"]["Zalo"] == 1, who["Mẹ"]
    assert who["Mẹ"]["Là thành viên nhóm"] == "Zalo: Gia đình" and who["Anh Tuấn"]["Danh bạ"] == 2, who["Anh Tuấn"]
    cell = next(x for row in wb["Danh bạ"].iter_rows() for x in row if x.value == "=HYPERLINK(1)")
    assert cell.data_type == "s", cell.data_type
    shot = next(r for r in wb["Zalo"].iter_rows(min_row=2, values_only=True))
    assert len(shot[5]) == 64, shot  # SHA-256 của ảnh chứa dòng

    # Gõ tên: chỉ lấy thành viên nhóm đó; gõ nhầm tên chat 1-1 thì vào xem rồi quay ra, không bấm gì
    fake_phone.reset()
    ok(c.post("/api/auto/start", json={**run, "apps": ["zalo"], "names": "Mẹ, Gia đình"}))
    assert wait_job()["status"] == "xong"
    d = app.SESS[dev]
    rows = ok(c.get(f"/api/table?dir={d.name}"))["rows"]
    assert {r[2] for r in rows if r[2]} == {"Gia đình"}, rows
    acts = [json.loads(x)["action"] for x in (d / "log.jsonl").read_text(encoding="utf-8").splitlines()]
    assert "không thấy mục thành viên: không phải nhóm" in acts and "đã tìm đủ người cần chụp" in acts, acts
    s = fake_phone.load(kind)
    assert s["danger"] == 0 and s["called"] == 0 and s["screen"] == "home", s

    # Dừng vì đủ số trang tối đa: Tổng kết phải ghi cảnh báo "có thể chưa hết"; phiên chưa có bảng / phiên lạ thì báo lỗi
    fake_phone.reset()
    ok(c.post("/api/auto/start", json={**run, "apps": ["danh_ba"], "members": False, "max_pages": 1}))
    assert wait_job()["status"] == "xong"
    ws = load_workbook(io.BytesIO(ok(c.get(f"/api/excel?dir={app.SESS[dev].name}")).content))["Tổng kết"]
    assert any(r[1] == "dừng vì đủ số trang tối đa, có thể chưa hết" for r in ws.iter_rows(values_only=True))
    ok(c.post("/api/session/new", json={"dev": dev}))
    ok(c.get(f"/api/excel?dir={app.SESS[dev].name}"), 400)
    ok(c.get("/api/excel?dir=.."), 404)
    print(f"  {dev} danh bạ · người đã nhắn: {n} dòng / 4 bảng, 3 nhóm đủ thành viên, không bấm dòng nào, "
          f"{len(pngs)} ảnh, Excel 7 sheet, {time.time() - t0:.1f}s")


def contacts_from_top():
    """iPhone: Danh bạ mở lại đúng chỗ đã cuộn dở (terminate báo False với app hệ thống). Lượt chụp sau lượt đã cuộn tới
    cuối vẫn phải bắt đầu từ đầu danh sách, đủ mọi người."""
    dev = "ios:wda"
    fake_phone.reset()
    run = {"dev": dev, "mode": "people", "apps": ["danh_ba"], "members": False, "airplane": False}
    for lan in (1, 2):  # lượt 1 cuộn tới cuối; lượt 2 mở lại ở cuối nếu không về đầu
        ok(c.post("/api/auto/start", json=run))
        assert wait_job()["status"] == "xong"
        t = ok(c.get(f"/api/table?dir={app.SESS[dev].name}"))
        got = [r[3] for r in t["rows"] if r[0] == "Danh bạ"]
        assert got == fake_phone.PHONEBOOK, (lan, got)
    print("  iPhone: danh bạ mở lại ở cuối vẫn chụp từ đầu: OK")


def contacts_lists_root():
    """iPhone: Danh bạ mở ở màn "Danh sách" (gốc): lab phải bấm "Tất cả liên hệ" rồi mới chụp, bảng chỉ có liên hệ."""
    dev = "ios:wda"
    fake_phone.reset()
    st = fake_phone.load("ios")
    st["lists_root"] = True
    fake_phone.save("ios", st)
    ok(c.post("/api/auto/start", json={"dev": dev, "mode": "people", "apps": ["danh_ba"], "members": False, "airplane": False}))
    assert wait_job()["status"] == "xong"
    d = app.SESS[dev]
    got = [r[3] for r in ok(c.get(f"/api/table?dir={d.name}"))["rows"] if r[0] == "Danh bạ"]
    assert got == fake_phone.PHONEBOOK, got
    acts = [json.loads(x)["action"] for x in (d / "log.jsonl").read_text(encoding="utf-8").splitlines()]
    assert any("Tất cả liên hệ" in a for a in acts), acts
    assert fake_phone.load("ios")["wrong_taps"] == 0
    print("  iPhone: Danh bạ ở màn Danh sách -> bấm Tất cả liên hệ, bảng chỉ có liên hệ: OK")


def depth_fallback():
    """Đọc nông không ra dòng nào (iOS khác, cây sâu hơn): ui() đọc lại đủ cây thay vì coi là hết danh sách."""
    fake_phone.reset()
    st = fake_phone.load("ios")
    fake_phone.launch(st, "com.zing.zalo")  # màn hình giả đang ở danh sách chat
    fake_phone.save("ios", st)
    dev = app.get_dev("ios:wda")
    want = app.ios_ui(dev.xml(full=True))
    real, seen = dev.xml, []
    dev.xml = lambda full=False: (seen.append(full), '<AppiumAUT><XCUIElementTypeApplication x="0" y="0" width="414" height="896"/>'
                                  "</AppiumAUT>" if not full else real(full=True))[1]
    try:
        dev.depth = 15
        got = dev.ui()
        assert got == want and got[0], (got, want)
        assert seen == [False, True], seen  # đọc nông không ra dòng -> đọc lại đủ cây
    finally:
        dev.depth = None
        del dev.xml
    print("  đọc nông không ra dòng -> đọc lại đủ cây: OK")


def errors_and_k7():
    dev = "android:FAKE01"
    # Xem ảnh: danh sách phiên mới nhất trước, ảnh kèm SHA-256 / tin đầu-cuối, chặn tên thư mục lạ
    ss = ok(c.get("/api/sessions"))
    assert ss and ss == sorted(ss, key=lambda s: s["dir"], reverse=True)
    full = next(s for s in ss if s["shots"])
    items = ok(c.get(f"/api/shots?dir={full['dir']}"))
    assert len(items) == full["shots"] and items[0]["sha256"] and items[0]["t"], items[0]
    ok(c.get("/api/shots?dir=.."), 404)
    ok(c.get("/api/shots?dir=../app.py"), 404)
    ok(c.post("/api/key", json={"dev": dev, "key": "power"}), 400)
    ok(c.post("/api/tap", json={"dev": "abc", "x": 1, "y": 1}), 400)
    ok(c.post("/api/auto/start", json={"dev": dev, "mode": "list"}))
    ok(c.post("/api/auto/start", json={"dev": dev, "mode": "list"}), 409)
    ok(c.post("/api/auto/stop", json={"dev": dev}))
    assert wait_job()["status"] in ("đã dừng theo yêu cầu", "xong")
    ok(c.post("/api/scrcpy/start", json={"dev": "ios:wda"}), 400)
    ok(c.post("/api/scrcpy/stop", json={"dev": dev}), 404)  # chưa mở
    ok(c.post("/api/scrcpy/start", json={"dev": dev}))
    time.sleep(1.5)  # scrcpy giả ghi file rồi thoát, như khi người dùng đóng cửa sổ
    assert ok(c.post("/api/scrcpy/stop", json={"dev": dev}))["file"].endswith(".mkv")
    check_hashes(app.SESS[dev])
    print("  lỗi đầu vào, chống chạy trùng, dừng giữa chừng, K7 quay + băm video: OK")


def stream():
    """Luồng MJPEG: iPhone chuyển tiếp nguyên byte từ WDA; Android hoặc WDA không có luồng thì 404 để trang tải từng ảnh."""
    from http.server import BaseHTTPRequestHandler, HTTPServer
    body = b"--BoundaryString\r\nContent-type: image/jpeg\r\nContent-Length: 3\r\n\r\nabc\r\n"

    class H(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=--BoundaryString")
            self.end_headers()
            self.wfile.write(body * 2)

        def log_message(self, *a):
            pass

    srv = HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    app.WDA_MJPEG = f"http://127.0.0.1:{srv.server_port}"
    r = ok(c.get("/api/stream?dev=ios:wda"))
    assert r.headers["content-type"].startswith("multipart/x-mixed-replace") and r.content == body * 2, r.content
    ok(c.get("/api/stream?dev=android:FAKE01"), 404)
    srv.shutdown()
    srv.server_close()
    ok(c.get("/api/stream?dev=ios:wda"), 404)
    print("  luồng MJPEG iPhone, 404 khi không có luồng: OK")


def stream_stall():
    """WDA im vài giây giữa hai khung (đang đọc cây giao diện lớn, vd. Gần đây hàng nghìn dòng): luồng không được bị cắt.
    Hạn đọc cũ chỉ 5 s nên luồng chết, trang hiện khung đen. Ở đây hạn đọc 2 s = hành vi cũ (bị cắt), 30 s = hành vi mới."""
    from http.server import BaseHTTPRequestHandler, HTTPServer
    body = b"--BoundaryString\r\nContent-type: image/jpeg\r\nContent-Length: 3\r\n\r\nabc\r\n"

    class H(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=--BoundaryString")
            self.end_headers()
            self.wfile.write(body)
            self.wfile.flush()
            time.sleep(3)
            self.wfile.write(body)

        def log_message(self, *a):
            pass

    srv = HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    app.WDA_MJPEG = f"http://127.0.0.1:{srv.server_port}"
    idle0 = app.STREAM_IDLE
    try:
        app.STREAM_IDLE = 2
        assert ok(c.get("/api/stream?dev=ios:wda")).content == body, "hạn đọc ngắn phải cắt luồng (mô phỏng lỗi cũ)"
        app.STREAM_IDLE = 30
        assert ok(c.get("/api/stream?dev=ios:wda")).content == body * 2, "WDA im 3 s không được làm đứt luồng"
    finally:
        app.STREAM_IDLE = idle0
        srv.shutdown()
        srv.server_close()
    print("  luồng MJPEG sống qua lúc WDA im vài giây: OK")


def chat():
    """Khung chat Claude với claude giả: sự kiện, nhật ký, băm ảnh, 409 hai chiều, dừng, tiến trình chết."""
    dev = "ios:wda"
    ok(c.post("/api/session/new", json={"dev": dev}))
    sess = app.sess_dir(dev)

    def turn(text, code=200):
        n = c.get("/api/chat/events?since=0").json()["events"]
        since = n[-1]["id"] if n else 0
        ok(c.post("/api/chat", json={"dev": dev, "text": text}), code)
        for _ in range(200):
            j = c.get(f"/api/chat/events?since={since}").json()
            if not j["busy"]:
                return j["events"]
            time.sleep(0.05)
        raise AssertionError("chat treo")

    shot = sess / "shots" / "Zalo" / "E0001_A" / "hoi_thoai" / "S0001.png"
    ev = turn(f"chụp {shot}")
    kinds = [e["kind"] for e in ev]
    assert kinds[0] == "user" and "text" in kinds and kinds[-1] == "done", kinds
    assert any(e["kind"] == "tool" and e["name"] == "save_screenshot" for e in ev)
    assert any(e["kind"] == "saved" and not e["ngoai_phien"] for e in ev)
    assert check_hashes(sess) >= 1
    assert "shots/Zalo/E0001_A/hoi_thoai/S0001.png" in (sess / "hashes.sha256").read_text(encoding="utf-8")
    logl = [json.loads(x) for x in (sess / "log.jsonl").read_text(encoding="utf-8").splitlines()]
    assert any(x["action"] == "claude" and x["tool"] == "save_screenshot" for x in logl)

    args = json.loads((FAKE / "state_claude_args.json").read_text(encoding="utf-8"))
    for flag in ("--setting-sources", "project", "--strict-mcp-config", "--tools", "", "--permission-mode", "default"):
        assert flag in args, flag
    assert "mcp__mobile-mcp__mobile_save_screenshot" in args and "mcp__mobile-mcp__mobile_type_keys" not in args

    # ảnh ngoài phiên -> không băm, có cờ
    outside = HERE / "runs" / "_ngoai.png"
    ev = turn(f"chụp {outside}")
    assert any(e["kind"] == "saved" and e["ngoai_phien"] for e in ev)
    assert "_ngoai.png" not in (sess / "hashes.sha256").read_text(encoding="utf-8")
    outside.unlink()
    # tool lỗi
    ev = turn("LỖI_TOOL")
    assert any(e["kind"] == "tool_done" and e["ok"] is False for e in ev)
    # phiên mới giữa chừng -> tiền tố bối cảnh (claude giả nhắc lại nguyên câu nhận được)
    ok(c.post("/api/session/new", json={"dev": dev}))
    ev = turn("xin chào")
    assert any(e["kind"] == "text" and "[Bối cảnh mới:" in e["text"] for e in ev)
    # đang bận -> 409 cả chat lẫn chụp tự động; dừng kết thúc lượt
    ok(c.post("/api/chat", json={"dev": dev, "text": "CHẬM"}))
    ok(c.post("/api/chat", json={"dev": dev, "text": "nữa"}), 409)
    ok(c.post("/api/auto/start", json={"dev": dev, "mode": "list"}), 409)
    ok(c.post("/api/chat/stop", json={"dev": dev}))
    for _ in range(100):
        if not c.get("/api/chat/events?since=0").json()["busy"]:
            break
        time.sleep(0.05)
    else:
        raise AssertionError("stop không kết thúc lượt")
    # đồng hồ chờ của lần Dừng trước không được tắt lượt kế tiếp
    import chat as chat_mod
    wait0, chat_mod.STOP_WAIT = chat_mod.STOP_WAIT, 0.5
    ok(c.post("/api/chat", json={"dev": dev, "text": "CHẬM"}))
    ok(c.post("/api/chat/stop", json={"dev": dev}))
    while c.get("/api/chat/events?since=0").json()["busy"]:
        time.sleep(0.02)
    n = len(c.get("/api/chat/events?since=0").json()["events"])
    ok(c.post("/api/chat", json={"dev": dev, "text": "CHẬM"}))
    time.sleep(1.0)
    j = c.get(f"/api/chat/events?since={n}").json()
    assert j["busy"] and not any(e["kind"] == "error" for e in j["events"]), j
    ok(c.post("/api/chat/stop", json={"dev": dev}))
    while c.get("/api/chat/events?since=0").json()["busy"]:
        time.sleep(0.02)
    chat_mod.STOP_WAIT = wait0
    # tiến trình chết -> error, câu sau chạy lại được
    ev = turn("CHẾT")
    assert any(e["kind"] == "error" for e in ev)
    assert turn("lại")[-1]["kind"] == "done"
    # công tắc không giới hạn: đổi chế độ thì mở lại tiến trình với cờ khác
    def turn_full(text, full):
        since = c.get("/api/chat/events?since=0").json()["events"][-1]["id"]
        ok(c.post("/api/chat", json={"dev": dev, "text": text, "full": full}))
        while c.get("/api/chat/events?since=0").json()["busy"]:
            time.sleep(0.05)
        return c.get(f"/api/chat/events?since={since}").json()["events"]

    ev = turn_full("toàn quyền", True)
    args = json.loads((FAKE / "state_claude_args.json").read_text(encoding="utf-8"))
    assert any(e["kind"] == "mode" and e["full"] for e in ev), ev
    assert "bypassPermissions" in args and "--tools" not in args and "--allowedTools" not in args, args
    assert args[args.index("--setting-sources") + 1] == "local", args
    ev = turn_full("khoá lại", False)
    args = json.loads((FAKE / "state_claude_args.json").read_text(encoding="utf-8"))
    assert any(e["kind"] == "mode" and not e["full"] for e in ev), ev
    assert "--allowedTools" in args and "bypassPermissions" not in args, args
    # chụp tự động đang chạy -> chat 409
    ok(c.post("/api/auto/start", json={"dev": dev, "mode": "list"}))
    ok(c.post("/api/chat", json={"dev": dev, "text": "x"}), 409)
    ok(c.post("/api/auto/stop", json={"dev": dev}))
    wait_job()
    ok(c.post("/api/chat/new", json={"dev": dev}))
    assert c.get("/api/chat/events?since=0").json()["events"][-1]["kind"] == "new"
    print("  khung chat Claude (claude giả): sự kiện, nhật ký, băm, 409, dừng, tiến trình chết: OK")


if __name__ == "__main__":
    for _ in range(50):
        if app.wda_ok():
            break
        time.sleep(0.1)
    d = ok(c.get("/api/devices"))
    ids = [x["id"] for x in d["devices"]]
    assert "android:FAKE01" in ids and "ios:wda" in ids and d["wda"], d
    print("  thiết bị:", ids)
    scenario("android:FAKE01", "android")
    scenario("ios:wda", "ios")
    scenario_all("android:FAKE01", "android")
    scenario_all("ios:wda", "ios")
    scenario_filters("android:FAKE01", "android")
    scenario_filters("ios:wda", "ios")
    scenario_people("android:FAKE01", "android")
    scenario_people("ios:wda", "ios")
    errors_and_k7()
    contacts_from_top()
    contacts_lists_root()
    depth_fallback()
    stream()
    stream_stall()
    chat()
    print("TẤT CẢ OK")
