"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowRight, ChevronDown, Download, Eye, FileCheck, FolderInput, Link2, Search, Settings2, ShieldAlert, ShieldCheck, ShieldQuestion, Sparkles, Workflow, X,
} from "lucide-react";
import { AUDIT_GROUPS, type AuditGroup } from "@/lib/forensic/audit-groups";
import { api, ACTION_LABEL, fmtBytes, fmtNum } from "../api";
import { useFx } from "../context";
import { ErrorBox, IconBtn, ListFoot, PageHead, Scope, Seal } from "../ui";
import "./audit.css";

type Ref = { file: { id: string; name: string; path: string; category: string } | null; source: { code: string; name: string } | null };
type Entry = {
  seq: number; at: string; user_id: string; userName: string; action: string; group: AuditGroup;
  target: Record<string, unknown>; ip: string; hash: string; prev_hash: string; intact: boolean; ref: Ref;
};
type Summary = {
  total: number; first: string | null; last: string | null; head: { seq: number; hash: string } | null;
  groups: Partial<Record<AuditGroup, number>>; users: { id: string; name: string; n: number; last: string }[];
  days: { d: string; g: AuditGroup; n: number }[];
};
type Verify = { ok: boolean; checked: number; brokenAtSeq?: number; reason?: string };
type Filters = { groups: AuditGroup[]; user: string | null; day: string | null; q: string; hideAccess: boolean };

const TZ = "Asia/Ho_Chi_Minh";
const ICON: Record<AuditGroup, typeof Eye> = { evidence: FolderInput, access: Eye, analysis: Link2, ai: Sparkles, report: FileCheck, admin: Settings2 };
const GROUP_LABEL = Object.fromEntries(AUDIT_GROUPS.map((g) => [g.key, g.label])) as Record<AuditGroup, string>;
const NO_FILTER: Filters = { groups: [], user: null, day: null, q: "", hideAccess: false };

