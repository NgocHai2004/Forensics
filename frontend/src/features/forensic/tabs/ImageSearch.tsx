"use client";

/**
 * TÌM BẰNG HÌNH ẢNH (kiểu Google Lens) cho tab Tìm kiếm.
 *  - Ảnh tải lên / kéo thả / dán (Ctrl+V): thu nhỏ ≤ 1024px JPEG trên trình duyệt rồi POST photos/search (ảnh KHÔNG lưu).
 *  - Ảnh có sẵn trong hồ sơ ("Tìm ảnh giống" ở trình xem): GET photos/search?like=<fileId>.
 * Kết quả = ảnh trong hồ sơ giống nhất theo vector SigLIP2, hiện dạng lưới kèm % độ giống.
 */
import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { Camera, ImagePlus, Loader2, Upload, X } from "lucide-react";
import { api, fmtNum, type PhotoSearchRes } from "../api";
import { Gallery, type MediaLite } from "./BrowseAll";


type Query = { preview: string; name: string; fileId?: string };
export type ImageSearchState = {
  q: Query | null;
  res: PhotoSearchRes | null;
  busy: boolean;
  err: string | null;
};

const MAX_SIDE = 1024;
const ACCEPT = "image/jpeg,image/png,image/webp,image/gif,image/bmp,image/avif";

/** Ảnh bất kỳ trình duyệt đọc được → JPEG ≤ 1024px (gửi nhẹ, bỏ EXIF/GPS của ảnh mẫu). */
async function toJpeg(file: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) throw new Error("Trình duyệt không đọc được ảnh này (VD: HEIC) — hãy dùng ảnh JPG / PNG / WebP");
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * k));
  const h = Math.max(1, Math.round(bmp.height * k));
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext("2d");
  if (!ctx) throw new Error("Không xử lý được ảnh");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const out = await new Promise<Blob | null>((r) => cv.toBlob(r, "image/jpeg", 0.9));
  if (!out) throw new Error("Không xử lý được ảnh");
  return out;
}

export function useImageSearch(caseId: string | null | undefined, sourceFilter: string | null | undefined) {
  const [st, setSt] = useState<ImageSearchState>({ q: null, res: null, busy: false, err: null });
  const seq = useRef(0);
  const previewUrl = useRef<string | null>(null);
  const setPreview = (u: string | null) => {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = u;
  };
  useEffect(() => () => setPreview(null), []);

  const qs = useCallback(() => {
    const u = new URLSearchParams({ limit: "120" });
    if (sourceFilter) u.set("sourceId", sourceFilter);
    return u;
  }, [sourceFilter]);

  const byFile = useCallback(
    async (file: Blob, name = "Ảnh tải lên") => {
      const my = ++seq.current;
      let jpeg: Blob;
      try {
        jpeg = await toJpeg(file);
      } catch (e) {
        setSt({ q: null, res: null, busy: false, err: (e as Error).message });
        return;
      }
      const url = URL.createObjectURL(jpeg);
      setPreview(url);
      setSt({ q: { preview: url, name }, res: null, busy: true, err: null });
      try {
        // Chưa chọn vụ án (Tất cả dự án) → tìm trong mọi vụ án được xem.
        const res = await api<PhotoSearchRes>(`${caseId ? `/cases/${caseId}` : ""}/photos/search?${qs()}`, { method: "POST", headers: { "content-type": "image/jpeg" }, body: jpeg });
        if (my === seq.current) setSt((s) => ({ ...s, res, busy: false }));
      } catch (e) {
        if (my === seq.current) setSt((s) => ({ ...s, busy: false, err: (e as Error).message }));
      }
    },
    [caseId, qs]
  );

  const byFileId = useCallback(
    async (fileId: string, name: string) => {
      const my = ++seq.current;
      setPreview(null);
      setSt({ q: { preview: `/api/cds/forensic/files/${fileId}/media?thumb=1`, name, fileId }, res: null, busy: true, err: null });
      try {
        const u = qs();
        u.set("like", fileId);
        u.set("stickers", "1");
        const res = await api<PhotoSearchRes>(`${caseId ? `/cases/${caseId}` : ""}/photos/search?${u}`);
        if (my === seq.current) setSt((s) => ({ ...s, res, busy: false }));
      } catch (e) {
        if (my === seq.current) setSt((s) => ({ ...s, busy: false, err: (e as Error).message }));
      }
    },
    [caseId, qs]
  );

  const clear = useCallback(() => {
    seq.current++;
    setPreview(null);
    setSt({ q: null, res: null, busy: false, err: null });
  }, []);

  return { st, byFile, byFileId, clear };
}

/** Ảnh đầu tiên trong clipboard / kéo thả (bỏ qua chữ). */
export function imageFrom(items: DataTransferItemList | null | undefined, files?: FileList | null): File | null {
  for (const f of Array.from(files ?? [])) if (f.type.startsWith("image/")) return f;
  for (const it of Array.from(items ?? [])) if (it.kind === "file" && it.type.startsWith("image/")) return it.getAsFile();
  return null;
}

