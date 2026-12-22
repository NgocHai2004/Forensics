# Thêm bộ đọc dữ liệu cho Rà soát

Trong backend/app/services/parsers.py, đăng ký một Parser ở PLUGINS. Mỗi bộ đọc có mã duy nhất, tên, phiên bản, hàm nhận diện và hàm xuất trả về số bản ghi. Chỉ đăng ký mã Python đã xem xét trong dự án. Không tải hoặc chạy mã từ nguồn chứng cứ.

Ví dụ với file messages-demo.json chứa danh sách đối tượng có các trường time, sender, room và text.

```python
import json
from .common import write_parts

def read_demo(root):
    items = json.loads((root / "messages-demo.json").read_text("utf-8"))
    def clean(value):
        return " ".join(str(value).split()).replace("|", "/")
    lines = [" | ".join(clean(x[k]) for k in ("time","sender","room","text")) for x in items]
    out = root / "_chat" / "demo"
    out.mkdir(parents=True, exist_ok=True)
    if lines:
        write_parts(out / "demo", "Thời gian | Từ | Tới | Nội dung", lines)
    return len(lines)

# Thêm vào PLUGINS
Parser("demo", "Demo", "1", lambda root: (root / "messages-demo.json").is_file(), read_demo, (".json",))
```

- Chuẩn hóa thời gian về YYYY-MM-DD HH:MM:SS theo giờ Việt Nam khi có múi giờ nguồn. Không tự tạo thời điểm cho bản ghi thiếu ngày.
- Chỉ ghi vào thư mục con riêng trong _chat hoặc _records. Với nguồn nhập, hệ thống sao chép các loại tệp đã khai báo qua suffixes vào thư mục tạm rồi chuyển kết quả sang _derived. Với thu thập trực tiếp, root là thư mục dữ liệu đã thu.
- Không dùng tên do người gửi cung cấp làm đường dẫn. Báo lỗi bằng exception có mô tả ngắn, không ghi nội dung nhạy cảm vào thông báo.
- Thêm mẫu thử cho dữ liệu hợp lệ, thiếu bảng, sai định dạng và tên tệp trùng. Chạy pytest backend/tests và dựng lại backend.
- Màn hình Liên lạc lọc theo số hoặc tên có trong bản ghi. Hai đối tượng trùng tên có thể xuất hiện cùng nhau. Đối chiếu thiết bị và đường dẫn trước khi kết luận.
