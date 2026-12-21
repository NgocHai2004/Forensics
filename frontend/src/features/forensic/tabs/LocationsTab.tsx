"use client";

/**
 * Bản đồ vị trí của hồ sơ — dùng TRỌN widget bản đồ đường phố của CDS (`StreetMap`: PMTiles tự host,
 * lớp chủ quyền, đổi nền sáng/tối, thanh toạ độ) và vẽ dữ liệu hồ sơ thành lớp phía trên.
 * Hai chế độ dùng CHUNG một bản đồ:
 *   - "Lịch sử di chuyển": mốc theo thời gian, đánh số, nối tuyến (cách trình bày của Mobile Forensic)
 *   - "Đa thiết bị": cụm điểm theo thiết bị, cảnh báo giao nhau ≤ 50m giữa các máy
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { ChevronDown, ChevronRight, Crosshair, MapPin, Moon, Route, Sun, X } from "lucide-react";
import type { MlMapInstance } from "../../veronica/map/street/StreetMap";
import { readMapTheme, writeMapTheme, type MapTheme } from "../../veronica/map/map2d/theme";
import { api } from "../api";
import { useFx } from "../context";
import { ErrorBox } from "../ui";
import { addLayersSafe, MV, MovementLayer, MovementList, useMoves, type MovePt } from "./MovementMap";
import "./locations.css";

const StreetMap = dynamic(() => import("../../veronica/map/street/StreetMap").then((m) => m.StreetMap), {
  ssr: false,
  loading: () => <div className="stmap-note">Đang tải bản đồ đường phố…</div>,
});

type Row = {
  file_id: string;
  art_id: string | null;
  kind: string;
  lat: number;
  lon: number;
  ts: string | null;
  name: string;
  detail: string | null;
  path: string;
  source_id: string;
  origin: string;
  thumb: boolean | null;
  loc1: string;
  loc2: string;
  // chỉ có ở chế độ "Tất cả dự án" (API /locations gộp mọi vụ án)
  source_name?: string | null;
  case_code?: string;
};
type Cat = "photo" | "chat" | "video" | "loc";
type Pt = Row & { id: string; device: string; time: string; cat: Cat; source: string; thumbUrl: string | null };
type Cross = { key: string; lat: number; lon: number; pts: Pt[]; devs: string[]; minTime: string; maxTime: string };

const MAP_COLORS = ["#38bdf8", "#22c55e", "#f59e0b", "#a78bfa", "#2dd4bf", "#818cf8", "#a3e635", "#f472b6"];
const TZ = "Asia/Ho_Chi_Minh";
const F = "/api/cds/forensic";
const HOME = { center: [105.8542, 21.0285] as [number, number], zoom: 11 };
const CROSS = "#f4565a";
const catOf = (kind: string): Cat => (kind === "image" ? "photo" : kind === "video" ? "video" : kind === "message" ? "chat" : "loc");
const CAT_LABEL: Record<Cat, string> = { photo: "Ảnh", chat: "Chat", video: "Video", loc: "Vị trí khác" };
const localTime = (ts: string | null) => (ts ? new Date(ts).toLocaleString("sv-SE", { timeZone: TZ }) : "");
const fix6 = (n: number) => n.toFixed(6);

const haversineM = (lat1: number, lon1: number, lat2: number, lon2: number) => {
  const R = 6371000;
  const r = (v: number) => (v * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
};
const esc = (s: string) => String(s || "").replace(/[<>&"]/g, (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[ch] || ch);
const kindSvg = (cat: Cat, sz = 16) =>
  cat === "photo"
    ? `<svg width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="#fff"><path d="M9 3L7.17 5H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3.17L15 3H9zm3 14.5A4.5 4.5 0 1 1 16.5 13 4.5 4.5 0 0 1 12 17.5z"/></svg>`
    : cat === "video"
      ? `<svg width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="#fff"><path d="M17 10.5V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3.5l5 4v-11l-5 4z"/></svg>`
      : cat === "chat"
        ? `<svg width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="#fff"><path d="M20 2H4a2 2 0 0 0-2 2v18l4-4h14a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2z"/></svg>`
        : `<svg width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="#fff"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5A2.5 2.5 0 1 1 14.5 9 2.5 2.5 0 0 1 12 11.5z"/></svg>`;

export function LocationsTab() {
  const fx = useFx();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // Chế độ "Đa thiết bị" cố định (đã bỏ nút chuyển Di chuyển / Đa thiết bị); nhánh "move" giữ lại để bật lại khi cần.
  const view = "multi" as "move" | "multi";
  const [hidden, setHidden] = useState<Record<string, boolean>>({});
  const [showPath, setShowPath] = useState(true);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [loc1, setLoc1] = useState("");
  const [loc2, setLoc2] = useState("");
  const [openDevs, setOpenDevs] = useState<Record<string, boolean>>({});
  const [openCats, setOpenCats] = useState<Record<string, boolean>>({});
  const [detail, setDetail] = useState<{ pt: Pt; text?: string; loading?: boolean } | null>(null);
  const [crossDetail, setCrossDetail] = useState<Cross | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  // Widget bản đồ CDS
  const [theme, setTheme] = useState<MapTheme>(() => readMapTheme());
  const [map, setMap] = useState<MlMapInstance | null>(null);
  const [styleGen, setStyleGen] = useState(0);
  const [mview, setMview] = useState<{ lng: number; lat: number; zoom: number } | null>(null);
  const [picked, setPicked] = useState<{ lng: number; lat: number } | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const u = new URLSearchParams();
        if (fx.sourceFilter) u.set("sourceId", fx.sourceFilter);
        // Chưa chọn vụ án (Tất cả dự án) → điểm của mọi vụ án được xem.
        const r = await api<{ items: Row[] }>(fx.caseId ? `/cases/${fx.caseId}/locations?${u}` : `/locations?${u}`);
        if (alive) setRows(r.items);
      } catch (e) {
        if (alive) setErr((e as Error).message);
      }
    })();
    return () => {
      alive = false;
    };
  }, [fx.caseId, fx.sourceFilter]);

  // Đổi nền (setStyle) xoá mọi lớp tự thêm → báo các lớp vẽ lại.
  useEffect(() => {
    if (!map) return;
    const bump = () => setStyleGen((g) => g + 1);
    map.on("style.load", bump);
    return () => {
      map.off("style.load", bump);
    };
  }, [map]);

  const srcName = useMemo(() => new Map(fx.sources.map((s) => [s.id, s.name])), [fx.sources]);
  const points = useMemo<Pt[]>(
    () =>
      (rows ?? []).map((r) => {
        const cat = catOf(r.kind);
        return {
          ...r,
          id: r.art_id ? `a${r.art_id}` : r.file_id,
          device: srcName.get(r.source_id) ?? (r.source_name ? (r.case_code ? `${r.case_code} · ${r.source_name}` : r.source_name) : r.source_id.slice(0, 8)),
          time: localTime(r.ts),
          cat,
          source: r.origin,
          thumbUrl: r.thumb && (cat === "photo" || cat === "video") ? `${F}/files/${r.file_id}/media?thumb=1` : null,
        };
      }),
    [rows, srcName]
  );
  const devices = useMemo(() => Array.from(new Set(points.map((p) => p.device))).sort(), [points]);
  const colorOf = useCallback((dev: string) => MAP_COLORS[Math.max(0, devices.indexOf(dev)) % MAP_COLORS.length], [devices]);

  const loc1Options = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of points) if (!hidden[p.device] && p.loc1) m.set(p.loc1, (m.get(p.loc1) || 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [points, hidden]);
  const loc2Options = useMemo(() => {
    if (!loc1) return [];
    const m = new Map<string, number>();
    for (const p of points) if (!hidden[p.device] && p.loc1 === loc1 && p.loc2) m.set(p.loc2, (m.get(p.loc2) || 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [points, hidden, loc1]);

  const filtered = useMemo(
    () =>
      points.filter((p) => {
        if (hidden[p.device]) return false;
        const d = p.time.slice(0, 10);
        if (from && (!d || d < from)) return false;
        if (to && (!d || d > to)) return false;
        if (loc1 && p.loc1 !== loc1) return false;
        if (loc2 && p.loc2 !== loc2) return false;
        return true;
      }),
    [points, hidden, from, to, loc1, loc2]
  );
  const byId = useMemo(() => new Map(filtered.map((p) => [p.id, p])), [filtered]);

  const cross = useMemo<Cross[]>(() => {
    const cl: { lat: number; lon: number; pts: Pt[] }[] = [];
    for (const p of filtered) {
      const c = cl.find((c) => haversineM(c.lat, c.lon, p.lat, p.lon) <= 50);
      if (c) c.pts.push(p);
      else cl.push({ lat: p.lat, lon: p.lon, pts: [p] });
    }
    return cl
      .map((c, i) => {
        const times = c.pts.map((x) => x.time).filter(Boolean).sort();
        return { key: `cross-${i}`, lat: c.lat, lon: c.lon, pts: c.pts, devs: [...new Set(c.pts.map((x) => x.device))], minTime: times[0] || "", maxTime: times[times.length - 1] || "" };
      })
      .filter((c) => c.devs.length >= 2)
      .sort((a, b) => b.pts.length - a.pts.length);
  }, [filtered]);

  const timeline = useMemo(() => [...filtered].sort((a, b) => b.time.localeCompare(a.time)), [filtered]);
  const tree = useMemo(() => {
    const by = new Map<string, Record<Cat, Pt[]>>();
    for (const p of filtered) {
      let c = by.get(p.device);
      if (!c) by.set(p.device, (c = { photo: [], chat: [], video: [], loc: [] }));
      c[p.cat].push(p);
    }
    return [...by.entries()].map(([device, cats]) => ({ device, cats, total: cats.photo.length + cats.chat.length + cats.video.length + cats.loc.length }));
  }, [filtered]);

  const movePts = useMemo<MovePt[]>(() => filtered.map((p) => ({ id: p.id, lat: p.lat, lon: p.lon, time: p.time, source: p.source, detail: p.detail, name: p.name, device: p.device })), [filtered]);
  const mv = useMoves(movePts, colorOf);

  const openDetail = useCallback((pt: Pt) => {
    setCrossDetail(null);
    if (pt.cat === "photo" || pt.cat === "video") return setDetail({ pt });
    setDetail({ pt, loading: true });
    fetch(`${F}/files/${pt.file_id}/content`)
      .then((r) => r.text())
      .then((text) => setDetail({ pt, text }))
      .catch(() => setDetail({ pt, text: pt.detail ?? "" }));
  }, []);
  const flyTo = (lat: number, lon: number, zoom = 16) => map?.flyTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), zoom) });
  const focus = (pt: Pt) => {
    flyTo(pt.lat, pt.lon);
    openDetail(pt);
  };

  // Mở từ Tìm kiếm (?art=<id bản ghi vị trí>): chọn đúng mốc khi dữ liệu đã có — chỉnh state lúc render.
  const wantArt = fx.param("art");
  const [artDone, setArtDone] = useState<string | null>(null);
  if (wantArt && wantArt !== artDone && byId.has(`a${wantArt}`)) {
    setArtDone(wantArt);
    setSel(`a${wantArt}`);
  }

  // "Xem chi tiết →" trong popup (HTML do MapLibre dựng) — bắt ở khung bản đồ.
  useEffect(() => {
    const host = stageRef.current;
    if (!host) return;
    const onClick = (ev: Event) => {
      const t = ev.target as HTMLElement | null;
      const id = t?.closest("[data-mv-detail]")?.getAttribute("data-mv-detail");
      const idx = Number(t?.closest("[data-map-idx]")?.getAttribute("data-map-idx"));
      const pt = id ? byId.get(id) : Number.isInteger(idx) ? filtered[idx] : undefined;
      if (pt) openDetail(pt);
    };
    host.addEventListener("click", onClick);
    return () => host.removeEventListener("click", onClick);
  }, [byId, filtered, openDetail]);

  // Lớp "Đa thiết bị": cụm điểm ≤ 50m, viền đỏ khi nhiều máy cùng có mặt + tuyến nét đứt theo máy.
  useEffect(() => {
    if (view !== "multi" || !map) return;
    let cancelled = false;
    const markers: { remove: () => void }[] = [];
    const ids: string[] = [];
    void import("maplibre-gl").then(({ Marker, Popup, LngLatBounds }) => {
      if (cancelled) return;
      const byDev: Record<string, [number, number][]> = {};
      const clusters: { lat: number; lon: number; pts: Pt[] }[] = [];
      for (const pt of filtered) {
        (byDev[pt.device] ||= []).push([pt.lon, pt.lat]);
        const c = clusters.find((c) => haversineM(c.lat, c.lon, pt.lat, pt.lon) <= 50);
        if (c) c.pts.push(pt);
        else clusters.push({ lat: pt.lat, lon: pt.lon, pts: [pt] });
      }
      if (showPath) {
        addLayersSafe(
          map,
          () => {
            let k = 0;
            for (const [dev, coords] of Object.entries(byDev)) {
              if (coords.length <= 1) continue;
              const id = `fx-path-${k++}`;
              if (!ids.includes(id)) ids.push(id);
              map.addSource(id, { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } } });
              map.addLayer({ id, type: "line", source: id, paint: { "line-color": colorOf(dev), "line-width": 2.5, "line-opacity": 0.75, "line-dasharray": [2, 2] } });
            }
          },
          () => cancelled
        );
      }
      const multiDev = (pts: Pt[]) => new Set(pts.map((p) => p.device)).size >= 2;
      clusters.sort((a, b) => Number(multiDev(a.pts)) - Number(multiDev(b.pts)));
      for (const { pts } of clusters) {
        const first = pts[0];
        const devs = [...new Set(pts.map((p) => p.device))];
        const isCross = devs.length >= 2;
        const col = isCross ? CROSS : colorOf(first.device);
        // MapLibre định vị marker bằng position:absolute + transform trên PHẦN TỬ NGOÀI → chỉ style phần tử
        // con; đặt class (position:relative, animation transform) lên phần tử ngoài sẽ làm icon lệch toạ độ.
        const el = document.createElement("div");
        el.className = `fx-loc-pin${isCross ? " is-cross" : ""}`;
        el.style.setProperty("--pin", col);
        el.innerHTML = `${kindSvg(first.cat, pts.length > 1 ? 17 : 15)}${pts.length > 1 ? `<span class="fx-loc-pin-n">${pts.length}</span>` : ""}`;
        const wrap = document.createElement("div");
        if (isCross) wrap.style.zIndex = "50";
        wrap.appendChild(el);
        const rowsHtml = pts
          .map((p) => {
            const th = p.thumbUrl ? `<img src="${p.thumbUrl}" alt="" onerror="this.remove()" />` : "";
            return `<div class="fx-loc-pop-row" data-map-idx="${filtered.indexOf(p)}">${th}<div><b style="color:${colorOf(p.device)}">${esc(p.device)}</b><span><b>${esc(p.time || "Không rõ giờ")}</b> · ${esc(p.source)}</span><span>${esc(p.detail || p.name)}</span><em>Xem chi tiết →</em></div></div>`;
          })
          .join("");
        const head = pts.length === 1 ? "" : `<div class="fx-loc-pop-h" style="color:${col}">${isCross ? `⚠ Giao nhau đa thiết bị: ${pts.length} bản ghi (${devs.length} thiết bị)` : `${esc(first.device)}: ${pts.length} bản ghi tại đây`}</div>`;
        const popup = new Popup({ maxWidth: "340px", offset: 16, className: "fx-mv-popup" }).setHTML(
          `<div class="fx-loc-pop">${head}<code>${fix6(first.lat)}, ${fix6(first.lon)}</code><div class="fx-loc-pop-list">${rowsHtml}</div></div>`
        );
        markers.push(new Marker({ element: wrap }).setLngLat([first.lon, first.lat]).setPopup(popup).addTo(map));
      }
      if (filtered.length === 1) map.jumpTo({ center: [filtered[0].lon, filtered[0].lat], zoom: 15 });
      else if (filtered.length > 1) {
        const b = new LngLatBounds();
        for (const p of filtered) b.extend([p.lon, p.lat]);
        map.fitBounds(b, { padding: 40, maxZoom: 16, duration: 0 });
      }
    });
    return () => {
      cancelled = true;
      for (const m of markers) m.remove();
      try {
        for (const id of ids) {
          if (map.getLayer(id)) map.removeLayer(id);
          if (map.getSource(id)) map.removeSource(id);
        }
      } catch {
        /* bản đồ đã gỡ */
      }
    };
  }, [view, map, styleGen, filtered, showPath, colorOf]);

  const toggleTheme = () =>
    setTheme((t) => {
      const next: MapTheme = t === "dark" ? "light" : "dark";
      writeMapTheme(next);
      return next;
    });
  const onView = useCallback((v: { lng: number; lat: number; zoom: number }) => setMview(v), []);
  const onPick = useCallback((p: { lng: number; lat: number }) => setPicked(p), []);

  const detailEl = detail && <DetailPanel detail={detail} onClose={() => setDetail(null)} />;

  return (
    <div className="fx-page fx-loc">
      <ErrorBox error={err} />
      <section className="fx-panel fx-panel--flush fx-loc-panel" aria-label="Bản đồ vị trí">
        <div className="fx-loc-bar">
          <h2 className="fx-h3 fx-loc-title">
            <MapPin size={16} aria-hidden />
            Bản đồ vị trí
            <span className="fx-badge">{filtered.length.toLocaleString("vi")}</span>
          </h2>
          {/* Bỏ nút chọn thiết bị ("Tất cả thiết bị") theo yêu cầu 07/12/2026 — bản đồ luôn hiện mọi thiết bị. */}
          <select value={loc1} onChange={(e) => { setLoc1(e.target.value); setLoc2(""); }} className="setting-input" aria-label="Tỉnh / Thành phố">
            <option value="">Mọi tỉnh/thành</option>
            {loc1Options.map(([l, n]) => (
              <option key={l} value={l}>
                {l} ({n})
              </option>
            ))}
          </select>
          {loc1 && loc2Options.length > 0 && (
            <select value={loc2} onChange={(e) => setLoc2(e.target.value)} className="setting-input" aria-label="Quận / Huyện">
              <option value="">Mọi quận/huyện</option>
              {loc2Options.map(([l, n]) => (
                <option key={l} value={l}>
                  {l} ({n})
                </option>
              ))}
            </select>
          )}
          <div className="fx-loc-dates">
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="setting-input" aria-label="Từ ngày" />
            <span aria-hidden>–</span>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="setting-input" aria-label="Đến ngày" />
          </div>
          {(from || to || loc1 || Object.values(hidden).some(Boolean)) && (
            <button
              type="button"
              className="fx-loc-ibtn"
              title="Xoá bộ lọc"
              aria-label="Xoá bộ lọc"
              onClick={() => {
                setFrom("");
                setTo("");
                setLoc1("");
                setLoc2("");
                setHidden({});
              }}
            >
              <X size={15} aria-hidden />
            </button>
          )}
          <div className="fx-loc-bar-end">
            {view === "multi" && (
              <button type="button" className={`fx-loc-ibtn${showPath ? " is-on" : ""}`} onClick={() => setShowPath((v) => !v)} aria-pressed={showPath} title="Nối lộ trình">
                <Route size={15} aria-hidden />
              </button>
            )}
            <button type="button" className="fx-loc-ibtn" onClick={toggleTheme} title={theme === "dark" ? "Chuyển nền sáng" : "Chuyển nền tối"} aria-label="Đổi nền bản đồ">
              {theme === "dark" ? <Sun size={15} aria-hidden /> : <Moon size={15} aria-hidden />}
            </button>
          </div>
        </div>
        {devices.length === 0 && rows && <p className="fx-muted fx-loc-nodata">Chưa có dữ liệu GPS trong hồ sơ này</p>}

        <div className={`fx-loc-body is-${view}`}>
          {view === "multi" && (
            <aside className="fx-loc-side" aria-label="Dữ liệu có GPS">
              <div className="fx-loc-side-h is-cross">
                <span>Giao nhau đa thiết bị</span>
                <span className="fx-badge">{cross.length}</span>
              </div>
              <div className="fx-loc-cross">
                {cross.length === 0 ? (
                  <p className="fx-muted">Không có điểm giao nhau</p>
                ) : (
                  cross.map((c) => (
                    <button key={c.key} type="button" className="fx-loc-item is-cross" onClick={() => { setDetail(null); setCrossDetail(c); flyTo(c.lat, c.lon, 17); }}>
                      <b>{c.devs.join(" ↔ ")}</b>
                      <span className="mono">
                        {c.lat.toFixed(5)}, {c.lon.toFixed(5)} · {c.pts.length} bản ghi
                      </span>
                      {c.minTime && <span className="fx-muted">{c.minTime === c.maxTime ? c.minTime : `${c.minTime} → ${c.maxTime}`}</span>}
                    </button>
                  ))
                )}
              </div>
              <div className="fx-loc-side-h">
                <span>Dữ liệu có GPS</span>
                <span className="fx-badge">{filtered.length}</span>
              </div>
              <div className="fx-loc-tree">
                {tree.length === 0 ? (
                  <p className="fx-muted">{rows ? "Không có dữ liệu GPS" : "Đang tải…"}</p>
                ) : (
                  tree.map((node) => {
                    const devOpen = Boolean(openDevs[node.device]);
                    return (
                      <div key={node.device} className="fx-loc-node">
                        <button type="button" className="fx-loc-node-h" onClick={() => setOpenDevs((m) => ({ ...m, [node.device]: !m[node.device] }))} aria-expanded={devOpen}>
                          {devOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                          <span className="fx-dot" style={{ background: colorOf(node.device) }} />
                          <span className="fx-ellipsis">{node.device}</span>
                          <span className="fx-badge">{node.total}</span>
                        </button>
                        {devOpen &&
                          (Object.keys(CAT_LABEL) as Cat[])
                            .filter((c) => node.cats[c].length > 0)
                            .map((c) => {
                              const k = `${node.device}\n${c}`;
                              const items = node.cats[c];
                              return (
                                <div key={k} className="fx-loc-cat">
                                  <button type="button" className="fx-loc-node-h is-sub" onClick={() => setOpenCats((m) => ({ ...m, [k]: !m[k] }))} aria-expanded={Boolean(openCats[k])}>
                                    {openCats[k] ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                    <span>{CAT_LABEL[c]}</span>
                                    <span className="fx-badge">{items.length}</span>
                                  </button>
                                  {openCats[k] &&
                                    items.slice(0, 200).map((p) => (
                                      <button key={p.id} type="button" className="fx-loc-item" onClick={() => focus(p)}>
                                        <span className="fx-ellipsis">{p.detail || p.name}</span>
                                        <span className="fx-muted">
                                          {p.time || "Không rõ giờ"} · <span className="mono">{p.lat.toFixed(4)}, {p.lon.toFixed(4)}</span>
                                        </span>
                                      </button>
                                    ))}
                                </div>
                              );
                            })}
                      </div>
                    );
                  })
                )}
              </div>
            </aside>
          )}

          <div className="stmap-stage fx-loc-stage" ref={stageRef}>
            <StreetMap theme={theme} syncHash={false} initialView={HOME} onReady={setMap} onView={onView} onPick={onPick} />
            {map && view === "move" && <MovementLayer map={map} styleGen={styleGen} mv={mv} sel={sel} onSelect={setSel} colorOf={colorOf} />}
            <div className="fx-loc-legend" aria-label="Chú giải">
              {view === "move" ? (
                <>
                  <Leg c={MV.start} t="Đầu" />
                  <Leg c={MV.end} t="Cuối" />
                  <Leg c={MV.sel} t="Đang chọn" />
                  <Leg c={MV.unknown} t="Không rõ giờ" />
                </>
              ) : (
                <Leg c={CROSS} t="Giao nhau ≤ 50m" />
              )}
            </div>
            {!rows && !err && <div className="stmap-note">Đang tải dữ liệu tọa độ…</div>}
            {rows && filtered.length === 0 && <div className="stmap-note">Chưa có dữ liệu tọa độ (EXIF ảnh, vị trí thiết bị hoặc tin chia sẻ vị trí).</div>}
            <div className="stmap-status" aria-live="polite">
              {mview ? (
                <>
                  <span>
                    Tâm: <b>{fix6(mview.lat)}</b>, <b>{fix6(mview.lng)}</b>
                  </span>
                  <span>
                    Zoom: <b>{mview.zoom.toFixed(1)}</b>
                  </span>
                </>
              ) : (
                <span>Kéo để di chuyển, cuộn để phóng to</span>
              )}
              {picked ? (
                <span className="stmap-pick">
                  <Crosshair size={13} aria-hidden />
                  Điểm chọn: <b>{fix6(picked.lat)}</b>, <b>{fix6(picked.lng)}</b>
                </span>
              ) : null}
            </div>
            {crossDetail && !detail && (
              <CrossPanel c={crossDetail} colorOf={colorOf} onClose={() => setCrossDetail(null)} onOpen={openDetail} />
            )}
            {detailEl}
          </div>

          <aside className="fx-loc-side is-right" aria-label={view === "move" ? "Mốc tọa độ" : "Lịch sử di chuyển"}>
            <div className="fx-loc-side-h">
              <span>{view === "move" ? "Mốc tọa độ" : "Lịch sử di chuyển"}</span>
              {view === "move" && sel ? (
                <button type="button" className="fx-chip is-btn" onClick={() => setSel(null)}>
                  Xem toàn bộ tuyến
                </button>
              ) : (
                <span className="fx-badge">{(view === "move" ? mv.list.length : timeline.length).toLocaleString("vi")}</span>
              )}
            </div>
            <div className="fx-loc-scroll">
              {view === "move" ? (
                <MovementList mv={mv} sel={sel} onSelect={setSel} />
              ) : timeline.length === 0 ? (
                <p className="fx-muted fx-loc-empty">Chưa có lịch sử tọa độ</p>
              ) : (
                timeline.slice(0, 400).map((p) => (
                  <button key={`tl-${p.id}`} type="button" className="fx-loc-item" onClick={() => focus(p)}>
                    <span className="fx-loc-item-h">
                      <span className="fx-dot" style={{ background: colorOf(p.device) }} />
                      <b>{p.time || "Không rõ giờ"}</b>
                      <span className="fx-muted fx-ellipsis">{p.source}</span>
                    </span>
                    <span className="fx-ellipsis">{p.device}</span>
                    <span className="fx-muted fx-ellipsis">{p.detail || p.name}</span>
                  </button>
                ))
              )}
            </div>
          </aside>
        </div>
      </section>
    </div>
  );
}

function Leg({ c, t }: { c: string; t: string }) {
  return (
    <span className="fx-loc-leg">
      <span className="fx-dot" style={{ background: c }} />
      {t}
    </span>
  );
}

function CrossPanel({ c, colorOf, onClose, onOpen }: { c: Cross; colorOf: (d: string) => string; onClose: () => void; onOpen: (p: Pt) => void }) {
  return (
    <div className="fx-loc-detail is-cross">
      <div className="fx-loc-detail-h">
        <div>
          <b>Giao nhau trong bán kính ≤ 50m</b>
          <span>
            {c.pts.length} bản ghi · {c.devs.length} thiết bị ({c.devs.join(" ↔ ")})
          </span>
          <span className="fx-muted">{c.minTime ? (c.minTime === c.maxTime ? `Thời gian: ${c.minTime}` : `${c.minTime} → ${c.maxTime}`) : "Không rõ thời gian"}</span>
        </div>
        <button type="button" className="fx-loc-x" onClick={onClose} aria-label="Đóng">
          <X size={15} />
        </button>
      </div>
      <div className="fx-loc-detail-b">
        {[...c.pts]
          .sort((a, b) => a.time.localeCompare(b.time))
          .map((p) => (
            <button key={`cd-${p.id}`} type="button" className="fx-loc-item" onClick={() => onOpen(p)}>
              <span className="fx-loc-item-h">
                <span className="fx-dot" style={{ background: colorOf(p.device) }} />
                <b>{p.device}</b>
                <span className="fx-badge">{Math.round(haversineM(c.lat, c.lon, p.lat, p.lon))}m</span>
              </span>
              <span>
                {p.time || "Không rõ giờ"} · <span className="fx-muted">{p.source}</span>
              </span>
              <span className="fx-muted fx-ellipsis">{p.detail || p.name}</span>
            </button>
          ))}
      </div>
    </div>
  );
}

/** Chọn thiết bị hiển thị: một nút gọn + danh sách tick (thay hàng chip gạch ngang). */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- giữ lại để bật lại khi cần
function DevicePicker({ devices, hidden, setHidden, colorOf, count }: { devices: string[]; hidden: Record<string, boolean>; setHidden: (h: Record<string, boolean>) => void; colorOf: (d: string) => string; count: (d: string) => number }) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", off);
    document.addEventListener("keydown", off);
    return () => {
      document.removeEventListener("mousedown", off);
      document.removeEventListener("keydown", off);
    };
  }, [open]);
  const shown = devices.filter((d) => !hidden[d]);
  const label = devices.length === 0 ? "Thiết bị" : shown.length === devices.length ? `Tất cả thiết bị (${devices.length})` : shown.length === 1 ? shown[0] : `${shown.length}/${devices.length} thiết bị`;
  return (
    <div className="fx-loc-dd" ref={boxRef}>
      <button type="button" className="setting-input fx-loc-dd-btn" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((v) => !v)} disabled={devices.length === 0}>
        <span className="fx-loc-dd-dots" aria-hidden>
          {shown.slice(0, 4).map((d) => (
            <span key={d} className="fx-dot" style={{ background: colorOf(d) }} />
          ))}
        </span>
        <span className="fx-ellipsis">{label}</span>
        <ChevronDown size={14} aria-hidden />
      </button>
      {open && (
        <div className="fx-loc-dd-menu" role="listbox" aria-multiselectable="true" aria-label="Thiết bị">
          <button type="button" className="fx-loc-dd-all" onClick={() => setHidden({})} disabled={shown.length === devices.length}>
            Hiện tất cả
          </button>
          {devices.map((d) => (
            <label key={d} className="fx-loc-dd-row">
              <input type="checkbox" checked={!hidden[d]} onChange={() => setHidden({ ...hidden, [d]: !hidden[d] })} />
              <span className="fx-dot" style={{ background: colorOf(d) }} />
              <span className="fx-ellipsis">{d}</span>
              <span className="fx-muted">{count(d).toLocaleString("vi")}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

function DetailPanel({ detail, onClose }: { detail: { pt: Pt; text?: string; loading?: boolean }; onClose: () => void }) {
  const pt = detail.pt;
  const url = `${F}/files/${pt.file_id}/content`;
  const [badUrl, setBadUrl] = useState<string | null>(null);
  const lines = (detail.text || "").split(/\r?\n/).filter((l) => l.trim());
  const mark = pt.time.slice(0, 16);
  const media = pt.cat === "photo" || pt.cat === "video";
  return (
    <div className={`fx-loc-detail${media ? " is-media" : ""}`}>
      <div className="fx-loc-detail-h">
        <div>
          <b className="fx-ellipsis" title={pt.name}>
            {pt.name || pt.source}
          </b>
          <span className="fx-muted fx-ellipsis">
            {pt.time || "Không rõ giờ"} · {pt.device}
          </span>
        </div>
        <div className="fx-loc-detail-act">
          <button type="button" className="fx-loc-x" onClick={onClose} title="Đóng" aria-label="Đóng">
            <X size={15} />
          </button>
        </div>
      </div>
      <div className="fx-loc-detail-meta">
        <span>{pt.source}</span>
        <span className="mono">
          {fix6(pt.lat)}, {fix6(pt.lon)}
        </span>
      </div>
      <div className="fx-loc-detail-b">
        {media && badUrl === url ? (
          <div className="fx-loc-media-off">Không xem trước được tệp.</div>
        ) : pt.cat === "photo" ? (
          <a href={url} target="_blank" rel="noreferrer">
            {/* eslint-disable-next-line @next/next/no-img-element -- ảnh gốc chỉ đọc */}
            <img src={url} alt={pt.name} className="fx-loc-media" onError={() => setBadUrl(url)} />
          </a>
        ) : pt.cat === "video" ? (
          <video src={url} controls className="fx-loc-media" onError={() => setBadUrl(url)} />
        ) : detail.loading ? (
          <p className="fx-muted">Đang tải nội dung…</p>
        ) : lines.length === 0 ? (
          <p className="fx-muted">{pt.detail || "Không có nội dung."}</p>
        ) : (
          lines.map((ln, idx) => {
            const parts = ln.split(" | ");
            const hit = !!mark && ln.includes(mark);
            if (parts.length >= 3) {
              const [t, sender, ...rest] = parts;
              const me = sender.trim() === "Chủ máy";
              return (
                <div key={idx} ref={hit ? (el) => el?.scrollIntoView({ block: "center" }) : undefined} className={`fx-loc-msg${me ? " is-me" : ""}${hit ? " is-hit" : ""}`}>
                  <span className="fx-loc-msg-h">
                    <b>{sender}</b>
                    <span>{t}</span>
                  </span>
                  <span>{rest.join(" | ")}</span>
                </div>
              );
            }
            return (
              <div key={idx} className={`fx-loc-line${hit ? " is-hit" : ""}`}>
                {ln}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
