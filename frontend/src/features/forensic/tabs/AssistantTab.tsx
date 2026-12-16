"use client";

/**
 * Trợ lý AI của hồ sơ: hỏi bằng tiếng Việt, câu trả lời CHỈ từ dữ liệu hồ sơ, mỗi nhận định có trích dẫn [n]
 * bấm mở đúng tệp / trang / mốc thời gian / tin nhắn / email. Model nội bộ — dữ liệu không ra khỏi hệ thống; giao diện KHÔNG hiện tên mô hình.
 * Bố cục: mỗi lượt là một thẻ (câu hỏi → câu trả lời → thẻ nguồn có trích đoạn); rê [n] ↔ thẻ nguồn tô sáng lẫn nhau;
 * mục lục câu đã hỏi ở cột phải khi đủ rộng; ô hỏi dính đáy.
 */
import { createElement, Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle, ArrowUp, AudioLines, BadgeCheck, Banknote, Check, Clock, Copy, FileText, Film, Globe, Image as ImageIcon, Layers, Loader2, Mail, MapPin,
  MessageSquareText, MessagesSquare, PanelLeftClose, PanelLeftOpen, RotateCcw, Search, ShieldCheck, Sparkles, SquarePen, Trash2, Users, X, type LucideIcon,
} from "lucide-react";
import { api, fmtTime } from "../api";
import { useFx } from "../context";
import { AiTag, PageHead, Scope } from "../ui";
import { FxSelect } from "../FxSelect";
import { AddToReport } from "../AddToReport";
import "./assistant.css";

type Src = { n: number; kind: string; origin: string; file_id: string; source_id: string; name: string; path: string; ref: Record<string, unknown>; label: string; text: string; case_id?: string; case_code?: string; case_name?: string };
type Turn = { id: string; question: string; answer: string; citations: Src[]; used: number[]; grounded: boolean; created_at: string; invalid?: number; subQueries?: string[] };

const KIND: Record<string, string> = { message: "Tin nhắn", email: "Email", web: "Web", document: "Tài liệu", image: "Ảnh", audio: "Ghi âm", video: "Video" };
const KIND_ICON: Record<string, LucideIcon> = { message: MessageSquareText, email: Mail, web: Globe, document: FileText, image: ImageIcon, audio: AudioLines, video: Film };
const kindIcon = (k: string) => KIND_ICON[k] ?? (k.startsWith("web") ? Globe : FileText);
function KindIcon({ kind }: { kind: string }) {
  return createElement(kindIcon(kind), { size: 12, "aria-hidden": true });
}
const EXAMPLES: { icon: LucideIcon; label: string; q: string }[] = [
  { icon: Users, label: "Liên lạc", q: "Ai liên lạc nhiều nhất với chủ máy?" },
  { icon: Banknote, label: "Tiền · giao hàng", q: "Tóm tắt các tin nhắn liên quan đến tiền hoặc giao hàng" },
  { icon: FileText, label: "Tài liệu", q: "Có tài liệu nào nhắc tới hợp đồng không?" },
  { icon: Clock, label: "Thời gian", q: "Chủ máy hoạt động nhiều nhất vào khung giờ nào?" },
  { icon: MapPin, label: "Địa điểm", q: "Những địa điểm nào được nhắc tới nhiều nhất?" },
  { icon: ImageIcon, label: "Hình ảnh", q: "Có ảnh nào chụp giấy tờ, hoá đơn hoặc biển số xe không?" },
];
const SRC_SHOWN = 6;
/** Một cuộc trò chuyện trong thanh lịch sử. id "legacy" = các lượt hỏi trước khi có cuộc trò chuyện. */
type Conv = { id: string; title: string; turns: number; started_at: string; updated_at: string };
const DAY = 86_400_000;
function convGroup(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const t = d.getTime();
  if (t >= today.getTime()) return "Hôm nay";
  if (t >= today.getTime() - DAY) return "Hôm qua";
  if (t >= today.getTime() - 7 * DAY) return "7 ngày qua";
  if (t >= today.getTime() - 30 * DAY) return "30 ngày qua";
  return "Cũ hơn";
}
const MAX_LEN = 1000;

