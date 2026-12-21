"use client";

/**
 * Báo cáo (GĐ4 đợt 4): nháp → gửi duyệt → duyệt / trả lại → xuất Word / PDF / Excel → (đã duyệt) đưa vào VAULT.
 * Khối dẫn chiếu thêm từ các tab khác bằng nút "Thêm vào báo cáo"; ở đây sắp xếp, ghi chú, viết đoạn văn.
 * Giao diện: danh sách bên trái + trang tài liệu bên phải (thanh thao tác dính trên cùng, khối dẫn chiếu dạng thẻ đánh số).
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle, ArrowDown, ArrowUp, Check, ChevronDown, ChevronLeft, Database, Download, EyeOff, FilePlus2, FileSpreadsheet, FileText, FileType2,
  Image as ImageIcon, Loader2, Plus, Save, Search, Send, Sparkles, Trash2, Type, Undo2, WandSparkles, X,
} from "lucide-react";
import { api, fmtTime } from "../api";
import { useFx } from "../context";
import { AiBox, AiTag, ErrorBox, IconBtn, Meter, PageHead, Scope } from "../ui";
import { fmtClock } from "@/lib/forensic/audioutil";
import "./reports.css";

/** Tiến độ AI soạn nháp (reports.ai_job, xem lib/forensic/reportdraft.ts). */
type AiJob = { status: "running" | "done" | "error"; step: string; topic: string; done: number; total: number; error?: string; at: string; sections?: { title: string; grounded?: boolean; error?: string }[] };
type Rep = { id: string; title: string; status: string; version: number; updated_at: string; blocks: number; exports: number; review_note: string | null; ai_job?: AiJob | null };
/** Khớp STALE_MS phía máy chủ: "đang chạy" mà 15 phút không cập nhật = bị gián đoạn (máy chủ khởi động lại). */
const jobStale = (j: AiJob) => Date.now() - Date.parse(j.at) > 15 * 60_000;
const drafting = (j: AiJob | null | undefined) => Boolean(j && j.status === "running" && !jobStale(j));
type Block = { id: string; type: string; title?: string; body?: string; note?: string; file_id?: string; page?: number; time?: number; artifact_id?: string; turn_id?: string; png?: string };
type Detail = {
  report: Rep & { created_by: string; created_by_name?: string; reviewed_by: string | null; reviewed_by_name?: string | null; reviewed_at: string | null; self_approved: boolean };
  blocks: Block[];
  refs: {
    files: Record<string, { name: string; path: string; sha256: string; category: string | null; source: string }>;
    arts: Record<string, { head: string; body: string; ref: string; kind: string; thread: string | null; source_id: string }>;
    turns: Record<string, { question: string; answer: string; model: string }>;
    hidden: string[];
  };
  exports: { id: string; format: string; sha256: string; size_bytes: string; report_status: string; version: number; vault_doc_id: string | null; vault_folder: string | null; created_at: string }[];
  myRole: string;
};
const ST: Record<string, [string, string]> = {
  draft: ["Bản nháp", "fx-badge--gray"], in_review: ["Chờ duyệt", "fx-badge--yellow"], approved: ["Đã duyệt", "fx-badge--green"], rejected: ["Bị trả lại", "fx-badge--red"],
};
const TYPE: Record<string, string> = { text: "Văn bản", file: "Tệp", artifact: "Bản ghi", assistant: "Trợ lý AI", image: "Hình" };
const TYPE_ICON: Record<string, typeof FileText> = { text: Type, file: FileText, artifact: Database, assistant: Sparkles, image: ImageIcon };
const FMT: { f: "docx" | "pdf" | "xlsx"; label: string; Icon: typeof FileText }[] = [
  { f: "docx", label: "Word", Icon: FileText },
  { f: "pdf", label: "PDF", Icon: FileType2 },
  { f: "xlsx", label: "Excel", Icon: FileSpreadsheet },
];
/** Các bước quy trình duyệt; "Bị trả lại" quay về bước soạn. */
const STEPS = [
  { k: "draft", label: "Soạn thảo" },
  { k: "in_review", label: "Chờ duyệt" },
  { k: "approved", label: "Đã duyệt" },
];
const newId = () => Math.random().toString(36).slice(2, 10);
const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();

