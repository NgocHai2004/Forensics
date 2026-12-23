"""Android (ADB / AndroidQF-style) device detection and logical acquisition service."""
import io
import json
import os
import re
import shlex
import shutil
import subprocess
import tarfile
import threading
import time
import zlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from .common import DATA, tree, write_text

# Kéo dữ liệu điện thoại qua adb. adb server chạy trên host (giữ USB + uỷ quyền), container nối tới qua ADB_SERVER_SOCKET.
ADB = os.environ.get("ADB", "adb")
# Kéo song song nhiều luồng adb: adb pull hỏi-đáp từng tệp, hàng chục nghìn tệp nhỏ để USB rảnh giữa các tệp
PULL_STREAMS = 3

SIM_KEYS = (
    "gsm.sim.state", "gsm.sim.operator.alpha", "gsm.sim.operator.numeric", "gsm.sim.sim_series",
    "gsm.sim.iccidi", "gsm.sim.icc_id", "gsm.sim.phone", "gsm.sim.imei", "gsm.sim.meid",
    "gsm.version.baseband", "gsm.operator.alpha", "persist.sys.oplus.simlockoperator", "sys.carrier_id1",
)


def adb_devices() -> list[dict]:
    """Liệt kê thiết bị adb đang cắm + trạng thái (device/unauthorized/offline...). Dùng cho cảnh báo lỗi chủ động."""
    try:
        out = subprocess.run([ADB, "devices"], capture_output=True, text=True, timeout=10).stdout
    except (OSError, subprocess.SubprocessError):
        return []
    devs = []
    for line in out.splitlines()[1:]:
        parts = line.split()
        if len(parts) >= 2 and parts[0] and parts[1].strip():
            devs.append({"serial": parts[0], "state": parts[1].strip()})
    return devs


def adb_phone() -> str | None:
    """Serial của điện thoại đầu tiên đã cho phép gỡ lỗi (state 'device')."""
    try:
        out = subprocess.run([ADB, "devices"], capture_output=True, text=True, timeout=10).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    for line in out.splitlines()[1:]:
        p = line.split()
        if len(p) >= 2 and p[1] == "device":
            return p[0]
    return None


def adb_ready(serial: str) -> str | None:
    """Vì sao adb chưa đọc được máy này (None = sẵn sàng). Máy cắm ở chế độ sạc/MTP không hiện trong adb devices."""
    st = {x["serial"].lower(): x["state"] for x in adb_devices()}.get(serial.lower())
    if st == "device":
        return None
    if st is None:
        return "Chưa bật Gỡ lỗi USB trên máy (Cài đặt → Tuỳ chọn nhà phát triển → Gỡ lỗi USB), rồi cắm lại cáp"
    if st == "unauthorized":
        return "Mở khoá máy và bấm Cho phép gỡ lỗi USB trên màn hình máy"
    if st == "offline":
        return "Máy offline: rút cáp cắm lại, hoặc tắt/bật Gỡ lỗi USB"
    return f"adb: {st}"


def adb_shell(serial: str, cmd: str, timeout: int = 60) -> str:
    """Chạy lệnh adb shell, trả stdout (rỗng nếu lỗi). Không root, không xóa gì."""
    try:
        r = subprocess.run([ADB, "-s", serial, "shell", cmd], capture_output=True, text=True, timeout=timeout)
        return r.stdout or ""
    except (OSError, subprocess.SubprocessError):
        return ""


def getprop_value(serial: str, key: str) -> str:
    try:
        return subprocess.run(
            [ADB, "-s", serial, "shell", "getprop", key],
            capture_output=True, text=True, timeout=15,
        ).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def sim_props(serial: str) -> dict[str, str]:
    """Đọc thông tin SIM/IMEI qua getprop (không cần root). ICCID/số máy có thể trống: máy mới giấu."""
    try:
        out = subprocess.run([ADB, "-s", serial, "shell", "getprop"], capture_output=True, text=True, timeout=20).stdout
    except (OSError, subprocess.SubprocessError):
        return {}
    props: dict[str, str] = {}
    for line in out.splitlines():
        if "]: [" not in line:
            continue
        k, _, v = line.partition("]: [")
        k = k.lstrip("[").strip()
        v = v.rstrip("]").strip()
        if k in SIM_KEYS and v and v != "ABSENT":
            props[k] = v
    return props