/** Khung chọn / thả / dán ảnh (mở từ nút máy ảnh trong ô tìm). */
export function ImageSearchPanel({ onPick, onClose }: { onPick: (f: File) => void; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const paste = (e: ClipboardEvent) => {
      const f = imageFrom(e.clipboardData?.items, e.clipboardData?.files);
      if (f) {
        e.preventDefault();
        onPick(f);
      }
    };
    const outside = (e: MouseEvent) => {
      const t = e.target as Node;
      if (box.current && !box.current.contains(t) && !(t instanceof Element && t.closest(".fx-isx-cam"))) onClose();
    };
    window.addEventListener("keydown", key);
    window.addEventListener("paste", paste);
    window.addEventListener("mousedown", outside);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("paste", paste);
      window.removeEventListener("mousedown", outside);
    };
  }, [onClose, onPick]);
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const f = imageFrom(e.dataTransfer.items, e.dataTransfer.files);
    if (f) onPick(f);
  };
  return (
    <div className="fx-isx-panel" ref={box} role="dialog" aria-label="Tìm bằng hình ảnh">
      <div className="fx-isx-panel-h">
        <span>
          <Camera size={15} aria-hidden /> Tìm bằng hình ảnh
        </span>
        <button type="button" className="fx-isx-x" aria-label="Đóng" onClick={onClose}>
          <X size={15} aria-hidden />
        </button>
      </div>
      <div
        className={`fx-isx-drop ${over ? "is-over" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
      >
        <ImagePlus size={30} aria-hidden />
        <p>
          Kéo thả ảnh vào đây hoặc <b>dán ảnh (Ctrl + V)</b>
        </p>
        <button type="button" className="setting-btn setting-btn--primary fx-btn-sm" onClick={() => input.current?.click()}>
          <Upload size={13} aria-hidden /> Chọn ảnh từ máy
        </button>
        <input
          ref={input}
          type="file"
          accept={ACCEPT}
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) onPick(f);
          }}
        />
      </div>
      <p className="fx-isx-note">Tìm các ảnh trong hồ sơ trông giống ảnh mẫu (cùng người, đồ vật, cảnh, giấy tờ…). Ảnh mẫu không được lưu lại.</p>
    </div>
  );
}

/** Ngưỡng độ giống ảnh↔ảnh (cos SigLIP2): dưới mức này là ảnh không liên quan (đo trên hồ sơ demo: ảnh khác hẳn ~0,35). */
const MIN_SIM = 0.5;
/** Từ mức này coi là gần như trùng khớp (cùng cảnh / bản sao / chỉnh sửa nhẹ). */
const DUP_SIM = 0.9;

const simOf = (detail: string | undefined) => {
  const m = /tương đồng\s*([\d.,]+)/.exec(detail ?? "");
  if (!m) return null;
  const v = Number(m[1].replace(",", "."));
  return Number.isFinite(v) ? v : null;
};

/** Khối kết quả tìm bằng hình ảnh: ảnh mẫu + lưới ảnh giống (có % giống). */
export function ImageResults({ st, onClear, onRetry }: { st: ImageSearchState; onClear: () => void; onRetry: () => void }) {
  if (!st.q && !st.err) return null;
  const q = st.q;
  const scored = (st.res?.items ?? []).map((it) => {
    const vis = it.reasons.find((r) => r.kind === "visual")?.detail;
    const cos = simOf(vis);
    const m: MediaLite = {
      id: it.file_id,
      name: it.name,
      path: it.path,
      category: "image",
      source_id: it.source_id,
      case_id: it.case_id,
      taken_at: it.taken_at,
      note: vis,
      badge: cos !== null ? `${Math.round(Math.max(0, Math.min(1, cos)) * 100)}%` : undefined,
    };
    return { m, cos: cos ?? 0 };
  });
  const items = scored.filter((x) => x.cos >= MIN_SIM);
  const dup = items.filter((x) => x.cos >= DUP_SIM).map((x) => x.m);
  const near = items.filter((x) => x.cos < DUP_SIM).map((x) => x.m);
  return (
    <section className="fx-isx-res" aria-label="Kết quả tìm bằng hình ảnh">
      <header className="fx-isx-res-h">
        {q && (
          // eslint-disable-next-line @next/next/no-img-element -- ảnh mẫu (blob cục bộ hoặc ảnh thu nhỏ)
          <img className="fx-isx-q" src={q.preview} alt="Ảnh mẫu" />
        )}
        <div className="fx-isx-res-t">
          <b>Ảnh giống trong hồ sơ</b>
          <span className="fx-muted">
            {q ? (q.fileId ? `Theo ảnh: ${q.name}` : "Theo ảnh tải lên") : "Tìm bằng hình ảnh"}
            {st.res && ` · ${fmtNum(items.length)} kết quả · ${st.res.tookMs >= 1000 ? `${(st.res.tookMs / 1000).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} giây` : `${fmtNum(st.res.tookMs)} ms`}`}
          </span>
        </div>
        <button type="button" className="setting-btn fx-btn-sm" onClick={onClear}>
          <X size={13} aria-hidden /> Bỏ ảnh
        </button>
      </header>
      {st.busy ? (
        <p className="fx-muted fx-sx-all-note">
          <Loader2 size={14} className="vv-spin" aria-hidden /> Đang phân tích ảnh và so khớp…
        </p>
      ) : st.err ? (
        <p className="fx-sx-all-note fx-text-red">
          {st.err}{" "}
          <button type="button" className="fx-sx-reset" onClick={onRetry}>
            Chọn ảnh khác
          </button>
        </p>
      ) : !items.length ? (
        <p className="fx-muted fx-sx-all-note">Không thấy ảnh nào đủ giống trong hồ sơ.</p>
      ) : (
        <>
          {dup.length > 0 && (
            <div className="fx-isx-grp">
              <h4 className="fx-isx-grp-h">
                Gần như trùng khớp <span>{fmtNum(dup.length)}</span>
              </h4>
              <Gallery items={dup} />
            </div>
          )}
          {near.length > 0 && (
            <div className="fx-isx-grp">
              <h4 className="fx-isx-grp-h">
                Ảnh tương tự <span>{fmtNum(near.length)}</span>
              </h4>
              <Gallery items={near} />
            </div>
          )}
        </>
      )}
    </section>
  );
}
