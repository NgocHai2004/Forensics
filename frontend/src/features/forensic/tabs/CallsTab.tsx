"use client";

/**
 * Cuộc gọi — nhật ký gom theo ngày + số liệu trên đúng tập đang lọc (calls/stats).
 * Mỗi dòng mở ra căn cứ bản ghi gốc (số gốc, giờ gốc, bảng #rowid, tệp CSDL); bấm một liên lạc → xem theo số đó.
 * Màu chiều gọi: đến = --fx-info · đi = --fx-ok · nhỡ/từ chối = --fx-bad (cùng chú giải ở dải hoạt động và lưới nhịp).
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowDownLeft, ArrowUpRight, BookUser, ChevronDown, MessageSquare, Phone, PhoneMissed, Search, X } from "lucide-react";
import { api, fmtNum, fmtTime } from "../api";
import { useFx } from "../context";
import { ErrorBox, ListFoot, PageHead, Scope } from "../ui";
import { APP_LABEL, Avatar, CALL_STATUS, PARSER_NOTE, Prov, qsOf, usePaged, type Art } from "./CommsTabs";
import { fmtClock } from "@/lib/forensic/audioutil";
import { callCat, catFilter, type CallCat } from "@/lib/forensic/callstats";
import "./calls.css";

type Top = { peer: string; name: string | null; n: number; n_in: number; n_out: number; n_missed: number; secs: number; last: string | null };
type Stats = {
  total: number; secs: number; peers: number; first: string | null; last: string | null;
  by: Record<CallCat, number>; apps: { app: string; n: number }[]; top: Top[];
  days: { d: string; n: number; n_missed: number }[]; heat: number[][];
};

const TZ = { timeZone: "Asia/Ho_Chi_Minh" } as const;
const dayKey = (t: string | null) => (t ? new Date(t).toLocaleDateString("en-CA", TZ) : "");
const dayLabel = (k: string) =>
  k ? new Date(`${k}T12:00:00+07:00`).toLocaleDateString("vi-VN", { ...TZ, weekday: "long", day: "numeric", month: "long", year: "numeric" }) : "Không rõ thời gian";
const clock = (t: string | null) => (t ? new Date(t).toLocaleTimeString("vi-VN", { ...TZ, hour: "2-digit", minute: "2-digit", hour12: false }) : "--:--");
const dmy = (k: string) => (k ? `${k.slice(8, 10)}/${k.slice(5, 7)}/${k.slice(0, 4)}` : "");
const dm = (k: string) => (k ? `${k.slice(8, 10)}/${k.slice(5, 7)}` : "");
/** Tổng thời lượng dạng người đọc: "11 giờ 54 phút", "7 phút", "45 giây". */
export function fmtTotal(s: number) {
  if (s < 60) return `${s} giây`;
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  return h ? `${h} giờ${m ? ` ${m} phút` : ""}` : `${m} phút`;
}
const appName = (a: string) => APP_LABEL[a] ?? a.charAt(0).toUpperCase() + a.slice(1);
const DOW = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
const DOW_FULL = ["Thứ hai", "Thứ ba", "Thứ tư", "Thứ năm", "Thứ sáu", "Thứ bảy", "Chủ nhật"];

const CAT: Record<CallCat, { label: string; short: string; Icon: typeof Phone }> = {
  in: { label: "Gọi đến", short: "Đến", Icon: ArrowDownLeft },
  out: { label: "Gọi đi", short: "Đi", Icon: ArrowUpRight },
  missed: { label: "Nhỡ · từ chối", short: "Nhỡ", Icon: PhoneMissed },
};

function useStats(url: string | null) {
  const [st, setSt] = useState<{ url: string; s: Stats | null; err: string | null } | null>(null);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const s = await api<Stats>(url);
        if (alive) setSt({ url, s, err: null });
      } catch (e) {
        if (alive) setSt({ url, s: null, err: (e as Error).message });
      }
    }, 200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [url]);
  return url && st?.url === url ? st : null;
}