def estimate_android(serial: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [ADB, "-s", serial, "shell", "du -sk /sdcard/ 2>/dev/null; find /sdcard/ -type f 2>/dev/null | wc -l"],
        capture_output=True, text=True, timeout=600,
    )


def _units_from_du(out: str) -> list[str]:
    """Dòng `du -sk` ("KB<TAB>tên") -> tên các mục, lớn trước để các luồng kéo xong gần cùng lúc."""
    rows = [(int(kb), name) for kb, _, name in (line.partition("\t") for line in out.splitlines()) if kb.isdigit() and name]
    return [name for _, name in sorted(rows, reverse=True)]


def _pull_units(serial: str, dest: Path) -> list[tuple[str, Path]]:
    """/sdcard chia theo từng mục; Android/ và Android/data/ tách sâu thêm một cấp (ảnh/tệp Zalo, Telegram... nằm ở đó).
    Hợp các mục = toàn bộ /sdcard như trước. Không liệt kê được -> kéo cả /sdcard một luồng như cũ."""
    sh = ('cd /sdcard/ && for x in * .[!.]* ..?* Android/* Android/data/* Android/media/*; do case "$x" in Android|Android/data|Android/media) ;; '
          '*) [ -e "$x" ] && du -sk "$x";; esac; done 2>/dev/null')
    try:
        out = subprocess.run([ADB, "-s", serial, "shell", sh], capture_output=True, text=True, timeout=600).stdout
    except (OSError, subprocess.SubprocessError):
        out = ""
    return [(f"/sdcard/{n}", dest / "sdcard" / Path(n).parent) for n in _units_from_du(out)] or [("/sdcard/", dest)]


