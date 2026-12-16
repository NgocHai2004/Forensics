"use client";

/**
 * GĐ3 — các tab dữ liệu có cấu trúc: Tin nhắn, Cuộc gọi, Danh bạ (hợp nhất theo số), Lịch sử truy cập, Email.
 * Mọi bản ghi đều có dòng "Nguồn" mở về tệp CSDL gốc + bảng/rowid; mốc thời gian gốc ở tooltip.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown, ArrowDownLeft, ArrowUpRight, CalendarRange, Check, CheckCheck, ChevronDown, ChevronLeft, ChevronUp, Database, MessageCircle,
  MessageSquare, MessageSquareText, MessagesSquare, Phone, Search, Users, X,
} from "lucide-react";
import { api, fmtNum, fmtTime } from "../api";
import { useFx } from "../context";
import { ErrorBox, Marked, PageHead, Scope } from "../ui";
import { AddToReport } from "../AddToReport";
import "./messages.css";

export type Art = {
  id: string;
  kind: string;
  app: string;
  ts: string | null;
  ts_raw: string | null;
  direction: "in" | "out" | null;
  thread: string | null;
  peer: string | null;
  peer_raw: string | null;
  peer_name: string | null;
  contact_name: string | null;
  body: string | null;
  duration_s: number | null;
  status: string | null;
  url: string | null;
  title: string | null;
  extra: Record<string, unknown>;
  record_ref: { table?: string; rowid?: number; message?: number };
  file_id: string;
  source_id: string;
  file_name: string;
  file_path: string;
  children?: { id: string; name: string; sha256: string }[] | null;
};

export const APP_LABEL: Record<string, string> = {
  android_sms: "SMS (Android)", imessage: "iMessage / SMS (iOS)", android_call: "Android", ios_call: "iOS",
  android_contacts: "Danh bạ Android", ios_contacts: "Danh bạ iOS", chrome: "Chrome / Edge", firefox: "Firefox", safari: "Safari", email: "Email",
};
export const CALL_STATUS: Record<string, string> = {
  answered: "Đã nghe", outgoing: "Gọi đi", missed: "Gọi nhỡ", rejected: "Từ chối", blocked: "Bị chặn", voicemail: "Hộp thư thoại", answered_externally: "Nghe ở thiết bị khác",
};
const MSG_STATUS: Record<string, string> = { read: "đã đọc", unread: "chưa đọc", sent: "đã gửi", draft: "nháp", failed: "gửi lỗi", outbox: "chờ gửi", queued: "chờ gửi", received: "đã nhận" };
export const PARSER_NOTE =
  "Bộ đọc dựng theo cấu trúc CSDL công khai của Android, iOS, Chrome, Firefox, Safari và mới kiểm trên mẫu tự dựng — phiên bản ứng dụng khác có thể khác cấu trúc, cần đối chiếu bản gốc.";

/** Dòng dẫn chiếu bản ghi gốc: tệp + bảng + rowid; bấm mở tệp CSDL. */
export function Prov({ a }: { a: Art }) {
  const fx = useFx();
  const r = a.record_ref;
  return (
    <button type="button" className="fx-link fx-prov" onClick={() => fx.select({ kind: "file", id: a.file_id })} title={`${a.file_path}\nGiá trị thời gian gốc: ${a.ts_raw ?? "—"}`}>
      <Database size={11} aria-hidden />
      <span className="fx-prov-f">{a.file_name}</span>
      <span className="fx-prov-r">{r.table ? ` · ${r.table} #${r.rowid}` : r.message ? ` · thư ${r.message}` : ""}</span>
    </button>
  );
}
const who = (a: Art) => a.contact_name || a.peer_name || a.peer || a.peer_raw || "(không rõ)";

