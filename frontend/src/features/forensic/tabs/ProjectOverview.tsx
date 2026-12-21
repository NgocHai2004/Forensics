"use client";

/**
 * Tổng quan TOÀN BỘ dự án — hiện khi chưa chọn hồ sơ.
 * Số liệu: danh sách hồ sơ (CaseRow) + API /cases/:id/stats của từng hồ sơ, cộng dồn ở trình duyệt.
 * Bố cục theo mẫu DFIS (11/12/2026): lời chào + vụ việc gần nhất · 5 KPI ·
 * Lưới 3 cột × 2 hàng: [hoạt động nạp | tình trạng hệ thống | tiến trình & trạng thái (cao 2 hàng)] · [cơ cấu dữ liệu | nguồn dữ liệu].
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  AlertTriangle, Archive, ArrowRight, AudioLines, BookUser, CalendarDays, CheckCircle2, ClipboardList, Cpu, Database, File, FileQuestion, FileText,
  FolderOpen, Folders, HardDrive, HardDriveUpload, Image as ImageIcon, Layers, Mail, MapPin, MemoryStick, MessageSquareText,
  PackageOpen, Phone, Plus, ScanFace, ScanSearch, Smartphone, Thermometer,
  TrendingUp, Type, Users, Video, Workflow,
} from "lucide-react";
import { api, CATEGORY_LABEL, fmtBytes, fmtNum } from "../api";
import { useFx } from "../context";
import { CAT_COLOR, Panel } from "../ui";
import { BrandArt } from "../brandArt";
import { devKind } from "../deviceArt";
import { FxSelect } from "../FxSelect";
import { useSessionUser } from "@/hooks/use-session-user";

type Inventory = { records: Record<string, number>; faces: number; persons: number };
type Stats = {
  totals: { files: number; top_files: number; original_bytes: string; all_bytes: string; duplicate_files: number } | null;
  byCategory: { category: string; n: number; bytes: string }[];
  byStatus: { status: string; n: number }[];
  byDay: { day: string; n: number }[];
  jobs: { step: string; status: string; n: number }[];
  stepTotals?: { step: string; total: number; done: number; error: number }[];
  sources: { id: string; code: string; name: string; device_type: string; status: string; received_at: string; files: number; bytes: string }[];
  bookmarks: number;
  disk: { total: number; free: number } | null;
  system?: { cpu: number; memTotal: number; memFree: number; temp: number | null };
};

const STATUS_PARTS: { key: string; label: string; color: string }[] = [
  { key: "done", label: "Đã xử lý", color: "#22c55e" },
  { key: "processing", label: "Đang xử lý", color: "#3b82f6" },
  { key: "pending", label: "Chờ xử lý", color: "#60a5fa" },
  { key: "warning", label: "Cảnh báo", color: "#facc15" },
  { key: "error", label: "Lỗi", color: "#ef4444" },
  { key: "unsupported", label: "Chưa hỗ trợ", color: "#94a3b8" },
  { key: "skipped", label: "Bỏ qua", color: "#64748b" },
];
const CAT_ICON: Record<string, ReactNode> = {
  text: <Type size={15} color={CAT_COLOR.text} aria-hidden />, database: <Database size={15} color={CAT_COLOR.database} aria-hidden />, image: <ImageIcon size={15} color={CAT_COLOR.image} aria-hidden />,
  other: <File size={15} color={CAT_COLOR.other} aria-hidden />, archive: <Archive size={15} color={CAT_COLOR.archive} aria-hidden />, document: <FileText size={15} color={CAT_COLOR.document} aria-hidden />,
  audio: <AudioLines size={15} color={CAT_COLOR.audio} aria-hidden />, video: <Video size={15} color={CAT_COLOR.video} aria-hidden />, email: <Mail size={15} color={CAT_COLOR.email} aria-hidden />,
  unknown: <FileQuestion size={15} color={CAT_COLOR.unknown} aria-hidden />,
};
const RANGES = [
  { value: "7", label: "7 ngày" },
  { value: "30", label: "30 ngày" },
  { value: "90", label: "90 ngày" },
];
const TZ = "Asia/Ho_Chi_Minh";
const DEVICE_SHORT: Record<string, string> = {
  android: "Android", ios: "iOS", windows: "Windows", macos: "macOS", linux: "Linux", hdd_ssd: "HDD/SSD", usb_sdcard: "USB / thẻ nhớ", other: "Khác",
};
const CHIP_ORDER = ["done", "error", "warning", "unsupported", "processing", "pending", "skipped"];
const STAGE_DEFS: { k: string; label: string; icon: ReactNode; steps: string[] }[] = [
  { k: "intake", label: "Tiếp nhận", icon: <HardDriveUpload size={15} />, steps: ["import", "verify", "identify"] },
  { k: "pre", label: "Tiền xử lý", icon: <PackageOpen size={15} />, steps: ["extract", "media", "video", "clip", "photo_labels", "photo_groups"] },
  { k: "analyze", label: "Phân tích", icon: <ScanSearch size={15} />, steps: ["faces", "vfaces", "caption", "vcaption", "audio", "docsum"] },
  { k: "extract", label: "Trích xuất", icon: <ClipboardList size={15} />, steps: ["sqlite", "email", "mfrecords", "doctext"] },
  { k: "done", label: "Hoàn tất", icon: <CheckCircle2 size={15} />, steps: [] },
];

const fmtDay = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const fmtK = (n: number) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${+(n / 1000).toFixed(1)}K` : String(n));
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
/** Bước chia trục "đẹp": 1 · 2 · 2,5 · 5 × 10^k */
function niceStep(x: number) {
  const p = 10 ** Math.floor(Math.log10(Math.max(x, 1)));
  const m = x / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}