export function AssistantTab() {
  const fx = useFx();
  const [turns, setTurns] = useState<Turn[] | null>(null);
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState<{ q: string; t0: number } | null>(null);
  // Luôn tra cứu sâu (tách câu hỏi con) — tắt thì hệ thống tự chọn theo câu hỏi.
  const [deep, setDeep] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  // Lịch sử trò chuyện: null = cuộc mới (chưa lưu), chuỗi = cuộc đang mở.
  const [convs, setConvs] = useState<Conv[] | null>(null);
  const [conv, setConv] = useState<string | null>(null);
  const [histQ, setHistQ] = useState("");
  const [histOpen, setHistOpen] = useState(true);
  const apiBase = fx.caseId ? `/cases/${fx.caseId}/assistant` : "/assistant";

  const loadConvs = async () => {
    try {
      const r = await api<{ conversations: Conv[] }>(`${apiBase}?list=1`);
      setConvs(r.conversations);
    } catch (e) {
      setConvs([]);
      setErr((e as Error).message);
    }
  };
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- nạp danh sách cuộc khi mở tab / đổi hồ sơ
    void loadConvs();
    setConv(null);
    setTurns([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ theo hồ sơ
  }, [fx.caseId]);
  const openConv = async (id: string) => {
    if (pending) return;
    setConv(id);
    setTurns(null);
    setErr(null);
    try {
      const r = await api<{ items: Turn[] }>(`${apiBase}?conv=${encodeURIComponent(id)}`);
      setTurns(r.items);
    } catch (e) {
      setTurns([]);
      setErr((e as Error).message);
    }
  };
  const newChat = () => {
    if (pending) return;
    setConv(null);
    setTurns([]);
    setErr(null);
    setQuestion("");
    input.current?.focus();
  };
  const removeConv = async (c: Conv) => {
    if (!window.confirm(`Xoá cuộc trò chuyện “${c.title.slice(0, 60)}”? (vẫn lưu trong nhật ký hệ thống)`)) return;
    try {
      await api(`${apiBase}?conv=${encodeURIComponent(c.id)}`, { method: "DELETE" });
      setConvs((l) => (l ?? []).filter((x) => x.id !== c.id));
      if (conv === c.id) newChat();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  useEffect(() => {
    // Bọc ngoặc: Chromium mới cho scrollIntoView() trả Promise — trả thẳng ra sẽ bị React coi là hàm dọn dẹp.
    end.current?.scrollIntoView({ block: "end" });
  }, [turns?.length, pending]);
  // Ô hỏi tự giãn theo nội dung (tối đa ~8 dòng).
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [question]);

  const ask = async (raw: string) => {
    const qn = raw.trim();
    if (qn.length < 3 || pending) return;
    setPending({ q: qn, t0: Date.now() });
    setQuestion("");
    setErr(null);
    try {
      const r = await api<Turn & { conv: string }>(apiBase, { method: "POST", json: { question: qn, ...(fx.caseId && fx.sourceFilter ? { sourceId: fx.sourceFilter } : {}), ...(deep ? { deep: true } : {}), ...(conv ? { conv } : {}) } });
      setTurns((t) => [...(t ?? []), r]);
      // Đưa cuộc lên đầu danh sách (cuộc mới → tạo mục mới, tiêu đề = câu hỏi đầu).
      setConv(r.conv);
      setConvs((l) => {
        const list = l ?? [];
        const old = list.find((x) => x.id === r.conv);
        const item: Conv = old ? { ...old, turns: old.turns + 1, updated_at: r.created_at } : { id: r.conv, title: qn, turns: 1, started_at: r.created_at, updated_at: r.created_at };
        return [item, ...list.filter((x) => x.id !== r.conv)];
      });
    } catch (e) {
      setErr((e as Error).message);
      setQuestion(qn); // trả lại câu hỏi để sửa / gửi lại
    } finally {
      setPending(null);
    }
  };
  const open = (s: Src) => {
    const targetCase = s.case_id ?? fx.caseId ?? null;
    const art = typeof s.ref.artifact === "number" ? String(s.ref.artifact) : null;
    if (art && s.kind === "message") fx.go("messages", { ...(targetCase ? { case: targetCase } : {}), thread: (s.ref.thread as string) ?? null, source: s.source_id, at: art });
    else if (art && s.kind === "email") fx.go("emails", { ...(targetCase ? { case: targetCase } : {}), id: art });
    else if (art && s.kind.startsWith("web")) fx.go("web-history", { ...(targetCase ? { case: targetCase } : {}), q: s.text.slice(0, 60) });
    else if (s.case_id && s.case_id !== fx.caseId) fx.go("files", { case: s.case_id, source: s.source_id });
    else fx.select({ kind: "file", id: s.file_id, page: typeof s.ref.page === "number" ? s.ref.page : undefined, time: typeof s.ref.start === "number" ? s.ref.start : undefined, highlight: s.text.slice(0, 120) });
  };
  const remove = async (id: string) => {
    try {
      await api(`${apiBase}?id=${id}`, { method: "DELETE" });
      setTurns((t) => (t ?? []).filter((x) => x.id !== id));
      void loadConvs();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const reask = (q: string) => {
    setQuestion(q);
    input.current?.focus();
  };

  const n = turns?.length ?? 0;
  const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
  const shownConvs = (convs ?? []).filter((c) => !histQ || fold(c.title).includes(fold(histQ)));
  const groups: [string, Conv[]][] = [];
  for (const c of shownConvs) {
    const g = c.id === "legacy" ? "Trước đây" : convGroup(c.updated_at);
    const last = groups[groups.length - 1];
    if (last && last[0] === g) last[1].push(c);
    else groups.push([g, [c]]);
  }
  return (
    <div className={`fx-as-shell ${histOpen ? "" : "is-hist-closed"}`}>
      <aside className="fx-as-hist" aria-label="Lịch sử trò chuyện">
        <div className="fx-as-hist-top">
          <button type="button" className="fx-as-hist-toggle" onClick={() => setHistOpen((v) => !v)} aria-label={histOpen ? "Thu gọn lịch sử" : "Mở lịch sử"} title={histOpen ? "Thu gọn lịch sử" : "Mở lịch sử"}>
            {histOpen ? <PanelLeftClose size={16} aria-hidden /> : <PanelLeftOpen size={16} aria-hidden />}
          </button>
          {histOpen && (
            <button type="button" className="fx-as-new" onClick={newChat} disabled={Boolean(pending)}>
              <SquarePen size={15} aria-hidden /> Cuộc trò chuyện mới
            </button>
          )}
          {!histOpen && (
            <button type="button" className="fx-as-hist-toggle" onClick={newChat} disabled={Boolean(pending)} aria-label="Cuộc trò chuyện mới" title="Cuộc trò chuyện mới">
              <SquarePen size={16} aria-hidden />
            </button>
          )}
        </div>
        {histOpen && (
          <>
            <label className="fx-as-hist-search">
              <Search size={13} aria-hidden />
              <input placeholder="Tìm trong lịch sử…" value={histQ} onChange={(e) => setHistQ(e.target.value)} aria-label="Tìm trong lịch sử trò chuyện" />
            </label>
            <nav className="fx-as-hist-list">
              {convs === null && <p className="fx-muted fx-as-hist-note">Đang tải…</p>}
              {convs !== null && !shownConvs.length && <p className="fx-muted fx-as-hist-note">{histQ ? "Không có cuộc nào khớp." : "Chưa có cuộc trò chuyện nào."}</p>}
              {groups.map(([g, list]) => (
                <div key={g} className="fx-as-hist-group">
                  <h4>{g}</h4>
                  <ul>
                    {list.map((c) => (
                      <li key={c.id} className={c.id === conv ? "is-on" : ""}>
                        <button type="button" className="fx-as-hist-item" onClick={() => void openConv(c.id)} title={c.title} aria-current={c.id === conv ? "true" : undefined}>
                          <MessagesSquare size={13} aria-hidden />
                          <span className="fx-as-hist-t">{c.id === "legacy" ? "Các câu hỏi trước đây" : c.title}</span>
                          <span className="fx-as-hist-n">{c.turns}</span>
                        </button>
                        <button type="button" className="fx-as-hist-del" onClick={() => void removeConv(c)} aria-label={`Xoá cuộc trò chuyện ${c.title}`} title="Xoá cuộc trò chuyện">
                          <Trash2 size={13} aria-hidden />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </nav>
          </>
        )}
      </aside>
    <div className="fx-page fx-as">
      <PageHead
        info={
          <Scope summary="Trả lời CHỈ từ dữ liệu hồ sơ này, bằng mô hình nội bộ — dữ liệu không gửi ra ngoài. Luôn đối chiếu trích dẫn trước khi dùng.">
            Phạm vi là các nguồn anh/chị được xem. Mỗi ý có trích dẫn [số] bấm để mở bản gốc (đúng tệp, trang, mốc thời gian, tin nhắn, email); [T] là số liệu hệ thống tự đếm. Trợ lý
            nhớ 2 lượt hỏi gần nhất trong cùng cuộc trò chuyện để hiểu câu hỏi tiếp theo; mở “Cuộc trò chuyện mới” để hỏi chủ đề khác. AI có thể đọc sai hoặc bỏ sót.
          </Scope>
        }
        title="Trợ lý AI"
        count={n || null}
        unit="lượt hỏi đáp"
        actions={
          <FxSelect
            id="fx-as-case"
            className="fx-head-case"
            label="Phạm vi hỏi đáp"
            title="Chọn hỏi tất cả vụ án hoặc chỉ định một vụ án"
            value={fx.caseId ?? ""}
            options={[
              { value: "", label: "Tất cả vụ án", sub: `${fx.cases.filter((c) => !c.purged_at).length} vụ án` },
              ...fx.cases.filter((c) => !c.purged_at || c.id === fx.caseId).map((c) => ({ value: c.id, label: c.name, sub: c.code })),
            ]}
            onChange={(v) => fx.go("assistant", { case: v || null, source: null })}
          />
        }
      />
      <div className="fx-as-body">
        <div className="fx-as-thread">
          {turns === null && <SkeletonTurn />}
          {turns !== null && !n && !pending && <Empty onPick={(q) => void ask(q)} />}
          {turns?.map((t) => <TurnCard key={t.id} t={t} canReport={Boolean(fx.caseId)} onOpen={open} onRemove={() => void remove(t.id)} onReask={() => reask(t.question)} />)}
          {pending && <PendingTurn q={pending.q} t0={pending.t0} />}
        </div>
        {/* Mốc cuộn cuối khung tin nhắn (khung này tự cuộn; ô hỏi cố định ở đáy, ngoài khung). */}
        <div ref={end} className="fx-as-end" />
      </div>

      <form
        className="fx-as-dock"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(question);
        }}
      >
        {err && (
          <p className="fx-as-err" role="alert">
            <AlertTriangle size={14} aria-hidden />
            <span>{err}</span>
            {question.trim().length >= 3 && (
              <button type="button" onClick={() => void ask(question)}>
                <RotateCcw size={13} aria-hidden /> Thử lại
              </button>
            )}
            <button type="button" className="fx-as-err-x" onClick={() => setErr(null)} aria-label="Đóng thông báo lỗi">
              <X size={14} aria-hidden />
            </button>
          </p>
        )}
        <div className="fx-as-composer">
          <textarea
            ref={input}
            rows={1}
            maxLength={MAX_LEN}
            placeholder={n ? "Hỏi tiếp, hoặc hỏi điều mới về hồ sơ…" : "Hỏi về dữ liệu trong hồ sơ…"}
            aria-label="Câu hỏi cho trợ lý"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void ask(question);
              }
            }}
          />
          <div className="fx-as-ctrl">
            <label className={`fx-as-deep ${deep ? "is-on" : ""}`} title="Tách câu hỏi thành nhiều truy vấn con, tìm riêng rồi gộp — chậm hơn, phủ rộng hơn. Tắt: hệ thống tự chọn theo câu hỏi.">
              <input type="checkbox" role="switch" checked={deep} onChange={(e) => setDeep(e.target.checked)} />
              <Layers size={13} aria-hidden /> Tra cứu sâu
            </label>
            <span className="fx-as-hint">
              {question.length > MAX_LEN * 0.8 ? (
                <span className="fx-as-count">
                  {question.length}/{MAX_LEN}
                </span>
              ) : (
                <>
                  <kbd>Enter</kbd> gửi · <kbd>Shift</kbd>+<kbd>Enter</kbd> xuống dòng
                </>
              )}
            </span>
            <button type="submit" className="fx-as-send" disabled={Boolean(pending) || question.trim().length < 3}>
              {pending ? <Loader2 size={15} className="vv-spin" aria-hidden /> : <ArrowUp size={15} aria-hidden />}
              Hỏi
            </button>
          </div>
        </div>
        <p className="fx-as-trust">
          <ShieldCheck size={12} aria-hidden /> Chỉ dùng dữ liệu hồ sơ trong phạm vi anh/chị được xem · không gửi ra ngoài · luôn đối chiếu trích dẫn
        </p>
      </form>
    </div>
      <nav className="fx-as-outline" aria-label="Các câu đã hỏi">
        <h3>Các câu đã hỏi{n ? <span className="fx-as-outline-c">{n}</span> : null}</h3>
        {!n ? (
          <p className="fx-muted fx-as-hist-note">Chưa có câu hỏi nào trong cuộc trò chuyện này.</p>
        ) : (
          <ol>
            {turns!.map((t, i) => (
              <li key={t.id}>
                <button type="button" onClick={() => document.getElementById(`as-${t.id}`)?.scrollIntoView({ block: "start", behavior: "smooth" })} title={t.question}>
                  <span className="fx-as-outline-n">{i + 1}</span>
                  <span className="fx-as-outline-q">{t.question}</span>
                </button>
              </li>
            ))}
          </ol>
        )}
      </nav>
    </div>
  );
}

function Empty({ onPick }: { onPick: (q: string) => void }) {
  return (
    <section className="fx-as-empty" aria-labelledby="fx-as-empty-h">
      <span className="fx-as-empty-ico" aria-hidden>
        <Sparkles size={20} />
      </span>
      <h2 id="fx-as-empty-h">Hỏi dữ liệu trong hồ sơ</h2>
      <p>Trợ lý chỉ trả lời từ tin nhắn, cuộc gọi, email, tài liệu, ảnh và ghi âm của hồ sơ này. Mỗi ý có trích dẫn bấm mở đúng bản gốc.</p>
      <ul className="fx-as-sugg">
        {EXAMPLES.map(({ icon: Icon, label, q }) => (
          <li key={q}>
            <button type="button" onClick={() => onPick(q)}>
              <Icon size={15} aria-hidden />
              <span>
                <b>{label}</b>
                {q}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function TurnCard({ t, canReport, onOpen, onRemove, onReask }: { t: Turn; canReport: boolean; onOpen: (s: Src) => void; onRemove: () => void; onReask: () => void }) {
  const [hot, setHot] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  const [copied, setCopied] = useState(false);
  const used = useMemo(() => t.citations.filter((s) => t.used.includes(s.n)), [t]);
  const rest = useMemo(() => t.citations.filter((s) => !t.used.includes(s.n)), [t]);
  const shown = all ? used : used.slice(0, SRC_SHOWN);
  const copy = async () => {
    const src = used.map((s) => `[${s.n}] ${s.label}`).join("\n");
    try {
      await navigator.clipboard.writeText(`${t.question}\n\n${t.answer}${src ? `\n\nNguồn:\n${src}` : ""}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* trình duyệt chặn clipboard (HTTP / quyền) — bỏ qua */
    }
  };
  return (
    <article id={`as-${t.id}`} className={`fx-as-turn ${t.grounded ? "" : "is-ungrounded"}`} aria-labelledby={`as-q-${t.id}`}>
      <header className="fx-as-turn-h">
        <h2 id={`as-q-${t.id}`} className="fx-as-q">
          {t.question}
        </h2>
        <div className="fx-as-acts">
          <button type="button" onClick={() => void copy()} aria-label="Chép câu hỏi, câu trả lời và nguồn" title={copied ? "Đã chép" : "Chép câu trả lời kèm nguồn"}>
            {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
          </button>
          <button type="button" onClick={onReask} aria-label="Đưa câu hỏi này vào ô hỏi để sửa và hỏi lại" title="Hỏi lại / sửa câu hỏi">
            <RotateCcw size={14} aria-hidden />
          </button>
          <button type="button" onClick={onRemove} aria-label="Xoá lượt hỏi đáp" title="Xoá khỏi danh sách (vẫn lưu trong nhật ký)">
            <Trash2 size={14} aria-hidden />
          </button>
        </div>
      </header>
      <div className="fx-as-meta">
        <span className="fx-as-who">
          <Sparkles size={13} aria-hidden /> Trợ lý
        </span>
        <AiTag />
        {t.grounded ? (
          <span className="fx-as-badge is-ok" title="Mọi trích dẫn trỏ tới bản ghi có thật trong hồ sơ">
            <BadgeCheck size={12} aria-hidden /> Có trích dẫn
          </span>
        ) : (
          <span className="fx-as-badge is-warn">
            <AlertTriangle size={12} aria-hidden /> Chưa kiểm chứng
          </span>
        )}
        <span className="fx-as-dim" title="Thời điểm hỏi">
          <Clock size={12} aria-hidden /> {fmtTime(t.created_at)}
        </span>
        <span className="fx-as-dim" title="Số nguồn được trích / số nguồn đã tra cứu">
          {used.length}/{t.citations.length} nguồn
        </span>
      </div>
      {t.subQueries && t.subQueries.length > 0 && (
        <p className="fx-as-sub" title="Câu hỏi tổng hợp được tách thành các truy vấn con, tìm riêng rồi gộp nguồn">
          <span className="fx-as-sub-l">
            <Layers size={12} aria-hidden /> Tra cứu sâu
          </span>
          {t.subQueries.map((x) => (
            <span key={x} className="fx-as-sub-q">
              {x}
            </span>
          ))}
        </p>
      )}
      <Answer text={t.answer} sources={t.citations} onOpen={onOpen} hot={hot} onHot={setHot} />
      {!t.grounded && (
        <p className="fx-as-warn">
          <AlertTriangle size={13} aria-hidden /> Câu trả lời không có trích dẫn hợp lệ — không dùng khi chưa kiểm chứng.
        </p>
      )}
      {t.invalid ? (
        <p className="fx-as-warn">
          <AlertTriangle size={13} aria-hidden /> {t.invalid} trích dẫn không tồn tại đã bị đánh dấu [?].
        </p>
      ) : null}
      {used.length > 0 && (
        <section className="fx-as-srcs" aria-label={`Nguồn được trích (${used.length})`}>
          <h3 className="fx-as-srch">Nguồn được trích</h3>
          <ol className="fx-as-src-grid">
            {shown.map((s) => (
              <li key={s.n}>
                <SourceCard s={s} hot={hot === s.n} onOpen={onOpen} onHot={setHot} />
              </li>
            ))}
          </ol>
          {used.length > SRC_SHOWN && (
            <button type="button" className="fx-as-more" aria-expanded={all} onClick={() => setAll((v) => !v)}>
              {all ? "Thu gọn" : `Xem thêm ${used.length - SRC_SHOWN} nguồn`}
            </button>
          )}
        </section>
      )}
      <footer className="fx-as-foot">
        {rest.length > 0 ? (
          <details className="fx-as-rest">
            <summary>{rest.length} nguồn đã tra cứu nhưng không được trích</summary>
            <ul>
              {rest.map((s) => (
                <li key={s.n}>
                  <button type="button" onClick={() => onOpen(s)} title={s.text}>
                    <KindIcon kind={s.kind} /> <span>{s.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          </details>
        ) : (
          <span />
        )}
        {t.grounded && canReport && <AddToReport compact block={{ type: "assistant", turn_id: t.id }} label="Thêm vào báo cáo" />}
      </footer>
    </article>
  );
}

function SourceCard({ s, hot, onOpen, onHot }: { s: Src; hot: boolean; onOpen: (s: Src) => void; onHot: (n: number | null) => void }) {
  return (
    <button
      type="button"
      className={`fx-as-src ${hot ? "is-hot" : ""}`}
      onClick={() => onOpen(s)}
      onMouseEnter={() => onHot(s.n)}
      onMouseLeave={() => onHot(null)}
      onFocus={() => onHot(s.n)}
      onBlur={() => onHot(null)}
      aria-label={`Mở nguồn ${s.n} (${KIND[s.kind] ?? s.kind}): ${s.label}`}
    >
      <span className="fx-as-src-n">{s.n}</span>
      <span className="fx-as-src-body">
        <span className="fx-as-src-top">
          <KindIcon kind={s.kind} />
          <span className="fx-as-src-label">{s.label}</span>
        </span>
        <span className="fx-as-src-text">{s.text}</span>
      </span>
    </button>
  );
}

function PendingTurn({ q, t0 }: { q: string; t0: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const sec = Math.max(0, Math.round((now - t0) / 1000));
  return (
    <article className="fx-as-turn is-pending" aria-busy="true">
      <header className="fx-as-turn-h">
        <h2 className="fx-as-q">{q}</h2>
      </header>
      <p className="fx-as-busy" role="status">
        <Loader2 size={14} className="vv-spin" aria-hidden />
        <span>Đang tra cứu dữ liệu hồ sơ và soạn câu trả lời</span>
        <span className="fx-as-dim">· {sec} giây</span>
      </p>
      <div className="fx-as-skel" aria-hidden>
        <i />
        <i />
        <i />
      </div>
      {sec >= 15 && <p className="fx-as-dim fx-as-slow">Câu hỏi tổng hợp được tra cứu sâu, thường mất 20–40 giây.</p>}
    </article>
  );
}

function SkeletonTurn() {
  return (
    <div className="fx-as-turn is-pending" aria-hidden>
      <div className="fx-as-skel">
        <i />
        <i />
        <i />
      </div>
    </div>
  );
}

/** Câu trả lời dạng chữ thường (KHÔNG render HTML từ model); [n] thành nút mở nguồn, **đậm**, gạch đầu dòng, danh sách số, tiêu đề #, dòng *ghi chú*. */
function Answer({ text, sources, onOpen, hot, onHot }: { text: string; sources: Src[]; onOpen: (s: Src) => void; hot: number | null; onHot: (n: number | null) => void }) {
  const inline = (body: string) =>
    body.split(/(\[\d+\]|\[T\]|\[\?\]|\*\*[^*]+\*\*)/g).map((p, k) => {
      const m = /^\[(\d+)\]$/.exec(p);
      if (m) {
        const s = sources.find((x) => x.n === Number(m[1]));
        return s ? (
          <button
            key={k}
            type="button"
            className={`fx-cite ${hot === s.n ? "is-hot" : ""}`}
            onClick={() => onOpen(s)}
            onMouseEnter={() => onHot(s.n)}
            onMouseLeave={() => onHot(null)}
            onFocus={() => onHot(s.n)}
            onBlur={() => onHot(null)}
            title={s.label}
            aria-label={`Nguồn ${m[1]}: ${s.label}`}
          >
            {m[1]}
          </button>
        ) : (
          <Fragment key={k}>{p}</Fragment>
        );
      }
      if (p === "[T]") return <span key={k} className="fx-cite fx-cite--t" title="Số liệu hệ thống tự đếm từ dữ liệu">T</span>;
      if (p === "[?]") return <span key={k} className="fx-cite fx-cite--bad" title="Trích dẫn không tồn tại">?</span>;
      if (/^\*\*[^*]+\*\*$/.test(p)) return <strong key={k}>{p.slice(2, -2)}</strong>;
      return <Fragment key={k}>{p}</Fragment>;
    });
  return (
    <div className="fx-as-text">
      {text.split("\n").map((line, i) => {
        if (!line.trim()) return null;
        const h = /^\s*#{1,6}\s+(.*)$/.exec(line);
        if (h) return <p key={i} className="fx-as-h">{inline(h[1].replace(/\*\*/g, ""))}</p>;
        const ol = /^\s*(\d+)[.)]\s+(.*)$/.exec(line);
        if (ol) return <p key={i} className="fx-as-li fx-as-li--n" data-n={`${ol[1]}.`}>{inline(ol[2])}</p>;
        if (/^\s*[*-]\s+/.test(line)) return <p key={i} className="fx-as-li">{inline(line.replace(/^\s*[*-]\s+/, ""))}</p>;
        const note = /^\s*\*([^*].*[^*])\*\s*$/.exec(line);
        if (note) return <p key={i} className="fx-as-note">{inline(note[1])}</p>;
        return <p key={i}>{inline(line)}</p>;
      })}
    </div>
  );
}