export function usePaged<T extends { id: string }>(url: string | null) {
  const [items, setItems] = useState<T[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const r = await api<{ items: T[]; nextCursor: string | null }>(url);
        if (!alive) return;
        setItems(r.items);
        setCursor(r.nextCursor);
        setErr(null);
      } catch (e) {
        if (alive) setErr((e as Error).message);
      } finally {
        if (alive) setLoading(false);
      }
    }, 200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [url]);
  const more = useCallback(async () => {
    if (!cursor || !url) return;
    const r = await api<{ items: T[]; nextCursor: string | null }>(`${url}&cursor=${encodeURIComponent(cursor)}`);
    setItems((x) => [...x, ...r.items]);
    setCursor(r.nextCursor);
  }, [cursor, url]);
  return { items, err, loading, more: cursor ? more : null };
}

/** Thời gian rút gọn cho danh sách: hôm nay → giờ; còn lại → ngày. Bản đầy đủ ở tooltip. */
export function shortTime(t: string | null) {
  if (!t) return "—";
  const d = new Date(t);
  const o: Intl.DateTimeFormatOptions = { timeZone: "Asia/Ho_Chi_Minh" };
  const day = (x: Date) => x.toLocaleDateString("vi-VN", o);
  return day(d) === day(new Date()) ? d.toLocaleTimeString("vi-VN", { ...o, hour: "2-digit", minute: "2-digit", hour12: false }) : d.toLocaleDateString("vi-VN", { ...o, day: "2-digit", month: "2-digit", year: "2-digit" });
}

export function qsOf(o: Record<string, string | null | undefined | false>) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v) u.set(k, v);
  return u.toString();
}

/* ------------------------------------------------------------------ Tin nhắn */
type Thread = {
  source_id: string; thread: string; app: string; n: number; n_out: number; first_ts: string | null; last_ts: string | null;
  peers: string[]; peer_names?: string[] | null; last_body: string | null; last_dir?: "in" | "out" | null; names: string | null;
};

const TZ = { timeZone: "Asia/Ho_Chi_Minh" } as const;
const MSG_APP_ICON: Record<string, typeof MessageSquare> = { android_sms: MessageSquareText, imessage: MessageCircle };
const appLabel = (a: string) => APP_LABEL[a] ?? a.charAt(0).toUpperCase() + a.slice(1);
const dayKey = (t: string | null) => (t ? new Date(t).toLocaleDateString("en-CA", TZ) : "");
const dayLabel = (t: string | null) =>
  t ? new Date(t).toLocaleDateString("vi-VN", { ...TZ, weekday: "long", day: "numeric", month: "long", year: "numeric" }) : "Không rõ thời gian";
const clock = (t: string | null) => (t ? new Date(t).toLocaleTimeString("vi-VN", { ...TZ, hour: "2-digit", minute: "2-digit", hour12: false }) : "--:--");
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();

/** Tên chính = tên danh bạ đầu tiên; các tên khác lưu cho cùng số = bí danh (chứng cứ, không gộp mất). */
function threadIdent(t: Thread) {
  const names = (t.names ? t.names.split("; ") : (t.peer_names ?? [])).filter(Boolean);
  const bare = t.thread.includes(":") ? t.thread.slice(t.thread.indexOf(":") + 1) : t.thread;
  return { name: names[0] || t.peers.join(", ") || bare, aliases: names.slice(1), phones: names.length ? t.peers : [] };
}

export function Avatar({ label, group, size = 36 }: { label: string; group?: boolean; size?: number }) {
  let h = 0;
  for (const c of label) h = (h * 31 + (c.codePointAt(0) ?? 0)) >>> 0;
  const words = label.replace(/[^\p{L}\p{N} ]/gu, " ").trim().split(/\s+/).filter(Boolean);
  const digits = /^[+\d\s().,-]+$/.test(label);
  const ini = words.length > 1 ? words[0][0] + words[words.length - 1][0] : (words[0] ?? "?").slice(0, 2);
  return (
    <span className="fx-msg-av" style={{ ["--h" as string]: h % 360, width: size, height: size, fontSize: size * 0.36 }} aria-hidden>
      {group ? <Users size={size * 0.46} /> : digits ? <Phone size={size * 0.42} /> : ini.toUpperCase()}
    </span>
  );
}

