# Lab: thử điều khiển và chụp màn hình điện thoại (K1, K7, K8, A1)

Web tối giản để **thử trên máy thật** bốn phương án đã chọn trong [báo cáo phương án](../../docs/bao-cao-phuong-an-chup-man-hinh-samsung-iphone.md).
Lab này tách riêng, không động vào app Forensics chính.

> ⚠️ **Chỉ dùng với máy thử.**
> - Trước khi chụp, bật **chế độ máy bay** để mở chat không gửi "đã xem".
> - Web chỉ nghe trên `127.0.0.1`, vì ai mở được trang là điều khiển được điện thoại.

## Cấu trúc

| File | Vai trò |
|---|---|
| `a1/` | Cấu hình cho A1: chạy mobile-mcp trong Claude Code, kèm danh sách tool bị chặn và luật cho agent |
| `runs/` | Kết quả: mỗi phiên một thư mục (không đưa lên git) |
| `run.py` | **Bật cả lab bằng một lệnh**: `python run.py` → máy thật ở cổng 8771, demo ở cổng 8772; `python run.py stop` tắt cả hai; cổng bị tiến trình khác giữ thì tự tìm cổng kế |
| `app.py` | Server FastAPI: liệt kê máy, xem trực tiếp, bấm, vuốt, chụp và băm, vòng tự động K1/K8, mở scrcpy (K7). Chạy trực tiếp thì mặc định cổng 8770, đổi bằng biến môi trường `PORT` |
| `demo.py` | Chạy `app.py` với điện thoại giả, không cần máy thật |
| `test_lab.py` | Test tự động trên điện thoại giả |
| `fake/` | Điện thoại giả: adb, WebDriverAgent, scrcpy và pymobiledevice3 giả |
| `tools/` | adb và scrcpy tải về (không đưa lên git) |
| `a1/` | Cấu hình cho A1: chạy mobile-mcp trong Claude Code, kèm danh sách tool bị chặn và luật cho agent |
| `runs/` | Kết quả: mỗi phiên một thư mục (không đưa lên git) |

## Chụp tất cả (một nút)

Chế độ **"Tất cả app"** trong cột **"Chụp tự động"** tự làm hết, theo thứ tự:

| Bước | Android (Samsung) | iPhone (cần WDA) |
|---|---|---|
| 1. Bật màn hình, giữ sáng khi cắm USB | `input keyevent 224` + `svc power stayon usb` | Không cần (thao tác liên tục giữ màn hình sáng) |
| 2. Mở khoá | Nhập mã PIN điền ở ô "Mã PIN". **Chỉ thử một lần**, sai thì dừng, để tránh máy bị khoá hoặc tự xoá dữ liệu. PIN **không ghi** vào nhật ký | **Làm tay** (app báo nếu máy đang khoá) |
| 3. Bật chế độ máy bay | `cmd connectivity airplane-mode enable` (Android 11+). Không bật được thì **dừng** | **Làm tay** (app ghi nhắc vào nhật ký) |
| 4. Mở từng app đã chọn | Đóng rồi mở lại app (`am start -S`) để vào thẳng danh sách chat | WDA `apps/terminate` rồi `apps/launch` |
| 5. Popup che danh sách | Bấm Back **một lần**. Vẫn không thấy danh sách thì bỏ qua app đó | Giống Android |
| 6. Chụp hết mọi chat | Như "Chụp hết danh sách" (K1) | Như K8 |
| 7. Kết thúc | Về màn hình chính, trả lại cài đặt màn hình (`svc power stayon false`), **kể cả khi có lỗi** | Về màn hình chính |

- App chưa cài sẽ được bỏ qua và ghi vào nhật ký.
- Danh sách app trên Android được đọc từ máy. Trên iPhone thì tích sẵn mọi app, app nào chưa cài sẽ tự bỏ qua.
- Mỗi lần bấm là một thư mục phiên mới. Ảnh được đặt tên theo app, ví dụ `0021_telegram_E0001_S0002.png`.
- **Các bước này thay đổi trạng thái máy**: giữ màn hình sáng, bật chế độ máy bay, đóng và mở lại app. Tất cả đều được ghi trong `log.jsonl`.

## Danh bạ · cuộc gọi và Người đã nhắn · thành viên nhóm (chỉ đọc danh sách)

Hai chế độ, mỗi chế độ một nút: **"Danh bạ · cuộc gọi"** (Danh bạ, Cuộc gọi gần đây) và **"Người đã nhắn · thành viên nhóm"** (Zalo, Messenger, Telegram… và thành viên nhóm). Cả hai chỉ cuộn và chụp từng trang của danh sách, **không bấm vào dòng nào**, rồi ghi ra bảng: tên hoặc số hiện bên ngoài, kèm ảnh chứa dòng đó. Mỗi lượt chạy là một phiên riêng.

