"use client";

import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { AudioLines, CalendarRange, Database, FileText, Film, Filter, Image as ImageIcon, Mail, ChartPie, MonitorSmartphone, Type, File, Archive, FileQuestion, FolderOpen } from "lucide-react";
import { api, CASE_STATUS, CATEGORY_LABEL, fmtBytes, fmtNum } from "../api";
import { useFx } from "../context";
import { CAT_COLOR, ErrorBox, Panel } from "../ui";
import { DeviceGrid, EntityTypesCard, SensorTimelineCard, SubjectsCard, SummaryCard, TimelineCard, TopPeers, TopPersons } from "./OverviewCards";

type Stats = {
  totals: { files: number; top_files: number; original_bytes: string; all_bytes: string; duplicate_files: number };
  byCategory: { category: string; n: number; bytes: string }[];
  byStatus: { status: string; n: number }[];
  jobs: { step: string; status: string; n: number }[];
  sources: { id: string; code: string; name: string; device_type: string; status: string; received_at: string; files: number; bytes: string }[];
  bookmarks: number;
  disk: { total: number; free: number };
};
type Inventory = {
  records: Record<string, number>;
  faces: number;
  persons: number;
  geo: number;
  subjects: number | null;
  reports: Record<string, number>;
  deleted?: Record<string, number>;
};
type Hist = { unit: "hour" | "day" | "week" | "month" | null; total: number; from: string | null; to: string | null; buckets: { b: string; counts: Record<string, number> }[] };


const fmtDate = (t: string | null | undefined) =>
  t ? new Date(t).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric" }) : "—";

const CAT_ICON: Record<string, ReactNode> = {
  text: <Type size={14} />, image: <ImageIcon size={14} />, database: <Database size={14} />, other: <File size={14} />, archive: <Archive size={14} />,
  document: <FileText size={14} />, audio: <AudioLines size={14} />, video: <Film size={14} />, email: <Mail size={14} />, unknown: <FileQuestion size={14} />,
};
/** Loại tệp → bộ lọc loại của trang Tìm kiếm (chỉ các loại trang đó có; còn lại mở Tìm kiếm không lọc). */
const SEARCH_KIND: Record<string, string> = { image: "image", video: "video", document: "document", audio: "audio", email: "email" };

