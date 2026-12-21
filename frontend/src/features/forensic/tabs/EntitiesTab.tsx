"use client";

/**
 * Thực thể (học ý tưởng "đồ thị thực thể" của MiroFish, làm bằng LUẬT nội bộ): biển số xe, số tài khoản, số hoá đơn,
 * số container, CCCD/CMND rút từ nội dung hồ sơ (tin nhắn, email, tài liệu, chữ trong ảnh, ghi âm); địa danh / tổ chức
 * lấy từ tóm tắt AI. Mỗi thực thể → các lần nhắc tới, bấm mở đúng bản gốc. Căn cứ "ghi nhận" khi chữ có sẵn trong dữ
 * liệu; "AI" khi chữ do OCR / phiên âm / mô tả / tóm tắt sinh ra.
 *
 * Bố cục: nhận định nhanh → bộ lọc loại (biểu tượng) → danh sách xếp hạng | hồ sơ thực thể (chỉ số, nhịp xuất hiện,
 * thiết bị, nguồn chữ, người liên quan, thực thể đi kèm, các lần nhắc).
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  AudioLines,
  CalendarRange,
  Check,
  ChevronRight,
  Clock,
  Copy,
  FileText,
  Fingerprint,
  Globe,
  HardDrive,
  Image as ImageIcon,
  Layers,
  Link2,
  Mail,
  MessageSquare,
  Network,
  Quote,
  ScanText,
  Search,
  Sparkles,
  UserRound,
  X,
  type LucideIcon,
} from "lucide-react";
import { api, fmtNum, fmtTime } from "../api";
import { useFx } from "../context";
import { ErrorBox, IconBtn, Marked, PageHead, Scope } from "../ui";
import { ENTITY_LABEL } from "@/lib/forensic/entutil";
import { detectBrand } from "../brands";
import { ENT_MONO, entMeta } from "../entmeta";
import { BrandMark } from "./OverviewCards";

export type EntRow = { type: string; value: string; display: string; label: string; mentions: number; items: number; sources: number; recorded: number; first_ts: string | null; last_ts: string | null };
export type Mention = {
  id: string; source_id: string; source_code: string; file_id: string; name: string; path: string; artifact_id: string | null; origin: string; basis: "recorded" | "ai_suggested";
  ref: Record<string, unknown>; snippet: string; display: string; ts: string | null; artifact_kind: string | null; peer: string | null; direction: string | null; thread: string | null;
};
type Related = { type: string; value: string; display: string; shared: number; recorded: number };

const ORIGIN: Record<string, { label: string; short: string; icon: LucideIcon; ai?: boolean }> = {
  message: { label: "Tin nhắn", short: "Tin nhắn", icon: MessageSquare },
  email: { label: "Email", short: "Email", icon: Mail },
  web: { label: "Web", short: "Web", icon: Globe },
  text: { label: "Nội dung tệp", short: "Tệp", icon: FileText },
  ocr: { label: "Chữ trong ảnh (OCR)", short: "Chữ trong ảnh", icon: ScanText, ai: true },
  caption: { label: "Mô tả ảnh/video (AI)", short: "Mô tả ảnh", icon: ImageIcon, ai: true },
  transcript: { label: "Phiên âm (AI)", short: "Phiên âm", icon: AudioLines, ai: true },
  summary: { label: "Tóm tắt (AI)", short: "Tóm tắt", icon: Sparkles, ai: true },
};
const originOf = (o: string) => ORIGIN[o] ?? { label: o, short: o, icon: FileText };
/** Thực thể có trên sơ đồ quan hệ (địa danh / tổ chức quá phổ biến — chỉ xem ở đây). */
const ON_GRAPH = new Set(["plate", "bank_account", "invoice", "container", "id_card"]);
const qsOf = (o: Record<string, string | null | undefined>) => new URLSearchParams(Object.entries(o).filter((x): x is [string, string] => Boolean(x[1]))).toString();
const TZ = "Asia/Ho_Chi_Minh";
const fmtDay = (ms: number) => new Date(ms).toLocaleDateString("vi-VN", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric" });
const fmtHM = (ms: number) => new Date(ms).toLocaleTimeString("vi-VN", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
const typeLabel = (t: string) => ENTITY_LABEL[t as keyof typeof ENTITY_LABEL] ?? t;
const SORTS = [
  { k: "items", label: "Xếp theo số mục nhắc tới", icon: Layers },
  { k: "sources", label: "Xếp theo số thiết bị", icon: HardDrive },
  { k: "recent", label: "Xếp theo lần nhắc gần nhất", icon: Clock },
] as const;
type Sort = (typeof SORTS)[number]["k"];
const SORT_KEY: Record<Sort, (r: EntRow) => number> = {
  items: (r) => r.items * 1000 + r.sources,
  sources: (r) => r.sources * 1e6 + r.items,
  recent: (r) => (r.last_ts ? Date.parse(r.last_ts) : 0),
};

function TypeTile({ type, size = 32, ai }: { type: string; size?: number; ai?: boolean }) {
  const m = entMeta(type);
  return (
    <span className={`fx-entx-tile ${ai ? "is-ai" : ""}`} style={{ ["--ent" as string]: m.color, width: size, height: size }} aria-hidden>
      <m.icon size={Math.round(size * 0.5)} />
    </span>
  );
}

export function EntitiesTab() {
  const fx = useFx();
  const [all, setAll] = useState<EntRow[] | null>(null);
  const [type, setType] = useState("");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("items");
  const [cross, setCross] = useState(false);
  const [aiOnly, setAiOnly] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Chưa chọn → mở sẵn thực thể đứng đầu (không đổi URL) để khung bên phải không trống.
  const pinned = Boolean(fx.param("type") && fx.param("value"));
  const selType = fx.param("type");
  const selValue = fx.param("value");

  // Tải theo hồ sơ + tìm kiếm; lọc loại / sắp xếp làm ở máy để số đếm theo loại luôn đúng.
  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const r = await api<{ items: EntRow[] }>(`/cases/${fx.caseId}/entities?${qsOf({ q: q.trim(), sourceId: fx.sourceFilter, limit: "2000" })}`);
        if (alive) {
          setAll(r.items);
          setErr(null);
        }
      } catch (e) {
        if (alive) setErr((e as Error).message);
      }
    }, 200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [fx.caseId, q, fx.sourceFilter]);

  const stats = useMemo(() => {
    const byType: Record<string, number> = {};
    let crossN = 0;
    let aiN = 0;
    for (const r of all ?? []) {
      byType[r.type] = (byType[r.type] ?? 0) + 1;
      if (r.sources >= 2) crossN++;
      if (!r.recorded) aiN++;
    }
    return { byType, crossN, aiN };
  }, [all]);

  const items = useMemo(
    () => (all ?? []).filter((r) => (!type || r.type === type) && (!cross || r.sources >= 2) && (!aiOnly || !r.recorded)).sort((a, b) => SORT_KEY[sort](b) - SORT_KEY[sort](a)),
    [all, type, cross, aiOnly, sort],
  );
  const top = items[0];
  const curType = pinned ? selType : (top?.type ?? null);
  const curValue = pinned ? selValue : (top?.value ?? null);
  const maxItems = Math.max(1, ...items.map((r) => r.items));
  const cur = all?.find((r) => r.type === curType && r.value === curValue);
  const filtered = Boolean(type || cross || aiOnly);
  const clear = () => {
    setType("");
    setCross(false);
    setAiOnly(false);
  };

  return (
    <div className="fx-page">
      <PageHead
        info={
          <Scope summary="Biển số, số tài khoản, hoá đơn, container, CCCD được rút bằng LUẬT từ nội dung hồ sơ; địa danh / tổ chức lấy từ tóm tắt AI.">
            “Ghi nhận” = chữ có sẵn trong dữ liệu (tin nhắn, email, nội dung tệp); “AI” = chữ do OCR, phiên âm, mô tả hoặc tóm tắt sinh ra — có thể đọc sai, phải mở bản gốc đối chiếu. Trùng số không có nghĩa là cùng một đối tượng ngoài đời.
          </Scope>
        }
        title="Thực thể"
        count={all ? all.length : null}
        unit="thực thể"
        actions={
          <label className="fx-qinput fx-entx-search">
            <Search size={15} aria-hidden />
            <input placeholder="Tìm số, biển số, tên…" aria-label="Tìm thực thể" value={q} onChange={(e) => setQ(e.target.value)} />
            {q && (
              <button type="button" className="fx-ibtn fx-ibtn--sm" aria-label="Xoá tìm kiếm" title="Xoá tìm kiếm" onClick={() => setQ("")}>
                <X size={13} aria-hidden />
              </button>
            )}
          </label>
        }
      />

      <div className="fx-entx-bar">
        <div className="fx-entx-types" role="group" aria-label="Loại thực thể">
          <button type="button" className={`fx-entx-type ${!type ? "is-on" : ""}`} aria-pressed={!type} onClick={() => setType("")} title="Tất cả loại">
            <Fingerprint size={15} aria-hidden />
            <b>{fmtNum(all?.length ?? 0)}</b>
          </button>
          {Object.keys(ENTITY_LABEL).map((k) => {
            const m = entMeta(k);
            const n = stats.byType[k] ?? 0;
            return (
              <button
                key={k}
                type="button"
                className={`fx-entx-type ${type === k ? "is-on" : ""}`}
                aria-pressed={type === k}
                aria-label={`${typeLabel(k)}: ${fmtNum(n)}`}
                disabled={!n}
                onClick={() => setType(type === k ? "" : k)}
                style={{ ["--ent" as string]: m.color }}
                title={typeLabel(k)}
              >
                <m.icon size={15} aria-hidden />
                <b>{fmtNum(n)}</b>
                <span className="fx-entx-type-l">{typeLabel(k).replace(/\s*\(AI\)$/, "")}</span>
              </button>
            );
          })}
        </div>
        <div className="fx-alerts" aria-label="Nhận định nhanh">
          <button type="button" className={`fx-alert fx-alert--blue ${cross ? "is-on" : ""}`} aria-pressed={cross} disabled={!stats.crossN} onClick={() => setCross(!cross)} title="Cùng một giá trị xuất hiện trên từ 2 thiết bị trở lên — đầu mối liên kết giữa các thiết bị">
            <Link2 size={14} aria-hidden /> <b>{fmtNum(stats.crossN)}</b> liên thiết bị
          </button>
          <button type="button" className={`fx-alert fx-alert--ai ${aiOnly ? "is-on" : ""}`} aria-pressed={aiOnly} disabled={!stats.aiN} onClick={() => setAiOnly(!aiOnly)} title="Chỉ thấy trong chữ do AI / OCR / phiên âm sinh ra — cần mở bản gốc đối chiếu">
            <Sparkles size={14} aria-hidden /> <b>{fmtNum(stats.aiN)}</b> cần đối chiếu
          </button>
        </div>
      </div>

      <ErrorBox error={err} />
      <div className="fx-cq">
        <div className="fx-entx">
          <section className="fx-entx-list" aria-label="Danh sách thực thể">
            <header className="fx-entx-list-head">
              <span className="fx-muted">
                <b>{fmtNum(items.length)}</b> {filtered ? "khớp bộ lọc" : "thực thể"}
                {filtered && (
                  <button type="button" className="fx-entx-clear" onClick={clear}>
                    <X size={12} aria-hidden /> bỏ lọc
                  </button>
                )}
              </span>
              <span className="fx-igroup" role="group" aria-label="Sắp xếp">
                {SORTS.map((s) => (
                  <IconBtn key={s.k} icon={<s.icon size={14} aria-hidden />} label={s.label} size="sm" pressed={sort === s.k} onClick={() => setSort(s.k)} />
                ))}
              </span>
            </header>
            <ol className="fx-entx-rows">
              {all === null && !err && (
                <li className="fx-skel" aria-hidden>
                  <span />
                  <span />
                  <span />
                  <span />
                </li>
              )}
              {items.map((r) => {
                const on = r.type === curType && r.value === curValue;
                return (
                  <li key={`${r.type}:${r.value}`}>
                    <button
                      type="button"
                      className={`fx-entx-row ${on ? "is-selected" : ""}`}
                      aria-current={on ? "true" : undefined}
                      title={`${typeLabel(r.type)} · ${fmtNum(r.items)} mục · ${fmtNum(r.sources)} thiết bị${r.recorded ? "" : " · chỉ từ chữ AI đọc"}`}
                      onClick={() => fx.go("entities", { type: r.type, value: r.value })}
                    >
                      <TypeTile type={r.type} ai={!r.recorded} />
                      <span className="fx-entx-row-main">
                        <span className={`fx-entx-row-v ${ENT_MONO.has(r.type) ? "mono" : ""}`}>{r.display}</span>
                        <span className="fx-entx-row-bar" aria-hidden>
                          <span style={{ width: `${(r.items / maxItems) * 100}%`, background: entMeta(r.type).color }} />
                        </span>
                      </span>
                      <span className="fx-entx-row-side">
                        {r.sources >= 2 && (
                          <span className="fx-entx-flag is-cross" aria-label={`Trên ${r.sources} thiết bị`}>
                            <Link2 size={11} aria-hidden />
                            {r.sources}
                          </span>
                        )}
                        <b className="fx-entx-row-n">{fmtNum(r.items)}</b>
                      </span>
                    </button>
                  </li>
                );
              })}
              {all && !items.length && (
                <li className="fx-chat-empty">
                  <Fingerprint size={20} aria-hidden />
                  <p>{q || filtered ? "Không có thực thể khớp bộ lọc." : "Chưa rút được thực thể nào từ nội dung hồ sơ."}</p>
                </li>
              )}
            </ol>
          </section>

          <section className="fx-entx-view" aria-label="Hồ sơ thực thể">
            {curType && curValue ? (
              <EntityProfile key={`${curType}:${curValue}:${fx.sourceFilter ?? ""}`} type={curType} value={curValue} row={cur} />
            ) : (
              <div className="fx-chat-empty">
                <Fingerprint size={24} aria-hidden />
                <p>Chọn một thực thể để xem nó xuất hiện ở đâu, khi nào, cùng ai.</p>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

/** Hồ sơ một thực thể: chỉ số + nhịp xuất hiện + thiết bị + nguồn chữ + người liên quan + đi kèm + các lần nhắc. */
function EntityProfile({ type, value, row }: { type: string; value: string; row: EntRow | undefined }) {
  const fx = useFx();
  const [rows, setRows] = useState<Mention[] | null>(null);
  const [rel, setRel] = useState<Related[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [origin, setOrigin] = useState("");
  const [src, setSrc] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let alive = true;
    const base = { type, value, sourceId: fx.sourceFilter };
    api<{ items: Mention[] }>(`/cases/${fx.caseId}/entities?${qsOf({ ...base, limit: "1000" })}`)
      .then((r) => alive && setRows(r.items))
      .catch((e) => alive && setErr((e as Error).message));
    api<{ items: Related[] }>(`/cases/${fx.caseId}/entities?${qsOf({ ...base, related: "1", limit: "10" })}`)
      .then((r) => alive && setRel(r.items))
      .catch(() => alive && setRel([]));
    return () => {
      alive = false;
    };
  }, [fx.caseId, type, value, fx.sourceFilter]);

  const a = useMemo(() => {
    const byOrigin: Record<string, number> = {};
    const bySource = new Map<string, { code: string; n: number }>();
    const byPeer = new Map<string, number>();
    const times: number[] = [];
    for (const m of rows ?? []) {
      byOrigin[m.origin] = (byOrigin[m.origin] ?? 0) + 1;
      const s = bySource.get(m.source_id) ?? { code: m.source_code, n: 0 };
      s.n++;
      bySource.set(m.source_id, s);
      if (m.peer) byPeer.set(m.peer, (byPeer.get(m.peer) ?? 0) + 1);
      if (m.ts) times.push(Date.parse(m.ts));
    }
    // Nhịp xuất hiện: chia [đầu, cuối] thành tối đa 40 cột đều nhau.
    let spark: number[] = [];
    let lo = 0;
    let hi = 0;
    if (times.length) {
      lo = Math.min(...times);
      hi = Math.max(...times);
      if (times.length > 1 && hi > lo) {
        const n = Math.min(40, Math.max(12, times.length));
        spark = Array<number>(n).fill(0);
        for (const t of times) spark[Math.min(n - 1, Math.floor(((t - lo) / (hi - lo)) * n))]++;
      }
    }
    return {
      byOrigin: Object.entries(byOrigin).sort((x, y) => y[1] - x[1]),
      bySource: [...bySource.entries()].sort((x, y) => y[1].n - x[1].n),
      peers: [...byPeer.entries()].sort((x, y) => y[1] - x[1]).slice(0, 6),
      spark,
      lo,
      hi,
    };
  }, [rows]);
  const shown = useMemo(() => (rows ?? []).filter((x) => (!origin || x.origin === origin) && (!src || x.source_id === src)), [rows, origin, src]);
  const maxSpark = Math.max(1, ...a.spark);
  const m = entMeta(type);
  const display = row?.display ?? rows?.[0]?.display ?? value;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(display);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* trình duyệt chặn clipboard (HTTP / quyền) — bỏ qua */
    }
  };
  // Khoảng thời gian lấy từ chính các lần nhắc (cột first_ts của danh sách có thể rỗng với chữ AI).
  const oneDay = Boolean(a.lo) && fmtDay(a.lo) === fmtDay(a.hi);
  const span = !a.lo ? "—" : oneDay ? fmtDay(a.lo) : `${fmtDay(a.lo).slice(0, fmtDay(a.lo).slice(-4) === fmtDay(a.hi).slice(-4) ? 5 : 10)} → ${fmtDay(a.hi)}`;
  const spanSub = !a.lo ? "thời gian" : oneDay ? (a.hi > a.lo ? `${fmtHM(a.lo)} → ${fmtHM(a.hi)}` : fmtHM(a.lo)) : "khoảng thời gian";
  const axis = (ms: number) => (oneDay ? fmtHM(ms) : fmtDay(ms));

  return (
    <div className="fx-entx-prof">
      <header className="fx-entx-hero" style={{ ["--ent" as string]: m.color }}>
        <TypeTile type={type} size={46} />
        <div className="fx-entx-hero-main">
          <span className="fx-entx-hero-type">
            {typeLabel(type)}
            {row && !row.recorded && (
              <span className="fx-entx-flag is-ai" title="Chỉ thấy trong chữ do AI / OCR / phiên âm sinh ra — mở bản gốc để đối chiếu">
                <Sparkles size={11} aria-hidden /> cần đối chiếu
              </span>
            )}
          </span>
          <h3 className={`fx-entx-hero-v ${ENT_MONO.has(type) ? "mono" : ""}`}>{display}</h3>
        </div>
        <span className="fx-igroup">
          <IconBtn icon={copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />} label={copied ? "Đã chép" : "Chép giá trị"} onClick={copy} />
          {ON_GRAPH.has(type) && <IconBtn icon={<Network size={15} aria-hidden />} label="Xem trên sơ đồ quan hệ" onClick={() => fx.go("relationships", { focus: `ent:${type}:${value}` })} />}
        </span>
      </header>

      {row && (
        <ul className="fx-entx-kpis">
          <li title="Số lần nhắc tới">
            <Quote size={14} aria-hidden />
            <b>{fmtNum(row.mentions)}</b>
            <span>lần nhắc</span>
          </li>
          <li title="Số mục dữ liệu (tin nhắn / email / tệp)">
            <FileText size={14} aria-hidden />
            <b>{fmtNum(row.items)}</b>
            <span>mục</span>
          </li>
          <li title="Số thiết bị có thực thể này" className={row.sources >= 2 ? "is-cross" : undefined}>
            <HardDrive size={14} aria-hidden />
            <b>{fmtNum(row.sources)}</b>
            <span>thiết bị</span>
          </li>
          <li title={a.lo ? `${fmtTime(new Date(a.lo).toISOString())} → ${fmtTime(new Date(a.hi).toISOString())}` : "Không có mốc thời gian"}>
            <CalendarRange size={14} aria-hidden />
            <b className="fx-entx-span">{span}</b>
            <span>{spanSub}</span>
          </li>
        </ul>
      )}

      <ErrorBox error={err} />
      {!rows ? (
        !err && (
          <div className="fx-skel" aria-hidden>
            <span />
            <span />
            <span />
          </div>
        )
      ) : (
        <>
          {a.spark.length > 0 && (
            <div className="fx-entx-block">
              <div className="fx-entx-spark" role="img" aria-label={`Phân bố ${fmtNum(rows.length)} lần nhắc từ ${axis(a.lo)} đến ${axis(a.hi)}`} style={{ ["--ent" as string]: m.color }}>
                {a.spark.map((n, i) => (
                  <span key={i} className={n ? "" : "is-empty"} style={n ? { height: `${Math.max(10, (n / maxSpark) * 100)}%` } : undefined} title={n ? `${fmtNum(n)} lần` : undefined} />
                ))}
              </div>
              <div className="fx-entx-spark-x" aria-hidden>
                <span>{axis(a.lo)}</span>
                <Clock size={11} />
                <span>{axis(a.hi)}</span>
              </div>
            </div>
          )}

          <div className="fx-entx-facets">
            {a.bySource.length > 0 && (
              <Facet icon={HardDrive} title="Thiết bị">
                {a.bySource.map(([id, s]) => {
                  const sr = fx.sources.find((x) => x.id === id);
                  const brand = sr ? detectBrand(sr.name, String(sr.device_info?.model ?? "")) : null;
                  return (
                    <li key={id}>
                      <button type="button" className={`fx-entx-chip ${src === id ? "is-on" : ""}`} aria-pressed={src === id} onClick={() => setSrc(src === id ? "" : id)} title={`${sr?.name ?? s.code} — lọc các lần nhắc theo thiết bị này`}>
                        <BrandMark brand={brand} type={sr?.device_type ?? "other"} size={13} />
                        <span className="mono">{s.code}</span>
                        <b>{fmtNum(s.n)}</b>
                      </button>
                    </li>
                  );
                })}
              </Facet>
            )}
            <Facet icon={Quote} title="Xuất hiện trong">
              {a.byOrigin.map(([o, n]) => {
                const om = originOf(o);
                return (
                  <li key={o}>
                    <button type="button" className={`fx-entx-chip ${om.ai ? "is-ai" : ""} ${origin === o ? "is-on" : ""}`} aria-pressed={origin === o} onClick={() => setOrigin(origin === o ? "" : o)} title={`${om.label} — lọc các lần nhắc`}>
                      <om.icon size={13} aria-hidden />
                      <span>{om.short}</span>
                      <b>{fmtNum(n)}</b>
                    </button>
                  </li>
                );
              })}
            </Facet>
            {a.peers.length > 0 && (
              <Facet icon={UserRound} title="Người liên quan">
                {a.peers.map(([p, n]) => (
                  <li key={p}>
                    <button type="button" className="fx-entx-chip" onClick={() => fx.go("contacts", { q: p })} title={`Mở danh bạ: ${p}`}>
                      <UserRound size={13} aria-hidden />
                      <span className="mono">{p}</span>
                      <b>{fmtNum(n)}</b>
                    </button>
                  </li>
                ))}
              </Facet>
            )}
            {rel && rel.length > 0 && (
              <Facet icon={Link2} title="Hay đi cùng">
                {rel.map((r) => {
                  const rm = entMeta(r.type);
                  return (
                    <li key={`${r.type}:${r.value}`}>
                      <button
                        type="button"
                        className={`fx-entx-chip has-ent ${r.recorded ? "" : "is-ai"}`}
                        style={{ ["--ent" as string]: rm.color }}
                        onClick={() => fx.go("entities", { type: r.type, value: r.value })}
                        title={`${typeLabel(r.type)} · cùng xuất hiện trong ${fmtNum(r.shared)} mục${r.recorded ? "" : " · chỉ từ chữ AI đọc"}`}
                      >
                        <rm.icon size={13} aria-hidden />
                        <span className={ENT_MONO.has(r.type) ? "mono" : undefined}>{r.display}</span>
                        <b>{fmtNum(r.shared)}</b>
                      </button>
                    </li>
                  );
                })}
              </Facet>
            )}
          </div>

          <div className="fx-entx-block">
            <h4 className="fx-entx-h">
              <Quote size={13} aria-hidden /> Các lần nhắc <span className="fx-muted">{fmtNum(shown.length)}</span>
              {(origin || src) && (
                <button
                  type="button"
                  className="fx-entx-clear"
                  onClick={() => {
                    setOrigin("");
                    setSrc("");
                  }}
                >
                  <X size={12} aria-hidden /> bỏ lọc
                </button>
              )}
            </h4>
            <MentionRows rows={shown} />
          </div>
        </>
      )}
    </div>
  );
}

