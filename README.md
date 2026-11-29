# Mobile Forensic

Hệ thống điều tra kỹ thuật số (Digital Forensics) và khai thác chứng cứ đa phương tiện (ảnh, video, ghi âm, tài liệu Office, PDF, trích xuất dữ liệu thiết bị Android/iOS/USB) kết hợp hỏi đáp thông minh RRF (FTS + pgvector) và AI LLM chạy nội bộ (On-Premise).

Câu trả lời trích nguồn chính xác dạng `[#id@vị trí]` (giây của video/ghi âm, `trang N`, `slide N`, `Sheet dòng N`).

---

## 1. Cấu trúc dự án

Dự án được phân tách rõ ràng theo chuẩn 3 tầng công nghệ (Backend - Data Pipeline - Frontend) giúp triển khai, mở rộng và bảo trì dễ dàng:

```text
Forensics/
├── frontend/                  # Tầng Giao diện người dùng: React + Vite + Tailwind + Nginx
│   ├── src/                   # Components, Dashboard, Chat, Case Management, Device View
│   ├── nginx.conf             # Reverse proxy định tuyến /api, /file, /thumb sang backend
│   └── Dockerfile
├── backend/                   # Tầng API & Nghiệp vụ điều tra
│   ├── app/
│   │   ├── api/               # Router endpoints: cases, devices, files, chat, graph, auth, system
│   │   ├── core/              # config.py, db.py (PostgreSQL pool + pgvector), security.py
│   │   ├── services/          # acquisition (Android, iOS, USB, physical records), packaging, cds_sync
│   │   └── main.py            # FastAPI entrypoint (~60 dòng), khởi tạo lifespan & include routers
│   ├── alembic/               # Quản lý version & migration schema PostgreSQL
│   ├── tests/                 # pytest kiểm tra API & parsers
│   ├── Dockerfile
│   └── requirements.txt
├── data_pipeline/             # Tầng Kỹ nghệ Dữ liệu & AI/ML
│   ├── etl/                   # indexer.py, parsers (pdf, office, media), chunker, embedder
│   ├── rag/                   # retrieval.py (FTS + pgvector + Reciprocal Rank Fusion) + llm.py
│   ├── asr/                   # faster-whisper GPU service (:9001)
│   ├── convert/               # LibreOffice doc/xls/ppt -> docx/xlsx/pptx service (:9002)
│   ├── mf_fast/               # Rust crawler quét hệ thống file cực nhanh (multithreaded walk)
│   ├── Dockerfile
│   └── start.sh
├── data/                      # Lưu trữ dữ liệu cố định (Postgres data, uploads, thumbs, whisper models)
├── docker-compose.yml         # Khởi chạy toàn bộ hệ thống
└── README.md
```

---

## 2. Kiến trúc & Dịch vụ Docker

Hệ thống gồm 4 container chính chạy mạng nội bộ Docker:

| Dịch vụ | Container | Vai trò | Cổng |
|---|---|---|---|
| `fe` | `mf-fe` | Nginx reverse proxy & React SPA frontend | `8000` (mở ra mạng LAN/Host) |
| `be` | `mf-be` | FastAPI Backend: API điều tra, trích xuất Android/iOS/USB, xuất gói hồ sơ | `8000` (nội bộ mạng docker) |
| `postgres`| `mf-postgres`| PostgreSQL 16 + pgvector: lưu cases, devices, sessions, files, chunks & vectors | `5432` |
| `ai` | `mf-ai` | faster-whisper large-v3 (GPU) + LibreOffice chuyển đổi tài liệu | `9001`, `9002` (mạng docker) |
| *(host)* | `ollama` | Container Ollama có sẵn trên máy host: `qwen3-vl-32k` (LLM) & `bge-m3` (embeddings) | `11434` |

---

## 3. An toàn Dữ liệu Thiết bị (Strict Read-Only)

Tất cả các module thu thập chứng cứ (Android, iOS, USB/SD card, Physical disks) tuân thủ nghiêm ngặt nguyên tắc điều tra tư pháp:
- **Không bao giờ xóa hoặc chỉnh sửa dữ liệu trên thiết bị đích**.
- **Android**: Sử dụng ADB stream (`adb exec-out tar`) hoặc đọc qua Unix socket; đối với thiết bị đã root chỉ dùng lệnh đọc (`su -c id` và copy luồng), không can thiệp write hay xoá app.
- **iOS**: Sử dụng libimobiledevice (`idevicebackup2`, `idevicecrashreport -k`) sao lưu dữ liệu sang thư mục tạm, không kích hoạt xoá hay cài ứng dụng ngoài.
- **USB / Block Devices**: Linux `device_cgroup_rules` cấu hình quyền đọc (`r`) duy nhất (`b 8:* r`, `b 179:* r`), container bị chặn ở mức kernel không thể ghi đè phân vùng.

---

## 4. Hướng dẫn Vận hành & Triển khai

### 4.1. Chuẩn bị
Tạo file môi trường từ `.env.example`:
```bash
cp .env.example .env
chmod 600 .env
```

### 4.2. Khởi chạy toàn bộ hệ thống
```bash
# Build và chạy ngầm tất cả container
docker compose up -d --build

# Xem log các dịch vụ
docker compose logs -f be postgres ai

# Kiểm tra trạng thái
docker compose ps
```

### 4.3. Chạy Migration Database (Alembic)
Khi container `be` và `postgres` đã khởi động:
```bash
docker compose exec be alembic upgrade head
```

### 4.4. Chạy Kiểm thử (Unit Tests)
```bash
docker compose exec be pytest tests/ -v
```

---

## 5. Truy cập Ứng dụng
- Giao diện web: `http://<IP_MAY_CHU>:8000`
- Tài liệu API (Swagger UI): `http://<IP_MAY_CHU>:8000/api/docs` (hoặc qua Nginx proxy)
