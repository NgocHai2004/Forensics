"use client";

/**
 * "Lịch sử di chuyển & Tọa độ" (cách trình bày của màn Bản đồ trong Mobile Forensic) vẽ thành LỚP
 * trên bản đồ đường phố của CDS: mốc toạ độ xếp theo thời gian, đánh số, nối tuyến có mũi tên
 * hướng đi + bảng "Mốc tọa độ". Đang chọn = màu accent của giao diện (CSS var, khớp ghim trên bản đồ).
 */
import { useEffect, useMemo, useRef } from "react";
import type { MlMapInstance } from "../../veronica/map/street/StreetMap";

export type MovePt = { id: string; lat: number; lon: number; time: string; source: string; detail: string | null; name: string; device: string };

export const MAX_MARK = 500; // tối đa 500 mốc đánh số (DOM); phần còn lại vẽ chấm + tuyến
export const MV = { line: "#38bdf8", start: "#22c55e", end: "#f4565a", sel: "var(--accent, #38bdf8)", unknown: "#94a3b8" };
const hasTime = (t: string) => /^\d{4}-\d{2}-\d{2}/.test(t);
const esc = (s: string) => String(s || "").replace(/[<>&"]/g, (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[ch] || ch);

/** Mốc có giờ tăng dần (đánh số 1..n), mốc không rõ giờ để cuối (đánh "?"). */
export function useMoves(points: MovePt[], colorOf: (d: string) => string) {
  return useMemo(() => {
    const timed = points.filter((p) => hasTime(p.time)).sort((a, b) => a.time.localeCompare(b.time));
    const list = [...timed, ...points.filter((p) => !hasTime(p.time))];
    const nTimed = timed.length;
    const multi = new Set(points.map((p) => p.device)).size > 1;
    const index = new Map(list.map((p, i) => [p.id, i]));
    const label = (i: number) => (i < nTimed ? String(i + 1) : "?");
    const color = (i: number) => (i >= nTimed ? MV.unknown : i === 0 ? MV.start : i === nTimed - 1 ? MV.end : multi ? colorOf(list[i].device) : MV.line);
    return { list, nTimed, multi, index, label, color };
  }, [points, colorOf]);
}
export type Moves = ReturnType<typeof useMoves>;

/**
 * Thêm source/layer an toàn: ngay sau khi đổi nền (setStyle) style có thể chưa nạp xong và MapLibre ném
 * "Style is not done loading" → chờ "idle" rồi thử lại một lần (bỏ qua nếu lớp đã bị huỷ).
 */
export function addLayersSafe(map: MlMapInstance, add: () => void, cancelled: () => boolean) {
  try {
    add();
  } catch (e) {
    if (!/not done loading/i.test(String(e))) throw e;
    map.once("idle", () => {
      if (cancelled()) return;
      try {
        add();
      } catch (err) {
        console.warn("[fx-map] không vẽ được lớp:", err);
      }
    });
  }
}

type Mark = { el: HTMLDivElement; wrap: HTMLDivElement; i: number };

/** Lớp tuyến + mốc. `styleGen` tăng khi đổi nền (setStyle xoá lớp tự thêm) → vẽ lại. */
export function MovementLayer({ map, styleGen, mv, sel, onSelect, colorOf }: { map: MlMapInstance; styleGen: number; mv: Moves; sel: string | null; onSelect: (id: string | null) => void; colorOf: (d: string) => string }) {
  const marks = useRef(new Map<string, Mark>());
  const popupRef = useRef<{ remove: () => void } | null>(null);
  const onSelectRef = useRef(onSelect);
  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);
  const drawnRef = useRef(0);
  const selRef = useRef(sel);

  useEffect(() => {
    let cancelled = false;
    const reg = marks.current;
    const dom: { remove: () => void }[] = [];
    const ids: string[] = [];
    const { list, nTimed, multi, label, color } = mv;

    void import("maplibre-gl").then(({ Marker, LngLatBounds }) => {
      if (cancelled) return;
      const byDev = new Map<string, [number, number][]>();
      for (const p of list.slice(0, nTimed)) {
        const c = byDev.get(p.device) ?? [];
        c.push([p.lon, p.lat]);
        byDev.set(p.device, c);
      }
      addLayersSafe(
        map,
        () => {
          let k = 0;
          for (const [dev, coords] of byDev) {
            if (coords.length < 2) continue;
            const id = `mv-path-${k++}`;
            if (!ids.includes(id)) ids.push(id);
            map.addSource(id, { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } } });
            map.addLayer({ id, type: "line", source: id, layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": multi ? colorOf(dev) : MV.line, "line-width": 3, "line-opacity": 0.8 } });
          }
          const rest = list.slice(MAX_MARK);
          if (rest.length) {
            if (!ids.includes("mv-rest")) ids.push("mv-rest");
            map.addSource("mv-rest", { type: "geojson", data: { type: "FeatureCollection", features: rest.map((p) => ({ type: "Feature", properties: { id: p.id }, geometry: { type: "Point", coordinates: [p.lon, p.lat] } })) } });
            map.addLayer({ id: "mv-rest", type: "circle", source: "mv-rest", paint: { "circle-radius": 4, "circle-color": MV.line, "circle-stroke-color": "#0b1220", "circle-stroke-width": 1.5 } });
          }
        },
        () => cancelled
      );
      // Mũi tên hướng đi giữa 2 mốc liên tiếp của cùng thiết bị.
      const shown = list.slice(0, MAX_MARK);
      const last = new Map<string, (typeof list)[number]>();
      for (const b of shown.slice(0, Math.min(nTimed, MAX_MARK))) {
        const a = last.get(b.device);
        last.set(b.device, b);
        if (!a || (Math.abs(b.lat - a.lat) < 1e-6 && Math.abs(b.lon - a.lon) < 1e-6)) continue;
        const ang = (-Math.atan2(b.lat - a.lat, (b.lon - a.lon) * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180)) * 180) / Math.PI;
        const wrap = document.createElement("div");
        wrap.className = "fx-mv-arrow-wrap";
        wrap.innerHTML = `<div class="fx-mv-arrow" style="transform:rotate(${ang.toFixed(1)}deg)">&#10148;</div>`;
        dom.push(new Marker({ element: wrap }).setLngLat([(a.lon + b.lon) / 2, (a.lat + b.lat) / 2]).addTo(map));
      }
      shown.forEach((p, i) => {
        const el = document.createElement("div");
        el.className = `fx-mv-pin${i >= nTimed ? " is-unknown" : ""}`;
        el.style.setProperty("--pin", color(i));
        el.textContent = label(i);
        el.title = `${i < nTimed ? `#${i + 1} · ` : ""}${p.time || "Không rõ giờ"} · ${p.source}`;
        const wrap = document.createElement("div");
        wrap.appendChild(el);
        wrap.addEventListener("click", (ev) => {
          ev.stopPropagation();
          onSelectRef.current(p.id);
        });
        reg.set(p.id, { el, wrap, i });
        dom.push(new Marker({ element: wrap }).setLngLat([p.lon, p.lat]).addTo(map));
      });
      if (list.length === 1) map.jumpTo({ center: [list[0].lon, list[0].lat], zoom: 15 });
      else if (list.length > 1) {
        const b = new LngLatBounds();
        for (const p of list) b.extend([p.lon, p.lat]);
        map.fitBounds(b, { padding: 40, maxZoom: 16, duration: 0 });
      }
      drawnRef.current += 1;
      paint(reg, selRef.current);
    });

    const onRest = (e: { features?: { properties?: Record<string, unknown> }[] }) => {
      const id = e.features?.[0]?.properties?.id;
      if (id) onSelectRef.current(String(id));
    };
    const ptr = () => (map.getCanvas().style.cursor = "pointer");
    const unptr = () => (map.getCanvas().style.cursor = "");
    map.on("click", "mv-rest", onRest);
    map.on("mouseenter", "mv-rest", ptr);
    map.on("mouseleave", "mv-rest", unptr);
    return () => {
      cancelled = true;
      map.off("click", "mv-rest", onRest);
      map.off("mouseenter", "mv-rest", ptr);
      map.off("mouseleave", "mv-rest", unptr);
      for (const m of dom) m.remove();
      reg.clear();
      try {
        for (const id of ids) {
          if (map.getLayer(id)) map.removeLayer(id);
          if (map.getSource(id)) map.removeSource(id);
        }
      } catch {
        /* bản đồ đã gỡ */
      }
    };
  }, [map, styleGen, mv, colorOf]);

  // Mốc đang chọn: accent + phóng to + popup; bỏ chọn → xem toàn tuyến.
  useEffect(() => {
    selRef.current = sel;
    paint(marks.current, sel);
    popupRef.current?.remove();
    popupRef.current = null;
    const { list, index, label, multi } = mv;
    if (!sel) {
      if (list.length > 1 && drawnRef.current) {
        let [w, s, e, n] = [180, 90, -180, -90];
        for (const p of list) [w, s, e, n] = [Math.min(w, p.lon), Math.min(s, p.lat), Math.max(e, p.lon), Math.max(n, p.lat)];
        map.fitBounds([[w, s], [e, n]], { padding: 40, maxZoom: 16, duration: 400 });
      }
      return;
    }
    const i = index.get(sel);
    if (i === undefined) return;
    const p = list[i];
    map.flyTo({ center: [p.lon, p.lat], zoom: Math.max(15, map.getZoom()) });
    let cancelled = false;
    void import("maplibre-gl").then(({ Popup }) => {
      if (cancelled) return;
      const l = label(i);
      popupRef.current = new Popup({ maxWidth: "300px", offset: 16, closeOnClick: false, className: "fx-mv-popup" })
        .setLngLat([p.lon, p.lat])
        .setHTML(
          `<div class="fx-mv-pop"><b>${l === "?" ? "" : `#${l} · `}${esc(p.time || "Không rõ giờ")}</b><span>${esc(p.source)}${multi ? ` · ${esc(p.device)}` : ""}</span>${p.detail || p.name ? `<span class="fx-mv-pop-d">${esc(p.detail || p.name)}</span>` : ""}<div class="fx-mv-pop-f"><code>${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}</code><button type="button" data-mv-detail="${esc(p.id)}">Chi tiết →</button></div></div>`
        )
        .addTo(map);
    });
    return () => {
      cancelled = true;
    };
  }, [map, sel, mv]);

  useEffect(() => () => popupRef.current?.remove(), []);
  return null;
}

