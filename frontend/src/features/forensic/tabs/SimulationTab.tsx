"use client";

/**
 * Mô phỏng phản ứng các bên: chọn tệp của hồ sơ + mô tả tình huống → hệ thống dựng đồ thị tri thức, tạo nhân vật
 * đại diện cho từng bên, cho họ tương tác qua nhiều vòng rồi viết báo cáo dự báo; hỏi đáp / phỏng vấn nhân vật.
 * Toàn bộ chạy nội bộ (động cơ cds-sim-engine + mô hình của hệ thống). Kết quả là GIẢ ĐỊNH do AI suy diễn.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowLeft, Bot, Check, ChevronRight, ChevronUp, Clock, Lightbulb, Megaphone, MessagesSquare, ShieldAlert, ShieldCheck, Download, FileText, FlaskConical, Loader2, MessageSquare, Mic, Network, Play, Plus, Search, Send, Square, Trash2, Users, X,
} from "lucide-react";
import { api, CATEGORY_LABEL, fmtBytes, fmtNum, fmtTime, type FileRow } from "../api";
import { useFx } from "../context";
import { AiBox, Empty, ErrorBox, IconBtn, InfoTip, PageHead, Panel, Scope } from "../ui";
import "./simulation.css";

type Run = {
  id: string; name: string; requirement: string; files: number; chars: number; truncated: boolean; stage: string; progress: number;
  message: string; error: string | null; rounds: number | null; created_at: string; updated_at: string;
};
type Ask = { id: string; status: "running" | "done" | "error"; answer?: string; error?: string };
type Overview = { summary: string; entityTypes: { name: string; description: string }[]; edgeTypes: { name: string; description: string }[] };
type GNode = { id: string; name: string; type: string; summary: string };
type GEdge = { id: string; a: string; b: string; type: string; fact: string; validAt: string | null; invalidAt: string | null };
type Agent = { id: number; name: string; profession: string; bio: string; persona: string; age: number | null; mbti: string; topics: string[]; type: string; stance: string; sentiment: number | null; influence: number | null; activity: number | null };
type Act = { type: string; agentId: number; agent: string; platform: string; round: number; at: string; content: string };

const CATS = ["document", "text", "email", "database", "image", "audio", "video"];
const STEPS = [
  { key: "analyzing", label: "Phân tích" },
  { key: "graph", label: "Đồ thị" },
  { key: "agents", label: "Nhân vật" },
  { key: "running", label: "Diễn biến" },
  { key: "reporting", label: "Báo cáo" },
];
/** Vị trí của từng bước trong thanh tiến trình (bước đang làm; "ready"/"simulated" = chờ người dùng bấm bước kế). */
const AT: Record<string, number> = { analyzing: 0, graph: 1, agents: 2, ready: 3, running: 3, simulated: 4, reporting: 4, done: 5 };
const WORKING = new Set(["analyzing", "graph", "agents", "running", "reporting"]);
const STAGE_LABEL: Record<string, string> = {
  analyzing: "Đang phân tích tài liệu", graph: "Đang dựng đồ thị", agents: "Đang tạo nhân vật", ready: "Sẵn sàng chạy",
  running: "Đang mô phỏng", simulated: "Đã mô phỏng", reporting: "Đang viết báo cáo", done: "Có báo cáo", error: "Lỗi",
};
const ACT_LABEL: Record<string, string> = {
  CREATE_POST: "Đăng bài", CREATE_COMMENT: "Bình luận", LIKE_POST: "Thích bài", DISLIKE_POST: "Không thích bài", REPOST: "Chia sẻ lại",
  QUOTE_POST: "Trích dẫn bài", FOLLOW: "Theo dõi", UNFOLLOW: "Bỏ theo dõi", MUTE: "Chặn", LIKE_COMMENT: "Thích bình luận",
  DISLIKE_COMMENT: "Không thích bình luận", SEARCH_POSTS: "Tìm bài", SEARCH_USER: "Tìm người", TREND: "Xem xu hướng", REFRESH: "Xem bảng tin", DO_NOTHING: "Không làm gì",
};
const STANCE: Record<string, string> = { supportive: "Ủng hộ", opposing: "Phản đối", neutral: "Trung lập", observer: "Quan sát" };
const PALETTE = ["#ff7a3c", "#38bdf8", "#a78bfa", "#34d399", "#fbbf24", "#f472b6", "#22d3ee", "#94a3b8", "#fb7185", "#4ade80"];

const INTRO_KEY = "cds:fx:sim-intro";
const FLOW = [
  { icon: FileText, label: "Chọn tệp + tình huống", sub: "Anh chọn tài liệu, đặt câu hỏi “nếu… thì…”" },
  { icon: Network, label: "Dựng quan hệ", sub: "AI rút ra ai – công ty – tài khoản – quan hệ" },
  { icon: Users, label: "Tạo nhân vật", sub: "Mỗi người / đơn vị thành một nhân vật AI" },
  { icon: MessageSquare, label: "Diễn biến", sub: "Nhân vật tương tác theo từng giờ ảo" },
  { icon: Bot, label: "Báo cáo + hỏi đáp", sub: "Dự báo diễn biến, phỏng vấn từng nhân vật" },
];

