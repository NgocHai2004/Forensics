import { memo, useMemo } from 'react';
import { endId } from '../graph/data.js';
import { Avatar } from './DetailPanel.jsx';
import Icon from './Icon.jsx';

/**
 * Dòng thời gian hoạt động.
 *  - mode "hist": biểu đồ cột số quan hệ theo ngày (tất cả dữ liệu), cột xếp chồng theo kiểu quan hệ;
 *    bấm cột / mũi tên → lọc đồ thị theo ngày đó, bấm lại cột đang chọn → bỏ lọc.
 *  - mode "detail": mỗi quan hệ có thời điểm là avatar đối tượng đích, viền màu theo loại quan hệ (theo dữ liệu đang hiển thị).
 */
const KIND_COLOR = { direct: '#3d8bff', correlated: '#c084fc', inferred: '#ff5c8a' };
const DAY = 864e5;
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const dayStart = (key) => Date.parse(`${key}T00:00:00`);
const fmtDay = (key) => key.slice(8, 10) + '/' + key.slice(5, 7);
const fmt = (t, withTime) =>
  new Date(t).toLocaleString('vi-VN', withTime ? { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' } : { day: '2-digit', month: '2-digit', year: 'numeric' });

function Histogram({ allLinks, relationTypes, range, day, onPickDay, lang = 'vi' }) {
  const en = lang === 'en';
  const data = useMemo(() => {
    if (!range) return null;
    // ponytail: 1 cột / ngày; gộp theo tuần nếu dữ liệu trải nhiều năm
    const days = [];
    for (let t = dayStart(range[0]); t <= dayStart(range[1]); t += DAY) days.push(dayKey(t + DAY / 2));
    const idx = new Map(days.map((d, i) => [d, i]));
    const bins = days.map((d) => ({ d, total: 0, kinds: { direct: 0, correlated: 0, inferred: 0 } }));
    for (const l of allLinks) {
      const t = Date.parse(l.ts);
      if (!Number.isFinite(t)) continue;
      const b = bins[idx.get(dayKey(t))];
      if (!b) continue;
      b.total++;
      b.kinds[relationTypes[l.relation]?.kind ?? 'direct']++;
    }
    const max = Math.max(1, ...bins.map((b) => b.total));
    const step = Math.max(1, Math.ceil(bins.length / 8));
    return { bins, max, step };
  }, [allLinks, relationTypes, range]);

  if (!data) return <p className="muted small tl-empty">Dữ liệu hiện tại chưa có mốc thời gian cho các quan hệ.</p>;
  const i = day ? data.bins.findIndex((b) => b.d === day) : -1;
  const go = (k) => {
    const n = i < 0 ? (k > 0 ? 0 : data.bins.length - 1) : Math.min(data.bins.length - 1, Math.max(0, i + k));
    onPickDay(data.bins[n].d);
  };
  return (
    <div className="hist-wrap">
      <button className="hist-nav" title={en ? "Previous day" : "Ngày trước"} onClick={() => go(-1)}><Icon name="chevronLeft" size={16} /></button>
      <div className="hist">
        {data.bins.map((b, k) => (
          <button
            key={b.d}
            className={b.d === day ? 'hbar on' : day ? 'hbar dim' : 'hbar'}
            title={`${fmtDay(b.d)}: ${b.total} ${en ? 'relations' : 'quan hệ'}`}
            onClick={() => onPickDay(b.d === day ? null : b.d)}
          >
            <span className="hstack" style={{ height: `${(b.total / data.max) * 100}%` }}>
              {Object.entries(b.kinds).map(([kd, c]) => c > 0 && <i key={kd} style={{ flex: c, background: KIND_COLOR[kd] }} />)}
            </span>
            {k % data.step === 0 && <small>{fmtDay(b.d)}</small>}
          </button>
        ))}
      </div>
      <button className="hist-nav" title={en ? "Next day" : "Ngày sau"} onClick={() => go(1)}><Icon name="chevronRight" size={16} /></button>
    </div>
  );
}

function AvatarTrack({ links, relationTypes, nodesById, selectedId, onSelect }) {
  const data = useMemo(() => {
    const items = links
      .map((l) => ({ l, t: Date.parse(l.ts) }))
      .filter((x) => Number.isFinite(x.t))
      .sort((a, b) => a.t - b.t);
    if (!items.length) return null;
    let t0 = items[0].t;
    let t1 = items[items.length - 1].t;
    if (t1 - t0 < 60e3) {
      t0 -= 30 * 60e3;
      t1 += 30 * 60e3;
    }
    const span = t1 - t0;
    const short = span < 3 * DAY; // < 3 ngày → nhãn có giờ
    // xếp hàng: avatar trong cùng ô 2.2% chiều ngang được đẩy lên hàng trên (tối đa 3 hàng)
    const rows = new Map();
    const dots = items.map(({ l, t }) => {
      const x = ((t - t0) / span) * 100;
      const cell = Math.round(x / 2.2);
      const row = rows.get(cell) ?? 0;
      rows.set(cell, row + 1);
      return { l, t, x, row: Math.min(row, 2) };
    });
    const ticks = Array.from({ length: 5 }, (_, i) => ({ x: i * 25, label: fmt(t0 + (span * i) / 4, short) }));
    return { dots, ticks };
  }, [links]);

  if (!data) return <p className="muted small tl-empty">Không có quan hệ có thời gian trong phần đang hiển thị.</p>;
  return (
    <div className="tl-track">
      <div className="tl-axis" />
      {data.ticks.map((tk) => (
        <span key={tk.x} className="tl-tick" style={{ left: `${tk.x}%` }}>
          <i />
          <small>{tk.label}</small>
        </span>
      ))}
      {data.dots.map(({ l, t, x, row }, i) => {
        const color = relationTypes[l.relation]?.color ?? '#94a3b8';
        const src = nodesById.get(endId(l.source));
        const dst = nodesById.get(endId(l.target));
        const active = selectedId && (endId(l.source) === selectedId || endId(l.target) === selectedId);
        return (
          <button
            key={i}
            className={active ? 'tl-dot active' : 'tl-dot'}
            style={{ left: `${x}%`, bottom: 26 + row * 25, borderColor: color, boxShadow: `0 0 6px ${color}88`, zIndex: active ? 3 : 1 }}
            title={`${fmt(t, true)} · ${l.label}\n${src?.name ?? ''} → ${dst?.name ?? ''}`}
            onClick={() => onSelect(endId(l.target))}
          >
            {dst && <Avatar node={dst} size={20} />}
          </button>
        );
      })}
    </div>
  );
}

function Timeline({ links, allLinks, relationTypes, nodesById, selectedId, onSelect, mode, onMode, day, range, onPickDay, lang = 'vi' }) {
  const en = lang === 'en';
  const L = (vi, enStr) => (en ? enStr : vi);
  return (
    <section className="timeline">
      <div className="tl-head">
        <span className="tl-title">{L("Dòng thời gian hoạt động", "Activity Timeline")}</span>
        {day && (
          <span className="tl-day">
            <Icon name="calendar" size={13} /> {fmtDay(day)}/{day.slice(0, 4)}
            <button className="close" title={L("Bỏ lọc ngày", "Clear day filter")} onClick={() => onPickDay(null)}>×</button>
          </span>
        )}
        <span className="grow" />
        <button className="link-btn" onClick={() => onMode(mode === 'hist' ? 'detail' : 'hist')}>
          {mode === 'hist' ? L('Xem chi tiết', 'View Events') : L('Xem biểu đồ', 'View Chart')} <Icon name="chevronRight" size={13} />
        </button>
      </div>
      {mode === 'hist' ? (
        <Histogram lang={lang} allLinks={allLinks} relationTypes={relationTypes} range={range} day={day} onPickDay={onPickDay} />
      ) : (
        <AvatarTrack lang={lang} links={links} relationTypes={relationTypes} nodesById={nodesById} selectedId={selectedId} onSelect={onSelect} />
      )}
    </section>
  );
}

export default memo(Timeline);
