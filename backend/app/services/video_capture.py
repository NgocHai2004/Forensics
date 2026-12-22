"""Thu thập & trích xuất khung hình từ Video Stream (RTSP / HTTP / RTMP / Camera IP) bằng ffmpeg."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path


def capture_video_stream(
    url: str,
    dest: Path,
    duration_sec: int = 30,
    fps: float = 1.0,
    st=None,
) -> tuple[int, int]:
    """Ghi lại luồng video trong duration_sec giây và tách khung hình JPG theo fps."""
    if not url:
        raise RuntimeError("Thiếu URL luồng video (RTSP / HTTP / RTMP)")

    duration_sec = max(3, min(int(duration_sec or 30), 600))
    fps = max(0.2, min(float(fps or 1.0), 10.0))

    out_dir = dest / "_video_stream"
    frames_dir = out_dir / "frames"
    frames_dir.mkdir(parents=True, exist_ok=True)
    clip_path = out_dir / "stream_capture.mp4"

    if st:
        st.update(phase="pull", pct=10, log=f"Đang kết nối luồng video {url} ({duration_sec}s, {fps} fps)…")

    # Ghi clip mp4 trước (nếu stream live)
    rec_cmd = [
        "ffmpeg", "-y",
        "-t", str(duration_sec),
        "-i", url,
        "-c:v", "libx264", "-preset", "veryfast", "-an",
        str(clip_path),
    ]
    p_rec = subprocess.run(rec_cmd, capture_output=True, text=True, timeout=duration_sec + 45, errors="replace")
    if p_rec.returncode != 0 or not clip_path.exists() or clip_path.stat().st_size == 0:
        raise RuntimeError(f"Không ghi được luồng video: {(p_rec.stderr or '')[-250:]}")

    if st:
        st.update(pct=65, log=f"Đã ghi clip {clip_path.stat().st_size / (1024**2):.1f} MB — đang tách khung hình…")

    frame_cmd = [
        "ffmpeg", "-y",
        "-i", str(clip_path),
        "-vf", f"fps={fps}",
        "-q:v", "2",
        str(frames_dir / "frame_%05d.jpg"),
    ]
    subprocess.run(frame_cmd, capture_output=True, text=True, timeout=120, errors="replace")

    meta = {"url": url, "duration_sec": duration_sec, "fps": fps}
    (out_dir / "stream_meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")

    files = [p for p in out_dir.rglob("*") if p.is_file()]
    total_bytes = sum(p.stat().st_size for p in files)
    if st:
        st.update(files=len(files), total_files=len(files), bytes=total_bytes, pct=100,
                  log=f"Đã thu luồng video & tách {len(list(frames_dir.glob('*.jpg')))} khung hình")
    return len(files), total_bytes
