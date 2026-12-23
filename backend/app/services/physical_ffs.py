"""Physical / Bootloader FFS acquisition framework (EDL, MTK BROM, Fastboot, Heimdall/Odin).

Requires host USB passthrough (/dev/bus/usb) and vendor-specific Firehose loaders (.mbn/.elf),
DA files, or unlocked-bootloader recovery images.
"""

from __future__ import annotations

from pathlib import Path
import shutil
import subprocess


def probe_tools() -> dict[str, dict]:
    """Check which physical/bootloader CLI tools are installed in the runtime."""
    tools = {
        "fastboot": shutil.which("fastboot"),
        "edl": shutil.which("edl"),
        "mtk": shutil.which("mtk"),
        "heimdall": shutil.which("heimdall"),
    }
    return {
        name: {"available": bool(path), "path": path or ""}
        for name, path in tools.items()
    }


def acquire_physical(
    mode: str,
    dest: Path,
    loader_path: str = "",
    partition: str = "userdata",
    timeout: int = 1800,
) -> dict:
    """Invoke physical/bootloader acquisition tool when hardware & loader are attached."""
    tools = probe_tools()
    dest.mkdir(parents=True, exist_ok=True)
    out_img = dest / f"{mode}_{partition}.bin"
    log_path = dest / f"{mode}_acquisition.log"

    if mode == "edl":
        if not tools["edl"]["available"]:
            return {"ok": False, "error": "Chưa cài công cụ edl (bkerler/edl) trong container"}
        if not loader_path or not Path(loader_path).is_file():
            return {"ok": False, "error": "Cần cung cấp đường dẫn Firehose loader (.mbn/.elf) cho thiết bị Qualcomm"}
        cmd = [tools["edl"]["path"], "r", partition, str(out_img), "--loader", loader_path]
    elif mode == "mtk":
        if not tools["mtk"]["available"]:
            return {"ok": False, "error": "Chưa cài công cụ mtkclient (mtk) trong container"}
        cmd = [tools["mtk"]["path"], "r", partition, str(out_img)]
        if loader_path and Path(loader_path).is_file():
            cmd.extend(["--preloader", loader_path])
    elif mode == "heimdall":
        if not tools["heimdall"]["available"]:
            return {"ok": False, "error": "Chưa cài heimdall cho chế độ Samsung Download/Odin"}
        pit_out = dest / "samsung_partition.pit"
        cmd = [tools["heimdall"]["path"], "download-pit", "--output", str(pit_out), "--no-reboot"]
        out_img = pit_out
    elif mode == "fastboot":
        if not tools["fastboot"]["available"]:
            return {"ok": False, "error": "Chưa cài fastboot trong container"}
        if loader_path and Path(loader_path).is_file():
            cmd = [tools["fastboot"]["path"], "boot", loader_path]
        else:
            info = subprocess.run([tools["fastboot"]["path"], "getvar", "all"], capture_output=True, text=True, timeout=30)
            log_path.write_text((info.stdout or "") + "\n" + (info.stderr or ""), encoding="utf-8")
            out_img = log_path
            return {
                "ok": info.returncode == 0,
                "returncode": info.returncode,
                "stdout": info.stdout[-2000:],
                "stderr": info.stderr[-2000:],
                "output": str(log_path) if log_path.is_file() else "",
            }
    else:
        return {"ok": False, "error": f"Mode không hỗ trợ: {mode}"}

    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    log_path.write_text((proc.stdout or "") + "\n" + (proc.stderr or ""), encoding="utf-8")
    return {
        "ok": proc.returncode == 0,
        "returncode": proc.returncode,
        "stdout": proc.stdout[-2000:],
        "stderr": proc.stderr[-2000:],
        "output": str(out_img) if out_img.is_file() else "",
    }