| Nguồn | Mở bằng | Lấy được |
|---|---|---|
| **Danh bạ** | Android: intent `content://contacts/people`. iPhone: app Danh bạ | Tên như hiện trong danh sách. Trên Samsung, danh sách danh bạ không hiện số |
| **Cuộc gọi gần đây** | Android: intent `vnd.android.cursor.dir/calls`. iPhone: app Điện thoại, tự bấm tab **Gần đây** | Tên hoặc số (số chưa lưu thì hiện số), loại cuộc gọi, giờ. **Chưa bấm ⓘ để xem số của người đã lưu**<br>**iPhone không cuộn**: mỗi cú vuốt trên màn này mất 17-50 s (đo 16/12/2026, 1166 dòng), nên lab đọc cả danh sách từ cây giao diện (cắt nông, ~4 s mỗi lần, đọc lặp tới khi số dòng hết tăng) kèm giờ đầy đủ, hướng cuộc gọi, số lần gọi. Ảnh chỉ có cho trang đang hiện (cột ảnh của các dòng còn lại để trống) |
| **Zalo, Messenger, Telegram…** | Như "Tất cả app" | Danh sách **đã nhắn với ai**, tin cuối, giờ |
| **Thành viên nhóm** (tuỳ chọn, mặc định bật) | Mở nhóm → bấm **tên nhóm** ở đầu → mục **"Xem thành viên"** → cuộn hết → quay ra | Tên từng thành viên, ghi kèm tên nhóm |

**Kết quả:** mỗi nguồn một file `danh_sach_<nguồn>.csv` trong thư mục phiên, có trong `hashes.sha256`, mở được bằng Excel. Các cột:

| Cột | Nội dung |
|---|---|
| `nguồn` | Tên nguồn |
| `loại` | `chat` / `nhóm` / `nhóm?` / `thành viên` / `danh bạ` / `cuộc gọi gần đây` |
| `thuộc nhóm` | Tên nhóm, chỉ có ở dòng `thành viên` |
| `tên / số` | Tên hoặc số hiện trên dòng |
| `chữ khác trên dòng` | Tin cuối, giờ, loại cuộc gọi… |
| `ảnh` | Tên ảnh chứa dòng này |

Trên web, xem ở tab **"Danh sách"** của cột Kết quả: thành viên nằm ngay dưới nhóm, bấm số ảnh để mở ảnh.

**Xuất Excel tổng kết:** bấm nút **⬇ Excel** ở cột Kết quả để tải file `tong_ket_<phiên>.xlsx` của phiên đang xem.

| Sheet | Nội dung |
|---|---|
| **Tổng kết** | Phiên, giờ bắt đầu và kết thúc. Số dòng mỗi nguồn: chat 1-1, nhóm, thành viên đã lấy. Lưu ý khi đọc. **Cảnh báo trong nhật ký** làm bảng có thể thiếu: dừng vì đủ số trang tối đa, trang không khớp, app chưa cài, lỗi… |
| **Theo người** | Mỗi tên một dòng: xuất hiện bao nhiêu lần ở Danh bạ, Gần đây, từng app chat, và là thành viên của nhóm nào. Ghép theo tên (bỏ dấu, không phân biệt hoa thường), nên hai người trùng tên thành một dòng |
| **Nhóm** | Mỗi nhóm: số thành viên đã lấy và danh sách thành viên. Nhóm chưa mở thì ghi "chưa lấy thành viên" |
| **Danh bạ**, **Cuộc gọi gần đây**, **Zalo**… | Mỗi nguồn một sheet: thành viên nằm dưới nhóm. Có cột ảnh và **SHA-256 của ảnh** để đối chiếu với `hashes.sha256` |

- File Excel được tạo lúc bấm và **không lưu vào thư mục phiên**. Bằng chứng gốc vẫn là ảnh, CSV và `hashes.sha256`.
- Tên bắt đầu bằng `=` được ghi thành chữ, không thành công thức.
- Cần `openpyxl`, đã có trong `requirements.txt`.

**Nhận ra nhóm:**
- Dòng chat có tên chứa "nhóm" / "group", hoặc tin cuối dạng "Tên: …" mà Tên không phải "Bạn".
- Đoán sai thì sao:
  - **Sót nhóm:** nhóm có tin cuối do mình gửi, hoặc là tin hệ thống. Muốn lấy chắc thì gõ **tên nhóm** vào ô lọc, app sẽ mở đúng những dòng đó.
  - **Nhầm chat 1-1 thành nhóm:** app vào trang thông tin, không thấy mục thành viên, ghi "không phải nhóm" rồi quay ra.
- `nhóm?` = đoán là nhóm từ dòng chat nhưng chưa mở để kiểm.

**An toàn:**
- **Không bấm dòng nào** ở Danh bạ hay Gần đây: trên iPhone, bấm một dòng ở Gần đây là **gọi đi**.
- **Chỉ vuốt dọc**: trên Samsung, vuốt ngang một dòng là gọi hoặc nhắn tin.
- Trong trang thông tin nhóm chỉ bấm mục có chữ "thành viên". Mục có chữ thêm, mời, rời, xoá, chặn, báo cáo, duyệt, link **không bao giờ bị bấm** ("Thêm thành viên" nằm ngay cạnh "Xem thành viên").
- Lấy thành viên phải **mở nhóm**: không bật chế độ máy bay thì tin trong nhóm thành "đã xem".
- Ô trong CSV bắt đầu bằng `= + - @` (tên danh bạ do người khác đặt, số `+84…`) có thêm `'` phía trước, để Excel không chạy nó như công thức.

