/**
 * Upload resumable cho Forensic: mỗi tệp một phiên, gửi khúc 64MB kèm Upload-Offset.
 * Mất mạng → thử lại có backoff; lệch offset (409) → nhảy tới offset server đang có.
 * F5: lượt nạp dở lưu trong localStorage; người dùng kéo lại ĐÚNG các tệp → server
 * trả lại phiên cũ + offset → chỉ gửi phần còn thiếu.
 */
import { api, ApiError } from "./api";

export const CHUNK_BYTES = 64 * 1024 * 1024;
const CONCURRENCY = 2;
const MAX_TRIES = 6;

export type PickedFile = { file: File; relPath: string };
export type UpState = "wait" | "up" | "done" | "err";
export type UpItem = PickedFile & { sent: number; state: UpState; error?: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function uploadAll(
  ingestId: string,
  items: UpItem[],
  onProgress: () => void,
  signal: AbortSignal
): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (!signal.aborted) {
      const it = items[next++];
      if (!it) return;
      try {
        await uploadOne(ingestId, it, onProgress, signal);
      } catch (e) {
        it.state = "err";
        it.error = (e as Error).message;
        onProgress();
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
}

async function uploadOne(ingestId: string, it: UpItem, onProgress: () => void, signal: AbortSignal) {
  if (it.state === "done") return;
  it.state = "up";
  onProgress();
  const open = await api<{ id: string | null; offset: number; alreadyDone?: boolean }>("/uploads", {
    method: "POST",
    json: { ingestId, relPath: it.relPath, size: it.file.size },
  });
  if (open.alreadyDone || !open.id) {
    it.sent = it.file.size;
    it.state = "done";
    onProgress();
    return;
  }
  let off = open.offset;
  it.sent = off;
  onProgress();
  let tries = 0;
  do {
    if (signal.aborted) throw new Error("Đã dừng");
    const end = Math.min(off + CHUNK_BYTES, it.file.size);
    try {
      const r = await fetch(`/api/cds/forensic/uploads/${open.id}`, {
        method: "PATCH",
        headers: { "Upload-Offset": String(off), "Content-Type": "application/octet-stream" },
        body: it.file.slice(off, end),
        signal,
      });
      const j = (await r.json().catch(() => ({}))) as { offset?: number; error?: string };
      if (r.status === 409 && typeof j.offset === "number") {
        off = j.offset; // server đã có nhiều/ít hơn → theo server
      } else if (!r.ok) {
        throw new ApiError(j.error || `Lỗi ${r.status}`, r.status, j);
      } else {
        off = j.offset ?? end;
        tries = 0;
      }
    } catch (e) {
      if (signal.aborted) throw e;
      if (e instanceof ApiError && e.status < 500) throw e;
      if (++tries > MAX_TRIES) throw new Error("Mất kết nối quá nhiều lần — bấm Bắt đầu nạp để gửi tiếp");
      await sleep(Math.min(30_000, 1000 * 2 ** tries));
      // Hỏi lại offset thật trước khi gửi tiếp.
      const s = await api<{ offset: number }>(`/uploads/${open.id}`).catch(() => null);
      if (s) off = s.offset;
    }
    it.sent = off;
    onProgress();
  } while (off < it.file.size);
  it.state = "done";
  onProgress();
}

/** Đọc tệp + thư mục được kéo thả (giữ đường dẫn tương đối). */
export async function filesFromDrop(dt: DataTransfer): Promise<PickedFile[]> {
  const out: PickedFile[] = [];
  const entries: FileSystemEntry[] = [];
  for (const item of Array.from(dt.items)) {
    const e = item.webkitGetAsEntry?.();
    if (e) entries.push(e);
  }
  if (!entries.length) {
    return Array.from(dt.files).map((f) => ({ file: f, relPath: f.name }));
  }
  const walk = async (e: FileSystemEntry, prefix: string): Promise<void> => {
    if (e.isFile) {
      const f = await new Promise<File>((res, rej) => (e as FileSystemFileEntry).file(res, rej));
      out.push({ file: f, relPath: prefix + e.name });
    } else if (e.isDirectory) {
      const reader = (e as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const c of batch) await walk(c, `${prefix}${e.name}/`);
      }
    }
  };
  for (const e of entries) await walk(e, "");
  return out;
}

export function filesFromInput(list: FileList | null): PickedFile[] {
  return Array.from(list ?? []).map((f) => ({
    file: f,
    relPath: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name,
  }));
}

/* Lượt nạp dở theo nguồn — sống qua F5. */
type Pending = { ingestId: string; count: number; bytes: number; at: string };
const key = (sourceId: string) => `cds:fx:pending:${sourceId}`;
export function getPending(sourceId: string): Pending | null {
  try {
    const v = localStorage.getItem(key(sourceId));
    return v ? (JSON.parse(v) as Pending) : null;
  } catch {
    return null;
  }
}
export function setPending(sourceId: string, p: Pending | null) {
  try {
    if (p) localStorage.setItem(key(sourceId), JSON.stringify(p));
    else localStorage.removeItem(key(sourceId));
  } catch {
    /* bỏ qua: chế độ riêng tư */
  }
}
