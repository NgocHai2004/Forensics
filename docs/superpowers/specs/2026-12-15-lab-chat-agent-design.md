# Khung chat Claude trong lab chụp điện thoại

Ngày: 15/12/2026 · Phạm vi: `lab/phone-capture` (không đụng app Forensics chính)

## Mục đích

Người dùng muốn **hỏi Claude như hỏi thật** ngay trong trang lab (`http://127.0.0.1:8771`), cạnh màn hình
điện thoại trực tiếp: gõ yêu cầu bằng lời, Claude tự điều khiển iPhone (đọc màn hình, bấm, vuốt, chụp) và trả lời.
Hiện việc này chỉ làm được bằng Claude Code ở terminal trong thư mục `a1/` (phương án A1), phải chuyển qua lại
giữa terminal và trang lab.

## Mục tiêu

- Khung chat trong trang lab, trò chuyện nhiều lượt có nhớ ngữ cảnh, giống Claude Code ở terminal.
- Chữ trả lời hiện dần theo thời gian thực; mỗi thao tác của Claude hiện thành một dòng ngắn
  (ví dụ `👆 bấm (200, 640)`, `📷 lưu ảnh S0003.png`).
- **Nút ẩn/hiện khung chat** (người dùng yêu cầu rõ). Ẩn thì bố cục trang trở lại như hiện nay.
- Nút **Dừng** (cắt Claude giữa chừng) và **Cuộc trò chuyện mới**.
- Mọi thao tác Claude làm trên máy được ghi vào `log.jsonl` của phiên hiện tại; ảnh Claude lưu được băm SHA-256
  vào `hashes.sha256`, giống các chế độ chụp khác.

## Không làm

- Không làm agent riêng bằng Agent SDK hay API key (phương án B), không nhúng terminal (phương án C).
- Không cho Claude chạy lệnh, sửa file, hay dùng tool nào ngoài nhóm điều khiển điện thoại đã cho phép.
- Không hỗ trợ nhiều người dùng / nhiều cuộc trò chuyện song song: lab chạy trên `127.0.0.1`, một người dùng.
- Không làm lại phần A1 ở terminal: vẫn dùng được như cũ.

## Điều không được xảy ra (dù chạy "đúng")

- Claude thao tác máy trong lúc chế độ chụp tự động đang chạy (hai bên giành điều khiển, ảnh và nhật ký sai).
- Claude dùng được tool đã bị chặn trong `a1/.claude/settings.json` (gõ chữ, nhấn giữ, chạm hai lần, kéo, xoá app…).
- Thao tác của Claude không để lại dấu vết trong nhật ký phiên.
- Cấu hình cá nhân của người dùng (hook, plugin, CLAUDE.md toàn cục) làm Claude trong lab cư xử khác
  hoặc bị hook chặn giữa chừng.

## Ràng buộc

- Windows 11, Python 3.12, FastAPI + một file `index.html` (không framework front-end, không bước build).
- Claude Code 2.1.x đã cài, đăng nhập **gói Pro** (đúng quy ước: việc tương tác dùng Pro, không dùng `claude-neur`).
- mobile-mcp 1.0.22 theo `a1/.mcp.json`; iPhone cần tunnel go-ios + WDA (`start-iphone.ps1`).
- Mọi ảnh/chữ Claude đọc từ màn hình đều gửi lên model: README đã cảnh báo "chỉ dùng với máy thử", giữ cảnh báo đó
  ở ngay khung chat.
- Chế độ không giao diện (`claude -p`) **không hỏi xin phép** từng thao tác: tool nào không nằm trong danh sách cho phép
  thì bị từ chối luôn.

## Các phương án đã cân nhắc

| | Cách | Được | Mất |
|---|---|---|---|
| **A (chọn)** | `app.py` chạy Claude Code chế độ không giao diện trong thư mục `a1/`, chuyển luồng sự kiện ra trang | Đúng "như hỏi Claude thật", dùng lại mobile-mcp, danh sách chặn, luật `a1/CLAUDE.md`; dùng gói Pro; ít code | Không hỏi xin phép từng thao tác; phải cho phép sẵn |
| B | Agent tự viết bằng Agent SDK, tool là các API bấm/vuốt/chụp của lab | Kiểm soát và nhật ký chặt nhất | Nhiều việc; cần API key; không còn giống Claude Code |
| C | Nhúng terminal Claude Code vào trang | Giống 100%, có hỏi xin phép | Thêm thư viện terminal cho Windows; không có nhật ký lab; giao diện terminal |

Người dùng chọn **A**.

## Đã quyết định

**Cách chạy Claude**

