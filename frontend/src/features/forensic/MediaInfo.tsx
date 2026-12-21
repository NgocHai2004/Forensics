"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Download } from "lucide-react";
import { api, fmtTime } from "./api";
import { useFx } from "./context";
import { AiBox } from "./ui";
import { fmtClock } from "@/lib/forensic/audioutil";

type Seg = { start: number; end: number; text: string; lang: string };
type FrameCap = { ms: number; mo_ta: string; chu: string; loai: string };
type Face = { id: string; frame_ms: number | null; quality: number; person_id: string | null; seq: number | null; label: string | null; model: string };
type Res = {
  transcript: { duration: number; language: string | null; segments: number; chars: number; warnings: string[]; phones: string[]; phonesUncertain?: string[]; emails: string[]; model: string; at: string } | null;
  segments: Seg[];
  peaks: number[];
  summary: { content: { tom_tat: string; nguoi: string[]; to_chuc: string[]; dia_danh: string[]; moc_thoi_gian: string[] }; model: string; model_version: string; created_at: string } | null;
  // chỉ video
  video?: { duration: number; frames: number[]; playable: boolean; hasAudio: boolean; vcodec: string | null; acodec: string | null } | null;
  media?: {
    width: number | null;
    height: number | null;
    taken_at: string | null;
    taken_at_raw: string | null;
    tz_note: string | null;
    gps_lat: number | null;
    gps_lon: number | null;
    camera: string | null;
  } | null;
  captions?: { frames: FrameCap[]; model: string; at: string } | null;
  faces?: Face[];
};
export const LANG_LABEL: Record<string, string> = { vi: "Tiếng Việt", en: "Tiếng Anh", zh: "Tiếng Trung", ko: "Tiếng Hàn", ja: "Tiếng Nhật", fr: "Tiếng Pháp", ru: "Tiếng Nga", th: "Tiếng Thái", km: "Tiếng Khmer", lo: "Tiếng Lào" };

/**
 * Khung chi tiết âm thanh / video: trình phát + (âm thanh) dạng sóng bấm để tua, (video) khung hình trích xuất
 * kèm mô tả AI + khuôn mặt theo mốc; phiên âm theo đoạn bấm để nhảy. Mọi kết quả AI đều ghi rõ cần xác minh.
 */