**Cách đọc danh sách:**
- Hai trang liền nhau được nối theo **dãy dòng trùng nhau**, không bỏ trùng theo tên. Vì vậy hai người cùng tên vẫn đủ hai dòng.
- Trang nào không khớp dòng nào với trang trước thì nhật ký ghi cảnh báo "có thể sót hoặc lặp dòng".
- Android: dòng chạm đáy khung có thể chỉ hiện một nửa (uiautomator bỏ chữ bị khuất), nên để sang trang sau mới ghi.
- iPhone, đo trên máy thật ngày 15/12/2026:
  - Đọc cây giao diện **không kèm thuộc tính `visible`**, vì WDA tính nó rất chậm: Messenger mất 6,7 giây so với 0,7 giây. Mục Gần đây có 1104 dòng thì quá 60 giây. Thay vào đó, khung nằm trong màn hình thì coi là hiện.
  - Danh sách là khung có nhiều dòng rộng có chữ nhất:
    - Zalo bọc `CollectionView` trong `ScrollView`.
    - Telegram không dùng Table hay CollectionView, mỗi dòng là một nút mang tên.
    - Messenger: bỏ qua ô tìm kiếm, hàng "đang hoạt động" và hàng lọc đã thu gọn (cao 0).
    - Bỏ dòng nằm dưới thanh tab nổi.
  - Ảnh nhóm Zalo có chữ "F" và số thành viên "12" đứng trước tên nhóm: app bỏ qua phần đó khi lấy tên.
- **Tối đa trang mỗi danh sách** (mục Nâng cao, mặc định 1000): hạ xuống để chạy thử nhanh.

## Tuỳ chọn để test nhanh

Cột **"Chụp tự động"** dùng chung số trang, số chat, lọc người, lọc ngày và tốc độ cho mọi chế độ chụp ("Tuỳ chọn": mục 3, chỉ hiện khi chế độ cần).

| Tuỳ chọn | Tác dụng |
|---|---|
| **Chỉ người** (vd. `Văn An, Mẹ`) | Chỉ mở những chat có tên khớp (so theo cả từ), **tìm đủ thì dừng**, không cuộn hết danh sách. Gõ **có dấu** thì khớp đúng dấu ("Mẹ" không khớp "Mê"). Gõ **không dấu** thì khớp mọi kiểu dấu ("an" khớp cả "Án") |
| **Thời gian** (chọn nhanh "tháng 9/2026" hoặc tự nhập từ / đến) | Bỏ qua chat có **tin cuối trước ngày bắt đầu**. Trong mỗi chat, **không lưu các trang mới hơn khoảng ngày**, và **dừng khi đã cuộn qua ngày bắt đầu**. Có thể lấy dư khoảng 1 trang ở mỗi đầu khoảng ngày, nhưng không bỏ sót tin nào |
| **Tối đa** trang mỗi chat, số chat mỗi app | Giới hạn để chạy thử cho nhanh |
| **Tốc độ** nhanh / chuẩn / chậm | Nhân thời gian chờ giữa các thao tác với 0,5 / 1 / 2. Chọn "chậm" cho máy yếu hoặc app load lâu |

- Ngày được đọc từ chữ trên màn hình: `15/09/2026`, `15/9`, `2026-09-15`, `15 tháng 9`, `15 Thg 9`, "Hôm nay", "Hôm qua". Không ghi năm thì hiểu là năm nay, hoặc năm trước nếu ngày đó chưa tới.
- **Giới hạn:** một con số trong nội dung tin nhắn có thể bị hiểu là ngày (ví dụ "3/12", "1.5"). Khi đó app sẽ lấy dư trang, không làm mất trang.
- Mỗi ảnh trong `log.jsonl` có thêm `dau` và `cuoi`: chữ đầu tiên và cuối cùng đang hiện trên trang, để biết ảnh đó chứa từ tin nào tới tin nào.

**Vuốt bằng tay:**
- Kéo chuột trên ảnh để vuốt theo **mọi hướng**: nhấn giữ, kéo, rồi thả.
- Bấm vào ảnh mà không kéo thì vẫn là bấm.
- Ngoài ra có các nút ▲ ▼ (vuốt dọc) và ◀ ▶ (vuốt ngang).
- **Cẩn thận:** vuốt ngang trên một dòng chat có thể làm hiện nút xoá hoặc lưu trữ.

## Còn phải làm tay

| Bước | Android (Samsung) | iPhone |
|---|---|---|
| Chuẩn bị một lần (Developer options / Developer Mode, cho phép USB, tắt Auto Blocker, build WDA trên Mac) | Tay | Tay |
| Biết và nhập **mã PIN** vào ô trên web | Tay (gõ một lần, máy tự mở khoá) | **Mở khoá trên máy bằng tay** |
| Bật **chế độ máy bay** | Tự động (Android 11+). Android 10 trở xuống phải làm tay | **Tay** |
| Chọn máy và bấm "▶ Chụp tất cả" | 1 cú bấm | 1 cú bấm |
| Popup lạ mà một lần Back không đóng được, hoặc app có màn chính không phải danh sách chat | App bỏ qua và ghi nhật ký; người xử lý rồi chạy lại app đó | Giống Android |
| App chặn chụp màn hình (ảnh đen) | Chụp bằng camera ngoài | Giống Android |
| Kiểm tra kết quả | Xem `log.jsonl`, chạy `sha256sum -c hashes.sha256` | Giống Android |