function greeting(d: Date | null) {
  if (!d) return "Xin chào";
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: TZ }).format(d));
  return h < 11 ? "Chào buổi sáng" : h < 13 ? "Chào buổi trưa" : h < 18 ? "Chào buổi chiều" : "Chào buổi tối";
}
function whenText(d: Date) {
  const time = d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", timeZone: TZ });
  const wd = d.toLocaleDateString("vi-VN", { weekday: "long", timeZone: TZ });
  const day = d.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: TZ });
  return `${time} - ${wd.charAt(0).toUpperCase()}${wd.slice(1)}, ${day}`;
}

/** Vòng tròn chia phần (SVG). Mỗi phần có <title> để rê chuột xem số. */
function Donut({ parts, total, label, children }: { parts: { label: string; n: number; color: string }[]; total: number; label: string; children: ReactNode }) {
  const r = 42;
  const C = 2 * Math.PI * r;
  const shown = parts.filter((p) => p.n > 0);
  let acc = 0;
  return (
    <div className="fx-pv-donut" role="img" aria-label={`${label}: ${shown.map((p) => `${p.label} ${fmtNum(p.n)}`).join(", ")}`}>
      <svg viewBox="0 0 100 100" aria-hidden>
        <circle cx="50" cy="50" r={r} className="fx-pv-donut-track" />
        {total > 0 &&
          shown.map((p) => {
            const len = (p.n / total) * C;
            const el = (
              <circle key={p.label} cx="50" cy="50" r={r} stroke={p.color} strokeDasharray={`${Math.max(0, len - (shown.length > 1 ? 0.8 : 0))} ${C}`} strokeDashoffset={-acc} transform="rotate(-90 50 50)">
                <title>{`${p.label}: ${fmtNum(p.n)}`}</title>
              </circle>
            );
            acc += len;
            return el;
          })}
      </svg>
      <div className="fx-pv-donut-c">{children}</div>
    </div>
  );
}

