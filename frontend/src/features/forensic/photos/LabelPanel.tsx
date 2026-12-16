"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Plus, Sparkles, X } from "lucide-react";
import { GROUPS, LABELS, labelDef } from "@/lib/forensic/photo-labels";
import { api, fmtNum, PHOTO_LABELS_CHANGED, type LabelLevel as Level, type PhotoGroup } from "../api";
import { useFx } from "../context";
import { IconBtn, InfoTip } from "../ui";
import { LevelBadge, labelName } from "../PhotoLabels";
import "../photo-labels.css";

type Fused = { label: string; level: Level; score: number; sources: string[]; rejected: boolean };
type Hit = { label: string; source: string; score: number; evidence: Record<string, unknown> | null; model_version?: string | null };
type Review = { label: string; verdict: "accept" | "reject" };
type LabelState = { hits: Hit[]; reviews: Review[]; fused: Fused[] };
type Act = "accept" | "reject" | "clear" | "add";

const SRC_VI: Record<string, string> = {
  rule: "Luật đường dẫn / metadata",
  qr: "Giải mã QR",
  user: "Người gắn / xác nhận",
  caption: "Mô tả của AI",
  ocr: "Chữ trong ảnh (AI đọc)",
  clip: "AI thị giác",
  face: "Phát hiện khuôn mặt",
};

const groupOf = (k: string) => labelDef(k)?.group ?? (k.startsWith("src.app:") ? 9 : 0);
const fmtScore = (n: number) => (n >= 0.01 ? n.toFixed(2) : n.toPrecision(2)).replace(".", ",");

/** Áp thao tác lên trạng thái hiện có trước khi máy chủ trả lời (máy chủ trả trạng thái thật, ghi đè). */
function optimistic(s: LabelState, label: string, act: Act): LabelState {
  const reviews = s.reviews.filter((r) => r.label !== label);
  let fused = s.fused;
  const cur = fused.find((f) => f.label === label);
  if (act === "accept") {
    reviews.push({ label, verdict: "accept" });
    fused = cur ? fused.map((f) => (f.label === label ? { ...f, level: "certain", rejected: false } : f)) : [...fused, { label, level: "certain", score: 1, sources: ["user"], rejected: false }];
  } else if (act === "reject") {
    reviews.push({ label, verdict: "reject" });
    fused = fused.map((f) => (f.label === label ? { ...f, rejected: true } : f));
  } else if (act === "add") {
    fused = cur ? fused.map((f) => (f.label === label ? { ...f, level: "certain", rejected: false } : f)) : [...fused, { label, level: "certain", score: 1, sources: ["user"], rejected: false }];
  } else {
    const onlyUser = cur && cur.sources.every((x) => x === "user");
    fused = onlyUser ? fused.filter((f) => f.label !== label) : fused.map((f) => (f.label === label ? { ...f, rejected: false } : f));
  }
  return { ...s, reviews, fused };
}

/** Căn cứ của một nhãn: từng nguồn, điểm, và bằng chứng nguồn đó để lại (đường dẫn, chữ, mã…). */
function Basis({ hits, label }: { hits: Hit[]; label: string }) {
  const mine = hits.filter((h) => h.label === label);
  if (!mine.length) return <span className="fx-info-lead">Người xem gắn / xác nhận tay.</span>;
  return (
    <>
      <span className="fx-info-lead">Căn cứ nhãn “{labelName(label)}”</span>
      {mine.map((h) => (
        <span key={h.source} className="fx-info-more fx-lbl-basis">
          <b>{SRC_VI[h.source] ?? h.source}</b> · điểm {fmtScore(h.score)}
          {Object.entries(h.evidence ?? {})
            .slice(0, 4)
            .map(([k, v]) => (
              <span key={k} className="fx-lbl-ev">
                {k}: {(typeof v === "string" ? v : JSON.stringify(v)).slice(0, 120)}
              </span>
            ))}
        </span>
      ))}
    </>
  );
}

