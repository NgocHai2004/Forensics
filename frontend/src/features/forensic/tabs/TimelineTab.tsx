"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, BarChart3, Crosshair, Download, Film, Globe, Image as ImageIcon, Mail, MapPin, Maximize2, MessageSquare, Phone, ZoomOut } from "lucide-react";
import { api, fmtTime } from "../api";
import { useFx } from "../context";
import { ErrorBox, IconBtn, ListFoot, PageHead, Panel, Scope } from "../ui";
import { fmtClock } from "@/lib/forensic/audioutil";
import { TimelineChart } from "./TimelineChart";
import "./timeline.css";

type Ev = {
  key: string; kind: string; ts: string; title: string | null; detail: string | null; file_id: string; artifact_id: string | null; source_id: string;
  peer: string | null; thread: string | null; direction: "in" | "out" | null; status: string | null; duration_s: number | null; has_gps: boolean; note: string | null; contact: string | null;
};
type Hist = { unit: "hour" | "day" | "week" | "month" | null; total: number; from: string | null; to: string | null; buckets: { b: string; counts: Record<string, number> }[] };

export const KINDS: { k: string; label: string; color: string; icon: typeof ImageIcon }[] = [
  { k: "photo", label: "Ảnh", color: "#60a5fa", icon: ImageIcon },
  // Tím dành cho nội dung AI, cam cho hành động (DESIGN.md) — loại sự kiện không dùng hai màu này.
  { k: "video", label: "Video", color: "#818cf8", icon: Film },
  { k: "message", label: "Tin nhắn", color: "#34d399", icon: MessageSquare },
  { k: "call", label: "Cuộc gọi", color: "#fb7185", icon: Phone },
  { k: "web_visit", label: "Truy cập web", color: "#f472b6", icon: Globe },
  { k: "web_download", label: "Tải xuống", color: "#e879f9", icon: Download },
  { k: "email", label: "Email", color: "#22d3ee", icon: Mail },
  { k: "location", label: "Vị trí", color: "#fbbf24", icon: MapPin },
];
const K = Object.fromEntries(KINDS.map((x) => [x.k, x]));
const UNIT_MS = { hour: 3_600_000, day: 86_400_000, week: 7 * 86_400_000 } as const;
const UNIT_LABEL = { hour: "giờ", day: "ngày", week: "tuần", month: "tháng" } as const;
function bucketEnd(b: string, unit: NonNullable<Hist["unit"]>): string {
  const d = new Date(b);
  if (unit === "month") {
    // b có dạng YYYY-MM-01T00:00:00+07:00 → đầu tháng sau (giờ VN)
    const [y, m] = b.slice(0, 7).split("-").map(Number);
    return `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01T00:00:00+07:00`;
  }
  return new Date(d.getTime() + UNIT_MS[unit]).toISOString();
}
const dayKey = (ts: string) => new Date(ts).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });
const hhmm = (ts: string) => new Date(ts).toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function TimelineTab() {
  const fx = useFx();
  const [kinds, setKinds] = useState<string[]>([]);
  const [q, setQ] = useState(fx.param("q") ?? "");
  const [range, setRange] = useState<{ from: string; to: string }[]>([]); // ngăn xếp phóng to
  const [hist, setHist] = useState<Hist | null>(null);
  const [items, setItems] = useState<Ev[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [hot, setHot] = useState<string | null>(null);
  const cur = range[range.length - 1];
  const qs = useCallback(
    (extra: Record<string, string> = {}) => {
      const u = new URLSearchParams({ order: "asc", limit: "300", ...extra });
      if (kinds.length) u.set("kinds", kinds.join(","));
      if (fx.sourceFilter) u.set("sourceId", fx.sourceFilter);
      if (q.trim()) u.set("q", q.trim());
      if (cur) {
        u.set("from", cur.from);
        u.set("to", cur.to);
      }
      return u.toString();
    },
    [kinds, fx.sourceFilter, q, cur]
  );
  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const [h, l] = await Promise.all([api<Hist>(`/cases/${fx.caseId}/timeline?${qs({ hist: "1" })}`), api<{ items: Ev[]; nextCursor: string | null }>(`/cases/${fx.caseId}/timeline?${qs()}`)]);
        if (!alive) return;
        setHist(h);
        setItems(l.items);
        setCursor(l.nextCursor);
        setErr(null);
      } catch (e) {
        if (alive) setErr((e as Error).message);
      } finally {
        if (alive) setLoading(false);
      }
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [fx.caseId, qs]);
  const more = async () => {
    if (!cursor) return;
    const l = await api<{ items: Ev[]; nextCursor: string | null }>(`/cases/${fx.caseId}/timeline?${qs({ cursor })}`);
    setItems((x) => [...x, ...l.items]);
    setCursor(l.nextCursor);
  };
  const open = (e: Ev) => {
    if (e.kind === "photo" || e.kind === "video") fx.select({ kind: "file", id: e.file_id });
    else if (e.kind === "message") fx.go("messages", { thread: e.thread, source: e.source_id, at: e.artifact_id });
    else if (e.kind === "call") fx.go("calls", { peer: e.peer });
    else if (e.kind === "email") fx.go("emails", { id: e.artifact_id });
    else fx.go("web-history", { q: (e.title ?? e.detail ?? "").slice(0, 60) });
  };
  const jump = (key: string) => {
    setHot(key);
    document.getElementById(`fx-tl-${key}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  };
  const toggle = (k: string) => setKinds((x) => (x.includes(k) ? x.filter((y) => y !== k) : [...x, k]));
  const max = Math.max(1, ...(hist?.buckets ?? []).map((b) => Object.values(b.counts).reduce((s, n) => s + n, 0)));
  const groups = useMemo(() => {
    const g: { day: string; items: Ev[] }[] = [];
    for (const e of items) {
      const d = dayKey(e.ts);
      if (g[g.length - 1]?.day !== d) g.push({ day: d, items: [] });
      g[g.length - 1].items.push(e);
    }
    return g;
  }, [items]);

  const present = KINDS.filter((x) => (hist?.buckets ?? []).some((b) => b.counts[x.k]));
  const first = hist?.buckets[0]?.b ?? null;
  const last = hist?.buckets[hist.buckets.length - 1]?.b ?? null;

  return (
    <div className="fx-page">
      <PageHead info={<Scope summary="Mốc thời gian GHI NHẬN trong dữ liệu, hiển thị theo giờ Việt Nam — không dùng thời gian hệ thống tệp.">
        Gộp EXIF ảnh, tag video, tin nhắn, cuộc gọi, lịch sử web, email. Thời gian hệ thống tệp thường là lúc sao chép nên bị loại. Rê chuột lên giờ của một sự kiện để xem ghi chú
        múi giờ của nguồn.
      </Scope>} title="Dòng thời gian" count={loading ? null : items.length} unit="sự kiện" more={Boolean(cursor)} />
      <div className="fx-filters">
        <input className="setting-input" placeholder="Tìm tên, số, nội dung…" aria-label="Lọc dòng thời gian" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="fx-chips" role="group" aria-label="Loại sự kiện">
          {KINDS.map((x) => (
            <button key={x.k} type="button" className={`fx-chip ${kinds.includes(x.k) ? "is-on" : ""}`} aria-pressed={kinds.includes(x.k)} onClick={() => toggle(x.k)}>
              <span className="fx-dot" style={{ background: x.color }} /> {x.label}
            </button>
          ))}
        </div>
      </div>
      <ErrorBox error={err} />
      {hist && hist.total > 0 && hist.unit && (
        <Panel
          id="fx-tl-hist"
          title="Diễn biến theo kênh"
          icon={<BarChart3 size={15} aria-hidden />}
          className="fx-hist-card"
          sub={
            <>
              {hist.total.toLocaleString("vi-VN")} sự kiện · mỗi ô = 1 {UNIT_LABEL[hist.unit]} · kéo ngang trên biểu đồ để phóng to, nhấp đúp để lùi
              {!cursor && items.length > 0 ? " · đang hiện từng sự kiện" : ""}
            </>
          }
          actions={
            range.length > 0 ? (
              <>
                <IconBtn size="sm" icon={<ZoomOut size={14} aria-hidden />} label="Thu nhỏ" onClick={() => setRange((r) => r.slice(0, -1))} />
                <IconBtn size="sm" icon={<Maximize2 size={14} aria-hidden />} label="Toàn bộ" onClick={() => setRange([])} />
              </>
            ) : undefined
          }
        >
          <TimelineChart
            hist={hist}
            items={items}
            complete={!cursor}
            kinds={KINDS}
            hot={hot}
            onZoom={(from, to) => setRange((r) => [...r, { from, to }])}
            onBack={() => setRange((r) => r.slice(0, -1))}
            onPick={(e) => jump(e.key)}
          />
          <div className="fx-hist fx-hist--mini" role="list" aria-label="Biểu đồ mật độ sự kiện — bấm cột để phóng to">
            {hist.buckets.map((b) => {
              const tot = Object.values(b.counts).reduce((s, n) => s + n, 0);
              return (
                <button
                  key={b.b}
                  type="button"
                  role="listitem"
                  className="fx-hist-bar"
                  title={`${new Date(b.b).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}: ${tot} sự kiện\n${KINDS.filter((x) => b.counts[x.k]).map((x) => `${x.label}: ${b.counts[x.k]}`).join(", ")}`}
                  aria-label={`${new Date(b.b).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}: ${tot} sự kiện`}
                  onClick={() => hist.unit && setRange((r) => [...r, { from: new Date(b.b).toISOString(), to: new Date(bucketEnd(b.b, hist.unit!)).toISOString() }])}
                >
                  <span className="fx-hist-stack" style={{ height: `${(tot / max) * 100}%` }}>
                    {KINDS.filter((x) => b.counts[x.k]).map((x) => (
                      <span key={x.k} style={{ flexGrow: b.counts[x.k], background: x.color }} />
                    ))}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="fx-hist-x" aria-hidden>
            <span>{fmtTime(first).replace(/\s*00:00(:00)?$/, "")}</span>
            <span>{fmtTime(last).replace(/\s*00:00(:00)?$/, "")}</span>
          </div>
          <div className="fx-hist-foot">
            <ul className="fx-hist-legend" aria-label="Chú giải loại sự kiện">
              {present.map((x) => (
                <li key={x.k}>
                  <span className="fx-ledger-dot" style={{ background: x.color }} aria-hidden />
                  {x.label}
                </li>
              ))}
            </ul>
            {cur && (
              <p className="fx-zoom-line">
                <Crosshair size={13} aria-hidden /> Đang xem: {fmtTime(cur.from)} → {fmtTime(cur.to)}
                {range.length > 1 && <span className="fx-muted"> · mức phóng {range.length}</span>}
              </p>
            )}
          </div>
        </Panel>
      )}
      <section className="fx-panel fx-panel--flush fx-tl" aria-label="Danh sách sự kiện theo ngày">
        {groups.map((g) => (
          <section key={g.day} className="fx-tl-group">
            <h3 className="fx-h4 fx-tl-day">
              <span>{g.day}</span>
              <span className="fx-tl-day-n">{g.items.length.toLocaleString("vi-VN")} sự kiện</span>
            </h3>
            <ul className="fx-tl-list">
              {g.items.map((e) => {
                const k = K[e.kind];
                const Icon = k?.icon ?? Globe;
                return (
                  <li key={e.key} id={`fx-tl-${e.key}`}>
                    <button type="button" className={`fx-tl-item ${hot === e.key ? "is-hot" : ""}`} onClick={() => { setHot(e.key); open(e); }}>
                      <span className="mono fx-tl-time" title={e.note ?? ""}>
                        {hhmm(e.ts)}
                      </span>
                      <span className="fx-tl-kind">
                        <span className="fx-tl-ico" style={{ color: k?.color, borderColor: k?.color }}>
                          <Icon size={13} aria-hidden />
                        </span>
                        {k?.label ?? e.kind}
                        {e.direction === "out" ? <ArrowUpRight size={12} aria-label="đi" /> : e.direction === "in" ? <ArrowDownLeft size={12} aria-label="đến" /> : null}
                      </span>
                      <span className="fx-tl-main">
                        <span className="fx-strong fx-ellipsis">
                          {e.contact ? `${e.contact} (${e.peer})` : e.title}
                          {e.has_gps ? <MapPin size={12} className="fx-tl-gps" aria-label="có toạ độ" /> : null}
                        </span>
                        {e.kind === "call" ? (
                          <span className="fx-muted">
                            {e.status ?? ""}
                            {e.duration_s ? ` · ${fmtClock(e.duration_s)}` : ""}
                          </span>
                        ) : e.detail ? (
                          <span className="fx-muted fx-ellipsis">{e.detail}</span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {!loading && !items.length && <p className="setting-empty fx-pad-x">Không có sự kiện nào có mốc thời gian trong phạm vi này.</p>}
        {loading && <p className="setting-hint fx-pad-x">Đang tải…</p>}
        <ListFoot shown={items.length} unit="sự kiện" onMore={cursor ? more : null} />
      </section>
    </div>
  );
}