/** Giới thiệu ngắn: tính năng là gì, chạy ra sao, dùng khi nào. Thu gọn được, nhớ theo trình duyệt. */
function Intro({ open, onToggle, onPick }: { open: boolean; onToggle: () => void; onPick: (text: string) => void }) {
  if (!open)
    return (
      <button type="button" className="fx-sim-intro-show" onClick={onToggle}>
        <Lightbulb size={14} aria-hidden /> Mô phỏng là gì?
      </button>
    );
  return (
    <section className="fx-sim-intro" aria-labelledby="fx-sim-intro-h">
      <header className="fx-sim-intro-head">
        <span className="fx-sim-intro-ico" aria-hidden>
          <FlaskConical size={22} />
        </span>
        <div className="fx-sim-intro-txt">
          <h3 id="fx-sim-intro-h">Chạy thử kịch bản “nếu… thì…”</h3>
          <p title="AI dựng nhân vật từ chính những người, đơn vị trong hồ sơ, đặt họ vào một tình huống giả định rồi dự báo họ sẽ phản ứng, liên lạc và hành động ra sao.">AI dựng nhân vật từ người, đơn vị trong hồ sơ rồi dự báo họ phản ứng ra sao trước tình huống giả định.</p>
        </div>
        <span className="fx-sim-intro-meta">
          <span title="Thời gian một lần chạy với vài tài liệu">
            <Clock size={13} aria-hidden /> ~7 phút
          </span>
          <span title="Chạy hoàn toàn trên máy chủ nội bộ, dữ liệu không ra ngoài">
            <ShieldCheck size={13} aria-hidden /> Nội bộ
          </span>
        </span>
        <IconBtn size="sm" icon={<ChevronUp size={15} aria-hidden />} label="Thu gọn giới thiệu" onClick={onToggle} />
      </header>
      <ol className="fx-sim-flow">
        {FLOW.map((f, i) => (
          <li key={f.label}>
            <span className="fx-sim-flow-ico" aria-hidden>
              <f.icon size={17} />
              <span className="fx-sim-flow-n">{i + 1}</span>
            </span>
            <b>{f.label}</b>
            <span>{f.sub}</span>
          </li>
        ))}
      </ol>
      <div className="fx-sim-uses">
        <span className="fx-sim-uses-h">Dùng khi cần biết:</span>
        <ul>
          {EXAMPLES.map((x) => (
            <li key={x.label}>
              <button type="button" className="fx-sim-use" onClick={() => onPick(x.text)} title={`${x.text}\n— Bấm để tạo mô phỏng với tình huống này`}>
                <x.icon size={14} aria-hidden />
                {x.label}
                <ChevronRight size={13} aria-hidden className="fx-sim-use-go" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function SimulationTab() {
  const fx = useFx();
  const simId = fx.param("sim");
  const [creating, setCreating] = useState<string | null>(null);
  if (simId) return <RunView key={simId} id={simId} onBack={() => fx.go("simulation", { sim: null })} />;
  if (creating !== null) return <CreateView initial={creating} onCancel={() => setCreating(null)} onCreated={(id) => fx.go("simulation", { sim: id })} />;
  return <ListView onNew={(text) => setCreating(text ?? "")} onOpen={(id) => fx.go("simulation", { sim: id })} />;
}

// ---------------------------------------------------------------- danh sách
function ListView({ onNew, onOpen }: { onNew: (text?: string) => void; onOpen: (id: string) => void }) {
  const fx = useFx();
  const [intro, setIntro] = useState(() => {
    try {
      return localStorage.getItem(INTRO_KEY) !== "0";
    } catch {
      return true;
    }
  });
  const toggleIntro = () => {
    setIntro(!intro);
    try {
      localStorage.setItem(INTRO_KEY, intro ? "0" : "1");
    } catch {
      /* trình duyệt chặn lưu — chỉ mất ghi nhớ */
    }
  };
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setRuns((await api<{ runs: Run[] }>(`/cases/${fx.caseId}/simulation`)).runs);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [fx.caseId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- tải dữ liệu từ API, setState sau await
    void load();
  }, [load]);
  const working = runs?.some((r) => WORKING.has(r.stage));
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [working, load]);
  const del = async (r: Run) => {
    if (!confirm(`Xoá mô phỏng “${r.name}”? Đồ thị, nhân vật, diễn biến và báo cáo của nó sẽ bị xoá.`)) return;
    try {
      await api(`/cases/${fx.caseId}/simulation/${r.id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <div className="fx-page">
      <PageHead
        title="Mô phỏng"
        count={runs?.length ?? null}
        unit="mô phỏng"
        info={
          <Scope summary="Dự báo phản ứng của các bên trong hồ sơ trước một tình huống giả định.">
            Chọn tệp → hệ thống dựng đồ thị tri thức, tạo nhân vật đại diện từng bên (người, công ty, cơ quan…), cho họ tương tác qua nhiều vòng rồi viết báo cáo dự
            báo. Chạy hoàn toàn nội bộ bằng mô hình của hệ thống. Hồ sơ nhiều tài liệu có thể mất vài chục phút.
          </Scope>
        }
        actions={
          <button type="button" className="setting-btn setting-btn--primary fx-btn-sm" onClick={() => onNew()}>
            <Plus size={14} aria-hidden /> Mô phỏng mới
          </button>
        }
      />
      <Intro open={intro} onToggle={toggleIntro} onPick={(t) => onNew(t)} />
      <ErrorBox error={err} />
      {runs === null ? (
        <p className="fx-muted">Đang tải…</p>
      ) : !runs.length ? (
        <Empty
          action={
            <button type="button" className="setting-btn setting-btn--primary" onClick={() => onNew()}>
              <FlaskConical size={14} aria-hidden /> Tạo mô phỏng đầu tiên
            </button>
          }
        >
          Chưa có mô phỏng nào cho hồ sơ này.
        </Empty>
      ) : (
        <div className="fx-table-wrap">
          <table className="fx-table">
            <thead>
              <tr>
                <th>Tình huống</th>
                <th>Trạng thái</th>
                <th className="fx-num">Tệp</th>
                <th>Tạo lúc</th>
                <th aria-label="Thao tác" />
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id} className="is-clickable" onClick={() => onOpen(r.id)}>
                  <td className="fx-break">
                    <span className="fx-strong">{r.name}</span>
                    {r.name !== r.requirement && <span className="fx-sim-sub">{r.requirement}</span>}
                  </td>
                  <td>
                    <StageBadge run={r} />
                  </td>
                  <td className="fx-num">{fmtNum(r.files)}</td>
                  <td className="fx-nowrap">{fmtTime(r.created_at)}</td>
                  <td className="fx-nowrap" onClick={(e) => e.stopPropagation()}>
                    <IconBtn size="sm" tone="danger" icon={<Trash2 size={14} />} label="Xoá mô phỏng" onClick={() => void del(r)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function StageBadge({ run }: { run: Run }) {
  const tone = run.stage === "error" ? "is-bad" : run.stage === "done" ? "is-ok" : WORKING.has(run.stage) ? "is-busy" : "is-wait";
  return (
    <span className={`fx-sim-badge ${tone}`}>
      {WORKING.has(run.stage) && <Loader2 size={12} className="vv-spin" aria-hidden />}
      {STAGE_LABEL[run.stage] ?? run.stage}
      {WORKING.has(run.stage) && run.progress > 0 ? ` · ${run.progress}%` : ""}
    </span>
  );
}

// ---------------------------------------------------------------- tạo mới
const EXAMPLES = [
  { icon: ShieldAlert, label: "Phản ứng khi bị thanh tra", text: "Nếu cơ quan chức năng mở đợt thanh tra, kiểm tra toàn diện, các cá nhân và đơn vị trong hồ sơ sẽ phản ứng thế nào, ai liên lạc với ai trước?" },
  { icon: Trash2, label: "Tiêu huỷ chứng cứ", text: "Khi thông tin vụ việc bị lộ ra ngoài, những ai có khả năng xoá, sửa hoặc tẩu tán tài liệu, dữ liệu? Dấu hiệu nào sẽ xuất hiện trước?" },
  { icon: MessagesSquare, label: "Thông cung", text: "Nếu một người trong hồ sơ được mời làm việc, những người còn lại sẽ trao đổi, thống nhất lời khai với nhau ra sao?" },
  { icon: Megaphone, label: "Dư luận khi công bố", text: "Nếu kết quả xác minh được công bố công khai, dư luận và các bên liên quan sẽ phản ứng thế nào trong 24 giờ đầu?" },
];
const PIPELINE = ["Phân tích", "Đồ thị", "Nhân vật", "Diễn biến", "Báo cáo"];
const REQ_MIN = 10;
const REQ_MAX = 2000;
const TRAY_MAX = 6;
// thư mục chứa tệp, chỉ giữ 3 cấp cuối — đường dẫn trích xuất thường rất dài; đủ thì xem ở title
const dirOf = (p: string) => {
  const parts = p.split("/").slice(0, -1).filter(Boolean);
  return parts.length > 3 ? `…/${parts.slice(-3).join("/")}` : parts.join("/");
};

function CreateView({ initial = "", onCancel, onCreated }: { initial?: string; onCancel: () => void; onCreated: (id: string) => void }) {
  const fx = useFx();
  const [cat, setCat] = useState("document");
  const [q, setQ] = useState("");
  const [files, setFiles] = useState<FileRow[] | null>(null);
  const [picked, setPicked] = useState<Map<string, FileRow>>(new Map());
  const [req, setReq] = useState(initial);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const u = new URLSearchParams({ category: cat, limit: "300" });
        if (q.trim()) u.set("q", q.trim());
        if (fx.sourceFilter) u.set("sourceId", fx.sourceFilter);
        const r = await api<{ files: FileRow[] }>(`/cases/${fx.caseId}/files?${u}`);
        if (alive) setFiles(r.files.filter((f) => !f.is_deleted));
      } catch (e) {
        if (alive) setErr((e as Error).message);
      }
    }, 200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [fx.caseId, cat, q, fx.sourceFilter]);

  const toggle = (f: FileRow) =>
    setPicked((m) => {
      const n = new Map(m);
      if (n.has(f.id)) n.delete(f.id);
      else n.set(f.id, f);
      return n;
    });
  const shown = files ?? [];
  const allOn = shown.length > 0 && shown.every((f) => picked.has(f.id));
  const toggleAll = () =>
    setPicked((m) => {
      const n = new Map(m);
      for (const f of shown) {
        if (allOn) n.delete(f.id);
        else n.set(f.id, f);
      }
      return n;
    });
  const start = async () => {
    setErr(null);
    setBusy(true);
    try {
      const r = await api<{ run: Run }>(`/cases/${fx.caseId}/simulation`, {
        method: "POST",
        json: { fileIds: [...picked.keys()], requirement: req.trim(), name: name.trim() || undefined },
      });
      onCreated(r.run.id);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  const pickedList = [...picked.values()];
  const bytes = pickedList.reduce((s, f) => s + Number(f.size_bytes || 0), 0);
  const perCat = pickedList.reduce<Record<string, number>>((m, f) => ((m[f.category ?? "other"] = (m[f.category ?? "other"] ?? 0) + 1), m), {});
  const reqLen = req.trim().length;
  const blocker = !picked.size ? "Chọn ít nhất 1 tệp ở cột trái" : reqLen < REQ_MIN ? `Mô tả tình huống ít nhất ${REQ_MIN} ký tự` : null;

  return (
    <div className="fx-page">
      <PageHead
        title="Mô phỏng mới"
        info={<InfoTip>Chọn tài liệu trong hồ sơ, nêu tình huống cần dự báo. Hệ thống dựng các nhân vật từ tài liệu rồi cho họ tương tác để dự báo diễn biến.</InfoTip>}
        actions={
          <button type="button" className="setting-btn fx-btn-sm" onClick={onCancel}>
            <ArrowLeft size={14} aria-hidden /> Danh sách
          </button>
        }
      />
      <ErrorBox error={err} />
      <div className="fx-sim fx-simc">
        <Panel
          title="Tài liệu đầu vào"
          icon={<FileText size={15} aria-hidden />}
          sub="Dùng nội dung đã trích của tệp: chữ, phiên âm, OCR."
          actions={
            picked.size ? (
              <button type="button" className="setting-btn fx-btn-sm" onClick={() => setPicked(new Map())}>
                Bỏ chọn tất cả
              </button>
            ) : undefined
          }
        >
          <div className="fx-simc-tools">
            <div className="fx-chips" role="group" aria-label="Loại tệp">
              {CATS.map((c) => (
                <button key={c} type="button" className={`fx-chip fx-simc-chip ${cat === c ? "is-on" : ""}`} aria-pressed={cat === c} onClick={() => setCat(c)}>
                  <i style={{ background: `var(--fx-c-${c})` }} aria-hidden />
                  {CATEGORY_LABEL[c] ?? c}
                  {perCat[c] ? <b className="fx-simc-count">{perCat[c]}</b> : null}
                </button>
              ))}
            </div>
            <label className="fx-simc-search">
              <Search size={14} aria-hidden />
              <input placeholder="Lọc theo tên hoặc đường dẫn…" aria-label="Lọc tệp" value={q} onChange={(e) => setQ(e.target.value)} />
              {q && (
                <button type="button" className="fx-simc-x" aria-label="Xoá lọc" onClick={() => setQ("")}>
                  <X size={13} aria-hidden />
                </button>
              )}
            </label>
          </div>
          <div className="fx-simc-table" role="group" aria-label="Danh sách tệp">
            <label className="fx-simc-row fx-simc-head">
              <input type="checkbox" checked={allOn} disabled={!shown.length} onChange={toggleAll} aria-label="Chọn tất cả tệp đang hiện" />
              <span>{files === null ? "Đang tải…" : `${fmtNum(shown.length)} tệp${shown.length >= 300 ? " (300 đầu, lọc để thu hẹp)" : ""}`}</span>
              <span className="fx-simc-size">Dung lượng</span>
            </label>
            {files?.length === 0 && <p className="fx-simc-empty">Không có tệp {CATEGORY_LABEL[cat]?.toLowerCase() ?? ""} nào{q ? ` khớp “${q}”` : ""}.</p>}
            {shown.map((f) => {
              const on = picked.has(f.id);
              return (
                <label key={f.id} className={`fx-simc-row ${on ? "is-on" : ""}`} title={f.path}>
                  <input type="checkbox" checked={on} onChange={() => toggle(f)} />
                  <span className="fx-simc-file">
                    <span className="fx-simc-name">
                      <i style={{ background: `var(--fx-c-${f.category ?? "other"})` }} aria-hidden />
                      <span>{f.name}</span>
                    </span>
                    {dirOf(f.path) && <span className="fx-simc-path">{dirOf(f.path)}</span>}
                  </span>
                  <span className="fx-simc-size">{fmtBytes(f.size_bytes)}</span>
                </label>
              );
            })}
          </div>
        </Panel>

        <div className="fx-simc-side">
          <Panel title="Tình huống cần dự báo" icon={<FlaskConical size={15} aria-hidden />}>
            <div className="fx-simc-field">
              <textarea
                id="fx-sim-req"
                className="setting-input fx-simc-req"
                rows={6}
                maxLength={REQ_MAX}
                aria-label="Tình huống cần dự báo"
                placeholder="Vd: Nếu cơ quan thuế kiểm tra hoá đơn và kho Đình Vũ, các bên liên quan trong hồ sơ sẽ phản ứng thế nào?"
                value={req}
                onChange={(e) => setReq(e.target.value)}
              />
              <span className={`fx-simc-len ${reqLen > 0 && reqLen < REQ_MIN ? "is-low" : ""}`}>
                {fmtNum(req.length)}/{fmtNum(REQ_MAX)}
              </span>
            </div>
            <div className="fx-simc-examples">
              <span className="fx-muted">Gợi ý:</span>
              {EXAMPLES.map((x) => (
                <button key={x.label} type="button" className="fx-chip" onClick={() => setReq(x.text)}>
                  {x.label}
                </button>
              ))}
            </div>
            <label className="fx-sim-label" htmlFor="fx-sim-name">
              Tên ngắn <span className="fx-muted">(tuỳ chọn)</span>
            </label>
            <input id="fx-sim-name" className="setting-input" maxLength={200} placeholder="Để trống sẽ lấy từ tình huống" value={name} onChange={(e) => setName(e.target.value)} />
          </Panel>

          <Panel
            title="Đầu vào đã chọn"
            icon={<Check size={15} aria-hidden />}
            actions={<span className="fx-simc-total">{picked.size ? `${fmtNum(picked.size)} tệp · ${fmtBytes(bytes)}` : "Chưa có"}</span>}
          >
            {picked.size ? (
              <ul className="fx-simc-tray">
                {pickedList.slice(0, TRAY_MAX).map((f) => (
                  <li key={f.id} title={f.path}>
                    <i style={{ background: `var(--fx-c-${f.category ?? "other"})` }} aria-hidden />
                    <span>{f.name}</span>
                    <button type="button" className="fx-simc-x" aria-label={`Bỏ ${f.name}`} onClick={() => toggle(f)}>
                      <X size={13} aria-hidden />
                    </button>
                  </li>
                ))}
                {pickedList.length > TRAY_MAX && <li className="fx-muted">và {fmtNum(pickedList.length - TRAY_MAX)} tệp khác</li>}
              </ul>
            ) : (
              <p className="fx-muted fx-simc-hint">Tick tệp ở cột trái. Nên chọn 3–20 tệp có nhiều chữ: biên bản, email, hợp đồng, tin nhắn.</p>
            )}
            <ol className="fx-simc-flow" aria-label="Các bước sau khi bắt đầu">
              {PIPELINE.map((s, i) => (
                <li key={s}>
                  <span className="fx-sim-dot">{i + 1}</span>
                  {s}
                  {i < PIPELINE.length - 1 && <ChevronRight size={12} aria-hidden className="fx-simc-arrow" />}
                </li>
              ))}
            </ol>
            <p className="fx-muted fx-simc-hint">
              Sẵn sàng sau khoảng 3–10 phút tuỳ khối lượng. Tối đa 150.000 ký tự, phần dư bị cắt. Có thể rời trang, tiến trình vẫn chạy.
            </p>
            <button type="button" className="setting-btn setting-btn--primary fx-simc-go" disabled={busy || !!blocker} onClick={() => void start()}>
              {busy ? <Loader2 size={15} className="vv-spin" aria-hidden /> : <Play size={15} aria-hidden />} Bắt đầu phân tích
            </button>
            {blocker && !busy && <p className="fx-simc-block">{blocker}</p>}
          </Panel>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- chi tiết một mô phỏng
const SUBS = [
  { key: "overview", label: "Tổng quan", icon: <FlaskConical size={13} aria-hidden />, from: 0 },
  { key: "graph", label: "Đồ thị", icon: <Network size={13} aria-hidden />, from: 2 },
  { key: "agents", label: "Nhân vật", icon: <Users size={13} aria-hidden />, from: 3 },
  { key: "feed", label: "Diễn biến", icon: <MessageSquare size={13} aria-hidden />, from: 3 },
  { key: "report", label: "Báo cáo", icon: <FileText size={13} aria-hidden />, from: 5 },
  { key: "chat", label: "Hỏi đáp", icon: <Bot size={13} aria-hidden />, from: 5 },
];

function RunView({ id, onBack }: { id: string; onBack: () => void }) {
  const fx = useFx();
  const base = `/cases/${fx.caseId}/simulation/${id}`;
  const [run, setRun] = useState<Run | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sub, setSub] = useState("overview");
  const [rounds, setRounds] = useState(24);
  const [acting, setActing] = useState(false);

  const load = useCallback(async () => {
    try {
      setRun((await api<{ run: Run }>(base)).run);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [base]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- tải dữ liệu từ API, setState sau await
    void load();
  }, [load]);
  const working = run ? WORKING.has(run.stage) : false;
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => void load(), 4000);
    return () => clearInterval(t);
  }, [working, load]);

  const act = async (body: Record<string, unknown>) => {
    setErr(null);
    setActing(true);
    try {
      setRun((await api<{ run: Run }>(base, { method: "POST", json: body })).run);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setActing(false);
    }
  };
  const del = async () => {
    if (!run || !confirm(`Xoá mô phỏng “${run.name}”?`)) return;
    try {
      await api(base, { method: "DELETE" });
      onBack();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  if (!run)
    return (
      <div className="fx-page">
        <PageHead title="Mô phỏng" actions={<IconBtn icon={<ArrowLeft size={15} />} label="Về danh sách" onClick={onBack} />} />
        <ErrorBox error={err} />
        {!err && <p className="fx-muted">Đang tải…</p>}
      </div>
    );

  const at = AT[run.stage] ?? 0;
  return (
    <div className="fx-page">
      <PageHead
        title={
          <span className="fx-sim-title">
            <IconBtn size="sm" icon={<ArrowLeft size={14} />} label="Về danh sách mô phỏng" onClick={onBack} />
            {run.name}
          </span>
        }
        actions={<IconBtn icon={<Trash2 size={15} />} tone="danger" label="Xoá mô phỏng" onClick={() => void del()} />}
      />
      <ol className="fx-sim-steps" aria-label="Tiến trình mô phỏng">
        {STEPS.map((s, i) => {
          const st = i < at ? "done" : i === at && WORKING.has(run.stage) ? "now" : "todo";
          return (
            <li key={s.key} className={`fx-sim-step is-${st}`} aria-current={st === "now" ? "step" : undefined}>
              <span className="fx-sim-dot">{st === "done" ? <Check size={12} aria-hidden /> : st === "now" ? <Loader2 size={12} className="vv-spin" aria-hidden /> : i + 1}</span>
              <span className="fx-sim-step-label">{s.label}</span>
              {st === "now" && run.progress > 0 && <span className="fx-sim-step-pct">{run.progress}%</span>}
            </li>
          );
        })}
      </ol>
      {WORKING.has(run.stage) && (
        <div className="fx-sim-progress" aria-live="polite">
          <div className="fx-sim-bar">
            <span style={{ width: `${Math.max(3, run.progress)}%` }} />
          </div>
          <span className="fx-muted">{run.message}</span>
        </div>
      )}
      <ErrorBox error={err ?? run.error} />
      <div className="fx-sim-actions">
        {run.stage === "ready" && (
          <>
            <label className="fx-sim-label" htmlFor="fx-sim-rounds">
              Thời gian mô phỏng
            </label>
            <select id="fx-sim-rounds" className="setting-input fx-sim-roundsel" value={rounds} onChange={(e) => setRounds(Number(e.target.value))}>
              {[
                [12, "12 giờ"],
                [24, "1 ngày"],
                [48, "2 ngày (đủ kịch bản)"],
              ].map(([n, l]) => (
                <option key={n} value={n}>
                  {l}
                </option>
              ))}
            </select>
            <button type="button" className="setting-btn setting-btn--primary" disabled={acting} onClick={() => void act({ action: "run", rounds })}>
              <Play size={14} aria-hidden /> Chạy mô phỏng
            </button>
          </>
        )}
        {run.stage === "running" && (
          <button type="button" className="setting-btn" disabled={acting} onClick={() => void act({ action: "stop" })}>
            <Square size={13} aria-hidden /> Dừng sớm
          </button>
        )}
        {(run.stage === "simulated" || run.stage === "done") && (
          <>
            <button type="button" className={`setting-btn ${run.stage === "simulated" ? "setting-btn--primary" : ""}`} disabled={acting} onClick={() => void act({ action: "report" })}>
              <FileText size={14} aria-hidden /> {run.stage === "done" ? "Viết lại báo cáo" : "Viết báo cáo dự báo"}
            </button>
            {run.stage === "simulated" && <span className="fx-muted">Phỏng vấn nhân vật (tab Nhân vật) trước khi viết báo cáo — sau đó không phỏng vấn được nữa.</span>}
          </>
        )}
      </div>
      <div className="fx-seg-tabs fx-sim-tabs" role="tablist" aria-label="Nội dung mô phỏng">
        {SUBS.map((s) => {
          const ok = at >= s.from || (s.key === "graph" && at >= 2);
          return (
            <button key={s.key} type="button" role="tab" aria-selected={sub === s.key} className={sub === s.key ? "is-on" : ""} disabled={!ok} onClick={() => setSub(s.key)}>
              {s.icon} {s.label}
            </button>
          );
        })}
      </div>
      {sub === "overview" && <OverviewPart base={base} run={run} />}
      {sub === "graph" && <GraphPart base={base} run={run} />}
      {sub === "agents" && <AgentsPart base={base} run={run} />}
      {sub === "feed" && <FeedPart base={base} run={run} />}
      {sub === "report" && <ReportPart base={base} run={run} />}
      {sub === "chat" && <ChatPart base={base} />}
    </div>
  );
}

/** Tải một phần dữ liệu; tải lại khi bước thay đổi (và định kỳ nếu `live`). */
function usePart<T>(base: string, part: string, run: Run, live = false) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setData((await api<{ data: T }>(`${base}?part=${part}`)).data);
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [base, part]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- tải dữ liệu từ API, setState sau await
    void load();
  }, [load, run.stage]);
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => void load(), 6000);
    return () => clearInterval(t);
  }, [live, load]);
  return { data, err };
}

function OverviewPart({ base, run }: { base: string; run: Run }) {
  const { data, err } = usePart<Overview>(base, "overview", run);
  return (
    <div className="fx-sim-grid">
      <Panel title="Tình huống" icon={<FlaskConical size={15} aria-hidden />}>
        <p className="fx-sim-req">{run.requirement}</p>
        <dl className="fx-sim-meta">
          <dt>Tài liệu</dt>
          <dd>
            {fmtNum(run.files)} tệp · {fmtNum(run.chars)} ký tự{run.truncated ? " (đã cắt bớt phần vượt trần)" : ""}
          </dd>
          <dt>Tạo lúc</dt>
          <dd>{fmtTime(run.created_at)}</dd>
          {run.rounds ? (
            <>
              <dt>Thời gian mô phỏng</dt>
              <dd>{run.rounds} giờ (mỗi vòng = 1 giờ)</dd>
            </>
          ) : null}
        </dl>
      </Panel>
      <ErrorBox error={err} />
      {data?.summary ? (
        <AiBox title="Nhận định về tài liệu">
          <p className="fx-sim-text">{data.summary}</p>
        </AiBox>
      ) : null}
      {data && (data.entityTypes.length > 0 || data.edgeTypes.length > 0) && (
        <Panel title="Các loại thực thể và quan hệ được nhận ra" icon={<Network size={15} aria-hidden />} sub="AI tự đề xuất từ tài liệu; dùng để dựng đồ thị và tạo nhân vật.">
          <div className="fx-sim-types">
            {data.entityTypes.map((t, i) => (
              <span key={t.name} className="fx-sim-type" title={t.description}>
                <i style={{ background: PALETTE[i % PALETTE.length] }} aria-hidden /> {t.name}
                {t.description && <small>{t.description}</small>}
              </span>
            ))}
          </div>
          {data.edgeTypes.length > 0 && (
            <div className="fx-sim-types">
              {data.edgeTypes.map((t) => (
                <span key={t.name} className="fx-sim-type fx-sim-type--edge" title={t.description}>
                  → {t.name}
                  {t.description && <small>{t.description}</small>}
                </span>
              ))}
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}

function GraphPart({ base, run }: { base: string; run: Run }) {
  const { data, err } = usePart<{ nodes: GNode[]; edges: GEdge[] }>(base, "graph", run, run.stage === "graph");
  const box = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- force-graph không có kiểu khi import động
  const graph = useRef<any>(null);
  const [pick, setPick] = useState<string | null>(null);
  const fitted = useRef(false);
  const types = useMemo(() => [...new Set((data?.nodes ?? []).map((n) => n.type))], [data]);
  const color = useCallback((t: string) => PALETTE[Math.max(0, types.indexOf(t)) % PALETTE.length], [types]);

  useEffect(() => {
    const el = box.current;
    if (!data || !el || !data.nodes.length) return;
    let disposed = false;
    void (async () => {
      const ForceGraph = (await import("force-graph")).default;
      if (disposed) return;
      const css = getComputedStyle(el);
      const text = css.getPropertyValue("--text").trim() || "#f3f3fb";
      const deg = new Map<string, number>();
      for (const e of data.edges) for (const k of [e.a, e.b]) deg.set(k, (deg.get(k) ?? 0) + 1);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- force-graph không có kiểu khi import động
      const g: any = graph.current ?? new (ForceGraph as any)(el);
      graph.current = g;
      const ids = new Set(data.nodes.map((n) => n.id));
      g.width(el.clientWidth)
        .height(el.clientHeight)
        .backgroundColor("rgba(0,0,0,0)")
        .nodeId("id")
        .linkSource("a")
        .linkTarget("b")
        .nodeLabel((n: GNode) => `${n.name}${n.type ? ` — ${n.type}` : ""}`)
        .linkLabel((e: GEdge) => `${e.type}: ${e.fact}`)
        .linkColor((e: GEdge) => (e.invalidAt ? "rgba(148,163,184,0.35)" : "rgba(148,163,184,0.7)"))
        .linkLineDash((e: GEdge) => (e.invalidAt ? [4, 3] : null))
        .linkDirectionalArrowLength(3.5)
        .linkDirectionalArrowRelPos(0.92)
        .nodeCanvasObject((n: GNode & { x: number; y: number }, ctx: CanvasRenderingContext2D, scale: number) => {
          const r = 4 + Math.min(8, Math.log2(1 + (deg.get(n.id) ?? 0)) * 2);
          ctx.beginPath();
          ctx.arc(n.x, n.y, r, 0, 2 * Math.PI);
          ctx.fillStyle = color(n.type);
          ctx.fill();
          if (n.id === pick) {
            ctx.lineWidth = 2 / scale;
            ctx.strokeStyle = text;
            ctx.stroke();
          }
          if (scale > 1.2 || (deg.get(n.id) ?? 0) > 2) {
            ctx.font = `${11 / scale}px sans-serif`;
            ctx.fillStyle = text;
            ctx.textAlign = "center";
            ctx.fillText(n.name.length > 28 ? `${n.name.slice(0, 27)}…` : n.name, n.x, n.y + r + 10 / scale);
          }
        })
        .onNodeClick((n: GNode) => setPick(n.id))
        .onBackgroundClick(() => setPick(null))
        .cooldownTicks(120)
        .onEngineStop(() => {
          if (!fitted.current) {
            g.zoomToFit(0, 80);
            if (g.zoom() > 2.2) g.zoom(2.2, 0); // ít nút → đừng phóng to quá khổ
          }
          fitted.current = true;
        })
        .graphData({ nodes: data.nodes.map((n) => ({ ...n })), links: data.edges.filter((e) => ids.has(e.a) && ids.has(e.b)).map((e) => ({ ...e })) });
    })();
    return () => {
      disposed = true;
    };
  }, [data, color, pick]);
  useEffect(
    () => () => {
      graph.current?._destructor?.();
      graph.current = null;
    },
    []
  );

  const node = data?.nodes.find((n) => n.id === pick) ?? null;
  const facts = node ? (data?.edges ?? []).filter((e) => e.a === node.id || e.b === node.id) : [];
  const name = (id: string) => data?.nodes.find((n) => n.id === id)?.name ?? "?";
  return (
    <div className="fx-sim-graph-wrap">
      <ErrorBox error={err} />
      <div className="fx-sim-graph-head">
        <span className="fx-muted">
          {fmtNum(data?.nodes.length ?? 0)} thực thể · {fmtNum(data?.edges.length ?? 0)} quan hệ{run.stage === "graph" ? " · đang dựng thêm…" : ""}
        </span>
        <span className="fx-sim-legend">
          {types.filter(Boolean).map((t) => (
            <span key={t}>
              <i style={{ background: color(t) }} aria-hidden /> {t}
            </span>
          ))}
          <span>
            <i className="fx-sim-dash" aria-hidden /> đã ngừng
          </span>
        </span>
      </div>
      <div className="fx-sim-graph">
        <div ref={box} className="fx-sim-canvas" role="img" aria-label="Đồ thị thực thể và quan hệ của mô phỏng" />
        {data && !data.nodes.length && <p className="fx-muted fx-sim-graph-empty">Đồ thị chưa có thực thể nào.</p>}
        {node && (
          <aside className="fx-sim-node" aria-label={`Chi tiết ${node.name}`}>
            <h4 className="fx-h4">{node.name}</h4>
            {node.type && <span className="fx-sim-type">{node.type}</span>}
            {node.summary && <p className="fx-sim-text">{node.summary}</p>}
            <h5 className="fx-sim-label">Quan hệ ({facts.length})</h5>
            <ul className="fx-list fx-list--tight">
              {facts.map((e) => (
                <li key={e.id} className={e.invalidAt ? "fx-muted" : ""}>
                  <b>{e.a === node.id ? `→ ${name(e.b)}` : `← ${name(e.a)}`}</b> · {e.fact || e.type}
                  {e.invalidAt ? ` (ngừng từ ${fmtTime(e.invalidAt)})` : ""}
                </li>
              ))}
            </ul>
          </aside>
        )}
      </div>
    </div>
  );
}

function AgentsPart({ base, run }: { base: string; run: Run }) {
  const { data, err } = usePart<{ envAlive: boolean; agents: Agent[] }>(base, "agents", run);
  const [talk, setTalk] = useState<number | null>(null);
  return (
    <>
      <ErrorBox error={err} />
      {data && run.stage === "simulated" && !data.envAlive && <p className="fx-muted">Môi trường mô phỏng đã đóng — không phỏng vấn được nữa.</p>}
      {data && !data.agents.length && <p className="fx-muted">Chưa có nhân vật.</p>}
      <div className="fx-sim-agents">
        {data?.agents.map((a) => (
          <article key={a.id} className="fx-sim-agent">
            <header>
              <span className="fx-sim-avatar" aria-hidden>
                {a.name.slice(0, 1).toUpperCase()}
              </span>
              <div>
                <h4 className="fx-h4">{a.name}</h4>
                <span className="fx-muted">{a.profession || a.type}</span>
              </div>
            </header>
            <div className="fx-sim-tags">
              {a.stance && <span className={`fx-sim-badge is-${a.stance === "opposing" ? "bad" : a.stance === "supportive" ? "ok" : "wait"}`}>{STANCE[a.stance] ?? a.stance}</span>}
              {a.influence !== null && <span className="fx-sim-badge is-wait">Ảnh hưởng {a.influence}</span>}
              {a.activity !== null && <span className="fx-sim-badge is-wait">Hoạt động {Math.round(a.activity * 100)}%</span>}
            </div>
            <p className="fx-sim-text fx-sim-clamp">{a.persona || a.bio}</p>
            {data.envAlive && (
              <button type="button" className="setting-btn fx-btn-sm" onClick={() => setTalk(talk === a.id ? null : a.id)} aria-expanded={talk === a.id}>
                <Mic size={13} aria-hidden /> Phỏng vấn
              </button>
            )}
            {talk === a.id && <AskBox base={base} mode={{ kind: "interview", agentId: a.id }} placeholder={`Hỏi ${a.name}…`} />}
          </article>
        ))}
      </div>
    </>
  );
}

function FeedPart({ base, run }: { base: string; run: Run }) {
  const { data, err } = usePart<{ actions: Act[]; rounds: { round: number; actions: number; agents: number }[] }>(base, "feed", run, run.stage === "running");
  const [who, setWho] = useState("");
  const [onlyPosts, setOnlyPosts] = useState(true);
  const agents = useMemo(() => [...new Set((data?.actions ?? []).map((a) => a.agent))], [data]);
  const rows = (data?.actions ?? []).filter((a) => (!who || a.agent === who) && (!onlyPosts || a.content));
  const max = Math.max(1, ...(data?.rounds ?? []).map((r) => r.actions));
  return (
    <>
      <ErrorBox error={err} />
      {data && data.rounds.length > 0 && (
        <div className="fx-sim-rounds" aria-label="Số hành động theo giờ mô phỏng">
          {data.rounds.map((r) => (
            <span key={r.round} title={`Giờ thứ ${r.round + 1}: ${r.actions} hành động, ${r.agents} nhân vật`}>
              <i style={{ height: `${Math.max(8, (r.actions / max) * 100)}%` }} />
              <small>{r.round + 1}</small>
            </span>
          ))}
        </div>
      )}
      <div className="fx-filters">
        <select className="setting-input" aria-label="Lọc theo nhân vật" value={who} onChange={(e) => setWho(e.target.value)}>
          <option value="">Mọi nhân vật</option>
          {agents.map((a) => (
            <option key={a}>{a}</option>
          ))}
        </select>
        <label className="fx-check">
          <input type="checkbox" checked={onlyPosts} onChange={(e) => setOnlyPosts(e.target.checked)} /> Chỉ bài viết / bình luận
        </label>
        <span className="fx-muted">{fmtNum(rows.length)} hành động</span>
      </div>
      {data && !rows.length && <p className="fx-muted">{run.stage === "running" ? "Đang chờ hành động đầu tiên…" : "Không có hành động."}</p>}
      <ol className="fx-sim-feed">
        {rows.map((a, i) => (
          <li key={i}>
            <span className="fx-sim-avatar" aria-hidden>
              {a.agent.slice(0, 1).toUpperCase()}
            </span>
            <div>
              <p className="fx-sim-feed-head">
                <b>{a.agent}</b> <span className="fx-muted">· {ACT_LABEL[a.type] ?? a.type} · {a.platform} · giờ thứ {a.round + 1}</span>
              </p>
              {a.content && <p className="fx-sim-text">{a.content}</p>}
            </div>
          </li>
        ))}
      </ol>
    </>
  );
}

function ReportPart({ base, run }: { base: string; run: Run }) {
  const { data, err } = usePart<{ markdown: string }>(base, "report", run);
  const download = () => {
    if (!data?.markdown) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([`> GIẢ ĐỊNH do AI suy diễn — không phải dữ liệu ghi nhận.\n\n${data.markdown}`], { type: "text/markdown;charset=utf-8" }));
    a.download = `mo-phong-${run.name.slice(0, 40).replace(/[^\p{L}\p{N}]+/gu, "-")}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <>
      <ErrorBox error={err} />
      {data?.markdown ? (
        <AiBox title="Báo cáo dự báo" meta={<IconBtn size="sm" icon={<Download size={14} />} label="Tải báo cáo (.md)" onClick={download} />}>
          <div className="fx-sim-md">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{data.markdown}</ReactMarkdown>
          </div>
        </AiBox>
      ) : (
        !err && <p className="fx-muted">Đang tải…</p>
      )}
    </>
  );
}

function ChatPart({ base }: { base: string }) {
  return (
    <Panel title="Hỏi đáp về kết quả mô phỏng" icon={<Bot size={15} aria-hidden />} sub="Trợ lý đã viết báo cáo trả lời dựa trên đồ thị và diễn biến của mô phỏng này.">
      <AskBox base={base} mode={{ kind: "chat" }} placeholder="Vd: Ai có khả năng chối bỏ trách nhiệm nhiều nhất? Vì sao?" />
    </Panel>
  );
}

/** Ô hỏi + lịch sử; câu hỏi chạy nền ở máy chủ (có thể lâu), giao diện hỏi lại kết quả. */
function AskBox({ base, mode, placeholder }: { base: string; mode: { kind: "chat" } | { kind: "interview"; agentId: number }; placeholder: string }) {
  const [msgs, setMsgs] = useState<{ role: "user" | "assistant"; content: string }[]>([]);
  const [text, setText] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(async () => {
      try {
        const { ask } = await api<{ ask: Ask }>(`${base}?ask=${pending}`);
        if (ask.status === "running") return;
        setPending(null);
        if (ask.status === "done") setMsgs((m) => [...m, { role: "assistant", content: ask.answer ?? "" }]);
        else setErr(ask.error ?? "Không trả lời được");
      } catch (e) {
        setPending(null);
        setErr((e as Error).message);
      }
    }, 2500);
    return () => clearInterval(t);
  }, [pending, base]);
  const send = async () => {
    const m = text.trim();
    if (!m || pending) return;
    setErr(null);
    const history = msgs;
    setMsgs([...history, { role: "user", content: m }]);
    setText("");
    try {
      const { ask } = await api<{ ask: Ask }>(base, {
        method: "POST",
        json: mode.kind === "chat" ? { action: "chat", message: m, history } : { action: "interview", agentId: mode.agentId, message: m },
      });
      setPending(ask.id);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <div className="fx-sim-ask">
      {msgs.length > 0 && (
        <ol className="fx-sim-msgs">
          {msgs.map((m, i) => (
            <li key={i} className={`is-${m.role}`}>
              {m.role === "assistant" ? (
                <div className="fx-sim-md">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
                </div>
              ) : (
                m.content
              )}
            </li>
          ))}
          {pending && (
            <li className="is-assistant fx-muted">
              <Loader2 size={13} className="vv-spin" aria-hidden /> Đang suy nghĩ… (có thể mất 1–3 phút)
            </li>
          )}
        </ol>
      )}
      <ErrorBox error={err} />
      <div className="fx-sim-askrow">
        <textarea
          className="setting-input"
          rows={2}
          maxLength={2000}
          placeholder={placeholder}
          aria-label={placeholder}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <IconBtn icon={<Send size={15} />} label="Gửi" disabled={!text.trim() || Boolean(pending)} onClick={() => void send()} />
      </div>
    </div>
  );
}
