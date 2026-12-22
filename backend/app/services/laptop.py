"""Thu thập chứng cứ Laptop / Máy tính từ xa qua SSH (Linux / macOS / Windows OpenSSH)."""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path


def _ssh_base(host: str, port: int, username: str, password: str = "", key_path: str = "") -> list[str]:
    cmd: list[str] = []
    if password:
        cmd += ["sshpass", "-p", password]
    cmd += [
        "ssh",
        "-o", "StrictHostKeyChecking=no",
        "-o", "UserKnownHostsFile=/dev/null",
        "-o", "ConnectTimeout=12",
        "-p", str(port),
    ]
    if key_path and Path(key_path).exists():
        cmd += ["-i", key_path]
    cmd.append(f"{username}@{host}")
    return cmd


def collect_laptop_ssh(
    host: str,
    port: int,
    username: str,
    dest: Path,
    password: str = "",
    key_path: str = "",
    pull_logs: bool = True,
    st=None,
) -> tuple[int, int]:
    """Kết nối SSH tới laptop, thu thập thông tin hệ thống, tài khoản, mạng, tiến trình, lịch sử shell & browser."""
    if not host or not username:
        raise RuntimeError("Thiếu host hoặc username để SSH vào Laptop")

    out_dir = dest / "_laptop_ssh"
    out_dir.mkdir(parents=True, exist_ok=True)
    base = _ssh_base(host, port, username, password=password, key_path=key_path)

    if st:
        st.update(phase="pull", pct=10, log=f"Đang kết nối SSH tới {username}@{host}:{port}…")

    # Kiểm tra kết nối & HĐH
    p_os = subprocess.run(base + ["uname -s 2>/dev/null || ver"], capture_output=True, text=True, timeout=20, errors="replace")
    if p_os.returncode != 0 and not p_os.stdout.strip():
        raise RuntimeError(f"Không kết nối được SSH {username}@{host}:{port}: {p_os.stderr.strip()[:200]}")

    is_win = "windows" in (p_os.stdout or "").lower()
    if is_win:
        cmds = {
            "system_info.txt": "systeminfo",
            "whoami_users.txt": "whoami /all & net user",
            "network_connections.txt": "ipconfig /all & netstat -ano",
            "processes.txt": "tasklist /v",
            "services.txt": "sc query state= all",
            "startup_tasks.txt": "schtasks /query /fo LIST",
        }
    else:
        cmds = {
            "system_info.txt": "uname -a; hostname; id; uptime; df -h; lsblk 2>/dev/null",
            "users_logins.txt": "who; last -n 50 2>/dev/null; cat /etc/passwd",
            "network_connections.txt": "ip addr 2>/dev/null || ifconfig; ss -tulnp 2>/dev/null || netstat -tulnp 2>/dev/null",
            "processes.txt": "ps auxwww",
            "services.txt": "systemctl list-units --type=service --state=running 2>/dev/null || service --status-all 2>/dev/null",
            "shell_history.txt": "cat ~/.bash_history ~/.zsh_history ~/.local/share/fish/fish_history 2>/dev/null | tail -n 2000",
            "ssh_artifacts.txt": "ls -la ~/.ssh 2>/dev/null; cat ~/.ssh/known_hosts ~/.ssh/authorized_keys ~/.ssh/config 2>/dev/null",
            "crontab.txt": "crontab -l 2>/dev/null; ls -la /etc/cron* 2>/dev/null",
        }

    total_steps = len(cmds) + (1 if pull_logs else 0)
    done = 0
    for fname, remote_cmd in cmds.items():
        if st:
            st.update(pct=15 + round(70 * done / max(1, total_steps)), log=f"Laptop SSH: đang thu {fname}…")
        try:
            r = subprocess.run(base + [remote_cmd], capture_output=True, text=True, timeout=45, errors="replace")
            (out_dir / fname).write_text(r.stdout or r.stderr or "", encoding="utf-8", errors="replace")
        except Exception as e:
            (out_dir / fname).write_text(f"[error] {e}", encoding="utf-8")
        done += 1

    # Kéo thêm browser history & syslog nếu Linux/macOS
    if pull_logs and not is_win:
        if st:
            st.update(pct=88, log="Laptop SSH: đang tải lịch sử trình duyệt & nhật ký hệ thống…")
        tar_cmd = (
            "tar -czf - "
            "~/.config/google-chrome/Default/History "
            "~/.mozilla/firefox/*/places.sqlite "
            "/var/log/auth.log /var/log/syslog /var/log/secure "
            "2>/dev/null || true"
        )
        try:
            r_tar = subprocess.run(base + [tar_cmd], capture_output=True, timeout=90)
            if r_tar.stdout:
                (out_dir / "laptop_logs_browsers.tar.gz").write_bytes(r_tar.stdout)
        except Exception:
            pass

    meta = {"host": host, "port": port, "username": username, "os": "windows" if is_win else "unix"}
    (out_dir / "laptop_meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")

    files = [p for p in out_dir.rglob("*") if p.is_file()]
    total_bytes = sum(p.stat().st_size for p in files)
    if st:
        st.update(files=len(files), total_files=len(files), bytes=total_bytes, pct=100,
                  log=f"Đã thu thập xong Laptop {host} ({len(files)} tệp)")
    return len(files), total_bytes
