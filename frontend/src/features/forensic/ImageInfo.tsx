"use client";

import { useEffect, useState } from "react";
import { MapPin, Search } from "lucide-react";
import { api, fmtTime } from "./api";
import { useFx } from "./context";
import { AiBox } from "./ui";
import { LabelPanel } from "./photos/LabelPanel";

type Info = {
  media: {
    width: number | null; height: number | null; taken_at: string | null; taken_at_raw: string | null; taken_at_source: string | null;
    tz_note: string | null; gps_lat: number | null; gps_lon: number | null; camera: string | null; exif: Record<string, unknown>; decode_error: string | null;
  } | null;
  faces: { id: string; bbox: number[]; quality: number; person_id: string | null; seq: number | null; label: string | null; model: string; model_version: string }[];
  nearDuplicates: { file_id: string; name: string; path: string; distance: number }[];
  caption: { content: { mo_ta: string; loai: string; chu: string; ngon_ngu_chu: string }; model: string; model_version: string; created_at: string } | null;
  captionLabel?: string;
};

/** Phần "Thông tin ảnh" trong khung chi tiết: EXIF, GPS ghi nhận, khuôn mặt, ảnh gần trùng. */
export function ImageInfo({ fileId }: { fileId: string }) {
  const fx = useFx();
  const [d, setD] = useState<Info | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const r = await api<Info>(`/files/${fileId}/media`);
        if (alive) setD(r);
      } catch {
        if (alive) setD(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [fileId]);
  if (!d?.media) return null;
  const m = d.media;
  // Tìm ảnh giống: bỏ các bộ lọc mà API tìm không hỗ trợ (bộ sưu tập / cụm / đánh dấu / không rõ thời gian).
  const likeThis = () => {
    fx.go("images", { like: fileId, q: null, collection: null, group: null, groupId: null, bookmarked: null, noTime: null, all: null });
    if (window.matchMedia("(max-width: 1100px)").matches) fx.select(null); // đóng tấm chi tiết toàn màn hình (phán quyết M)
  };
  const cap = d.caption;
  return (
    <div className="fx-imginfo">
      <button type="button" className="setting-btn fx-btn-sm fx-like-btn" onClick={likeThis}>
        <Search size={13} aria-hidden /> Tìm ảnh giống ảnh này
      </button>
      <LabelPanel fileId={fileId} />
      {cap ? (
        <AiBox title="Mô tả của AI" meta={`${fmtTime(cap.created_at)} · chưa xác minh thủ công`}>
          <p className="fx-ai-text">{cap.content.mo_ta}</p>
          <p className="fx-muted">
            Loại nội dung: <span className="fx-badge fx-badge--ai">{d.captionLabel ?? cap.content.loai}</span>
          </p>
          {cap.content.chu && (
            <>
              <h4 className="fx-h4">Chữ trong ảnh (AI đọc — cần đối chiếu ảnh gốc)</h4>
              <pre className="fx-preview-text">{cap.content.chu}</pre>
            </>
          )}
        </AiBox>
      ) : (
        <p className="fx-muted">Chưa có mô tả AI (đang chờ phân tích hoặc ảnh không giải mã được).</p>
      )}
      <h4 className="fx-h4 fx-sec">Thông tin ảnh (EXIF)</h4>
      {m.decode_error ? (
        <p className="fx-text-yellow">{m.decode_error}</p>
      ) : (
        <dl className="fx-dl">
          <dt>Kích thước</dt>
          <dd>
            {m.width} × {m.height}
          </dd>
          <dt>Thời gian chụp</dt>
          <dd title={m.taken_at_raw ? `Giá trị gốc EXIF: ${m.taken_at_raw}` : ""}>
            {m.taken_at ? fmtTime(m.taken_at) : "Không có trong EXIF"}
            {m.tz_note && <div className="fx-text-yellow">{m.tz_note}</div>}
          </dd>
          <dt>Thiết bị chụp</dt>
          <dd>{m.camera ?? "—"}</dd>
          <dt>Tọa độ (EXIF)</dt>
          <dd>
            {m.gps_lat !== null && m.gps_lon !== null ? (
              <span>
                <MapPin size={12} aria-hidden /> {m.gps_lat.toFixed(6)}, {m.gps_lon.toFixed(6)} <span className="fx-muted">(ghi nhận trực tiếp)</span>
              </span>
            ) : (
              "Không có"
            )}
          </dd>
          {Object.entries(m.exif ?? {})
            .filter(([k]) => !["Make", "Model", "DateTimeOriginal", "OffsetTimeOriginal"].includes(k))
            .slice(0, 8)
            .map(([k, v]) => (
              <KV key={k} k={k} v={String(v)} />
            ))}
        </dl>
      )}
      {d.faces.length > 0 && (
        <>
          <h4 className="fx-h4 fx-sec">Khuôn mặt ({d.faces.length})</h4>
          <div className="fx-faces fx-faces--sm">
            {d.faces.map((f) => (
              <button
                key={f.id}
                type="button"
                className="fx-face-img"
                title={`Chất lượng ${f.quality}`}
                onClick={() => f.person_id && fx.go("faces", { person: f.person_id })}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- ảnh cắt khuôn mặt dẫn xuất */}
                <img src={`/api/cds/forensic/faces/${f.id}?img=1`} alt="Khuôn mặt" loading="lazy" />
                <span className="fx-face-meta">{f.person_id ? f.label || `#${f.seq}` : "chưa nhóm"}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {d.nearDuplicates.length > 0 && (
        <>
          <h4 className="fx-h4 fx-sec">Ảnh gần trùng (dHash)</h4>
          <ul className="fx-list fx-list--tight">
            {d.nearDuplicates.map((n) => (
              <li key={n.file_id} className="fx-list-row">
                <button type="button" className="fx-link fx-break" onClick={() => fx.select({ kind: "file", id: n.file_id })}>
                  {n.path}
                </button>
                <span className="fx-muted">lệch {n.distance}/64</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function KV({ k, v }: { k: string; v: string }) {
  return (
    <>
      <dt>{k}</dt>
      <dd className="fx-break">{v}</dd>
    </>
  );
}