def androidqf_collect(serial: str, dest: Path, run_root: bool = True, run_agent: bool = True, run_backup: bool = True) -> None:
    """Thu thập dữ liệu hệ thống phong phú như AndroidQF: getprop đầy đủ, settings,
    danh sách gói, service/process, logcat, bugreport và bảng kê file kèm checksum.
    Không cần root, không xóa dữ liệu trên máy."""
    meta = dest / "_aqf"
    meta.mkdir(exist_ok=True)
    # 1-8) Chạy song song 4 luồng toàn bộ lệnh adb shell / content query / dumpsys / files.json
    shell_tasks = [
        ("getprop.txt", "getprop", 60),
        ("settings_global.txt", "settings list global", 60),
        ("settings_secure.txt", "settings list secure", 60),
        ("settings_system.txt", "settings list system", 60),
        ("packages.txt", "pm list packages -f", 60),
        ("services.txt", "dumpsys activity services", 120),
        ("processes.txt", "ps -A -o USER,PID,PPID,NAME", 60),
        ("logcat.txt", "logcat -d -t 10000", 120),
        ("dumpsys.txt", "dumpsys", 180),
        ("contacts.txt", "content query --uri content://contacts/phones --projection display_name:number", 60),
        ("contacts_full.txt", "content query --uri content://com.android.contacts/data --projection display_name:mimetype:data1", 120),
        ("call_log.txt", "content query --uri content://call_log/calls --projection date:number:type:duration:name --sort 'date DESC'", 60),
        ("calendar.txt", "content query --uri content://com.android.calendar/events --projection title:dtstart:dtend:eventLocation:description --sort 'dtstart DESC'", 60),
        ("alarm.txt", "dumpsys alarm", 60),
        ("notifications.txt", "dumpsys notification --noredact 2>/dev/null || dumpsys notification", 120),
        ("sms.txt", "content query --uri content://sms --projection address:date:type:read:body --sort 'date DESC'", 120),
        ("accounts.txt", "dumpsys account", 60),
        ("wifi.txt", "dumpsys wifi", 60),
        ("bluetooth.txt", "dumpsys bluetooth_manager", 60),
        ("location.txt", "dumpsys location", 60),
        ("usagestats.txt", "dumpsys usagestats", 90),
        ("telephony.txt", "dumpsys telephony.registry; echo '---ISUB---'; dumpsys isub", 60),
        ("clipboard.txt", "dumpsys clipboard", 30),
        ("batterystats.txt", "dumpsys batterystats --history 2>/dev/null || dumpsys batterystats", 90),
        ("power.txt", "dumpsys power", 60),
        ("usb.txt", "dumpsys usb", 60),
        ("connectivity.txt", "dumpsys connectivity", 60),
        ("sensorservice.txt", "dumpsys sensorservice", 60),
        ("bluetooth_opp.txt", "content query --uri content://btopp/btopp 2>/dev/null || true", 60),
        ("user_dictionary.txt", "content query --uri content://user_dictionary/words 2>/dev/null || true", 60),
        ("dropbox.txt", "dumpsys dropbox --print 2>/dev/null | head -n 4000 || true", 60),
        ("media_images.txt", "content query --uri content://media/external/images/media --projection _display_name:_data:date_taken:latitude:longitude:size --sort 'date_taken DESC'", 90),
        ("media_video.txt", "content query --uri content://media/external/video/media --projection _display_name:_data:date_taken:duration:size --sort 'date_taken DESC'", 90),
        ("media_audio.txt", "content query --uri content://media/external/audio/media --projection _display_name:_data:date_added:duration:size --sort 'date_added DESC'", 90),
        ("media_files.txt", "content query --uri content://media/external/file --projection _display_name:_data:date_modified:mime_type:size --sort 'date_modified DESC'", 120),
        ("downloads.txt", "content query --uri content://downloads/my_downloads", 60),
    ]
    def _run_shell_task(item):
        fname, cmd, tmo = item
        write_text(meta / fname, adb_shell(serial, cmd, tmo))

    def _run_files_json():
        try:
            out = adb_shell(serial, "find /sdcard/ -type f 2>/dev/null | head -n 50000", 120)
            rows = [{"path": line.strip()} for line in out.splitlines() if line.strip()]
            (meta / "files.json").write_text(json.dumps(rows, indent=1, ensure_ascii=False), encoding="utf-8")
        except Exception:  # noqa: BLE001 - bảng kê là tùy chọn
            pass

    with ThreadPoolExecutor(max_workers=4) as ex:
        futs = [ex.submit(_run_shell_task, t) for t in shell_tasks]
        futs.append(ex.submit(_run_files_json))
        for fut in futs:
            fut.result()

    # 9) APK của app bên thứ ba — mặc định bỏ qua để tăng tốc (bật bằng MF_PULL_APKS=1)
    if os.environ.get("MF_PULL_APKS") == "1":
        apk = meta / "apk"
        apk.mkdir(exist_ok=True)
        apks = []
        for line in adb_shell(serial, "pm list packages -f -3").splitlines():
            path, _, pkg = line.strip().removeprefix("package:").rpartition("=")
            if path.endswith(".apk") and re.fullmatch(r"[\w.]+", pkg):
                apks.append((path, apk / f"{pkg}.apk"))
        if apks:
            def _pull_apk(item):
                try:
                    subprocess.run([ADB, "-s", serial, "pull", item[0], str(item[1])], capture_output=True, timeout=300)
                except (OSError, subprocess.SubprocessError):
                    pass

            with ThreadPoolExecutor(max_workers=4) as ex:
                list(ex.map(_pull_apk, apks))
    # 10) Nếu máy đã root sẵn: chỉ đọc (tar) dữ liệu app chat/trình duyệt (/data/data), không ghi/xóa trên máy
    if run_root:
        _collect_root_apps(serial, dest)
    # 10b) Tự động mở và cuộn đọc lịch sử/chat các app chính trước khi hiện hộp thoại adb backup
    if run_agent:
        try:
            from . import screen_agent
            screen_agent.crawl_installed_apps(serial, dest)
        except Exception as _sa_err:  # noqa: BLE001
            import traceback
            print(f"[screen_agent] ERROR: {_sa_err}", flush=True)
            traceback.print_exc()
    # 10c) ADB Backup các app còn cho phép allowBackup=true (cần người dùng xác nhận trên màn hình máy, không cần root)
    if run_backup:
        _collect_adb_backup(serial, dest)
    # 11) Bugreport mất 2-5 phút và dữ liệu chính đã thu qua dumpsys/logcat -> mặc định bỏ qua (bật bằng MF_BUGREPORT=1)
    if os.environ.get("MF_BUGREPORT") == "1":
        try:
            subprocess.run([ADB, "-s", serial, "bugreport", str(meta / "bugreport.zip")], capture_output=True, timeout=300)
        except (OSError, subprocess.SubprocessError):
            pass


