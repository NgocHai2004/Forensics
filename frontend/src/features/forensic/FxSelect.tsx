"use client";

/**
 * Ô chọn theo style trang Forensic (thay <select> gốc — trình duyệt không cho style <option>).
 * Bàn phím: ↑/↓/Home/End di chuyển, Enter/Space chọn, Esc đóng, gõ chữ để nhảy tới mục.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";

export type FxOption = { value: string; label: string; sub?: string };

export function FxSelect({
  id,
  value,
  options,
  onChange,
  label,
  icon,
  disabled,
  className = "",
  title,
}: {
  id?: string;
  value: string;
  options: FxOption[];
  onChange: (v: string) => void;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  className?: string;
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typed = useRef({ s: "", t: 0 });
  const lid = useId();
  const cur = options.find((o) => o.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, [open]);
  useEffect(() => {
    if (open) list.current?.children[hi]?.scrollIntoView({ block: "nearest" });
  }, [open, hi]);

  const show = () => {
    setHi(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  };
  const pick = (i: number) => {
    const o = options[i];
    setOpen(false);
    if (o && o.value !== value) onChange(o.value);
  };
  const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d");
  const onKey = (e: KeyboardEvent) => {
    if (disabled) return;
    const k = e.key;
    if (!open) {
      if (k === "ArrowDown" || k === "ArrowUp" || k === "Enter" || k === " ") {
        e.preventDefault();
        show();
      }
      return;
    }
    if (k === "Escape" || k === "Tab") {
      if (k === "Escape") e.preventDefault();
      setOpen(false);
    } else if (k === "ArrowDown") {
      e.preventDefault();
      setHi((h) => Math.min(options.length - 1, h + 1));
    } else if (k === "ArrowUp") {
      e.preventDefault();
      setHi((h) => Math.max(0, h - 1));
    } else if (k === "Home" || k === "End") {
      e.preventDefault();
      setHi(k === "Home" ? 0 : options.length - 1);
    } else if (k === "Enter" || k === " ") {
      e.preventDefault();
      pick(hi);
    } else if (k.length === 1) {
      const now = Date.now();
      typed.current = { s: (now - typed.current.t < 700 ? typed.current.s : "") + fold(k), t: now };
      const i = options.findIndex((o) => fold(o.label).includes(typed.current.s));
      if (i >= 0) setHi(i);
    }
  };

  return (
    <div className={`fx-dd ${open ? "is-open" : ""} ${disabled ? "is-disabled" : ""} ${className}`} ref={box}>
      <button
        id={id}
        type="button"
        className="fx-dd-btn"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={lid}
        aria-activedescendant={open ? `${lid}-${hi}` : undefined}
        disabled={disabled}
        title={title ?? cur?.label}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKey}
      >
        {icon && <span className="fx-dd-ico">{icon}</span>}
        <span className="fx-dd-val">{cur?.label ?? "—"}</span>
        <ChevronDown size={14} aria-hidden className="fx-dd-chev" />
      </button>
      {open && (
        <ul className="fx-dd-pop" role="listbox" id={lid} aria-label={label} ref={list}>
          {options.map((o, i) => {
            const on = o.value === value;
            return (
              <li
                key={o.value || "__all"}
                id={`${lid}-${i}`}
                role="option"
                aria-selected={on}
                className={`fx-dd-opt ${on ? "is-on" : ""} ${i === hi ? "is-hi" : ""}`}
                onMouseEnter={() => setHi(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(i)}
                title={o.sub ? `${o.label} — ${o.sub}` : o.label}
              >
                <span className="fx-dd-opt-t">
                  <span className="fx-dd-opt-l">{o.label}</span>
                  {o.sub && <span className="fx-dd-opt-s">{o.sub}</span>}
                </span>
                {on && <Check size={14} aria-hidden className="fx-dd-tick" />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
