"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Check, ImageOff, MapPin, ScanFace } from "lucide-react";
import { fmtNum, fmtTime, thumbUrl, type MediaItem } from "../api";

const GAP = 8;
const HEAD = 44; // dòng tiêu đề tháng
const NOTE = 24; // dòng lý do khớp dưới ô (kết quả tìm)
const OVERSCAN = 800; // px vẽ thêm trên/dưới vùng nhìn thấy

type Row = { kind: "head"; key: string; label: string; n: number; top: number; h: number } | { kind: "cells"; key: string; items: MediaItem[]; top: number; h: number };

/** Khoá tháng theo giờ VN ("MM/YYYY"); ảnh không có thời gian chụp → "none". */
function monthKey(t: string | null) {
  return t ? new Date(t).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", month: "2-digit", year: "numeric" }) : "none";
}

/**
 * Lưới ảnh cuộn ảo hoá (chỉ vẽ các hàng gần vùng nhìn thấy — đủ cho 50k ảnh), gom theo tháng hoặc giữ thứ tự (`flat`).
 * Bấm = mở chi tiết; Ctrl/Cmd+bấm = chọn/bỏ chọn; Shift+bấm = chọn dải; ô vuông góc trên = chọn (màn cảm ứng).
 * `onMore` = tải trang kế khi cuộn gần cuối.
 */