_ROOT_APP_DIRS = (
    "/data/data/com.facebook.orca/databases",
    "/data/data/com.facebook.orca/cache",
    "/data/data/com.zing.zalo/databases",
    "/data/data/com.zing.zalo/cache",
    "/data/data/com.zing.zalo/app_webview",
    "/data/data/org.telegram.messenger/files",
    "/data/data/org.telegram.messenger/cache",
    "/data/data/com.whatsapp/databases",
    "/data/data/com.whatsapp/cache",
    "/data/data/com.viber.voip/databases",
    "/data/data/com.viber.voip/cache",
    "/data/data/com.android.chrome/app_chrome/Default",
)


def _collect_root_apps(serial: str, dest: Path) -> None:
    """Chỉ chạy nếu máy đã root sẵn (su -c id trả uid=0). Chỉ đọc qua tar, tuyệt đối không sửa/xóa máy."""
    if "uid=0" not in adb_shell(serial, "su -c id 2>/dev/null", 10):
        return
    out_dir = dest / "_root_data"
    out_dir.mkdir(exist_ok=True)
    targets = " ".join(shlex.quote(p) for p in _ROOT_APP_DIRS)
    proc = subprocess.Popen(
        [ADB, "-s", serial, "exec-out", f"su -c 'tar -cf - {targets} 2>/dev/null'"],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    try:
        with tarfile.open(fileobj=proc.stdout, mode="r|", bufsize=1 << 20) as tf:
            for m in tf:
                rel = Path(m.name.lstrip("/."))
                if not rel.parts or rel.is_absolute() or ".." in rel.parts:
                    continue
                tgt = out_dir / rel
                if m.isdir():
                    tgt.mkdir(parents=True, exist_ok=True)
                elif m.isfile():
                    tgt.parent.mkdir(parents=True, exist_ok=True)
                    src_f = tf.extractfile(m)
                    if src_f is not None:
                        with src_f, tgt.open("wb") as dst_f:
                            shutil.copyfileobj(src_f, dst_f, 1 << 20)
    except (tarfile.TarError, OSError):
        pass
    finally:
        if proc.stdout:
            proc.stdout.close()
        try:
            proc.wait(timeout=30)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)
        if proc.stderr:
            proc.stderr.close()


class _TeeReader:
    """Đọc 1 lượt từ stream vào tarfile đồng thời ghi song song ra file trên đĩa (tránh đọc/ghi 2 lần)."""
    def __init__(self, src_f, dst_f):
        self.src_f, self.dst_f = src_f, dst_f

    def read(self, n=-1):
        b = self.src_f.read(n)
        if b:
            self.dst_f.write(b)
        return b



def _collect_adb_backup(serial: str, dest: Path) -> None:
    """Chạy adb backup -noapk -noshared -all (chỉ lấy dữ liệu app cho phép allowBackup=true) và tự giải nén .ab không mã hóa."""
    ab_path = dest / "_aqf/backup.ab"
    try:
        subprocess.run(
            [ADB, "-s", serial, "backup", "-noapk", "-noshared", "-all", "-f", str(ab_path)],
            capture_output=True, timeout=120,
        )
    except (OSError, subprocess.SubprocessError):
        pass
    if not ab_path.is_file():
        return
    if ab_path.stat().st_size <= 64:
        ab_path.unlink(missing_ok=True)
        return
    try:
        raw = ab_path.read_bytes()
        parts = raw.split(b"\n", 4)
        if len(parts) < 5 or parts[0].strip() != b"ANDROID BACKUP":
            return
        compressed = parts[2].strip() == b"1"
        encryption = parts[3].strip()
        if encryption != b"none":
            return
        tar_bytes = zlib.decompress(parts[4]) if compressed else parts[4]
        out_dir = dest / "_adb_backup"
        out_dir.mkdir(exist_ok=True)
        with tarfile.open(fileobj=io.BytesIO(tar_bytes), mode="r:*") as tf:
            for m in tf:
                rel = Path(m.name.lstrip("/."))
                if not rel.parts or rel.is_absolute() or ".." in rel.parts:
                    continue
                tgt = out_dir / rel
                if m.isdir():
                    tgt.mkdir(parents=True, exist_ok=True)
                elif m.isfile():
                    tgt.parent.mkdir(parents=True, exist_ok=True)
                    src_f = tf.extractfile(m)
                    if src_f is not None:
                        with src_f, tgt.open("wb") as dst_f:
                            shutil.copyfileobj(src_f, dst_f, 1 << 20)
    except (zlib.error, tarfile.TarError, OSError):
        pass

