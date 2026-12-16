"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Copy, Download, Star, StickyNote, Tag, X, MousePointerClick } from "lucide-react";
import { api, CASE_STATUS, CATEGORY_LABEL, ROLE_LABEL, deviceLabel, fmtBytes, fmtTime, type FileRow } from "./api";
import { useFx } from "./context";
import { CAT_COLOR, ErrorBox, IconBtn, StatusBadge } from "./ui";
import { ImageInfo } from "./ImageInfo";
import { DocInfo } from "./DocInfo";
import { MediaInfo } from "./MediaInfo";
import { TableInfo } from "./TableInfo";
import { AddToReport } from "./AddToReport";

// Tái dùng trình xem PDF của VAULT (pdf.js, khổ A4). Tải động: chỉ khi mở PDF.
const PdfCanvas = dynamic(() => import("@/features/veronica/components/FileViewer").then((m) => m.PdfCanvas), {
  ssr: false,
  loading: () => <p className="setting-hint">Đang tải trình xem PDF…</p>,
});

type FileDetail = {
  file: FileRow & { fs_times: Record<string, string | null> };
  myRole: string;
  source: { id: string; code: string; name: string; device_type: string; extraction_tool: string } | null;
  parent: { id: string; path: string } | null;
  duplicates: { id: string; path: string }[];
  jobs: { step: string; status: string; attempts: number; last_error: string | null; finished_at: string | null }[];
  childCount: number;
};
type Note = { id: string; body: string; created_by: string; created_at: string };
type TagRow = { id: string; name: string };

const STEP: Record<string, string> = { identify: "Nhận dạng", extract: "Giải nén", import: "Nạp", media: "Ảnh: EXIF, thu nhỏ", faces: "Khuôn mặt", caption: "AI mô tả + đọc chữ", doctext: "Trích chữ tài liệu", docsum: "AI tóm tắt", audio: "Phiên âm", video: "Video: khung hình", vcaption: "AI mô tả khung hình", vfaces: "Khuôn mặt trong video", sqlite: "Đọc CSDL SQLite", email: "Đọc email" };
const JOB: Record<string, string> = { done: "xong", error: "lỗi", queued: "đang chờ", running: "đang chạy", paused: "tạm dừng", skipped: "bỏ qua", cancelled: "đã huỷ" };
const TIME_LABEL: Record<string, string> = {
  modified_in_archive: "Sửa đổi (ghi trong gói nén)",
  inbox_mtime: "Sửa đổi (bản chép trên máy chủ)",
  inbox_ctime: "Thay đổi (bản chép trên máy chủ)",
};

export function DetailPanel() {
  const fx = useFx();
  if (fx.selection?.kind === "file")
    return <FileDetailView key={`${fx.selection.id}:${fx.selection.page ?? ""}:${fx.selection.time ?? ""}`} id={fx.selection.id} page={fx.selection.page} highlight={fx.selection.highlight} time={fx.selection.time} />;
  if (!fx.current) return <p className="setting-hint fx-pad">Chọn hồ sơ để bắt đầu.</p>;
  return (
    <div className="fx-detail">
      <div className="fx-detail-kicker">
        <span className="mono fx-dossier-code">{fx.current.code}</span>
        <span className="fx-badge">{ROLE_LABEL[fx.current.my_role] ?? fx.current.my_role}</span>
      </div>
      <h3 className="fx-detail-title">{fx.current.name}</h3>
      <p className="fx-desc">{fx.current.description || <span className="fx-muted">Không có mô tả.</span>}</p>
      <dl className="fx-dl">
        <dt>Đơn vị</dt>
        <dd>{fx.current.unit || "—"}</dd>
        <dt>Trạng thái</dt>
        <dd>{CASE_STATUS[fx.current.status] ?? fx.current.status}</dd>
        <dt>Ngày tạo</dt>
        <dd>{fmtTime(fx.current.created_at)}</dd>
        <dt>Hạn lưu giữ</dt>
        <dd>{fx.current.retention_until?.slice(0, 10) ?? "chưa đặt"}</dd>
        <dt>Nguồn · tệp</dt>
        <dd>
          {fx.current.source_count.toLocaleString("vi-VN")} nguồn · {fx.current.file_count.toLocaleString("vi-VN")} tệp · {fmtBytes(fx.current.size_bytes)}
        </dd>
      </dl>
      <Notes key={fx.current.id} targetKind="case" targetId={fx.current.id} canWrite={fx.current.my_role !== "viewer"} />
      <p className="fx-detail-empty">
        <MousePointerClick size={16} aria-hidden /> Chọn một mục để xem chi tiết
      </p>
    </div>
  );
}

