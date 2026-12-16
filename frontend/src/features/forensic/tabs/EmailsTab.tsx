"use client";

/**
 * Tab Email — hộp thư đọc chứng cứ: danh sách gom theo ngày + khung đọc.
 * Mỗi thư giữ dòng "Nguồn" về tệp EML/MBOX gốc; đính kèm đã tách thành tệp riêng trong hồ sơ, bấm để mở.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown, ChevronLeft, ChevronUp, Copy, File, FileArchive, FileImage, FileSpreadsheet, FileText, Inbox, Mail, Paperclip, Search, X,
} from "lucide-react";
import { fmtBytes, fmtNum, fmtTime } from "../api";
import { useFx } from "../context";
import { ErrorBox, Marked, PageHead, Scope } from "../ui";
import { AddToReport } from "../AddToReport";
import { Avatar, Prov, qsOf, shortTime, usePaged, type Art } from "./CommsTabs";
import "./emails.css";

type Addr = { name: string | null; address: string | null };
type Att = { name: string; size: number; type: string; sha256: string | null };
const TZ = { timeZone: "Asia/Ho_Chi_Minh" } as const;
const addrs = (l: unknown) => ((l as Addr[] | undefined) ?? []).filter((a) => a.address || a.name);
const fmtAddr = (a: Addr) => (a.name ? `${a.name} <${a.address}>` : (a.address ?? ""));
const sender = (e: Art) => e.peer_name || e.contact_name || e.peer || "(không rõ người gửi)";
const attsOf = (e: Art) => (e.extra?.attachments as Att[] | undefined) ?? [];
const snippet = (b: string | null) => (b ?? "").replace(/^>.*$/gm, "").replace(/\s+/g, " ").trim().slice(0, 160);

/** Nhóm ngày kiểu hộp thư: Hôm nay / Hôm qua / Tuần này / Tháng MM/YYYY / Không rõ. */
function bucket(ts: string | null, now: Date) {
  if (!ts) return "Không rõ thời gian";
  const d = new Date(ts);
  const day = (x: Date) => x.toLocaleDateString("en-CA", TZ);
  const diff = (Date.parse(day(now)) - Date.parse(day(d))) / 86_400_000;
  if (diff === 0) return "Hôm nay";
  if (diff === 1) return "Hôm qua";
  if (diff > 1 && diff < 7) return "7 ngày qua";
  return `Tháng ${d.toLocaleDateString("vi-VN", { ...TZ, month: "numeric", year: "numeric" })}`;
}

function AttIcon({ a, size = 18 }: { a: Att; size?: number }) {
  const n = a.name.toLowerCase();
  const t = a.type || "";
  if (t.startsWith("image/")) return <FileImage size={size} aria-hidden />;
  if (/sheet|excel|csv/.test(t) || /\.(xlsx?|csv|ods)$/.test(n)) return <FileSpreadsheet size={size} aria-hidden />;
  if (/zip|rar|7z|tar|gzip/.test(t) || /\.(zip|rar|7z|tar|gz)$/.test(n)) return <FileArchive size={size} aria-hidden />;
  if (/pdf|word|text|document/.test(t) || /\.(pdf|docx?|txt|odt|rtf)$/.test(n)) return <FileText size={size} aria-hidden />;
  return <File size={size} aria-hidden />;
}
const attKind = (a: Att) => {
  const t = a.type || "";
  const n = a.name.toLowerCase();
  if (t.includes("pdf") || n.endsWith(".pdf")) return "pdf";
  if (t.startsWith("image/")) return "img";
  if (/sheet|excel|csv/.test(t) || /\.(xlsx?|csv)$/.test(n)) return "xls";
  if (/word|document/.test(t) || /\.docx?$/.test(n)) return "doc";
  if (/zip|rar|7z/.test(t) || /\.(zip|rar|7z)$/.test(n)) return "zip";
  return "oth";
};