export function MessagesTab() {
  const fx = useFx();
  const [q, setQ] = useState(fx.param("q") ?? "");
  const [app, setApp] = useState("");
  const [threads, setThreads] = useState<Thread[]>([]);
  const [apps, setApps] = useState<[string, number][]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [findSt, setFindSt] = useState({ key: "", text: "" });
  const [fromEnd, setFromEnd] = useState(0); // vị trí tin khớp tính từ tin MỚI NHẤT (0 = cuối)
  const [away, setAway] = useState(false);
  const sel = fx.param("thread");
  const selSource = fx.param("source");
  const at = fx.param("at");
  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const r = await api<{ items: Thread[] }>(`/cases/${fx.caseId}/threads?${qsOf({ sourceId: fx.sourceFilter, q: q.trim(), app })}`);
        if (!alive) return;
        setThreads(r.items);
        // Chip ứng dụng lấy từ chính dữ liệu (SMS, iMessage, Zalo… từ bản trích thiết bị) — chỉ đếm khi chưa lọc app.
        if (!app) {
          const m = new Map<string, number>();
          for (const x of r.items) m.set(x.app, (m.get(x.app) ?? 0) + 1);
          setApps([...m].sort((a, b) => b[1] - a[1]));
        }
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
  }, [fx.caseId, fx.sourceFilter, q, app]);
  const cur = threads.find((t) => t.thread === sel && (!selSource || t.source_id === selSource));
  const open = (t: Thread) => fx.go("messages", { thread: t.thread, source: t.source_id, at: null, q: q || null });
  const back = () => fx.go("messages", { thread: null, source: null, at: null, q: q || null });
  const msgUrl = sel ? `/cases/${fx.caseId}/artifacts?${qsOf({ kind: "message", thread: sel, sourceId: selSource ?? fx.sourceFilter, order: "asc", limit: "300" })}` : null;
  const msgs = usePaged<Art>(msgUrl);
  const box = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (!msgs.items.length) return;
    const el = at ? box.current?.querySelector(`[data-id="${CSS.escape(at)}"]`) : box.current?.lastElementChild;
    el?.scrollIntoView({ block: at ? "center" : "end" });
  }, [msgs.items, at]);
  // Ô tìm gắn với hội thoại đang mở — đổi hội thoại là tự rỗng.
  const threadKey = `${selSource ?? ""}|${sel ?? ""}`;
  const find = findSt.key === threadKey ? findSt.text : "";
  const setFind = (text: string) => {
    setFindSt({ key: threadKey, text });
    setFromEnd(0);
  };

  // Tìm trong hội thoại: không phân biệt dấu, ▲▼ / Enter nhảy giữa các tin khớp.
  const needle = fold(find.trim());
  const hits = useMemo(() => (needle.length < 2 ? [] : msgs.items.filter((m) => m.body && fold(m.body).includes(needle)).map((m) => m.id)), [msgs.items, needle]);
  const hit = Math.max(0, hits.length - 1 - (fromEnd % Math.max(1, hits.length)));
  const hitId = hits.length ? hits[hit] : null;
  useEffect(() => {
    if (hitId) box.current?.querySelector(`[data-id="${CSS.escape(hitId)}"]`)?.scrollIntoView({ block: "center" });
  }, [hitId]);
  const step = (d: number) => hits.length && setFromEnd((b) => (b - d + hits.length) % hits.length);

  const total = useMemo(() => threads.reduce((s, t) => [s[0] + t.n, s[1] + t.n_out], [0, 0]), [threads]);
  const listKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const btns = [...(listRef.current?.querySelectorAll<HTMLButtonElement>(".fx-chat-item") ?? [])];
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    const n = btns[Math.max(0, Math.min(btns.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
    if (!n) return;
    e.preventDefault();
    n.focus();
    n.click();
  };
  const terms = q.trim() ? [q.trim()] : [];
  const id = cur ? threadIdent(cur) : null;
  const multi = !!cur && cur.peers.length > 1;
  const peerName = id?.name ?? sel ?? "";

  // Mốc ngày + gom tin liên tiếp cùng người gửi trong 5 phút (bong bóng sát nhau như ứng dụng nhắn tin).
  const rows: React.ReactNode[] = [];
  let prev: Art | null = null;
  for (const m of msgs.items) {
    const dk = dayKey(m.ts);
    const newDay = !prev || dayKey(prev.ts) !== dk;
    if (newDay)
      rows.push(
        <div className="fx-msg-day" key={`d-${m.id}`} role="separator">
          <span>{dayLabel(m.ts)}</span>
        </div>
      );
    const cont = !!prev && !newDay && prev.direction === m.direction && who(prev) === who(m) && !!m.ts && !!prev.ts && Date.parse(m.ts) - Date.parse(prev.ts) < 300_000;
    const out = m.direction === "out";
    rows.push(
      <div key={m.id} data-id={m.id} className={`fx-bubble ${out ? "is-out" : "is-in"} ${cont ? "is-cont" : ""} ${m.id === at ? "is-hit" : ""} ${m.id === hitId ? "is-find" : ""}`}>
        {!out && multi && !cont && <span className="fx-bubble-who">{who(m)}</span>}
        <div className="fx-msg-bubble">
          <span className="fx-bubble-body">{m.body ? <Marked text={m.body} terms={needle.length >= 2 ? [find.trim()] : []} /> : <em className="fx-muted">(không có nội dung văn bản)</em>}</span>
          <span className="fx-msg-time" title={`${m.ts ? fmtTime(m.ts) : "Không rõ thời gian"}\nGiá trị gốc: ${m.ts_raw ?? "—"}`}>
            {clock(m.ts)}
            {out && (m.status === "read" ? <CheckCheck size={13} aria-label="đã đọc" /> : m.status === "sent" ? <Check size={13} aria-label="đã gửi" /> : null)}
          </span>
        </div>
        <span className="fx-bubble-meta fx-msg-tools">
          {m.status && <span className="fx-msg-st">{MSG_STATUS[m.status] ?? m.status}</span>}
          {m.extra?.body_from === "attributedBody" && <span className="fx-msg-st">giải mã từ attributedBody</span>}
          <Prov a={m} />
          <AddToReport compact label="+ báo cáo" block={{ type: "artifact", artifact_id: m.id }} />
        </span>
      </div>
    );
    prev = m;
  }

  return (
    <div className="fx-page fx-msg-page">
      <PageHead info={<Scope summary="Hỗ trợ SMS Android, iMessage/SMS iOS và bản trích tin nhắn ứng dụng từ công cụ thu giữ">{PARSER_NOTE}</Scope>} title="Tin nhắn" count={loading ? null : threads.length} unit="hội thoại" />
      <ErrorBox error={err ?? msgs.err} />
      <div className={`fx-chat fx-msg ${sel ? "has-sel" : ""}`}>
        <aside className="fx-msg-side">
          <div className="fx-msg-tools-top">
            <label className="fx-msg-search">
              <Search size={15} aria-hidden />
              <input placeholder="Tìm số, tên, nội dung…" aria-label="Lọc hội thoại" value={q} onChange={(e) => setQ(e.target.value)} />
              {q && (
                <button type="button" className="fx-msg-x" onClick={() => setQ("")} aria-label="Xoá tìm kiếm">
                  <X size={13} />
                </button>
              )}
            </label>
            {apps.length > 0 && (
              <div className="fx-msg-apps" role="group" aria-label="Ứng dụng">
                <button type="button" className={`fx-msg-app ${!app ? "is-on" : ""}`} aria-pressed={!app} onClick={() => setApp("")}>
                  Tất cả
                </button>
                {apps.map(([k, n]) => {
                  const I = MSG_APP_ICON[k] ?? MessageSquare;
                  return (
                    <button type="button" key={k} className={`fx-msg-app ${app === k ? "is-on" : ""}`} aria-pressed={app === k} onClick={() => setApp(app === k ? "" : k)}>
                      <I size={13} aria-hidden />
                      {appLabel(k)}
                      <span className="fx-msg-app-n">{fmtNum(n)}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <ul className="fx-chat-list" aria-label="Danh sách hội thoại" ref={listRef} onKeyDown={listKey}>
            {loading && !threads.length &&
              Array.from({ length: 7 }, (_, i) => (
                <li key={i} className="fx-msg-skel" aria-hidden>
                  <span className="fx-msg-av" />
                  <span>
                    <i />
                    <i />
                  </span>
                </li>
              ))}
            {threads.map((t) => {
              const ti = threadIdent(t);
              const on = cur === t;
              return (
                <li key={`${t.source_id}|${t.thread}`}>
                  <button type="button" className={`fx-chat-item ${on ? "is-selected" : ""}`} onClick={() => open(t)} aria-current={on ? "true" : undefined}>
                    <Avatar label={ti.name} group={t.peers.length > 1} />
                    <span className="fx-msg-item-main">
                      <span className="fx-chat-row">
                        <span className="fx-strong fx-ellipsis">
                          <Marked text={ti.name} terms={terms} />
                        </span>
                        <span className="fx-chat-time" title={t.last_ts ? fmtTime(t.last_ts) : ""}>
                          {shortTime(t.last_ts)}
                        </span>
                      </span>
                      <span className="fx-chat-row">
                        <span className="fx-ellipsis fx-chat-last">
                          {t.last_dir === "out" && <span className="fx-msg-you">Chủ máy: </span>}
                          <Marked text={t.last_body ?? ""} terms={terms} />
                        </span>
                        <span className="fx-chat-n" title={`${fmtNum(t.n)} tin nhắn`}>
                          {fmtNum(t.n)}
                        </span>
                      </span>
                      <span className="fx-msg-item-sub">
                        <span className="fx-ellipsis fx-mono">{ti.phones.join(", ") || appLabel(t.app)}</span>
                        {ti.aliases.length > 0 && <span className="fx-msg-alias">+{ti.aliases.length} tên</span>}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
            {!loading && !threads.length && <li className="fx-msg-none">{q || app ? "Không có hội thoại khớp bộ lọc." : "Chưa có tin nhắn trích xuất được."}</li>}
          </ul>
        </aside>
        <div className="fx-chat-view">
          {!sel ? (
            <div className="fx-chat-empty">
              <span className="fx-msg-empty-ico">
                <MessagesSquare size={26} aria-hidden />
              </span>
              <h3 className="fx-msg-empty-t">Chọn một hội thoại để đọc</h3>
              <p>Tin nhắn hiện theo thời gian, mỗi tin kèm dẫn chiếu về bản ghi gốc trong CSDL thiết bị.</p>
              {!loading && threads.length > 0 && (
                <dl className="fx-msg-sum">
                  <div><dt>Hội thoại</dt><dd>{fmtNum(threads.length)}</dd></div>
                  <div><dt>Tin nhắn</dt><dd>{fmtNum(total[0])}</dd></div>
                  <div><dt>Chủ máy gửi</dt><dd>{fmtNum(total[1])}</dd></div>
                </dl>
              )}
              <p className="fx-msg-hint"><kbd>↑</kbd> <kbd>↓</kbd> chuyển hội thoại trong danh sách</p>
            </div>
          ) : (
            <>
              <header className="fx-chat-head fx-msg-head">
                <button type="button" className="fx-msg-back" onClick={back} aria-label="Quay lại danh sách hội thoại">
                  <ChevronLeft size={18} />
                </button>
                <Avatar label={peerName} group={multi} size={42} />
                <div className="fx-cell-main">
                  <h3 className="fx-h3">
                    <span className="fx-ellipsis">{peerName}</span>
                  </h3>
                  <span className="fx-msg-head-sub">
                    {id && id.phones.length > 0 && <span className="fx-mono">{id.phones.join(", ")}</span>}
                    {id && id.aliases.length > 0 && (
                      <span className="fx-msg-alias" title={`Cùng số được lưu trong danh bạ với các tên:\n${id.aliases.join("\n")}`}>
                        +{id.aliases.length} tên trong danh bạ
                      </span>
                    )}
                    {cur && (
                      <span className="fx-msg-app-tag">
                        {(() => {
                          const I = MSG_APP_ICON[cur.app] ?? MessageSquare;
                          return <I size={12} aria-hidden />;
                        })()}
                        {appLabel(cur.app)}
                      </span>
                    )}
                  </span>
                </div>
                <label className="fx-msg-find">
                  <Search size={14} aria-hidden />
                  <input
                    placeholder="Tìm trong hội thoại"
                    aria-label="Tìm trong hội thoại"
                    value={find}
                    onChange={(e) => setFind(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") step(e.shiftKey ? 1 : -1);
                      if (e.key === "Escape") setFind("");
                    }}
                  />
                  {needle.length >= 2 && (
                    <>
                      <span className="fx-msg-find-n" aria-live="polite">{hits.length ? `${hit + 1}/${hits.length}` : "0"}</span>
                      <button type="button" onClick={() => step(-1)} disabled={!hits.length} aria-label="Tin khớp trước">
                        <ChevronUp size={14} />
                      </button>
                      <button type="button" onClick={() => step(1)} disabled={!hits.length} aria-label="Tin khớp sau">
                        <ChevronDown size={14} />
                      </button>
                    </>
                  )}
                </label>
                {cur && (
                  <div className="fx-msg-stats">
                    <span title="Tin nhận"><ArrowDownLeft size={13} aria-hidden />{fmtNum(cur.n - cur.n_out)} nhận</span>
                    <span title="Chủ máy gửi đi"><ArrowUpRight size={13} aria-hidden />{fmtNum(cur.n_out)} gửi đi</span>
                    {cur.first_ts && cur.last_ts && (
                      <span title={`${fmtTime(cur.first_ts)} → ${fmtTime(cur.last_ts)}`}>
                        <CalendarRange size={13} aria-hidden />
                        {shortTime(cur.first_ts)} → {shortTime(cur.last_ts)}
                      </span>
                    )}
                  </div>
                )}
              </header>
              <div className="fx-msg-legend" aria-hidden>
                <span><ArrowDownLeft size={12} /> {multi ? "Thành viên nhóm" : peerName}</span>
                <span>Chủ máy <ArrowUpRight size={12} /></span>
              </div>
              <div className="fx-msg-scroll">
                <div className="fx-bubbles" ref={box} onScroll={(e) => {
                  const el = e.currentTarget;
                  setAway(el.scrollHeight - el.scrollTop - el.clientHeight > 320);
                }}>
                  {msgs.loading && !msgs.items.length ? (
                    <div className="fx-msg-skel-b" aria-hidden>
                      {[60, 40, 72, 35, 55].map((w, i) => <i key={i} style={{ width: `${w}%` }} className={i % 2 ? "is-out" : ""} />)}
                    </div>
                  ) : (
                    rows
                  )}
                </div>
                {away && (
                  <button type="button" className="fx-msg-down" onClick={() => box.current?.lastElementChild?.scrollIntoView({ block: "end", behavior: "smooth" })} aria-label="Xuống tin mới nhất">
                    <ArrowDown size={16} />
                  </button>
                )}
              </div>
              {msgs.more && (
                <button type="button" className="setting-btn fx-btn-sm fx-chat-more" onClick={msgs.more}>
                  Tải thêm tin mới hơn
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
