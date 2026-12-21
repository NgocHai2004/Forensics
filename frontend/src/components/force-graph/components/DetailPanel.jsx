import { memo, useMemo, useState } from 'react';
import { defaultAvatarDataUrl } from '../graph/nodeSprite.js';
import { endId, isEmpty, KINDS, nodeConfidence } from '../graph/data.js';
import Icon, { typeIcon } from './Icon.jsx';
import LineSample from './LineSample.jsx';

export function Avatar({ node, size = 40 }) {
  const fallback = defaultAvatarDataUrl(node.icon || node.type);
  const wanted = node.avatar || fallback;
  const [failed, setFailed] = useState(null); // url đã lỗi
  const src = failed === wanted ? fallback : wanted;
  return (
    <img
      className="avatar"
      src={src}
      width={size}
      height={size}
      loading="lazy"
      alt=""
      onError={() => src !== fallback && setFailed(wanted)}
    />
  );
}

function formatValue(v) {
  if (Array.isArray(v)) return v.filter((x) => !isEmpty(x)).map(formatValue).join(', ');
  if (typeof v === 'object' && v !== null) {
    return Object.entries(v)
      .filter(([, x]) => !isEmpty(x))
      .map(([k, x]) => `${k}: ${formatValue(x)}`)
      .join(' · ');
  }
  if (typeof v === 'boolean') return v ? (en ? 'Yes' : 'Có') : (en ? 'No' : 'Không');
  return String(v);
}

const isUrl = (s) => typeof s === 'string' && /^https?:\/\//i.test(s);
const fmtTime = (ts) => {
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? String(ts) : d.toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });
};
const confLabel = (c, en) => (c >= 0.8 ? (en ? 'High' : 'Cao') : c >= 0.5 ? (en ? 'Medium' : 'Trung bình') : (en ? 'Low' : 'Thấp'));
const confColor = (c) => (c >= 0.8 ? 'var(--ok)' : c >= 0.5 ? 'var(--warn)' : 'var(--err)');

// icon cho từng dòng thông tin cơ bản theo tên khoá
const KEY_ICONS = [
  [/họ tên|tên/i, 'user'],
  [/ngày sinh|sinh/i, 'calendar'],
  [/điện thoại|^sđt|phone/i, 'phone'],
  [/email|e-mail/i, 'mail'],
  [/địa (chỉ|điểm)|nơi|location|address|toạ độ|gps/i, 'location'],
  [/nghề|công việc|chức vụ/i, 'folder'],
  [/imei|serial|hãng|hệ điều hành/i, 'device'],
  [/thu giữ|thời gian|ngày/i, 'clock'],
];
const keyIcon = (k) => KEY_ICONS.find(([re]) => re.test(k))?.[1] ?? 'info';
const NOT_ACCOUNT = new Set(['person', 'device', 'group', 'cluster', 'file', 'location', 'organization', 'event', 'phone']);

function ConfBar({ value }) {
  if (value == null) return <p className="muted small">{en ? 'No confidence data.' : 'Chưa có dữ liệu độ tin cậy.'}</p>;
  return (
    <div className="conf-bar">
      <div className="conf-track"><i style={{ width: `${value * 100}%`, background: confColor(value) }} /></div>
      <span style={{ color: confColor(value) }}>{value.toFixed(2)} ({confLabel(value)})</span>
    </div>
  );
}

