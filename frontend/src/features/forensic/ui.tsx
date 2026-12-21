"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Copy, Info, Loader2, ShieldAlert, ShieldCheck, ShieldQuestion, Sparkles } from "lucide-react";
import { FILE_STATUS, SOURCE_STATUS, fmtNum, type Tone } from "./api";

/** Màu theo loại tệp — dùng chung cho biểu đồ, chấm loại, huy hiệu (DESIGN.md: bảng màu loại dữ liệu). */
export const CAT_COLOR: Record<string, string> = {
  image: "var(--fx-c-image)",
  video: "var(--fx-c-video)",
  audio: "var(--fx-c-audio)",
  document: "var(--fx-c-document)",
  text: "var(--fx-c-text)",
  database: "var(--fx-c-database)",
  email: "var(--fx-c-email)",
  archive: "var(--fx-c-archive)",
  other: "var(--fx-c-other)",
  unknown: "var(--fx-c-unknown)",
};

export function Dot({ tone, title }: { tone: Tone; title?: string }) {
  return <span className={`fx-dot fx-dot--${tone}`} title={title} aria-hidden={!title} />;
}

export function StatusBadge({ status, kind = "file" }: { status: string; kind?: "file" | "source" }) {
  const m = (kind === "file" ? FILE_STATUS : SOURCE_STATUS)[status] ?? { label: status, tone: "gray" as Tone };
  return (
    <span className={`fx-badge fx-badge--${m.tone}`}>
      <Dot tone={m.tone} />
      {m.label}
    </span>
  );
}

/** Trạng thái rỗng: nói rõ vì sao trống và (nếu có) thao tác tiếp theo. */
export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="fx-empty">
      <p className="setting-empty">{children}</p>
      {action}
    </div>
  );
}

export function ErrorBox({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <div className="setting-error" role="alert">
      {error}
    </div>
  );
}

