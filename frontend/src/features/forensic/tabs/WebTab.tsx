"use client";

/**
 * Tab Lịch sử web — đọc thói quen lên mạng của đối tượng: hoạt động theo ngày/giờ (đêm khuya nổi bật), tên miền hay vào,
 * dòng thời gian gom theo ngày (lượt liên tiếp cùng trang gộp ×N), tải xuống kèm tệp lưu. Địa chỉ CHỈ hiển thị dạng chữ —
 * không có liên kết mở trang (tránh truy cập trang của đối tượng từ máy phân tích).
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Check, Copy, Download, Filter, Globe, Moon, RotateCcw, Search, X } from "lucide-react";
import { api, fmtBytes, fmtNum } from "../api";
import { useFx } from "../context";
import { AddToReport } from "../AddToReport";
import { ErrorBox, ListFoot, Marked, Scope } from "../ui";
import { APP_LABEL, PARSER_NOTE, Prov, type Art } from "./CommsTabs";
import "./web.css";

type Item = {
  id: string;
  kind: "web_visit" | "web_download";
  app: string;
  ts: string | null;
  ts_raw: string | null;
  url: string | null;
  title: string | null;
  extra: { bytes?: number | null; mime?: string | null; tab_url?: string | null } | null;
  record_ref: Art["record_ref"];
  file_id: string;
  source_id: string;
  domain: string | null;
  file_name: string;
  file_path: string;
};
type Stats = {
  visits: number;
  downloads: number;
  domains: number;
  days: number;
  night: number;
  apps: { app: string; n: number }[];
  top: { domain: string | null; n: number; pages: number; last: string | null }[];
  daily: { day: string; n: number; night: number }[];
  hours: number[];
};
type Res = { items: Item[]; nextCursor: string | null; stats?: Stats };

const TZ = { timeZone: "Asia/Ho_Chi_Minh" } as const;
const dayKey = (t: string | null) => (t ? new Date(t).toLocaleDateString("en-CA", TZ) : "");
const clock = (t: string | null) => (t ? new Date(t).toLocaleTimeString("vi-VN", { ...TZ, hour: "2-digit", minute: "2-digit", hour12: false }) : "--:--");
const hourOf = (t: string | null) => (t ? Number(new Date(t).toLocaleString("en-GB", { ...TZ, hour: "2-digit", hour12: false })) % 24 : -1);
const isNight = (t: string | null) => {
  const h = hourOf(t);
  return h >= 22 || (h >= 0 && h < 5);
};
const dayTitle = (d: string) =>
  d ? new Date(`${d}T00:00:00+07:00`).toLocaleDateString("vi-VN", { ...TZ, weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" }) : "Không rõ thời gian";
const shortDay = (d: string) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "");
const hue = (s: string) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % 360;
};
const pathOf = (url: string | null) => {
  if (!url) return "";
  const m = url.match(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]+(.*)$/i);
  return m ? m[1] || "/" : url;
};
const baseName = (p: string | null) => (p ? p.split(/[\\/]/).pop() || p : "");

/** Ô chữ cái đại diện tên miền — màu theo băm tên miền, ổn định giữa các lần xem. */
function DomainTile({ domain, size = 30 }: { domain: string | null; size?: number }) {
  const d = domain ?? "?";
  const label = d.replace(/^(m|mobile|web)\./, "").charAt(0).toUpperCase() || "?";
  return (
    <span className="fx-wb-tile" style={{ ["--h" as string]: hue(d), width: size, height: size }} aria-hidden>
      {label}
    </span>
  );
}

/** Lượt liên tiếp cùng một địa chỉ trong cùng ngày → một dòng ×N. */
type Group = { key: string; items: Item[] };
function groupRuns(items: Item[]) {
  const days: { day: string; groups: Group[]; n: number }[] = [];
  for (const it of items) {
    const d = dayKey(it.ts);
    let day = days[days.length - 1];
    if (!day || day.day !== d) days.push((day = { day: d, groups: [], n: 0 }));
    day.n++;
    const g = day.groups[day.groups.length - 1];
    if (g && it.kind === "web_visit" && g.items[0].kind === "web_visit" && g.items[0].url === it.url) g.items.push(it);
    else day.groups.push({ key: it.id, items: [it] });
  }
  return days;
}