function paint(reg: Map<string, Mark>, sel: string | null) {
  for (const [id, m] of reg) {
    const on = id === sel;
    m.el.classList.toggle("is-sel", on);
    m.wrap.style.zIndex = on ? "60" : "";
  }
}

/** Danh sách "Mốc tọa độ" (cột phải): mỗi mốc 2 dòng — số + giờ, nguồn/mô tả; toạ độ ở tooltip & popup. */
export function MovementList({ mv, sel, onSelect }: { mv: Moves; sel: string | null; onSelect: (id: string | null) => void }) {
  const rows = useRef(new Map<string, HTMLDivElement>());
  useEffect(() => {
    if (sel) rows.current.get(sel)?.scrollIntoView({ block: "nearest" });
  }, [sel]);
  const { list, multi, label, color } = mv;
  if (!list.length) return <p className="fx-muted fx-loc-empty">Chưa có dữ liệu tọa độ.</p>;
  return (
    <div className="fx-mv-list" role="list">
      {list.map((p, i) => {
        const on = sel === p.id;
        const sub = [multi ? p.device : "", p.source, p.detail || p.name].filter(Boolean).join(" · ");
        return (
          <div
            key={p.id}
            role="listitem"
            ref={(el) => {
              if (el) rows.current.set(p.id, el);
              else rows.current.delete(p.id);
            }}
            className={`fx-mv-row${on ? " is-sel" : ""}`}
            title={`${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}`}
          >
            <button type="button" className="fx-mv-row-main" onClick={() => onSelect(p.id)} aria-pressed={on}>
              <span className="fx-mv-no" style={{ background: on ? MV.sel : color(i) }}>
                {label(i)}
              </span>
              <span className="fx-mv-txt">
                <b>{p.time || "Không rõ giờ"}</b>
                <span className="fx-muted">{sub}</span>
              </span>
            </button>
            <a href={`https://www.google.com/maps?q=${p.lat},${p.lon}`} target="_blank" rel="noreferrer" className="fx-mv-gmap" title="Mở trên Google Maps" aria-label="Mở trên Google Maps">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 3h6v6" /><path d="M10 14 21 3" /><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /></svg>
            </a>
          </div>
        );
      })}
    </div>
  );
}