- Mỗi cuộc trò chuyện là **một tiến trình** `claude` sống suốt cuộc trò chuyện, cwd = `lab/phone-capture/a1`, với:
  - `-p --input-format stream-json --output-format stream-json --verbose --include-partial-messages`
    (gửi từng câu hỏi qua stdin, đọc sự kiện từ stdout).
  - `--setting-sources project`: chỉ đọc `a1/.claude/settings.json` (danh sách chặn), bỏ hook/plugin/CLAUDE.md
    toàn cục của người dùng. Đăng nhập Pro nằm ở file credentials nên không bị ảnh hưởng.
  - `--mcp-config a1/.mcp.json --strict-mcp-config`: chỉ có mobile-mcp.
  - `--tools ""` (hoặc tương đương): không có tool có sẵn nào (Bash, Edit, Write, Read…).
  - `--allowedTools` liệt kê đúng các tool mobile-mcp được phép: liệt kê thiết bị, đọc phần tử màn hình, chụp,
    lưu ảnh, bấm, vuốt, nút bấm (Back/Home), mở app, lấy cỡ màn hình, app đang mở. Các tool đã chặn vẫn bị chặn
    bởi `a1/.claude/settings.json`.
  - `--permission-mode default` ghi rõ, để không thừa hưởng chế độ bỏ qua xin phép.
  - `--append-system-prompt`: thiết bị đang chọn trên trang (id), thư mục phiên hiện tại để lưu ảnh, và luật
    "không chắc thì dừng lại hỏi trong chat".
- "Cuộc trò chuyện mới" = tắt tiến trình cũ, mở tiến trình mới.
- "Dừng" = gửi lệnh ngắt cho lượt đang chạy; không được thì tắt tiến trình (mất ngữ cảnh, báo người dùng).

**Server (`app.py`)**

- `POST /api/chat` gửi một câu hỏi; `GET /api/chat/stream` (SSE) đẩy sự kiện ra trang: chữ trả lời từng đoạn,
  thao tác (tên tool + tham số rút gọn), kết quả thao tác (ok/lỗi), kết thúc lượt (kèm chi phí và thời gian nếu có).
- `POST /api/chat/stop`, `POST /api/chat/new`.
- **Một bên điều khiển:** `JOB["running"]` = true thì `/api/chat` trả 409 "đang chụp tự động"; Claude đang làm
  một lượt thì `/api/auto/start` trả 409 "Claude đang thao tác".
- Mỗi lần Claude gọi tool trên máy: `log(dev, "claude", tool=..., args=...)`. Mỗi ảnh Claude lưu bằng
  `mobile_save_screenshot`: băm bằng `add_file` sau khi tool báo xong.
- Ảnh Claude lưu nằm trong thư mục phiên hiện tại (`runs/<phiên>/shots/...`, giữ cấu trúc
  App → E<số>_<Tên> → thong_tin / hoi_thoai của `a1/CLAUDE.md`), không còn ở `a1/shots/`.
  Băm ghi vào **một** `hashes.sha256` ở gốc thư mục phiên, đường dẫn tương đối (`shots/Zalo/E0001_A/hoi_thoai/S0001.png`),
  để `sha256sum -c` chạy từ gốc phiên vẫn kiểm được. *(quyết định của người viết, chưa hỏi người dùng)*
- Tiến trình `claude` đọc `a1/CLAUDE.md` (nguồn "project") nên tự theo luật và quy trình chụp A1; system prompt chỉ
  bổ sung id thiết bị và thư mục lưu ảnh, ghi đè đường dẫn `shots/` của file đó.
- Lab tắt hoặc khởi động lại thì tiến trình `claude` tắt theo; cuộc trò chuyện mất, trang báo "bắt đầu cuộc mới".

**Trang (`index.html`)**

- Nút **💬 Claude** trên thanh trên cùng để ẩn/hiện khung chat; nhớ trạng thái bằng `localStorage`.
- Khung chat là một cột mới bên phải màn hình điện thoại. Hiện khung chat thì cột "Chụp tự động" thu hẹp hoặc
  xuống dưới; ẩn thì bố cục y như bây giờ.
- Khung chat gồm: dòng cảnh báo "ảnh màn hình được gửi lên Claude, chỉ dùng máy thử", danh sách tin, ô nhập
  (Enter gửi, Shift+Enter xuống dòng), nút Gửi / Dừng / Cuộc trò chuyện mới, dòng trạng thái.
- Lịch sử chat chỉ giữ trong trang đang mở (tải lại trang thì mất phần hiển thị, Claude vẫn nhớ ngữ cảnh
  cho tới khi bấm "Cuộc trò chuyện mới").

**Kiểm thử**

- Thêm vào `test_lab.py` một `claude` giả (giống `fake/adb`, `fake/pmd3`) in ra vài sự kiện stream-json mẫu, để test:
  gửi câu hỏi → nhận chữ + thao tác qua SSE; 409 khi đang chụp tự động; thao tác được ghi `log.jsonl`;
  ảnh lưu được băm.
- Thử thật một lần trên iPhone: hỏi "đang mở app gì, đọc 5 chat đầu", kiểm chữ trả lời và nhật ký.

## Để người làm tự quyết

- Tên sự kiện SSE, định dạng JSON giữa server và trang.
- Cách rút gọn tham số tool để hiển thị.
- Giao diện chi tiết của khung chat (màu, cỡ chữ) theo phong cách tối sẵn có của trang.
- Có hiện ảnh Claude lưu trong ô "Kết quả" hay không; làm được rẻ thì nên có.
- Đường dẫn tới `claude` (lấy từ PATH, cho phép ghi đè bằng biến môi trường như `ADB`, `PMD3`).
