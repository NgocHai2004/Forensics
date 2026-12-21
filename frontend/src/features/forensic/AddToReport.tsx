"use client";

import { useEffect, useRef, useState } from "react";
import { FilePlus2, FileText, X } from "lucide-react";
import { api } from "./api";
import { useFx } from "./context";

type Rep = { id: string; title: string; status: string; version: number };
type BlockIn = Record<string, unknown> & { type: string };

/** Nút "Thêm vào báo cáo": chọn báo cáo nháp (hoặc tạo mới) rồi thêm khối dẫn chiếu vào cuối. */
/** `block` có thể là mảng (chọn nhiều ảnh) → thêm lần lượt từng khối. */
export function AddToReport({ block, label = "Thêm vào báo cáo", compact = false, iconOnly = false }: { block: BlockIn | BlockIn[] | (() => Promise<BlockIn | BlockIn[] | null>); label?: string; compact?: boolean; iconOnly?: boolean }) {
  const fx = useFx();
  const [open, setOpen] = useState(false);
  const [reps, setReps] = useState<Rep[] | null>(null);
  const [title, setTitle] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    void (async () => {
      try {
        const r = await api<{ items: Rep[] }>(`/cases/${fx.caseId}/reports`);
        if (alive) setReps(r.items.filter((x) => x.status === "draft" || x.status === "rejected"));
      } catch {
        if (alive) setReps([]);
      }
    })();
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      alive = false;
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open, fx.caseId]);
  const add = async (reportId: string | null) => {
    try {
      const b = typeof block === "function" ? await block() : block;
      if (!b) return;
      const list = Array.isArray(b) ? b : [b];
      if (!list.length) return;
      if (reportId) for (const one of list) await api(`/cases/${fx.caseId}/reports/${reportId}/blocks`, { method: "POST", json: { block: one } });
      else await api(`/cases/${fx.caseId}/reports`, { method: "POST", json: { title: title.trim(), blocks: list } });
      setMsg(list.length > 1 ? `Đã thêm ${list.length} khối vào báo cáo` : "Đã thêm vào báo cáo");
      setOpen(false);
      setTimeout(() => setMsg(null), 2500);
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  return (
    <span className="fx-addrep" ref={box}>
      <button
        type="button"
        className={compact ? "fx-link fx-prov" : iconOnly ? "fx-ibtn" : "setting-btn"}
        aria-expanded={open}
        aria-label={iconOnly ? label : undefined}
        title={iconOnly ? label : undefined}
        onClick={(e) => {
          // Định vị theo MÀN HÌNH: nút có thể nằm trong vùng cuộn (luồng trợ lý, bong bóng tin nhắn) — popup tuyệt đối sẽ bị cắt.
          const r = e.currentTarget.getBoundingClientRect();
          const W = 300;
          const H = 320;
          const below = window.innerHeight - r.bottom > H + 8;
          setPos({ top: below ? r.bottom + 4 : Math.max(8, r.top - H - 4), left: Math.max(8, Math.min(window.innerWidth - W - 8, r.right - W)) });
          setOpen((v) => !v);
        }}
      >
        {!compact && <FilePlus2 size={14} aria-hidden />}
        {!iconOnly && ` ${label}`}
      </button>
      {msg && (
        <span className={`fx-addrep-msg ${msg.startsWith("Đã") ? "is-ok" : "is-bad"}`} role="status">
          {" "}
          {msg}
        </span>
      )}
      {open && (
        <div className="fx-addrep-pop" role="dialog" aria-label="Chọn báo cáo" style={pos ? { top: pos.top, left: pos.left } : undefined}>
          <header className="fx-addrep-head">
            <span className="fx-strong">Thêm vào báo cáo</span>
            <button type="button" className="fx-addrep-x" aria-label="Đóng" onClick={() => setOpen(false)}>
              <X size={13} aria-hidden />
            </button>
          </header>
          <p className="fx-addrep-sub">Báo cáo nháp của hồ sơ — khối được thêm vào cuối</p>
          {reps === null ? (
            <p className="fx-muted">Đang tải…</p>
          ) : (
            <div className="fx-addrep-list">
              {reps.map((r) => (
                <button key={r.id} type="button" className="fx-link fx-break fx-addrep-item" onClick={() => void add(r.id)}>
                  <FileText size={13} aria-hidden />
                  <span className="fx-ellipsis">{r.title}</span> <span className="fx-muted">v{r.version}</span>
                </button>
              ))}
            </div>
          )}
          {reps && !reps.length && <p className="fx-muted">Chưa có báo cáo nháp.</p>}
          <div className="fx-addrep-new">
            <input className="setting-input" placeholder="Tên báo cáo mới" aria-label="Tên báo cáo mới" value={title} onChange={(e) => setTitle(e.target.value)} />
            <button type="button" className="setting-btn fx-btn-sm" disabled={!title.trim()} onClick={() => void add(null)}>
              Tạo + thêm
            </button>
          </div>
        </div>
      )}
    </span>
  );
}
