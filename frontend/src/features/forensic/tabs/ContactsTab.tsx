"use client";

/**
 * Tab Danh bạ — danh bạ HỢP NHẤT theo định danh (SĐT +84… / email) từ danh bạ, tin nhắn, cuộc gọi, email của mọi nguồn.
 * Trái: danh sách quét nhanh (tên đã lưu, mức liên lạc, lần cuối); phải: hồ sơ định danh + liên lạc gần nhất có dẫn chiếu bản gốc.
 * Hệ thống KHÔNG tự gộp định danh — cùng số nhiều tên / cùng tên nhiều số chỉ được nêu ra để người phân tích xem xét.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  AlertTriangle, ArrowDownLeft, ArrowDownWideNarrow, ArrowUpRight, BookUser, Check, Copy, Hash, Mail, MessageSquareText, Phone, PhoneMissed,
  Search, Smartphone, Trash2, UserRound, Users, X,
} from "lucide-react";
import { api, fmtNum, fmtTime } from "../api";
import { useFx } from "../context";
import { ErrorBox, Scope } from "../ui";
import { fmtClock } from "@/lib/forensic/audioutil";
import { Avatar, Prov, type Art } from "./CommsTabs";
import "./contacts.css";

type Contact = {
  peer: string; names: string[] | null; raws: string[] | null; sources: number; contact_entries: number; deleted_entries: number;
  messages: number; calls: number; emails: number; call_seconds: number; last_ts: string | null; unnormalized: boolean | null;
};
type Sugg = { type: "same_peer_many_names"; peer: string; names: string[] } | { type: "same_name_many_peers"; name: string; peers: string[] };

const FILTERS = [
  { key: "", label: "Định danh", icon: Users, test: () => true },
  { key: "saved", label: "Có trong danh bạ", icon: BookUser, test: (c: Contact) => c.contact_entries > 0 },
  { key: "active", label: "Có liên lạc", icon: MessageSquareText, test: (c: Contact) => c.messages + c.calls + c.emails > 0 },
  { key: "multi", label: "Một số, nhiều tên", icon: AlertTriangle, test: (c: Contact) => (c.names?.length ?? 0) > 1 },
  { key: "deleted", label: "Có mục đã xoá", icon: Trash2, test: (c: Contact) => c.deleted_entries > 0 },
  { key: "service", label: "Số dịch vụ", icon: Hash, test: (c: Contact) => Boolean(c.unnormalized) },
] as const;

const title = (c: Contact) => c.names?.[0] || c.peer;
const SORTS: { key: string; label: string; cmp: (a: Contact, b: Contact) => number }[] = [
  { key: "activity", label: "Liên lạc nhiều nhất", cmp: () => 0 },
  { key: "recent", label: "Liên lạc gần nhất", cmp: (a, b) => (b.last_ts ?? "").localeCompare(a.last_ts ?? "") },
  { key: "calltime", label: "Gọi lâu nhất", cmp: (a, b) => b.call_seconds - a.call_seconds },
  { key: "name", label: "Tên A→Z", cmp: (a, b) => title(a).localeCompare(title(b), "vi") },
];

const isEmail = (p: string) => p.includes("@");
const TZ = { timeZone: "Asia/Ho_Chi_Minh" } as const;
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();

/** "hôm nay 14:22" / "3 ngày trước" / "12/09/2025" — bản đầy đủ ở tooltip. */
function rel(t: string | null) {
  if (!t) return "—";
  const d = new Date(t);
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days < 1 && d.toLocaleDateString("vi-VN", TZ) === new Date().toLocaleDateString("vi-VN", TZ))
    return `hôm nay ${d.toLocaleTimeString("vi-VN", { ...TZ, hour: "2-digit", minute: "2-digit", hour12: false })}`;
  if (days >= 0 && days < 30) return `${Math.max(1, days)} ngày trước`;
  return d.toLocaleDateString("vi-VN", { ...TZ, day: "2-digit", month: "2-digit", year: "numeric" });
}