/** Dashboard vụ án (trang Hồ sơ phân tích). tools: ô lọc nguồn + ô tìm trong hồ sơ (dựng ở ForensicView). */
export function OverviewTab({ tools }: { tools?: ReactNode }) {
  const fx = useFx();
  const [s, setS] = useState<Stats | null>(null);
  const [inv, setInv] = useState<Inventory | null>(null);
  const [hist, setHist] = useState<Hist | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // lát đang trỏ trên vòng phân bố (x < 0: trỏ từ chú thích → chỉ làm nổi bật, không hiện chú giải nổi)
  const [catHover, setCatHover] = useState<{ i: number; x: number; y: number } | null>(null);
  const busy = fx.busyJobs > 0;

  useEffect(() => {
    let alive = true;
    const src = fx.sourceFilter ? `sourceId=${encodeURIComponent(fx.sourceFilter)}` : "";
    const load = async () => {
      try {
        const [a, b, c] = await Promise.all([
          api<Stats>(`/cases/${fx.caseId}/stats`),
          api<Inventory>(`/cases/${fx.caseId}/inventory${src ? `?${src}` : ""}`),
          api<Hist>(`/cases/${fx.caseId}/timeline?hist=1${src ? `&${src}` : ""}`),
        ]);
        if (!alive) return;
        setS(a);
        setInv(b);
        setHist(c);
        setErr(null);
      } catch (e) {
        if (alive) setErr((e as Error).message);
      }
    };
    void load();
    // Chỉ làm mới định kỳ khi hồ sơ còn tác vụ chạy nền — số liệu tĩnh thì không hỏi lại.
    const t = busy ? setInterval(load, 10000) : null;
    return () => {
      alive = false;
      if (t) clearInterval(t);
    };
  }, [fx.caseId, fx.sourceFilter, busy]);

  const c = fx.current;

  if (err && !s) return <ErrorBox error={err} />;
  if (!s || !c) return <p className="setting-hint">Đang tải số liệu…</p>;

  const go = (tab: string, p?: Record<string, string | null>) => () => fx.go(tab, p);
  const cats = [...s.byCategory].sort((x, y) => y.n - x.n);
  const catTotal = cats.reduce((a, x) => a + x.n, 0);
  // Góc mỗi lát = phần cộng dồn của các loại đứng trước (không gán lại biến trong lúc render).
  const segs = cats.map((x, i) => {
    const before = cats.slice(0, i).reduce((a, y) => a + y.n, 0);
    const deg = (n: number) => (n / Math.max(1, catTotal)) * 360;
    return { x, k: x.category || "unknown", from: deg(before), to: deg(before + x.n) };
  });
  const ring = segs
    .map((g, i) => {
      const col = CAT_COLOR[g.k] ?? CAT_COLOR.other;
      return `${catHover && catHover.i !== i ? `color-mix(in srgb, ${col} 28%, transparent)` : col} ${g.from}deg ${g.to}deg`;
    })
    .join(", ");
  const pct = (n: number) => (catTotal ? ((n / catTotal) * 100).toFixed(1).replace(".", ",") : "0");
  // Rê chuột trên vòng: tính góc (0° ở đỉnh, theo chiều kim đồng hồ — giống conic-gradient) → lát tương ứng.
  const onRingMove = (e: MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    const dist = Math.hypot(dx, dy);
    if (dist < r.width * 0.32 || dist > r.width / 2) return setCatHover(null);
    const ang = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
    const i = segs.findIndex((g) => ang >= g.from && ang < g.to);
    setCatHover(i < 0 ? null : { i, x: e.clientX - r.left, y: e.clientY - r.top });
  };
  const hov = catHover ? segs[catHover.i] : null;

  return (
    <div className="fx-page fx-ov fx-ov2">
      {/* Đầu dashboard: hồ sơ · trạng thái · lọc nguồn / tìm · khoảng thời gian dữ liệu · dung lượng gốc */}
      <header className="fx-ov2-head">
        <span className="fx-ov2-ico" aria-hidden>
          <FolderOpen size={22} />
        </span>
        <h2 className="fx-ov2-name" title={c.name}>
          {c.name}
        </h2>
        <span className="mono fx-ov2-code">· {c.code}</span>
        <span className={`fx-ov2-status is-${c.status}`}>
          <span className="fx-ov2-dot" aria-hidden />
          {CASE_STATUS[c.status] ?? c.status}
        </span>
        {c.purged_at && <span className="fx-badge fx-badge--accent">Đã xoá dữ liệu</span>}
        <div className="fx-ov2-tools">{tools}</div>
        <span className="fx-ov2-meta" title="Khoảng thời gian dữ liệu ghi nhận (EXIF, tin nhắn, cuộc gọi, web, email)">
          <CalendarRange size={16} aria-hidden /> {fmtDate(hist?.from)} ~ {fmtDate(hist?.to)}
        </span>
        <span className="fx-ov2-meta" title="Dữ liệu gốc">
          <Database size={16} aria-hidden /> {fmtBytes(s.totals.original_bytes)}
        </span>
        {fx.sourceFilter && (
          <span className="fx-ov2-meta fx-text-yellow">
            <Filter size={14} aria-hidden /> 1 nguồn
          </span>
        )}
      </header>
      {err && <ErrorBox error={err} />}

      {/* Lưới 4 × 2 (14/12/2026) */}
      <div className="fx-ovd fx-ovd4">
        <SubjectsCard />
        <TopPeers />
        <TopPersons faces={inv?.faces ?? null} />
        <TimelineCard total={hist?.total ?? null} />
        <Panel title="Thiết bị thu giữ" icon={<MonitorSmartphone size={15} aria-hidden />} className="fx-area-devs" actions={<span className="fx-badge">{fmtNum(s.sources.length)}</span>}>
          {s.sources.length === 0 ? <p className="setting-empty">Chưa có nguồn dữ liệu.</p> : <DeviceGrid sources={s.sources} />}
        </Panel>
        <Panel title="Phân bố dữ liệu theo loại" icon={<ChartPie size={15} aria-hidden />} className="fx-area-cats">
          <div className="fx-ovdonut">
            <div
              className="fx-ovdonut-ring"
              style={{ background: `conic-gradient(${ring})` }}
              role="img"
              aria-label={`${fmtNum(catTotal)} tệp theo loại`}
              onMouseMove={onRingMove}
              onMouseLeave={() => setCatHover(null)}
            >
              <div className="fx-ovdonut-c">
                {hov ? (
                  <>
                    <b>{pct(hov.x.n)}%</b>
                    <span>{CATEGORY_LABEL[hov.k] ?? hov.k}</span>
                  </>
                ) : (
                  <>
                    <b>{fmtNum(catTotal)}</b>
                    <span>Tệp</span>
                  </>
                )}
              </div>
              {hov && catHover && catHover.x >= 0 && (
                <div className="fx-ovdonut-tip" style={{ left: catHover.x, top: catHover.y }} role="tooltip">
                  <span className="fx-ovdonut-tip-dot" style={{ background: CAT_COLOR[hov.k] ?? CAT_COLOR.other }} aria-hidden />
                  <b>{CATEGORY_LABEL[hov.k] ?? hov.k}</b>
                  <span>
                    {fmtNum(hov.x.n)} tệp · {pct(hov.x.n)}% · {fmtBytes(hov.x.bytes)}
                  </span>
                </div>
              )}
            </div>
            <ul className="fx-ovdonut-legend">
              {cats.map((x, i) => {
                const k = x.category || "unknown";
                return (
                  <li key={k} className={catHover?.i === i ? "is-on" : undefined}>
                    <button type="button" onMouseEnter={() => setCatHover({ i, x: -1, y: -1 })} onMouseLeave={() => setCatHover(null)} onFocus={() => setCatHover({ i, x: -1, y: -1 })} onBlur={() => setCatHover(null)} onClick={go("search", { kind: SEARCH_KIND[k] ?? null })} title={`${CATEGORY_LABEL[k] ?? k}: ${fmtNum(x.n)} tệp — bấm để mở Tìm kiếm${SEARCH_KIND[k] ? " " : ""}${SEARCH_KIND[k] ? `(lọc "${SEARCH_KIND[k]}")` : ""}`}>
                      <span className="fx-ovcat-ico" style={{ ["--cat" as string]: CAT_COLOR[k] ?? CAT_COLOR.other }} aria-hidden>
                        {CAT_ICON[k] ?? CAT_ICON.other}
                      </span>
                      <span className="fx-ovdonut-name">{CATEGORY_LABEL[k] ?? k}</span>
                      <b>{fmtNum(x.n)}</b>
                      <span className="fx-muted">({pct(x.n)}%)</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </Panel>
        <EntityTypesCard />
        <SensorTimelineCard />
        <SummaryCard name={c.name} description={c.description} caseRow={c} devices={s.sources.length} files={s.totals.files} bytes={s.totals.original_bytes} events={hist?.total ?? null} from={hist?.from ?? null} to={hist?.to ?? null} />
      </div>
    </div>
  );
}
