"use client";

/* Biểu đồ làn theo kênh cho Dòng thời gian — canvas.
   - Mỗi loại sự kiện một làn; ô nhiệt theo cột mật độ (đủ MỌI sự kiện trong phạm vi, kể cả chưa tải danh sách).
   - Khi danh sách đã tải hết phạm vi: chấm từng sự kiện đúng mốc giờ (rê chuột xem, bấm để nhảy tới dòng trong danh sách).
   - Kéo ngang để phóng to một khoảng; nhấp đúp để lùi một mức. */

import { useEffect, useMemo, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import { fmtNum } from "../api";
import { hexA } from "../graphIcons";

export type ChartEv = { key: string; kind: string; ts: string; title: string | null; detail: string | null; contact: string | null; peer: string | null; direction: "in" | "out" | null };
export type ChartHist = { unit: "hour" | "day" | "week" | "month" | null; buckets: { b: string; counts: Record<string, number> }[] };
type Kind = { k: string; label: string; color: string; icon: LucideIcon };

const AXIS_H = 28;
const LANE_H = 38;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const VN = 7 * HOUR; // giờ Việt Nam không có giờ mùa hè
const STEPS = [HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 7 * DAY, 14 * DAY];

const fmt = (t: number, o: Intl.DateTimeFormatOptions) => new Date(t).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour12: false, ...o });
const fmtFull = (t: number) => fmt(t, { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Vạch trục: bước nhỏ nhất cho khoảng ≥ 72px; ≥ 30 ngày thì theo đầu tháng. */
function ticks(t0: number, t1: number, width: number): { t: number; label: string; major: boolean }[] {
  const span = t1 - t0;
  const step = STEPS.find((s) => (s / span) * width >= 72);
  const out: { t: number; label: string; major: boolean }[] = [];
  if (!step) {
    const d = new Date(t0 + VN);
    let y = d.getUTCFullYear();
    let m = d.getUTCMonth();
    for (let i = 0; i < 240; i++) {
      const t = Date.UTC(y, m, 1) - VN;
      if (t > t1) break;
      if (t >= t0) out.push({ t, label: fmt(t, { month: "2-digit", year: "numeric" }), major: m === 0 });
      if (++m === 12) [m, y] = [0, y + 1];
    }
    return out;
  }
  // canh theo nửa đêm giờ VN; bước tuần canh theo thứ Hai (1/1/1970 là thứ Năm → +4 ngày)
  const anchor = step >= 7 * DAY ? 4 * DAY - VN : -VN;
  for (let t = Math.ceil((t0 - anchor) / step) * step + anchor; t <= t1; t += step) {
    const midnight = (t + VN) % DAY === 0;
    out.push({ t, label: step < DAY ? (midnight ? fmt(t, { day: "2-digit", month: "2-digit" }) : fmt(t, { hour: "2-digit", minute: "2-digit" })) : fmt(t, { day: "2-digit", month: "2-digit" }), major: midnight && step < DAY });
  }
  return out;
}

function bucketEnd(b: string, unit: NonNullable<ChartHist["unit"]>): number {
  if (unit === "month") {
    const [y, m] = b.slice(0, 7).split("-").map(Number);
    return Date.UTC(m === 12 ? y + 1 : y, m === 12 ? 0 : m, 1) - VN;
  }
  return new Date(b).getTime() + (unit === "hour" ? HOUR : unit === "day" ? DAY : 7 * DAY);
}

type Tip = { x: number; y: number; title: string; rows: { color: string; text: string }[]; foot?: string } | null;

export function TimelineChart({
  hist,
  items,
  complete,
  kinds,
  hot,
  onZoom,
  onBack,
  onPick,
}: {
  hist: ChartHist;
  items: ChartEv[];
  /** Danh sách đã tải hết phạm vi → vẽ chấm từng sự kiện. */
  complete: boolean;
  kinds: Kind[];
  hot: string | null;
  onZoom: (from: string, to: string) => void;
  onBack: () => void;
  onPick: (e: ChartEv) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const [w, setW] = useState(0);
  const [mouse, setMouse] = useState<{ x: number; y: number } | null>(null);
  const [drag, setDrag] = useState<{ x0: number; x1: number } | null>(null);
  const unit = hist.unit ?? "day";

  const lanes = useMemo(() => kinds.filter((k) => hist.buckets.some((b) => b.counts[k.k]) || items.some((e) => e.kind === k.k)), [kinds, hist, items]);
  const cells = useMemo(() => hist.buckets.map((b) => ({ t0: new Date(b.b).getTime(), t1: bucketEnd(b.b, unit), counts: b.counts })), [hist, unit]);
  const t0 = cells[0]?.t0 ?? 0;
  const t1 = cells[cells.length - 1]?.t1 ?? 1;
  const laneMax = useMemo(() => Object.fromEntries(lanes.map((l) => [l.k, Math.max(1, ...cells.map((c) => c.counts[l.k] ?? 0))])), [lanes, cells]);
  const totals = useMemo(() => Object.fromEntries(lanes.map((l) => [l.k, cells.reduce((s, c) => s + (c.counts[l.k] ?? 0), 0)])), [lanes, cells]);
  const H = AXIS_H + lanes.length * LANE_H + 6;
  const T = (x: number) => t0 + (x / Math.max(1, w)) * (t1 - t0);

  // Chấm sự kiện: xếp tối đa 3 tầng trong làn để chấm sát nhau không đè.
  const dots = useMemo(() => {
    if (!complete || !w) return [];
    const last: Record<string, number[]> = {};
    return items
      .filter((e) => lanes.some((l) => l.k === e.kind))
      .map((e) => {
        const li = lanes.findIndex((l) => l.k === e.kind);
        const x = ((new Date(e.ts).getTime() - t0) / (t1 - t0)) * w;
        const tiers = (last[e.kind] ??= [-1e9, -1e9, -1e9]);
        let tier = tiers.findIndex((px) => x - px >= 9);
        if (tier < 0) tier = tiers.indexOf(Math.min(...tiers));
        tiers[tier] = x;
        const y = AXIS_H + li * LANE_H + LANE_H / 2 + (tier - 1) * 9;
        return { e, x, y, color: lanes[li].color };
      });
  }, [complete, items, lanes, t0, t1, w]);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // vẽ
  useEffect(() => {
    const c = cv.current;
    if (!c || !w) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(w * dpr);
    c.height = Math.round(H * dpr);
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, H);
    const css = getComputedStyle(c);
    const font = css.fontFamily || "sans-serif";
    const accent = css.getPropertyValue("--accent").trim() || "#ff7a3c";
    const X = (t: number) => ((t - t0) / (t1 - t0)) * w;
    const T = (x: number) => t0 + (x / w) * (t1 - t0);

    // làn: dải nền xen kẽ
    lanes.forEach((_, i) => {
      if (i % 2) {
        ctx.fillStyle = "rgba(255,255,255,0.022)";
        ctx.fillRect(0, AXIS_H + i * LANE_H, w, LANE_H);
      }
    });
    // trục + lưới dọc
    ctx.font = `600 10.5px ${font}`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    for (const k of ticks(t0, t1, w)) {
      const x = Math.round(X(k.t)) + 0.5;
      ctx.strokeStyle = k.major ? "rgba(148,163,184,0.32)" : "rgba(148,163,184,0.14)";
      ctx.beginPath();
      ctx.moveTo(x, AXIS_H - 6);
      ctx.lineTo(x, H - 4);
      ctx.stroke();
      ctx.fillStyle = k.major ? "#e2e4f0" : "#9a9ab6";
      if (x + 4 < w - 30) ctx.fillText(k.label, x + 4, AXIS_H / 2 - 1);
    }
    ctx.strokeStyle = "rgba(148,163,184,0.28)";
    ctx.beginPath();
    ctx.moveTo(0, AXIS_H - 0.5);
    ctx.lineTo(w, AXIS_H - 0.5);
    ctx.stroke();

    // ô nhiệt theo cột mật độ (đã có chấm từng sự kiện thì ô nhạt đi làm nền)
    for (const cell of cells) {
      const x0 = X(cell.t0);
      const x1 = X(cell.t1);
      const cw = Math.max(1, x1 - x0 - (x1 - x0 > 4 ? 1.5 : 0));
      lanes.forEach((l, i) => {
        const n = cell.counts[l.k] ?? 0;
        if (!n) return;
        const a = 0.14 + 0.66 * Math.sqrt(n / laneMax[l.k]);
        const y = AXIS_H + i * LANE_H + 5;
        const h = LANE_H - 10;
        ctx.fillStyle = hexA(l.color, complete ? a * 0.38 : a);
        ctx.beginPath();
        ctx.roundRect(x0 + 0.75, y, cw, h, Math.min(4, cw / 2));
        ctx.fill();
        if (!complete && cw >= 24) {
          ctx.font = `700 10.5px ${font}`;
          ctx.textAlign = "center";
          ctx.fillStyle = a > 0.55 ? "#0d0f18" : "#eef0fa";
          ctx.fillText(fmtNum(n), x0 + 0.75 + cw / 2, y + h / 2 + 0.5);
        }
      });
    }

    // chấm từng sự kiện
    for (const d of dots) {
      const isHot = d.e.key === hot;
      if (isHot) {
        ctx.beginPath();
        ctx.arc(d.x, d.y, 10, 0, 2 * Math.PI);
        ctx.fillStyle = hexA(accent, 0.25);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(d.x, d.y, isHot ? 5.5 : 4, 0, 2 * Math.PI);
      ctx.fillStyle = d.color;
      ctx.fill();
      ctx.lineWidth = isHot ? 2 : 1.2;
      ctx.strokeStyle = isHot ? accent : "#0e1019";
      ctx.stroke();
    }

    // vùng đang kéo để phóng to
    if (drag) {
      const a = Math.min(drag.x0, drag.x1);
      const b = Math.max(drag.x0, drag.x1);
      ctx.fillStyle = hexA(accent, 0.14);
      ctx.fillRect(a, AXIS_H, b - a, H - AXIS_H);
      ctx.strokeStyle = hexA(accent, 0.8);
      ctx.lineWidth = 1;
      ctx.strokeRect(a + 0.5, AXIS_H + 0.5, Math.max(0, b - a - 1), H - AXIS_H - 1);
    }
    // vạch dò theo chuột + nhãn giờ trên trục
    if (mouse) {
      const x = Math.round(mouse.x) + 0.5;
      ctx.strokeStyle = hexA(accent, 0.75);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, AXIS_H);
      ctx.lineTo(x, H);
      ctx.stroke();
      const fine = unit === "hour" || t1 - t0 <= 3 * DAY;
      const label = fmt(T(mouse.x), fine ? { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" } : { day: "2-digit", month: "2-digit", year: "numeric" });
      ctx.font = `700 10.5px ${font}`;
      const tw = ctx.measureText(label).width + 12;
      const lx = Math.min(Math.max(0, x - tw / 2), w - tw);
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.roundRect(lx, 4, tw, AXIS_H - 9, 5);
      ctx.fill();
      ctx.fillStyle = "#1a0d05";
      ctx.textAlign = "center";
      ctx.fillText(label, lx + tw / 2, AXIS_H / 2 - 1);
    }
  }, [w, H, cells, lanes, laneMax, dots, hot, drag, mouse, complete, t0, t1, unit]);

  // chú thích nổi
  const tip: Tip = useMemo(() => {
    if (!mouse || drag || mouse.y < AXIS_H || !w) return null;
    let near: (typeof dots)[number] | null = null;
    let best = 8;
    for (const d of dots) {
      const dist = Math.hypot(d.x - mouse.x, d.y - mouse.y);
      if (dist <= best) [near, best] = [d, dist];
    }
    if (near) {
      const k = lanes.find((l) => l.k === near.e.kind)!;
      const who = near.e.contact ? `${near.e.contact} (${near.e.peer})` : (near.e.title ?? near.e.peer ?? "");
      return {
        x: near.x,
        y: near.y,
        title: fmtFull(new Date(near.e.ts).getTime()),
        rows: [{ color: k.color, text: `${k.label}${near.e.direction === "out" ? " · đi" : near.e.direction === "in" ? " · đến" : ""}${who ? ` — ${who}` : ""}` }],
        foot: near.e.detail ? (near.e.detail.length > 90 ? near.e.detail.slice(0, 89) + "…" : near.e.detail) : "Bấm để nhảy tới dòng trong danh sách",
      };
    }
    const t = t0 + (mouse.x / w) * (t1 - t0);
    const cell = cells.find((c) => t >= c.t0 && t < c.t1);
    if (!cell) return null;
    const rows = lanes.filter((l) => cell.counts[l.k]).map((l) => ({ color: l.color, text: `${l.label}: ${fmtNum(cell.counts[l.k])}` }));
    const span =
      unit === "hour"
        ? fmt(cell.t0, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
        : unit === "month"
          ? fmt(cell.t0, { month: "2-digit", year: "numeric" })
          : fmt(cell.t0, { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" });
    return { x: mouse.x, y: mouse.y, title: `${unit === "week" ? "Tuần từ " : ""}${span}`, rows: rows.length ? rows : [{ color: "transparent", text: "Không có sự kiện" }], foot: "Kéo ngang để phóng to khoảng này" };
  }, [mouse, drag, dots, cells, lanes, unit, t0, t1, w]);

  const pos = (ev: React.PointerEvent) => {
    const r = cv.current!.getBoundingClientRect();
    return { x: Math.min(Math.max(0, ev.clientX - r.left), w), y: ev.clientY - r.top };
  };

  return (
    <div className="fx-tlc">
      <ul className="fx-tlc-lanes" style={{ paddingTop: AXIS_H }} aria-label="Các làn sự kiện">
        {lanes.map((l) => {
          const Icon = l.icon;
          return (
            <li key={l.k} style={{ height: LANE_H }}>
              <span className="fx-tlc-ico" style={{ color: l.color }}>
                <Icon size={13} aria-hidden />
              </span>
              <span className="fx-tlc-name">{l.label}</span>
              <b>{fmtNum(totals[l.k])}</b>
            </li>
          );
        })}
      </ul>
      <div ref={wrap} className="fx-tlc-plot" style={{ height: H }}>
        <canvas
          ref={cv}
          style={{ width: w, height: H }}
          role="img"
          aria-label={`Biểu đồ làn theo kênh từ ${fmtFull(t0)} đến ${fmtFull(t1)} — kéo ngang để phóng to, nhấp đúp để thu nhỏ`}
          onPointerMove={(ev) => {
            const p = pos(ev);
            setMouse(p);
            if (drag) setDrag({ ...drag, x1: p.x });
          }}
          onPointerLeave={() => {
            setMouse(null);
            setDrag(null);
          }}
          onPointerDown={(ev) => {
            const p = pos(ev);
            (ev.target as HTMLElement).setPointerCapture?.(ev.pointerId);
            setDrag({ x0: p.x, x1: p.x });
          }}
          onPointerUp={(ev) => {
            const p = pos(ev);
            const d = drag;
            setDrag(null);
            if (d && Math.abs(p.x - d.x0) > 6) {
              onZoom(new Date(T(Math.min(d.x0, p.x))).toISOString(), new Date(T(Math.max(d.x0, p.x))).toISOString());
              return;
            }
            const hit = dots.find((x) => Math.hypot(x.x - p.x, x.y - p.y) <= 8);
            if (hit) onPick(hit.e);
          }}
          onDoubleClick={onBack}
        />
        {tip && (
          <div className="fx-tlc-tip" style={{ left: Math.min(tip.x + 14, Math.max(0, w - 270)), top: Math.max(AXIS_H, tip.y - 12) }}>
            <b>{tip.title}</b>
            {tip.rows.map((r, i) => (
              <span key={i}>
                <i style={{ background: r.color }} />
                {r.text}
              </span>
            ))}
            {tip.foot && <small>{tip.foot}</small>}
          </div>
        )}
      </div>
    </div>
  );
}