def tar_stream(serial: str, dest: Path, st: dict, total: int,
               arc_tf: tarfile.TarFile | None = None) -> tuple[int, int] | None:
    """Stream tar trực tiếp qua adb exec-out cho /sdcard và thẻ nhớ ngoài (/storage/<UUID> nếu có).
    Ghi song song ra dest và gói .tar đích trong 1 lượt đọc duy nhất."""
    try:
        has_tar = subprocess.run([ADB, "-s", serial, "shell", "command -v tar >/dev/null 2>&1"],
                                 capture_output=True, timeout=10).returncode == 0
    except (OSError, subprocess.SubprocessError):
        return None
    if not has_tar:
        return None

    # Tìm thêm thẻ nhớ ngoài gắn trong máy Android (/storage/<UUID>, bỏ emulated/self)
    sources: list[tuple[str, str]] = [("/sdcard", "sdcard")]
    try:
        vols = subprocess.run([ADB, "-s", serial, "shell", "ls -1 /storage 2>/dev/null"],
                              capture_output=True, text=True, timeout=10).stdout.splitlines()
        for v in vols:
            v = v.strip()
            if v and v not in ("emulated", "self", "sdcard0"):
                sources.append((f"/storage/{v}", f"storage/{v}"))
    except (OSError, subprocess.SubprocessError):
        pass

    n = s = 0
    last_ui = time.monotonic()
    st.update(log="Đang kéo dữ liệu (stream tar qua USB)…")
    for remote_dir, local_prefix in sources:
        out_root = dest / local_prefix
        out_root.mkdir(parents=True, exist_ok=True)
        proc = subprocess.Popen(
            [ADB, "-s", serial, "exec-out", f"cd {shlex.quote(remote_dir)} && tar -cf - . 2>/dev/null"],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        try:
            with tarfile.open(fileobj=proc.stdout, mode="r|", bufsize=1 << 20) as tf:
                for m in tf:
                    rel = Path(m.name.lstrip("./"))
                    if not rel.parts or rel.is_absolute() or ".." in rel.parts:
                        continue
                    target = out_root / rel
                    arc_name = f"{local_prefix}/{rel.as_posix()}"
                    if m.isdir():
                        target.mkdir(parents=True, exist_ok=True)
                    elif m.isfile():
                        if target.is_file() and target.stat().st_size == m.size:
                            n += 1
                            s += m.size
                            now = time.monotonic()
                            if now - last_ui >= 0.5:
                                st.update(files=n, bytes=s, pct=min(99, round(100 * s / total)) if total else 0)
                                last_ui = now
                            continue
                        target.parent.mkdir(parents=True, exist_ok=True)
                        src_f = tf.extractfile(m)
                        if src_f is None:
                            continue
                        part = target.with_name(f".{target.name}.part")
                        try:
                            with src_f, part.open("wb") as dst_f:
                                if arc_tf is not None:
                                    ti = tarfile.TarInfo(name=arc_name)
                                    ti.size, ti.mtime, ti.mode = m.size, m.mtime, m.mode or 0o644
                                    arc_tf.addfile(ti, _TeeReader(src_f, dst_f))
                                else:
                                    shutil.copyfileobj(src_f, dst_f, 1 << 20)
                            os.replace(part, target)
                        except BaseException:
                            part.unlink(missing_ok=True)
                            raise
                        if m.mtime:
                            try:
                                os.utime(target, (m.mtime, m.mtime))
                            except OSError:
                                pass
                        n += 1
                        s += m.size
                        now = time.monotonic()
                        if now - last_ui >= 0.5:
                            st.update(files=n, bytes=s, pct=min(99, round(100 * s / total)) if total else 0)
                            last_ui = now
        except (tarfile.TarError, OSError):
            pass
        finally:
            if proc.stdout:
                proc.stdout.close()
            try:
                proc.wait(timeout=30)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=5)
            if proc.stderr:
                proc.stderr.close()

    if n == 0:
        return None
    st.update(files=n, bytes=s, pct=min(99, round(100 * s / total)) if total else 0)
    return n, s