/**
 * Nhóm trùng / tương tự CỦA MỘT ảnh (photos/groups?fileId): bấm → lưới các ảnh cùng nhóm để so sánh.
 * Không có nhóm → không hiện gì (ảnh không trùng với ảnh nào trong phạm vi được xem).
 */
function ImageGroups({ fileId }: { fileId: string }) {
  const fx = useFx();
  const [st, setSt] = useState<{ id: string; groups: PhotoGroup[] } | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const r = await api<{ groups: PhotoGroup[] }>(`/cases/${fx.caseId}/photos/groups?fileId=${fileId}`);
        if (alive) setSt({ id: fileId, groups: r.groups });
      } catch {
        if (alive) setSt({ id: fileId, groups: [] });
      }
    })();
    return () => {
      alive = false;
    };
  }, [fx.caseId, fileId]);
  const groups = st?.id === fileId ? st.groups : null;
  if (!groups?.length) return null;
  return (
    <div className="fx-lbl-dups" aria-label="Trùng lặp và tương tự">
      <span className="fx-lbl-gname">Trùng lặp, tương tự</span>
      <ul className="fx-lbl-list">
        {groups.map((g) => (
          <li key={`${g.kind}-${g.groupId}`} className="fx-lbl-row">
            <span className="fx-lbl-name">
              {g.kind === "dup" ? `Nhóm trùng · ${fmtNum(g.n)} ảnh` : `Nhóm tương tự · ${fmtNum(g.n)} ảnh`}
              {g.kind === "dup" && g.saved > 0 ? <span className="fx-muted"> (bớt {fmtNum(g.saved)} ảnh phải xem)</span> : null}
            </span>
            <button
              type="button"
              className="setting-btn fx-btn-sm"
              onClick={() => fx.go("images", { group: g.kind, groupId: String(g.groupId), q: null, like: null })}
            >
              So sánh
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Nhãn ảnh theo 12 nhóm: mức tin cậy, căn cứ, ✓ xác nhận / ✕ bác (bấm lại để bỏ), "+ Gắn nhãn". */
export function LabelPanel({ fileId }: { fileId: string }) {
  const fx = useFx();
  const canWrite = fx.current?.my_role === "owner" || fx.current?.my_role === "analyst";
  const [st, setSt] = useState<{ id: string; s: LabelState | null; err: string | null } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [actErr, setActErr] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const s = await api<LabelState>(`/cases/${fx.caseId}/photos/labels?fileId=${fileId}`);
        if (alive) setSt({ id: fileId, s, err: null });
      } catch (e) {
        if (alive) setSt({ id: fileId, s: null, err: (e as Error).message });
      }
    })();
    return () => {
      alive = false;
    };
  }, [fx.caseId, fileId]);

  const cur = st?.id === fileId ? st : null;
  const s = cur?.s ?? null;

  const act = async (label: string, a: Act) => {
    if (!s || busy) return;
    const before = s;
    setBusy(label);
    setActErr(null);
    setSt({ id: fileId, s: optimistic(s, label, a), err: null });
    try {
      const next = await api<LabelState>(`/cases/${fx.caseId}/photos/labels`, {
        method: "POST",
        json: a === "add" ? { fileId, label, add: true } : { fileId, label, verdict: a },
      });
      setSt((x) => (x?.id === fileId ? { id: fileId, s: next, err: null } : x));
      // Phán quyết P: số đếm Khám phá / chip phải theo kịp thao tác nhãn.
      window.dispatchEvent(new CustomEvent(PHOTO_LABELS_CHANGED));
    } catch (e) {
      setSt((x) => (x?.id === fileId ? { id: fileId, s: before, err: null } : x));
      setActErr(`Không lưu được “${labelName(label)}”: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  const grouped = useMemo(() => {
    const by = new Map<number, Fused[]>();
    for (const f of s?.fused ?? []) {
      const g = groupOf(f.label);
      by.set(g, [...(by.get(g) ?? []), f]);
    }
    return [...GROUPS, { id: 0, vi: "Khác", name: "Khác" }].filter((g) => by.has(g.id)).map((g) => ({ ...g, items: by.get(g.id)! }));
  }, [s]);

  const shown = new Set((s?.fused ?? []).filter((f) => !f.rejected).map((f) => f.label));
  const verdict = (l: string) => s?.reviews.find((r) => r.label === l)?.verdict;

  if (!cur) return <p className="fx-muted fx-lbl-loading">Đang tải nhãn ảnh…</p>;
  return (
    <section className="fx-lbl" aria-label="Nhãn ảnh">
      <div className="fx-lbl-head">
        <h4 className="fx-h4">Nhãn ảnh</h4>
        {canWrite && s && (
          <button type="button" className="setting-btn fx-btn-sm" aria-expanded={adding} onClick={() => setAdding((v) => !v)}>
            <Plus size={13} aria-hidden /> Gắn nhãn
          </button>
        )}
      </div>
      {cur.err && <p className="fx-text-yellow">Không tải được nhãn: {cur.err}</p>}
      {actErr && (
        <p className="fx-text-yellow fx-lbl-err" role="alert">
          {actErr}
        </p>
      )}
      {adding && s && (
        <select
          className="setting-input fx-lbl-pick"
          aria-label="Chọn nhãn để gắn"
          value=""
          disabled={Boolean(busy)}
          onChange={(e) => {
            const v = e.target.value;
            if (!v) return;
            setAdding(false);
            void act(v, "add");
          }}
        >
          <option value="">Chọn nhãn để gắn…</option>
          {GROUPS.map((g) => {
            const opts = LABELS.filter((l) => l.group === g.id && !shown.has(l.key));
            return opts.length ? (
              <optgroup key={g.id} label={g.vi}>
                {opts.map((l) => (
                  <option key={l.key} value={l.key}>
                    {l.vi}
                  </option>
                ))}
              </optgroup>
            ) : null;
          })}
        </select>
      )}
      {s && !s.fused.length && <p className="fx-muted">Chưa có nhãn (ảnh đang chờ phân tích hoặc không nhận ra nội dung).</p>}
      <ImageGroups fileId={fileId} />
      {grouped.map((g) => (
        <div key={g.id} className="fx-lbl-group">
          <span className="fx-lbl-gname">{g.vi}</span>
          <ul className="fx-lbl-list">
            {g.items.map((f) => {
              const v = verdict(f.label);
              const ai = f.level !== "certain";
              return (
                <li key={f.label} className={`fx-lbl-row ${f.rejected ? "is-rejected" : ""}`} data-label={f.label}>
                  {ai && !f.rejected && <Sparkles size={12} className="fx-ai-ico" aria-hidden />}
                  <span className="fx-lbl-name" title={f.rejected ? "Đã bác — không tính vào bộ lọc, đếm" : undefined}>
                    {labelName(f.label)}
                  </span>
                  {!f.rejected && <LevelBadge level={f.level} />}
                  {f.rejected && <span className="fx-badge">Đã bác</span>}
                  <InfoTip label={`Căn cứ nhãn ${labelName(f.label)}`} className="fx-lbl-tip">
                    <Basis hits={s?.hits ?? []} label={f.label} />
                    <span className="fx-info-more">Nguồn đạt ngưỡng: {f.sources.map((x) => SRC_VI[x] ?? x).join(", ")}</span>
                  </InfoTip>
                  {canWrite && (
                    <span className="fx-lbl-acts">
                      <IconBtn
                        size="sm"
                        icon={<Check size={13} aria-hidden />}
                        label={v === "accept" ? "Đã xác nhận — bấm để bỏ xác nhận" : "Xác nhận nhãn đúng"}
                        pressed={v === "accept"}
                        disabled={busy === f.label}
                        onClick={() => act(f.label, v === "accept" ? "clear" : "accept")}
                      />
                      <IconBtn
                        size="sm"
                        tone="danger"
                        icon={<X size={13} aria-hidden />}
                        label={f.rejected ? "Đã bác — bấm để bỏ bác" : "Bác nhãn (sai)"}
                        pressed={f.rejected}
                        disabled={busy === f.label}
                        onClick={() => act(f.label, f.rejected ? "clear" : "reject")}
                      />
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}
