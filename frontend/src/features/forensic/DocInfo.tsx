"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { api, fmtTime } from "./api";
import { AiBox } from "./ui";

const PdfCanvas = dynamic(() => import("@/features/veronica/components/FileViewer").then((m) => m.PdfCanvas), {
  ssr: false,
  loading: () => <p className="setting-hint">Đang tải trình xem PDF…</p>,
});

type Doc = {
  text: { pages: number; chars: number; method: string; scanned: boolean; warnings: string[]; phones: string[]; emails: string[]; at: string } | null;
  summary: {
    content: { tom_tat: string; loai_van_ban: string; nguoi: string[]; to_chuc: string[]; dia_danh: string[]; moc_thoi_gian: string[]; truncated: boolean };
    model: string;
    model_version: string;
    created_at: string;
  } | null;
  pages: string[] | null;
  pdfUrl: string | null;
};
const ENT_LABEL = { nguoi: "Người", to_chuc: "Tổ chức", dia_danh: "Địa danh", moc_thoi_gian: "Mốc thời gian" } as const;

/** Phần "Tài liệu" của khung chi tiết: bản PDF chuyển đổi (Office), tóm tắt AI, thực thể, SĐT/email, cảnh báo. */
export function DocInfo({ fileId, page, highlight, mime }: { fileId: string; page?: number; highlight?: string; mime: string | null }) {
  const [d, setD] = useState<Doc | null>(null);
  const [showText, setShowText] = useState(false);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const r = await api<Doc>(`/files/${fileId}/document?pages=1`);
        if (alive) setD(r);
      } catch {
        if (alive) setD(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [fileId]);
  if (!d) return null;
  const s = d.summary?.content;
  return (
    <div className="fx-imginfo">
      {d.pdfUrl && (
        <div className="fx-preview-pdf">
          <p className="fx-muted">Bản xem chuyển đổi sang PDF (dẫn xuất — bản gốc là tệp Office)</p>
          <PdfCanvas url={d.pdfUrl} initialPage={page} highlightPage={page} highlightText={highlight} />
        </div>
      )}
      {mime === "application/pdf" && page ? <p className="fx-muted">Đoạn khớp ở trang {page}.</p> : null}
      {s ? (
        <AiBox title="Tóm tắt của AI" meta={`${fmtTime(d.summary!.created_at)} · chưa xác minh thủ công`}>
          <p className="fx-ai-text">{s.tom_tat}</p>
          <dl className="fx-ents">
            <dt>Loại văn bản</dt>
            <dd>
              <span className="fx-badge fx-badge--ai">{s.loai_van_ban}</span>
            </dd>
            {(Object.keys(ENT_LABEL) as (keyof typeof ENT_LABEL)[]).map((k) =>
              s[k]?.length ? (
                <Ent key={k} label={ENT_LABEL[k]} items={s[k]} />
              ) : null
            )}
          </dl>
          {s.truncated && <p className="fx-text-yellow">Tài liệu dài — AI chỉ đọc phần đầu để tóm tắt; tìm kiếm vẫn trên toàn văn.</p>}
        </AiBox>
      ) : d.text && !d.text.scanned && d.text.chars >= 80 ? (
        <p className="fx-muted">Đang chờ AI tóm tắt…</p>
      ) : null}
      {d.text ? (
        <>
          <h4 className="fx-h4 fx-sec">Trích chữ</h4>
          <dl className="fx-dl">
            <dt>Số trang</dt>
            <dd>{d.text.pages}</dd>
            <dt>Số ký tự</dt>
            <dd>{d.text.chars.toLocaleString("vi-VN")}</dd>
            <dt>Cách đọc</dt>
            <dd>{d.text.method}</dd>
            {d.text.phones.length > 0 && (
              <>
                <dt>Số điện thoại</dt>
                <dd className="mono">{d.text.phones.join(", ")}</dd>
              </>
            )}
            {d.text.emails.length > 0 && (
              <>
                <dt>Email</dt>
                <dd className="mono fx-break">{d.text.emails.join(", ")}</dd>
              </>
            )}
          </dl>
          {d.text.warnings.map((w, i) => (
            <p key={i} className="fx-text-yellow fx-warn-line">
              <AlertTriangle size={13} aria-hidden /> {w}
            </p>
          ))}
          {d.pages && d.pages.some((p) => p.trim()) && (
            <>
              <button type="button" className="fx-link" onClick={() => setShowText((v) => !v)}>
                {showText ? "Ẩn" : "Xem"} văn bản đã trích
              </button>
              {showText && (
                <pre className="fx-preview-text">
                  {d.pages.map((p, i) => (d.pages!.length > 1 ? `── Trang ${i + 1} ──\n${p}` : p)).join("\n\n").slice(0, 200_000)}
                </pre>
              )}
            </>
          )}
        </>
      ) : (
        <p className="fx-muted">Chưa trích chữ (đang chờ xử lý hoặc định dạng chưa hỗ trợ).</p>
      )}
    </div>
  );
}

function Ent({ label, items }: { label: string; items: string[] }) {
  return (
    <>
      <dt>{label}</dt>
      <dd className="fx-ent-vals">
        {items.map((x, i) => (
          <span key={i} className="fx-ent">
            {x}
          </span>
        ))}
      </dd>
    </>
  );
}