const dayKey = (t: string) => new Date(t).toLocaleDateString("en-CA", { timeZone: TZ });
const noon = (d: string) => `${d}T12:00:00+07:00`;
const clock = (t: string) => new Date(t).toLocaleTimeString("vi-VN", { timeZone: TZ, hour12: false });
const dateVN = (t: string) => new Date(t).toLocaleDateString("vi-VN", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric" });
const dayTitle = (d: string) => {
  const wd = new Date(noon(d)).toLocaleDateString("vi-VN", { timeZone: TZ, weekday: "long" });
  return `${wd.charAt(0).toUpperCase()}${wd.slice(1)}, ${dateVN(noon(d))}`;
};
const initials = (name: string) => name.trim().split(/\s+/).slice(-2).map((w) => w.charAt(0)).join("").toUpperCase() || "?";
const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

/** Chuỗi query khớp đúng bộ lọc phía server. */
function query(f: Filters, before?: number): string {
  const p = new URLSearchParams();
  const groups = f.groups.length ? f.groups : f.hideAccess ? AUDIT_GROUPS.map((g) => g.key).filter((g) => g !== "access") : [];
  if (groups.length) p.set("group", groups.join(","));
  if (f.user) p.set("user", f.user);
  if (f.day) p.set("day", f.day);
  if (f.q.trim()) p.set("q", f.q.trim());
  if (before) p.set("before", String(before));
  return p.toString();
}

export function AuditTab() {
  const fx = useFx();
  const canSee = fx.current?.my_role === "owner" || fx.current?.my_role === "analyst";
  const [sum, setSum] = useState<Summary | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [verify, setVerify] = useState<Verify | null>(null);
  const [checking, setChecking] = useState(false);
  const [f, setF] = useState<Filters>(NO_FILTER);
  const [qInput, setQInput] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const reqId = useRef(0);

  useEffect(() => {
    if (!canSee) return;
    let live = true;
    api<Summary>(`/cases/${fx.caseId}/audit?summary=1`).then(
      (s) => live && setSum(s),
      (e: Error) => live && setErr(e.message)
    );
    return () => {
      live = false;
    };
  }, [fx.caseId, canSee]);

  // gõ tìm: chờ 250ms rồi mới gửi
  useEffect(() => {
    const t = setTimeout(() => setF((x) => (x.q === qInput ? x : { ...x, q: qInput })), 250);
    return () => clearTimeout(t);
  }, [qInput]);

  useEffect(() => {
    if (!canSee) return;
    const id = ++reqId.current;
    api<{ entries: Entry[]; hasMore: boolean }>(`/cases/${fx.caseId}/audit?${query(f)}`)
      .then((r) => {
        if (id !== reqId.current) return;
        setEntries(r.entries);
        setHasMore(r.hasMore);
        setOpen(null);
        setErr(null);
      })
      .catch((e: Error) => id === reqId.current && setErr(e.message))
      .finally(() => id === reqId.current && setLoading(false));
  }, [fx.caseId, canSee, f]);

  const apply = (next: (x: Filters) => Filters) => {
    setLoading(true);
    setF(next);
  };
  const more = async () => {
    const last = entries[entries.length - 1];
    if (!last) return;
    const r = await api<{ entries: Entry[]; hasMore: boolean }>(`/cases/${fx.caseId}/audit?${query(f, last.seq)}`);
    setEntries((e) => [...e, ...r.entries]);
    setHasMore(r.hasMore);
  };
  const runVerify = async () => {
    setErr(null);
    setChecking(true);
    try {
      setVerify(await api<Verify>(`/audit/verify`));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setChecking(false);
    }
  };

  const toggleGroup = (g: AuditGroup) => apply((x) => ({ ...x, groups: x.groups.includes(g) ? x.groups.filter((k) => k !== g) : [...x.groups, g] }));
  const filtered = f.groups.length > 0 || !!f.user || !!f.day || !!f.q.trim() || f.hideAccess;
  const clearAll = () => {
    setQInput("");
    apply(() => NO_FILTER);
  };

  const byDay = useMemo(() => {
    const out: { d: string; rows: Entry[] }[] = [];
    for (const e of entries) {
      const d = dayKey(e.at);
      if (out[out.length - 1]?.d !== d) out.push({ d, rows: [] });
      out[out.length - 1].rows.push(e);
    }
    return out;
  }, [entries]);
  const broken = entries.filter((e) => !e.intact).length;

  if (!canSee) return <p className="setting-hint">Vai trò Người xem không xem được nhật ký hồ sơ.</p>;
  const userName = (id: string | null) => sum?.users.find((u) => u.id === id)?.name ?? id;
  const qs = query(f);
  const csvHref = `/api/cds/forensic/cases/${fx.caseId}/audit?${qs}${qs ? "&" : ""}format=csv`;

  return (
    <div className="fx-page fx-au">
      <PageHead
        info={
          <Scope summary="Nhật ký chỉ ghi thêm. Mỗi dòng băm SHA-256 nối với dòng trước — sửa, xoá hay chèn bất kỳ dòng nào đều bị phát hiện.">
            Dấu ở cuối mỗi dòng là kết quả tự kiểm: băm lại nội dung dòng cùng mắt xích trước của nó. Kiểm tra toàn chuỗi (Admin) phát hiện thêm dòng bị xoá hoặc chèn.
          </Scope>
        }
        title="Nhật ký hồ sơ"
        count={sum?.total ?? null}
        unit="dòng"
        actions={
          <>
            <IconBtn icon={<Download size={15} aria-hidden />} label={filtered ? "Xuất CSV theo bộ lọc đang áp dụng" : "Xuất toàn bộ nhật ký ra CSV"} href={csvHref} download />
            {fx.me?.role === "admin" && (
              <button type="button" className="setting-btn" onClick={runVerify} disabled={checking}>
                <ShieldCheck size={14} aria-hidden /> {checking ? "Đang kiểm tra…" : "Kiểm tra toàn chuỗi"}
              </button>
            )}
          </>
        }
      />

      <ChainStrip sum={sum} verify={verify} broken={broken} shown={entries.length} />
      <ErrorBox error={err} />

      <div className="fx-au-over">
        <Activity sum={sum} day={f.day} groups={f.groups} onDay={(d) => apply((x) => ({ ...x, day: x.day === d ? null : d }))} onGroup={toggleGroup} />
        <People sum={sum} user={f.user} onUser={(u) => apply((x) => ({ ...x, user: x.user === u ? null : u }))} />
      </div>

      <section className="fx-panel fx-panel--flush fx-au-log" aria-labelledby="fx-au-h">
        <header className="fx-au-bar">
          <h3 id="fx-au-h" className="fx-h3">Chuỗi thao tác</h3>
          <label className="fx-au-search">
            <Search size={14} aria-hidden />
            <input
              value={qInput}
              onChange={(e) => {
                setLoading(true);
                setQInput(e.target.value);
              }}
              placeholder="Tìm tên tệp, câu hỏi, mã nguồn…"
              aria-label="Tìm trong nhật ký"
            />
            {qInput && (
              <button type="button" className="fx-au-x" onClick={() => setQInput("")} aria-label="Xoá ô tìm">
                <X size={13} aria-hidden />
              </button>
            )}
          </label>
          <div className="fx-au-chips" role="group" aria-label="Lọc theo nhóm thao tác">
            {AUDIT_GROUPS.map((g) => {
              const Icon = ICON[g.key];
              const on = f.groups.includes(g.key);
              const muted = f.hideAccess && !f.groups.length && g.key === "access";
              return (
                <button key={g.key} type="button" className={`fx-au-chip is-${g.key}${on ? " is-on" : ""}${muted ? " is-muted" : ""}`} aria-pressed={on} onClick={() => toggleGroup(g.key)} title={g.hint}>
                  <Icon size={13} aria-hidden />
                  {g.label}
                  <span className="fx-au-chip-n">{fmtNum(sum?.groups[g.key] ?? 0)}</span>
                </button>
              );
            })}
          </div>
          <label className="fx-au-toggle" title="Ẩn các lượt xem tệp, xem trước, tải bản sao và tìm kiếm — chỉ còn thao tác làm thay đổi hồ sơ">
            <input type="checkbox" checked={f.hideAccess} onChange={(e) => apply((x) => ({ ...x, hideAccess: e.target.checked }))} />
            <span aria-hidden className="fx-au-switch" />
            Ẩn lượt xem &amp; tìm
          </label>
        </header>

        {(f.user || f.day || filtered) && (
          <div className="fx-au-active">
            {f.day && (
              <button type="button" className="fx-au-token" onClick={() => apply((x) => ({ ...x, day: null }))} aria-label={`Bỏ lọc ngày ${dateVN(noon(f.day))}`}>
                Ngày {dateVN(noon(f.day))} <X size={12} aria-hidden />
              </button>
            )}
            {f.user && (
              <button type="button" className="fx-au-token" onClick={() => apply((x) => ({ ...x, user: null }))} aria-label="Bỏ lọc người thực hiện">
                {userName(f.user)} <X size={12} aria-hidden />
              </button>
            )}
            <span className="fx-au-dim">{loading ? "Đang lọc…" : `${fmtNum(entries.length)}${hasMore ? "+" : ""} dòng khớp`}</span>
            <button type="button" className="fx-au-clear" onClick={clearAll}>
              Xoá mọi bộ lọc
            </button>
          </div>
        )}

        <div className="fx-au-cols" aria-hidden>
          <span>Giờ</span>
          <span />
          <span>Thao tác</span>
          <span className="fx-au-c-who">Người thực hiện</span>
          <span className="fx-au-c-ip">IP</span>
          <span className="fx-au-c-seal">Mắt xích</span>
        </div>

        <div className={`fx-au-body${loading && entries.length ? " is-loading" : ""}`} aria-busy={loading}>
          {byDay.map((g, i) => (
            <Fragment key={g.d}>
              <h4 className="fx-au-day">
                {dayTitle(g.d)}
                <span>
                  {fmtNum(g.rows.length)}
                  {hasMore && i === byDay.length - 1 ? "+" : ""} thao tác
                </span>
              </h4>
              <ol className="fx-au-list">
                {g.rows.map((e) => (
                  <Row key={e.seq} e={e} open={open === e.seq} onToggle={() => setOpen((o) => (o === e.seq ? null : e.seq))} onOpenFile={(id) => fx.select({ kind: "file", id })} />
                ))}
              </ol>
            </Fragment>
          ))}
          {loading && !entries.length && <Skeleton />}
          {!loading && !entries.length && (
            <div className="fx-au-empty">
              <ShieldQuestion size={22} aria-hidden />
              <p>{filtered ? "Không có thao tác nào khớp bộ lọc." : "Chưa có thao tác nào được ghi."}</p>
              {filtered && (
                <button type="button" className="setting-btn fx-btn-sm" onClick={clearAll}>
                  Xoá mọi bộ lọc
                </button>
              )}
            </div>
          )}
        </div>
        <ListFoot shown={entries.length} unit="dòng" onMore={hasMore ? more : null} />
      </section>
    </div>
  );
}

/* ---------- Dải niêm phong: dòng đầu ─ N mắt xích ─ mắt xích mới nhất ---------- */
function ChainStrip({ sum, verify, broken, shown }: { sum: Summary | null; verify: Verify | null; broken: number; shown: number }) {
  const state: "ok" | "bad" | "none" = verify ? (verify.ok ? "ok" : "bad") : broken ? "bad" : "none";
  const Icon = state === "bad" ? ShieldAlert : ShieldCheck;
  const status = verify
    ? verify.ok
      ? `Toàn chuỗi liền mạch — đã kiểm ${fmtNum(verify.checked)} dòng của toàn hệ thống.`
      : `Phát hiện can thiệp tại dòng #${verify.brokenAtSeq}: ${verify.reason}.`
    : broken
      ? `${fmtNum(broken)} dòng đang hiện có mã băm KHÔNG khớp nội dung.`
      : shown
        ? `${fmtNum(shown)} dòng đang hiện đều tự kiểm khớp. Kiểm toàn chuỗi để phát hiện dòng bị xoá hoặc chèn.`
        : "Chưa có dòng nào để kiểm.";
  return (
    <section className={`fx-au-chain is-${state}`} aria-label="Niêm phong chuỗi nhật ký">
      <div className="fx-au-chain-lead">
        <span className="fx-au-chain-ic">
          <Icon size={20} aria-hidden />
        </span>
        <div>
          <p className="fx-au-chain-t">
            Chuỗi niêm phong {state === "ok" ? "đã xác minh" : state === "bad" ? "có dấu hiệu can thiệp" : "chưa kiểm toàn chuỗi"}
          </p>
          <p className="fx-au-chain-s" role="status">
            {status}
          </p>
        </div>
      </div>
      <div className="fx-au-links">
        <span className="fx-au-link">
          <b>Dòng đầu</b>
          <span>{sum?.first ? `${dateVN(sum.first)} ${clock(sum.first)}` : "—"}</span>
        </span>
        <span className="fx-au-wire" aria-hidden>
          <i />
          <em>{sum ? `${fmtNum(sum.total)} mắt xích` : "…"}</em>
          <i />
        </span>
        <span className="fx-au-link">
          <b>Mới nhất · #{sum?.head?.seq ?? "—"}</b>
          <span>{sum?.last ? `${dateVN(sum.last)} ${clock(sum.last)}` : "—"}</span>
        </span>
        {sum?.head && <Seal state={state} label="Mã băm" hash={sum.head.hash} title="Mắt xích mới nhất của hồ sơ — ghi lại giá trị này để chứng minh nhật ký không bị sửa về sau" />}
      </div>
    </section>
  );
}

/* ---------- Hoạt động theo ngày (cột chồng theo nhóm) ---------- */
function Activity({ sum, day, groups, onDay, onGroup }: { sum: Summary | null; day: string | null; groups: AuditGroup[]; onDay: (d: string) => void; onGroup: (g: AuditGroup) => void }) {
  const cols = useMemo(() => {
    if (!sum?.days.length) return [];
    const m = new Map<string, Partial<Record<AuditGroup, number>>>();
    for (const r of sum.days) m.set(r.d, { ...(m.get(r.d) ?? {}), [r.g]: r.n });
    const last = new Date(noon(sum.days[sum.days.length - 1].d)).getTime();
    const start = Math.min(new Date(noon(sum.days[0].d)).getTime(), last - 13 * 864e5);
    const out: { d: string; parts: Partial<Record<AuditGroup, number>>; n: number }[] = [];
    for (let t = start; t <= last; t += 864e5) {
      const d = new Date(t).toLocaleDateString("en-CA", { timeZone: TZ });
      const parts = m.get(d) ?? {};
      out.push({ d, parts, n: Object.values(parts).reduce((a, b) => a + (b ?? 0), 0) });
    }
    return out;
  }, [sum]);
  const max = Math.max(1, ...cols.map((c) => c.n));
  const total = sum ? Object.values(sum.groups).reduce((a, b) => a + (b ?? 0), 0) : 0;
  return (
    <section className="fx-panel fx-au-act" aria-labelledby="fx-au-act-h">
      <header className="fx-panel-head">
        <h3 id="fx-au-act-h" className="fx-h3">
          Hoạt động
        </h3>
        <span className="fx-au-sub">{cols.length ? `${cols.length} ngày · bấm cột để lọc theo ngày` : ""}</span>
      </header>
      {!sum ? (
        <div className="fx-au-bars is-skel" />
      ) : cols.length ? (
        <>
          <div className="fx-au-bars" style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(0, 1fr))` }}>
            {cols.map((c) => (
              <button
                key={c.d}
                type="button"
                className={`fx-au-col${day === c.d ? " is-on" : ""}${day && day !== c.d ? " is-dim" : ""}`}
                disabled={!c.n}
                onClick={() => onDay(c.d)}
                aria-pressed={day === c.d}
                aria-label={`${dateVN(noon(c.d))}: ${c.n} thao tác`}
                title={`${dayTitle(c.d)} — ${fmtNum(c.n)} thao tác\n${AUDIT_GROUPS.filter((g) => c.parts[g.key]).map((g) => `${g.label}: ${c.parts[g.key]}`).join("\n")}`}
              >
                <span className="fx-au-stack" style={{ height: `${c.n ? Math.max(4, (c.n / max) * 100) : 0}%` }}>
                  {AUDIT_GROUPS.map((g) => (c.parts[g.key] ? <i key={g.key} className={`is-${g.key}`} style={{ flexGrow: c.parts[g.key] }} /> : null))}
                </span>
              </button>
            ))}
          </div>
          <div className="fx-au-ax">
            <span>{dateVN(noon(cols[0].d))}</span>
            <span>Đỉnh {fmtNum(max)} thao tác/ngày</span>
            <span>{dateVN(noon(cols[cols.length - 1].d))}</span>
          </div>
        </>
      ) : (
        <p className="setting-hint">Không có thao tác nào trong 60 ngày qua.</p>
      )}
      <ul className="fx-au-legend">
        {AUDIT_GROUPS.map((g) => {
          const n = sum?.groups[g.key] ?? 0;
          return (
            <li key={g.key}>
              <button type="button" className={`is-${g.key}${groups.includes(g.key) ? " is-on" : ""}`} onClick={() => onGroup(g.key)} disabled={!n} aria-pressed={groups.includes(g.key)} title={g.hint}>
                <i aria-hidden />
                <span>{g.label}</span>
                <b>{fmtNum(n)}</b>
                <em>{total ? `${Math.round((n / total) * 100)}%` : ""}</em>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* ---------- Người thực hiện ---------- */
function People({ sum, user, onUser }: { sum: Summary | null; user: string | null; onUser: (id: string) => void }) {
  const max = Math.max(1, ...(sum?.users.map((u) => u.n) ?? [1]));
  return (
    <section className="fx-panel fx-au-ppl" aria-labelledby="fx-au-ppl-h">
      <header className="fx-panel-head">
        <h3 id="fx-au-ppl-h" className="fx-h3">
          Người thực hiện
        </h3>
        <span className="fx-au-sub">{sum ? `${sum.users.length} người` : ""}</span>
      </header>
      <ul className="fx-au-people">
        {sum?.users.map((u) => (
          <li key={u.id}>
            <button type="button" className={user === u.id ? "is-on" : ""} aria-pressed={user === u.id} onClick={() => onUser(u.id)} title={`Lọc thao tác của ${u.name}`}>
              <span className="fx-au-av" aria-hidden>
                {initials(u.name)}
              </span>
              <span className="fx-au-pn">
                <span>{u.name}</span>
                <em>
                  lần cuối {dateVN(u.last)} {clock(u.last)}
                </em>
              </span>
              <span className="fx-au-pbar" aria-hidden>
                <i style={{ width: `${(u.n / max) * 100}%` }} />
              </span>
              <b>{fmtNum(u.n)}</b>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------- Một dòng nhật ký ---------- */
function Row({ e, open, onToggle, onOpenFile }: { e: Entry; open: boolean; onToggle: () => void; onOpenFile: (id: string) => void }) {
  const Icon = ICON[e.group];
  return (
    <li className={`fx-au-row${open ? " is-open" : ""}${e.intact ? "" : " is-broken"}`}>
      <div className="fx-au-line">
        <button type="button" className="fx-au-hit" onClick={onToggle} aria-expanded={open} aria-label={`Dòng #${e.seq}: ${ACTION_LABEL[e.action] ?? e.action} — ${open ? "thu gọn" : "xem chi tiết mắt xích"}`} />
        <time className="fx-au-time" dateTime={e.at}>
          {clock(e.at)}
        </time>
        <span className={`fx-au-gic is-${e.group}`} title={GROUP_LABEL[e.group]}>
          <Icon size={13} aria-hidden />
        </span>
        <span className="fx-au-what">
          <b>{ACTION_LABEL[e.action] ?? e.action}</b>
          <Describe e={e} onOpenFile={onOpenFile} />
          {e.target.via === "flow" && (
            <span className="fx-au-via" title="Thực hiện qua Quy trình (Flow) — theo quyền của người bấm chạy">
              <Workflow size={11} aria-hidden /> Quy trình
            </span>
          )}
        </span>
        <span className="fx-au-who" title={e.user_id}>
          <span className="fx-au-av fx-au-av--sm" aria-hidden>
            {initials(e.userName)}
          </span>
          <span className="fx-au-whon">{e.userName}</span>
        </span>
        <span className="fx-au-ip mono">{e.ip || "—"}</span>
        <span className={`fx-au-seal${e.intact ? "" : " is-bad"}`} title={e.intact ? `Tự kiểm khớp — ${e.hash}` : "Mã băm KHÔNG khớp nội dung dòng — dòng đã bị sửa"}>
          {e.intact ? <ShieldCheck size={12} aria-hidden /> : <ShieldAlert size={12} aria-hidden />}
          <span className="mono">#{e.seq}</span>
          <span className="mono fx-au-h6">{e.hash.slice(0, 6)}</span>
          <ChevronDown size={13} aria-hidden className="fx-au-chev" />
        </span>
      </div>
      {open && <Detail e={e} onOpenFile={onOpenFile} />}
    </li>
  );
}

function FileRef({ e, onOpenFile }: { e: Entry; onOpenFile: (id: string) => void }) {
  const f = e.ref.file;
  if (!f) return e.target.fileId ? <span className="fx-au-dim">tệp thuộc nguồn bạn không được xem</span> : null;
  return (
    <button type="button" className="fx-au-file" onClick={() => onOpenFile(f.id)} title={`${f.path}\nBấm để mở chi tiết tệp`}>
      <span className={`fx-au-fdot is-${f.category}`} aria-hidden />
      {f.name}
    </button>
  );
}

const VERDICT: Record<string, string> = { confirm: "xác nhận", reject: "bác", clear: "gỡ đánh giá" };

/** Đối tượng của thao tác viết thành chữ đọc được — không in UUID. */
function Describe({ e, onOpenFile }: { e: Entry; onOpenFile: (id: string) => void }) {
  const t = e.target;
  const parts: ReactNode[] = [];
  const quote = (s: string, max = 90) => (
    <q key="q" className="fx-au-q">
      {s.length > max ? `${s.slice(0, max)}…` : s}
    </q>
  );
  const src = e.ref.source ? (
    <span key="src" className="fx-au-code mono" title={e.ref.source.name}>
      {e.ref.source.code}
    </span>
  ) : null;
  const meta = (s: string, k = s) => (
    <span key={k} className="fx-au-meta">
      {s}
    </span>
  );

  if (e.action.startsWith("file.") || e.action === "photo.label") {
    parts.push(<FileRef key="f" e={e} onOpenFile={onOpenFile} />);
    if (e.action === "photo.label" && str(t.label)) parts.push(meta(`nhãn ${str(t.label)} · ${VERDICT[str(t.verdict)] ?? str(t.verdict)}`));
  } else if (e.action === "upload.complete") {
    if (e.ref.file) parts.push(<FileRef key="f" e={e} onOpenFile={onOpenFile} />);
    else if (str(t.path)) parts.push(<span key="p" className="fx-au-path">{str(t.path)}</span>);
    if (typeof t.size === "number") parts.push(meta(fmtBytes(t.size), "size"));
    if (src) parts.push(src);
  } else if (e.action === "search") {
    parts.push(str(t.like) ? meta("ảnh tương tự", "like") : str(t.q) ? quote(str(t.q)) : meta("không có từ khoá", "noq"));
    if (str(t.kind)) parts.push(meta(str(t.kind), "kind"));
    if (typeof t.results === "number") parts.push(meta(`${fmtNum(t.results)} kết quả`, "res"));
  } else if (e.action === "assistant.ask") {
    if (str(t.q)) parts.push(quote(str(t.q)));
    if (Array.isArray(t.used)) parts.push(meta(`trích ${t.used.length} nguồn`, "used"));
  } else if (e.action.startsWith("source.") || e.action.startsWith("ingest.")) {
    if (src) parts.push(src);
    if (str(t.name) && !src) parts.push(quote(str(t.name)));
    if (str(t.method)) parts.push(meta(str(t.method) === "upload" ? "tải lên" : "thư mục máy chủ", "m"));
    if (typeof t.affected === "number") parts.push(meta(`${fmtNum(t.affected)} tệp`, "aff"));
  } else if (e.action === "graph.export") {
    parts.push(meta(`${str(t.format).toUpperCase()} · ${fmtNum(Number(t.nodes) || 0)} nút`));
  } else if (e.action === "case.update" && Array.isArray(t.fields)) {
    parts.push(meta(`trường: ${t.fields.join(", ")}`));
  } else if (e.action === "audit.verify") {
    parts.push(meta(t.ok ? `liền mạch · ${fmtNum(Number(t.checked))} dòng` : `đứt tại #${str(t.brokenAtSeq)}`));
  } else if (e.action === "audit.export") {
    parts.push(meta(`${fmtNum(Number(t.rows))} dòng`));
  } else {
    const label = str(t.title) || str(t.topic) || str(t.name) || str(t.label) || str(t.requirement) || str(t.q) || str(t.reason);
    if (label) parts.push(quote(label));
    if (str(t.code)) parts.push(<span key="c" className="fx-au-code mono">{str(t.code)}</span>);
    if (str(t.format)) parts.push(meta(str(t.format).toUpperCase(), "fmt"));
    if (Array.isArray(t.fileIds)) parts.push(meta(`${t.fileIds.length} ảnh`, "n"));
    if (typeof t.rounds === "number") parts.push(meta(`${t.rounds} vòng`, "r"));
  }
  return <span className="fx-au-obj">{parts}</span>;
}

/* ---------- Chi tiết mắt xích ---------- */
function Detail({ e, onOpenFile }: { e: Entry; onOpenFile: (id: string) => void }) {
  const fields = Object.entries(e.target).filter(([, v]) => v !== null && v !== undefined && v !== "");
  return (
    <div className="fx-au-detail">
      <dl className="fx-au-dl">
        <dt>Thời điểm</dt>
        <dd>
          {dateVN(e.at)} {clock(e.at)} <span className="mono fx-au-dim">{new Date(e.at).toISOString()}</span>
        </dd>
        <dt>Người thực hiện</dt>
        <dd>
          {e.userName} <span className="mono fx-au-dim">{e.user_id}</span>
        </dd>
        <dt>Thao tác</dt>
        <dd>
          {GROUP_LABEL[e.group]} · <span className="mono">{e.action}</span>
        </dd>
        {e.ref.file && (
          <>
            <dt>Tệp</dt>
            <dd>
              <button type="button" className="fx-au-file" onClick={() => onOpenFile(e.ref.file!.id)}>
                {e.ref.file.path}
              </button>
            </dd>
          </>
        )}
        {fields.map(([k, v]) => (
          <Fragment key={k}>
            <dt className="mono">{k}</dt>
            <dd className={typeof v === "string" && v.length < 80 ? "mono" : ""}>{typeof v === "object" ? <code className="fx-au-json">{JSON.stringify(v)}</code> : String(v)}</dd>
          </Fragment>
        ))}
        <dt>IP</dt>
        <dd className="mono">{e.ip || "—"}</dd>
      </dl>
      <div className="fx-au-pair">
        <span className="fx-au-hash">
          <b>Mắt xích trước</b>
          <code className="mono">{e.prev_hash}</code>
        </span>
        <ArrowRight size={14} aria-hidden className="fx-au-arrow" />
        <span className={`fx-au-hash${e.intact ? " is-ok" : " is-bad"}`}>
          <b>
            {e.intact ? <ShieldCheck size={12} aria-hidden /> : <ShieldAlert size={12} aria-hidden />} Mã băm dòng #{e.seq} · {e.intact ? "tự kiểm khớp" : "KHÔNG khớp"}
          </b>
          <code className="mono">{e.hash}</code>
        </span>
        <CopyBtn text={`#${e.seq} ${new Date(e.at).toISOString()} prev=${e.prev_hash} hash=${e.hash}`} />
      </div>
    </div>
  );
}

function CopyBtn({ text }: { text: string }) {
  const [ok, setOk] = useState(false);
  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(text);
      setOk(true);
      setTimeout(() => setOk(false), 1400);
    } catch {
      /* bỏ qua */
    }
  }, [text]);
  return (
    <button type="button" className="setting-btn fx-btn-sm" onClick={copy}>
      {ok ? "Đã chép" : "Chép mắt xích"}
    </button>
  );
}

function Skeleton() {
  return (
    <div className="fx-au-skel" aria-hidden>
      {Array.from({ length: 8 }, (_, i) => (
        <span key={i} style={{ width: `${60 + ((i * 37) % 35)}%` }} />
      ))}
    </div>
  );
}