/** Báo cáo HTML đơn giản của 1 thực thể (tải về máy, không gửi đi đâu). */
function downloadReport(node, neighbors, entityTypes, conf) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const info = Object.entries(node.info ?? {}).filter(([, v]) => !isEmpty(v));
  const html = `<!doctype html><meta charset="utf-8"><title>Báo cáo ${esc(node.code)}</title>
<style>body{font:14px system-ui;margin:32px;color:#111}table{border-collapse:collapse;width:100%;margin:8px 0 20px}td,th{border:1px solid #ccc;padding:5px 8px;text-align:left}th{background:#eef2f8}</style>
<h1>${esc(node.name)} <small>(${esc(node.code)})</small></h1>
<p>Loại: ${esc(entityTypes[node.type]?.label ?? node.type)} · {L("Độ tin cậy", "Confidence")}: ${conf == null ? '—' : conf.toFixed(2)} · Lập lúc ${esc(new Date().toLocaleString('vi-VN'))}</p>
${node.cross?.length ? `<h2>Liên kết chéo</h2><ul>${node.cross.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
<h2>Thông tin cơ bản</h2><table>${info.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(formatValue(v))}</td></tr>`).join('')}</table>
<h2>Quan hệ (${neighbors.length})</h2><table><tr><th>Đối tượng</th><th>Mã</th><th>Quan hệ</th><th>Thời điểm</th><th>Tin cậy</th></tr>
${neighbors.map(({ link, other }) => `<tr><td>${esc(other.name)}</td><td>${esc(other.code)}</td><td>${esc(link.label)}</td><td>${link.ts ? esc(fmtTime(link.ts)) : ''}</td><td>${link.confidence ?? ''}</td></tr>`).join('')}</table>`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  a.download = `bao-cao-${node.code ?? node.id}.html`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function DetailPanel({ node, lang = 'vi', selected, tab, onTab, adjacency, nodesById, relationTypes, entityTypes, onSelect, onSelectLink, onClose, onExpand, onTimeline }) {
  const en = lang === 'en';
  const L = (vi, enStr) => (en ? enStr : vi);
  const [relFilter, setRelFilter] = useState('');

  const neighbors = useMemo(() => {
    const out = [];
    for (const { link, otherId, dir } of adjacency.get(node.id) ?? []) {
      const other = nodesById.get(otherId);
      if (other) out.push({ link, other, dir });
    }
    return out.sort((a, b) => b.link.strength - a.link.strength);
  }, [node, adjacency, nodesById]);

  const evidence = useMemo(
    () =>
      neighbors
        .filter(({ link, other }) => link.ts || other.type === 'file')
        .map((x) => ({ ...x, t: Date.parse(x.link.ts) || 0 }))
        .sort((a, b) => b.t - a.t),
    [neighbors],
  );

  const stats = useMemo(() => {
    const times = neighbors.map(({ link }) => Date.parse(link.ts)).filter(Number.isFinite);
    return {
      devices: neighbors.filter(({ other }) => other.type === 'device').length,
      accounts: neighbors.filter(({ other }) => !NOT_ACCOUNT.has(other.type)).length,
      files: neighbors.filter(({ other }) => other.type === 'file').length,
      first: times.length ? Math.min(...times) : null,
      last: times.length ? Math.max(...times) : null,
    };
  }, [neighbors]);

  const conf = nodeConfidence(node, adjacency);
  const info = Object.entries(node.info ?? {}).filter(([, v]) => !isEmpty(v));
  const unknown = Object.entries(node.info ?? {}).filter(([, v]) => isEmpty(v)).map(([k]) => k);
  const et = entityTypes[node.type];
  const q = relFilter.trim().toLowerCase();
  const shown = q ? neighbors.filter((n) => n.other.name.toLowerCase().includes(q) || n.other.code?.toLowerCase().includes(q)) : neighbors;

  return (
    <div className="detail">
      <header className="ent-head">
        <div className={node.isHead ? 'big-avatar head' : 'big-avatar'} style={{ borderColor: et?.color }}>
          <Avatar node={node} size={62} />
        </div>
        <div className="ent-title">
          <h3>{node.name}</h3>
          <div className="badges">
            <span className="code-badge">{node.code}</span>
            <span className="badge" style={{ background: `${et?.color ?? '#3d8bff'}22`, color: et?.color }}>
              <Icon name={typeIcon(node.type)} size={12} /> {et?.label?.replace(/\s*\(.*\)$/, '') ?? node.type}
            </span>
            {node.isHead && <span className="badge head-badge">{en ? '♛ Subject' : '♛ Chủ thể'}</span>}
          </div>
        </div>
        {selected && <button className="close" onClick={onClose} title={en ? 'Deselect (Esc)' : 'Bỏ chọn (Esc)'}>×</button>}
      </header>

      <div className="sub-tabs">
        <button className={tab === 'info' ? 'on' : ''} onClick={() => onTab('info')}>{L("Thông tin", "Info")}</button>
        <button className={tab === 'rel' ? 'on' : ''} onClick={() => onTab('rel')}>{en ? 'Related' : 'Liên quan'} ({neighbors.length})</button>
        <button className={tab === 'ev' ? 'on' : ''} onClick={() => onTab('ev')}>{en ? 'Evidence' : 'Chứng cứ'} ({evidence.length})</button>
      </div>

      <div className="detail-body">
        {tab === 'info' && (
          <>
            {node.cross?.length > 0 && (
              <section className="cross-box">
                <h4>{en ? '⚠ Cross-links' : '⚠ Liên kết chéo'}</h4>
                <ul>{node.cross.map((r, i) => <li key={i}>{r}</li>)}</ul>
              </section>
            )}
            <section className="dsec">
              <h4>{en ? 'Basic info' : 'Thông tin cơ bản'}</h4>
              {info.length === 0 && <p className="muted small">{en ? 'No information.' : 'Chưa có thông tin.'}</p>}
              <ul className="key-rows">
                {info.map(([k, v]) => (
                  <li key={k}>
                    <span className="row-ico"><Icon name={keyIcon(k)} size={14} /></span>
                    <span className="row-label">{k}</span>
                    <span className="row-value" title={formatValue(v)}>
                      {isUrl(v) ? <a href={v} target="_blank" rel="noreferrer noopener">{v}</a> : formatValue(v)}
                    </span>
                  </li>
                ))}
              </ul>
              {unknown.length > 0 && <p className="muted small">{en ? 'Unknown' : 'Chưa xác định'}: {unknown.join(', ')}</p>}
              {node.sources?.length > 0 && <p className="muted small">{en ? 'Sources' : 'Nguồn'}: {node.sources.map(formatValue).join(', ')}</p>}
            </section>

            <section className="dsec">
              <h4>{en ? 'Relationship stats' : 'Thống kê quan hệ'}</h4>
              <div className="stat-tiles">
                <div><Icon name="link" size={16} /><b>{neighbors.length}</b><span>{en ? 'Links' : 'Liên kết'}</span></div>
                <div><Icon name="device" size={16} /><b>{stats.devices}</b><span>Thiết bị</span></div>
                <div><Icon name="user" size={16} /><b>{stats.accounts}</b><span>Tài khoản</span></div>
                <div><Icon name="file" size={16} /><b>{stats.files}</b><span>Tệp liên quan</span></div>
              </div>
            </section>

            <section className="dsec">
              <h4>Thời gian ghi nhận</h4>
              <div className="time-rows">
                <div><span className="muted">Lần đầu</span><b>{stats.first ? fmtTime(stats.first) : '—'}</b></div>
                <div><span className="muted">Lần cuối</span><b>{stats.last ? fmtTime(stats.last) : '—'}</b></div>
              </div>
            </section>

            <section className="dsec">
              <h4>{L("Độ tin cậy", "Confidence")}</h4>
              <ConfBar value={conf} />
            </section>
          </>
        )}

        {tab === 'rel' && (
          <section className="dsec">
            {neighbors.length > 8 && (
              <input className="input" placeholder="Lọc theo tên / mã…" value={relFilter} onChange={(e) => setRelFilter(e.target.value)} />
            )}
            <ul className="rel-list">
              {shown.slice(0, 200).map(({ link, other }, i) => {
                const rt = relationTypes[link.relation];
                return (
                  <li key={i} onClick={() => onSelect(other.id)} title="Xem chi tiết">
                    <Avatar node={other} size={28} />
                    <div className="grow">
                      <div className="rel-name">{other.name} <span className="muted small">{other.code}</span></div>
                      <div className="muted small rel-meta">
                        <LineSample color={rt?.color} style={KINDS[rt?.kind]?.style ?? 0} width={16} /> {link.label}
                      </div>
                    </div>
                    <button className="link-btn" title="Chi tiết quan hệ" onClick={(e) => { e.stopPropagation(); onSelectLink(link); }}>
                      <Icon name="chevronRight" size={16} />
                    </button>
                  </li>
                );
              })}
              {shown.length > 200 && <li className="muted small">… và {shown.length - 200} quan hệ khác</li>}
            </ul>
          </section>
        )}

        {tab === 'ev' && (
          <section className="dsec">
            {evidence.length === 0 && <p className="muted small">Chưa có bản ghi chứng cứ.</p>}
            <ul className="ev-list">
              {evidence.map(({ link, other, t }, i) => (
                <li key={i} onClick={() => onSelectLink(link)} title="Chi tiết quan hệ">
                  <span className="ev-ico" style={{ color: relationTypes[link.relation]?.color }}><Icon name="file" size={16} /></span>
                  <div className="grow">
                    <div className="ev-title">{link.label} · {other.name}</div>
                    <div className="muted small">
                      {t ? fmtTime(link.ts) : ''}
                      {link.confidence != null ? ` · tin cậy ${link.confidence.toFixed(2)}` : ''}
                      {Object.entries(link.meta ?? {}).map(([k, v]) => ` · ${k}: ${formatValue(v)}`).join('')}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <div className="actions">
        <button className="btn primary" onClick={onExpand}><Icon name="share" size={15} /> Mở rộng liên kết</button>
        {onTimeline && <button className="btn" onClick={onTimeline}><Icon name="clock" size={15} /> Xem trên Timeline</button>}
        <button className="btn" onClick={() => onTab('ev')}><Icon name="file" size={15} /> Xem chứng cứ</button>
        <button className="btn" onClick={() => downloadReport(node, neighbors, entityTypes, conf)}><Icon name="report" size={15} /> Tạo báo cáo</button>
      </div>
    </div>
  );
}

export default memo(DetailPanel);

/** Chi tiết 1 quan hệ: 2 đầu, loại, kiểu (trực tiếp/tương quan/suy luận), thời điểm, độ tin cậy, thuộc tính. */
export function RelationPanel({ link, lang = 'vi', nodesById, relationTypes, onSelect, onClose }) {
  const en = lang === 'en';
  const L = (vi, enStr) => (en ? enStr : vi);
  if (!link) return <p className="muted pad">Bấm vào một đường liên kết trên đồ thị (hoặc mũi tên trong tab Liên quan) để xem chi tiết quan hệ.</p>;
  const a = nodesById.get(endId(link.source));
  const b = nodesById.get(endId(link.target));
  const rt = relationTypes[link.relation];
  const kind = KINDS[rt?.kind] ?? KINDS.direct;
  const end = (n) => n && (
    <button className="rel-end" onClick={() => onSelect(n.id)}>
      <Avatar node={n} size={44} />
      <b>{n.name}</b>
      <span className="muted small">{n.code}</span>
    </button>
  );
  return (
    <div className="detail">
      <div className="rel-ends">
        {end(a)}
        <span className="rel-arrow"><LineSample color={rt?.color} style={kind.style} width={40} /></span>
        {end(b)}
        <button className="close" onClick={onClose} title="Bỏ chọn">×</button>
      </div>
      <div className="detail-body">
        <section className="dsec">
          <h4>{link.label}</h4>
          <ul className="key-rows">
            <li><span className="row-ico"><Icon name="link" size={14} /></span><span className="row-label">Loại quan hệ</span><span className="row-value" style={{ color: rt?.color }}>{rt?.label ?? link.relation}</span></li>
            <li><span className="row-ico"><Icon name="share" size={14} /></span><span className="row-label">Kiểu</span><span className="row-value">{kind.label}</span></li>
            <li><span className="row-ico"><Icon name="clock" size={14} /></span><span className="row-label">Thời điểm</span><span className="row-value">{link.ts ? fmtTime(link.ts) : '—'}</span></li>
            {Object.entries(link.meta ?? {}).map(([k, v]) => (
              <li key={k}><span className="row-ico"><Icon name={keyIcon(k)} size={14} /></span><span className="row-label">{k}</span><span className="row-value">{formatValue(v)}</span></li>
            ))}
          </ul>
        </section>
        <section className="dsec">
          <h4>{L("Độ tin cậy", "Confidence")}</h4>
          <ConfBar value={link.confidence} />
        </section>
      </div>
    </div>
  );
}
