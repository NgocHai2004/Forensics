"use client";
import './force-graph.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Graph2D from './graph/Graph2D.jsx';
import DetailPanel, { Avatar, RelationPanel } from './components/DetailPanel.jsx';
import Timeline from './components/Timeline.jsx';
import LineSample from './components/LineSample.jsx';
import {
  assignHierarchy, buildAdjacency, CLUSTER_TYPES, detectCrossLinks, endId, findCoAppearClusters, generateDemo, KINDS, mergePairs,
  neighborhood, normalizeGraph,
} from './graph/data.js';
import Icon, { typeIcon } from './components/Icon.jsx';

const fold = (s) =>
  String(s).normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();

// Lab tra SĐT (sdt_lookup_lab, chạy bằng `npm start` trong thư mục đó)
const LAB_URL = ("" || 'http://127.0.0.1:8765').replace(/\/$/, '');

/** Lấy đồ thị dựng từ log tra SĐT của lab. */
async function fetchLabGraph(days = 30) {
  let res;
  try {
    res = await fetch(`${LAB_URL}/api/graph?days=${days}`);
  } catch {
    throw new Error(`Không kết nối được tới lab tra SĐT (${LAB_URL}). Mở thư mục sdt_lookup_lab, chạy "npm start" rồi bấm lại.`);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? `Lab tra SĐT trả lỗi ${res.status}.`);
  if (!body?.nodes?.length) throw new Error('Lab tra SĐT chưa có kết quả nào trong log. Tra ít nhất một số rồi bấm lại.');
  return { raw: body, name: `Lab tra SĐT · ${body.meta.phones} số · ${body.meta.accounts} tài khoản` };
}

/** Nguồn dữ liệu: ?lab (lab tra SĐT) | ?demo=2000 (giả lập) | ?data=<url API/JSON> | mặc định data/forensic.json (mẫu điều tra thiết bị) */
async function fetchCdsCase(caseId, sources, allCases = true) {
  const url = allCases
    ? '/api/cds/forensic/graph/all'
    : `/api/cds/forensic/cases/${encodeURIComponent(caseId)}/graph/forensic${sources?.length ? `?sources=${encodeURIComponent(sources.join(','))}` : ''}`;
  const res = await fetch(url, { credentials: 'include' });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? `Lỗi tải đồ thị (${res.status})`);
  return { raw: body, name: body?.case?.name || (allCases ? 'Tất cả vụ án' : `Hồ sơ ${caseId}`) };
}

const KIND_COLOR = { direct: '#3d8bff', correlated: '#c084fc', inferred: '#ff5c8a' };
const EMPTY_FILTER = { types: new Set(), rels: new Set(), kinds: new Set(), from: '', to: '', minConf: 0 };

const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
const sameFilter = (a, b) =>
  a.from === b.from && a.to === b.to && a.minConf === b.minConf &&
  sameSet(a.types, b.types) && sameSet(a.rels, b.rels) && sameSet(a.kinds, b.kinds);