function FileDetailView({ id, page, highlight, time }: { id: string; page?: number; highlight?: string; time?: number }) {
  const fx = useFx();
  const [d, setD] = useState<FileDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [marked, setMarked] = useState(false);
  const [tags, setTags] = useState<TagRow[]>([]);
  const [newTag, setNewTag] = useState("");
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      const [r, b, t] = await Promise.all([
        api<FileDetail>(`/files/${id}`),
        api<{ bookmarks: unknown[] }>(`/cases/${fx.caseId}/bookmarks?targetKind=file&targetId=${id}`),
        api<{ tags: TagRow[] }>(`/cases/${fx.caseId}/tags?targetKind=file&targetId=${id}`),
      ]);
      setD(r);
      setMarked(b.bookmarks.length > 0);
      setTags(t.tags);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [id, fx.caseId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- setState chỉ chạy sau await
    void load();
  }, [load]);

  if (err) return <ErrorBox error={err} />;
  if (!d) return <p className="setting-hint fx-pad">Đang tải…</p>;
  const f = d.file;
  const canWrite = d.myRole !== "viewer";
  const url = `/api/cds/forensic/files/${f.id}/content`;

  const toggleMark = async () => {
    try {
      if (marked) await api(`/cases/${fx.caseId}/bookmarks?targetKind=file&targetId=${f.id}`, { method: "DELETE" });
      else await api(`/cases/${fx.caseId}/bookmarks`, { method: "POST", json: { targetKind: "file", targetId: f.id } });
      setMarked(!marked);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const addTag = async () => {
    if (!newTag.trim()) return;
    try {
      await api(`/cases/${fx.caseId}/tags`, { method: "POST", json: { name: newTag.trim(), targetKind: "file", targetId: f.id } });
      setNewTag("");
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const rmTag = async (t: TagRow) => {
    await api(`/cases/${fx.caseId}/tags?tagId=${t.id}&targetKind=file&targetId=${f.id}`, { method: "DELETE" }).catch(() => {});
    await load();
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(f.sha256);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* bỏ qua */
    }
  };

  return (
    <div className="fx-detail">
      <div className="fx-detail-head">
        <div className="fx-detail-kicker">
          <span className="fx-ledger-dot" style={{ background: CAT_COLOR[f.category ?? "unknown"] ?? CAT_COLOR.other }} aria-hidden />
          <span className="fx-muted">{CATEGORY_LABEL[f.category ?? "unknown"]}</span>
          <StatusBadge status={f.status} />
        </div>
        <button type="button" className="setting-btn fx-icon-btn" onClick={() => fx.select(null)} aria-label="Đóng chi tiết" title="Đóng (quay về thông tin hồ sơ)">
          <X size={14} aria-hidden />
        </button>
      </div>
      <h3 className="fx-detail-title" title={f.path}>
        {f.name}
      </h3>
      {canWrite && (
        <div className="fx-igroup fx-detail-acts">
          <IconBtn icon={<Star size={15} aria-hidden fill={marked ? "currentColor" : "none"} />} label={marked ? "Đã đánh dấu quan trọng — bấm để bỏ" : "Đánh dấu quan trọng"} pressed={marked} onClick={toggleMark} />
          <IconBtn icon={<Download size={15} aria-hidden />} label="Tải bản sao" href={`${url}?download=1`} download />
          <AddToReport iconOnly block={{ type: "file", file_id: f.id, ...(page ? { page } : {}), ...(time !== undefined ? { time } : {}) }} />
        </div>
      )}

      {f.category === "audio" || f.category === "video" ? (
        <MediaInfo fileId={f.id} url={url} name={f.name} time={time} kind={f.category} />
      ) : <Preview f={f} url={url} page={page} highlight={highlight} />}
      {f.category === "image" && <ImageInfo fileId={f.id} />}
      {(f.category === "database" || f.category === "email" || /\.(csv|tsv|json)$/i.test(f.name)) && <TableInfo fileId={f.id} />}
      {(f.category === "document" || f.category === "text") && <DocInfo fileId={f.id} page={page} highlight={highlight} mime={f.mime} />}

      <dl className="fx-dl">
        <dt>Loại</dt>
        <dd>
          {CATEGORY_LABEL[f.category ?? "unknown"]} <span className="fx-muted">{f.mime}</span>
        </dd>
        <dt>Dung lượng</dt>
        <dd>
          {fmtBytes(f.size_bytes)} <span className="fx-muted">({Number(f.size_bytes).toLocaleString("vi-VN")} byte)</span>
        </dd>
        <dt>SHA-256</dt>
        <dd className="mono fx-hash">
          {f.sha256}
          <button type="button" className="fx-link" onClick={copy} aria-label="Sao chép SHA-256">
            <Copy size={12} aria-hidden /> {copied ? "Đã chép" : "Chép"}
          </button>
        </dd>
        <dt>Đường dẫn gốc</dt>
        <dd className="mono fx-break">{f.path}</dd>
        <dt>Nguồn dữ liệu</dt>
        <dd>{d.source ? `${d.source.code} · ${d.source.name} (${deviceLabel(d.source.device_type)})` : "—"}</dd>
        {d.parent && (
          <>
            <dt>Giải nén từ</dt>
            <dd>
              <button type="button" className="fx-link fx-break" onClick={() => fx.select({ kind: "file", id: d.parent!.id })}>
                {d.parent.path}
              </button>
            </dd>
          </>
        )}
        {d.childCount > 0 && (
          <>
            <dt>Chứa</dt>
            <dd>{d.childCount.toLocaleString("vi-VN")} tệp (giải nén)</dd>
          </>
        )}
        {Object.entries(f.fs_times ?? {})
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <TimeRow key={k} k={k} v={v as string} />
          ))}
        <dt>Tiếp nhận</dt>
        <dd>{fmtTime(f.created_at)}</dd>
        <dt>Đã xoá trên thiết bị</dt>
        <dd>{f.is_deleted === null ? "Dữ liệu đầu vào không có thông tin" : f.is_deleted ? "Có" : "Không"}</dd>
      </dl>
      {f.warnings.length > 0 && (
        <div className="fx-banner fx-banner--warn">
          {f.warnings.map((w, i) => (
            <div key={i} className="fx-warn-line">
              <AlertTriangle size={13} aria-hidden /> {w}
            </div>
          ))}
        </div>
      )}
      {d.duplicates.length > 0 && (
        <>
          <h4 className="fx-h4 fx-sec">Bản trùng nội dung (cùng SHA-256)</h4>
          <ul className="fx-list fx-list--tight">
            {d.duplicates.map((x) => (
              <li key={x.id}>
                <button type="button" className="fx-link fx-break" onClick={() => fx.select({ kind: "file", id: x.id })} title={x.path}>
                  {x.path}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <h4 className="fx-h4 fx-sec">Các bước đã xử lý</h4>
      <ul className="fx-list fx-list--tight">
        {d.jobs.map((j, i) => (
          <li key={i} className="fx-list-row">
            <span>{STEP[j.step] ?? j.step}</span>
            <span className={j.status === "error" ? "fx-text-red" : "fx-muted"} title={j.last_error ?? ""}>
              {JOB[j.status] ?? j.status}
              {j.finished_at ? ` · ${fmtTime(j.finished_at)}` : ""}
            </span>
          </li>
        ))}
      </ul>

      <h4 className="fx-h4 fx-sec">
        <Tag size={13} aria-hidden /> Tag
      </h4>
      <div className="fx-chips">
        {tags.map((t) => (
          <span key={t.id} className="fx-chip">
            {t.name}
            {canWrite && (
              <button type="button" className="fx-chip-x" onClick={() => rmTag(t)} aria-label={`Gỡ tag ${t.name}`}>
                ×
              </button>
            )}
          </span>
        ))}
        {canWrite && (
          <form
            className="fx-tag-form"
            onSubmit={(e) => {
              e.preventDefault();
              void addTag();
            }}
          >
            <input className="setting-input" placeholder="Thêm tag…" aria-label="Thêm tag" value={newTag} maxLength={60} onChange={(e) => setNewTag(e.target.value)} />
          </form>
        )}
      </div>
      <Notes targetKind="file" targetId={f.id} canWrite={canWrite} />
    </div>
  );
}

function TimeRow({ k, v }: { k: string; v: string }) {
  return (
    <>
      <dt>{TIME_LABEL[k] ?? k}</dt>
      <dd title={`Giá trị gốc: ${v}`}>{fmtTime(v)}</dd>
    </>
  );
}

function Preview({ f, url, page, highlight }: { f: FileRow; url: string; page?: number; highlight?: string }) {
  const [text, setText] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  const isText = f.category === "text" && Number(f.size_bytes) > 0;
  useEffect(() => {
    if (!isText) return;
    let alive = true;
    void (async () => {
      try {
        const r = await fetch(url, { headers: { Range: "bytes=0-65535" } });
        const buf = await r.arrayBuffer();
        if (alive) setText(new TextDecoder("utf-8", { fatal: false }).decode(buf));
      } catch {
        if (alive) setText("(không đọc được nội dung)");
      }
    })();
    return () => {
      alive = false;
    };
  }, [url, isText]);

  const mime = f.mime ?? "";
  if (/^image\/(jpeg|png|gif|webp|bmp)$/.test(mime)) {
    if (broken) return <p className="setting-hint fx-preview-na">Trình duyệt không hiển thị được ảnh này (tệp hỏng hoặc không đúng chuẩn). Dữ liệu gốc vẫn được giữ nguyên.</p>;
    // eslint-disable-next-line @next/next/no-img-element -- ảnh dữ liệu gốc, không qua tối ưu ảnh
    return <img className="fx-preview-img" src={url} alt={`Xem trước ${f.name}`} onError={() => setBroken(true)} />;
  }
  if (/^video\/(mp4|webm|quicktime)$/.test(mime)) return <video className="fx-preview-media" src={url} controls preload="metadata" />;
  if (/^audio\/(mpeg|mp4|wav|ogg|webm|flac)$/.test(mime)) return <audio className="fx-preview-audio" src={url} controls preload="metadata" />;
  if (mime === "application/pdf")
    return (
      <div className="fx-preview-pdf">
        <PdfCanvas url={url} initialPage={page} highlightPage={page} highlightText={highlight} />
      </div>
    );
  if (isText)
    return (
      <pre className="fx-preview-text" aria-label="Nội dung văn bản (64KB đầu)">
        {text ?? "Đang tải…"}
      </pre>
    );
  return (
    <p className="setting-hint fx-preview-na">
      Chưa hỗ trợ xem trước định dạng này ({mime || "không rõ"}). Có thể tải bản sao nếu được cấp quyền.
    </p>
  );
}

function Notes({ targetKind, targetId, canWrite }: { targetKind: string; targetId: string; canWrite: boolean }) {
  const fx = useFx();
  const [notes, setNotes] = useState<Note[]>([]);
  const [body, setBody] = useState("");
  const load = useCallback(async () => {
    try {
      setNotes((await api<{ notes: Note[] }>(`/cases/${fx.caseId}/notes?targetKind=${targetKind}&targetId=${targetId}`)).notes);
    } catch {
      setNotes([]);
    }
  }, [fx.caseId, targetKind, targetId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- setState chỉ chạy sau await
    void load();
  }, [load]);
  const add = async () => {
    if (!body.trim()) return;
    await api(`/cases/${fx.caseId}/notes`, { method: "POST", json: { body, targetKind, targetId } });
    setBody("");
    await load();
  };
  const rm = async (id: string) => {
    await api(`/cases/${fx.caseId}/notes?id=${id}`, { method: "DELETE" }).catch(() => {});
    await load();
  };
  return (
    <div className="fx-notes">
      <h4 className="fx-h4">
        <StickyNote size={13} aria-hidden /> Ghi chú phân tích
      </h4>
      {notes.map((n) => (
        <div key={n.id} className="fx-note">
          <p>{n.body}</p>
          <div className="fx-muted">
            {fmtTime(n.created_at)}
            {n.created_by === fx.me?.id && canWrite && (
              <button type="button" className="fx-link" onClick={() => rm(n.id)}>
                Xoá
              </button>
            )}
          </div>
        </div>
      ))}
      {canWrite && (
        <form
          className="fx-note-form"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <textarea
            className="setting-input fx-textarea"
            placeholder="Viết ghi chú… (Ctrl+Enter để lưu)"
            aria-label="Ghi chú mới"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void add();
              }
            }}
          />
          {body.trim() && (
            <div className="fx-actions">
              <button type="button" className="setting-btn" onClick={() => setBody("")}>
                Huỷ
              </button>
              <button type="submit" className="setting-btn setting-btn--primary">
                Lưu ghi chú
              </button>
            </div>
          )}
        </form>
      )}
    </div>
  );
}
