import './force-graph.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Graph2D from './graph/Graph2D.jsx';
import DetailPanel, { Avatar, RelationPanel } from './components/DetailPanel.jsx';
import Timeline from './components/Timeline.jsx';
import LineSample from './components/LineSample.jsx';
import {
  assignHierarchy, buildAdjacency, CLUSTER_TYPES, detectCrossLinks, endId, findCoAppearClusters, generateDemo, KINDS,
  neighborhood, normalizeGraph,
} from './graph/data.js';
import Icon, { typeIcon } from './components/Icon.jsx';

const fold = (s) =>
  String(s).normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();

// Lab tra SĐT (sdt_lookup_lab, chạy bằng `npm start` trong thư mục đó)
const LAB_URL = (import.meta.env.VITE_LAB_URL || 'http://127.0.0.1:8765').replace(/\/$/, '');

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
async function fetchForensicCase(caseName, lang = 'vi') {
  const res = await fetch(`/api/graph/forensic?case=${encodeURIComponent(caseName)}&lang=${encodeURIComponent(lang)}`);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.detail ?? `Lỗi tải đồ thị (${res.status})`);
  return { raw: body, name: `Hồ sơ ${caseName}` };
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

export default function ForensicForceGraph({ caseName, lang = 'vi', onClose }) {
  const en = lang === 'en';
  const L = (vi, enStr) => (en ? enStr : vi);
  const [dataset, setDataset] = useState(null);
  const [error, setError] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [selectedLink, setSelectedLink] = useState(null);
  const [focusDepth, setFocusDepth] = useState(0);
  const [draft, setDraft] = useState(EMPTY_FILTER); // bộ lọc đang chỉnh (chưa áp dụng)
  const [filter, setFilter] = useState(EMPTY_FILTER); // bộ lọc đang áp dụng
  const [ecoMode, setEcoMode] = useState(false);
  const [query, setQuery] = useState('');
  const [showLeft, setShowLeft] = useState(false);
  const [showRight, setShowRight] = useState(false);
  const [showTimeline, setShowTimeline] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [showWarnings, setShowWarnings] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [labLoading, setLabLoading] = useState(false);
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

  const reloadCase = useCallback(() => {
    if (!caseName) return;
    fetchForensicCase(caseName, lang)
      .then(({ raw, name }) => applyRaw(raw, name))
      .catch((e) => setError(e.message));
  }, [caseName, lang, applyRaw]);

  useEffect(() => {
    reloadCase();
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
  const dirty = !sameFilter(draft, filter);
  const isDefault = sameFilter(draft, EMPTY_FILTER) && sameFilter(filter, EMPTY_FILTER);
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
        <button className={!showLeft && !showTimeline ? 'rail-btn on' : 'rail-btn'} title={L("Sơ đồ quan hệ", "Relationship Graph")} onClick={() => { setShowLeft(false); setShowTimeline(false); graphRef.current?.zoomToFit(); }}><Icon name="graph" /></button>
        <button className={showLeft && leftTab === 'filter' ? 'rail-btn on' : 'rail-btn'} title={L("Bộ lọc", "Filters")} onClick={() => openLeft('filter')}><Icon name="filter" /></button>
        <button className={showLeft && leftTab === 'cluster' ? 'rail-btn on' : 'rail-btn'} title={L("Phân cụm & liên kết chéo", "Clusters & Cross-Links")} onClick={() => openLeft('cluster')}><Icon name="share" /></button>
        <button className={showTimeline ? 'rail-btn on' : 'rail-btn'} title={L("Dòng thời gian", "Timeline")} onClick={() => setShowTimeline((v) => !v)}><Icon name="clock" /></button>
        <button className={showRight ? 'rail-btn on' : 'rail-btn'} title={L("Chi tiết", "Details")} onClick={() => setShowRight((v) => !v)}><Icon name="user" /></button>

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
          <div className="vbrand"><Icon name="shield" size={16} /> {L("Đồ thị quan hệ", "Relationship Graph")}</div>
          <div className="vtitle">
            <b>{L("Sơ đồ quan hệ", "Relationship Graph")}</b>
            {dataset?.caseInfo?.id && <span className="muted">{dataset.caseInfo.id}</span>}
            <span className="muted">{now.toLocaleDateString(en ? 'en-US' : 'vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' })}</span>
            <span className="vclock">{now.toLocaleTimeString(en ? 'en-US' : 'vi-VN', { hour: '2-digit', minute: '2-digit' })}</span>
          </div>
          <div className="vright">
            <button className="icon-btn" title={dataset?.warnings.length ? `${dataset.warnings.length} cảnh báo dữ liệu` : 'Không có cảnh báo'} onClick={() => setShowWarnings((v) => !v)}>
              <Icon name="bell" size={18} />
              {dataset?.warnings.length > 0 && <i className="badge-dot">{dataset.warnings.length}</i>}
            </button>
            <button className={showLeft ? 'icon-btn on' : 'icon-btn'} title={L("Panel trái", "Left panel")} onClick={() => setShowLeft((v) => !v)}><Icon name="panelLeft" size={18} /></button>
            <button className={showRight ? 'icon-btn on' : 'icon-btn'} title={L("Panel phải", "Right panel")} onClick={() => setShowRight((v) => !v)}><Icon name="panelRight" size={18} /></button>
            <button className="icon-btn" title={L("Nạp lại đồ thị vụ án", "Reload case graph")} onClick={reloadCase}><Icon name="refresh" size={17} /></button>
            {onClose && (
              <button className="icon-btn" title={L("Đóng đồ thị", "Close graph")} onClick={onClose} style={{ color: '#f87171', fontWeight: 700, fontSize: 18 }}>×</button>
            )}
          </div>
        </header>

        <section className="stage">
          {dataset && (
            <Graph2D
              ref={graphRef}
              graphData={graphData}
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
                <button className="close" title={L("Đóng", "Close")} onClick={() => setShowLeft(false)}>×</button>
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
                  <h3>{L("Loại quan hệ", "Relation Types")}</h3>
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
                <button className="btn" disabled={isDefault} onClick={resetFilter}><Icon name="refresh" size={15} /> {L("Đặt lại", "Reset")}</button>
                <button className="btn primary" disabled={!dirty} onClick={() => setFilter(draft)}><Icon name="filter" size={15} /> {L("Áp dụng", "Apply")}</button>
              </div>
            </>
          )}

          {dataset && leftTab === 'cluster' && (
            <div className="side-body">
              <section className="fgroup">
                <h3>{L("Cụm & nhóm", "Clusters & Groups")} ({clusterNodes.length})</h3>
                {clusterNodes.length === 0 && <p className="muted small">{L("Chưa phát hiện cụm nào.", "No clusters detected.")}</p>}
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
                <h3>{L("Liên kết chéo", "Cross-Links")} ({dataset.crossNodes.length})</h3>
                {dataset.crossNodes.length === 0 && <p className="muted small">{L("Không phát hiện liên kết chéo.", "No cross-links detected.")}</p>}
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
                <button className={rightTab === 'entity' ? 'on' : ''} onClick={() => setRightTab('entity')}>{L("Thực thể", "Entity")}</button>
                <button className={rightTab === 'relation' ? 'on' : ''} onClick={() => setRightTab('relation')}>{L("Quan hệ", "Relation")}</button>
                <button className="close" title={L("Đóng", "Close")} onClick={() => setShowRight(false)}>×</button>
              </div>
          {rightTab === 'entity' &&
            (detailNode ? (
              <DetailPanel
                lang={lang}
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
              <p className="muted pad">{L("Chọn một đối tượng trên đồ thị để xem chi tiết.", "Select a node on the graph to view details.")}</p>
            ))}
          {rightTab === 'relation' && dataset && (
            <RelationPanel
              lang={lang}
              link={selectedLink}
              nodesById={dataset.nodesById}
              relationTypes={dataset.relationTypes}
              onSelect={selectAndFocus}
              onClose={() => setSelectedLink(null)}
            />
          )}
            </aside>
          )}

          {/* ---------- trạng thái + số liệu ---------- */}
          {dataset && (
            <div className={showTimeline ? 'status-dock up' : 'status-dock'}>
              <span className="ready"><i /> {dataset.caseInfo?.status ?? L('Sẵn sàng', 'Ready')}</span>
              <div className="stats">
                <div><b>{graphData.nodes.length}</b><span>{L("Thực thể", "Entities")}</span></div>
                <div><b>{graphData.links.length}</b><span>{L("Liên kết", "Links")}</span></div>
                <div><b>{dataset.crossNodes.length}</b><span>{L("Liên kết chéo", "Cross-Links")}</span></div>
                <div><b>{clusterNodes.length}</b><span>{L("Cụm", "Clusters")}</span></div>
              </div>
            </div>
          )}

          {showTimeline && dataset && (
            <div className="tl-drawer">
              <Timeline
              lang={lang}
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

            {showWarnings && (
              <div className="pop warn-pop">
                <div className="pop-title">{L("Cảnh báo dữ liệu", "Data Warnings")}</div>
                {dataset?.warnings.length ? (
                  <ul>
                    {dataset.warnings.slice(0, 50).map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted small">{L("Không có cảnh báo.", "No warnings.")}</p>
                )}
              </div>
            )}
            {error && (
              <div className="pop error-pop">
                {error}
                <button className="close" onClick={() => setError(null)}>×</button>
              </div>
            )}
            {!dataset && !error && <div className="loading">{L("Đang tải dữ liệu…", "Loading data…")}</div>}
        </section>

        {/* ---------- ô tra cứu dưới cùng ---------- */}
        <form className="askbar" onSubmit={(e) => { e.preventDefault(); if (results[0]) pickResult(results[0]); }}>
          {results.length > 0 && (
            <ul className="results">
              {results.map((n) => (
                <li key={n.id} onClick={() => pickResult(n)}>
                  <Avatar node={n} size={26} />
                  <span className="grow">{n.name}</span>
                  <span className="muted small">{n.code}</span>
                </li>
              ))}
            </ul>
          )}
          <input placeholder={L("Tra cứu đối tượng theo tên, mã (PER-001), số điện thoại…", "Search entity by name, code (PER-001), phone…")} value={query} onChange={(e) => setQuery(e.target.value)} />
          <button className="send" title={L("Tìm", "Search")}><Icon name="send" size={18} /></button>
        </form>
      </div>
    </div>
    </div>
  );
}