export function PhotoGrid({
  items,
  flat,
  note,
  current,
  picked,
  onPicked,
  onOpen,
  onMore,
}: {
  items: MediaItem[];
  flat?: boolean;
  note?: (it: MediaItem) => ReactNode;
  current?: string | null;
  picked: Set<string>;
  onPicked: (next: Set<string>) => void;
  onOpen: (it: MediaItem) => void;
  onMore?: (() => Promise<unknown>) | null;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [view, setView] = useState<[number, number]>([0, 1600]);
  const anchor = useRef<number | null>(null);
  const moreBusy = useRef(false);

  // Đo bề rộng + vùng nhìn thấy (theo khung nhìn — vùng cuộn thật có thể là .fx-center hoặc cửa sổ).
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const r = el.getBoundingClientRect();
      const top = Math.max(0, Math.floor(-r.top / 200) * 200); // lượng tử 200px → không vẽ lại mỗi pixel cuộn
      const bottom = top + window.innerHeight + 200;
      setWidth((w) => (w === el.clientWidth ? w : el.clientWidth));
      setView((v) => (v[0] === top && v[1] === bottom ? v : [top, bottom]));
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    measure();
    const ro = new ResizeObserver(schedule);
    ro.observe(el);
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
    };
  }, []);

  const cols = Math.max(1, Math.floor((width + GAP) / ((width < 480 ? 104 : 132) + GAP)));
  const cell = width ? (width - GAP * (cols - 1)) / cols : 0;
  const rowH = cell + (note ? NOTE : 0) + GAP;

  const { rows, total, index } = useMemo(() => {
    const out: Row[] = [];
    const idx = new Map<string, number>();
    items.forEach((it, i) => idx.set(it.file_id, i));
    let y = 0;
    const pushCells = (list: MediaItem[], gk: string) => {
      for (let i = 0; i < list.length; i += cols) {
        out.push({ kind: "cells", key: `${gk}:${i}`, items: list.slice(i, i + cols), top: y, h: rowH });
        y += rowH;
      }
    };
    if (flat) pushCells(items, "flat");
    else {
      let start = 0;
      while (start < items.length) {
        const k = monthKey(items[start].taken_at);
        let end = start + 1;
        while (end < items.length && monthKey(items[end].taken_at) === k) end++;
        const list = items.slice(start, end);
        out.push({ kind: "head", key: `h:${k}:${start}`, label: k === "none" ? "Không có thời gian chụp (EXIF)" : `Tháng ${k}`, n: list.length, top: y, h: HEAD });
        y += HEAD;
        pushCells(list, `${k}:${start}`);
        start = end;
      }
    }
    return { rows: out, total: y, index: idx };
  }, [items, flat, cols, rowH]);

  const lo = view[0] - OVERSCAN;
  const hi = view[1] + OVERSCAN;
  const visible = width ? rows.filter((r) => r.top + r.h >= lo && r.top <= hi) : [];
  const nearEnd = rows.length > 0 && total - view[1] < 1200;

  // Cuộn gần cuối → tải trang kế (một lượt một lần).
  useEffect(() => {
    if (!nearEnd || !onMore || moreBusy.current) return;
    moreBusy.current = true;
    void onMore().finally(() => {
      moreBusy.current = false;
    });
  }, [nearEnd, onMore, items.length]);

  const toggle = (id: string) => {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onPicked(next);
  };
  const click = (e: MouseEvent, it: MediaItem) => {
    const i = index.get(it.file_id) ?? 0;
    if (e.shiftKey && anchor.current !== null) {
      e.preventDefault();
      const [a, b] = anchor.current < i ? [anchor.current, i] : [i, anchor.current];
      const next = new Set(picked);
      for (let k = a; k <= b; k++) next.add(items[k].file_id);
      onPicked(next);
      return;
    }
    anchor.current = i;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      toggle(it.file_id);
      return;
    }
    onOpen(it);
  };

  return (
    <div ref={wrap} className={`fx-pg ${picked.size ? "is-picking" : ""}`} style={{ height: total }}>
      {visible.map((r) =>
        r.kind === "head" ? (
          <h3 key={r.key} className="fx-gal-head fx-pg-head" style={{ top: r.top, height: HEAD - 6 }}>
            <span>{r.label}</span>
            <span className="fx-gal-n">{fmtNum(r.n)} ảnh</span>
          </h3>
        ) : (
          <div key={r.key} className="fx-pg-row" style={{ top: r.top, height: r.h - GAP, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
            {r.items.map((it) => {
              const on = picked.has(it.file_id);
              return (
                <div key={it.file_id} className={`fx-pg-cell ${note ? "fx-hit" : ""} ${on ? "is-picked" : ""}`} data-file={it.file_id}>
                  <button
                    type="button"
                    className={`fx-gal-item ${current === it.file_id ? "is-selected" : ""}`}
                    style={{ height: cell }}
                    onClick={(e) => click(e, it)}
                    title={`${it.name}${it.taken_at ? " · " + fmtTime(it.taken_at) : ""}`}
                  >
                    {it.thumb ? (
                      // eslint-disable-next-line @next/next/no-img-element -- thumbnail dẫn xuất, tải lười
                      <img src={thumbUrl(it.file_id)} alt={it.name} loading="lazy" decoding="async" />
                    ) : (
                      <span className="fx-gal-na">
                        <ImageOff size={16} aria-hidden />
                        {it.decode_error ? "Không giải mã được" : "Chưa có ảnh thu nhỏ"}
                      </span>
                    )}
                    <span className="fx-gal-badges">
                      {it.face_count > 0 && (
                        <span className="fx-gal-badge" title={`${it.face_count} khuôn mặt`}>
                          <ScanFace size={11} aria-hidden /> {it.face_count}
                        </span>
                      )}
                      {it.has_gps && (
                        <span className="fx-gal-badge" title="Có tọa độ GPS trong EXIF">
                          <MapPin size={11} aria-hidden />
                        </span>
                      )}
                    </span>
                    <span className="fx-gal-cap" aria-hidden>
                      {it.name}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="fx-pg-check"
                    role="checkbox"
                    aria-checked={on}
                    aria-label={`Chọn ảnh ${it.name}`}
                    title="Chọn (Ctrl/Cmd+bấm ảnh để chọn, Shift+bấm để chọn dải)"
                    onClick={(e) => {
                      if (e.shiftKey) return click(e, it);
                      anchor.current = index.get(it.file_id) ?? null;
                      toggle(it.file_id);
                    }}
                  >
                    <Check size={13} aria-hidden />
                  </button>
                  {note?.(it)}
                </div>
              );
            })}
          </div>
        )
      )}
    </div>
  );
}

/** Khung chờ của lưới ảnh. */
export function PhotoGridSkeleton({ n = 12 }: { n?: number }) {
  return (
    <div className="fx-pg-skel" aria-hidden>
      {Array.from({ length: n }, (_, i) => (
        <span key={i} />
      ))}
    </div>
  );
}
