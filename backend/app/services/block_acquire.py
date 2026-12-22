"""Thu thập Block-level Raw (dd) + Sleuthkit (mmls/fls/icat) cho HDD / USB / Thẻ nhớ Camera."""

from __future__ import annotations

import os
import re
import subprocess
from pathlib import Path


def _run(cmd: list[str], timeout: int = 120) -> tuple[int, str, str]:
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, errors="replace")
        return p.returncode, p.stdout, p.stderr
    except Exception as e:
        return 1, "", str(e)


def _detect_offsets(raw_path: Path) -> list[int]:
    """Dùng mmls (Sleuthkit) lấy sector offset các phân vùng (mặc định thêm 0 nếu không có bảng phân vùng)."""
    rc, out, _ = _run(["mmls", str(raw_path)], timeout=30)
    offsets: list[int] = []
    if rc == 0 and out:
        for line in out.splitlines():
            m = re.match(r"^\s*\d+:\s+\S+\s+(\d+)\s+\d+\s+\d+\s+(.+)$", line)
            if m:
                start_sec = int(m.group(1))
                desc = m.group(2).lower()
                if "unallocated" in desc or "primary table" in desc or "meta" in desc:
                    continue
                offsets.append(start_sec)
    return offsets or [0]


def collect_disk_block_raw(disk: dict, dest: Path, st=None, max_carve: int = 300) -> tuple[int, int]:
    """Đọc block raw từ /dev/<block> -> disk.raw, chạy fls + icat khôi phục tệp đã xóa."""
    block_name = disk.get("block", "")
    dev_path = Path(f"/dev/{block_name}") if block_name else None
    if not dev_path or not dev_path.exists():
        raise RuntimeError(f"Không tìm thấy thiết bị block /dev/{block_name}")

    out_dir = dest / "_block_raw"
    out_dir.mkdir(parents=True, exist_ok=True)
    raw_path = out_dir / f"{block_name}.raw"
    total_size = int(disk.get("size") or 0)

    if st:
        st.update(phase="pull", pct=0, total_bytes=total_size, bytes=0,
                  log=f"Đang đọc block raw /dev/{block_name} ({total_size / (1024**3):.2f} GB)…")

    # Đọc tuần tự 4MB chunk để cập nhật tiến trình live và kiểm soát lỗi I/O
    copied = 0
    chunk = 4 * 1024 * 1024
    try:
        with open(dev_path, "rb") as src, open(raw_path, "wb") as dst:
            while True:
                buf = src.read(chunk)
                if not buf:
                    break
                dst.write(buf)
                copied += len(buf)
                if st and total_size > 0:
                    pct = min(85, round(85 * copied / total_size))
                    st.update(bytes=copied, pct=pct,
                              log=f"Block raw {block_name}: {copied / (1024**2):.1f} / {total_size / (1024**2):.1f} MB")
    except PermissionError as e:
        raise RuntimeError(f"Không đủ quyền đọc trực tiếp /dev/{block_name} (cần privileged/root): {e}")

    # Sleuthkit: mmls + fls + icat khôi phục tệp đã xóa
    if st:
        st.update(pct=88, log="Đang phân tích cấu trúc phân vùng & quét tệp đã xóa (Sleuthkit fls/icat)…")

    offsets = _detect_offsets(raw_path)
    fls_report = out_dir / "sleuthkit_deleted_list.txt"
    carved_dir = out_dir / "deleted_carved"
    carved_dir.mkdir(parents=True, exist_ok=True)

    all_lines: list[str] = []
    carved_count = 0
    for off in offsets:
        cmd = ["fls", "-r", "-p"]
        if off > 0:
            cmd += ["-o", str(off)]
        cmd.append(str(raw_path))
        rc, out, err = _run(cmd, timeout=180)
        all_lines.append(f"=== OFFSET {off} (rc={rc}) ===")
        if err.strip():
            all_lines.append(f"[stderr] {err.strip()}")
        for line in out.splitlines():
            all_lines.append(line)
            # Dòng có dấu '*' là tệp/thư mục đã xóa: r/r * 123-128-1: path/to/file.jpg
            if " * " in line and carved_count < max_carve:
                m = re.match(r"^[r-z]/[r-z]\s+\*\s+([\d-]+)(?:\([^)]*\))?:\s+(.+)$", line.strip())
                if m:
                    inode, rel = m.group(1), m.group(2).strip()
                    safe_name = re.sub(r"[^A-Za-z0-9._-]+", "_", os.path.basename(rel))[:80] or f"inode_{inode}"
                    target = carved_dir / f"{inode}_{safe_name}"
                    icat_cmd = ["icat"] + (["-o", str(off)] if off > 0 else []) + [str(raw_path), inode]
                    try:
                        p = subprocess.run(icat_cmd, capture_output=True, timeout=30)
                        if p.returncode == 0 and p.stdout:
                            target.write_bytes(p.stdout)
                            carved_count += 1
                    except Exception:
                        pass

    fls_report.write_text("\n".join(all_lines), encoding="utf-8", errors="replace")
    total_files = 2 + carved_count
    total_bytes = sum(p.stat().st_size for p in out_dir.rglob("*") if p.is_file())
    if st:
        st.update(files=total_files, total_files=total_files, bytes=total_bytes, pct=100,
                  log=f"Hoàn tất block raw {block_name}: đã khôi phục {carved_count} tệp đã xóa")
    return total_files, total_bytes
