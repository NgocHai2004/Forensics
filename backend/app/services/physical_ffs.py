"""Physical / Bootloader FFS acquisition framework (EDL, MTK BROM, Fastboot, Heimdall/Odin).

Requires host USB passthrough and vendor-specific Firehose loaders (.mbn/.elf) or DA files
for Qualcomm EDL / MediaTek BROM devices.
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
    elif mode == "heimdall":
        if not tools["heimdall"]["available"]:
            return {"ok": False, "error": "Chưa cài heimdall cho chế độ Samsung Download/Odin"}
        cmd = [tools["heimdall"]["path"], "print-pit", "--no-reboot"]
    elif mode == "fastboot":
        if not tools["fastboot"]["available"]:
            return {"ok": False, "error": "Chưa cài fastboot trong container"}
        cmd = [tools["fastboot"]["path"], "devices"]
    else:
        return {"ok": False, "error": f"Mode không hỗ trợ: {mode}"}

    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    return {
        "ok": proc.returncode == 0,
        "returncode": proc.returncode,
        "stdout": proc.stdout[-2000:],
        "stderr": proc.stderr[-2000:],
        "output": str(out_img) if out_img.is_file() else "",
    }