def _pull_incremental_android(serial: str, dest: Path, st: dict) -> tuple[int, int] | None:
    """Chi kéo tệp mới hoặc đổi kích thước trên /sdcard (bỏ qua toàn bộ tệp cũ đã lưu trong dest/sdcard)."""
    out_root = dest / "sdcard"
    if not out_root.is_dir():
        return None
    st.update(phase="pull", log="Đang quét danh sách tệp mới trên Android (bỏ qua tệp cũ)…")
    try:
        res = subprocess.run(
            [ADB, "-s", serial, "shell", "cd /sdcard && find . -type f -exec stat -c '%s|%n' {} + 2>/dev/null"],
            capture_output=True, text=True, timeout=180,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    lines = [l.strip() for l in (res.stdout or "").splitlines() if "|" in l]
    if not lines:
        return None
    to_pull: list[tuple[str, Path, int]] = []
    for line in lines:
        sz_s, _, rel_s = line.partition("|")
        if not sz_s.isdigit():
            continue
        sz = int(sz_s)
        rel = Path(rel_s.lstrip("./"))
        if not rel.parts or rel.is_absolute() or ".." in rel.parts:
            continue
        local_f = out_root / rel
        if local_f.is_file() and local_f.stat().st_size == sz:
            continue
        to_pull.append((f"/sdcard/{rel.as_posix()}", local_f, sz))
    total_new = sum(x[2] for x in to_pull)
    st.update(total_files=len(to_pull), total_bytes=total_new, files=0, bytes=0, pct=0,
              log=f"Tìm thấy {len(to_pull):,} tệp mới/thay đổi ({total_new / 1048576:.1f} MB) — đang kéo…")
    done_n = done_b = 0
    for remote_p, local_f, sz in to_pull:
        local_f.parent.mkdir(parents=True, exist_ok=True)
        try:
            subprocess.run([ADB, "-s", serial, "pull", "-a", remote_p, str(local_f)], capture_output=True, timeout=300)
            if local_f.is_file():
                done_n += 1
                done_b += local_f.stat().st_size
                st.update(files=done_n, bytes=done_b, pct=min(99, round(100 * done_b / total_new)) if total_new else 100)
        except (OSError, subprocess.SubprocessError):
            pass
    return done_n, done_b


def collect_android(serial: str, case: str, dest: Path, st: dict, acq_mode: str = "combined", app_pkg: str = "", max_steps: int = 40, incremental: bool = False) -> tuple[int, int, Path | None]:
    """Thu thập dữ liệu Android qua ADB (sim.txt, /sdcard + thẻ nhớ, _aqf/).
    Trả (files, bytes, streamed_tar_path_or_None)."""
    sim = sim_props(serial)
    if sim:
        (dest / "sim.txt").write_text("\n".join(f"{k} = {v}" for k, v in sim.items()) + "\n", encoding="utf-8")
    if acq_mode == "agent":
        from . import screen_agent
        st.update(phase="pull", log="Android Agent: đang mở app & cuộn chụp màn hình…")
        if app_pkg:
            screen_agent._worker(serial, case, dest.name, dest, app_pkg, "up", max_steps)
        else:
            screen_agent.crawl_installed_apps(serial, dest, case, dest.name)
        n, sz = tree(dest)
        return n, sz, None
    # Chỉ lấy du -sk để ước lượng %; bỏ find | wc -l để kéo ngay không chờ đếm file
    out = subprocess.run([ADB, "-s", serial, "shell", "du -sk /sdcard/ 2>/dev/null"],
                         capture_output=True, text=True, timeout=120).stdout.split()
    total = int(out[0]) << 10 if out and out[0].isdigit() else 0
    st.update(phase="pull", total_bytes=total, total_files=0, log="Đang kéo dữ liệu…")
    base_n, base_s = tree(dest)  # kéo lại vào thư mục có sẵn file: chỉ tính phần mới
    log = DATA / f"pull-{serial}.log"
    n = s = 0
    aqf_err: list = []

    def aqf():  # thu thập hệ thống (getprop/dumpsys/bugreport/contacts/sms/apk) song song với pull
        try:
            androidqf_collect(
                serial, dest,
                run_root=(acq_mode in ("combined", "logical", "filesystem")),
                run_agent=(not incremental and acq_mode in ("combined", "logical")),
                run_backup=(not incremental and acq_mode in ("combined", "logical", "backup")),
            )
        except Exception as e:  # noqa: BLE001 - thu thập phụ không được làm hỏng luồng chính
            aqf_err.append(str(e)[:120])

    aqf_t = threading.Thread(target=aqf, daemon=True)
    aqf_t.start()

    # Kéo dữ liệu trước (hỗ trợ resume & xem trực tiếp); đóng gói .tar tách thành bước riêng
    arc_path = None
    streamed = None
    raw_arc = arc_tf = None
    try:
        streamed = _pull_incremental_android(serial, dest, st) if incremental else None
        if streamed is None:
            streamed = tar_stream(serial, dest, st, total, None)
        if streamed is None:
            arc_tf.close(); arc_tf = None
            raw_arc.close(); raw_arc = None
            pass
    except Exception:
        if arc_tf:
            try: arc_tf.close()
            except Exception: pass
        if raw_arc:
            try: raw_arc.close()
            except Exception: pass
        pass
        arc_tf = raw_arc = None
        streamed = None

    if streamed is not None:
        n, s = streamed
        last = f"Stream tar hoàn tất ({n:,} tệp)"
    else:
        todo, running, rcs = _pull_units(serial, dest), [], []
        with log.open("w") as lf:  # ghi ra file, không dùng pipe: nhiều dòng lỗi quyền có thể làm đầy pipe và treo adb
            while todo or running:
                while todo and len(running) < PULL_STREAMS:
                    remote, local = todo.pop(0)
                    local.mkdir(parents=True, exist_ok=True)
                    running.append(subprocess.Popen([ADB, "-s", serial, "pull", "-a", remote, str(local)],
                                                    stdout=lf, stderr=subprocess.STDOUT))
                time.sleep(2)
                rcs += [p.returncode for p in running if p.poll() is not None]
                running = [p for p in running if p.returncode is None]
                n, s = (x - b for x, b in zip(tree(dest), (base_n, base_s)))
                # du tính theo block nên lệch chút với kích thước thật: giữ 99% tới khi adb xong
                st.update(files=n, bytes=s, pct=min(99, round(100 * s / total)) if total else 0)
        n, s = (x - b for x, b in zip(tree(dest), (base_n, base_s)))
        last = (log.read_text(errors="replace").strip().splitlines() or [""])[-1][:200]
        if any(rcs) and not n:  # mã lỗi khác 0 cũng xảy ra khi chỉ vài file bị chặn quyền: chỉ báo lỗi khi không kéo được gì
            raise RuntimeError(last or "adb pull lỗi")

    # rút cáp giữa chừng: adb lỗi nhưng đã kéo được một phần -> không đóng gói image thiếu như image đủ
    if subprocess.run([ADB, "-s", serial, "get-state"], capture_output=True, text=True, timeout=15).stdout.strip() != "device":
        if arc_tf:
            try: arc_tf.close()
            except Exception: pass
        if raw_arc:
            try: raw_arc.close()
            except Exception: pass
        pass
        raise RuntimeError("Mất kết nối với điện thoại giữa chừng (rút cáp?): cắm lại rồi đóng image lại")

    if aqf_t.is_alive():
        st.update(phase="pull", pct=100, log="Kéo xong; đang chờ thu thập dữ liệu hệ thống…")
        aqf_t.join(timeout=900)
    if aqf_err:
        st.update(log=f"Kéo xong; thu thập hệ thống bỏ qua: {aqf_err[0]}")
    n, s = (x - b for x, b in zip(tree(dest), (base_n, base_s)))  # tính cả _aqf
    st.update(files=n, bytes=s, pct=100, log=last)

    if arc_tf is not None and raw_arc is not None:
        # Ghi nốt sim.txt và _aqf vào gói .tar đang mở (không phải đọc lại hàng chục GB từ dest/sdcard)
        for extra in [dest / "sim.txt", *sorted((dest / "_aqf").rglob("*") if (dest / "_aqf").is_dir() else [])]:
            if extra.is_file():
                rel = str(extra.relative_to(dest)).replace("\\", "/")
                arc_tf.add(str(extra), arcname=rel, recursive=False)
        arc_tf.close()
        raw_arc.close()
        return n, s, arc_path

    return n, s, None