export function ContactsTab() {
  const fx = useFx();
  const [q, setQ] = useState(fx.param("q") ?? "");
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState("activity");
  const [sel, setSel] = useState<string | null>(null);
  const [showSugg, setShowSugg] = useState(false);
  const [d, setD] = useState<{ items: Contact[]; suggestions: Sugg[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Lấy một lần theo nguồn; lọc / tìm / sắp xếp tại chỗ cho tức thì (danh bạ hợp nhất thường vài trăm – vài nghìn định danh).
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const u = new URLSearchParams({ limit: "5000" });
        if (fx.sourceFilter) u.set("sourceId", fx.sourceFilter);
        const r = await api<{ items: Contact[]; suggestions: Sugg[] }>(`/cases/${fx.caseId}/contacts?${u}`);
        if (alive) {
          setD(r);
          setErr(null);
        }
      } catch (e) {
        if (alive) setErr((e as Error).message);
      }
    })();
    return () => {
      alive = false;
    };
  }, [fx.caseId, fx.sourceFilter]);

  const all = useMemo(() => d?.items ?? [], [d]);
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.key, all.filter(f.test).length])), [all]);
  const maxAct = useMemo(() => Math.max(1, ...all.map((c) => c.messages + c.calls + c.emails)), [all]);
  const shown = useMemo(() => {
    const f = FILTERS.find((x) => x.key === filter) ?? FILTERS[0];
    const k = fold(q.trim());
    const kd = q.replace(/\D/g, "").replace(/^0/, "");
    let r = all.filter(f.test);
    if (k)
      r = r.filter(
        (c) =>
          fold(c.peer).includes(k) ||
          (c.names ?? []).some((n) => fold(n).includes(k)) ||
          (kd.length >= 3 && [c.peer, ...(c.raws ?? [])].some((x) => x.replace(/\D/g, "").includes(kd)))
      );
    const s = SORTS.find((x) => x.key === sort);
    return s && s.key !== "activity" ? [...r].sort(s.cmp) : r;
  }, [all, filter, q, sort]);
  const current = sel ? (all.find((c) => c.peer === sel) ?? null) : null;
  const sugg = d?.suggestions ?? [];

  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>(".fx-ct-row") ?? []);
    if (!rows.length) return;
    e.preventDefault();
    const i = rows.findIndex((r) => r === document.activeElement);
    const n = e.key === "ArrowDown" ? Math.min(rows.length - 1, i + 1) : Math.max(0, i - 1);
    rows[n].focus();
    const peer = rows[n].dataset.peer;
    if (peer) setSel(peer);
  };

  return (
    <div className="fx-page fx-ct">
      <header className="fx-ct-head">
        <div className="fx-ct-title">
          <h2 className="fx-h2">Danh bạ</h2>
          <Scope summary="Gộp theo số đã chuẩn hoá (+84…) / email từ danh bạ, tin nhắn, cuộc gọi, email của mọi nguồn.">
            Số ngắn / mã dịch vụ giữ nguyên dạng gốc. Đầu số cũ 11 số không tự đổi sang số mới. Hệ thống không tự gộp hai định danh — các trường hợp nghi trùng được nêu ra để xem xét.
          </Scope>
        </div>
        <div className="fx-ct-tools">
          <label className="fx-ct-search">
            <Search size={15} aria-hidden />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setQ("");
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  listRef.current?.querySelector<HTMLButtonElement>(".fx-ct-row")?.focus();
                }
              }}
              placeholder="Tìm tên, số điện thoại (0912… hay +84912…), email…"
              aria-label="Tìm trong danh bạ"
            />
            {q && (
              <button type="button" className="fx-ct-clear" onClick={() => setQ("")} aria-label="Xoá từ khoá">
                <X size={13} aria-hidden />
              </button>
            )}
          </label>
          <label className="fx-ct-sort" title="Sắp xếp">
            <ArrowDownWideNarrow size={14} aria-hidden />
            <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sắp xếp danh bạ">
              {SORTS.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>

      <div className="fx-ct-ledger" role="toolbar" aria-label="Lọc danh bạ">
        {FILTERS.map((f) => {
          const on = filter === f.key;
          const n = d ? counts[f.key] : null;
          return (
            <button
              key={f.key || "all"}
              type="button"
              className={`fx-ct-stat fx-ct-stat--${f.key || "all"} ${on ? "is-on" : ""}`}
              onClick={() => setFilter(on && f.key ? "" : f.key)}
              aria-pressed={on}
              disabled={!on && n === 0}
            >
              <f.icon size={14} aria-hidden />
              <span className="fx-ct-stat-v">{n === null ? "—" : fmtNum(n)}</span>
              <span className="fx-ct-stat-l">{f.label}</span>
            </button>
          );
        })}
      </div>

      {sugg.length > 0 && (
        <section className={`fx-ct-review ${showSugg ? "is-open" : ""}`} aria-label="Định danh cần xem xét">
          <button type="button" className="fx-ct-review-h" onClick={() => setShowSugg((v) => !v)} aria-expanded={showSugg}>
            <AlertTriangle size={15} aria-hidden />
            <span>
              <b>{fmtNum(sugg.length)}</b> trường hợp nghi trùng cần người phân tích xem xét — hệ thống <b>không</b> tự gộp
            </span>
            <span className="fx-ct-review-t">{showSugg ? "Thu gọn" : "Xem"}</span>
          </button>
          {showSugg && (
            <ul className="fx-ct-review-list">
              {sugg.slice(0, 60).map((s, i) => (
                <li key={i}>
                  {s.type === "same_peer_many_names" ? (
                    <>
                      <span className="fx-ct-review-k">Một số · {s.names.length} tên</span>
                      <button
                        type="button"
                        className="fx-link mono"
                        onClick={() => {
                          setQ("");
                          setFilter("");
                          setSel(s.peer);
                        }}
                      >
                        {s.peer}
                      </button>
                      <span className="fx-ct-review-v">{s.names.join(" · ")}</span>
                    </>
                  ) : (
                    <>
                      <span className="fx-ct-review-k">Một tên · {s.peers.length} số</span>
                      <button type="button" className="fx-link" onClick={() => setQ(s.name)}>
                        “{s.name}”
                      </button>
                      <span className="fx-ct-review-v mono">{s.peers.join(" · ")}</span>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <ErrorBox error={err} />
      <div className={`fx-ct-body ${current ? "has-profile" : ""}`}>
        <section className="fx-ct-main" aria-label="Danh sách định danh">
          <div className="fx-ct-cols" aria-hidden>
            <span>Định danh</span>
            <span>Liên lạc</span>
            <span>Lần cuối</span>
          </div>
          <div className="fx-ct-list" ref={listRef} onKeyDown={onListKey}>
            {!d && !err && Array.from({ length: 8 }, (_, i) => <span key={i} className="fx-ct-skel" aria-hidden />)}
            {shown.map((c) => (
              <Row key={c.peer} c={c} maxAct={maxAct} selected={sel === c.peer} onOpen={() => setSel(sel === c.peer ? null : c.peer)} />
            ))}
            {d && !shown.length && (
              <div className="fx-ct-empty">
                <Users size={28} aria-hidden />
                <p>{all.length ? "Không có định danh khớp." : "Hồ sơ chưa có định danh nào."}</p>
                {(q || filter) && (
                  <button
                    type="button"
                    className="setting-btn fx-btn-sm"
                    onClick={() => {
                      setQ("");
                      setFilter("");
                    }}
                  >
                    Bỏ lọc
                  </button>
                )}
              </div>
            )}
          </div>
          {d && shown.length > 0 && (
            <p className="fx-ct-foot">
              <span>
                <b>{fmtNum(shown.length)}</b> / {fmtNum(all.length)} định danh{all.length >= 5000 ? " (giới hạn 5.000 — dùng ô tìm để thu hẹp)" : ""}
              </span>
              <span className="fx-ct-keys" aria-hidden>
                <kbd>↑</kbd>
                <kbd>↓</kbd> duyệt
              </span>
            </p>
          )}
        </section>
        {current && <Profile c={current} onClose={() => setSel(null)} />}
      </div>
    </div>
  );
}

function Row({ c, maxAct, selected, onOpen }: { c: Contact; maxAct: number; selected: boolean; onOpen: () => void }) {
  const name = c.names?.[0];
  const act = c.messages + c.calls + c.emails;
  return (
    <button type="button" data-peer={c.peer} className={`fx-ct-row ${selected ? "is-selected" : ""}`} onClick={onOpen} aria-current={selected || undefined}>
      <Avatar label={name || c.peer} size={38} />
      <span className="fx-ct-id">
        <span className="fx-ct-name-row">
          <span className={`fx-ct-name ${name ? "" : "is-raw"}`}>{name || c.peer}</span>
          {(c.names?.length ?? 0) > 1 && (
            <span className="fx-ct-tag fx-ct-tag--warn" title={c.names!.join(" · ")}>
              +{c.names!.length - 1} tên
            </span>
          )}
          {c.deleted_entries > 0 && (
            <span className="fx-ct-tag fx-ct-tag--del" title={`${c.deleted_entries} mục danh bạ đã xoá còn khôi phục được`}>
              <Trash2 size={10} aria-hidden /> đã xoá
            </span>
          )}
        </span>
        <span className="fx-ct-sub">
          {name && <span className="mono">{c.peer}</span>}
          {c.unnormalized ? <span>số dịch vụ / chưa chuẩn hoá</span> : null}
          {!c.contact_entries && <span>không lưu trong danh bạ</span>}
          {c.sources > 1 && (
            <span title="Xuất hiện ở bao nhiêu nguồn (thiết bị) khác nhau">
              <Smartphone size={11} aria-hidden /> {c.sources} nguồn
            </span>
          )}
        </span>
      </span>
      <span className="fx-ct-act">
        {act > 0 ? (
          <>
            <span className="fx-ct-nums">
              <span className={c.messages ? "" : "is-zero"} title="Tin nhắn">
                <MessageSquareText size={12} aria-hidden /> {fmtNum(c.messages)}
              </span>
              <span className={c.calls ? "" : "is-zero"} title={c.calls ? `Cuộc gọi · tổng ${fmtClock(c.call_seconds)}` : "Cuộc gọi"}>
                <Phone size={12} aria-hidden /> {fmtNum(c.calls)}
              </span>
              <span className={c.emails ? "" : "is-zero"} title="Email">
                <Mail size={12} aria-hidden /> {fmtNum(c.emails)}
              </span>
            </span>
            <span className="fx-ct-bar" aria-hidden>
              <i className="m" style={{ width: `${(c.messages / maxAct) * 100}%` }} />
              <i className="c" style={{ width: `${(c.calls / maxAct) * 100}%` }} />
              <i className="e" style={{ width: `${(c.emails / maxAct) * 100}%` }} />
            </span>
          </>
        ) : (
          <span className="fx-ct-noact">chỉ có trong danh bạ</span>
        )}
      </span>
      <span className="fx-ct-last" title={c.last_ts ? fmtTime(c.last_ts) : undefined}>
        {rel(c.last_ts)}
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------ Hồ sơ định danh */
function Profile({ c, onClose }: { c: Contact; onClose: () => void }) {
  const fx = useFx();
  const [recent, setRecent] = useState<{ peer: string; items: Art[] } | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const res = await Promise.all(
        ["message", "call", "email", "contact"].map((k) => {
          const u = new URLSearchParams({ kind: k, peer: c.peer, limit: "8" });
          if (fx.sourceFilter) u.set("sourceId", fx.sourceFilter);
          return api<{ items: Art[] }>(`/cases/${fx.caseId}/artifacts?${u}`)
            .then((r) => r.items)
            .catch(() => [] as Art[]);
        })
      );
      if (alive) setRecent({ peer: c.peer, items: res.flat().sort((a, b) => (b.ts ?? "").localeCompare(a.ts ?? "")) });
    })();
    return () => {
      alive = false;
    };
  }, [fx.caseId, fx.sourceFilter, c.peer]);
  const loaded = recent?.peer === c.peer ? recent.items : null;
  const names = c.names ?? [];
  const raws = (c.raws ?? []).filter((r) => r !== c.peer);
  const entries = loaded?.filter((a) => a.kind === "contact") ?? [];
  const events = loaded?.filter((a) => a.kind !== "contact").slice(0, 12) ?? [];
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(c.peer);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      /* trình duyệt chặn clipboard — bỏ qua */
    }
  };
  return (
    <aside className="fx-ct-prof" aria-label={`Hồ sơ định danh ${c.peer}`}>
      <button type="button" className="fx-ct-prof-x" onClick={onClose} aria-label="Đóng hồ sơ">
        <X size={15} aria-hidden />
      </button>
      <div className="fx-ct-prof-top">
        <Avatar label={names[0] || c.peer} size={56} />
        <div className="fx-ct-prof-id">
          <h3>{names[0] || c.peer}</h3>
          <button type="button" className="fx-ct-peer" onClick={copy} title="Chép định danh">
            {isEmail(c.peer) ? <Mail size={12} aria-hidden /> : <Phone size={12} aria-hidden />}
            <span className="mono">{c.peer}</span>
            {copied ? <Check size={12} aria-label="Đã chép" /> : <Copy size={12} aria-hidden />}
          </button>
        </div>
      </div>

      {names.length > 1 && (
        <div className="fx-ct-alias">
          <p className="fx-ct-alias-h">
            <AlertTriangle size={13} aria-hidden /> Cùng định danh được lưu với {names.length} tên — cần đối chiếu, không tự gộp
          </p>
          <div className="fx-ct-chips">
            {names.map((n) => (
              <span key={n} className="fx-ct-chip">
                <UserRound size={11} aria-hidden /> {n}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="fx-ct-facts">
        <button type="button" disabled={!c.messages} onClick={() => fx.go("messages", { q: c.peer })} title="Mở ở tab Tin nhắn">
          <span className="fx-ct-fact-l">
            <MessageSquareText size={13} aria-hidden /> Tin nhắn
          </span>
          <b>{fmtNum(c.messages)}</b>
        </button>
        <button type="button" disabled={!c.calls} onClick={() => fx.go("calls", { peer: c.peer })} title="Mở ở tab Cuộc gọi">
          <span className="fx-ct-fact-l">
            <Phone size={13} aria-hidden /> Cuộc gọi
          </span>
          <b>
            {fmtNum(c.calls)}
            {c.call_seconds > 0 && <small>{fmtClock(c.call_seconds)}</small>}
          </b>
        </button>
        <button type="button" disabled={!c.emails} onClick={() => fx.go("emails", { q: c.peer })} title="Mở ở tab Email">
          <span className="fx-ct-fact-l">
            <Mail size={13} aria-hidden /> Email
          </span>
          <b>{fmtNum(c.emails)}</b>
        </button>
        <div>
          <span className="fx-ct-fact-l">
            <Smartphone size={13} aria-hidden /> Nguồn
          </span>
          <b>{c.sources}</b>
        </div>
      </div>

      <dl className="fx-dl fx-ct-dl">
        <dt>Liên lạc gần nhất</dt>
        <dd>{c.last_ts ? fmtTime(c.last_ts) : "—"}</dd>
        <dt>Mục danh bạ</dt>
        <dd>
          {c.contact_entries ? `${c.contact_entries} mục` : "không lưu trong danh bạ"}
          {c.deleted_entries > 0 && <span className="fx-text-yellow"> · {c.deleted_entries} đã xoá</span>}
        </dd>
        {raws.length > 0 && (
          <>
            <dt>Dạng gốc</dt>
            <dd className="mono fx-break">{raws.join(" · ")}</dd>
          </>
        )}
        {c.unnormalized && (
          <>
            <dt>Ghi chú</dt>
            <dd>Số ngắn / mã dịch vụ — giữ nguyên dạng gốc</dd>
          </>
        )}
      </dl>

      {entries.length > 0 && (
        <section className="fx-ct-sec">
          <h4 className="fx-ct-sec-h">Mục danh bạ gốc</h4>
          <ul className="fx-ct-entries">
            {entries.map((a) => (
              <li key={a.id}>
                <span className="fx-ct-entry-n">
                  {a.peer_name || a.contact_name || "(không tên)"}
                  {a.status === "deleted" && <span className="fx-ct-tag fx-ct-tag--del">đã xoá</span>}
                </span>
                <Prov a={a} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="fx-ct-sec">
        <h4 className="fx-ct-sec-h">Liên lạc gần nhất</h4>
        {!loaded && <p className="fx-ct-muted">Đang tải…</p>}
        {loaded && !events.length && <p className="fx-ct-muted">Không có tin nhắn, cuộc gọi hay email nào.</p>}
        <ol className="fx-ct-tl">
          {events.map((a) => (
            <li key={`${a.kind}-${a.id}`} className={`fx-ct-ev fx-ct-ev--${a.kind}`}>
              <span className="fx-ct-ev-ico" aria-hidden>
                {a.kind === "call" ? (
                  a.status === "missed" || a.status === "rejected" ? <PhoneMissed size={13} /> : <Phone size={13} />
                ) : a.kind === "email" ? (
                  <Mail size={13} />
                ) : (
                  <MessageSquareText size={13} />
                )}
              </span>
              <div className="fx-ct-ev-b">
                <p className="fx-ct-ev-h">
                  <span className={`fx-ct-dir ${a.direction === "out" ? "is-out" : ""}`}>
                    {a.direction === "out" ? <ArrowUpRight size={11} aria-hidden /> : a.direction === "in" ? <ArrowDownLeft size={11} aria-hidden /> : null}
                    {evLabel(a)}
                  </span>
                  <time title={a.ts_raw ? `Giá trị gốc: ${a.ts_raw}` : undefined}>{a.ts ? fmtTime(a.ts) : "không rõ thời gian"}</time>
                </p>
                {a.kind === "call" ? (
                  <p className="fx-ct-ev-t">{a.duration_s ? `Thời lượng ${fmtClock(a.duration_s)}` : "Không kết nối"}</p>
                ) : a.title || a.body ? (
                  <p className="fx-ct-ev-t">{a.kind === "email" && a.title ? a.title : a.body}</p>
                ) : null}
                <Prov a={a} />
              </div>
            </li>
          ))}
        </ol>
      </section>
    </aside>
  );
}

function evLabel(a: Art) {
  if (a.kind === "call") return a.direction === "out" ? "Gọi đi" : a.status === "missed" ? "Gọi nhỡ" : a.status === "rejected" ? "Từ chối" : "Gọi đến";
  if (a.kind === "email") return a.direction === "out" ? "Email gửi" : "Email nhận";
  return a.direction === "out" ? "Tin gửi" : "Tin nhận";
}
