"""Khung chat Claude: một tiến trình Claude Code không giao diện (claude -p, stream-json) chạy trong a1/,
dùng mobile-mcp, luật a1/CLAUDE.md và danh sách chặn a1/.claude/settings.json. Sự kiện đổi thành danh sách
`events` đơn giản để trang hỏi định kỳ."""
import atexit
import json
import os
import subprocess
import threading
import time
import uuid
from pathlib import Path
from typing import Callable

CLAUDE = os.environ.get("CLAUDE", "claude")
A1 = Path(__file__).resolve().parent / "a1"
MCP = "mcp__mobile-mcp__mobile_"
# Chỉ tool xem / bấm / vuốt / chụp / mở app; tool bị chặn trong a1/.claude/settings.json vẫn bị chặn
ALLOWED = [MCP + t for t in (
    "list_available_devices", "list_elements_on_screen", "take_screenshot", "save_screenshot",
    "click_on_screen_at_coordinates", "swipe_on_screen", "press_button", "launch_app",
    "get_screen_size", "get_foreground_app", "get_orientation", "list_apps")]
STOP_WAIT = 5  # giây chờ Claude dừng sau lệnh ngắt, quá thì tắt tiến trình
LIMITED = ["--setting-sources", "project", "--tools", "", "--permission-mode", "default", "--allowedTools", *ALLOWED]
# Không giới hạn: mọi tool (lệnh, sửa file, gõ chữ, nhấn giữ…), không hỏi quyền. "local" thay cho "project" để bỏ
# danh sách chặn trong a1/.claude/settings.json; CLAUDE.md vẫn được đọc (đã thử 15/12/2026)
FULL = ["--setting-sources", "local", "--permission-mode", "bypassPermissions"]


def brief(args: dict) -> dict:
    """Tham số tool rút gọn để hiện và ghi nhật ký (Write/Edit có thể mang cả nội dung file)."""
    return {k: (v[:300] + "…" if isinstance(v, str) and len(v) > 300 else v) for k, v in args.items()}


def mcp_id(dev_id: str) -> str:
    ident = dev_id.partition(":")[2]
    return "chưa rõ, gọi mobile_list_available_devices để lấy id" if ident == "wda" else ident