export function MediaInfo({ fileId, url, name, time, kind }: { fileId: string; url: string; name: string; time?: number; kind: "audio" | "video" }) {
  const fx = useFx();
  const [d, setD] = useState<Res | null>(null);
  const [now, setNow] = useState(0);
  const [dur, setDur] = useState(0);
  const [picked, setPicked] = useState(-1);
  const [frame, setFrame] = useState<number | null>(null);
  const media = useRef<HTMLMediaElement | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const list = useRef<HTMLOListElement>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const r = await api<Res>(`/files/${fileId}/${kind}`);
        if (alive) setD(r);
      } catch {
        if (alive) setD(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [fileId, kind]);

  const total = dur || d?.transcript?.duration || d?.video?.duration || 0;
  const playable = kind === "audio" || d?.video?.playable !== false;
  // Âm thanh: vẽ dạng sóng + phần đã phát.
  useEffect(() => {
    const c = canvas.current;
    if (!c || !d?.peaks.length) return;
    const w = c.clientWidth;
    const h = c.clientHeight;
    c.width = w * devicePixelRatio;
    c.height = h * devicePixelRatio;
    const g = c.getContext("2d");
    if (!g) return;
    g.scale(devicePixelRatio, devicePixelRatio);
    const css = getComputedStyle(c);
    const played = css.getPropertyValue("--fx-wave-played").trim() || "#ff8243";
    const rest = css.getPropertyValue("--fx-wave").trim() || "rgba(160,170,190,0.55)";
    const bw = w / d.peaks.length;
    const px = total ? (now / total) * w : 0;
    d.peaks.forEach((v, i) => {
      const bh = Math.max(1, (v / 255) * h);
      g.fillStyle = i * bw < px ? played : rest;
      g.fillRect(i * bw, (h - bh) / 2, Math.max(1, bw - 0.5), bh);
    });
  }, [d, now, total]);

  const seek = (t: number, play = true) => {
    const el = media.current;
    if (!el) return;
    el.currentTime = t;
    if (play) void el.play().catch(() => {});
  };
  // Mở từ kết quả tìm kiếm: nhảy tới đúng mốc (không tự phát).
  useEffect(() => {
    if (time === undefined) return;
    const el = media.current;
    if (!el) return;
    const go = () => (el.currentTime = time);
    if (el.readyState >= 1) go();
    else el.addEventListener("loadedmetadata", go, { once: true });
  }, [time, d]);

  // Tua MP3/AAC lệch tới ~0.5s → đoạn vừa bấm được ưu tiên tô khi thời gian còn quanh đoạn đó.
  const byTime = d?.segments.findIndex((s) => now >= s.start && now < s.end) ?? -1;
  const p = picked >= 0 ? d?.segments[picked] : undefined;
  const active = p && now >= p.start - 1 && now < p.end ? picked : byTime;
  useEffect(() => {
    if (active < 0) return;
    list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active]);

  // Video: khung đang chiếu = khung có mốc lớn nhất ≤ thời điểm hiện tại.
  const frames = d?.video?.frames ?? [];
  const capOf = new Map((d?.captions?.frames ?? []).map((c) => [c.ms, c]));
  const nowFrame = frames.reduce((acc, ms) => (ms / 1000 <= now + 0.25 ? ms : acc), frames[0] ?? -1);
  const shown = frame ?? (playable ? null : (frames[0] ?? null));
  const pickFrame = (ms: number) => {
    setFrame(ms);
    if (playable) seek(ms / 1000, false);
  };

  const txt = () => {
    if (!d) return;
    const body = d.segments.map((s) => `[${fmtClock(s.start)} – ${fmtClock(s.end)}] ${s.text}`).join("\n");
    const head = `Phiên âm tự động — ${name}\nCHƯA phân biệt người nói; mốc thời gian theo đoạn; cần nghe lại để xác minh.\n\n`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([head + body], { type: "text/plain;charset=utf-8" }));
    a.download = `${name.replace(/\.[^.]+$/, "")}.phien-am.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const t = d?.transcript;
  const s = d?.summary?.content;
  const onTime = (e: React.SyntheticEvent<HTMLMediaElement>) => setNow(e.currentTarget.currentTime);
  const onMeta = (e: React.SyntheticEvent<HTMLMediaElement>) => setDur(e.currentTarget.duration);
  return (
    <div className="fx-imginfo">
      {kind === "audio" ? (
        <audio ref={(el) => void (media.current = el)} className="fx-preview-audio" src={url} controls preload="metadata" onTimeUpdate={onTime} onLoadedMetadata={onMeta} />
      ) : playable ? (
        <video ref={(el) => void (media.current = el)} className="fx-preview-media" src={url} controls preload="metadata" onTimeUpdate={onTime} onLoadedMetadata={onMeta} />
      ) : (
        <p className="fx-text-yellow">
          Trình duyệt không phát trực tiếp được video này ({d?.video?.vcodec ?? "codec không rõ"}). Xem các khung hình trích xuất bên dưới hoặc tải bản sao để mở bằng phần
          mềm chuyên dụng — bản gốc không bị chuyển mã.
        </p>
      )}
      {kind === "audio" && d && d.peaks.length > 0 && (
        <canvas
          ref={canvas}
          className="fx-wave"
          role="slider"
          tabIndex={0}
          aria-label="Dạng sóng — bấm để tua"
          aria-valuemin={0}
          aria-valuemax={Math.round(total)}
          aria-valuenow={Math.round(now)}
          aria-valuetext={fmtClock(now)}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setPicked(-1);
            if (total) seek(((e.clientX - r.left) / r.width) * total);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") seek(Math.min(total, now + 5), false);
            if (e.key === "ArrowLeft") seek(Math.max(0, now - 5), false);
          }}
        />
      )}

      {d?.summary && s ? (
        <AiBox title="Tóm tắt của AI" meta={`${fmtTime(d.summary.created_at)} · chưa xác minh thủ công`}>
          <p className="fx-ai-text">{s.tom_tat}</p>
          {s.nguoi?.length ? <p className="fx-muted">Người được nhắc tới: {s.nguoi.join("; ")}</p> : null}
          {s.dia_danh?.length ? <p className="fx-muted">Địa danh: {s.dia_danh.join("; ")}</p> : null}
          {s.moc_thoi_gian?.length ? <p className="fx-muted">Mốc thời gian: {s.moc_thoi_gian.join("; ")}</p> : null}
        </AiBox>
      ) : null}

      {kind === "video" && d?.media && (
        <dl className="fx-dl">
          <dt>Thời lượng</dt>
          <dd className="mono">{fmtClock(total)}</dd>
          {d.media.width ? (
            <>
              <dt>Độ phân giải</dt>
              <dd className="mono">
                {d.media.width}×{d.media.height}
              </dd>
            </>
          ) : null}
          <dt>Mã hoá</dt>
          <dd className="mono">
            {d.video?.vcodec ?? "—"} / {d.video?.acodec ?? "không có tiếng"}
          </dd>
          {d.media.taken_at && (
            <>
              <dt>Thời điểm ghi trong tệp</dt>
              <dd title={d.media.tz_note ?? ""}>
                {fmtTime(d.media.taken_at)} <span className="fx-muted">(nguyên văn {d.media.taken_at_raw})</span>
              </dd>
            </>
          )}
          {d.media.gps_lat !== null && d.media.gps_lon !== null && (
            <>
              <dt>Toạ độ ghi trong tệp</dt>
              <dd className="mono">
                {d.media.gps_lat.toFixed(5)}, {d.media.gps_lon.toFixed(5)}
              </dd>
            </>
          )}
          {d.media.camera && (
            <>
              <dt>Thiết bị (tag tệp)</dt>
              <dd>{d.media.camera}</dd>
            </>
          )}
        </dl>
      )}

      {kind === "video" && frames.length > 0 && (
        <>
          <h4 className="fx-h4 fx-sec">Khung hình trích xuất ({frames.length})</h4>
          <div className="fx-frames">
            {frames.map((ms) => (
              <button
                key={ms}
                type="button"
                className={`fx-frame ${ms === (shown ?? nowFrame) ? "is-active" : ""}`}
                onClick={() => pickFrame(ms)}
                title={capOf.get(ms)?.mo_ta ?? fmtClock(ms / 1000)}
                aria-label={`Khung hình ${fmtClock(ms / 1000)}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- khung hình dẫn xuất */}
                <img src={`/api/cds/forensic/files/${fileId}/video?frame=${ms}`} alt="" loading="lazy" decoding="async" />
                <span className="fx-frame-t mono">{fmtClock(ms / 1000)}</span>
              </button>
            ))}
          </div>
          {(() => {
            const ms = shown ?? nowFrame;
            const c = capOf.get(ms);
            return (
              <div className="fx-frame-cap">
                {shown !== null && !playable && (
                  // eslint-disable-next-line @next/next/no-img-element -- khung hình dẫn xuất cỡ lớn
                  <img className="fx-preview-img" src={`/api/cds/forensic/files/${fileId}/video?frame=${shown}&size=l`} alt={`Khung hình ${fmtClock(shown / 1000)}`} />
                )}
                {c ? (
                  <>
                    <p>
                      <span className="mono fx-frame-at">{fmtClock(ms / 1000)}</span> {c.mo_ta}
                    </p>
                    {c.chu && <p className="fx-muted">Chữ trên hình (AI đọc, cần đối chiếu): {c.chu}</p>}
                  </>
                ) : d?.captions === null ? (
                  <p className="fx-muted">Đang chờ AI mô tả khung hình…</p>
                ) : null}
                {d?.captions && <p className="fx-ai-prov">Mô tả khung hình do AI · chưa xác minh thủ công</p>}
              </div>
            );
          })()}
        </>
      )}

      {kind === "video" && d?.faces && d.faces.length > 0 && (
        <>
          <h4 className="fx-h4 fx-sec">Khuôn mặt trong video ({d.faces.length})</h4>
          <div className="fx-faces fx-faces--sm">
            {d.faces.map((f) => (
              <button
                key={f.id}
                type="button"
                className="fx-face-img"
                title={`Mốc ${fmtClock((f.frame_ms ?? 0) / 1000)} · chất lượng ${f.quality} · bấm để tua; bấm nhãn để mở nhân vật`}
                onClick={() => f.frame_ms !== null && pickFrame(f.frame_ms)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- ảnh cắt khuôn mặt dẫn xuất */}
                <img src={`/api/cds/forensic/faces/${f.id}?img=1`} alt="Khuôn mặt" loading="lazy" />
                <span className="fx-face-meta">
                  <span className="mono">{fmtClock((f.frame_ms ?? 0) / 1000)}</span>{" "}
                  {f.person_id ? (
                    <span
                      className="fx-link"
                      role="link"
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation();
                        fx.go("faces", { person: f.person_id! });
                      }}
                      onKeyDown={(e) => e.key === "Enter" && fx.go("faces", { person: f.person_id! })}
                    >
                      {f.label || `#${f.seq}`}
                    </span>
                  ) : (
                    "chưa nhóm"
                  )}
                </span>
              </button>
            ))}
          </div>
        </>
      )}

      {!d ? null : !t ? (
        kind === "audio" || d.video?.hasAudio ? (
          <p className="fx-muted">Chưa phiên âm (đang chờ xử lý).</p>
        ) : kind === "video" ? (
          <p className="fx-muted">Video không có kênh tiếng.</p>
        ) : null
      ) : (
        <>
          {kind === "audio" && !s && t.chars >= 80 && <p className="fx-muted">Đang chờ AI tóm tắt…</p>}
          <div className="fx-section-head fx-sec">
            <h4 className="fx-h4">Phiên âm ({d.segments.length} đoạn)</h4>
            {d.segments.length > 0 && (
              <button type="button" className="setting-btn fx-btn-sm" onClick={txt}>
                <Download size={14} aria-hidden /> Tải .txt
              </button>
            )}
          </div>
          <p className="fx-muted">
            Phiên âm tự động · {t.language ? (LANG_LABEL[t.language] ?? t.language) : "chưa rõ ngôn ngữ"} · mốc thời gian theo đoạn ·{" "}
            <strong>chưa phân biệt người nói</strong>. Cần nghe lại để xác minh.
          </p>
          {d.segments.length === 0 && <p className="fx-muted">Không nhận ra lời nói.</p>}
          {(t.phones.length > 0 || (t.phonesUncertain?.length ?? 0) > 0 || t.emails.length > 0) && (
            <dl className="fx-dl">
              {t.phones.length > 0 && (
                <>
                  <dt>Số điện thoại nghe được</dt>
                  <dd className="mono">{t.phones.join(", ")}</dd>
                </>
              )}
              {(t.phonesUncertain?.length ?? 0) > 0 && (
                <>
                  <dt>Số nghi vấn (cần nghe lại)</dt>
                  <dd>
                    <span className="mono">{t.phonesUncertain!.join(", ")}</span>{" "}
                    <span className="fx-muted">— phiên âm sai định dạng, hệ thống đoán bỏ 1 chữ số thừa</span>
                  </dd>
                </>
              )}
              {t.emails.length > 0 && (
                <>
                  <dt>Email</dt>
                  <dd className="mono fx-break">{t.emails.join(", ")}</dd>
                </>
              )}
            </dl>
          )}
          {t.warnings.map((w, i) => (
            <p key={i} className="fx-text-yellow fx-warn-line">
              <AlertTriangle size={13} aria-hidden /> {w}
            </p>
          ))}
          <ol className="fx-transcript" ref={list}>
            {d.segments.map((x, i) => (
              <li key={i} className={i === active ? "is-active" : ""}>
                <button
                  type="button"
                  className="fx-link mono"
                  disabled={!playable}
                  onClick={() => {
                    setPicked(i);
                    seek(x.start);
                  }}
                  aria-label={`Phát từ ${fmtClock(x.start)}`}
                >
                  {fmtClock(x.start)}
                </button>
                <span>{x.text}</span>
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