## Demo nhanh (không cần điện thoại)

```bash
cd lab/phone-capture
python run.py           # mở http://127.0.0.1:8771 (máy thật) và http://127.0.0.1:8772 (demo)
```

Demo chạy với **điện thoại giả**: một Android qua adb giả và một iPhone qua WebDriverAgent giả.
- Bên trong có hai app: Zalo có 8 chat; Telegram có 3 chat kèm một popup "có bản cập nhật". Có ô tìm kiếm để bắt lỗi bấm nhầm, và đồng hồ chạy như máy thật.
- Mã PIN của máy giả là `1234`.
- Chế độ **"Tất cả app"**, hoặc bấm vào ảnh để mở chat rồi dùng chế độ "Danh sách đang mở" / "Chat đang mở".

![Giao diện](docs/demo-screenshot.png)

**Test tự động** (khoảng 30 giây, chạy trên cả Android giả lẫn iPhone giả):
```bash
python test_lab.py      # in "TẤT CẢ OK" nếu đạt
```

## Bật nhanh: một lệnh

```
powershell -ExecutionPolicy Bypass -File start-iphone.ps1
```

Script (`start-iphone.ps1`) bật đủ **tunnel go-ios** (cổng 60105, cho mobile-mcp), **WebDriverAgent** và **chuyển tiếp cổng 8100** (cho lab web và cho K8), **chuyển tiếp cổng 9100** (luồng video của WDA: màn hình trực tiếp khoảng 10–13 khung/giây thay vì 1 khung/giây; thiếu cổng này trang tự quay về tải từng ảnh). Chạy lại bao nhiêu lần cũng được: tiến trình nào đang chạy thì nó bỏ qua. Chỉ cần khi iPhone đã cắm và đã mở khoá. Nhật ký: `tools\logs\<tên>.log`.

## Kết quả test (14/12/2026)

| Phần | Kết quả |
|---|---|
| K1 trên Android giả | Mở 8/8 chat đúng thứ tự, 19/19 trang, không bấm nhầm ô tìm kiếm, nhận ra hết danh sách, 19 hash khớp |
| **Chụp tất cả** trên Android giả (máy đang khoá) | Sai PIN thì dừng sau **đúng 1 lần thử** và vẫn trả lại cài đặt. PIN chứa ký tự lạ (`1;reboot`) bị từ chối. PIN đúng thì: mở khoá, bật chế độ máy bay, Zalo 8 chat, đóng popup Telegram rồi chụp 3 chat, bỏ qua WhatsApp chưa cài, 23/23 ảnh, PIN không có trong nhật ký. Bấm qua giao diện mất khoảng 1 phút 40 giây |
| **Chụp tất cả** trên iPhone giả | Báo "mở khoá iPhone bằng tay" khi máy khoá. Sau khi mở khoá: kết quả như Android, chế độ máy bay được ghi là phải làm tay |
| **Tuỳ chọn** trên Android giả và iPhone giả | "Văn An, Mẹ": mở đúng 2 chat rồi dừng. Tháng 9: bỏ 2 chat có tin cuối trong tháng 8; **mọi tin tháng 9 đều có trong ảnh**, chỉ cần 8 trang thay vì 19, lấy dư không quá 2 trang mỗi chat. Vuốt trái, phải và kéo chuột đều tới được máy. Chạy qua giao diện với "Văn An, Mẹ" + tháng 9 + tốc độ nhanh: **4 ảnh** |
| Lỗi đã sửa nhờ test lượt này | Gõ "an" khớp nhầm "Nhóm Dự án" (bỏ dấu thành "an"). Giờ gõ có dấu thì khớp đúng dấu |
| K8 trên iPhone giả (WDA) | Như trên, đã đổi đúng toạ độ pixel sang point |
| K8 trên **iPhone thật** (iOS 18.7.12, đã bật Developer Mode) | Chụp qua pymobiledevice3 được, **mất khoảng 5–5,7 giây mỗi ảnh**. `sha256sum -c` ra OK |
| K7 | Mở scrcpy, quay rồi băm video. Báo lỗi đúng khi chưa mở hoặc khi chọn máy không phải Android |
| A1 | mobile-mcp 1.0.22 có 37 tool. Đã chặn 20, chỉ còn: xem màn hình, chụp, bấm, vuốt, nút Back, mở app |
| Lỗi đã sửa nhờ test | 1. Bấm "Phiên mới" 2 lần trong 1 giây thì báo lỗi. 2. `hashes.sha256` ghi `\r\n` trên Windows nên `sha256sum -c` không đọc được. 3. Tên iPhone tiếng Việt bị lỗi dấu. 4. Làm mới danh sách thiết bị thì nhảy về máy đầu tiên. 5. Thiếu chặn các tool nhấn giữ, chạm hai lần (thả tim), kéo (vuốt để xoá) và `get_more_tools` |
| **Danh bạ · người đã nhắn** trên Android giả và iPhone giả (15/12/2026) | 58 dòng / 4 bảng: danh bạ 13 người (có 2 người trùng tên "Anh Tuấn" nằm vắt qua hai trang, đủ cả hai), 9 cuộc gọi (có số `+84…`), Zalo 8 chat + Telegram 3 chat. 3 nhóm đủ thành viên: Zalo vào "Xem thành viên" và bỏ qua "Thêm thành viên" nằm trước nó; Telegram liệt kê thành viên ngay trong trang thông tin. Gõ nhầm tên chat 1-1 thì quay ra. **Không bấm** dòng nào ở Gần đây hay Danh bạ, không bấm mục nguy hiểm. Bấm qua giao diện: tab "Danh sách" hiện 58 dòng, bấm số ảnh mở đúng ảnh, không có lỗi JS. **Excel**: 7 sheet, số đếm và thành viên đúng, ô `=HYPERLINK(1)` vẫn là chữ, cảnh báo "dừng vì đủ số trang tối đa" có trong Tổng kết |
| **Danh bạ · người đã nhắn** trên **iPhone thật** (15/12/2026) | Bundle iOS của Zalo, Messenger, Telegram, WhatsApp **đúng** (đọc từ danh sách app trên máy). **Danh bạ**: chạy thật 3 trang, 29 dòng, các trang nối khớp. Gần đây, Zalo, Messenger, Telegram: **đọc đúng danh sách từ cây giao diện lưu từ máy**, nhưng **chưa chạy cuộn thật**: lượt chạy đầu bị quá thời gian ở mục Gần đây (đã sửa bằng cách bỏ `visible`), sau đó máy đang được dùng nên dừng. **Chưa thử lấy thành viên nhóm trên app thật** (phải mở nhóm trên tài khoản thật) |
| **Chưa test** | **Samsung thật** (chưa cắm máy): nhất là cách nhận ra màn khoá (`dumpsys window`), mở khoá bằng PIN và bật chế độ máy bay. Điều khiển iPhone thật (cần WDA build trên Mac). Agent A1 chạy thật |