/** Dải hoạt động: mỗi cột = 1 ngày (hoặc 1 tuần khi khoảng > 120 ngày), điền đủ ngày trống. */
function buckets(days: Stats["days"]) {
  if (!days.length) return { step: 1, cols: [] as { from: string; to: string; n: number; m: number }[] };
  const byDay = new Map(days.map((d) => [d.d, d]));
  const all: string[] = [];
  for (let t = Date.parse(`${days[0].d}T00:00:00Z`), end = Date.parse(`${days[days.length - 1].d}T00:00:00Z`); t <= end; t += 86_400_000) all.push(new Date(t).toISOString().slice(0, 10));
  const step = all.length > 120 ? 7 : 1;
  const cols = [];
  for (let i = 0; i < all.length; i += step) {
    const span = all.slice(i, i + step);
    let n = 0;
    let m = 0;
    for (const k of span) {
      n += byDay.get(k)?.n ?? 0;
      m += byDay.get(k)?.n_missed ?? 0;
    }
    cols.push({ from: span[0], to: span[span.length - 1], n, m });
  }
  return { step, cols };
}

function ActivityStrip({ st, from, to, onPick }: { st: Stats; from: string | null; to: string | null; onPick: (f: string | null, t: string | null) => void }) {
  const { step, cols } = useMemo(() => buckets(st.days), [st.days]);
  if (cols.length < 2) return null;
  const max = Math.max(1, ...cols.map((c) => c.n));
  return (
    <div className="fx-cl-strip" role="group" aria-label={`Số cuộc gọi theo ${step === 1 ? "ngày" : "tuần"} — bấm để lọc`}>
      <div className="fx-cl-strip-bars" style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(0, 1fr))` }}>
        {cols.map((c) => {
          const on = from === c.from && to === c.to;
          const label = `${step === 1 ? dmy(c.from) : `${dmy(c.from)} – ${dmy(c.to)}`}: ${fmtNum(c.n)} cuộc${c.m ? `, ${fmtNum(c.m)} nhỡ/từ chối` : ""}`;
          return (
            <button
              key={c.from}
              type="button"
              className={`fx-cl-col ${on ? "is-on" : ""} ${from && !on ? "is-dim" : ""}`}
              title={label}
              aria-label={label}
              aria-pressed={on}
              disabled={!c.n}
              onClick={() => (on ? onPick(null, null) : onPick(c.from, c.to))}
            >
              <span className="fx-cl-col-bar" style={{ height: `${c.n ? Math.max(8, (c.n / max) * 100) : 0}%` }}>
                {c.m > 0 && <i style={{ height: `${(c.m / c.n) * 100}%` }} />}
              </span>
            </button>
          );
        })}
      </div>
      <div className="fx-cl-strip-ax" aria-hidden>
        <span>{dm(cols[0].from)}</span>
        <span>{dm(cols[Math.floor(cols.length / 2)].from)}</span>
        <span>{dm(cols[cols.length - 1].to)}</span>
      </div>
    </div>
  );
}

function Heat({ grid }: { grid: number[][] }) {
  const max = Math.max(1, ...grid.flat());
  const busiest = useMemo(() => {
    let best = { d: 0, h: 0, n: -1 };
    grid.forEach((r, d) => r.forEach((n, h) => n > best.n && (best = { d, h, n })));
    return best;
  }, [grid]);
  return (
    <section className="fx-cl-card" aria-label="Nhịp gọi theo thứ và giờ">
      <h3 className="fx-cl-h">Nhịp gọi</h3>
      <div className="fx-cl-heat" role="img" aria-label={`Lưới số cuộc theo thứ × giờ; cao nhất ${DOW_FULL[busiest.d]} ${busiest.h}h (${busiest.n} cuộc)`}>
        {grid.map((row, d) => (
          <div key={d} className="fx-cl-heat-row">
            <span className="fx-cl-heat-d">{DOW[d]}</span>
            {row.map((n, h) => (
              <i key={h} title={`${DOW_FULL[d]} ${String(h).padStart(2, "0")}:00–${String(h + 1).padStart(2, "0")}:00 · ${n} cuộc`} style={{ ["--a" as string]: n ? 0.18 + 0.82 * (n / max) : 0 }} />
            ))}
          </div>
        ))}
        <div className="fx-cl-heat-row fx-cl-heat-ax" aria-hidden>
          <span className="fx-cl-heat-d" />
          {Array.from({ length: 24 }, (_, h) => (
            <b key={h}>{h % 6 === 0 ? h : ""}</b>
          ))}
        </div>
      </div>
      {busiest.n > 0 && (
        <p className="fx-cl-note">
          Dày nhất: <b>{DOW_FULL[busiest.d]}</b>, {String(busiest.h).padStart(2, "0")}:00–{String(busiest.h + 1).padStart(2, "0")}:00 · {busiest.n} cuộc
        </p>
      )}
    </section>
  );
}

function Mix({ i, o, m, max }: { i: number; o: number; m: number; max: number }) {
  const w = (n: number) => `${(n / Math.max(1, max)) * 100}%`;
  return (
    <span className="fx-cl-mix" aria-hidden>
      <i className="is-in" style={{ width: w(i) }} />
      <i className="is-out" style={{ width: w(o) }} />
      <i className="is-missed" style={{ width: w(m) }} />
    </span>
  );
}

function TopPeers({ top, onPick }: { top: Top[]; onPick: (peer: string) => void }) {
  if (!top.length) return null;
  const max = top[0].n;
  return (
    <section className="fx-cl-card" aria-label="Liên lạc nhiều nhất">
      <h3 className="fx-cl-h">Liên lạc nhiều nhất</h3>
      <ol className="fx-cl-top">
        {top.map((t) => (
          <li key={t.peer}>
            <button type="button" className="fx-cl-peer" onClick={() => onPick(t.peer)} title={`${t.n_in} đến · ${t.n_out} đi · ${t.n_missed} nhỡ/từ chối · tổng ${fmtTotal(t.secs)}`}>
              <Avatar label={t.name || t.peer} size={30} />
              <span className="fx-cl-peer-id">
                <span className="fx-cl-peer-n">{t.name || <span className="mono">{t.peer}</span>}</span>
                {t.name && <span className="fx-cl-peer-num mono">{t.peer}</span>}
                <Mix i={t.n_in} o={t.n_out} m={t.n_missed} max={max} />
              </span>
              <span className="fx-cl-peer-v">
                <b>{fmtNum(t.n)}</b>
                <small>{fmtTotal(t.secs)}</small>
              </span>
            </button>
          </li>
        ))}
      </ol>
      <p className="fx-cl-legend" aria-hidden>
        <span className="is-in">Đến</span>
        <span className="is-out">Đi</span>
        <span className="is-missed">Nhỡ · từ chối</span>
      </p>
    </section>
  );
}

function PeerCard({ peer, st, onClear }: { peer: string; st: Stats | null; onClear: () => void }) {
  const fx = useFx();
  const name = st?.top[0]?.name ?? null;
  return (
    <section className="fx-cl-card fx-cl-pcard" aria-label="Liên lạc đang xem">
      <div className="fx-cl-pcard-head">
        <Avatar label={name || peer} size={44} />
        <div className="fx-cl-pcard-id">
          <strong>{name || <span className="mono">{peer}</span>}</strong>
          {name && <span className="mono">{peer}</span>}
        </div>
        <button type="button" className="fx-cl-x" onClick={onClear} aria-label="Bỏ xem theo số này" title="Bỏ xem theo số này">
          <X size={16} />
        </button>
      </div>
      {st && (
        <dl className="fx-cl-pstats">
          <div>
            <dt>Cuộc gọi</dt>
            <dd>{fmtNum(st.total)}</dd>
          </div>
          <div>
            <dt>Đàm thoại</dt>
            <dd>{fmtTotal(st.secs)}</dd>
          </div>
          <div className="is-in">
            <dt>Đến</dt>
            <dd>{fmtNum(st.by.in)}</dd>
          </div>
          <div className="is-out">
            <dt>Đi</dt>
            <dd>{fmtNum(st.by.out)}</dd>
          </div>
          <div className="is-missed">
            <dt>Nhỡ · từ chối</dt>
            <dd>{fmtNum(st.by.missed)}</dd>
          </div>
          <div>
            <dt>Khoảng</dt>
            <dd>{st.first ? `${dmy(dayKey(st.first))} – ${dmy(dayKey(st.last))}` : "—"}</dd>
          </div>
        </dl>
      )}
      <div className="fx-cl-pacts">
        <button type="button" className="setting-btn" onClick={() => fx.go("messages", { q: peer })}>
          <MessageSquare size={14} aria-hidden /> Tin nhắn
        </button>
        <button type="button" className="setting-btn" onClick={() => fx.go("contacts", { q: peer })}>
          <BookUser size={14} aria-hidden /> Danh bạ
        </button>
      </div>
    </section>
  );
}

function CallRow({ c, open, max, onToggle, onPeer }: { c: Art; open: boolean; max: number; onToggle: () => void; onPeer: (p: string) => void }) {
  const fx = useFx();
  const cat = callCat(c.direction, c.status);
  const { Icon } = CAT[cat];
  const name = c.contact_name || c.peer_name;
  const num = c.peer ?? c.peer_raw;
  const dur = c.duration_s ?? 0;
  const status = CALL_STATUS[c.status ?? ""] ?? c.status ?? "—";
  return (
    <li className={`fx-cl-item ${open ? "is-open" : ""}`}>
      <div className="fx-cl-line">
      <button type="button" className={`fx-cl-row is-${cat}`} aria-expanded={open} onClick={onToggle}>
        <span className="fx-cl-dir" title={cat === "missed" ? status : CAT[cat].label}>
          <Icon size={15} aria-hidden />
          <span className="sr-only">{cat === "missed" ? status : CAT[cat].label}</span>
        </span>
        <Avatar label={name || num || "?"} size={30} />
        <span className="fx-cl-who">
          <span className="fx-cl-name">{name || <span className="mono">{num ?? "(ẩn số)"}</span>}</span>
          <span className="fx-cl-sub">
            {name && <span className="mono">{num ?? "(ẩn số)"}</span>}
            <span className="fx-cl-app">{appName(c.app)}</span>
          </span>
        </span>
        <span className="fx-cl-dur">
          {cat === "missed" ? (
            <span className="fx-cl-miss">{status}</span>
          ) : (
            <>
              <span className="mono">{c.duration_s !== null ? fmtClock(dur) : "—"}</span>
              <span className="fx-cl-durbar" aria-hidden>
                <i style={{ width: `${Math.min(100, (dur / Math.max(1, max)) * 100)}%` }} />
              </span>
            </>
          )}
        </span>
        <time className="fx-cl-time mono" dateTime={c.ts ?? undefined}>
          {clock(c.ts)}
        </time>
        <ChevronDown size={15} className="fx-cl-chev" aria-hidden />
      </button>
      {/* Nguồn luôn hiện trên dòng ở màn rộng (quyết định UI đợt 2: không giấu dẫn chiếu chứng cứ); màn hẹp nằm trong phần căn cứ. */}
      <span className="fx-cl-provcol">
        <Prov a={c} />
      </span>
      </div>
      {open && (
        <div className="fx-cl-ev">
          <dl>
            <div>
              <dt>Số gốc</dt>
              <dd className="mono">{c.peer_raw ?? "—"}</dd>
            </div>
            <div>
              <dt>Số chuẩn hoá</dt>
              <dd className="mono">{c.peer ?? "—"}</dd>
            </div>
            <div>
              <dt>Tên danh bạ</dt>
              <dd>{name ?? "—"}</dd>
            </div>
            <div>
              <dt>Thời điểm</dt>
              <dd>
                {c.ts ? fmtTime(c.ts) : "—"} <span className="fx-muted mono">gốc: {c.ts_raw ?? "—"}</span>
              </dd>
            </div>
            <div>
              <dt>Thời lượng</dt>
              <dd className="mono">{c.duration_s !== null ? `${fmtClock(dur)} (${fmtNum(dur)} giây)` : "—"}</dd>
            </div>
            <div>
              <dt>Trạng thái</dt>
              <dd>{status}</dd>
            </div>
            <div className="fx-cl-ev-wide">
              <dt>Bản ghi gốc</dt>
              <dd>
                <Prov a={c} />
              </dd>
            </div>
          </dl>
          {c.peer && (
            <div className="fx-cl-ev-acts">
              <button type="button" className="setting-btn" onClick={() => onPeer(c.peer!)}>
                <Phone size={14} aria-hidden /> Mọi cuộc với số này
              </button>
              <button type="button" className="setting-btn" onClick={() => fx.go("messages", { q: c.peer })}>
                <MessageSquare size={14} aria-hidden /> Tin nhắn
              </button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

export function CallsTab() {
  const fx = useFx();
  const peer = fx.param("peer");
  const cat = fx.param("cat");
  const app = fx.param("app");
  const from = fx.param("from");
  const to = fx.param("to");
  const [q, setQ] = useState(fx.param("q") ?? "");
  const [open, setOpen] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const scope = { sourceId: fx.sourceFilter, peer, app, q: q.trim() };
  const range = from ? { from: `${from}T00:00:00+07:00`, to: `${to ?? from}T23:59:59.999+07:00` } : {};
  const list = usePaged<Art>(`/cases/${fx.caseId}/artifacts?${qsOf({ kind: "call", ...scope, ...range, ...catFilter(cat), limit: "150" })}`);
  // Dải hoạt động + nhịp + liên lạc: toàn bộ phạm vi (không theo ngày); số trên chip: theo ngày nếu đang chọn.
  const all = useStats(`/cases/${fx.caseId}/calls/stats?${qsOf(scope)}`);
  const dayStats = useStats(from ? `/cases/${fx.caseId}/calls/stats?${qsOf({ ...scope, ...range })}` : null);
  const cur = from ? dayStats : all;
  const st = cur?.s ?? null;
  const set = (o: Record<string, string | null>) => fx.go("calls", o);

  const groups = useMemo(() => {
    const g: { key: string; items: Art[]; secs: number }[] = [];
    for (const c of list.items) {
      const k = dayKey(c.ts);
      const last = g[g.length - 1];
      if (last && last.key === k) {
        last.items.push(c);
        last.secs += c.duration_s ?? 0;
      } else g.push({ key: k, items: [c], secs: c.duration_s ?? 0 });
    }
    return g;
  }, [list.items]);
  const maxDur = useMemo(() => Math.max(60, ...list.items.map((c) => c.duration_s ?? 0)), [list.items]);
  const filtered = Boolean(peer || cat || app || from || q.trim());

  // ↑↓ giữa các dòng, Esc thu gọn.
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape" && open) {
      setOpen(null);
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = [...(listRef.current?.querySelectorAll<HTMLButtonElement>(".fx-cl-row") ?? [])];
    const i = rows.indexOf(document.activeElement as HTMLButtonElement);
    const n = rows[e.key === "ArrowDown" ? Math.min(rows.length - 1, i + 1) : Math.max(0, i - 1)];
    if (n) {
      e.preventDefault();
      n.focus();
    }
  };

  const cats: (CallCat | null)[] = [null, "in", "out", "missed"];
  const apps = all?.s?.apps ?? [];

  return (
    <div className="fx-page fx-cl">
      <PageHead
        info={<Scope summary="Nhật ký cuộc gọi Android, iOS · chưa có cuộc gọi qua ứng dụng (Zalo, WhatsApp…)">{PARSER_NOTE}</Scope>}
        title="Cuộc gọi"
        count={st ? st.total : null}
        unit="cuộc"
      />

      {all?.s && all.s.total > 0 && (
        <div className="fx-cl-sum">
          <p className="fx-cl-sum-line">
            <b>{fmtNum(st?.total ?? all.s.total)}</b> cuộc · <b>{fmtNum(st?.peers ?? all.s.peers)}</b> số · <b>{fmtTotal(st?.secs ?? all.s.secs)}</b> đàm thoại
            {st?.first && (
              <span className="fx-muted">
                {" "}
                · {dmy(dayKey(st.first))} – {dmy(dayKey(st.last))}
              </span>
            )}
            {from && (
              <button type="button" className="fx-cl-chip" onClick={() => set({ from: null, to: null })} aria-label="Bỏ lọc khoảng ngày">
                {to && to !== from ? `${dm(from)} – ${dm(to)}` : dmy(from)} <X size={12} aria-hidden />
              </button>
            )}
          </p>
          <ActivityStrip st={all.s} from={from} to={to} onPick={(f, t) => set({ from: f, to: t })} />
        </div>
      )}

      <div className="fx-cl-bar">
        <label className="fx-cl-search">
          <Search size={15} aria-hidden />
          <input placeholder="Tìm số, tên trong danh bạ…" aria-label="Tìm cuộc gọi theo số hoặc tên" value={q} onChange={(e) => setQ(e.target.value)} />
          {q && (
            <button type="button" onClick={() => setQ("")} aria-label="Xoá ô tìm">
              <X size={14} />
            </button>
          )}
        </label>
        <div className="fx-cl-seg" role="group" aria-label="Chiều cuộc gọi">
          {cats.map((k) => {
            const n = k ? st?.by[k] : st?.total;
            const on = (cat ?? null) === k;
            const Icon = k ? CAT[k].Icon : Phone;
            return (
              <button key={k ?? "all"} type="button" className={`fx-cl-segb ${k ? `is-${k}` : ""} ${on ? "is-on" : ""}`} aria-pressed={on} onClick={() => set({ cat: k })}>
                <Icon size={14} aria-hidden />
                <span className="fx-cl-segl">{k ? CAT[k].label : "Tất cả"}</span>
                <b>{n === undefined ? "…" : fmtNum(n)}</b>
              </button>
            );
          })}
        </div>
        {apps.length > 1 && (
          <div className="fx-cl-apps" role="group" aria-label="Thiết bị / ứng dụng">
            {apps.map((x) => (
              <button key={x.app} type="button" className={`fx-cl-chip ${app === x.app ? "is-on" : ""}`} aria-pressed={app === x.app} onClick={() => set({ app: app === x.app ? null : x.app })}>
                {appName(x.app)} <b>{fmtNum(x.n)}</b>
              </button>
            ))}
          </div>
        )}
      </div>

      <ErrorBox error={list.err ?? all?.err ?? null} />

      <div className="fx-cl-main">
        <div className="fx-cl-log" ref={listRef} onKeyDown={onKey}>
          {list.loading && !list.items.length && (
            <ul className="fx-cl-skel" aria-label="Đang tải cuộc gọi">
              {Array.from({ length: 8 }, (_, i) => (
                <li key={i}>
                  <i />
                  <i />
                  <i />
                </li>
              ))}
            </ul>
          )}
          {!list.loading && !list.items.length && (
            <div className="fx-cl-empty">
              <PhoneMissed size={22} aria-hidden />
              {filtered ? (
                <>
                  <p>Không có cuộc gọi khớp bộ lọc.</p>
                  <button
                    type="button"
                    className="setting-btn"
                    onClick={() => {
                      setQ("");
                      set({ peer: null, cat: null, app: null, from: null, to: null });
                    }}
                  >
                    Bỏ mọi bộ lọc
                  </button>
                </>
              ) : (
                <p>Hồ sơ chưa có nhật ký cuộc gọi trích xuất được từ CSDL Android / iOS.</p>
              )}
            </div>
          )}
          {groups.map((g) => (
            <section key={g.key || "none"} className="fx-cl-day" aria-label={dayLabel(g.key)}>
              <h3 className="fx-cl-dayh">
                <span>{dayLabel(g.key)}</span>
                <small>
                  {fmtNum(g.items.length)} cuộc{g.secs ? ` · ${fmtTotal(g.secs)}` : ""}
                </small>
              </h3>
              <ul>
                {g.items.map((c) => (
                  <CallRow key={c.id} c={c} open={open === c.id} max={maxDur} onToggle={() => setOpen(open === c.id ? null : c.id)} onPeer={(p) => set({ peer: p })} />
                ))}
              </ul>
            </section>
          ))}
          <ListFoot shown={list.items.length} unit="cuộc gọi" onMore={list.more} />
        </div>

        <aside className="fx-cl-side" aria-label="Phân tích cuộc gọi">
          {peer && <PeerCard peer={peer} st={st} onClear={() => set({ peer: null })} />}
          {!peer && all?.s && <TopPeers top={all.s.top} onPick={(p) => set({ peer: p })} />}
          {all?.s && all.s.total > 0 && <Heat grid={(from ? dayStats?.s?.heat : null) ?? all.s.heat} />}
        </aside>
      </div>
    </div>
  );
}