class Chat:
    def __init__(self, on_tool: Callable[[str, str, dict], None], on_saved: Callable[[str, Path], None]):
        self.on_tool, self.on_saved = on_tool, on_saved
        self.events: list[dict] = []
        self.busy = False
        self.full = False  # chế độ của tiến trình đang chạy
        self.turn = 0  # số lượt đã gửi: đồng hồ chờ của lần Dừng chỉ áp cho đúng lượt đó
        self.proc: subprocess.Popen | None = None
        self.ctx: tuple[str, Path] | None = None  # (máy, thư mục phiên) của lần gửi gần nhất
        self.saves: dict[str, str] = {}  # id tool_use -> đường dẫn ảnh đang lưu
        self.lock = threading.Lock()
        atexit.register(self._kill)  # Windows: tiến trình con không tự chết theo lab

    def add(self, kind: str, **kw):
        with self.lock:
            self.events.append({"id": len(self.events) + 1, "kind": kind, **kw})

    def since(self, n: int) -> list[dict]:
        with self.lock:
            return self.events[max(n, 0):]  # id = vị trí + 1

    def send(self, text: str, dev_id: str, sess: Path, full: bool = False) -> None:
        with self.lock:
            if self.busy:
                raise RuntimeError("Claude đang thao tác")
            self.busy = True
            self.turn += 1
        self.add("user", text=text)
        alive = self.proc is not None and self.proc.poll() is None
        if alive and full != self.full:  # đổi chế độ: cờ chỉ đặt được lúc mở tiến trình
            self._kill()
            alive = False
            self.add("mode", full=full)
        msg = text
        if alive and self.ctx != (dev_id, sess):
            msg = f"[Bối cảnh mới: thiết bị {mcp_id(dev_id)}, lưu ảnh vào {sess / 'shots'}]\n{text}"
        self.ctx = (dev_id, sess)
        if not alive:
            try:
                self._start(dev_id, sess, full)
            except OSError as e:
                self.add("error", text=f"Không chạy được Claude Code ({CLAUDE}): {e}")
                self.busy = False
                return
        self._write({"type": "user", "message": {"role": "user", "content": msg}})

    def stop(self) -> None:
        if not self.busy or self.proc is None:
            return
        self._write({"type": "control_request", "request_id": str(uuid.uuid4()), "request": {"subtype": "interrupt"}})
        proc, turn = self.proc, self.turn

        def watchdog():
            time.sleep(STOP_WAIT)
            if self.busy and self.proc is proc and self.turn == turn:
                self._kill()
                self.add("error", text="Claude không dừng kịp, đã tắt — câu sau bắt đầu cuộc trò chuyện mới")
                self.busy = False

        threading.Thread(target=watchdog, daemon=True).start()

    def new(self) -> None:
        self._kill()
        self.busy = False
        self.add("new")

    def _start(self, dev_id: str, sess: Path, full: bool = False):
        # Một dòng, không dấu nháy kép: Windows chuyển tham số qua .cmd (claude giả) sẽ cắt ở chỗ xuống dòng
        prompt = (f"Đang chạy trong khung chat của trang lab. Thiết bị cho mobile-mcp: {mcp_id(dev_id)}. "
                  f"Lưu mọi ảnh bằng mobile_save_screenshot vào thư mục {sess / 'shots'} (đường dẫn tuyệt đối), "
                  "theo cấu trúc thư mục trong CLAUDE.md nhưng thay cho thư mục shots cạnh CLAUDE.md. "
                  "Không chắc chỗ cần bấm thì dừng lại và hỏi người dùng trong chat."
                  + (" Chế độ không giới hạn: người dùng cho phép dùng mọi tool." if full else ""))
        cmd = [CLAUDE, "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
               "--include-partial-messages", "--mcp-config", ".mcp.json", "--strict-mcp-config",
               *(FULL if full else LIMITED), "--append-system-prompt", prompt]
        self.proc = subprocess.Popen(cmd, cwd=A1, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                     text=True, encoding="utf-8", errors="replace", bufsize=1)
        self.full = full
        self.saves.clear()
        threading.Thread(target=self._read, args=(self.proc,), daemon=True).start()

    def _write(self, o: dict):
        try:
            self.proc.stdin.write(json.dumps(o, ensure_ascii=False) + "\n")
            self.proc.stdin.flush()
        except (OSError, ValueError, AttributeError):
            pass  # tiến trình vừa chết: luồng đọc sẽ báo lỗi

    def _read(self, proc: subprocess.Popen):
        for line in proc.stdout:
            try:
                o = json.loads(line)
            except ValueError:
                continue
            try:
                self._event(o)
            except Exception as e:  # noqa: BLE001 - một sự kiện hỏng (ghi nhật ký lỗi…) không được làm chết luồng đọc
                self.add("error", text=f"Lỗi xử lý sự kiện của Claude: {type(e).__name__}: {e}")
        if self.proc is proc:  # chết giữa chừng (không phải do "cuộc trò chuyện mới")
            self.proc = None
            if self.busy:
                err = (proc.stderr.read() or "").strip().splitlines()[-3:]
                self.add("error", text="Claude đã thoát: " + (" | ".join(err) or f"mã {proc.wait()}"))
                self.busy = False

    def _event(self, o: dict):
        t = o.get("type")
        dev_id, sess = self.ctx
        if t == "stream_event":
            d = o.get("event", {}).get("delta", {})
            if d.get("type") == "text_delta" and d.get("text"):
                self.add("text", text=d["text"])
        elif t == "assistant":
            for b in o.get("message", {}).get("content", []):
                if b.get("type") == "tool_use":
                    name, args = b.get("name", "").removeprefix(MCP), b.get("input") or {}
                    if name == "save_screenshot":
                        self.saves[b.get("id")] = args.get("saveTo", "")
                    self.add("tool", name=name, args=brief(args))
                    self.on_tool(dev_id, name, brief(args))
        elif t == "user":
            content = o.get("message", {}).get("content", [])
            for b in content if isinstance(content, list) else []:
                if not isinstance(b, dict) or b.get("type") != "tool_result":
                    continue
                ok = not b.get("is_error")
                self.add("tool_done", ok=ok, **({} if ok else {"error": str(b.get("content"))[:300]}))
                path = self.saves.pop(b.get("tool_use_id"), None)
                if path and ok:
                    p, root = Path(path).resolve(), sess.resolve()
                    inside = p.is_relative_to(root)
                    self.add("saved", file=p.relative_to(root).as_posix() if inside else str(p), ngoai_phien=not inside)
                    if inside and p.is_file():
                        self.on_saved(dev_id, p)
        elif t == "result":
            self.add("done", cost=o.get("total_cost_usd"), secs=round((o.get("duration_ms") or 0) / 1000, 1))
            self.busy = False

    def _kill(self):
        proc, self.proc = self.proc, None
        if proc and proc.poll() is None:
            proc.kill()