/** Biểu đồ cột theo ngày, có trục số + vạch lưới + nhãn ngày thưa. */
function DayChart({ days }: { days: [string, number][] }) {
  const max = Math.max(1, ...days.map(([, n]) => n));
  const step = niceStep(max / 4);
  const top = step * Math.ceil(max / step);
  const ticks: number[] = [];
  for (let t = top; t >= 0; t -= step) ticks.push(t);
  const every = Math.max(1, Math.ceil(days.length / 10));
  const peak = days.reduce((a, d) => (d[1] > a[1] ? d : a), days[0]);
  const sum = days.reduce((a, [, n]) => a + n, 0);
  return (
    <div className="fx-pv-chart" role="img" aria-label={`Số tệp nạp theo ngày, ${days.length} ngày từ ${fmtDay(days[0][0])} đến ${fmtDay(days[days.length - 1][0])}: tổng ${fmtNum(sum)} tệp, cao nhất ${fmtNum(peak[1])} tệp ngày ${fmtDay(peak[0])}.`}>
      <div className="fx-pv-chart-y" aria-hidden>
        {ticks.map((t) => (
          <span key={t} style={{ bottom: `${(t / top) * 100}%` }}>
            {fmtK(t)}
          </span>
        ))}
      </div>
      <div className="fx-pv-chart-plot">
        {ticks.map((t) => (
          <i key={t} style={{ bottom: `${(t / top) * 100}%` }} aria-hidden />
        ))}
        <div className="fx-pv-chart-bars">
          {days.map(([d, n]) => (
            <span key={d} title={`${fmtDay(d)}: ${fmtNum(n)} tệp`}>
              <span style={{ height: n ? `${Math.max(1.5, (n / top) * 100)}%` : 0 }} />
            </span>
          ))}
        </div>
      </div>
      <div className="fx-pv-chart-x" aria-hidden>
        {days.map(([d], i) => (
          <span key={d}>{i % every === 0 || i === days.length - 1 ? fmtDay(d) : ""}</span>
        ))}
      </div>
    </div>
  );
}

/** Một dòng trong "Tình trạng hệ thống": biểu tượng · tên + chi tiết · thanh · %. */
function SysRow({ icon, label, detail, value, warn }: { icon: ReactNode; label: string; detail?: string; value: number | null; warn?: boolean }) {
  return (
    <li className={warn ? "is-warn" : undefined}>
      <span className="fx-pv-sys-ico" aria-hidden>
        {icon}
      </span>
      <span className="fx-pv-sys-t">
        <span>
          <b>{label}</b> {detail && <span className="fx-muted">{detail}</span>}
          {warn && <span className="fx-pv-warn"> · cao</span>}
        </span>
        {value !== null && (
          <span className="fx-pv-bar" aria-hidden>
            <span style={{ width: `${value}%` }} />
          </span>
        )}
      </span>
      <b className="fx-pv-sys-v">{value === null ? "—" : `${value}%`}</b>
    </li>
  );
}