export function ReportsTab() {
  const fx = useFx();
  const [list, setList] = useState<Rep[] | null>(null);
  const [d, setD] = useState<Detail | null>(null);
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [title, setTitle] = useState("");
  const [dirty, setDirty] = useState(false);
  const [creating, setCreating] = useState<null | "blank" | "ai">(null);
  const [newTitle, setNewTitle] = useState("");
  const [topic, setTopic] = useState("");
  const [note, setNote] = useState("");
  const [folders, setFolders] = useState<{ id: string; name: string }[] | null>(null);
  const [folder, setFolder] = useState("");
  const [vfmt, setVfmt] = useState("docx");
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [stf, setStf] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [fresh, setFresh] = useState<string | null>(null);
  const sel = fx.param("report");

  const loadList = useCallback(async () => {
    const r = await api<{ items: Rep[] }>(`/cases/${fx.caseId}/reports`);
    setList(r.items);
  }, [fx.caseId]);
  const loadOne = useCallback(async () => {
    if (!sel) return setD(null);
    const r = await api<Detail>(`/cases/${fx.caseId}/reports/${sel}`);
    setD(r);
    setBlocks(r.blocks);
    setTitle(r.report.title);
    setDirty(false);
  }, [fx.caseId, sel]);
  // Tải dữ liệu khi đổi hồ sơ / báo cáo đang chọn (setState sau await — không đồng bộ trong effect).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- tải dữ liệu từ API, setState sau await
    void loadList().catch((e) => setErr((e as Error).message));
  }, [loadList]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- tải dữ liệu từ API, setState sau await
    void loadOne().catch((e) => setErr((e as Error).message));
  }, [loadOne]);

  // AI đang soạn (báo cáo đang xem hoặc trong danh sách) → hỏi lại tiến độ mỗi 5 giây.
  const anyDrafting = (list ?? []).some((r) => drafting(r.ai_job)) || drafting(d?.report.ai_job);
  useEffect(() => {
    if (!anyDrafting) return;
    const t = setInterval(() => {
      void loadList().catch(() => {});
      if (!dirty) void loadOne().catch(() => {});
    }, 5000);
    return () => clearInterval(t);
  }, [anyDrafting, dirty, loadList, loadOne]);

  // Thông báo ngắn tự tắt.
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 3500);
    return () => clearTimeout(t);
  }, [msg]);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      setMsg(ok);
      setErr(null);
      await Promise.all([loadList(), loadOne()]);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const job = d?.report.ai_job ?? null;
  const aiBusy = drafting(job);
  // Đang soạn: khoá sửa để không lưu đè các mục AI đang nối vào (máy chủ cũng chặn).
  const editable = Boolean(d && (d.report.status === "draft" || d.report.status === "rejected") && !aiBusy);
  const owner = d?.myRole === "owner";
  const move = (i: number, k: number) => {
    const b = [...blocks];
    const [x] = b.splice(i, 1);
    b.splice(i + k, 0, x);
    setBlocks(b);
    setDirty(true);
  };
  const patch = (i: number, p: Partial<Block>) => {
    setBlocks((b) => b.map((x, k) => (k === i ? { ...x, ...p } : x)));
    setDirty(true);
  };
  const addText = (at: number) => {
    const id = newId();
    setBlocks((b) => [...b.slice(0, at), { id, type: "text", title: "", body: "" }, ...b.slice(at)]);
    setFresh(id);
    setDirty(true);
  };
  const save = () => run(() => api(`/cases/${fx.caseId}/reports/${sel}`, { method: "PATCH", json: { title, blocks } }), "Đã lưu");
  const act = (action: string, extra: Record<string, unknown> = {}) =>
    run(async () => {
      const r = await api<{ id?: string }>(`/cases/${fx.caseId}/reports/${sel}/action`, { method: "POST", json: { action, ...extra } });
      if (r.id) fx.go("reports", { report: r.id });
    }, "Đã cập nhật trạng thái");
  const loadFolders = async () => {
    try {
      setFolders((await api<{ items: { id: string; name: string }[] }>(`/cases/${fx.caseId}/reports/${sel}/vault`)).items);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const openReport = (id: string | null) => {
    if (dirty && !window.confirm("Báo cáo đang sửa chưa lưu. Bỏ thay đổi?")) return;
    fx.go("reports", { report: id });
  };

  // Ctrl/Cmd+S lưu; cảnh báo khi rời trang lúc chưa lưu.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && editable) {
        e.preventDefault();
        if (dirty) void save();
      }
    };
    const u = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener("keydown", k);
    window.addEventListener("beforeunload", u);
    return () => {
      window.removeEventListener("keydown", k);
      window.removeEventListener("beforeunload", u);
    };
  });

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of list ?? []) c[r.status] = (c[r.status] ?? 0) + 1;
    return c;
  }, [list]);
  const shown = useMemo(() => {
    const f = fold(q.trim());
    return (list ?? []).filter((r) => (!stf || r.status === stf) && (!f || fold(r.title).includes(f)));
  }, [list, q, stf]);

  let n = 0;
  const nRefs = blocks.filter((b) => b.type !== "text").length;
  const stepAt = d ? (d.report.status === "approved" ? 2 : d.report.status === "in_review" ? 1 : 0) : 0;
  const exportUrl = (f: string) => `/api/cds/forensic/cases/${fx.caseId}/reports/${sel}/export?format=${f}`;

  return (
    <div className="fx-page fx-rp-page">
      <PageHead
        info={
          <Scope summary="Thêm dẫn chiếu bằng nút “Thêm vào báo cáo” ở các tab; bản xuất kèm phụ lục SHA-256 dữ liệu gốc.">
            Nút “Thêm vào báo cáo” có ở khung chi tiết tệp, tin nhắn/email, Trợ lý AI và Mối quan hệ. Xuất Word/PDF/Excel; bản chưa duyệt luôn có dấu “BẢN NHÁP”. Chỉ báo cáo đã duyệt mới
            đưa được vào VAULT.
          </Scope>
        }
        title="Báo cáo"
        count={list?.length ?? null}
        unit="báo cáo"
      />
      <ErrorBox error={err} />
      <div className={`fx-rp ${sel ? "has-sel" : ""}`}>
        {/* ---------------- danh sách ---------------- */}
        <aside className="fx-rp-side">
          <div className="fx-rp-create">
            <button type="button" className={`fx-rp-cbtn ${creating === "blank" ? "is-on" : ""}`} onClick={() => setCreating(creating === "blank" ? null : "blank")} aria-expanded={creating === "blank"}>
              <Plus size={14} aria-hidden /> Báo cáo mới
            </button>
            <button type="button" className={`fx-rp-cbtn fx-rp-cbtn--ai ${creating === "ai" ? "is-on" : ""}`} onClick={() => setCreating(creating === "ai" ? null : "ai")} aria-expanded={creating === "ai"}>
              <WandSparkles size={14} aria-hidden /> AI soạn nháp
            </button>
          </div>
          {creating === "blank" && (
            <form
              className="fx-rp-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!newTitle.trim()) return;
                void run(async () => {
                  const r = await api<{ id: string }>(`/cases/${fx.caseId}/reports`, { method: "POST", json: { title: newTitle.trim() } });
                  setNewTitle("");
                  setCreating(null);
                  fx.go("reports", { report: r.id });
                }, "Đã tạo báo cáo");
              }}
            >
              <input
                className="setting-input"
                placeholder="Tên báo cáo mới"
                aria-label="Tên báo cáo mới"
                value={newTitle}
                autoFocus
                onChange={(e) => setNewTitle(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && setCreating(null)}
              />
              <span className="fx-rp-form-row">
                <button type="submit" className="setting-btn setting-btn--primary fx-btn-sm" disabled={!newTitle.trim()}>
                  Tạo
                </button>
                <button type="button" className="setting-btn fx-btn-sm" onClick={() => setCreating(null)}>
                  Huỷ
                </button>
              </span>
            </form>
          )}
          {creating === "ai" && (
            <form
              className="fx-rp-form fx-rp-form--ai"
              onSubmit={(e) => {
                e.preventDefault();
                if (topic.trim().length < 5) return;
                void run(async () => {
                  const r = await api<{ id: string }>(`/cases/${fx.caseId}/reports/draft`, { method: "POST", json: { topic: topic.trim() } });
                  setTopic("");
                  setCreating(null);
                  fx.go("reports", { report: r.id });
                }, "AI đang soạn nháp — có thể rời trang, tiến độ được lưu");
              }}
            >
              <label className="fx-rp-form-t" htmlFor="fx-rep-topic">
                <Sparkles size={13} aria-hidden /> Báo cáo về việc gì?
              </label>
              <textarea
                id="fx-rep-topic"
                className="setting-input"
                rows={3}
                maxLength={600}
                autoFocus
                placeholder="Vd: Giao nhận hàng qua kho Đình Vũ tháng 11 và dòng tiền liên quan"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && setCreating(null)}
              />
              <p className="fx-rp-form-hint">AI lập dàn ý rồi tra cứu từng mục, kèm trích dẫn · 1–3 phút · phải kiểm tra trước khi gửi duyệt.</p>
              <span className="fx-rp-form-row">
                <button type="submit" className="setting-btn setting-btn--primary fx-btn-sm" disabled={topic.trim().length < 5}>
                  <WandSparkles size={13} aria-hidden /> Soạn
                </button>
                <button type="button" className="setting-btn fx-btn-sm" onClick={() => setCreating(null)}>
                  Huỷ
                </button>
              </span>
            </form>
          )}

          {(list?.length ?? 0) > 0 && (
            <div className="fx-rp-filter">
              <label className="fx-rp-search">
                <Search size={14} aria-hidden />
                <input placeholder="Tìm báo cáo…" aria-label="Tìm báo cáo" value={q} onChange={(e) => setQ(e.target.value)} />
                {q && (
                  <button type="button" onClick={() => setQ("")} aria-label="Xoá tìm kiếm">
                    <X size={12} />
                  </button>
                )}
              </label>
              {Object.keys(counts).length > 1 && (
                <div className="fx-rp-chips" role="group" aria-label="Lọc theo trạng thái">
                  <button type="button" className={`fx-rp-chip ${!stf ? "is-on" : ""}`} aria-pressed={!stf} onClick={() => setStf("")}>
                    Tất cả <span>{list!.length}</span>
                  </button>
                  {Object.keys(ST)
                    .filter((k) => counts[k])
                    .map((k) => (
                      <button key={k} type="button" className={`fx-rp-chip ${stf === k ? "is-on" : ""}`} aria-pressed={stf === k} onClick={() => setStf(stf === k ? "" : k)}>
                        <i className={`fx-rp-dot is-${k}`} aria-hidden /> {ST[k][0]} <span>{counts[k]}</span>
                      </button>
                    ))}
                </div>
              )}
            </div>
          )}

          <ul className="fx-rp-list" aria-label="Danh sách báo cáo">
            {list === null &&
              Array.from({ length: 4 }, (_, i) => (
                <li key={i} className="fx-rp-skel" aria-hidden>
                  <b />
                  <b />
                </li>
              ))}
            {shown.map((r) => {
              const ai = drafting(r.ai_job);
              return (
                <li key={r.id}>
                  <button type="button" className={`fx-rp-item ${sel === r.id ? "is-selected" : ""}`} onClick={() => openReport(r.id)} aria-current={sel === r.id ? "true" : undefined}>
                    <span className="fx-rp-item-t">{r.title}</span>
                    <span className="fx-rp-item-m">
                      {ai ? (
                        <span className="fx-rp-st is-ai">
                          <Loader2 size={11} className="vv-spin" aria-hidden /> AI {r.ai_job!.done}/{r.ai_job!.total || "…"}
                        </span>
                      ) : (
                        <span className={`fx-rp-st is-${r.status}`}>
                          <i className={`fx-rp-dot is-${r.status}`} aria-hidden /> {ST[r.status]?.[0]}
                        </span>
                      )}
                      <span>v{r.version}</span>
                      <span>{r.blocks} mục</span>
                      {r.exports > 0 && (
                        <span title="Số lần xuất">
                          <Download size={11} aria-hidden /> {r.exports}
                        </span>
                      )}
                      <span className="fx-rp-item-time">{fmtTime(r.updated_at)}</span>
                    </span>
                    {ai && r.ai_job!.total > 0 && (
                      <span className="fx-rp-item-bar" aria-hidden>
                        <i style={{ width: `${Math.round((r.ai_job!.done / r.ai_job!.total) * 100)}%` }} />
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
            {list !== null && !list.length && (
              <li className="fx-rp-none">
                <FilePlus2 size={20} aria-hidden />
                Chưa có báo cáo. Bấm <b>Báo cáo mới</b> hoặc để <b>AI soạn nháp</b>.
              </li>
            )}
            {list !== null && list.length > 0 && !shown.length && <li className="fx-rp-none">Không có báo cáo khớp bộ lọc.</li>}
          </ul>
        </aside>

        {/* ---------------- tài liệu ---------------- */}
        <section className="fx-rp-main" aria-label="Nội dung báo cáo">
          {!sel ? (
            <div className="fx-rp-empty">
              <span className="fx-rp-empty-ico">
                <FileText size={26} aria-hidden />
              </span>
              <h3>Lập báo cáo giám định từ dữ liệu hồ sơ</h3>
              <ol className="fx-rp-howto">
                <li>
                  <b>Thu thập</b>
                  <span>Bấm “Thêm vào báo cáo” ở tệp, tin nhắn, email, Trợ lý AI, Mối quan hệ.</span>
                </li>
                <li>
                  <b>Soạn</b>
                  <span>Sắp xếp dẫn chiếu, viết đoạn nhận định, ghi chú từng mục.</span>
                </li>
                <li>
                  <b>Duyệt &amp; xuất</b>
                  <span>Gửi chủ hồ sơ duyệt; xuất Word/PDF/Excel kèm phụ lục SHA-256.</span>
                </li>
              </ol>
            </div>
          ) : !d ? (
            <div className="fx-rp-loading" aria-busy="true">
              <Loader2 size={18} className="vv-spin" aria-hidden /> Đang mở báo cáo…
            </div>
          ) : (
            <>
              {/* thanh thao tác dính trên cùng */}
              <div className="fx-rp-bar">
                <button type="button" className="fx-rp-back" onClick={() => openReport(null)} aria-label="Quay lại danh sách báo cáo">
                  <ChevronLeft size={18} />
                </button>
                {editable && (
                  <>
                    <span className={`fx-rp-saved ${dirty ? "is-dirty" : ""}`} role="status">
                      {dirty ? "Chưa lưu" : (
                        <>
                          <Check size={12} aria-hidden /> Đã lưu
                        </>
                      )}
                    </span>
                    <button type="button" className={`setting-btn fx-btn-sm ${dirty ? "setting-btn--primary" : ""}`} disabled={!dirty} onClick={save} title="Lưu (Ctrl+S)" aria-label="Lưu">
                      <Save size={13} aria-hidden /> <span className="fx-rp-lbl">Lưu</span>
                    </button>
                    <button type="button" className="setting-btn fx-btn-sm" disabled={dirty || !blocks.length} title={dirty ? "Lưu trước khi gửi" : "Gửi chủ hồ sơ duyệt"} onClick={() => act("submit")} aria-label="Gửi duyệt">
                      <Send size={13} aria-hidden /> <span className="fx-rp-lbl">Gửi duyệt</span>
                    </button>
                  </>
                )}
                {d.report.status === "in_review" && (
                  <button type="button" className="setting-btn fx-btn-sm" onClick={() => act("recall")}>
                    <Undo2 size={13} aria-hidden /> Rút lại
                  </button>
                )}
                {d.report.status === "approved" && (
                  <button type="button" className="setting-btn fx-btn-sm" onClick={() => act("revise")}>
                    <Plus size={13} aria-hidden /> Tạo bản sửa (v{d.report.version + 1})
                  </button>
                )}
                <span className="fx-rp-sp" />
                <details className="fx-rp-export">
                  <summary className="setting-btn fx-btn-sm" aria-label="Xuất báo cáo" title="Xuất Word / PDF / Excel">
                    <Download size={13} aria-hidden /> <span className="fx-rp-lbl">Xuất</span> <ChevronDown size={12} aria-hidden />
                  </summary>
                  <div className="fx-rp-menu" role="group" aria-label="Xuất báo cáo">
                    {FMT.map(({ f, label, Icon }) => (
                      <a
                        key={f}
                        className={`fx-rp-menu-i is-${f}`}
                        href={exportUrl(f)}
                        onClick={(e) => {
                          (e.currentTarget.closest("details") as HTMLDetailsElement | null)?.removeAttribute("open");
                          setTimeout(() => void loadOne(), 2500);
                        }}
                      >
                        <Icon size={15} aria-hidden /> {label}
                      </a>
                    ))}
                    <p>{d.report.status === "approved" ? "Bản đã duyệt" : "Bản chưa duyệt có dấu “BẢN NHÁP”"} · kèm phụ lục SHA-256</p>
                  </div>
                </details>
                {d.report.status !== "approved" && (
                  <IconBtn
                    icon={<Trash2 size={15} aria-hidden />}
                    label="Xoá báo cáo"
                    tone="danger"
                    onClick={() =>
                      window.confirm(`Xoá báo cáo “${d.report.title}”?`) &&
                      run(async () => {
                        await api(`/cases/${fx.caseId}/reports/${sel}`, { method: "DELETE" });
                        setDirty(false);
                        fx.go("reports", { report: null });
                      }, "Đã xoá báo cáo")
                    }
                  />
                )}
              </div>
              {msg && (
                <p className="fx-rp-toast" role="status">
                  <Check size={13} aria-hidden /> {msg}
                </p>
              )}

              <div className="fx-rp-scroll">
                <article className="fx-rp-paper">
                  {/* đầu tài liệu */}
                  <header className="fx-rp-dochead">
                    <ol className="fx-rp-steps" aria-label="Quy trình duyệt">
                      {STEPS.map((x, i) => (
                        <li key={x.k} className={i < stepAt ? "is-done" : i === stepAt ? (d.report.status === "rejected" ? "is-bad" : "is-now") : ""} aria-current={i === stepAt ? "step" : undefined}>
                          <span className="fx-rp-step-n">{i < stepAt ? <Check size={11} aria-hidden /> : i + 1}</span>
                          {i === 0 && d.report.status === "rejected" ? "Sửa lại" : x.label}
                        </li>
                      ))}
                    </ol>
                    {editable ? (
                      <textarea
                        className="fx-rp-title"
                        aria-label="Tên báo cáo"
                        rows={1}
                        value={title}
                        onChange={(e) => {
                          setTitle(e.target.value.replace(/\n/g, " "));
                          setDirty(true);
                        }}
                      />
                    ) : (
                      <h2 className="fx-rp-title">{d.report.title}</h2>
                    )}
                    <p className="fx-rp-meta">
                      <span className={`fx-badge ${ST[d.report.status]?.[1]}`}>
                        {ST[d.report.status]?.[0]} · v{d.report.version}
                      </span>
                      <span>Người lập: {d.report.created_by_name ?? d.report.created_by}</span>
                      {d.report.reviewed_by && (
                        <span>
                          {d.report.status === "approved" ? "Duyệt" : "Xem xét"}: {d.report.reviewed_by_name ?? d.report.reviewed_by} · {fmtTime(d.report.reviewed_at)}
                          {d.report.self_approved ? " (tự duyệt)" : ""}
                        </span>
                      )}
                      <span>Cập nhật {fmtTime(d.report.updated_at)}</span>
                      <span>
                        {blocks.length} mục · {nRefs} dẫn chiếu
                      </span>
                    </p>
                  </header>

                  {/* thông báo trạng thái */}
                  {job && (aiBusy || job.status === "error" || jobStale(job) || job.sections?.some((x) => x.error || x.grounded === false)) && (
                    <AiBox title={aiBusy ? "AI đang soạn nháp" : "AI soạn nháp"} meta={<span className="fx-muted">«{job.topic}»</span>}>
                      {aiBusy ? (
                        <>
                          <p role="status" className="fx-rep-ai-step">
                            <Loader2 size={13} className="vv-spin" aria-hidden /> {job.step}
                          </p>
                          {job.total > 0 && <Meter value={job.done} total={job.total} tone="blue" label={`${job.done}/${job.total} mục`} />}
                          <p className="fx-muted">Đang khoá sửa để không lưu đè các mục AI đang thêm. Có thể rời trang — việc soạn vẫn chạy.</p>
                        </>
                      ) : job.status === "error" || jobStale(job) ? (
                        <p className="fx-warn-line">
                          <AlertTriangle size={13} aria-hidden /> Soạn bị gián đoạn{job.error ? `: ${job.error}` : ""} — đã giữ {job.done}/{job.total} mục; có thể sửa tiếp hoặc tạo bản nháp mới.
                        </p>
                      ) : (
                        <ul className="fx-list fx-list--tight">
                          {job.sections
                            ?.filter((x) => x.error || x.grounded === false)
                            .map((x) => (
                              <li key={x.title} className="fx-warn-line">
                                <AlertTriangle size={13} aria-hidden /> “{x.title}”: {x.error ? "không nhận được phản hồi" : "câu trả lời không có trích dẫn hợp lệ"} — kiểm tra / xoá mục này.
                              </li>
                            ))}
                        </ul>
                      )}
                    </AiBox>
                  )}
                  {d.report.status === "rejected" && d.report.review_note && (
                    <div className="fx-rp-note is-bad">
                      <AlertTriangle size={15} aria-hidden />
                      <span>
                        <b>Bị trả lại</b> {d.report.review_note}
                      </span>
                    </div>
                  )}
                  {d.report.status === "in_review" && (
                    <div className="fx-rp-note is-wait">
                      <Send size={15} aria-hidden />
                      <span>
                        <b>Đang chờ chủ hồ sơ duyệt</b> {owner ? "Duyệt để chốt bản và cho phép đưa vào VAULT, hoặc trả lại kèm lý do." : "Bản bị khoá sửa trong lúc chờ; có thể rút lại để sửa tiếp."}
                      </span>
                      {owner && (
                        <span className="fx-rp-review">
                          <button type="button" className="setting-btn setting-btn--primary fx-btn-sm" onClick={() => act("approve")}>
                            <Check size={13} aria-hidden /> Duyệt
                          </button>
                          <input className="setting-input fx-rep-note" placeholder="Lý do trả lại" aria-label="Lý do trả lại" value={note} onChange={(e) => setNote(e.target.value)} />
                          <button type="button" className="setting-btn fx-btn-sm" disabled={!note.trim()} onClick={() => act("reject", { note })}>
                            Trả lại
                          </button>
                        </span>
                      )}
                    </div>
                  )}
                  {d.report.status === "approved" && owner && (
                    <div className="fx-rp-note is-ok">
                      <Database size={15} aria-hidden />
                      <span>
                        <b>Đưa vào VAULT</b> Hiển thị với người có quyền ở thư mục chọn. Hệ thống KHÔNG tự cho AI của CĐS học nội dung (tránh lan dữ liệu hồ sơ sang chat / tìm kiếm chung).
                      </span>
                      {folders === null ? (
                        <button type="button" className="setting-btn fx-btn-sm" onClick={() => void loadFolders()}>
                          Chọn thư mục…
                        </button>
                      ) : (
                        <span className="fx-rp-review">
                          <select className="setting-input" aria-label="Thư mục VAULT" value={folder} onChange={(e) => setFolder(e.target.value)}>
                            <option value="">— Thư mục —</option>
                            {folders.map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.name}
                              </option>
                            ))}
                          </select>
                          <select className="setting-input" aria-label="Định dạng" value={vfmt} onChange={(e) => setVfmt(e.target.value)}>
                            <option value="docx">Word</option>
                            <option value="pdf">PDF</option>
                          </select>
                          <button type="button" className="setting-btn fx-btn-sm" disabled={!folder} onClick={() => run(() => api(`/cases/${fx.caseId}/reports/${sel}/vault`, { method: "POST", json: { folderId: folder, format: vfmt } }), "Đã đưa vào VAULT")}>
                            Đưa vào VAULT
                          </button>
                        </span>
                      )}
                    </div>
                  )}
                  {d.refs.hidden.length > 0 && (
                    <div className="fx-rp-note">
                      <EyeOff size={15} aria-hidden />
                      <span>{d.refs.hidden.length} dẫn chiếu nằm ngoài phạm vi nguồn của anh/chị — bị ẩn khi xem và khi xuất.</span>
                    </div>
                  )}

                  {/* nội dung */}
                  <ol className="fx-rp-blocks">
                    {blocks.map((b, i) => {
                      const num = b.type === "text" ? null : ++n;
                      const f = b.file_id ? d.refs.files[b.file_id] : undefined;
                      const a = b.artifact_id ? d.refs.arts[b.artifact_id] : undefined;
                      const t = b.turn_id ? d.refs.turns[b.turn_id] : undefined;
                      const Icon = TYPE_ICON[b.type] ?? FileText;
                      const long = b.type === "assistant" && (t?.answer.length ?? 0) > 520;
                      const isOpen = open.has(b.id);
                      const tools = editable && (
                        <span className="fx-rp-tools">
                          <button type="button" aria-label="Lên" title="Lên" disabled={i === 0} onClick={() => move(i, -1)}>
                            <ArrowUp size={13} aria-hidden />
                          </button>
                          <button type="button" aria-label="Xuống" title="Xuống" disabled={i === blocks.length - 1} onClick={() => move(i, 1)}>
                            <ArrowDown size={13} aria-hidden />
                          </button>
                          <button type="button" aria-label="Bỏ khối" title="Bỏ khối" className="is-del" onClick={() => { setBlocks((x) => x.filter((_, k) => k !== i)); setDirty(true); }}>
                            <Trash2 size={13} aria-hidden />
                          </button>
                        </span>
                      );
                      return (
                        <li key={b.id} className={`fx-rep-block fx-rp-b fx-rp-b--${b.type}`}>
                          {editable && i > 0 && (
                            <button type="button" className="fx-rp-ins" onClick={() => addText(i)} aria-label="Chèn đoạn văn bản ở đây">
                              <Plus size={12} aria-hidden /> Chèn đoạn
                            </button>
                          )}
                          {b.type === "text" ? (
                            <div className="fx-rp-text">
                              {tools}
                              {editable ? (
                                <>
                                  <input
                                    className="fx-rp-h"
                                    placeholder="Tiêu đề mục (tuỳ chọn)"
                                    aria-label="Tiêu đề mục"
                                    value={b.title ?? ""}
                                    autoFocus={fresh === b.id}
                                    onChange={(e) => patch(i, { title: e.target.value })}
                                  />
                                  <textarea className="fx-rp-p" rows={2} placeholder="Viết nội dung…" aria-label="Nội dung" value={b.body ?? ""} onChange={(e) => patch(i, { body: e.target.value })} />
                                </>
                              ) : (
                                <>
                                  {b.title && <h4 className="fx-rp-h">{b.title}</h4>}
                                  {b.body && <p className="fx-rp-p">{b.body}</p>}
                                </>
                              )}
                            </div>
                          ) : (
                            <div className="fx-rp-card">
                              <div className="fx-rp-card-head">
                                <span className="fx-rp-num">{num}</span>
                                <span className="fx-rp-kind">
                                  <Icon size={13} aria-hidden /> {TYPE[b.type] ?? b.type}
                                </span>
                                {b.type === "assistant" && <AiTag />}
                                <span className="fx-rp-sp" />
                                {tools}
                              </div>
                              <div className={`fx-rp-card-body ${long && !isOpen ? "is-clamped" : ""}`}>
                                {b.type === "file" ? (
                                  f ? (
                                    <button type="button" className="fx-rp-file" onClick={() => fx.select({ kind: "file", id: b.file_id!, page: b.page, time: b.time })}>
                                      <b className="fx-break">{f.name}</b>
                                      <span className="fx-break">
                                        {f.path}
                                        {b.page ? ` · trang ${b.page}` : ""}
                                        {b.time !== undefined ? ` · ${fmtClock(b.time)}` : ""}
                                      </span>
                                      <code title={`SHA-256 ${f.sha256}`}>SHA-256 {f.sha256.slice(0, 16)}…</code>
                                    </button>
                                  ) : (
                                    <p className="fx-muted">(ngoài phạm vi)</p>
                                  )
                                ) : b.type === "artifact" ? (
                                  a ? (
                                    <>
                                      <p className="fx-rp-card-t">{a.head}</p>
                                      <p className="fx-rp-quote">{a.body}</p>
                                      <p className="fx-rp-ref">{a.ref}</p>
                                    </>
                                  ) : (
                                    <p className="fx-muted">(ngoài phạm vi)</p>
                                  )
                                ) : b.type === "assistant" ? (
                                  t ? (
                                    <>
                                      <p className="fx-rp-card-t">
                                        <span className="fx-rp-qa">Hỏi</span> {t.question}
                                      </p>
                                      <p className="fx-rp-ans">{t.answer.replace(/\*\*/g, "")}</p>
                                    </>
                                  ) : (
                                    <p className="fx-muted">(ngoài phạm vi)</p>
                                  )
                                ) : b.type === "image" ? (
                                  <>
                                    {b.title && <p className="fx-rp-card-t">{b.title}</p>}
                                    {/* eslint-disable-next-line @next/next/no-img-element -- ảnh do người dùng đưa vào báo cáo */}
                                    {b.png && <img className="fx-rep-img" src={b.png} alt={b.title ?? "Hình"} />}
                                  </>
                                ) : null}
                              </div>
                              {long && (
                                <button
                                  type="button"
                                  className="fx-rp-more"
                                  aria-expanded={isOpen}
                                  onClick={() =>
                                    setOpen((s) => {
                                      const x = new Set(s);
                                      if (x.has(b.id)) x.delete(b.id);
                                      else x.add(b.id);
                                      return x;
                                    })
                                  }
                                >
                                  {isOpen ? "Thu gọn" : "Xem toàn bộ câu trả lời"} <ChevronDown size={12} aria-hidden />
                                </button>
                              )}
                              {b.type === "assistant" && t && <p className="fx-rp-ref">Nội dung do AI tạo — cần đối chiếu trích dẫn.</p>}
                              {editable ? (
                                <input className="fx-rp-noteinput" placeholder="Ghi chú của người lập (tuỳ chọn)" aria-label="Ghi chú" value={b.note ?? ""} onChange={(e) => patch(i, { note: e.target.value })} />
                              ) : b.note ? (
                                <p className="fx-rp-noteview">
                                  <b>Ghi chú</b> {b.note}
                                </p>
                              ) : null}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                  {editable && (
                    <button type="button" className="fx-rp-add" onClick={() => addText(blocks.length)}>
                      <Plus size={14} aria-hidden /> Đoạn văn bản
                    </button>
                  )}
                  {!blocks.length && <p className="fx-rp-blank">Báo cáo trống — thêm đoạn văn bản, hoặc bấm “Thêm vào báo cáo” ở các tab khác để đưa dẫn chiếu vào đây.</p>}

                  {d.exports.length > 0 && (
                    <section className="fx-rp-exports" aria-label="Lịch sử xuất">
                      <h4>Lịch sử xuất · {d.exports.length}</h4>
                      <ul>
                        {d.exports.map((e) => (
                          <li key={e.id}>
                            <span className={`fx-rp-fmt is-${e.format}`}>{e.format.toUpperCase()}</span>
                            <span className="fx-rp-ex-main">
                              <span>
                                {fmtTime(e.created_at)} · {ST[e.report_status]?.[0]} · v{e.version}
                              </span>
                              <code className="fx-break" title={e.sha256}>
                                SHA-256 {e.sha256.slice(0, 24)}…
                              </code>
                            </span>
                            {e.vault_folder && <span className="fx-rp-ex-vault">VAULT · {e.vault_folder}</span>}
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                </article>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