/** Khối nội dung: tiêu đề + thao tác cùng hàng. Không lồng khối trong khối. */
export function Panel({
  title,
  icon,
  actions,
  children,
  className = "",
  id,
  sub,
}: {
  title: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
  sub?: ReactNode;
}) {
  return (
    <section className={`fx-panel ${className}`} aria-labelledby={id}>
      <header className="fx-panel-head">
        <h3 id={id} className="fx-h3">
          {icon}
          {title}
          {sub && <InfoTip label={`Giải thích: ${typeof title === "string" ? title : ""}`}>{sub}</InfoTip>}
        </h3>
        {actions && <div className="fx-panel-actions">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

/**
 * Niêm phong — dấu toàn vẹn: trạng thái đối chiếu SHA-256 + (tuỳ chọn) 8 ký tự đầu mã băm, bấm để chép đủ.
 * ok = khớp · bad = lệch · none = chưa đối chiếu.
 */
export function Seal({ state, label, hash, title }: { state: "ok" | "bad" | "none"; label: ReactNode; hash?: string | null; title?: string }) {
  const [copied, setCopied] = useState(false);
  const Icon = state === "ok" ? ShieldCheck : state === "bad" ? ShieldAlert : ShieldQuestion;
  const copy = async () => {
    if (!hash) return;
    try {
      await navigator.clipboard.writeText(hash);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      /* bỏ qua */
    }
  };
  return (
    <span className={`fx-seal fx-seal--${state}`} title={title}>
      <Icon size={14} aria-hidden />
      <span className="fx-seal-label">{label}</span>
      {hash && (
        <button type="button" className="fx-seal-hash mono" onClick={copy} aria-label={`Chép mã băm SHA-256 đầy đủ ${hash}`} title={hash}>
          {copied ? "đã chép" : hash.slice(0, 8)}
          <Copy size={11} aria-hidden />
        </button>
      )}
    </span>
  );
}

/** Thanh tiến độ có số %: người đọc không phải đoán độ dài thanh. */
export function Meter({ value, total, tone = "green", label }: { value: number; total: number; tone?: Tone; label?: string }) {
  const pct = total > 0 ? Math.min(100, Math.round((value / total) * 100)) : 0;
  const rem = Math.max(0, total - value);
  const info = `${label ?? "Tiến độ"}: ${fmtNum(value)}/${fmtNum(total)} (${pct}%)${rem > 0 ? ` · còn ${fmtNum(rem)} đang xử lý` : ""}`;
  return (
    <span className="fx-meter" role="img" title={info} aria-label={info}>
      <span className="fx-meter-track">
        <span className={`fx-meter-fill fx-bg--${tone}`} style={{ width: `${pct}%` }} />
      </span>
      <span className="fx-meter-pct">{total ? (rem > 0 ? `${pct}% · còn ${fmtNum(rem)}` : `${pct}%`) : "—"}</span>
    </span>
  );
}

/** Nhãn nội dung do AI sinh — tím, luôn kèm "cần đối chiếu". */
export function AiTag({ children = "AI · cần đối chiếu" }: { children?: ReactNode }) {
  return (
    <span className="fx-ai-tag">
      <Sparkles size={11} aria-hidden />
      {children}
    </span>
  );
}

export type LedgerRow = { key: string; label: ReactNode; value: number | null; color?: string; sub?: ReactNode; onOpen?: () => void; hint?: string };

/** Sổ kê: chấm loại · nhãn · giá trị căn phải · mũi tên tới nơi xem bản ghi. Giá trị 0 vẫn hiện (không giấu), nhưng không dẫn đi đâu. */
export function Ledger({ rows, label }: { rows: LedgerRow[]; label: string }) {
  return (
    <ul className="fx-ledger" aria-label={label}>
      {rows.map((r) => {
        const live = Boolean(r.onOpen) && (r.value ?? 0) > 0;
        const inner = (
          <>
            <span className="fx-ledger-dot" style={r.color ? { background: r.color } : undefined} aria-hidden />
            <span className="fx-ledger-label">
              {r.label}
              {r.sub && <span className="fx-ledger-sub">{r.sub}</span>}
            </span>
            <span className="fx-ledger-val">{r.value === null ? "—" : fmtNum(r.value)}</span>
            <ChevronRight size={14} className="fx-ledger-go" aria-hidden />
          </>
        );
        return (
          <li key={r.key} className={(r.value ?? 0) === 0 ? "is-zero" : ""}>
            {live ? (
              <button type="button" className="fx-ledger-row" onClick={r.onOpen} title={r.hint}>
                {inner}
              </button>
            ) : (
              <span className="fx-ledger-row" title={r.hint}>
                {inner}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Thanh tiến độ nhiều đoạn theo trạng thái. */
export function StackBar({ parts, total }: { parts: { tone: Tone; n: number; label: string }[]; total: number }) {
  if (!total) return <span className="fx-stack fx-stack--empty" />;
  return (
    <span className="fx-stack" role="img" aria-label={parts.map((p) => `${p.label}: ${p.n}`).join(", ")}>
      {parts
        .filter((p) => p.n > 0)
        .map((p) => (
          <span key={p.label} className={`fx-stack-seg fx-bg--${p.tone}`} style={{ width: `${(p.n / total) * 100}%` }} title={`${p.label}: ${p.n}`} />
        ))}
    </span>
  );
}

export function fileStatusParts(fs: Record<string, number> | null | undefined) {
  const g = (k: string) => fs?.[k] ?? 0;
  return [
    { tone: "green" as Tone, n: g("done"), label: "Đã tiếp nhận" },
    { tone: "yellow" as Tone, n: g("warning"), label: "Cảnh báo" },
    { tone: "red" as Tone, n: g("error"), label: "Lỗi" },
    { tone: "blue" as Tone, n: g("processing") + g("pending"), label: "Đang xử lý" },
    { tone: "gray" as Tone, n: g("skipped") + g("unsupported"), label: "Bỏ qua / chưa hỗ trợ" },
  ];
}

/**
 * Giải thích gọn trong 1 biểu tượng ⓘ: rê chuột / focus để xem, bấm để ghim (màn cảm ứng).
 * Định vị fixed theo màn hình — khối cha có thể overflow:hidden.
 */
export function InfoTip({ children, label = "Giải thích", className = "" }: { children: ReactNode; label?: string; className?: string }) {
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [pinned, setPinned] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const show = () => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const W = Math.min(380, window.innerWidth - 16);
    setPos({ top: r.bottom + 6, left: Math.max(8, Math.min(window.innerWidth - W - 8, r.left - 8)) });
  };
  useEffect(() => {
    if (!pos) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && (setPos(null), setPinned(false));
    const esc = (e: KeyboardEvent) => e.key === "Escape" && (setPos(null), setPinned(false));
    const hide = () => (setPos(null), setPinned(false));
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    window.addEventListener("scroll", hide, true);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
      window.removeEventListener("scroll", hide, true);
    };
  }, [pos]);
  return (
    <span ref={ref} className={`fx-info ${className}`} onMouseEnter={show} onMouseLeave={() => !pinned && setPos(null)}>
      <button
        type="button"
        className={`fx-info-btn ${pos ? "is-open" : ""}`}
        aria-label={label}
        aria-expanded={Boolean(pos)}
        onFocus={show}
        onBlur={() => !pinned && setPos(null)}
        onClick={() => {
          if (pinned) {
            setPinned(false);
            setPos(null);
          } else {
            setPinned(true);
            show();
          }
        }}
      >
        <Info size={14} aria-hidden />
      </button>
      {pos && (
        <span className="fx-info-pop" role="tooltip" style={{ top: pos.top, left: pos.left }}>
          {children}
        </span>
      )}
    </span>
  );
}

/** Nút chỉ có biểu tượng: tên đầy đủ nằm ở aria-label + tooltip (title). */
export function IconBtn({
  icon,
  label,
  onClick,
  disabled,
  pressed,
  tone,
  size = "md",
  href,
  download,
  className = "",
}: {
  icon: ReactNode;
  label: string;
  onClick?: () => unknown;
  disabled?: boolean;
  pressed?: boolean;
  tone?: "danger";
  size?: "sm" | "md";
  href?: string;
  download?: boolean;
  className?: string;
}) {
  const cls = `fx-ibtn ${size === "sm" ? "fx-ibtn--sm" : ""} ${tone ? `fx-ibtn--${tone}` : ""} ${pressed ? "fx-ibtn--on" : ""} ${className}`;
  if (href)
    return (
      <a className={cls} href={href} download={download} aria-label={label} title={label} onClick={onClick}>
        {icon}
      </a>
    );
  return (
    <button type="button" className={cls} onClick={onClick} disabled={disabled} aria-pressed={pressed} aria-label={label} title={label}>
      {icon}
    </button>
  );
}

/** Đầu trang tab khai thác: tiêu đề + số bản ghi (còn trang sau → "+") + ⓘ giải thích + thao tác bên phải. */
export function PageHead({ title, count, unit, more, actions, info }: { title: ReactNode; count?: number | null; unit?: string; more?: boolean; actions?: ReactNode; info?: ReactNode }) {
  return (
    <div className="fx-page-head">
      <div className="fx-page-title">
        <h2 className="fx-h2">
          {title}
          {count !== undefined && count !== null && (
            <span className="fx-h2-count" title={more ? "Đang hiện một phần — kéo xuống “Tải thêm” để xem tiếp" : undefined}>
              {fmtNum(count)}
              {more ? "+" : ""} {unit}
            </span>
          )}
        </h2>
        {info}
      </div>
      {actions && <div className="fx-toolrow">{actions}</div>}
    </div>
  );
}

/** Phạm vi & giới hạn của bộ đọc: gói trong ⓘ — dòng tóm tắt đậm, chi tiết bên dưới. Đặt qua PageHead `info`. */
export function Scope({ summary, children }: { summary: ReactNode; children?: ReactNode }) {
  return (
    <InfoTip className="fx-scope" label="Phạm vi và giới hạn dữ liệu">
      <span className="fx-info-lead">{summary}</span>
      {children && <span className="fx-info-more">{children}</span>}
    </InfoTip>
  );
}

/** Khối nội dung do AI sinh: viền tím + nhãn "AI · cần đối chiếu" + dòng nguồn gốc (model, thời điểm). */
export function AiBox({ title, meta, children }: { title: ReactNode; meta?: ReactNode; children: ReactNode }) {
  return (
    <section className="fx-ai-box">
      <header className="fx-ai-head">
        <h4 className="fx-h4">{title}</h4>
        <AiTag />
      </header>
      {children}
      {meta && <p className="fx-ai-prov">{meta}</p>}
    </section>
  );
}

/** Khối phụ (không phải AI): kết quả bộ đọc, gợi ý cần người xem xét. */
export function Box({ title, tone, actions, children }: { title: ReactNode; tone?: "warn"; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className={`fx-box ${tone ? `fx-box--${tone}` : ""}`}>
      <header className="fx-box-head">
        <h4 className="fx-h4">{title}</h4>
        {actions}
      </header>
      {children}
    </section>
  );
}

/** Chân danh sách: số đang hiện + Tải thêm. */
export function ListFoot({ shown, unit, onMore }: { shown: number; unit: string; onMore?: (() => unknown) | null }) {
  const [busy, setBusy] = useState(false);
  if (!shown && !onMore) return null;
  return (
    <div className="fx-list-foot">
      <span>
        <b>{fmtNum(shown)}</b> {unit}
        {onMore ? "+" : ""}
      </span>
      {onMore && (
        <button
          type="button"
          className="setting-btn fx-btn-sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onMore();
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? <Loader2 size={13} className="vv-spin" aria-hidden /> : <ChevronDown size={13} aria-hidden />} Tải thêm
        </button>
      )}
    </div>
  );
}

/** Bỏ dấu tiếng Việt + chữ thường, kèm vị trí ký tự gốc (để tô đúng đoạn trong chuỗi có dấu). */
function fold(s: string) {
  let out = "";
  const idx: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const f = s[i].normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "d").toLowerCase();
    for (const ch of f) {
      out += ch;
      idx.push(i);
    }
  }
  return { out, idx };
}

/** Tô các từ khoá (không phân biệt dấu) trong đoạn trích. */
export function Marked({ text, terms }: { text: string; terms: string[] }) {
  const t = terms.map((x) => fold(x).out.trim()).filter((x) => x.length >= 2);
  if (!t.length) return <>{text}</>;
  const { out, idx } = fold(text);
  const hit = new Array<boolean>(text.length).fill(false);
  for (const term of t) {
    let p = out.indexOf(term);
    while (p >= 0) {
      for (let k = p; k < p + term.length; k++) hit[idx[k]] = true;
      p = out.indexOf(term, p + term.length);
    }
  }
  const parts: ReactNode[] = [];
  let i = 0;
  while (i < text.length) {
    let j = i;
    while (j < text.length && hit[j] === hit[i]) j++;
    parts.push(hit[i] ? <mark key={i} className="fx-mark">{text.slice(i, j)}</mark> : text.slice(i, j));
    i = j;
  }
  return <>{parts}</>;
}

export function Field({ label, htmlFor, children, hint }: { label: string; htmlFor?: string; children: ReactNode; hint?: string }) {
  return (
    <div className="fx-field">
      <label className="vv-label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {hint && <p className="setting-hint">{hint}</p>}
    </div>
  );
}
