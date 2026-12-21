/**
 * Chuẩn hoá dữ liệu thu thập từ nguồn về định dạng đồ thị thống nhất.
 *
 * Định dạng vào (linh hoạt tên trường):
 * {
 *   "relationTypes": { "family": { "label": "Gia đình", "color": "#f472b6", "strength": 1 } },   // tuỳ chọn
 *   "entityTypes":   { "person": { "label": "Cá nhân", "color": "#38bdf8" } },                  // tuỳ chọn
 *   "nodes": [ { "id", "name", "avatar", "type", "info": {..}, "sources": [..] } ],             // hoặc "entities"
 *   "links": [ { "source", "target", "relation", "label", "strength", ...metadata } ]          // hoặc "edges"/"relations"
 * }
 */

// bảng màu neon
const PALETTE = [
  '#00e5ff', '#ff2bd6', '#ffe600', '#39ff14', '#b026ff', '#ff8a00',
  '#00ffa3', '#ff3864', '#7df9ff', '#f706cf', '#c6ff00', '#2d7cff',
];

const DEFAULT_RELATIONS = {
  family: { label: 'Gia đình', color: '#ff2bd6', strength: 1 },
  work: { label: 'Công việc', color: '#00e5ff', strength: 0.7 },
  friend: { label: 'Bạn bè', color: '#39ff14', strength: 0.6 },
  finance: { label: 'Tài chính', color: '#ffe600', strength: 0.8 },
  ownership: { label: 'Sở hữu', color: '#ff8a00', strength: 0.9 },
  contact: { label: 'Liên lạc', color: '#b026ff', strength: 0.4 },
  location: { label: 'Địa điểm', color: '#00ffa3', strength: 0.5 },
};

const DEFAULT_ENTITIES = {
  person: { label: 'Cá nhân', color: '#00e5ff' },
  organization: { label: 'Tổ chức', color: '#ffe600' },
  location: { label: 'Địa điểm', color: '#00ffa3' },
};

const pick = (obj, keys) => {
  for (const k of keys) if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') return obj[k];
  return undefined;
};

export const isEmpty = (v) =>
  v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0) ||
  (typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0);

const RESERVED_NODE_KEYS = new Set([
  'id', 'key', 'uid', 'name', 'label', 'title', 'avatar', 'image', 'photo', 'img', 'type', 'group', 'category',
  'info', 'attributes', 'properties', 'sources', 'source', 'x', 'y', 'z', 'vx', 'vy', 'vz', 'fx', 'fy', 'fz',
  'index', '__threeObj', 'root', 'head', 'level', 'subtitle', 'icon', 'code', 'confidence',
]);

function ensureType(map, key, defaults, paletteIdx) {
  if (!map[key]) {
    map[key] = {
      label: defaults[key]?.label ?? key,
      color: defaults[key]?.color ?? PALETTE[paletteIdx.i++ % PALETTE.length],
      strength: defaults[key]?.strength ?? 0.6,
    };
  }
}