/** Thân thư: dòng trích dẫn ("> …") làm nhạt; tô từ khoá đang tìm. */
function Body({ text, terms }: { text: string; terms: string[] }) {
  const blocks: { quote: boolean; lines: string[] }[] = [];
  for (const line of text.split("\n")) {
    const quote = /^\s*>/.test(line);
    const last = blocks[blocks.length - 1];
    if (last && last.quote === quote) last.lines.push(line);
    else blocks.push({ quote, lines: [line] });
  }
  return (
    <div className="fx-em-body fx-mail-body">
      {blocks.map((b, i) =>
        b.quote ? (
          <blockquote key={i}>
            <Marked text={b.lines.map((l) => l.replace(/^\s*>\s?/, "")).join("\n")} terms={terms} />
          </blockquote>
        ) : (
          <p key={i}>
            <Marked text={b.lines.join("\n")} terms={terms} />
          </p>
        )
      )}
    </div>
  );
}

export function EmailsTab() {
  const fx = useFx();
  const [q, setQ] = useState(fx.param("q") ?? "");
  const [peer, setPeer] = useState("");
  const [onlyAtt, setOnlyAtt] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [copied, setCopied] = useState(false);
  const p = usePaged<Art>(`/cases/${fx.caseId}/artifacts?${qsOf({ kind: "email", sourceId: fx.sourceFilter, q: q.trim(), peer, limit: "500" })}`);
  const id = fx.param("id");
  const listRef = useRef<HTMLUListElement>(null);
  const readRef = useRef<HTMLElement>(null);

  // Người gửi: đếm trên tập đã tải khi chưa lọc người gửi (giữ danh sách ổn định khi đang lọc).
  const [senders, setSenders] = useState<[string, string, number][]>([]);
  useEffect(() => {
    if (peer || p.loading) return;
    const m = new Map<string, [string, number]>();
    for (const e of p.items) if (e.peer) m.set(e.peer, [sender(e), (m.get(e.peer)?.[1] ?? 0) + 1]);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- chỉ chụp lại khi tập chưa lọc người gửi đổi
    setSenders([...m].map(([k, [n, c]]) => [k, n, c] as [string, string, number]).sort((a, b) => b[2] - a[2]));
  }, [p.items, p.loading, peer]);

  const items = useMemo(() => (onlyAtt ? p.items.filter((e) => attsOf(e).length) : p.items), [p.items, onlyAtt]);
  const nAtt = useMemo(() => p.items.filter((e) => attsOf(e).length).length, [p.items]);
  const cur = useMemo(() => items.find((e) => e.id === id) ?? p.items.find((e) => e.id === id) ?? null, [items, p.items, id]);
  const idx = cur ? items.indexOf(cur) : -1;
  const open = (e: Art | undefined) => e && fx.go("emails", { id: e.id, q: q || null });
  const terms = q.trim() ? [q.trim()] : [];
  useEffect(() => {
    readRef.current?.scrollTo({ top: 0 });
    listRef.current?.querySelector(".is-selected")?.scrollIntoView({ block: "nearest" });
  }, [id]);

  // j/k hoặc ↑↓ khi không gõ chữ: chuyển thư; Esc: đóng thư (di động quay về danh sách).
  useEffect(() => {
    const h = (ev: KeyboardEvent) => {
      const t = ev.target as HTMLElement;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const k = ev.key;
      if (k === "j" || k === "ArrowDown") open(items[Math.min(items.length - 1, idx + 1)]);
      else if (k === "k" || k === "ArrowUp") open(items[Math.max(0, idx - 1)]);
      else if (k === "Escape" && cur) fx.go("emails", { id: null, q: q || null });
      else return;
      ev.preventDefault();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });

  const now = new Date();
  const rows: React.ReactNode[] = [];
  let lastB = "";
  for (const e of items) {
    const b = bucket(e.ts, now);
    if (b !== lastB) {
      rows.push(
        <li key={`b-${b}-${e.id}`} className="fx-em-day" role="presentation">
          {b}
        </li>
      );
      lastB = b;
    }
    const na = attsOf(e).length;
    const on = cur?.id === e.id;
    rows.push(
      <li key={e.id}>
        <button type="button" className={`fx-chat-item ${on ? "is-selected" : ""}`} onClick={() => open(e)} aria-current={on ? "true" : undefined}>
          <Avatar label={sender(e)} size={34} />
          <span className="fx-em-item-main">
            <span className="fx-chat-row">
              <span className="fx-strong fx-ellipsis">
                <Marked text={sender(e)} terms={terms} />
              </span>
              <span className="fx-chat-time" title={e.ts ? fmtTime(e.ts) : ""}>
                {shortTime(e.ts)}
              </span>
            </span>
            <span className="fx-chat-row">
              <span className="fx-ellipsis fx-chat-subj">
                <Marked text={e.title || "(không tiêu đề)"} terms={terms} />
              </span>
              {na > 0 && (
                <span className="fx-chat-att" title={`${na} tệp đính kèm`}>
                  <Paperclip size={11} aria-label="Có đính kèm" />
                  {na}
                </span>
              )}
            </span>
            <span className="fx-ellipsis fx-chat-last">
              <Marked text={snippet(e.body)} terms={terms} />
            </span>
          </span>
        </button>
      </li>
    );
  }

  const to = cur ? addrs(cur.extra.to) : [];
  const cc = cur ? addrs(cur.extra.cc) : [];
  const bcc = cur ? addrs(cur.extra.bcc) : [];
  const atts = cur ? attsOf(cur) : [];
  const msgId = cur?.extra?.message_id as string | undefined;

  return (
    <div className="fx-page fx-em-page">
      <PageHead
        info={<Scope summary="Đọc tệp EML / MBOX · đính kèm được tách thành tệp riêng trong hồ sơ (đi tiếp phân tích ảnh, tài liệu…) · chưa hỗ trợ Outlook .msg/.pst" />}
        title="Email"
        count={p.loading ? null : items.length}
        unit="thư"
        more={Boolean(p.more)}
      />
      <ErrorBox error={p.err} />
      <div className={`fx-chat fx-em ${cur ? "has-sel" : ""}`}>
        <aside className="fx-em-side">
          <div className="fx-em-tools">
            <label className="fx-em-search">
              <Search size={15} aria-hidden />
              <input placeholder="Tìm người gửi, tiêu đề, nội dung…" aria-label="Lọc email" value={q} onChange={(e) => setQ(e.target.value)} />
              {q && (
                <button type="button" onClick={() => setQ("")} aria-label="Xoá tìm kiếm">
                  <X size={13} />
                </button>
              )}
            </label>
            <div className="fx-em-filters">
              <button type="button" className={`fx-em-chip ${!onlyAtt ? "is-on" : ""}`} aria-pressed={!onlyAtt} onClick={() => setOnlyAtt(false)}>
                <Inbox size={13} aria-hidden /> Tất cả
              </button>
              <button type="button" className={`fx-em-chip ${onlyAtt ? "is-on" : ""}`} aria-pressed={onlyAtt} onClick={() => setOnlyAtt(!onlyAtt)}>
                <Paperclip size={13} aria-hidden /> Có đính kèm <span>{fmtNum(nAtt)}</span>
              </button>
              {senders.length > 1 && (
                <select className={`fx-em-select ${peer ? "is-on" : ""}`} aria-label="Người gửi" value={peer} onChange={(e) => setPeer(e.target.value)}>
                  <option value="">Mọi người gửi</option>
                  {senders.map(([k, n, c]) => (
                    <option key={k} value={k}>
                      {n === k ? k : `${n} · ${k}`} ({c})
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
          <ul className="fx-chat-list" aria-label="Danh sách email" ref={listRef}>
            {p.loading &&
              !p.items.length &&
              Array.from({ length: 7 }, (_, i) => (
                <li key={i} className="fx-em-skel" aria-hidden>
                  <i />
                  <span>
                    <b />
                    <b />
                    <b />
                  </span>
                </li>
              ))}
            {rows}
            {!p.loading && !items.length && <li className="fx-em-none">{q || peer || onlyAtt ? "Không có thư khớp bộ lọc." : "Chưa có email."}</li>}
            {p.more && (
              <li className="fx-chat-more">
                <button type="button" className="setting-btn fx-btn-sm" onClick={p.more}>
                  Tải thêm
                </button>
              </li>
            )}
          </ul>
        </aside>

        <div className="fx-chat-view">
          {!cur ? (
            <div className="fx-chat-empty">
              <span className="fx-em-empty-ico">
                <Mail size={26} aria-hidden />
              </span>
              <h3 className="fx-em-empty-t">Chọn một thư để đọc</h3>
              <p>Xem người gửi, người nhận, tệp đính kèm và nội dung — mỗi thư kèm dẫn chiếu về tệp EML/MBOX gốc.</p>
              {!p.loading && p.items.length > 0 && (
                <dl className="fx-em-sum">
                  <div>
                    <dt>Thư</dt>
                    <dd>{fmtNum(p.items.length)}</dd>
                  </div>
                  <div>
                    <dt>Có đính kèm</dt>
                    <dd>{fmtNum(nAtt)}</dd>
                  </div>
                  <div>
                    <dt>Người gửi</dt>
                    <dd>{fmtNum(senders.length)}</dd>
                  </div>
                </dl>
              )}
              <p className="fx-em-hint">
                <kbd>J</kbd> <kbd>K</kbd> chuyển thư · <kbd>Esc</kbd> đóng
              </p>
            </div>
          ) : (
            <article className="fx-mail fx-em-read" ref={readRef}>
              <header className="fx-chat-head fx-em-head">
                <button type="button" className="fx-em-back" onClick={() => fx.go("emails", { id: null, q: q || null })} aria-label="Quay lại danh sách thư">
                  <ChevronLeft size={18} />
                </button>
                <h3 className="fx-h3">
                  <Marked text={cur.title || "(không tiêu đề)"} terms={terms} />
                </h3>
                <span className="fx-em-nav">
                  <span className="fx-muted">
                    {idx + 1}/{items.length}
                  </span>
                  <button type="button" onClick={() => open(items[idx - 1])} disabled={idx <= 0} aria-label="Thư trước (K)" title="Thư trước (K)">
                    <ChevronUp size={15} />
                  </button>
                  <button type="button" onClick={() => open(items[idx + 1])} disabled={idx < 0 || idx >= items.length - 1} aria-label="Thư sau (J)" title="Thư sau (J)">
                    <ChevronDown size={15} />
                  </button>
                </span>
              </header>

              <section className="fx-em-from">
                <Avatar label={sender(cur)} size={42} />
                <div className="fx-em-from-main">
                  <span className="fx-em-from-name">
                    <b>{sender(cur)}</b>
                    {cur.peer && cur.peer !== sender(cur) && <span className="fx-muted fx-break">&lt;{cur.peer}&gt;</span>}
                  </span>
                  <span className="fx-em-to">
                    đến {to.length ? to.map((a) => a.name || a.address).join(", ") : "—"}
                    {cc.length > 0 && `, CC ${cc.length}`}
                    {bcc.length > 0 && `, BCC ${bcc.length}`}
                    <button type="button" className="fx-em-more" onClick={() => setShowAll(!showAll)} aria-expanded={showAll}>
                      {showAll ? "Ẩn chi tiết" : "Chi tiết"} {showAll ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                    </button>
                  </span>
                </div>
                <span className="fx-em-time" title={`Header gốc: ${cur.ts_raw ?? "—"}`}>
                  {cur.ts ? fmtTime(cur.ts) : "—"}
                </span>
              </section>
              <p className="fx-em-prov">
                <span className="fx-muted">Nguồn</span> <Prov a={cur} />
              </p>

              {/* luôn trong DOM (QC + chứng cứ); gập bằng CSS khi chưa mở chi tiết */}
              <dl className={`fx-dl fx-em-dl ${showAll ? "is-open" : ""}`}>
                <dt>Từ</dt>
                <dd className="fx-break">{cur.peer_name ? `${cur.peer_name} <${cur.peer}>` : cur.peer}</dd>
                <dt>Đến</dt>
                <dd className="fx-break">{to.map(fmtAddr).join(", ") || "—"}</dd>
                {cc.length > 0 && (
                  <>
                    <dt>CC</dt>
                    <dd className="fx-break">{cc.map(fmtAddr).join(", ")}</dd>
                  </>
                )}
                {bcc.length > 0 && (
                  <>
                    <dt>BCC</dt>
                    <dd className="fx-break">{bcc.map(fmtAddr).join(", ")}</dd>
                  </>
                )}
                <dt>Thời gian</dt>
                <dd title={`Header gốc: ${cur.ts_raw ?? "—"}`}>
                  {cur.ts ? fmtTime(cur.ts) : "—"} <span className="fx-muted">· gốc: {cur.ts_raw ?? "—"}</span>
                </dd>
                {msgId && (
                  <>
                    <dt>Message-ID</dt>
                    <dd className="fx-break fx-em-mid">
                      <code>{msgId}</code>
                      <button
                        type="button"
                        className="fx-em-copy"
                        onClick={() => {
                          void navigator.clipboard?.writeText(msgId);
                          setCopied(true);
                          setTimeout(() => setCopied(false), 1500);
                        }}
                        aria-label="Sao chép Message-ID"
                        title="Sao chép"
                      >
                        <Copy size={12} />
                        {copied && <span>Đã chép</span>}
                      </button>
                    </dd>
                  </>
                )}
                <dt>Nguồn</dt>
                <dd>
                  <Prov a={cur} />
                </dd>
              </dl>

              {atts.length > 0 && (
                <section className="fx-em-atts-wrap" aria-label="Tệp đính kèm">
                  <h4 className="fx-h4">
                    <Paperclip size={13} aria-hidden /> {atts.length} tệp đính kèm · {fmtBytes(atts.reduce((s, a) => s + (a.size || 0), 0))}
                  </h4>
                  <ul className="fx-atts fx-em-atts">
                    {atts.map((a, i) => {
                      const child = cur.children?.find((c) => c.sha256 === a.sha256);
                      const inner = (
                        <>
                          <span className={`fx-em-att-ico is-${attKind(a)}`}>
                            <AttIcon a={a} />
                          </span>
                          <span className="fx-em-att-main">
                            <span className="fx-ellipsis">{a.name}</span>
                            <span className="fx-muted">
                              {fmtBytes(a.size)}
                              {child ? " · mở tệp đã tách" : " · chưa tách"}
                            </span>
                          </span>
                        </>
                      );
                      return (
                        <li key={i}>
                          {child ? (
                            <button type="button" className="fx-att" onClick={() => fx.select({ kind: "file", id: child.id })} title={`${a.name}\n${a.type}\nSHA-256 ${a.sha256 ?? "—"}`}>
                              {inner}
                            </button>
                          ) : (
                            <span className="fx-att" title={`${a.type}\nSHA-256 ${a.sha256 ?? "—"}`}>
                              {inner}
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}

              {cur.body ? <Body text={cur.body} terms={terms} /> : <p className="fx-em-body fx-mail-body fx-muted">(không có phần văn bản)</p>}

              <footer className="fx-em-foot">
                <AddToReport compact label="+ báo cáo" block={{ type: "artifact", artifact_id: cur.id }} />
              </footer>
            </article>
          )}
        </div>
      </div>
    </div>
  );
}
