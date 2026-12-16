import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import ForceGraph2D from 'react-force-graph-2d';
import { forceCollide, forceRadial } from 'd3-force-3d';
import { avatarTile, CROSS_RED, onAvatarLoaded } from './nodeSprite.js';
import { endId, KINDS } from './data.js';

/**
 * Đồ thị quan hệ 2D (canvas), kiểu "bộ não tri thức":
 * node là quả cầu phát sáng (to theo số quan hệ) + vòng hào quang + huy hiệu số quan hệ + nhãn tên trong khung bo tròn,
 * chủ thể ở giữa có quầng sáng cam + vòng sáng; đường nối mảnh theo màu loại quan hệ.
 * Quả cầu được vẽ sẵn 1 lần cho mỗi màu (cache canvas) → mỗi node chỉ 1 drawImage, không dùng shadowBlur.
 * Vòng vẽ tự dừng khi mô phỏng ổn định và không có tương tác → rảnh thì không tốn CPU/GPU.
 */
const RING1 = 270; // bán kính vòng tầng 1 quanh chủ thể
const RING_GAP = 150; // khoảng cách giữa các vòng tầng
const ringR = (level) => (level == null ? RING1 + 3 * RING_GAP : level === 0 ? 0 : RING1 + (level - 1) * RING_GAP);
const BIG_GRAPH = 1500;
const HL = '#ff8a3d'; // quan hệ đang chọn
const LINK_DIM = 'rgba(160, 160, 190, 0.05)';
const DASH = { 1: [5, 3], 2: [1.5, 3] };

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const rgb = (hex) => {
  const h = hex.replace('#', '');
  const v = parseInt(h.length === 3 ? h.replace(/./g, '$&$&') : h.slice(0, 6), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
};
const mix = ([r, g, b], [r2, g2, b2], t) => `rgb(${(r + (r2 - r) * t) | 0},${(g + (g2 - g) * t) | 0},${(b + (b2 - b) * t) | 0})`;
const rgba = ([r, g, b], a) => `rgba(${r},${g},${b},${a})`;

// ---------- quả cầu dựng sẵn theo màu ----------
// sprite S×S: lõi bán kính CORE, vòng hào quang RING × CORE, quầng sáng tới mép
const S = 160;
const CORE = 0.27 * S;
const RING = 1.38;
const orbCache = new Map();
function orbSprite(color) {
  let c = orbCache.get(color);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d');
  const m = S / 2;
  const col = rgb(color);
  let g = ctx.createRadialGradient(m, m, CORE * 0.8, m, m, m);
  g.addColorStop(0, rgba(col, 0.38));
  g.addColorStop(0.45, rgba(col, 0.12));
  g.addColorStop(1, rgba(col, 0));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  ctx.strokeStyle = rgba(col, 0.55);
  ctx.lineWidth = S * 0.012;
  ctx.beginPath();
  ctx.arc(m, m, CORE * RING, 0, Math.PI * 2);
  ctx.stroke();
  // lõi cầu: sáng ở góc trên trái, tối dần ra mép
  g = ctx.createRadialGradient(m - CORE * 0.35, m - CORE * 0.35, CORE * 0.05, m, m, CORE);
  g.addColorStop(0, mix(col, [255, 255, 255], 0.75));
  g.addColorStop(0.35, mix(col, [255, 255, 255], 0.15));
  g.addColorStop(1, mix(col, [0, 0, 0], 0.35));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(m, m, CORE, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath();
  ctx.arc(m - CORE * 0.38, m - CORE * 0.38, CORE * 0.16, 0, Math.PI * 2);
  ctx.fill();
  orbCache.set(color, c);
  return c;
}
let headGlow;
function headGlowSprite() {
  if (headGlow) return headGlow;
  headGlow = document.createElement('canvas');
  headGlow.width = headGlow.height = 256;
  const ctx = headGlow.getContext('2d');
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, 'rgba(255,130,60,0.75)');
  g.addColorStop(0.35, 'rgba(255,110,50,0.35)');
  g.addColorStop(0.7, 'rgba(170,70,140,0.12)');
  g.addColorStop(1, 'rgba(120,60,160,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return headGlow;
}

/**
 * Vị trí khởi đầu kiểu cây toả tròn: duyệt BFS từ chủ thể, mỗi nhánh được 1 góc riêng tỉ lệ số node trong nhánh
 * → các nhánh phủ đều 360° quanh chủ thể thay vì dồn về một phía. Chỉ đặt cho node chưa có vị trí.
 */
function seedRadial(nodes, links, head, force) {
  const adj = new Map(nodes.map((n) => [n.id, []]));
  for (const l of links) {
    const a = endId(l.source), b = endId(l.target);
    adj.get(a)?.push(b);
    adj.get(b)?.push(a);
  }
  const children = new Map();
  const seen = new Set([head.id]);
  let frontier = [head.id];
  while (frontier.length) {
    const next = [];
    for (const id of frontier) {
      const kids = [];
      for (const o of adj.get(id) ?? []) if (!seen.has(o)) { seen.add(o); kids.push(o); next.push(o); }
      children.set(id, kids);
    }
    frontier = next;
  }
  const weight = new Map();
  const w = (id) => {
    if (weight.has(id)) return weight.get(id);
    const v = 1 + (children.get(id) ?? []).reduce((s, c) => s + w(c), 0);
    weight.set(id, v);
    return v;
  };
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const place = (id, a0, a1, depth) => {
    const n = byId.get(id);
    const mid = (a0 + a1) / 2;
    if (n && !n.isHead && (force || n.x === undefined)) {
      const r = ringR(n.level ?? depth);
      n.x = r * Math.cos(mid);
      n.y = r * Math.sin(mid);
    }
    const kids = children.get(id) ?? [];
    const total = kids.reduce((s, c) => s + w(c), 0) || 1;
    let a = a0;
    for (const c of kids) {
      const span = ((a1 - a0) * w(c)) / total;
      place(c, a, a + span, depth + 1);
      a += span;
    }
  };
  place(head.id, -Math.PI / 2, (3 * Math.PI) / 2, 0);
  // node không nối tới chủ thể: rải trên vòng ngoài cùng
  const rest = nodes.filter((n) => !n.isHead && !seen.has(n.id) && (force || n.x === undefined));
  rest.forEach((n, i) => {
    const a = (i / rest.length) * Math.PI * 2;
    n.x = ringR(null) * Math.cos(a);
    n.y = ringR(null) * Math.sin(a);
  });
}

/** Lực ghim: chủ thể luôn ở tâm, các bước mô phỏng sau đó đặt x/y theo fx/fy. */
function pinHeadForce() {
  let nodes = [];
  const f = () => {
    for (const n of nodes) {
      if (n.isHead) {
        n.fx = 0;
        n.fy = 0;
      }
    }
  };
  f.initialize = (ns) => (nodes = ns);
  return f;
}

const Graph2D = forwardRef(function Graph2D(
  { graphData, relationTypes, entityTypes, datasetKey, selectedId, highlight: selHighlight, onSelect, onLinkClick, ecoMode },
  ref,
) {
  const fgRef = useRef();
  const wrapRef = useRef();
  const centerForce = useRef();
  const seededKey = useRef(null);
  // Kích thước thật của khung (null = chưa đo) → canvas chỉ dựng 1 lần đúng cỡ, không nhảy từ 800×600 mặc định.
  const [size, setSize] = useState(null);
  // Khi vào trang: mô phỏng chạy ẩn (canvas trong suốt) cho tới khi gần ổn định, vừa khung tức thì rồi mới hiện
  // → không thấy các node bay tán loạn và không bị camera zoom 2 lần.
  const [readyKey, setReadyKey] = useState(null);
  const ready = readyKey === datasetKey;
  const hasSize = size !== null;

  const hiddenPaused = useRef(false);
  useEffect(() => {
    if (new URLSearchParams(location.search).has('debug')) window.__fg = fgRef.current; // hỗ trợ kiểm thử
    const ro = new ResizeObserver(([e]) => {
      const w = Math.floor(e.contentRect.width), h = Math.floor(e.contentRect.height);
      // Tab bị ẩn (giữ trạng thái khi chuyển tab) → khung 0×0: dừng vẽ cho đỡ tốn CPU; hiện lại thì chạy tiếp, KHÔNG sắp xếp lại.
      const fg = fgRef.current;
      if (w === 0 || h === 0) {
        if (fg && !hiddenPaused.current) { fg.pauseAnimation(); hiddenPaused.current = true; }
        return;
      }
      if (fg && hiddenPaused.current) { fg.resumeAnimation(); hiddenPaused.current = false; }
      setSize((o) => (o && o.w === w && o.h === h ? o : { w, h }));
    });
    ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, []);

  // ảnh avatar tải xong → vẽ lại 1 lần (gộp nhiều ảnh trong 120ms)
  useEffect(() => {
    let t;
    onAvatarLoaded(() => {
      clearTimeout(t);
      t = setTimeout(() => {
        const fg = fgRef.current;
        if (fg) fg.zoom(fg.zoom());
      }, 120);
    });
    return () => clearTimeout(t);
  }, []);

  const maxDegree = useMemo(() => Math.max(1, ...graphData.nodes.map((n) => n.degree ?? 0)), [graphData.nodes]);
  // bán kính lõi: nhiều quan hệ → cầu to; căn bậc hai để node trung tâm không quá khổng lồ
  const radius = useCallback((n) => (n.isHead ? 36 : (n.icon === 'case' && n.level === 1) || n.type === 'subject' ? 26 : n.type === 'device' ? 20 : (n.level ?? 3) <= 3 ? 10 + 4 * Math.sqrt((n.degree ?? 0) / maxDegree) : 6 + 3 * Math.sqrt((n.degree ?? 0) / maxDegree)), [maxDegree]);

  // ---------- lực mô phỏng: chủ thể ghim ở giữa, các node toả ra xung quanh ----------
  useEffect(() => {
    const fg = fgRef.current;
    if (!fg) return;
    if (centerForce.current === undefined) centerForce.current = fg.d3Force('center');
    const n = graphData.nodes.length;
    const hasHead = graphData.nodes.some((nd) => nd.isHead);
    for (const nd of graphData.nodes) {
      if (nd.isHead) {
        nd.__userPinned = true;
        nd.fx = 0;
        nd.fy = 0;
      }
    }
    fg.d3Force('center', hasHead ? null : centerForce.current);
    const headNode = graphData.nodes.find((nd) => nd.isHead);
    // bộ dữ liệu mới → rải lại toàn bộ theo cây toả tròn; lọc/đổi vùng → chỉ đặt node mới xuất hiện.
    // Đặt trong initialize của 1 lực để thao tác đúng mảng node của simulation.
    if (headNode) {
      const full = seededKey.current !== datasetKey;
      seededKey.current = datasetKey;
      const seed = () => {};
      seed.initialize = (ns) => {
        const h = ns.find((nd) => nd.isHead);
        if (h) seedRadial(ns, graphData.links, h, full);
      };
      fg.d3Force('seed', seed);
    }
    fg.d3Force('link')
      ?.distance((l) => (l.source.isHead || l.target.isHead ? RING1 : 55 + 70 * (1 - (l.strength ?? 0.6))))
      .strength((l) => 0.04 + 0.16 * (l.strength ?? 0.6)); // liên kết mềm → các nhánh không kéo dồn về 1 phía
    // đẩy nhau mạnh, tầm xa → các nhánh toả đều quanh vòng tròn
    fg.d3Force('charge')?.strength(n > BIG_GRAPH ? -90 : -700).distanceMax(n > BIG_GRAPH ? 500 : 2000);
    fg.d3Force('collide', forceCollide((nd) => radius(nd) * RING + 14).iterations(n > BIG_GRAPH ? 1 : 2));
    // bố cục toả tròn: mỗi tầng quan hệ nằm trên 1 vòng quanh chủ thể (chủ thể luôn ở tâm)
    fg.d3Force('radial', hasHead ? forceRadial((nd) => ringR(nd.level), 0, 0).strength(0.5) : null);
    // ghim chủ thể ở tâm mỗi bước (lấy đúng mảng node của simulation qua initialize)
    fg.d3Force('pinHead', hasHead ? pinHeadForce() : null);
    fg.d3ReheatSimulation();
    // canvas chỉ dựng sau khi đo được khung (size) → cấu hình lực lại khi nó vừa xuất hiện
  }, [graphData, radius, datasetKey, hasSize]);

  // rê chuột lên 1 node (khi chưa chọn gì) → làm nổi node đó + các node/quan hệ nối trực tiếp
  const [hoverId, setHoverId] = useState(null);
  const hoverHl = useMemo(() => {
    if (!hoverId || selHighlight) return null;
    const nodes = new Set([hoverId]);
    const links = new Set();
    for (const l of graphData.links) {
      const a = endId(l.source), b = endId(l.target);
      if (a !== hoverId && b !== hoverId) continue;
      nodes.add(a).add(b);
      links.add(l);
    }
    return { nodes, links };
  }, [hoverId, selHighlight, graphData.links]);
  const highlight = selHighlight ?? hoverHl;
  // đường gộp sáng khi chính nó hoặc 1 quan hệ gốc bên trong được làm nổi
  const hlHas = useCallback((l) => !!highlight && (highlight.links.has(l) || !!l.parts?.some((p) => highlight.links.has(p))), [highlight]);

  // ---------- vẽ node ----------
  const manyNodes = graphData.nodes.length > 400;
  const nodeCanvasObject = useCallback(
    (node, ctx, k) => {
      const r = radius(node);
      const color = node.isHead ? '#ff8a3d' : entityTypes[node.type]?.color ?? '#94a3b8';
      const col = rgb(color);
      const inHl = !highlight || highlight.nodes.has(node.id);
      const sel = node.id === selectedId;
      ctx.globalAlpha = inHl ? 1 : 0.18;

      if (node.isHead) {
        const gr = r * 5;
        ctx.drawImage(headGlowSprite(), node.x - gr, node.y - gr, gr * 2, gr * 2);
      } else {
        // quả cầu (kèm quầng + vòng hào quang)
        const half = (r * S) / 2 / CORE;
        ctx.drawImage(orbSprite(color), node.x - half, node.y - half, half * 2, half * 2);
      }
      // avatar thay lõi cầu khi phóng đủ lớn (chủ thể luôn hiện avatar)
      if (node.isHead || (!ecoMode && r * k >= 8)) {
        ctx.drawImage(avatarTile(node), node.x - r, node.y - r, r * 2, r * 2);
        ctx.lineWidth = 1.5 / k;
        ctx.strokeStyle = rgba(col, 0.9);
        ctx.beginPath();
        ctx.arc(node.x, node.y, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (node.isHead || sel) {
        // vòng sáng trắng hở 1 đoạn (xoay liên tục quanh Vụ án)
        const rot = node.isHead && !ecoMode ? performance.now() * 0.0022 : 0;
        ctx.strokeStyle = 'rgba(255,255,255,0.92)';
        ctx.lineWidth = (node.isHead ? 2.6 : 2) / k;
        ctx.beginPath();
        ctx.arc(node.x, node.y, r * 1.45, rot - 0.25 * Math.PI, rot + 1.45 * Math.PI);
        ctx.stroke();
      }
      if (node.cross?.length && !node.isHead) {
        ctx.strokeStyle = CROSS_RED;
        ctx.lineWidth = 1.2 / k;
        ctx.setLineDash([3 / k, 2.5 / k]);
        ctx.beginPath();
        ctx.arc(node.x, node.y, r * 1.62, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // huy hiệu số quan hệ ở góc trên phải vòng hào quang
      const deg = node.degree ?? 0;
      if (deg >= 2 && r * k >= 6) {
        const br = Math.max(7 / k, r * 0.42);
        const bx = node.x + r * RING * 0.72;
        const by = node.y - r * RING * 0.72;
        ctx.fillStyle = mix(col, [0, 0, 0], 0.1);
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = br * 0.16;
        ctx.strokeStyle = 'rgba(10,10,16,0.85)';
        ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.font = `800 ${br * 1.1}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(deg), bx, by + br * 0.05);
      }

      // nhãn trong khung bo tròn, màu theo loại; node nhỏ chỉ hiện khi phóng to
      if (node.isHead || sel || (highlight && inHl) || (inHl && (r >= 13 || k >= (manyNodes ? 2 : 1.5)))) {
        const fs = Math.min(15, Math.max(9.5, (6 + r * 0.55) * k)) / k; // cỡ chữ trên màn hình 9.5–15px
        ctx.font = `700 ${fs}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
        const name = node.name.length > 28 ? `${node.name.slice(0, 27)}…` : node.name;
        const w = ctx.measureText(name).width + fs * 0.9;
        const h = fs * 1.45;
        const y = node.y + r * RING + fs * 0.35;
        ctx.beginPath();
        ctx.roundRect(node.x - w / 2, y, w, h, h / 2);
        ctx.fillStyle = 'rgba(12,12,20,0.72)';
        ctx.fill();
        ctx.lineWidth = Math.max(0.8 / k, fs * 0.06);
        ctx.strokeStyle = rgba(col, 0.45);
        ctx.stroke();
        ctx.fillStyle = mix(col, [255, 255, 255], 0.25);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(name, node.x, y + h / 2 + fs * 0.04);
      }
      ctx.globalAlpha = 1;
    },
    [radius, entityTypes, highlight, selectedId, ecoMode, manyNodes],
  );
  const nodePointerAreaPaint = useCallback(
    (node, color, ctx) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(node.x, node.y, radius(node) * 1.2 + 2, 0, Math.PI * 2);
      ctx.fill();
    },
    [radius],
  );

  // ---------- đường nối: mảnh, màu loại quan hệ, trong mờ ----------
  const linkColor = useCallback(
    (l) => (!highlight ? `${relationTypes[l.relation]?.color ?? '#a0a0c0'}77` : hlHas(l) ? HL : LINK_DIM),
    [highlight, hlHas, relationTypes],
  );
  // đường gộp nhiều loại quan hệ dày hơn một chút
  const linkWidth = useCallback((l) => (hlHas(l) ? 2.4 : 0.9 + 0.45 * ((l.parts?.length ?? 1) - 1)), [hlHas]);
  // đường cong mềm: mọi quan hệ uốn nhẹ, cặp có nhiều quan hệ uốn mạnh hơn để không chồng nhau
  const linkCurve = useCallback(() => 0.18, []); // mỗi cặp node chỉ còn 1 đường (mergePairs) → cùng 1 độ cong
  const linkLineDash = useCallback((l) => DASH[KINDS[relationTypes[l.relation]?.kind]?.style] ?? null, [relationTypes]);

  const nodeLabel = useCallback(
    (n) => `<div class="tt"><b>${escapeHtml(n.name)}</b><span>${escapeHtml(n.code ?? '')} · ${escapeHtml(entityTypes[n.type]?.label ?? n.type)} · ${n.degree ?? 0} quan hệ</span></div>`,
    [entityTypes],
  );
  const linkLabel = useCallback(
    (l) => `<div class="tt"><b>${escapeHtml(l.label)}</b><span>${escapeHtml(l.source.name ?? endId(l.source))} → ${escapeHtml(l.target.name ?? endId(l.target))}</span></div>`,
    [],
  );

  // vừa khung với chủ thể ở chính giữa: lấy khoảng cách xa nhất từ chủ thể tới các node
  const fitHead = useCallback(
    (ms = 600) => {
      const fg = fgRef.current;
      const head = graphData.nodes.find((nd) => nd.isHead);
      if (!fg || !size) return;
      if (!head || head.x === undefined) return fg.zoomToFit(ms, 60);
      let dx = 1, dy = 1;
      for (const nd of graphData.nodes) {
        if (nd.x === undefined) continue;
        const pad = radius(nd) * RING + 24; // chừa chỗ cho vòng hào quang + nhãn
        dx = Math.max(dx, Math.abs(nd.x - head.x) + pad);
        dy = Math.max(dy, Math.abs(nd.y - head.y) + pad + 14);
      }
      fg.centerAt(head.x, head.y, ms);
      fg.zoom(Math.min(size.w / 2 / dx, size.h / 2 / dy, 2.5), ms);
    },
    [graphData.nodes, radius, size],
  );

  // ---------- tương tác ----------
  const focusNode = useCallback(
    (nodeOrId, ms = 700) => {
      const fg = fgRef.current;
      touched.current = true;
      const node = typeof nodeOrId === 'object' ? nodeOrId : graphData.nodes.find((n) => n.id === nodeOrId);
      if (!fg || !node || node.x === undefined) return;
      fg.centerAt(node.x, node.y, ms);
      fg.zoom(Math.max(fg.zoom(), 1.8), ms);
    },
    [graphData],
  );

  useImperativeHandle(
    ref,
    () => ({
      focusNode,
      zoomToFit: () => fitHead(),
      zoomBy: (f) => {
        const fg = fgRef.current;
        touched.current = true;
        if (fg) fg.zoom(fg.zoom() * f, 250);
      },
      // bỏ ghim các node đã kéo tay rồi cho mô phỏng xếp lại, xong thì vừa khung
      relayout: () => {
        const fg = fgRef.current;
        if (!fg) return;
        for (const nd of graphData.nodes) {
          if (nd.isHead) continue;
          nd.__userPinned = false;
          if (!nd.__pinCount) nd.fx = nd.fy = undefined;
        }
        fg.d3ReheatSimulation();
        setTimeout(() => fitHead(500), 2500);
      },
    }),
    [focusNode, fitHead, graphData],
  );

  // ghim tạm thời: node đang hover / đang chọn đứng yên, không bị lực mô phỏng đẩy đi
  const pin = useCallback((node) => {
    if (!node) return;
    node.__pinCount = (node.__pinCount ?? 0) + 1;
    if (node.__pinCount === 1 && !node.__userPinned && node.x !== undefined) {
      node.fx = node.x;
      node.fy = node.y;
    }
  }, []);
  const unpin = useCallback((node) => {
    if (!node || !node.__pinCount) return;
    if (--node.__pinCount === 0 && !node.__userPinned) node.fx = node.fy = undefined;
  }, []);

  const hoverRef = useRef(null);
  const onNodeHover = useCallback(
    (node) => {
      if (hoverRef.current === node) return;
      unpin(hoverRef.current);
      pin(node);
      hoverRef.current = node;
      setHoverId(node ? node.id : null);
      if (wrapRef.current) wrapRef.current.style.cursor = node ? 'pointer' : 'grab';
    },
    [pin, unpin],
  );

  const selectedNodeRef = useRef(null);
  useEffect(() => {
    const node = selectedId ? graphData.nodes.find((n) => n.id === selectedId) : null;
    if (selectedNodeRef.current !== node) {
      unpin(selectedNodeRef.current);
      pin(node);
      selectedNodeRef.current = node;
    }
  }, [selectedId, graphData, pin, unpin]);

  const onNodeClick = useCallback(
    (node) => {
      if (node.id === selectedId) return onSelect(null);
      onSelect(node.id);
      fgRef.current?.centerAt(node.x, node.y, 500);
    },
    [onSelect, selectedId],
  );
  const onNodeDragEnd = useCallback((node) => {
    node.__userPinned = true; // cố định sau khi kéo để người dùng tự sắp xếp
    node.fx = node.x;
    node.fy = node.y;
  }, []);

  // Hiện đồ thị sau ~REVEAL bước mô phỏng (bố cục đã gần ổn định): vừa khung TỨC THÌ (0ms) rồi mới hiện.
  // Khi mô phỏng dừng hẳn chỉ chỉnh khung nhẹ nếu cần. Mỗi bộ dữ liệu 1 lần.
  const REVEAL = 4;
  const fitted = useRef({ key: null, shown: null, ticks: 0 });
  const touched = useRef(false);
  useEffect(() => {
    fitted.current.ticks = 0;
    touched.current = false;
  }, [datasetKey]);
  const reveal = useCallback(() => {
    const f = fitted.current;
    if (f.shown === datasetKey) return;
    f.shown = datasetKey;
    if (!touched.current) fitHead(0); // đã tìm / bấm trong lúc sắp xếp → giữ nguyên khung nhìn người dùng chọn
    setReadyKey(datasetKey);
  }, [datasetKey, fitHead]);
  const onEngineTick = useCallback(() => {
    if (++fitted.current.ticks >= REVEAL) reveal();
  }, [REVEAL, reveal]);
  const onEngineStop = useCallback(() => {
    const f = fitted.current;
    if (f.shown !== datasetKey) return reveal();
    if (f.key !== datasetKey) {
      f.key = datasetKey;
      if (!touched.current) fitHead(400);
    }
  }, [datasetKey, fitHead, reveal]);

  // khung chứa đổi kích thước (sau khi đã hiện) → vừa khung lại để không bị cắt mép
  useEffect(() => {
    if (fitted.current.shown == null) return;
    const t = setTimeout(() => fitHead(300), 150);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size]);

  const n = graphData.nodes.length;
  return (
    <div
      ref={wrapRef}
      className={`graph-wrap ${ready ? 'is-ready' : 'is-settling'}`}
      onPointerDown={() => (touched.current = true)}
      onWheel={() => (touched.current = true)}
    >
      {!ready && graphData.nodes.length > 0 && <div className="loading graph-settling">Đang sắp xếp đồ thị…</div>}
      {size && <ForceGraph2D
        ref={fgRef}
        width={size.w}
        height={size.h}
        graphData={graphData}
        backgroundColor="rgba(0,0,0,0)"
        autoPauseRedraw={ecoMode}
        nodeId="id"
        nodeCanvasObject={nodeCanvasObject}
        nodePointerAreaPaint={nodePointerAreaPaint}
        nodeLabel={nodeLabel}
        linkLabel={linkLabel}
        linkColor={linkColor}
        linkWidth={linkWidth}
        linkLineDash={linkLineDash}
        linkCurvature={linkCurve}
        linkHoverPrecision={6}
        minZoom={0.1}
        maxZoom={6}
        warmupTicks={n > BIG_GRAPH ? 100 : 140}
        cooldownTicks={n > BIG_GRAPH ? 25 : 40}
        cooldownTime={1500}
        d3AlphaDecay={0.065}
        d3VelocityDecay={0.48}
        onNodeHover={onNodeHover}
        onNodeClick={onNodeClick}
        onNodeDragEnd={onNodeDragEnd}
        onBackgroundClick={() => onSelect(null)}
        onLinkClick={onLinkClick}
        onEngineTick={onEngineTick}
        onEngineStop={onEngineStop}
      />}
    </div>
  );
});

export default memo(Graph2D);