export function normalizeGraph(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('Dữ liệu không hợp lệ: cần một object JSON.');
  const rawNodes = raw.nodes ?? raw.entities ?? [];
  const rawLinks = raw.links ?? raw.edges ?? raw.relations ?? [];
  if (!Array.isArray(rawNodes) || !Array.isArray(rawLinks)) {
    throw new Error('Dữ liệu không hợp lệ: "nodes" và "links" phải là mảng.');
  }

  const warnings = [];
  const relationTypes = {};
  const entityTypes = {};
  const relIdx = { i: 0 };
  const entIdx = { i: 0 };
  for (const [k, v] of Object.entries(raw.relationTypes ?? {})) {
    relationTypes[k] = { strength: 0.6, ...DEFAULT_RELATIONS[k], ...v };
    relationTypes[k].label ??= k;
    relationTypes[k].color ??= PALETTE[relIdx.i++ % PALETTE.length];
  }
  for (const [k, v] of Object.entries(raw.entityTypes ?? {})) {
    entityTypes[k] = { ...DEFAULT_ENTITIES[k], ...v };
    entityTypes[k].label ??= k;
    entityTypes[k].color ??= PALETTE[entIdx.i++ % PALETTE.length];
  }

  // ---- nodes ----
  const nodes = [];
  const byId = new Map();
  for (const n of rawNodes) {
    if (!n || typeof n !== 'object') continue;
    const id = pick(n, ['id', 'key', 'uid']);
    if (id === undefined) { warnings.push('Bỏ qua 1 node không có id.'); continue; }
    const sid = String(id);
    if (byId.has(sid)) {
      warnings.push(`Trùng id node "${sid}" – đã gộp thông tin.`);
      Object.assign(byId.get(sid).info, n.info ?? n.attributes ?? {});
      continue;
    }

    const type = String(pick(n, ['type', 'group', 'category']) ?? 'person');
    ensureType(entityTypes, type, DEFAULT_ENTITIES, entIdx);

    // gom thông tin: info/attributes/properties + các trường lạ ở cấp ngoài
    const info = { ...(n.info ?? n.attributes ?? n.properties ?? {}) };
    for (const [k, v] of Object.entries(n)) if (!RESERVED_NODE_KEYS.has(k)) info[k] = v;

    const sources = n.sources ?? (n.source ? [n.source] : []);
    const node = {
      id: sid,
      name: String(pick(n, ['name', 'label', 'title']) ?? sid),
      subtitle: n.subtitle ?? null,
      icon: n.icon ?? null, // ghi đè icon mặc định (vd thiết bị "laptop")
      code: n.code ?? null, // mã hồ sơ (PER-001…), tự sinh nếu thiếu
      confidence: Number.isFinite(Number(n.confidence)) && n.confidence !== null ? Number(n.confidence) : null,
      avatar: pick(n, ['avatar', 'image', 'photo', 'img']) ?? null,
      type,
      info,
      sources: Array.isArray(sources) ? sources : [sources],
      markedHead: n.root === true || n.head === true,
      dataLevel: Number.isInteger(n.level) && n.level >= 0 ? n.level : null, // tầng do nguồn dữ liệu chỉ định
    };
    nodes.push(node);
    byId.set(sid, node);
  }

  // ---- links ----
  const links = [];
  const seen = new Set();
  for (const l of rawLinks) {
    if (!l || typeof l !== 'object') continue;
    const s = pick(l, ['source', 'from', 'src']);
    const t = pick(l, ['target', 'to', 'dst']);
    const sid = String(typeof s === 'object' ? s?.id : s);
    const tid = String(typeof t === 'object' ? t?.id : t);
    if (!byId.has(sid) || !byId.has(tid)) {
      warnings.push(`Bỏ qua liên kết ${sid} → ${tid}: không tìm thấy node.`);
      continue;
    }
    const relation = String(pick(l, ['relation', 'type', 'category']) ?? 'contact');
    ensureType(relationTypes, relation, DEFAULT_RELATIONS, relIdx);
    const key = `${sid}|${tid}|${relation}|${l.label ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);

    // eslint-disable-next-line no-unused-vars
    const { source, target, from, to, src, dst, type, category, relation: _r, label, strength, ts, confidence, ...rest } = l;
    const st = Number(strength);
    links.push({
      source: sid,
      target: tid,
      relation,
      label: label ?? relationTypes[relation].label,
      strength: strength !== undefined && Number.isFinite(st) ? Math.min(Math.max(st, 0.05), 1) : relationTypes[relation].strength,
      ts: ts ?? null, // thời điểm phát sinh quan hệ (ISO) – cho bộ lọc thời gian và dòng thời gian
      confidence: Number.isFinite(Number(confidence)) && confidence !== null ? Math.min(Math.max(Number(confidence), 0), 1) : null, // độ tin cậy 0..1
      meta: Object.fromEntries(Object.entries(rest).filter(([, v]) => !isEmpty(v))),
    });
  }

  // nhiều link giữa cùng 2 node → uốn cong để không chồng lên nhau
  const pairCount = new Map();
  for (const l of links) {
    const k = l.source < l.target ? `${l.source}|${l.target}` : `${l.target}|${l.source}`;
    const c = pairCount.get(k) ?? 0;
    pairCount.set(k, c + 1);
    l.curvature = c === 0 ? 0 : 0.2 * Math.ceil(c / 2);
    l.curveRotation = c * (Math.PI / 2);
  }

  // kiểu quan hệ: trực tiếp (nét liền) / tương quan (nét đứt) / suy luận (chấm)
  for (const t of Object.values(relationTypes)) if (!KINDS[t.kind]) t.kind = 'direct';
  assignCodes(nodes);

  const rootId = raw.root ?? raw.head ?? null;
  const caseInfo = raw.case && typeof raw.case === 'object' ? raw.case : null;
  return { nodes, links, relationTypes, entityTypes, warnings, rootId: rootId == null ? null : String(rootId), caseInfo };
}

export const KINDS = {
  direct: { label: 'Trực tiếp (Direct)', style: 0 },
  correlated: { label: 'Tương quan (Correlated)', style: 1 },
  inferred: { label: 'Suy luận (Inferred)', style: 2 },
};

const CODE_PREFIX = {
  person: 'PER', device: 'DEV', phone: 'PHN', organization: 'ORG', location: 'LOC', group: 'GRP',
  cluster: 'CLU', file: 'FILE', email: 'EML', event: 'EVT', app: 'APP', network: 'NET',
};
/** Mã hồ sơ cho node chưa có: PER-001, DEV-002…; tài khoản mạng xã hội dùng ACC. */
function assignCodes(nodes) {
  const used = new Set(nodes.map((n) => n.code).filter(Boolean));
  const next = {};
  for (const n of nodes) {
    if (n.code) continue;
    const p = CODE_PREFIX[n.type] ?? 'ACC';
    let code;
    do code = `${p}-${String((next[p] = (next[p] ?? 0) + 1)).padStart(3, '0')}`;
    while (used.has(code));
    used.add(code);
    n.code = code;
  }
}

/** Độ tin cậy của node: theo dữ liệu, không có thì trung bình độ tin cậy các quan hệ của nó (null nếu không rõ). */
export function nodeConfidence(node, adjacency) {
  if (node.confidence != null) return node.confidence;
  const v = (adjacency.get(node.id) ?? []).map((e) => e.link.confidence).filter((c) => c != null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

const endId = (e) => (typeof e === 'object' && e !== null ? e.id : e);

/**
 * Gộp mọi quan hệ giữa cùng 1 cặp node (cuộc gọi + tin nhắn + danh bạ…, cả 2 chiều) thành 1 đường vẽ
 * → không còn nhiều đường cong chồng/chéo nhau giữa 2 đối tượng. `parts` giữ các quan hệ gốc để xem chi tiết.
 */
export function mergePairs({ nodes, links }) {
  const byPair = new Map();
  for (const l of links) {
    const a = endId(l.source), b = endId(l.target);
    const k = a < b ? `${a}|${b}` : `${b}|${a}`;
    const g = byPair.get(k);
    if (g) g.push(l);
    else byPair.set(k, [l]);
  }
  const out = [];
  for (const parts of byPair.values()) {
    if (parts.length === 1) {
      out.push(parts[0]);
      continue;
    }
    const main = parts.reduce((m, p) => ((p.strength ?? 0) > (m.strength ?? 0) ? p : m));
    const times = parts.map((p) => Date.parse(p.ts)).filter(Number.isFinite);
    const confs = parts.map((p) => p.confidence).filter((c) => c != null);
    out.push({
      source: endId(main.source),
      target: endId(main.target),
      relation: main.relation,
      label: parts.map((p) => p.label).join(' · '),
      strength: Math.max(...parts.map((p) => p.strength ?? 0.6)),
      ts: times.length ? new Date(Math.max(...times)).toISOString() : null,
      confidence: confs.length ? Math.max(...confs) : null,
      meta: {},
      parts,
    });
  }
  return { nodes, links: out };
}

/** Chỉ mục kề: nodeId -> [{ link, otherId, dir }] để tra cứu quan hệ nhanh. */
export function buildAdjacency(links) {
  const adj = new Map();
  const add = (a, entry) => {
    let arr = adj.get(a);
    if (!arr) adj.set(a, (arr = []));
    arr.push(entry);
  };
  for (const l of links) {
    const s = endId(l.source);
    const t = endId(l.target);
    add(s, { link: l, otherId: t, dir: 'out' });
    if (s !== t) add(t, { link: l, otherId: s, dir: 'in' });
  }
  return adj;
}

/** Các node trong bán kính `depth` bước quan hệ (BFS). Trả về Map id -> khoảng cách. */
export function neighborhood(adj, startId, depth, allowedRelations) {
  const visited = new Map([[startId, 0]]);
  let frontier = [startId];
  for (let d = 1; d <= depth && frontier.length; d++) {
    const next = [];
    for (const id of frontier) {
      for (const { link, otherId } of adj.get(id) ?? []) {
        if (allowedRelations && !allowedRelations.has(link.relation)) continue;
        if (!visited.has(otherId)) {
          visited.set(otherId, d);
          next.push(otherId);
        }
      }
    }
    frontier = next;
  }
  return visited;
}

export { endId };

/** Sinh dữ liệu giả lập để kiểm thử hiệu năng: ?demo=2000 */
export function generateDemo(count) {
  const ho = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Vũ', 'Đặng', 'Bùi', 'Đỗ', 'Ngô'];
  const dem = ['Văn', 'Thị', 'Minh', 'Hữu', 'Thanh', 'Quốc', 'Ngọc', 'Đức'];
  const ten = ['An', 'Bình', 'Châu', 'Dũng', 'Giang', 'Hà', 'Khoa', 'Linh', 'Mai', 'Nam', 'Phúc', 'Quân', 'Sơn', 'Trang', 'Vy'];
  const rels = Object.keys(DEFAULT_RELATIONS);
  const r = (a) => a[Math.floor(Math.random() * a.length)];
  const faces = ['An', 'Binh', 'Chau', 'Dung', 'Khoa', 'Linh', 'Mai', 'Quan', 'Son', 'Trang', 'Ha', 'Bao', 'Tuan', 'Hai', 'Huy', 'Thu'];
  const logos = ['AnPhat', 'BinhMinh', 'PhuongNam', 'SaoViet', 'HuongDuong'];
  const nodes = [];
  for (let i = 0; i < count; i++) {
    const org = i % 15 === 0;
    nodes.push({
      id: `n${i}`,
      name: org ? `Công ty ${String.fromCharCode(65 + (i % 26))}${i}` : `${r(ho)} ${r(dem)} ${r(ten)}`,
      type: org ? 'organization' : 'person',
      avatar: Math.random() < 0.6 ? `avatars/${r(org ? logos : faces)}.png` : null,
      info: { 'Mã hồ sơ': `HS-${10000 + i}`, 'Ghi chú': Math.random() < 0.5 ? 'Dữ liệu mô phỏng' : null },
      sources: ['Mô phỏng'],
    });
  }
  const links = [];
  for (let i = 1; i < count; i++) {
    // gắn ưu tiên (preferential attachment) → cấu trúc giống mạng xã hội thật
    const j = Math.floor(Math.pow(Math.random(), 2) * i);
    links.push({ source: `n${i}`, target: `n${j}`, relation: r(rels) });
    if (Math.random() < 0.3) links.push({ source: `n${i}`, target: `n${Math.floor(Math.random() * i)}`, relation: r(rels) });
  }
  return { nodes, links };
}

/**
 * Chủ thể đứng đầu mối quan hệ:
 *  1. dữ liệu chỉ định: "root": "<id>" ở cấp ngoài, hoặc node có "root": true
 *  2. không có → node có nhiều quan hệ nhất (hoà thì ưu tiên nhiều quan hệ đi ra hơn)
 * Sau đó gán node.level = số bước quan hệ tính từ chủ thể (BFS), node.isHead = true cho chủ thể.
 * Node không liên thông với chủ thể: level = null.
 */
export function assignHierarchy(nodes, adjacency, rootId) {
  let head = (rootId && nodes.find((n) => n.id === rootId)) || nodes.find((n) => n.markedHead);
  if (!head) {
    let best = -1;
    for (const n of nodes) {
      const entries = adjacency.get(n.id) ?? [];
      const out = entries.filter((e) => e.dir === 'out').length;
      const score = entries.length * 1000 + out;
      if (score > best) {
        best = score;
        head = n;
      }
    }
  }
  for (const n of nodes) {
    n.isHead = false;
    n.level = null;
  }
  if (!head) return null;
  head.isHead = true;
  const levels = neighborhood(adjacency, head.id, Infinity);
  // nguồn dữ liệu chỉ định tầng (vd lab tra SĐT: chủ thể 0 → SĐT 1 → tài khoản 2) thì dùng tầng đó cho mọi nhánh
  const hasDataLevel = nodes.some((n) => n.dataLevel != null);
  for (const n of nodes) n.level = hasDataLevel ? n.dataLevel : levels.has(n.id) ? levels.get(n.id) : null;
  return head;
}

// ---------- liên kết chéo ----------
// Loại node không phải "tài khoản": người, thiết bị, nhóm, SĐT. Mọi loại khác (zalo, facebook, tg…) coi là tài khoản.
const PERSON_TYPES = new Set(['person']);
const DEVICE_TYPES = new Set(['device']);
const GROUP_TYPES = new Set(['group']);
const NON_ACCOUNT = new Set([...PERSON_TYPES, ...DEVICE_TYPES, ...GROUP_TYPES, 'phone', 'organization', 'location', 'file', 'event', 'cluster']);

/**
 * Phát hiện liên kết chéo, gắn node.cross = [lý do…] (rỗng = không có):
 *  - Người xuất hiện trong danh bạ/bạn bè của ≥ 2 tài khoản, hoặc qua ≥ 2 thiết bị,
 *    hoặc trong mạng lưới của ≥ 2 người khác nhau, hoặc cùng ≥ 2 nhóm.
 *  - Tài khoản đăng nhập trên ≥ 2 thiết bị.
 * Chỉ dựa vào cấu trúc đồ thị: người → thiết bị → tài khoản → người liên hệ, người/tài khoản → nhóm.
 */
export function detectCrossLinks(nodes, adjacency, byId) {
  const nb = (id, pred) => (adjacency.get(id) ?? []).map((e) => byId.get(e.otherId)).filter((o) => o && pred(o));
  const isAccount = (o) => !NON_ACCOUNT.has(o.type);
  let count = 0;
  for (const n of nodes) {
    const why = [];
    n.crossDevices = null;
    if (PERSON_TYPES.has(n.type) && !n.isHead) {
      // tài khoản có người này trong danh bạ (không tính tài khoản của chính họ: tài khoản đó nối với thiết bị của họ)
      const ownDevices = new Set(nb(n.id, (o) => DEVICE_TYPES.has(o.type)).map((o) => o.id));
      const accounts = nb(n.id, isAccount).filter((a) => !nb(a.id, (o) => ownDevices.has(o.id)).length);
      const devices = new Set();
      const owners = new Set();
      for (const a of accounts) {
        for (const d of nb(a.id, (o) => DEVICE_TYPES.has(o.type))) {
          devices.add(d.id);
          for (const p of nb(d.id, (o) => PERSON_TYPES.has(o.type))) if (p.id !== n.id) owners.add(p.name);
        }
      }
      const groups = nb(n.id, (o) => GROUP_TYPES.has(o.type));
      if (accounts.length >= 2) why.push(`Có trong ${accounts.length} tài khoản: ${accounts.map((a) => a.name).join(', ')}`);
      // 1 tài khoản đồng bộ trên nhiều thiết bị không tính: phải đến từ ≥ 2 tài khoản khác nhau
      if (accounts.length >= 2) n.crossDevices = devices; // dùng cho phát hiện cụm
      if (accounts.length >= 2 && devices.size >= 2) why.push(`Xuất hiện trên ${devices.size} thiết bị: ${[...devices].map((d) => byId.get(d).name).join(', ')}`);
      if (owners.size >= 2) why.push(`Thuộc mạng lưới của ${owners.size} người: ${[...owners].join(', ')}`);
      if (groups.length >= 2) why.push(`Cùng ${groups.length} nhóm: ${groups.map((g) => g.name).join(', ')}`);
    } else if (isAccount(n)) {
      const devices = nb(n.id, (o) => DEVICE_TYPES.has(o.type));
      if (devices.length >= 2) why.push(`Đăng nhập trên ${devices.length} thiết bị: ${devices.map((d) => d.name).join(', ')}`);
    }
    n.cross = why;
    if (why.length) count++;
  }
  return count;
}

/**
 * Cụm người xuất hiện chung trên nhiều thiết bị (để phân tích nhóm):
 *  - xét người có liên hệ qua ≥ 2 tài khoản trên ≥ 2 thiết bị (n.crossDevices, do detectCrossLinks gắn)
 *  - 2 người cùng cụm nếu dùng chung ≥ 2 thiết bị; cụm = thành phần liên thông, cần ≥ 2 người
 * Trả về node/link dạng dữ liệu gốc để ghép vào đồ thị:
 *   thiết bị → cụm ("Cùng xuất hiện trên thiết bị", kèm số người), cụm → người ("Thuộc cụm", kèm số thiết bị chung).
 * ponytail: so cặp O(k²) trên số người liên kết chéo (k thường nhỏ); cần chỉ mục ngược thiết bị→người nếu k lên hàng nghìn.
 */
export function findCoAppearClusters(nodes, byId) {
  const people = nodes.filter((n) => n.crossDevices?.size >= 2);
  const parent = new Map(people.map((p) => [p.id, p.id]));
  const find = (x) => (parent.get(x) === x ? x : (parent.set(x, find(parent.get(x))), parent.get(x)));
  for (let i = 0; i < people.length; i++) {
    for (let j = i + 1; j < people.length; j++) {
      let common = 0;
      for (const d of people[i].crossDevices) if (people[j].crossDevices.has(d) && ++common >= 2) break;
      if (common >= 2) parent.set(find(people[i].id), find(people[j].id));
    }
  }
  const groups = new Map();
  for (const p of people) (groups.get(find(p.id)) ?? groups.set(find(p.id), []).get(find(p.id))).push(p);
  const out = { nodes: [], links: [] };
  let k = 0;
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    // thiết bị dùng chung bởi ≥ 2 thành viên
    const count = new Map();
    for (const m of members) for (const d of m.crossDevices) count.set(d, (count.get(d) ?? 0) + 1);
    const shared = [...count].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1]);
    const id = `cluster:${++k}`;
    out.nodes.push({
      id, type: 'cluster', name: `Cụm ${k}: ${members.length} người`, subtitle: `${shared.length} thiết bị chung`,
      info: {
        'Thành viên': members.map((m) => m.name).join(', '),
        'Thiết bị chung': shared.map(([d, c]) => `${byId.get(d)?.name ?? d} (${c} người)`).join(', '),
        'Cách xác định': 'Tự động: các người cùng xuất hiện (qua ≥ 2 tài khoản) trên ≥ 2 thiết bị chung',
      },
      sources: ['Phân tích liên kết chéo'],
    });
    for (const [d, c] of shared) out.links.push({ source: d, target: id, relation: 'co_appear', label: 'Cùng xuất hiện trên thiết bị', strength: 0.5, confidence: Math.min(0.95, 0.5 + 0.1 * c), 'Số người': c });
    for (const m of members) {
      const common = [...m.crossDevices].filter((d) => count.get(d) >= 2).length;
      out.links.push({ source: id, target: m.id, relation: 'cluster_member', label: 'Thuộc cụm', strength: 0.8, confidence: Math.min(0.95, 0.45 + 0.1 * common), 'Thiết bị chung': common });
    }
  }
  return out;
}

export const CLUSTER_TYPES = {
  entity: { cluster: { label: 'Cụm xuất hiện chung', color: '#ff4d6d' } },
  relation: {
    co_appear: { label: 'Cùng xuất hiện trên thiết bị', color: '#ff8fa3', strength: 0.5, kind: 'correlated' },
    cluster_member: { label: 'Thuộc cụm', color: '#ff4d6d', strength: 0.8, kind: 'inferred' },
  },
};