export function WebTab() {
  const fx = useFx();
  const [kw, setKw] = useState(fx.param("q") ?? "");
  const [sub, setSub] = useState("");
  const [app, setApp] = useState("");
  const [domain, setDomain] = useState("");
  const [day, setDay] = useState("");
  const [night, setNight] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const listRef = useRef<HTMLDivElement>(null);

  const qs = (cur?: string | null) => {
    const u = new URLSearchParams({ limit: "200" });
    if (fx.sourceFilter) u.set("sourceId", fx.sourceFilter);
    if (kw.trim()) u.set("q", kw.trim());
    if (sub) u.set("sub", sub);
    if (app) u.set("app", app);
    if (domain) u.set("domain", domain);
    if (day) u.set("day", day);
    if (night) u.set("night", "1");
    if (cur) u.set("cursor", cur);
    return u.toString();
  };
  const key = qs();

  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const r = await api<Res>(`/cases/${fx.caseId}/web?${key}`);
        if (!alive) return;
        setItems(r.items);
        setCursor(r.nextCursor);
        if (r.stats) setStats(r.stats);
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
  }, [fx.caseId, key]);

  const more = async () => {
    if (!cursor) return;
    const r = await api<Res>(`/cases/${fx.caseId}/web?${qs(cursor)}`);
    setItems((x) => [...x, ...r.items]);
    setCursor(r.nextCursor);
  };

  const filtered = Boolean(kw.trim() || sub || app || domain || day || night);
  const reset = () => {
    setKw("");
    setSub("");
    setApp("");
    setDomain("");
    setDay("");
    setNight(false);
  };
  const terms = kw.trim() ? [kw.trim()] : [];
  const days = useMemo(() => groupRuns(items), [items]);
  const s = stats;
  const total = s ? s.visits + s.downloads : null;
  const topMax = Math.max(1, ...(s?.top.map((t) => t.n) ?? [1]));

  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>(".fx-wb-row") ?? []);
    if (!rows.length) return;
    e.preventDefault();
    const i = rows.findIndex((r) => r === document.activeElement);
    const n = e.key === "ArrowDown" ? Math.min(rows.length - 1, i + 1) : Math.max(0, i - 1);
    rows[n].focus();
    rows[n].scrollIntoView({ block: "nearest" });
  };

  const LEDGER = [
    { k: "all", label: "bản ghi web", v: total, on: !sub && !night, click: () => (setSub(""), setNight(false)), icon: Globe },
    { k: "visit", label: "Lượt truy cập", v: s?.visits ?? null, on: sub === "web_visit", click: () => setSub(sub === "web_visit" ? "" : "web_visit"), icon: Globe },
    { k: "dl", label: "Tải xuống", v: s?.downloads ?? null, on: sub === "web_download", click: () => setSub(sub === "web_download" ? "" : "web_download"), icon: Download },
    { k: "night", label: "Đêm khuya 22h–5h", v: s?.night ?? null, on: night, click: () => setNight(!night), icon: Moon },
  ];

  return (
    <div className="fx-page fx-wb">
      <header className="fx-wb-head">
        <div className="fx-wb-title">
          <h2 className="fx-h2">Lịch sử web</h2>
          <Scope summary="Chrome / Edge, Firefox, Safari. Địa chỉ web chỉ hiển thị dạng chữ, KHÔNG mở được từ đây — tránh truy cập trang của đối tượng từ máy phân tích.">{PARSER_NOTE}</Scope>
        </div>
        <label className="fx-wb-search">
          <Search size={15} aria-hidden />
          <input
            value={kw}
            onChange={(e) => setKw(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setKw("");
              if (e.key === "ArrowDown") {
                e.preventDefault();
                listRef.current?.querySelector<HTMLButtonElement>(".fx-wb-row")?.focus();
              }
            }}
            placeholder="Tìm tiêu đề trang hoặc địa chỉ…"
            aria-label="Lọc lịch sử web"
          />
          {kw && (
            <button type="button" className="fx-wb-clear" onClick={() => setKw("")} aria-label="Xoá từ khoá">
              <X size={13} aria-hidden />
            </button>
          )}
        </label>
      </header>

      <div className="fx-wb-ledger" role="toolbar" aria-label="Lọc nhanh">
        {LEDGER.map((l) => (
          <button
            key={l.k}
            type="button"
            className={`fx-wb-stat fx-wb-stat--${l.k} ${l.on ? "is-on" : ""}`}
            onClick={l.click}
            aria-pressed={l.on}
            disabled={!l.on && l.v === 0}
          >
            <l.icon size={14} aria-hidden />
            <span className="fx-wb-stat-v">{l.v === null ? "—" : fmtNum(l.v)}</span>
            <span className="fx-wb-stat-l">
              {l.label}
              {l.k === "all" && s ? ` · ${fmtNum(s.domains)} tên miền · ${fmtNum(s.days)} ngày` : ""}
            </span>
          </button>
        ))}
      </div>

      {s && s.daily.length > 0 && <Activity s={s} day={day} setDay={setDay} />}

      <div className="fx-wb-body">
        <aside className="fx-wb-facets" aria-label="Bộ lọc">
          <section>
            <h3 className="fx-wb-fh">
              Tên miền hay vào <span>{s ? fmtNum(s.domains) : ""}</span>
            </h3>
            <ul className="fx-wb-domains">
              {(s?.top ?? []).map((t) => {
                const d = t.domain ?? "";
                const on = domain === d;
                return (
                  <li key={d}>
                    <button type="button" className={`fx-wb-dom ${on ? "is-on" : ""}`} onClick={() => setDomain(on ? "" : d)} aria-pressed={on} title={`${d}\n${fmtNum(t.n)} lượt · ${fmtNum(t.pages)} trang khác nhau`}>
                      <DomainTile domain={d} size={22} />
                      <span className="fx-wb-dom-n">{d || "(không rõ)"}</span>
                      <b>{fmtNum(t.n)}</b>
                      <i style={{ width: `${(t.n / topMax) * 100}%` }} aria-hidden />
                    </button>
                  </li>
                );
              })}
              {!s && <li className="fx-wb-fskel" aria-hidden />}
            </ul>
          </section>
          {s && s.apps.length > 0 && (
            <section>
              <h3 className="fx-wb-fh">Trình duyệt</h3>
              <ul className="fx-wb-apps">
                {s.apps.map((x) => {
                  const on = app === x.app;
                  return (
                    <li key={x.app}>
                      <button type="button" className={`fx-wb-dom ${on ? "is-on" : ""}`} onClick={() => setApp(on ? "" : x.app)} aria-pressed={on}>
                        <span className="fx-wb-dom-n">{APP_LABEL[x.app] ?? x.app}</span>
                        <b>{fmtNum(x.n)}</b>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </aside>

        <section className="fx-wb-main" aria-label="Dòng thời gian truy cập">
          <ErrorBox error={err} />
          <div className="fx-wb-sum">
            <span>
              {loading && !items.length ? (
                "Đang tải…"
              ) : (
                <>
                  <b>{fmtNum(items.length)}</b>
                  {cursor ? "+" : ""} bản ghi{filtered ? " khớp bộ lọc" : ""}
                </>
              )}
            </span>
            {filtered && (
              <span className="fx-wb-chips">
                {domain && <Chip label={domain} onX={() => setDomain("")} />}
                {day && <Chip label={`Ngày ${shortDay(day)}/${day.slice(0, 4)}`} onX={() => setDay("")} />}
                {app && <Chip label={APP_LABEL[app] ?? app} onX={() => setApp("")} />}
                <button type="button" className="fx-wb-reset" onClick={reset}>
                  <RotateCcw size={12} aria-hidden /> Bỏ lọc
                </button>
              </span>
            )}
          </div>
          <div className={`fx-wb-list ${loading && items.length ? "is-stale" : ""}`} ref={listRef} onKeyDown={onListKey}>
            {loading && !items.length && Array.from({ length: 6 }, (_, i) => <span key={i} className="fx-wb-skel" aria-hidden />)}
            {days.map((d) => (
              <section key={d.day || "none"} className="fx-wb-day" aria-label={dayTitle(d.day)}>
                <h4 className="fx-wb-dayh">
                  <span className="fx-wb-cap">{dayTitle(d.day)}</span>
                  <span>{fmtNum(d.n)} bản ghi</span>
                </h4>
                {d.groups.map((g) => (
                  <Row
                    key={g.key}
                    g={g}
                    terms={terms}
                    open={open === g.key}
                    onToggle={() => setOpen(open === g.key ? null : g.key)}
                    onDomain={(x) => setDomain(x)}
                    onSamePage={(u) => setKw(u)}
                  />
                ))}
              </section>
            ))}
            {!loading && !items.length && !err && (
              <div className="fx-wb-empty">
                <Globe size={28} aria-hidden />
                <p>{filtered ? "Không có bản ghi khớp bộ lọc." : "Hồ sơ chưa có lịch sử web (chưa tìm thấy CSDL trình duyệt)."}</p>
                {filtered && (
                  <button type="button" className="setting-btn fx-btn-sm" onClick={reset}>
                    <RotateCcw size={13} aria-hidden /> Bỏ mọi bộ lọc
                  </button>
                )}
              </div>
            )}
          </div>
          <ListFoot shown={items.length} unit="bản ghi" onMore={cursor ? more : null} />
        </section>
      </div>
    </div>
  );
}

function Chip({ label, onX }: { label: string; onX: () => void }) {
  return (
    <span className="fx-wb-chip">
      {label}
      <button type="button" onClick={onX} aria-label={`Bỏ lọc ${label}`}>
        <X size={11} aria-hidden />
      </button>
    </span>
  );
}

/** Hoạt động theo ngày (bấm cột = lọc ngày) + phân bố theo giờ trong ngày. */
function Activity({ s, day, setDay }: { s: Stats; day: string; setDay: (d: string) => void }) {
  const cols = useMemo(() => {
    const have = new Map(s.daily.map((d) => [d.day, d]));
    const first = new Date(`${s.daily[0].day}T00:00:00Z`).getTime();
    const last = new Date(`${s.daily[s.daily.length - 1].day}T00:00:00Z`).getTime();
    const span = Math.round((last - first) / 86400000) + 1;
    // ponytail: quá 400 ngày thì chỉ vẽ ngày có dữ liệu (không chèn ngày trống) — đổi sang gộp theo tuần nếu cần xem nhiều năm.
    if (span > 400) return s.daily;
    return Array.from({ length: span }, (_, i) => {
      const k = new Date(first + i * 86400000).toISOString().slice(0, 10);
      return have.get(k) ?? { day: k, n: 0, night: 0 };
    });
  }, [s.daily]);
  const max = Math.max(1, ...cols.map((c) => c.n));
  const hmax = Math.max(1, ...s.hours);
  const peak = s.hours.indexOf(Math.max(...s.hours));
  const busiest = s.daily.reduce((a, b) => (b.n > a.n ? b : a), s.daily[0]);
  return (
    <section className="fx-wb-act" aria-label="Hoạt động">
      <div className="fx-wb-act-days">
        <div className="fx-wb-act-h">
          <span>Theo ngày</span>
          <span className="fx-wb-act-note">
            Cao nhất <b>{shortDay(busiest.day)}</b> · {fmtNum(busiest.n)} lượt
            <i className="fx-wb-key fx-wb-key--night" aria-hidden /> đêm khuya
          </span>
        </div>
        <div className="fx-wb-bars" role="group" aria-label="Số bản ghi theo ngày — bấm để lọc ngày">
          {cols.map((c) => (
            <button
              key={c.day}
              type="button"
              className={`fx-wb-bar ${day === c.day ? "is-on" : ""} ${day && day !== c.day ? "is-dim" : ""}`}
              disabled={!c.n}
              onClick={() => setDay(day === c.day ? "" : c.day)}
              title={`${dayTitle(c.day)}: ${fmtNum(c.n)} bản ghi${c.night ? ` (${fmtNum(c.night)} đêm khuya)` : ""}`}
              aria-label={`${shortDay(c.day)}: ${c.n} bản ghi`}
              aria-pressed={day === c.day}
            >
              <span style={{ height: `${(c.n / max) * 100}%` }}>
                {c.night > 0 && <i style={{ height: `${(c.night / c.n) * 100}%` }} />}
              </span>
            </button>
          ))}
        </div>
        <div className="fx-wb-axis" aria-hidden>
          <span>{shortDay(cols[0].day)}</span>
          <span>{shortDay(cols[cols.length - 1].day)}</span>
        </div>
      </div>
      <div className="fx-wb-act-hours">
        <div className="fx-wb-act-h">
          <span>Theo giờ trong ngày</span>
          <span className="fx-wb-act-note">
            Nhiều nhất <b>{peak}h–{peak + 1}h</b>
          </span>
        </div>
        <div className="fx-wb-hours" role="img" aria-label={`Phân bố theo giờ, nhiều nhất ${peak} giờ`}>
          {s.hours.map((n, h) => (
            <span key={h} className={h >= 22 || h < 5 ? "is-night" : ""} title={`${h}h–${h + 1}h: ${fmtNum(n)} bản ghi`}>
              <i style={{ height: `${(n / hmax) * 100}%` }} />
            </span>
          ))}
        </div>
        <div className="fx-wb-axis fx-wb-axis--h" aria-hidden>
          <span>0h</span>
          <span>6h</span>
          <span>12h</span>
          <span>18h</span>
          <span>24h</span>
        </div>
      </div>
    </section>
  );
}

function Row({
  g,
  terms,
  open,
  onToggle,
  onDomain,
  onSamePage,
}: {
  g: Group;
  terms: string[];
  open: boolean;
  onToggle: () => void;
  onDomain: (d: string) => void;
  onSamePage: (u: string) => void;
}) {
  const w = g.items[0];
  const n = g.items.length;
  const dl = w.kind === "web_download";
  const lastT = g.items[n - 1].ts;
  const night = g.items.some((x) => isNight(x.ts));
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(w.url ?? "");
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      /* clipboard bị chặn (HTTP) — người dùng vẫn bôi đen chép được */
    }
  };
  const title = dl ? baseName(w.title) : w.title;
  return (
    <div className={`fx-wb-item ${open ? "is-open" : ""}`}>
      <button type="button" className="fx-wb-row" onClick={onToggle} aria-expanded={open}>
        <span className="fx-wb-time">
          <b>{clock(w.ts)}</b>
          {n > 1 && <span>{clock(lastT)}</span>}
        </span>
        {dl ? (
          <span className="fx-wb-tile fx-wb-tile--dl" aria-hidden>
            <Download size={15} />
          </span>
        ) : (
          <DomainTile domain={w.domain} />
        )}
        <span className="fx-wb-mid">
          <span className="fx-wb-ttl">
            {dl && <span className="fx-wb-tag">Tải xuống</span>}
            <span className="fx-wb-ttl-t">{title ? <Marked text={title} terms={terms} /> : <span className="fx-wb-muted">(không có tiêu đề)</span>}</span>
          </span>
          <span className="fx-wb-url">
            <b>{w.domain ?? "—"}</b>
            <span>
              <Marked text={pathOf(w.url)} terms={terms} />
            </span>
          </span>
        </span>
        <span className="fx-wb-side">
          {night && (
            <span className="fx-wb-night" title="Trong khung 22h–5h">
              <Moon size={12} aria-hidden />
            </span>
          )}
          {n > 1 && <span className="fx-wb-runs" title={`${n} lượt liên tiếp vào cùng trang`}>×{n}</span>}
          {dl && w.extra?.bytes ? <span className="fx-wb-size">{fmtBytes(w.extra.bytes)}</span> : null}
          <span className="fx-wb-app">{APP_LABEL[w.app] ?? w.app}</span>
        </span>
      </button>
      {open && (
        <div className="fx-wb-detail">
          <div className="fx-wb-full">
            <code>{w.url ?? "—"}</code>
            <button type="button" className="fx-wb-copy" onClick={copy} aria-label="Chép địa chỉ">
              {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
              {copied ? "Đã chép" : "Chép"}
            </button>
          </div>
          <dl className="fx-wb-dl">
            {dl && (
              <>
                <dt>Lưu tại</dt>
                <dd className="mono">{w.title ?? "—"}</dd>
                {w.extra?.mime && (
                  <>
                    <dt>Kiểu tệp</dt>
                    <dd className="mono">{w.extra.mime}</dd>
                  </>
                )}
                {w.extra?.tab_url && (
                  <>
                    <dt>Từ trang</dt>
                    <dd className="mono">{w.extra.tab_url}</dd>
                  </>
                )}
              </>
            )}
            <dt>{n > 1 ? `${n} lượt` : "Thời gian"}</dt>
            <dd>
              {g.items.map((x) => (
                <span key={x.id} className="fx-wb-t" title={`Giá trị gốc: ${x.ts_raw ?? "—"}`}>
                  {clock(x.ts)}
                </span>
              ))}
            </dd>
            <dt>Nguồn</dt>
            <dd>
              <Prov a={w as unknown as Art} />
            </dd>
          </dl>
          <div className="fx-wb-acts">
            {w.domain && (
              <button type="button" className="setting-btn fx-btn-sm" onClick={() => onDomain(w.domain!)}>
                <Filter size={13} aria-hidden /> Chỉ xem {w.domain}
              </button>
            )}
            {w.url && !dl && (
              <button type="button" className="setting-btn fx-btn-sm" onClick={() => onSamePage(w.url!)}>
                <Search size={13} aria-hidden /> Mọi lượt vào trang này
              </button>
            )}
            <AddToReport compact label="+ báo cáo" block={g.items.map((x) => ({ type: "artifact" as const, artifact_id: x.id }))} />
          </div>
        </div>
      )}
    </div>
  );
}
