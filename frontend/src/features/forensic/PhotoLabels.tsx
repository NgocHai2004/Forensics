"use client";

import { useEffect, useState } from "react";
import { RefreshCw, Sparkles } from "lucide-react";
import { labelDef } from "@/lib/forensic/photo-labels";
import { api, fmtNum, type LabelLevel as Level, type PhotoOverview } from "./api";
import { useFx } from "./context";
import { IconBtn } from "./ui";
import "./photo-labels.css";

/* ---------------- Dùng chung ---------------- */

export const LEVEL_VI: Record<Level, string> = { certain: "Chắc chắn", likely: "AI khá chắc", suggested: "AI gợi ý" };
/** Tên hiển thị của nhãn (nhãn động src.app:* → "Ứng dụng <package>"). */
export const labelName = (k: string) => labelDef(k)?.vi ?? (k.startsWith("src.app:") ? `Ứng dụng ${k.slice(8)}` : k);
/** Nhãn máy chủ nhận (từ điển hoặc src.app:<package>) — nhãn lạ trên URL bị bỏ thay vì làm lưới 400. */
export const isKnownLabel = (k: string) => Boolean(labelDef(k)) || /^src\.app:[\w.]{1,120}$/.test(k);
export function LevelBadge({ level }: { level: Level }) {
  return <span className={`fx-badge fx-lbl-lv fx-lbl-lv--${level} ${level === "certain" ? "" : "fx-badge--ai"}`}>{LEVEL_VI[level]}</span>;
}

/** Câu cố định cuối trang Hình ảnh (spec §6.8). */
export const LABEL_DISCLAIMER = "Nhãn do AI gán chỉ hỗ trợ rà soát, không thay thế kết luận giám định.";

/* ---------------- Hàng nhãn lọc ở tab Hình ảnh ---------------- */

export type Overview = Pick<PhotoOverview, "total" | "groups">;

const TOP = 10;

/**
 * Hàng chip nhãn dưới ô tìm: nhãn nhiều ảnh nhất (đếm trong phạm vi nguồn được xem), "Thêm…" mở đủ theo nhóm.
 * Bấm chip = bật/tắt nhãn trong `?label=` (AND). Hồ sơ không có ảnh → không hiện.
 * Chủ hồ sơ có nút "Phân tích lại nhãn ảnh" ở cuối hàng.
 */
export function LabelChipRow({ ov, selected, onToggle, onRelabeled }: { ov: Overview | null; selected: string[]; onToggle: (label: string) => void; onRelabeled: () => void }) {
  const fx = useFx();
  const isOwner = fx.current?.my_role === "owner";
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 8000);
    return () => clearTimeout(t);
  }, [msg]);

  if (!ov || ov.total === 0) return null;
  const all = ov.groups.flatMap((g) => g.items.map((it) => ({ ...it, group: g.vi })));
  const byKey = new Map(all.map((it) => [it.label, it]));
  const top = all
    .filter((it) => it.count > 0)
    .sort((a, b) => b.count - a.count || a.vi.localeCompare(b.vi, "vi"))
    .slice(0, TOP);
  // Nhãn đang chọn luôn hiện (kể cả khi không nằm trong top / đếm 0).
  const extra = selected.filter((l) => !top.some((t) => t.label === l));
  const nonEmpty = ov.groups.map((g) => ({ ...g, items: g.items.filter((it) => it.count > 0 || selected.includes(it.label)) })).filter((g) => g.items.length);
  const hasMore = all.filter((it) => it.count > 0).length > TOP;

  const relabel = async () => {
    if (!window.confirm("Phân tích lại nhãn của mọi ảnh trong hồ sơ? Việc này xếp lại tác vụ cho máy xử lý (có thể mất nhiều phút); nhãn đã xác nhận, bác hoặc gắn tay được giữ nguyên.")) return;
    setRunning(true);
    try {
      const r = await api<{ labels: number; clip: number }>(`/cases/${fx.caseId}/photos/relabel`, { method: "POST", json: { clip: "missing" } });
      setMsg({ tone: "ok", text: `Đã xếp lại ${fmtNum(r.labels)} ảnh để gắn nhãn, ${fmtNum(r.clip)} ảnh để phân tích hình — số đếm cập nhật dần.` });
      onRelabeled();
    } catch (e) {
      setMsg({ tone: "err", text: `Không chạy được: ${(e as Error).message}` });
    } finally {
      setRunning(false);
    }
  };

  const chip = (it: { label: string; vi: string; count: number; ai: boolean }) => {
    const on = selected.includes(it.label);
    return (
      <li key={it.label}>
        <button
          type="button"
          className={`fx-chip fx-lbl-chip ${on ? "is-on" : ""} ${it.ai ? "is-ai" : ""}`}
          aria-pressed={on}
          data-label={it.label}
          title={it.ai ? "Có ảnh mang nhãn này do AI gán — cần đối chiếu" : "Nhãn từ luật / người xác nhận"}
          onClick={() => onToggle(it.label)}
        >
          {it.ai && <Sparkles size={11} className="fx-ai-ico" aria-hidden />}
          {it.vi}
          <span className="fx-lbl-n">{fmtNum(it.count)}</span>
        </button>
      </li>
    );
  };

  return (
    <div className="fx-lbl-row-wrap">
      <ul className="fx-chips fx-lbl-chips" aria-label="Lọc theo nhãn ảnh">
        {top.map(chip)}
        {extra.map((l) => chip(byKey.get(l) ?? { label: l, vi: labelName(l), count: 0, ai: false }))}
        {!top.length && !extra.length && <li className="fx-muted fx-lbl-none">Chưa có nhãn ảnh.</li>}
        {hasMore && (
          <li>
            <button type="button" className="fx-chip fx-lbl-more" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
              {open ? "Thu gọn" : "Thêm…"}
            </button>
          </li>
        )}
        {isOwner && (
          <li className="fx-lbl-owner">
            <IconBtn size="sm" icon={<RefreshCw size={13} aria-hidden className={running ? "fx-spin" : ""} />} label="Phân tích lại nhãn ảnh" disabled={running} onClick={relabel} />
          </li>
        )}
      </ul>
      {msg && (
        <p className={msg.tone === "ok" ? "fx-muted fx-lbl-msg" : "fx-text-yellow fx-lbl-msg"} role="status">
          {msg.text}
        </p>
      )}
      {open && (
        <div className="fx-lbl-all">
          {nonEmpty.map((g) => (
            <div key={g.id} className="fx-lbl-allrow">
              <span className="fx-lbl-gname">{g.vi}</span>
              <ul className="fx-chips">{g.items.map(chip)}</ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