const toggled = (set, k) => {
  const s = new Set(set);
  if (s.has(k)) s.delete(k);
  else s.add(k);
  return s;
};
const dayKey = (t) => {
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

export default function CdsForceGraph({ caseId, sources, allOnly = false }) {
  const [dataset, setDataset] = useState(null);
  const [error, setError] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [selectedLink, setSelectedLink] = useState(null);
  const [focusDepth, setFocusDepth] = useState(0);
  const [filter, setFilter] = useState(EMPTY_FILTER); // bộ lọc áp dụng ngay khi thay đổi (không cần nút Áp dụng)
  const draft = filter;
  const setDraft = setFilter;
  const [ecoMode, setEcoMode] = useState(false);
  const [query, setQuery] = useState('');
  const [showLeft, setShowLeft] = useState(false);
  const [showRight, setShowRight] = useState(false);
  const [showTimeline, setShowTimeline] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [showWarnings, setShowWarnings] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [labLoading, setLabLoading] = useState(false);
  const [allCasesPick, setAllCases] = useState(false);
  // allOnly: đang ở "Tất cả dự án" (chưa chọn vụ án) → luôn đồ thị gộp mọi vụ án, ẩn nút chuyển phạm vi.
  const allCases = allOnly || allCasesPick;
  const [leftTab, setLeftTab] = useState('filter');
  const [rightTab, setRightTab] = useState('entity');
  const [entityTab, setEntityTab] = useState('info');
  const [tlMode, setTlMode] = useState('hist');
  const [open, setOpen] = useState({ time: true, conf: true, relDetail: false });
  const graphRef = useRef();
  const fileRef = useRef();

  const applyRaw = useCallback((raw, name) => {
    try {
      const build = (r) => {
        const g = normalizeGraph(r);
        const adjacency = buildAdjacency(g.links);
        for (const n of g.nodes) n.degree = adjacency.get(n.id)?.length ?? 0;
        const head = assignHierarchy(g.nodes, adjacency, g.rootId);
        const nodesById = new Map(g.nodes.map((n) => [n.id, n]));
        detectCrossLinks(g.nodes, adjacency, nodesById);
        return { g, adjacency, head, nodesById };
      };
      let { g, adjacency, head, nodesById } = build(raw);
      // cụm người cùng xuất hiện trên nhiều thiết bị → thêm node "cụm" + liên kết để phân tích, dựng lại đồ thị
      const clusters = findCoAppearClusters(g.nodes, nodesById);
      if (clusters.nodes.length) {
        ({ g, adjacency, head, nodesById } = build({
          ...raw,
          entityTypes: { ...raw.entityTypes, ...CLUSTER_TYPES.entity },
          relationTypes: { ...raw.relationTypes, ...CLUSTER_TYPES.relation },
          nodes: [...(raw.nodes ?? raw.entities ?? []), ...clusters.nodes],
          links: [...(raw.links ?? raw.edges ?? raw.relations ?? []), ...clusters.links],
        }));
      }
      const times = g.links.map((l) => Date.parse(l.ts)).filter(Number.isFinite);
      setDataset({
        ...g, head, adjacency, nodesById, name, key: Date.now(),
        crossNodes: g.nodes.filter((n) => n.cross.length),
        range: times.length ? [dayKey(Math.min(...times)), dayKey(Math.max(...times))] : null,
      });
      setSelectedId(null);
      setSelectedLink(null);
      setFocusDepth(0);
      setDraft(EMPTY_FILTER);
      setFilter(EMPTY_FILTER);
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }, []);

  // đồng hồ trên thanh trên (cập nhật mỗi 20s)
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 20000);
    return () => clearInterval(t);
  }, []);

  const lastSigRef = useRef('');
  const sigOf = (raw, scope) => {
    const ns = Array.isArray(raw?.nodes) ? raw.nodes : [];
    const ls = Array.isArray(raw?.links) ? raw.links : [];
    const nHead = ns.slice(0, 30).map((n) => `${n.id}:${n.label ?? n.name ?? ''}`).join(',');
    return `${scope}|${ns.length}|${ls.length}|${nHead}`;
  };

  const reloadCase = useCallback((silent = false) => {
    if (!caseId && !allCases) return;
    const scope = allCases ? 'ALL' : `${caseId}:${(sources ?? []).join(',')}`;
    fetchCdsCase(caseId, sources, allCases)
      .then(({ raw, name }) => {
        const sig = sigOf(raw, scope);
        if (silent && sig === lastSigRef.current) return;
        lastSigRef.current = sig;
        applyRaw(raw, name);
      })
      .catch((e) => {
        if (!silent) setError(e.message);
      });
  }, [caseId, sources, allCases, applyRaw]);

  useEffect(() => {
    lastSigRef.current = '';
    reloadCase(false);
  }, [reloadCase]);

  // Tự động đồng bộ đồ thị khi có tài liệu/thực thể mới được nạp hoặc xử lý xong
  useEffect(() => {
    const t = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        reloadCase(true);
      }
    }, 8000);
    return () => clearInterval(t);
  }, [reloadCase]);

  const loadLab = useCallback(() => {
    setLabLoading(true);
    fetchLabGraph()
      .then(({ raw, name }) => applyRaw(raw, name))
      .catch((e) => setError(e.message))
      .finally(() => setLabLoading(false));
  }, [applyRaw]);

  const loadFile = useCallback(
    (file) => {
      if (!file) return;
      file
        .text()
        .then((t) => applyRaw(JSON.parse(t), file.name))
        .catch((e) => setError(`Không đọc được file: ${e.message}`));
    },
    [applyRaw],
  );

  // ---------- dữ liệu hiển thị: loại thực thể, loại + kiểu quan hệ, thời gian, độ tin cậy, vùng liên quan ----------
  const allowedRels = useMemo(() => {
    if (!dataset) return null;
    return new Set(
      Object.entries(dataset.relationTypes)
        .filter(([r, t]) => !filter.rels.has(r) && !filter.kinds.has(t.kind))
        .map(([r]) => r),
    );
  }, [dataset, filter.rels, filter.kinds]);

  // chỉ phụ thuộc node đang chọn khi đang xem theo vùng → chọn node ở chế độ "Tất cả" không dựng lại dữ liệu / không khởi động lại bố cục
  const focusCenter = focusDepth > 0 ? (selectedId ?? dataset?.head?.id ?? null) : null;
  const graphData = useMemo(() => {
    if (!dataset) return { nodes: [], links: [] };
    const headId = dataset.head?.id;
    let nodes = dataset.nodes.filter((n) => !filter.types.has(n.type));
    let keep = new Set(nodes.map((n) => n.id));
    const from = filter.from ? Date.parse(`${filter.from}T00:00:00`) : 0;
    const to = filter.to ? Date.parse(`${filter.to}T23:59:59.999`) : 0;
    let links = dataset.links.filter((l) => {
      if (!allowedRels.has(l.relation)) return false;
      if (!keep.has(endId(l.source)) || !keep.has(endId(l.target))) return false;
      const t = Date.parse(l.ts);
      if (from && Number.isFinite(t) && t < from) return false;
      if (to && Number.isFinite(t) && t > to) return false;
      if ((l.confidence ?? 1) < filter.minConf) return false;
      return true;
    });
    if (from || to || filter.minConf > 0) {
      // chỉ giữ đối tượng còn quan hệ sau khi lọc theo thời gian/độ tin cậy (luôn giữ chủ thể đứng đầu)
      const used = new Set([headId]);
      for (const l of links) used.add(endId(l.source)).add(endId(l.target));
      nodes = nodes.filter((n) => used.has(n.id));
      keep = new Set(nodes.map((n) => n.id));
    }
    if (focusCenter && keep.has(focusCenter)) {
      const near = neighborhood(dataset.adjacency, focusCenter, focusDepth, allowedRels);
      nodes = nodes.filter((n) => near.has(n.id));
      links = links.filter((l) => near.has(endId(l.source)) && near.has(endId(l.target)));
    }
    return { nodes, links };
  }, [dataset, allowedRels, filter, focusDepth, focusCenter]);

  // đồ thị vẽ: 1 đường / cặp node (dòng thời gian, số đếm vẫn dùng quan hệ gốc)
  const drawData = useMemo(() => mergePairs(graphData), [graphData]);

  // ---------- highlight: node được chọn + node/link trực tiếp liên quan; hoặc 1 quan hệ đang xem ----------
  const highlight = useMemo(() => {
    if (!dataset) return null;
    if (selectedLink && rightTab === 'relation') {
      return { nodes: new Set([endId(selectedLink.source), endId(selectedLink.target)]), links: new Set([selectedLink]) };
    }
    if (!selectedId) return null;
    const shown = new Set(graphData.links);
    const nodes = new Set([selectedId]);
    const links = new Set();
    for (const { link, otherId } of dataset.adjacency.get(selectedId) ?? []) {
      if (!shown.has(link)) continue;
      nodes.add(otherId);
      links.add(link);
    }
    return { nodes, links };
  }, [selectedId, selectedLink, rightTab, dataset, graphData.links]);

  const select = useCallback((id) => {
    setSelectedId(id);
    if (id) {
      setRightTab('entity');
      setShowRight(true);
    } else {
      setSelectedLink(null);
    }
  }, []);

  const selectAndFocus = useCallback(
    (id) => {
      select(id);
      // đợi graphData (nếu đang ở chế độ vùng) cập nhật rồi mới bay camera
      setTimeout(() => graphRef.current?.focusNode(id), 50);
    },
    [select],
  );

  const onLinkClick = useCallback((l) => {
    setSelectedId(null);
    setSelectedLink(l);
    setRightTab('relation');
    setShowRight(true);
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') {
        select(null);
        setSelectedLink(null);
        setQuery('');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [select]);

  // ---------- tìm kiếm (không phân biệt dấu): tên, mã hồ sơ, số điện thoại ----------
  const searchIndex = useMemo(
    () => (dataset ? dataset.nodes.map((n) => [`${fold(n.name)} ${fold(n.id)} ${fold(n.code ?? '')} ${fold(n.subtitle ?? '')}`, n]) : []),
    [dataset],
  );
  const results = useMemo(() => {
    const q = fold(query.trim());
    if (!q) return [];
    const out = [];
    for (const [key, n] of searchIndex) {
      if (key.includes(q)) {
        out.push(n);
        if (out.length >= 8) break;
      }
    }
    return out;
  }, [query, searchIndex]);

  // ---------- số đếm ----------
  const counts = useMemo(() => {
    const types = {};
    const rels = {};
    const kinds = {};
    for (const n of dataset?.nodes ?? []) types[n.type] = (types[n.type] ?? 0) + 1;
    for (const l of dataset?.links ?? []) {
      rels[l.relation] = (rels[l.relation] ?? 0) + 1;
      const k = dataset.relationTypes[l.relation]?.kind ?? 'direct';
      kinds[k] = (kinds[k] ?? 0) + 1;
    }
    return { types, rels, kinds };
  }, [dataset]);
  const clusterNodes = useMemo(() => dataset?.nodes.filter((n) => n.type === 'cluster' || n.type === 'group') ?? [], [dataset]);

  const selectedNode = selectedId ? dataset?.nodesById.get(selectedId) : null;
  const detailNode = selectedNode ?? dataset?.head ?? null;
  const pickResult = (n) => {
    selectAndFocus(n.id);
    setQuery('');
  };
  const isDefault = sameFilter(draft, EMPTY_FILTER) && sameFilter(filter, EMPTY_FILTER);
  const activeFilters =
    filter.types.size + filter.kinds.size + filter.rels.size + (filter.from || filter.to ? 1 : 0) + (filter.minConf > 0 ? 1 : 0);
  const resetFilter = () => {
    setDraft(EMPTY_FILTER);
    setFilter(EMPTY_FILTER);
  };

  // chọn 1 ngày trên dòng thời gian → lọc ngay theo ngày đó (null = bỏ lọc ngày)
  const pickDay = (day) => {
    const next = { ...filter, from: day ?? '', to: day ?? '' };
    setDraft(next);
    setFilter(next);
  };

  const typeEntries = dataset ? Object.entries(dataset.entityTypes).filter(([k]) => counts.types[k]) : [];
  const allTypesOn = draft.types.size === 0;
  const kindEntries = Object.entries(KINDS).filter(([k]) => counts.kinds[k]);
  const allKindsOn = draft.kinds.size === 0;

  const openLeft = (tab) => {
    setShowLeft(!(showLeft && leftTab === tab));
    setLeftTab(tab);
  };

  return (
    <div className="fg-root">
    <div
      className={dragOver ? 'app vr drag' : 'app vr'}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        loadFile(e.dataTransfer.files?.[0]);
      }}
    >
      {/* ---------- thanh icon bên trái ---------- */}
      <nav className="rail">
        <span className="rail-logo"><Icon name="shield" size={22} /></span>
        <button className={!showLeft && !showTimeline ? 'rail-btn on' : 'rail-btn'} title="Sơ đồ quan hệ" onClick={() => { setShowLeft(false); setShowTimeline(false); graphRef.current?.zoomToFit(); }}><Icon name="graph" /></button>
        <button className={showLeft && leftTab === 'filter' ? 'rail-btn on' : 'rail-btn'} title="Bộ lọc" onClick={() => openLeft('filter')}><Icon name="filter" /></button>
        <button className={showLeft && leftTab === 'cluster' ? 'rail-btn on' : 'rail-btn'} title="Phân cụm & liên kết chéo" onClick={() => openLeft('cluster')}><Icon name="share" /></button>
        <button className={showTimeline ? 'rail-btn on' : 'rail-btn'} title="Dòng thời gian" onClick={() => setShowTimeline((v) => !v)}><Icon name="clock" /></button>
        <button className={showRight ? 'rail-btn on' : 'rail-btn'} title="Chi tiết" onClick={() => setShowRight((v) => !v)}><Icon name="user" /></button>
        <button className="rail-btn" title="Nạp file JSON…" onClick={() => fileRef.current?.click()}><Icon name="upload" /></button>
        <button className="rail-btn" title="Nạp kết quả lab tra SĐT" onClick={loadLab} disabled={labLoading}><Icon name={labLoading ? 'refresh' : 'phone'} /></button>
        <button className={ecoMode ? 'rail-btn on' : 'rail-btn'} title={`Tiết kiệm tài nguyên: ${ecoMode ? 'Bật' : 'Tắt'}`} onClick={() => setEcoMode((v) => !v)}><Icon name="leaf" /></button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            loadFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </nav>

      <div className="main">
        {/* ---------- thanh trên ---------- */}
        <header className="vbar">
          <div className="vbrand"><Icon name="shield" size={16} /> Đồ thị quan hệ</div>
          <div className="vtitle">
            <b>Sơ đồ quan hệ</b>
            {dataset?.caseInfo?.id && <span className="muted">{dataset.caseInfo.id}</span>}
            <span className="muted">{now.toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' })}</span>
            <span className="vclock">{now.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</span>
          </div>
          <div className="vright">
            {!allOnly && <button
              type="button"
              onClick={() => setAllCases((v) => !v)}
              style={{
                padding: '4px 10px', borderRadius: 8, fontSize: 12, fontWeight: 600,
                border: '1px solid rgba(56,189,248,0.45)',
                background: allCases ? 'rgba(14,165,233,0.2)' : 'rgba(255,255,255,0.05)',
                color: allCases ? '#38bdf8' : '#cbd5e1',
              }}
              title="Chuyển giữa đồ thị Tất cả vụ án và Hồ sơ đang chọn"
            >
              {allCases ? 'Tất cả vụ án' : 'Hồ sơ đang chọn'}
            </button>}
            <button className="icon-btn" title={dataset?.warnings.length ? `${dataset.warnings.length} cảnh báo dữ liệu` : 'Không có cảnh báo'} onClick={() => setShowWarnings((v) => !v)}>
              <Icon name="bell" size={18} />
              {dataset?.warnings.length > 0 && <i className="badge-dot">{dataset.warnings.length}</i>}
            </button>
            <button className={showLeft ? 'icon-btn on' : 'icon-btn'} title="Panel trái" onClick={() => setShowLeft((v) => !v)}><Icon name="panelLeft" size={18} /></button>
            <button className={showRight ? 'icon-btn on' : 'icon-btn'} title="Panel phải" onClick={() => setShowRight((v) => !v)}><Icon name="panelRight" size={18} /></button>
            <button className="icon-btn" title="Nạp lại đồ thị vụ án" onClick={() => reloadCase(false)}><Icon name="refresh" size={17} /></button>
            {false && (
              <button className="icon-btn" title="Đóng đồ thị"  style={{ color: '#f87171', fontWeight: 700, fontSize: 18 }}>×</button>
            )}
          </div>
        </header>

        <section className="stage">
          {dataset && (
            <Graph2D
              ref={graphRef}
              graphData={drawData}
              relationTypes={dataset.relationTypes}
              entityTypes={dataset.entityTypes}
              datasetKey={dataset.key}
              selectedId={selectedId}
              highlight={highlight}
              onSelect={select}
              onLinkClick={onLinkClick}
              ecoMode={ecoMode}
            />
          )}

          {/* ---------- panel trái nổi: bộ lọc / phân cụm ---------- */}
          {showLeft && (
            <aside className="panel left">
              <div className="seg-tabs">
                <button className={leftTab === 'filter' ? 'on' : ''} onClick={() => setLeftTab('filter')}><Icon name="filter" size={16} /> Bộ lọc</button>
                <button className={leftTab === 'cluster' ? 'on' : ''} onClick={() => setLeftTab('cluster')}><Icon name="share" size={16} /> Phân cụm</button>
                <button className="close" title="Đóng" onClick={() => setShowLeft(false)}>×</button>
              </div>
          {dataset && leftTab === 'filter' && (
            <>
              <div className="side-body">
                <section className="fgroup">
                  <h3>Loại thực thể ({typeEntries.length})</h3>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={allTypesOn}
                      onChange={() => setDraft((d) => ({ ...d, types: allTypesOn ? new Set(typeEntries.map(([k]) => k)) : new Set() }))}
                    />
                    <span className="grow">Tất cả</span>
                    <span className="count">{dataset.nodes.length}</span>
                  </label>
                  {typeEntries.map(([k, t]) => (
                    <label key={k} className="check-row">
                      <input type="checkbox" checked={!draft.types.has(k)} onChange={() => setDraft((d) => ({ ...d, types: toggled(d.types, k) }))} />
                      <span className="type-ico" style={{ color: t.color, borderColor: t.color }}><Icon name={typeIcon(k)} size={13} /></span>
                      <span className="grow">{t.label}</span>
                      <span className="count">{counts.types[k]}</span>
                    </label>
                  ))}
                </section>

                <section className="fgroup">
                  <h3>Loại quan hệ</h3>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={allKindsOn}
                      onChange={() => setDraft((d) => ({ ...d, kinds: allKindsOn ? new Set(kindEntries.map(([k]) => k)) : new Set() }))}
                    />
                    <span className="grow">Tất cả</span>
                    <span className="count">{dataset.links.length}</span>
                  </label>
                  {kindEntries.map(([k, t]) => (
                    <label key={k} className="check-row">
                      <input type="checkbox" checked={!draft.kinds.has(k)} onChange={() => setDraft((d) => ({ ...d, kinds: toggled(d.kinds, k) }))} />
                      <LineSample color={KIND_COLOR[k]} style={t.style} />
                      <span className="grow">{t.label}</span>
                      <span className="count">{counts.kinds[k]}</span>
                    </label>
                  ))}
                  <button className="collapse" onClick={() => setOpen((o) => ({ ...o, relDetail: !o.relDetail }))}>
                    <Icon name={open.relDetail ? 'chevronDown' : 'chevronRight'} size={14} /> Chi tiết theo loại ({Object.keys(counts.rels).length})
                  </button>
                  {open.relDetail &&
                    Object.entries(dataset.relationTypes)
                      .filter(([r]) => counts.rels[r])
                      .map(([r, t]) => (
                        <label key={r} className="check-row sub">
                          <input type="checkbox" checked={!draft.rels.has(r)} onChange={() => setDraft((d) => ({ ...d, rels: toggled(d.rels, r) }))} />
                          <LineSample color={t.color} style={KINDS[t.kind]?.style ?? 0} width={20} />
                          <span className="grow">{t.label}</span>
                          <span className="count">{counts.rels[r]}</span>
                        </label>
                      ))}
                </section>

                <section className="fgroup">
                  <button className="collapse head" onClick={() => setOpen((o) => ({ ...o, time: !o.time }))}>
                    <Icon name={open.time ? 'chevronDown' : 'chevronRight'} size={14} /> Thời gian
                  </button>
                  {open.time && (
                    <div className="date-range">
                      <input type="date" value={draft.from} min={dataset.range?.[0]} max={draft.to || dataset.range?.[1]} onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))} />
                      <span>–</span>
                      <input type="date" value={draft.to} min={draft.from || dataset.range?.[0]} max={dataset.range?.[1]} onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))} />
                    </div>
                  )}
                </section>

                <section className="fgroup">
                  <button className="collapse head" onClick={() => setOpen((o) => ({ ...o, conf: !o.conf }))}>
                    <Icon name={open.conf ? 'chevronDown' : 'chevronRight'} size={14} /> Độ tin cậy
                    <span className="hint" title="Ẩn các quan hệ có độ tin cậy thấp hơn ngưỡng (quan hệ không ghi độ tin cậy được coi là chắc chắn)"><Icon name="info" size={14} /></span>
                  </button>
                  {open.conf && (
                    <div className="conf-row">
                      <input
                        type="range" min="0" max="1" step="0.05" value={draft.minConf}
                        style={{ '--p': `${draft.minConf * 100}%` }}
                        onChange={(e) => setDraft((d) => ({ ...d, minConf: Number(e.target.value) }))}
                      />
                      <span>≥ {draft.minConf.toFixed(2)}</span>
                    </div>
                  )}
                </section>
              </div>
              <div className="filter-actions">
                <button className="btn" disabled={isDefault} onClick={resetFilter}><Icon name="refresh" size={15} /> Đặt lại</button>
              </div>
            </>
          )}

          {dataset && leftTab === 'cluster' && (
            <div className="side-body">
              <section className="fgroup">
                <h3>Cụm &amp; nhóm ({clusterNodes.length})</h3>
                {clusterNodes.length === 0 && <p className="muted small">Chưa phát hiện cụm nào.</p>}
                <ul className="cross-list">
                  {clusterNodes.map((n) => (
                    <li key={n.id} className={n.id === selectedId ? 'active' : undefined} onClick={() => selectAndFocus(n.id)}>
                      <Avatar node={n} size={26} />
                      <span className="grow two">
                        {n.name}
                        <small className="muted">{n.subtitle ?? `${n.degree} liên kết`}</small>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
              <section className="fgroup">
                <h3>Liên kết chéo ({dataset.crossNodes.length})</h3>
                {dataset.crossNodes.length === 0 && <p className="muted small">Không phát hiện liên kết chéo.</p>}
                <ul className="cross-list">
                  {dataset.crossNodes.map((n) => (
                    <li key={n.id} className={n.id === selectedId ? 'active' : undefined} onClick={() => selectAndFocus(n.id)} title={n.cross.join('\n')}>
                      <Avatar node={n} size={26} />
                      <span className="grow two">
                        {n.name}
                        <small className="muted">{n.cross[0]}</small>
                      </span>
                      <span className="count">{n.cross.length}</span>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          )}
            </aside>
          )}

          {/* ---------- panel phải nổi: chi tiết thực thể / quan hệ ---------- */}
          {showRight && dataset && (
            <aside className="panel right">
              <div className="seg-tabs">
                <button className={rightTab === 'entity' ? 'on' : ''} onClick={() => setRightTab('entity')}>Thực thể</button>
                <button className={rightTab === 'relation' ? 'on' : ''} onClick={() => setRightTab('relation')}>Quan hệ</button>
                <button className="close" title="Đóng" onClick={() => setShowRight(false)}>×</button>
              </div>
          {rightTab === 'entity' &&
            (detailNode ? (
              <DetailPanel
                node={detailNode}
                selected={!!selectedNode}
                tab={entityTab}
                onTab={setEntityTab}
                adjacency={dataset.adjacency}
                nodesById={dataset.nodesById}
                relationTypes={dataset.relationTypes}
                entityTypes={dataset.entityTypes}
                onSelect={selectAndFocus}
                onSelectLink={onLinkClick}
                onClose={() => select(null)}
                onExpand={() => {
                  if (!selectedId) select(detailNode.id);
                  setFocusDepth((d) => Math.min(3, d + 1));
                  setTimeout(() => graphRef.current?.zoomToFit(), 600);
                }}
                onTimeline={() => { setTlMode('detail'); setShowTimeline(true); }}
              />
            ) : (
              <p className="muted pad">Chọn một đối tượng trên đồ thị để xem chi tiết.</p>
            ))}
          {rightTab === 'relation' && dataset && (
            <RelationPanel
              link={selectedLink}
              nodesById={dataset.nodesById}
              relationTypes={dataset.relationTypes}
              onSelect={selectAndFocus}
              onClose={() => setSelectedLink(null)}
            />
          )}
            </aside>
          )}


          {showTimeline && dataset && (
            <div className="tl-drawer">
              <Timeline
              links={graphData.links}
              allLinks={dataset.links}
              relationTypes={dataset.relationTypes}
              nodesById={dataset.nodesById}
              selectedId={selectedId}
              onSelect={selectAndFocus}
              mode={tlMode}
              onMode={setTlMode}
              day={filter.from && filter.from === filter.to ? filter.from : null}
              range={dataset.range}
              onPickDay={pickDay}
              />
            </div>
          )}

          {/* ---------- thanh công cụ (thay rail + vbar bị ẩn trong trang Forensic) ---------- */}
          {dataset && (
            <div className="fx-gbar">
              <form className="fx-gsearch" role="search" onSubmit={(e) => { e.preventDefault(); if (results[0]) pickResult(results[0]); }}>
                <Icon name="search" size={15} />
                <input
                  aria-label="Tìm đối tượng trên đồ thị"
                  placeholder="Tìm người, số điện thoại, thiết bị…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {query && <button type="button" className="fx-gsearch-x" title="Xoá" aria-label="Xoá" onClick={() => setQuery('')}>×</button>}
                {query.trim() && (
                  <ul className="results">
                    {results.length === 0 && <li className="muted small">Không tìm thấy đối tượng phù hợp.</li>}
                    {results.map((n) => (
                      <li key={n.id} onClick={() => pickResult(n)}>
                        <Avatar node={n} size={26} />
                        <span className="grow">{n.name}</span>
                        <span className="muted small">{dataset.entityTypes[n.type]?.label ?? n.code}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </form>
              <button type="button" className={showLeft && leftTab === 'filter' ? 'on' : ''} aria-pressed={showLeft && leftTab === 'filter'} onClick={() => openLeft('filter')}>
                <Icon name="filter" size={15} /> Bộ lọc{activeFilters > 0 && <i className="fx-gbadge">{activeFilters}</i>}
              </button>
              <button type="button" className={showLeft && leftTab === 'cluster' ? 'on' : ''} aria-pressed={showLeft && leftTab === 'cluster'} onClick={() => openLeft('cluster')}>
                <Icon name="share" size={15} /> Phân cụm
              </button>
              <button type="button" className={showTimeline ? 'on' : ''} aria-pressed={showTimeline} onClick={() => setShowTimeline((v) => !v)}>
                <Icon name="clock" size={15} /> Dòng thời gian
              </button>
              <button type="button" className={showRight ? 'on' : ''} aria-pressed={showRight} onClick={() => setShowRight((v) => !v)}>
                <Icon name="user" size={15} /> Chi tiết
              </button>
              {!allOnly && <span className="fx-gseg" role="group" aria-label="Phạm vi đồ thị">
                <button type="button" className={!allCases ? 'on' : ''} aria-pressed={!allCases} onClick={() => setAllCases(false)}>Vụ án này</button>
                <button type="button" className={allCases ? 'on' : ''} aria-pressed={allCases} onClick={() => setAllCases(true)}>Tất cả vụ án</button>
              </span>}
              <span className="fx-gcount">
                <b>{graphData.nodes.length}</b> thực thể · <b>{graphData.links.length}</b> liên kết
                {activeFilters > 0 && <button type="button" className="fx-glink" onClick={resetFilter}>Bỏ lọc</button>}
              </span>
            </div>
          )}

          {dataset && (
            <div className="fx-gzoom" role="group" aria-label="Điều khiển khung nhìn">
              <button type="button" title="Phóng to" aria-label="Phóng to" onClick={() => graphRef.current?.zoomBy(1.4)}><Icon name="plus" size={16} /></button>
              <button type="button" title="Thu nhỏ" aria-label="Thu nhỏ" onClick={() => graphRef.current?.zoomBy(1 / 1.4)}><Icon name="minus" size={16} /></button>
              <button type="button" title="Vừa khung" aria-label="Vừa khung" onClick={() => graphRef.current?.zoomToFit()}><Icon name="fit" size={16} /></button>
              <button type="button" title="Sắp xếp lại (bỏ ghim các nút đã kéo)" aria-label="Sắp xếp lại" onClick={() => graphRef.current?.relayout()}><Icon name="refresh" size={16} /></button>
              <button type="button" className={ecoMode ? 'on' : ''} title={`Tiết kiệm tài nguyên: ${ecoMode ? 'Bật' : 'Tắt'}`} aria-pressed={ecoMode} onClick={() => setEcoMode((v) => !v)}><Icon name="leaf" size={16} /></button>
            </div>
          )}

          {dataset && (
            <details className="fx-glegend2">
              <summary><Icon name="info" size={14} /> Chú giải</summary>
              <h4>Đối tượng</h4>
              <ul>
                <li><span className="fx-gdot" style={{ color: '#ff8a3d' }} /> Gốc đồ thị (vụ án)</li>
                {typeEntries.map(([k, t]) => (
                  <li key={k}>
                    <span className="fx-gdot" style={{ color: t.color }}><Icon name={typeIcon(k)} size={10} /></span>
                    <span className="grow">{t.label}</span>
                    <span className="count">{counts.types[k]}</span>
                  </li>
                ))}
                <li><span className="fx-gdot is-cross" /> Liên kết chéo (viền đỏ đứt)</li>
                <li><span className="fx-gnum">3</span> Số quan hệ · cầu càng to càng nhiều</li>
              </ul>
              <h4>Đường nối</h4>
              <ul>
                {kindEntries.map(([k, t]) => (
                  <li key={k}><LineSample color="#9fb4cf" style={t.style} width={22} /> {t.label}</li>
                ))}
                {Object.entries(dataset.relationTypes)
                  .filter(([r]) => counts.rels[r])
                  .map(([r, t]) => (
                    <li key={r}><LineSample color={t.color} style={KINDS[t.kind]?.style ?? 0} width={22} /> <span className="grow">{t.label}</span><span className="count">{counts.rels[r]}</span></li>
                  ))}
              </ul>
              <p className="fx-ghint">Rê chuột: làm nổi quan hệ · Bấm: xem chi tiết (bấm lại / bấm nền: bỏ chọn) · Kéo nút: ghim chỗ · Cuộn: phóng to · Esc: bỏ chọn</p>
            </details>
          )}

            {showWarnings && (
              <div className="pop warn-pop">
                <div className="pop-title">Cảnh báo dữ liệu</div>
                {dataset?.warnings.length ? (
                  <ul>
                    {dataset.warnings.slice(0, 50).map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted small">Không có cảnh báo.</p>
                )}
              </div>
            )}
            {error && (
              <div className="pop error-pop">
                {error}
                <button className="close" onClick={() => setError(null)}>×</button>
              </div>
            )}
            {!dataset && !error && <div className="loading">Đang tải dữ liệu…</div>}
        </section>

      </div>
    </div>
    </div>
  );
}
