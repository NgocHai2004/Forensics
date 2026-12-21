# be: Rust mf-fast + FastAPI backend + data_pipeline (etl/rag) + PostgreSQL/pgvector
FROM rust:1 AS rust-build
WORKDIR /build
COPY data_pipeline/mf_fast/ ./
RUN cargo build --release

FROM python:3.12-slim
WORKDIR /srv
RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core ffmpeg adb libimobiledevice-utils usbmuxd sleuthkit tesseract-ocr tesseract-ocr-vie tesseract-ocr-eng && rm -rf /var/lib/apt/lists/*
COPY --from=rust-build /build/target/release/mf-fast /usr/local/bin/mf-fast
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/app/ app/
COPY backend/alembic.ini backend/alembic.ini
COPY backend/alembic/ alembic/
COPY data_pipeline/__init__.py data_pipeline/__init__.py
COPY data_pipeline/etl/ data_pipeline/etl/
COPY data_pipeline/rag/ data_pipeline/rag/
ENV MF_DATA=/data PYTHONUNBUFFERED=1 PYTHONPATH=/srv
EXPOSE 8000
CMD ["sh", "-c", "ln -sf /host_run/usbmuxd /var/run/usbmuxd && exec python -m uvicorn app.main:app --host 0.0.0.0 --port 8000"]