export function ProjectOverview() {
  const fx = useFx();
  const user = useSessionUser();
  const cases = useMemo(() => fx.cases.filter((c) => !c.purged_at), [fx.cases]);
  const [stats, setStats] = useState<Record<string, Stats | null>>({});
  const [inv, setInv] = useState<Record<string, Inventory | null>>({});
  const [loading, setLoading] = useState(false);
  const [range, setRange] = useState("30");
  const [now, setNow] = useState<Date | null>(null); // null lúc render phía máy chủ → tránh lệch giờ khi hydrate

  useEffect(() => {
    const tick = () => setNow(new Date());
    const t0 = setTimeout(tick, 0);
    const t = setInterval(tick, 30_000);
    return () => {
      clearTimeout(t0);
      clearInterval(t);
    };
  }, []);

  useEffect(() => {
    if (!cases.length) return;
    let alive = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- nạp số liệu từng hồ sơ
    setLoading(true);
    Promise.all(cases.map((c) => api<Stats>(`/cases/${c.id}/stats`).then((s) => [c.id, s] as const).catch(() => [c.id, null] as const))).then((rows) => {
      if (!alive) return;
      setStats(Object.fromEntries(rows));
      setLoading(false);
    });
    // Số bản ghi trích xuất (tin nhắn, cuộc gọi…) — tải riêng, không chặn phần còn lại.
    Promise.all(cases.map((c) => api<Inventory>(`/cases/${c.id}/inventory`).then((s) => [c.id, s] as const).catch(() => [c.id, null] as const))).then((rows) => {
      if (alive) setInv(Object.fromEntries(rows));
    });
    return () => {
      alive = false;
    };
  }, [cases]);

  const agg = useMemo(() => {
    const t = { open: 0, sources: 0, files: 0, finished: 0, bytes: 0, running: 0, queued: 0, jobErr: 0 };
    const cat = new Map<string, { n: number; bytes: number }>();
    const dev = new Set<string>();
    const status = new Map<string, number>();
    const day = new Map<string, number>();
    const steps = new Map<string, { total: number; done: number; err: number }>();
    const srcs: (Stats["sources"][number] & { caseId: string; caseCode: string })[] = [];
    let disk: Stats["disk"] = null;
    let system: Stats["system"] = undefined;
    for (const c of cases) {
      if (c.status === "open" || c.status === "analyzing") t.open++;
      t.sources += c.source_count;
      t.files += c.file_count;
      t.finished += c.files_finished;
      t.bytes += Number(c.size_bytes) || 0;
      const s = stats[c.id];
      if (!s) continue;
      disk = s.disk ?? disk;
      system = s.system ?? system;
      for (const r of s.byCategory ?? []) {
        const x = cat.get(r.category) ?? { n: 0, bytes: 0 };
        x.n += r.n;
        x.bytes += Number(r.bytes) || 0;
        cat.set(r.category, x);
      }
      for (const r of s.byStatus ?? []) status.set(r.status, (status.get(r.status) ?? 0) + r.n);
      for (const r of s.byDay ?? []) day.set(r.day, (day.get(r.day) ?? 0) + r.n);
      for (const j of s.jobs ?? []) {
        if (j.status === "error") t.jobErr += j.n;
        else if (j.status === "running") t.running += j.n;
        else t.queued += j.n;
      }
      for (const r of s.stepTotals ?? []) {
        const x = steps.get(r.step) ?? { total: 0, done: 0, err: 0 };
        x.total += r.total;
        x.done += r.done;
        x.err += r.error;
        steps.set(r.step, x);
      }
      for (const src of s.sources ?? []) {
        dev.add(src.device_type);
        srcs.push({ ...src, caseId: c.id, caseCode: c.code });
      }
    }
    return {
      t,
      disk,
      system,
      devKinds: dev.size,
      alerts: srcs.filter((x) => x.status === "error" || x.status === "warning").length,
      cat: [...cat].sort((a, b) => b[1].n - a[1].n),
      status,
      days: [...day].sort((a, b) => a[0].localeCompare(b[0])),
      steps: [...steps].filter(([, v]) => v.total > 0),
      srcs: srcs.sort((a, b) => Number(b.bytes) - Number(a.bytes)),
    };
  }, [cases, stats]);

  const extracted = useMemo(() => {
    const r: Record<string, number> = {};
    let faces = 0;
    let persons = 0;
    let any = false;
    for (const x of Object.values(inv)) {
      if (!x) continue;
      any = true;
      for (const [k, n] of Object.entries(x.records ?? {})) r[k] = (r[k] ?? 0) + n;
      faces += x.faces ?? 0;
      persons += x.persons ?? 0;
    }
    if (!any) return null;
    return [
      { k: "message", label: "Tin nhắn", n: r.message ?? 0, icon: <MessageSquareText size={16} /> },
      { k: "call", label: "Cuộc gọi", n: r.call ?? 0, icon: <Phone size={16} /> },
      { k: "contact", label: "Danh bạ", n: r.contact ?? 0, icon: <BookUser size={16} /> },
      { k: "location", label: "Vị trí", n: r.location ?? 0, icon: <MapPin size={16} /> },
      { k: "faces", label: "Khuôn mặt", n: faces, icon: <ScanFace size={16} /> },
      { k: "persons", label: "Nhân vật", n: persons, icon: <Users size={16} /> },
    ];
  }, [inv]);

  const openCase = (id: string, tab = "overview") => fx.go(tab, { case: id, source: null });

  if (fx.casesLoaded && !cases.length) {
    return (
      <div className="fx-page">
        <h2 className="fx-h2">Tổng quan dự án</h2>
        <div className="fx-panel fx-empty">
          <p className="setting-empty">Chưa có hồ sơ phân tích nào.</p>
          <button type="button" className="setting-btn setting-btn--primary" onClick={() => fx.go("cases")}>
            <Plus size={15} aria-hidden /> Tạo hồ sơ
          </button>
        </div>
      </div>
    );
  }

  // N ngày liên tục, kết thúc ở ngày gần nhất có tệp (ngày trống = 0)
  const dayMap = new Map(agg.days);
  const lastDay = agg.days.length ? agg.days[agg.days.length - 1][0] : null;
  const days: [string, number][] = [];
  if (lastDay) {
    const end = Date.parse(`${lastDay}T00:00:00Z`);
    for (let i = Number(range) - 1; i >= 0; i--) {
      const d = new Date(end - i * 86_400_000).toISOString().slice(0, 10);
      days.push([d, dayMap.get(d) ?? 0]);
    }
  }
  const dayMax = Math.max(0, ...days.map(([, n]) => n));
  const daySum = days.reduce((a, [, n]) => a + n, 0);

  const dash = (v: string) => (loading ? "…" : v);
  const donePct = pct(agg.t.finished, agg.t.files);
  const pickedCase = cases.find((c) => c.id === fx.caseId) ?? null; // vụ án chọn ở ô chọn đầu trang


  const name = user?.displayName || user?.username || "";
  const kpis: { k: string; label: string; value: string; sub: ReactNode; icon: ReactNode; color: string; hot?: boolean; onOpen?: () => void }[] = [
    {
      k: "cases", label: "Hồ sơ", value: fmtNum(cases.length), color: "#4ade80", icon: <Folders size={22} aria-hidden />, onOpen: () => fx.go("cases"),
      sub: <span className="is-up"><TrendingUp size={12} aria-hidden /> {fmtNum(agg.t.open)} đang mở</span>,
    },
    { k: "sources", label: "Thiết bị", value: fmtNum(agg.t.sources), color: "#38bdf8", icon: <Smartphone size={22} aria-hidden />, sub: dash(`${fmtNum(agg.devKinds)} loại thiết bị`) },
    {
      k: "files", label: "Tệp dữ liệu", value: fmtNum(agg.t.files), color: "#fbbf24", icon: <Layers size={22} aria-hidden />, hot: true,
      sub: <span className="is-up"><TrendingUp size={12} aria-hidden /> {donePct}% đã xử lý</span>,
    },
    { k: "bytes", label: "Dung lượng", value: fmtBytes(agg.t.bytes), color: "#818cf8", icon: <Database size={22} aria-hidden />, sub: "Dữ liệu gốc" },
    {
      k: "alerts", label: "Cảnh báo", value: dash(fmtNum(agg.alerts)), color: "#facc15", icon: <AlertTriangle size={22} aria-hidden />,
      sub: dash(agg.alerts ? `${fmtNum(agg.alerts)} nguồn cần kiểm tra` : "Không có cảnh báo"),
    },
  ];
  const catTotal = agg.cat.reduce((a, [, v]) => a + v.n, 0);
  const statusParts = STATUS_PARTS.map((s) => ({ ...s, n: agg.status.get(s.key) ?? 0 })).filter((p) => p.n > 0).sort((a, b) => CHIP_ORDER.indexOf(a.key) - CHIP_ORDER.indexOf(b.key));
  const statusTotal = statusParts.reduce((a, p) => a + p.n, 0);
  const sys = agg.system;
  const memUsed = sys ? sys.memTotal - sys.memFree : 0;
  const diskUsed = agg.disk ? agg.disk.total - agg.disk.free : 0;
  const catParts = agg.cat.map(([k, v]) => ({ label: CATEGORY_LABEL[k] ?? k, n: v.n, color: CAT_COLOR[k] ?? CAT_COLOR.other }));
  // Gom 19 bước worker vào 5 giai đoạn (bước lạ → "Phân tích"); "Hoàn tất" tính theo tệp.
  const stageAgg = STAGE_DEFS.map((s) => ({ ...s, total: 0, done: 0, err: 0 }));
  for (const [k, v] of agg.steps) {
    const i = STAGE_DEFS.findIndex((s) => s.steps.includes(k));
    const s = stageAgg[i >= 0 ? i : 2];
    s.total += v.total;
    s.done += v.done;
    s.err += v.err;
  }
  const last = stageAgg[stageAgg.length - 1];
  last.total = agg.t.files;
  last.done = agg.t.finished;

  return (
    <div className="fx-page fx-proj fx-pv">
      <div className="fx-page-head fx-pv-head">
        <div className="fx-pv-hello">
          <h2 className="fx-h2">
            {greeting(now)}
            {name && (
              <>
                , <span className="fx-pv-name">{name}</span>
              </>
            )}
          </h2>
          <span className="fx-pv-meta">
            <span className="fx-pv-when">
              <CalendarDays size={14} aria-hidden /> {now ? whenText(now) : "\u00a0"}
            </span>
            {pickedCase && (
              <span className="fx-pv-when">
                <FolderOpen size={14} aria-hidden /> Vụ việc: {pickedCase.code}
              </span>
            )}
          </span>
        </div>
        <div className="fx-pv-hello-art" aria-hidden>
          <img src="/forensic/laptopfp.png" alt="" width={300} height={206} />
          <img src="/forensic/phonefp.png" alt="" width={150} height={170} />
          <img src="/forensic/box.png" alt="" width={219} height={128} />
        </div>
      </div>

      <ul className="fx-proj-kpis">
        {kpis.map((x) => {
          const inner = (
            <>
              <span className="fx-kpi-ico" aria-hidden>
                {x.icon}
              </span>
              <span className="fx-kpi-label">{x.label}</span>
              <span className="fx-kpi-value">{x.value}</span>
              <span className="fx-proj-kpi-sub fx-muted">{x.sub}</span>
            </>
          );
          const cls = `fx-kpi ${x.hot ? "is-hot" : ""}`;
          const style = { ["--kpi" as string]: x.color };
          return (
            <li key={x.k}>
              {x.onOpen ? (
                <button type="button" className={cls} style={style} onClick={x.onOpen}>
                  {inner}
                </button>
              ) : (
                <div className={`${cls} is-static`} style={style}>
                  {inner}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <div className="fx-pv-row fx-pv-row--a">
        <Panel
          title={
            <>
              Hoạt động nạp dữ liệu <span className="fx-muted">({range} ngày)</span>
            </>
          }
          icon={<CalendarDays size={16} aria-hidden />}
          className="fx-pv-days"
          actions={<FxSelect id="fx-proj-range" className="fx-pv-range" value={range} options={RANGES} onChange={setRange} label="Khoảng thời gian biểu đồ" />}
        >
          {days.length ? (
            <>
              <DayChart days={days} />
              <p className="fx-pv-sum">
                <b>{fmtNum(daySum)}</b> tệp · cao nhất <b>{fmtNum(dayMax)}</b>/ngày
              </p>
            </>
          ) : (
            <p className="fx-muted">{loading ? "Đang tính…" : "Chưa có tệp."}</p>
          )}
        </Panel>

        <Panel title="Tình trạng hệ thống" icon={<Cpu size={16} aria-hidden />} className="fx-pv-sys">
          <ul className="fx-pv-syslist">
            <SysRow icon={<Cpu size={20} />} label="CPU" value={sys ? sys.cpu : null} warn={!!sys && sys.cpu >= 90} />
            <SysRow icon={<MemoryStick size={20} />} label="RAM" detail={sys ? `${fmtBytes(memUsed)} / ${fmtBytes(sys.memTotal)}` : undefined} value={sys ? pct(memUsed, sys.memTotal) : null} warn={!!sys && pct(memUsed, sys.memTotal) >= 90} />
            <li className={sys?.temp != null && sys.temp >= 85 ? "is-warn" : undefined}>
              <span className="fx-pv-sys-ico" aria-hidden>
                <Thermometer size={20} />
              </span>
              <span className="fx-pv-sys-t">
                <span>
                  <b>Nhiệt độ</b>{" "}
                  <span className="fx-muted">{sys?.temp == null ? "Không có cảm biến" : sys.temp >= 85 ? "Nóng, cần kiểm tra" : "Chưa có cảnh báo"}</span>
                </span>
              </span>
              <b className="fx-pv-sys-v">{sys?.temp == null ? "—" : `${Math.round(sys.temp)}°C`}</b>
            </li>
            <SysRow icon={<HardDrive size={20} />} label="Bộ nhớ" detail={agg.disk ? `${fmtBytes(diskUsed)} / ${fmtBytes(agg.disk.total)}` : undefined} value={agg.disk ? pct(diskUsed, agg.disk.total) : null} warn={!!agg.disk && pct(diskUsed, agg.disk.total) >= 90} />
          </ul>
        </Panel>

        <Panel title="Tiến trình & trạng thái xử lý" icon={<Workflow size={16} aria-hidden />} className="fx-pv-pipe">
          <div className="fx-pv-progress">
            <span className="fx-pv-progress-t">
              <b>{dash(fmtNum(agg.t.files))}</b>
              <span className="fx-muted"> tệp</span>
              <span className="fx-pv-vsep" aria-hidden />
              <span className="fx-muted">{dash(fmtNum(agg.t.finished))} tệp đã xử lý</span>
            </span>
            <b className="fx-pv-progress-v">{dash(`${donePct}%`)}</b>
          </div>
          {statusTotal > 0 && (
            <ul className="fx-pv-chips">
              {statusParts.map((p) => (
                <li key={p.key} style={{ ["--c" as string]: p.color }}>
                  <span className="fx-pv-chip-l">
                    <span className="fx-pv-dot" aria-hidden />
                    {p.label}
                  </span>
                  <span className="fx-pv-chip-n">
                    <b>{fmtNum(p.n)}</b>
                    <span className="fx-muted">{Math.round((p.n / statusTotal) * 1000) / 10}%</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <h4 className="fx-pv-sub">Theo bước xử lý</h4>
          <ul className="fx-pv-stage">
            {stageAgg.map((s) => {
              const sp = pct(s.done, s.total);
              return (
                <li key={s.k} className={s.err ? "is-err" : undefined} title={`${s.label}: ${fmtNum(s.done)}/${fmtNum(s.total)} xong${s.err ? `, ${fmtNum(s.err)} lỗi` : ""}`}>
                  <span className="fx-pv-stage-ico" aria-hidden>
                    {s.icon}
                  </span>
                  <span className="fx-pv-l">{s.label}</span>
                  <b className="fx-pv-stage-n">{dash(fmtNum(s.total))}</b>
                  <b className="fx-pv-stage-p">{dash(`${sp}%`)}</b>
                  <span className="fx-pv-bar" aria-hidden>
                    <span style={{ width: `${sp}%` }} />
                  </span>
                </li>
              );
            })}
          </ul>
        </Panel>
      </div>

      <div className="fx-pv-row fx-pv-row--b">
        <Panel title="Cơ cấu dữ liệu" icon={<Layers size={16} aria-hidden />}>
          {!catTotal ? (
            <p className="fx-muted">{loading ? "Đang tính…" : "Chưa có dữ liệu."}</p>
          ) : (
            <div className="fx-pv-comp">
              <Donut parts={catParts} total={catTotal} label="Cơ cấu dữ liệu theo loại">
                <b>{fmtNum(catTotal)}</b>
                <span>Tệp</span>
              </Donut>
              <ul className="fx-pv-comp-list">
                {agg.cat.map(([k, v]) => (
                  <li key={k} style={{ ["--cat" as string]: CAT_COLOR[k] ?? CAT_COLOR.other }}>
                    <span className="fx-pv-l">{CATEGORY_LABEL[k] ?? k}</span>
                    <b>{fmtNum(v.n)}</b>
                    <span className="fx-muted">{fmtBytes(v.bytes)}</span>
                    <span className="fx-pv-comp-ico" aria-hidden>
                      {CAT_ICON[k] ?? CAT_ICON.other}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Panel>

        <section className="fx-panel fx-panel--flush" aria-label="Nguồn dữ liệu toàn dự án">
          <header className="fx-panel-head">
            <h3 className="fx-h3">
              <Database size={16} aria-hidden /> Nguồn dữ liệu toàn dự án
              <span className="fx-muted"> ({dash(fmtNum(agg.srcs.length))})</span>
            </h3>
            <button type="button" className="fx-pv-more" onClick={() => fx.go("cases")} title="Mở danh sách hồ sơ phân tích">
              Hồ sơ phân tích <ArrowRight size={14} aria-hidden />
            </button>
          </header>
          {!agg.srcs.length ? (
            <p className="fx-muted fx-pad">{loading ? "Đang tải…" : "Chưa có nguồn dữ liệu."}</p>
          ) : (
            <div className="fx-table-wrap">
              <table className="fx-table">
                <thead>
                  <tr>
                    <th>Thiết bị / Nguồn dữ liệu</th>
                    <th>Loại</th>
                    <th>Hồ sơ</th>
                    <th className="num">Tệp</th>
                    <th className="num">Dung lượng</th>
                  </tr>
                </thead>
                <tbody>
                  {agg.srcs.slice(0, 5).map((s) => {
                    const go = () => openCase(s.caseId, "sources");
                    return (
                      <tr key={s.id} tabIndex={0} className="is-clickable" onClick={go} onKeyDown={(e) => e.key === "Enter" && go()}>
                        <td className="fx-col-grow">
                          <span className="fx-proj-dev">
                            <BrandArt kind={devKind(s.device_type, s.name)} text={s.name} size={22} />
                            <span className="fx-ellipsis" title={s.name}>
                              {s.name}
                            </span>
                          </span>
                        </td>
                        <td className="fx-nowrap">{DEVICE_SHORT[s.device_type] ?? s.device_type}</td>
                        <td className="mono">{s.caseCode}</td>
                        <td className="num">{fmtNum(s.files)}</td>
                        <td className="num">{fmtBytes(Number(s.bytes))}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <Panel title="Dữ liệu trích xuất" icon={<ScanSearch size={16} aria-hidden />} className="fx-pv-extr">
          {!extracted ? (
            <p className="fx-muted">Đang tính…</p>
          ) : (
            <ul className="fx-pv-inv">
              {extracted.map((x) => (
                <li key={x.k} title={`${x.label}: ${fmtNum(x.n)}`}>
                  <span className="fx-pv-inv-ico" aria-hidden>
                    {x.icon}
                  </span>
                  <b>{fmtNum(x.n)}</b>
                  <span className="fx-pv-inv-l">{x.label}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