function Facet({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <div className="fx-entx-block">
      <h4 className="fx-entx-h">
        <Icon size={13} aria-hidden /> {title}
      </h4>
      <ul className="fx-entx-chips">{children}</ul>
    </div>
  );
}

function MentionRows({ rows }: { rows: Mention[] }) {
  const fx = useFx();
  const open = (m: Mention) => {
    const art = m.artifact_id;
    const kind = m.artifact_kind ?? m.origin;
    if (art && kind === "message") fx.go("messages", { thread: m.thread ?? (typeof m.ref.thread === "string" ? m.ref.thread : null), source: m.source_id, at: art });
    else if (art && kind === "email") fx.go("emails", { id: art });
    else if (art && kind === "web") fx.go("web-history", { q: m.display });
    else fx.select({ kind: "file", id: m.file_id, page: typeof m.ref.page === "number" ? m.ref.page : undefined, time: typeof m.ref.start === "number" ? m.ref.start : undefined, highlight: m.display });
  };
  if (!rows.length) return <p className="fx-muted">Không có lần nhắc nào trong phạm vi đang xem.</p>;
  return (
    <ul className="fx-entx-ms">
      {rows.map((m) => {
        const om = originOf(m.origin);
        const ai = m.basis !== "recorded";
        const who = m.artifact_kind === "message" || m.artifact_kind === "email" || m.artifact_kind === "call" ? (m.peer ?? m.name) : m.name;
        return (
          <li key={m.id}>
            <button type="button" className="fx-entx-m" onClick={() => open(m)} title={`Mở bản gốc — ${m.path}`}>
              <span className={`fx-entx-m-ico ${ai ? "is-ai" : ""}`} aria-label={`${om.label}${ai ? " — chữ do AI sinh ra, cần đối chiếu" : ""}`}>
                <om.icon size={14} aria-hidden />
              </span>
              <span className="fx-entx-m-main">
                <span className="fx-entx-m-top">
                  <span className="fx-entx-m-who">{who}</span>
                  <span className="mono fx-muted">{m.source_code}</span>
                  <span className="fx-entx-m-ts mono">{m.ts ? fmtTime(m.ts) : "—"}</span>
                </span>
                <span className="fx-entx-m-snip fx-break">
                  <Marked text={m.snippet || m.display} terms={[m.display]} />
                </span>
              </span>
              <ChevronRight size={15} aria-hidden className="fx-entx-m-go" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Các lần nhắc tới một thực thể; `only` = chỉ giữ các mục là căn cứ của một cạnh sơ đồ (dùng ở tab Mối quan hệ). */
export function MentionList({ type, value, only }: { type: string; value: string; only?: { artifacts: string[]; files: string[] } }) {
  const fx = useFx();
  const [rows, setRows] = useState<Mention[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const edgeMode = Boolean(only);
  useEffect(() => {
    let alive = true;
    api<{ items: Mention[] }>(`/cases/${fx.caseId}/entities?${qsOf({ type, value, sourceId: edgeMode ? null : fx.sourceFilter })}`)
      .then((r) => alive && setRows(r.items))
      .catch((e) => alive && setErr((e as Error).message));
    return () => {
      alive = false;
    };
  }, [fx.caseId, type, value, edgeMode, fx.sourceFilter]);
  const shown = useMemo(() => {
    if (!rows || !only) return rows;
    const a = new Set(only.artifacts);
    const f = new Set(only.files);
    return rows.filter((m) => (m.artifact_id ? a.has(m.artifact_id) : f.has(m.file_id)));
  }, [rows, only]);
  if (err) return <ErrorBox error={err} />;
  if (!shown) return <p className="fx-muted">Đang tải…</p>;
  return <MentionRows rows={shown} />;
}
