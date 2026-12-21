"use client";

/**
 * Tab Video — bàn duyệt video chứng cứ: sổ kê đặc điểm (mặt người / chữ trong hình / lời nói / GPS / cần chú ý) là bộ lọc,
 * lọc theo loại cảnh AI nhận ra, lưới gom theo ngày ghi. Rê chuột trên ảnh bìa để lướt các khung hình đã trích; bấm đúng khung
 * thì khung phải mở video tua sẵn tới mốc đó. Phím mũi tên đi trong lưới.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import {
  AlertTriangle,
  ArrowDownWideNarrow,
  Film,
  Loader2,
  MapPin,
  Mic,
  Play,
  RotateCcw,
  ScanFace,
  Search,
  Sparkles,
  Type,
  X,
} from "lucide-react";
import { api, fmtBytes, fmtNum } from "../api";
import { useFx } from "../context";
import { ErrorBox, IconBtn, ListFoot, Marked, Scope } from "../ui";
import { fmtClock } from "@/lib/forensic/audioutil";
import "./videos.css";

type Item = {
  id: string;
  name: string;
  path: string;
  size_bytes: string;
  status: string;
  thumb: boolean | null;
  taken_at: string | null;
  decode_error: string | null;
  width: number | null;
  height: number | null;
  gps: boolean;
  duration: number | null;
  playable: boolean | null;
  has_audio: boolean | null;
  frames: number[];
  speech_chars: number;
  language: string | null;
  summary: string | null;
  kinds: string[];
  ocr: string;
  face_count: number;
};
type Totals = { total: number; seconds: number; faces: number; ocr: number; speech: number; gps: number; issue: number };
type Res = { items: Item[]; nextCursor: string | null; facets?: { totals: Totals; kinds: { kind: string; n: number }[] } };

const KIND: Record<string, string> = {
  nguoi: "Người",
  nhom_nguoi: "Nhóm người",
  phuong_tien: "Phương tiện",
  chup_man_hinh: "Màn hình / camera",
  tai_lieu: "Tài liệu",
  tin_nhan: "Tin nhắn",
  giay_to: "Giấy tờ",
  hoa_don: "Hoá đơn",
  ban_do: "Bản đồ",
  do_vat: "Đồ vật",
  phong_canh: "Phong cảnh",
  khac: "Khác",
};
const FLAGS = [
  { key: "faces", label: "Có khuôn mặt", icon: ScanFace },
  { key: "ocr", label: "Có chữ trong hình", icon: Type },
  { key: "speech", label: "Có lời nói", icon: Mic },
  { key: "gps", label: "Có vị trí GPS", icon: MapPin },
  { key: "issue", label: "Cần chú ý", icon: AlertTriangle },
] as const;
const SORTS = [
  { key: "time", label: "Mới ghi nhất" },
  { key: "duration", label: "Dài nhất" },
  { key: "faces", label: "Nhiều mặt nhất" },
  { key: "size", label: "Dung lượng lớn nhất" },
  { key: "name", label: "Theo tên A→Z" },
];

const TZ = { timeZone: "Asia/Ho_Chi_Minh" } as const;
const dayKey = (t: string | null) => (t ? new Date(t).toLocaleDateString("en-CA", TZ) : "");
const dayTitle = (d: string) =>
  d ? new Date(`${d}T00:00:00+07:00`).toLocaleDateString("vi-VN", { ...TZ, weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" }) : "Không có thời điểm ghi trong tệp";
const clock = (t: string | null) => (t ? new Date(t).toLocaleTimeString("vi-VN", { ...TZ, hour: "2-digit", minute: "2-digit", hour12: false }) : "");
const fmtDur = (s: number) => {
  const t = Math.round(s);
  if (t < 60) return `${t} giây`;
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  return h ? `${h} giờ ${m} phút` : `${m} phút ${t % 60 ? `${t % 60} giây` : ""}`.trim();
};

export function VideosTab() {
  const fx = useFx();
  const [items, setItems] = useState<Item[]>([]);
  const [facets, setFacets] = useState<Res["facets"] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [kw, setKw] = useState("");
  const [flag, setFlag] = useState("");
  const [kind, setKind] = useState("");
  const [sort, setSort] = useState("time");
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const gridRef = useRef<HTMLDivElement>(null);

  const qs = useCallback(
    (cur?: string | null) => {
      const u = new URLSearchParams({ limit: "60", sort });
      if (fx.sourceFilter) u.set("sourceId", fx.sourceFilter);
      if (kw.trim()) u.set("q", kw.trim());
      if (flag) u.set("flag", flag);
      if (kind) u.set("kind", kind);
      if (cur) u.set("cursor", cur);
      return u.toString();
    },
    [fx.sourceFilter, kw, flag, kind, sort]
  );

  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const r = await api<Res>(`/cases/${fx.caseId}/videos?${qs()}`);
        if (!alive) return;
        setItems(r.items);
        setCursor(r.nextCursor);
        if (r.facets) setFacets(r.facets);
        setErr(null);
      } catch (e) {
        if (alive) setErr((e as Error).message);
      } finally {
        if (alive) setLoading(false);
      }
    }, 220);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [fx.caseId, qs]);

  const more = async () => {
    if (!cursor) return;
    const r = await api<Res>(`/cases/${fx.caseId}/videos?${qs(cursor)}`);
    setItems((x) => [...x, ...r.items]);
    setCursor(r.nextCursor);
  };

  const filtered = Boolean(kw.trim() || flag || kind);
  const reset = () => {
    setKw("");
    setFlag("");
    setKind("");
  };
  const tot = facets?.totals;
  const terms = kw.trim() ? [kw.trim()] : [];
  // Gom theo ngày ghi khi xếp theo thời gian; cách xếp khác thì một lưới phẳng.
  const groups = useMemo(() => {
    if (sort !== "time") return [{ day: null as string | null, items }];
    const out: { day: string | null; items: Item[] }[] = [];
    for (const v of items) {
      const d = dayKey(v.taken_at);
      const g = out[out.length - 1];
      if (g && g.day === d) g.items.push(v);
      else out.push({ day: d, items: [v] });
    }
    return out;
  }, [items, sort]);

  // Mũi tên: đi theo vị trí thật trên màn hình (lưới nhiều nhóm ngày, số cột đổi theo bề rộng).
  const onGridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
    const cards = Array.from(gridRef.current?.querySelectorAll<HTMLButtonElement>(".fx-vd-open") ?? []);
    const i = cards.findIndex((c) => c === document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    let n = i;
    if (e.key === "ArrowLeft") n = Math.max(0, i - 1);
    else if (e.key === "ArrowRight") n = Math.min(cards.length - 1, i + 1);
    else {
      const r = cards[i].getBoundingClientRect();
      const down = e.key === "ArrowDown";
      let best = -1;
      let score = Infinity;
      cards.forEach((c, j) => {
        const b = c.getBoundingClientRect();
        const dy = down ? b.top - r.top : r.top - b.top;
        if (dy < 8) return;
        const s = dy * 4 + Math.abs(b.left - r.left);
        if (s < score) {
          score = s;
          best = j;
        }
      });
      if (best >= 0) n = best;
    }
    cards[n].focus();
    cards[n].scrollIntoView({ block: "nearest" });
    cards[n].click();
  };

  return (
    <div className="fx-page fx-vd">
      <header className="fx-vd-head">
        <div className="fx-vd-title">
          <h2 className="fx-h2">Video</h2>
          <Scope summary="Mỗi video: khung hình trích đều (AI mô tả + đọc chữ), phiên âm lời nói, khuôn mặt — bấm khung hình để mở đúng mốc. Bản gốc không bị chuyển mã.">
            Mô tả, loại cảnh và chữ trong hình do AI đọc — xem lại khung hình gốc trước khi đưa vào báo cáo.
          </Scope>
        </div>
        <div className="fx-vd-tools">
          <label className="fx-vd-search">
            <Search size={15} aria-hidden />
            <input
              value={kw}
              onChange={(e) => setKw(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setKw("");
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  gridRef.current?.querySelector<HTMLButtonElement>(".fx-vd-open")?.focus();
                }
              }}
              placeholder="Tìm tên tệp, nội dung khung hình, chữ trong hình…"
              aria-label="Lọc video"
            />
            {kw && (
              <button type="button" className="fx-vd-clear" onClick={() => setKw("")} aria-label="Xoá từ khoá">
                <X size={13} aria-hidden />
              </button>
            )}
          </label>
          <label className="fx-vd-sort" title="Sắp xếp">
            <ArrowDownWideNarrow size={14} aria-hidden />
            <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sắp xếp video">
              {SORTS.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <IconBtn icon={<Mic size={15} aria-hidden />} label="Tìm trong lời nói (tab Tìm kiếm)" onClick={() => fx.go("search")} />
        </div>
      </header>

      <div className="fx-vd-ledger" role="toolbar" aria-label="Lọc theo đặc điểm">
        <button type="button" className={`fx-vd-stat fx-vd-stat--all ${!flag ? "is-on" : ""}`} onClick={() => setFlag("")} aria-pressed={!flag}>
          <Film size={15} aria-hidden />
          <span className="fx-vd-stat-v">{tot ? fmtNum(tot.total) : "—"}</span>
          <span className="fx-vd-stat-l">video{tot && tot.seconds ? ` · ${fmtDur(tot.seconds)}` : ""}</span>
        </button>
        {FLAGS.map((f) => {
          const n = tot ? Number(tot[f.key] ?? 0) : null;
          const on = flag === f.key;
          return (
            <button
              key={f.key}
              type="button"
              className={`fx-vd-stat fx-vd-stat--${f.key} ${on ? "is-on" : ""}`}
              onClick={() => setFlag(on ? "" : f.key)}
              aria-pressed={on}
              disabled={!on && n === 0}
              title={f.key === "issue" ? "Lỗi giải mã, chưa xử lý xong, hoặc trình duyệt không phát trực tiếp được" : `Chỉ hiện video ${f.label.toLowerCase()}`}
            >
              <f.icon size={14} aria-hidden />
              <span className="fx-vd-stat-v">{n === null ? "—" : fmtNum(n)}</span>
              <span className="fx-vd-stat-l">{f.label}</span>
            </button>
          );
        })}
      </div>

      {((facets?.kinds.length ?? 0) > 0 || filtered) && (
        <div className="fx-vd-kinds" role="toolbar" aria-label="Lọc theo loại cảnh">
          {(facets?.kinds.length ?? 0) > 0 && (
            <span className="fx-vd-kinds-h">
              Cảnh trong video <i className="fx-vd-ai">AI</i>
            </span>
          )}
          {(facets?.kinds ?? []).map((k) => {
            const on = kind === k.kind;
            return (
              <button key={k.kind} type="button" className={`fx-vd-kind ${on ? "is-on" : ""}`} onClick={() => setKind(on ? "" : k.kind)} aria-pressed={on}>
                {KIND[k.kind] ?? k.kind}
                <b>{fmtNum(k.n)}</b>
              </button>
            );
          })}
          {filtered && (
            <button type="button" className="fx-vd-reset" onClick={reset}>
              <RotateCcw size={12} aria-hidden /> Bỏ lọc
            </button>
          )}
        </div>
      )}

      <ErrorBox error={err} />
      <div className="fx-vd-sum">
        <span>
          {loading && !items.length ? (
            "Đang tải…"
          ) : (
            <>
              <b>{fmtNum(items.length)}</b>
              {cursor ? "+" : ""} video{filtered ? " khớp bộ lọc" : ""}
            </>
          )}
        </span>
        <span className="fx-vd-keys" aria-hidden>
          Rê chuột trên ảnh để lướt khung hình · <kbd>←</kbd>
          <kbd>↑</kbd>
          <kbd>↓</kbd>
          <kbd>→</kbd> duyệt
        </span>
      </div>

      <div className={`fx-vd-groups ${loading && items.length ? "is-stale" : ""}`} ref={gridRef} onKeyDown={onGridKey}>
        {loading && !items.length && (
          <div className="fx-vd-grid">
            {Array.from({ length: 8 }, (_, i) => (
              <span key={i} className="fx-vd-skel" aria-hidden />
            ))}
          </div>
        )}
        {groups.map((g) =>
          g.items.length ? (
            <section key={g.day ?? "flat"} className="fx-vd-group" aria-label={g.day !== null ? dayTitle(g.day) : "Video"}>
              {g.day !== null && (
                <h3 className="fx-vd-dayh">
                  <span className="fx-vd-cap">{dayTitle(g.day)}</span>
                  <span>
                    {fmtNum(g.items.length)} video
                    {g.items.some((v) => v.duration) ? ` · ${fmtDur(g.items.reduce((s, v) => s + (v.duration ?? 0), 0))}` : ""}
                  </span>
                </h3>
              )}
              <div className="fx-vd-grid">
                {g.items.map((v) => (
                  <Card
                    key={v.id}
                    v={v}
                    terms={terms}
                    selected={fx.selection?.id === v.id}
                    onOpen={(time) => fx.select({ kind: "file", id: v.id, ...(time !== undefined ? { time } : {}) })}
                    onKind={(k) => setKind(k)}
                  />
                ))}
              </div>
            </section>
          ) : null
        )}
        {!loading && !items.length && !err && (
          <div className="fx-vd-empty">
            <Film size={28} aria-hidden />
            <p>{filtered ? "Không có video khớp bộ lọc." : "Hồ sơ chưa có video."}</p>
            {filtered && (
              <button type="button" className="setting-btn fx-btn-sm" onClick={reset}>
                <RotateCcw size={13} aria-hidden /> Bỏ mọi bộ lọc
              </button>
            )}
          </div>
        )}
      </div>
      <ListFoot shown={items.length} unit="video" onMore={cursor ? more : null} />
    </div>
  );
}

function Card({
  v,
  terms,
  selected,
  onOpen,
  onKind,
}: {
  v: Item;
  terms: string[];
  selected: boolean;
  onOpen: (time?: number) => void;
  onKind: (k: string) => void;
}) {
  const frames = v.frames ?? [];
  const [hover, setHover] = useState<number | null>(null);
  const ms = hover !== null ? frames[hover] : null;
  const onMove = (e: PointerEvent<HTMLSpanElement>) => {
    if (e.pointerType !== "mouse" || frames.length < 1) return;
    const r = e.currentTarget.getBoundingClientRect();
    setHover(Math.min(frames.length - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * frames.length))));
  };
  const bad = Boolean(v.decode_error) || v.status === "error";
  const pending = !bad && (v.status === "processing" || v.status === "pending");
  const res = v.width && v.height ? `${v.width}×${v.height}` : null;
  return (
    <article className={`fx-vd-card ${selected ? "is-selected" : ""}`}>
      <button
        type="button"
        className="fx-vd-open"
        onClick={() => onOpen(ms !== null ? ms / 1000 : undefined)}
        aria-current={selected || undefined}
        aria-label={`${v.name}${v.duration ? `, dài ${fmtClock(v.duration)}` : ""}`}
        title={ms !== null ? `Mở video tại ${fmtClock(ms / 1000)}` : v.path}
      >
        <span className="fx-vd-poster" onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
          {v.thumb ? (
            // eslint-disable-next-line @next/next/no-img-element -- ảnh bìa dẫn xuất, tải lười
            <img src={`/api/cds/forensic/files/${v.id}/media?thumb=1`} alt="" loading="lazy" decoding="async" />
          ) : (
            <span className={`fx-vd-na ${bad ? "is-bad" : ""}`}>
              {pending ? <Loader2 size={18} className="vv-spin" aria-hidden /> : bad ? <AlertTriangle size={18} aria-hidden /> : <Film size={18} aria-hidden />}
              {pending ? "Đang xử lý…" : bad ? "Không giải mã được" : "Chưa có ảnh bìa"}
            </span>
          )}
          {ms !== null && (
            // eslint-disable-next-line @next/next/no-img-element -- khung hình dẫn xuất
            <img className="fx-vd-frame" src={`/api/cds/forensic/files/${v.id}/video?frame=${ms}`} alt="" decoding="async" />
          )}
          <span className="fx-vd-play" aria-hidden>
            <Play size={18} />
          </span>
          <span className="fx-vd-badges">
            {v.face_count > 0 && (
              <span className="fx-vd-badge" title={`${v.face_count} khuôn mặt`}>
                <ScanFace size={11} aria-hidden /> {v.face_count}
              </span>
            )}
            {v.ocr && (
              <span className="fx-vd-badge" title="Có chữ trong khung hình">
                <Type size={11} aria-hidden />
              </span>
            )}
            {v.speech_chars > 0 && (
              <span className="fx-vd-badge" title={`Có lời nói${v.language ? ` (${v.language})` : ""}`}>
                <Mic size={11} aria-hidden />
              </span>
            )}
            {v.gps && (
              <span className="fx-vd-badge" title="Có toạ độ GPS trong tệp">
                <MapPin size={11} aria-hidden />
              </span>
            )}
          </span>
          {ms !== null ? (
            <span className="fx-vd-dur fx-vd-dur--at">{fmtClock(ms / 1000)}</span>
          ) : v.duration ? (
            <span className="fx-vd-dur">{fmtClock(v.duration)}</span>
          ) : null}
          {frames.length > 1 && (
            <span className="fx-vd-ticks" aria-hidden>
              {frames.map((f, i) => (
                <i key={f} className={hover === i ? "is-on" : ""} />
              ))}
            </span>
          )}
        </span>
        <span className="fx-vd-name" title={v.path}>
          <Marked text={v.name} terms={terms} />
        </span>
        <span className="fx-vd-meta">
          {v.taken_at ? <b>{clock(v.taken_at)}</b> : <span className="fx-vd-muted">Không rõ thời điểm</span>}
          {res && <span>{res}</span>}
          <span>{fmtBytes(v.size_bytes)}</span>
          {v.playable === false && <span className="fx-vd-warn">không phát trực tiếp</span>}
        </span>
        {v.summary ? (
          <span className="fx-vd-sumai">
            <Sparkles size={11} aria-label="Tóm tắt do AI" />
            <span>
              <Marked text={v.summary} terms={terms} />
            </span>
          </span>
        ) : null}
        {v.ocr && (
          <span className="fx-vd-ocr" title={v.ocr}>
            <Type size={11} aria-hidden />
            <span>
              <Marked text={v.ocr.replace(/\s*\n\s*/g, " · ")} terms={terms} />
            </span>
          </span>
        )}
      </button>
      {v.kinds.length > 0 && (
        <span className="fx-vd-tags">
          {v.kinds.map((k) => (
            <button key={k} type="button" className="fx-vd-tag" onClick={() => onKind(k)} title={`Lọc video có cảnh “${KIND[k] ?? k}”`}>
              {KIND[k] ?? k}
            </button>
          ))}
        </span>
      )}
    </article>
  );
}