## Cài và chạy với máy thật

Web chạy **trực tiếp trên máy đang cắm điện thoại** (Windows, macOS hoặc Linux), không chạy qua Docker. Lý do: nó cần dùng USB, adb, cửa sổ scrcpy và tunnel của iPhone.

```bash
cd lab/phone-capture
pip install -r requirements.txt     # fastapi, uvicorn, pymobiledevice3, openpyxl
# adb + scrcpy: tải bản scrcpy cho hệ điều hành của bạn (đã kèm adb) và giải nén vào tools/
#   Windows: https://github.com/Genymobile/scrcpy/releases/download/v5.1/scrcpy-win64-v5.1.zip
python app.py                        # mở http://127.0.0.1:8770
```

`app.py` tự dùng `adb` và `scrcpy` trong `tools/scrcpy-*/` nếu có. Nếu không có thì dùng bản trong PATH.

| Công cụ | Dùng cho | Cài | Trên máy này (14/12/2026) |
|---|---|---|---|
| Python 3.11+ | Tất cả | python.org | Có (3.12, đã có FastAPI) |
| `adb` | K1, K7 | Đi kèm scrcpy trong `tools/` | **Đã tải vào `tools/`** (adb 37.0.4) |
| `scrcpy` | K7 | [scrcpy releases](https://github.com/Genymobile/scrcpy/releases), giải nén vào `tools/` | **Đã tải vào `tools/`** (v5.1) |
| `pymobiledevice3` | K8 (chụp iPhone) | `pip install pymobiledevice3` | Có, đã chụp được iPhone thật |
| `go-ios` cộng WebDriverAgent | K8 (điều khiển iPhone) | [go-ios](https://github.com/danielpaulus/go-ios), WDA build bằng Xcode trên Mac | **Chưa có** |
| Node.js (`npx`) cộng Claude Code | A1 | nodejs.org | Có |

- Có thể đổi đường dẫn công cụ bằng biến môi trường: `ADB`, `SCRCPY`, `PMD3`, `WDA_URL` (mặc định `http://127.0.0.1:8100`), `PORT` (mặc định 8770).
- Lab dùng chung adb server (cổng 5037) với app Forensics trên cùng máy. Hãy dùng **cùng một bản `adb`**: nếu khác phiên bản, adb sẽ tắt server cũ để khởi động lại, làm rớt kết nối của bên kia.

## Giao diện

```
┌─────────────────────┬──────────────────────┬──────────────────────┐
│ MÀN HÌNH            │ CHỤP TỰ ĐỘNG         │ KẾT QUẢ              │
│  [màn hình máy]     │ 1. Chụp gì?           │ [Phiên ▾] [● Hiện tại]│
│  ☑ Xem trực tiếp     │  ☐ Tất cả app         │ Ảnh | Danh sách | Nhật ký│
│                     │  ☐ Danh bạ · đã nhắn   │ [ảnh][ảnh][ảnh]…    │
│                     │  ☐ Danh sách đang mở   │                      │
│ ↩ Quay lại  ⌂ Home  │  ☐ Chat đang mở       │ hoặc                 │
│ 📷 Chụp             │  ☐ Quay video          │ 11:47 💬 Mở chat: An │
│     ▲ tin cũ hơn    │ 2. App nào? PIN       │ 11:47 📷 Chụp …png   │
│   ◀ trái  ▶ phải    │     ☑ Máy bay         │                      │
│     ▼ tin mới hơn   │ 3. Lọc người / ngày   │                      │
│                     │ [▶ Bắt đầu] ⏳ E0003…  │                      │
└─────────────────────┴──────────────────────┴──────────────────────┘
```

## Kết quả lưu ở đâu

Mỗi máy, mỗi lần bấm "Phiên mới", có một thư mục `runs/<YYYYMMDD-HHMMSS>_<loại>_<serial>/`, gồm:

| File | Nội dung |
|---|---|
| `0001_<nhãn>.png` … | Ảnh chụp, đánh số theo thứ tự chụp. Nhãn: `tay`, `C<giờ>_S<trang>` (chat đang mở), `E<chat>_S<trang>` (chế độ danh sách) |
| `phien_<giờ>.mkv` | Video của K7 |
| `hashes.sha256` | SHA-256 của mọi ảnh và video. Kiểm lại bằng `sha256sum -c hashes.sha256` |
| `danh_sach_<nguồn>.csv` | Bảng của chế độ "Danh bạ · người đã nhắn" (xem mục đó) |
| `log.jsonl` | Nhật ký **mọi thao tác**, mỗi dòng có thời điểm (kèm múi giờ), hành động và thông số: bấm toạ độ nào, cuộn hướng nào, mở chat nào, hết nội dung ở trang mấy, lỗi gì |

**Xem ảnh ngay trên web:**
- Khung **"Ảnh đã chụp"** hiện ảnh thu nhỏ của phiên đang chụp, và tự cập nhật khi có ảnh mới.
- Dùng ô "Phiên" để xem lại phiên cũ. Bấm "Về phiên hiện tại" để quay lại theo dõi phiên đang chụp.
- Bấm vào một ảnh để mở ảnh lớn: ◀ ▶ hoặc phím mũi tên để chuyển ảnh, Esc để đóng.
- Dưới ảnh lớn có tên file, giờ chụp, SHA-256, tin đầu và tin cuối của trang, kèm link "Mở ảnh gốc".

**Server chạy bản cũ:** nếu `app.py` được sửa sau khi server đã khởi động, trang web hiện **dải đỏ cảnh báo**. Khi đó chạy `python run.py stop` rồi `python run.py` để bật lại. Nếu không, các nút mới sẽ chạy sai, ví dụ nút vuốt ngang thành vuốt xuống, hoặc báo "Not Found". Sửa `index.html` thì không cần bật lại server, chỉ cần tải lại trang.

---

## K1: Samsung, tự động bằng `adb` (không cài gì lên máy)

**Chuẩn bị trên máy:**
1. Mở khoá máy.
2. Vào Cài đặt > Thông tin điện thoại > Thông tin phần mềm, bấm 7 lần vào "Số hiệu bản tạo" để bật Developer options.
3. Bật **USB debugging**.
4. **Tắt Auto Blocker** (Cài đặt > Bảo mật và quyền riêng tư > Auto Blocker).
5. Cắm cáp, bấm **"Cho phép"** trên máy.
6. Bật chế độ máy bay.

**Cách thử:**
1. Chọn máy. Bấm vào ảnh để mở app (Zalo, Messenger, ...) và vào **danh sách chat** hoặc **một chat**.
2. Chọn một trong hai nút:
   - **"Chụp hết chat đang mở":** chụp trang hiện tại, rồi vuốt về tin cũ hơn và chụp, lặp lại cho tới khi tới tin đầu tiên.
   - **"Chụp hết danh sách đang mở":** mở **từng chat** trong danh sách, chụp hết chat đó, bấm Back, rồi sang chat tiếp. Hết các chat đang thấy thì cuộn danh sách xuống.
3. Bấm **Dừng** để dừng bất cứ lúc nào. Ảnh đã chụp vẫn được giữ.

**Cách hoạt động (đọc `app.py`):**

| Bước | Làm gì | Lệnh |
|---|---|---|
| Đọc màn hình | Lấy cây giao diện, tìm **khung cuộn lớn nhất** (danh sách chat hoặc khung tin nhắn) | `adb exec-out uiautomator dump /dev/tty` (không ghi file lên máy) |
| Nhận ra từng chat | Mỗi mục con nằm trọn trong khung và có chữ là một chat. Chữ của mục dùng để nhận ra lại sau khi cuộn | |
| Mở chat | Bấm vào giữa mục, chờ 1,5 giây | `adb shell input tap x y` |
| Chụp | Lưu PNG, băm SHA-256, ghi nhật ký | `adb exec-out screencap -p` |
| Cuộn tin cũ hơn | Vuốt từ 30% xuống 75% chiều cao trong 800 ms (chậm để không trượt quán tính), chờ 1 giây. Các trang chồng lên nhau khoảng một nửa nên không sót đoạn nào | `adb shell input swipe … 800` |
| Biết đã hết | Chữ trong khung cuộn **không đổi** sau khi vuốt nghĩa là đã tới đầu | |
| Quay lại | Bấm Back, chờ 1,2 giây | `adb shell input keyevent 4` |

**Giới hạn cần quan sát khi thử:**
- Máy không hỗ trợ `uiautomator dump /dev/tty` sẽ báo lỗi. Lab cố ý không ghi XML ra `/sdcard`, vì đó là ghi lên máy.
- Mục không có chữ (chỉ có ảnh) sẽ bị bỏ qua. Ô tìm kiếm hay banner nằm trong danh sách có thể bị mở nhầm như một chat.
- Hai chat có chữ hiển thị giống hệt nhau sẽ bị coi là một.
- App chặn chụp màn hình sẽ cho ảnh đen.

## K7: Samsung, scrcpy bấm tay cộng tự chụp

**Chuẩn bị:** giống K1, cộng cài `scrcpy`.

**Cách thử:**
1. Bấm **"Mở scrcpy + quay"**: cửa sổ scrcpy mở trên máy tính đang chạy `app.py`, đồng thời quay video vào `phien_<giờ>.mkv`.
2. Giám định viên dùng chuột và bàn phím điều khiển máy trong cửa sổ scrcpy. Có thể bấm **📷 Chụp + băm** trên web ở những màn cần lưu riêng.
3. Đóng cửa sổ scrcpy, hoặc bấm **"Kết thúc + băm video"**, để lưu và băm file video.

**Ghi chú:**
- Dùng định dạng `.mkv` thay `.mp4`, vì nếu bị ngắt giữa chừng thì `.mkv` vẫn xem được.
- Nên đóng cửa sổ scrcpy để kết thúc. Nút "Kết thúc" sẽ ép dừng tiến trình.
- scrcpy chỉ đẩy một server tạm lên máy, không để lại app.

## K8: iPhone, WebDriverAgent cộng pymobiledevice3

**Chuẩn bị trên iPhone:**
1. Mở khoá máy, cắm cáp, bấm **"Tin cậy"** và nhập mật mã.
2. Bật **Developer Mode**. Máy có mật mã thì chạy `pymobiledevice3 amfi reveal-developer-mode`, rồi vào Cài đặt > Quyền riêng tư & Bảo mật để bật. **Máy sẽ khởi động lại.**
3. Sau **mỗi** lần khởi động lại, chạy `pymobiledevice3 mounter auto-mount`.

**Mức 1, chỉ chụp (chưa có WDA):**
- Web chụp bằng `pymobiledevice3 developer dvt screenshot`.
- Chậm, khoảng vài giây một ảnh. Nên **tắt "Xem trực tiếp"**, tự bấm tay trên iPhone rồi bấm **📷 Chụp + băm**. Đây chính là phương án K11.

**Mức 2, tự điều khiển (cần WDA):**
1. Trên **một máy Mac có Xcode**: mở dự án [WebDriverAgent](https://github.com/appium/WebDriverAgent), chọn Team của tài khoản Apple Developer, build và cài `WebDriverAgentRunner` lên iPhone.
2. Trên máy chạy lab:
   ```bash
   sudo ios tunnel start          # go-ios, iOS 17+ (để chạy ở một cửa sổ riêng)
   ios runwda                     # chạy WDA đã cài (tham số theo bundle id lúc ký)
   ios forward 8100 8100          # WDA ở http://127.0.0.1:8100
   ```
3. Trên web, mục thông tin phải hiện **"WDA: có"**. Khi đó xem trực tiếp, bấm vào ảnh, cuộn và hai nút tự động đều chạy được, giống K1.

**Khác với K1:**

| | K1 (Android) | K8 (iPhone) |
|---|---|---|
| Đọc màn hình | `uiautomator dump` | WDA `GET /source` (khung cuộn lớn nhất trong các loại `Table`, `CollectionView`, `ScrollView`) |
| Bấm và cuộn | `adb shell input` (pixel) | WDA `/wda/tap`, `/wda/dragfromtoforduration` (point; lab tự đổi pixel của ảnh sang point theo `scale`) |
| Quay lại | Nút Back | **Vuốt từ mép trái.** App không nhận cử chỉ này thì bấm vào mũi tên quay lại trên ảnh |
| Chụp | `screencap` | WDA `GET /screenshot`. Không có WDA thì dùng `pymobiledevice3` |

**Giới hạn:**
- Mỗi lần chỉ dùng **một iPhone**.
- Bản WDA cũ dùng đường dẫn `/wda/tap/0` thay cho `/wda/tap`. Gặp lỗi "WDA từ chối" thì kiểm tra lại phiên bản WDA.

## A1: mobile-mcp cộng Claude Code (agent)

> ⚠️ Mọi ảnh màn hình đều được **gửi lên model** mà Claude Code đang dùng. Chỉ dùng với máy thử.

**Chuẩn bị:** máy Android như K1, hoặc iPhone đã bấm "Tin cậy" qua USB. Máy cần có Node.js.

Với iPhone (iOS 17 trở lên), mobile-mcp cần **ba thứ đang chạy** (đã thử ngày 14/12/2026 trên iOS 18.7.12):

1. WebDriverAgent trên iPhone, chuyển tiếp về cổng 8100 (xem K8).
2. Tunnel của **go-ios** ở cổng 60105: `tools\go-ios\ios.exe tunnel start --userspace`. mobile-mcp kiểm tra đúng cổng này, nên tunnel của pymobiledevice3 không thay được.
3. Đường dẫn go-ios khai trong `a1/.mcp.json` (biến `GO_IOS_PATH`), vì mobile-mcp dùng go-ios để tìm iPhone.

`a1/.mcp.json` cũng **tắt gửi số liệu sử dụng** (`MOBILEMCP_DISABLE_TELEMETRY`). Mặc định mobile-mcp gửi tên tool đã gọi về PostHog.

**Cách thử:**
```bash
cd lab/phone-capture/a1
mkdir shots
claude
```

Trong Claude Code:
1. Lần đầu sẽ hỏi có duyệt server `mobile-mcp` từ `.mcp.json` không: chọn **duyệt**.
2. Gõ yêu cầu, ví dụ: `Chụp hết các chat trong Zalo theo CLAUDE.md.`
3. Agent làm theo `CLAUDE.md`: mở từng chat, cuộn và lưu ảnh `shots/E0001_S0001.png` …, bấm Back, rồi in bảng tổng kết.
4. Mỗi tool trước khi chạy đều **hỏi bạn duyệt**. Điều này có chủ ý: bạn thấy từng thao tác của agent.

Xong thì băm ảnh:
```bash
cd shots && sha256sum *.png > hashes.sha256
```

**Bảo vệ đã cấu hình:**

| File | Tác dụng |
|---|---|
| `a1/.mcp.json` | Khai báo mobile-mcp, **cố định phiên bản 1.0.22**. Trên macOS và Linux đổi `"command": "cmd", "args": ["/c", "npx", …]` thành `"command": "npx", "args": ["-y", …]` |
| `a1/.claude/settings.json` | **Chặn 20 tool**: cài, gỡ, xoá dữ liệu app, tắt app, gõ phím, điền chữ, mở URL, clipboard, đổi vị trí, **nhấn giữ, chạm hai lần (thả tim), kéo (vuốt để xoá)**, xoay màn hình, gập máy, chạy lệnh hàng loạt, `get_more_tools` (nạp thêm tool), và các tool cloud. Đã kiểm với mobile-mcp 1.0.22: cả 20 tên đều có thật, chỉ còn được phép xem màn hình, chụp, bấm, vuốt, nút Back và mở app |
| `a1/CLAUDE.md` | Luật cho agent: chỉ bấm, vuốt, Back và chụp; không chắc thì dừng lại hỏi; quy trình chụp và cách đặt tên ảnh |

**So với K1:** A1 không có nhật ký thao tác dạng `log.jsonl`. Nhật ký chính là phiên Claude Code. Agent cũng có thể bỏ sót hoặc chụp trùng.

---

## Khung chat Claude (A1 ngay trong trang)

> ⚠️ Ảnh và chữ trên màn hình được gửi lên Claude — chỉ dùng máy thử.

Nút **💬 Claude** trên thanh trên cùng mở khung chat cạnh màn hình trực tiếp. Hỏi như hỏi Claude Code ở terminal; Claude tự đọc màn hình, bấm, vuốt, chụp.

- Bên dưới là **một tiến trình** `claude -p` (stream-json) chạy trong `a1/` bằng gói Pro, sống suốt cuộc trò chuyện (`chat.py`). Cờ chính: `--setting-sources project` (chỉ đọc `a1/.claude/settings.json`, bỏ hook/plugin/CLAUDE.md cá nhân), `--strict-mcp-config` (chỉ mobile-mcp), `--tools ""` (không Bash/Edit/Read…), `--allowedTools` đúng 12 tool xem/bấm/vuốt/chụp/mở app (`chat.ALLOWED`). Tool ngoài danh sách bị từ chối, không hỏi.
- **Một bên điều khiển:** đang chụp tự động thì chat trả 409, Claude đang làm thì "Bắt đầu chụp" trả 409.
- Mọi thao tác Claude làm ghi vào `log.jsonl` của phiên (`"action": "claude"`). Ảnh Claude lưu nằm trong `runs/<phiên>/shots/<App>/E…/…` và được băm vào `hashes.sha256` ở gốc phiên (đường dẫn tương đối, `sha256sum -c hashes.sha256` chạy ở gốc phiên). Ảnh Claude lưu ra ngoài thư mục phiên: chat cảnh báo, không băm.
- **Dừng** gửi lệnh ngắt (đã thử: dừng trong khoảng 1 giây, vẫn nhớ ngữ cảnh); 5 giây không dừng thì tắt tiến trình. **Cuộc trò chuyện mới** tắt tiến trình cũ. Khởi động lại lab cũng mất cuộc trò chuyện.
- Chi phí hiện ở cuối mỗi lượt là **tổng từ đầu cuộc trò chuyện**.
- Đường dẫn `claude` đổi bằng biến môi trường `CLAUDE`; test dùng `fake/claude`.

## Phiếu ghi kết quả thử

| Ngày | Phương án | Máy / hệ điều hành | App | Số chat | Số trang | Thời gian | Sót / trùng / bấm nhầm | Ghi chú |
|---|---|---|---|---|---|---|---|---|
| | K1 | | | | | | | |
| | K7 | | | | | | | |
| | K8 | | | | | | | |
| | A1 | | | | | | | |

**Gợi ý tiêu chí:**
- **Đủ:** so số tin nhắn trên máy với ảnh chụp.
- **Đúng thứ tự:** tên ảnh và `log.jsonl` phải khớp nhau.
- **Toàn vẹn:** `sha256sum -c hashes.sha256` phải ra OK hết.
- **Thay đổi trên máy:** ghi lại đã phải cài gì, bật gì.
