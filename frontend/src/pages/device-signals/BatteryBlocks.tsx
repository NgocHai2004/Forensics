import { useCallback, useId, useMemo, useState } from 'react'
import type { PointerEvent, ReactNode } from 'react'
import { BatteryMedium, ChevronDown } from 'lucide-react'
import './battery.css'
import { GAP_HOURS, buildBattery, isolated, metricLabel } from './data'
import type { BatteryRow, ScreenSpan, ScreenState } from './data'
import { Block, DataTable, Key, NoData } from './parts'
import { fmtTime, parseTs, tickLabel, timeTicks } from './time'
import type { SignalPoint, Tr } from './types'

type Metric = 'battery_level' | 'screen' | 'battery_temp'
type LineKey = 'level' | 'temp'
type Domain = [number, number]
interface Scale { lo: number; hi: number; ticks: number[] }
interface Tag { left: number; top: number; text: string; row: BatteryRow }

const METRICS: Metric[] = ['battery_level', 'screen', 'battery_temp']
const PLOT_H = 132      // khớp .ds-bat-plot trong battery.css
const SNAP_PX = 5
const TIP_W = 236
const LEVEL_SCALE: Scale = { lo: 0, hi: 100, ticks: [0, 25, 50, 75, 100] }

/** Vạch nhiệt độ ở số tròn, nhiều nhất 4 khoảng. */
function tempScale(rows: BatteryRow[]): Scale {
  let min = Infinity, max = -Infinity
  for (const r of rows) if (r.temp !== null) { min = Math.min(min, r.temp); max = Math.max(max, r.temp) }
  const step = [1, 2, 5, 10, 20, 50].find(s => Math.ceil(max / s) - Math.floor(min / s) <= 4) ?? 100
  let lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step
  if (lo === hi) { lo -= step; hi += step }
  const ticks: number[] = []
  for (let v = lo; v <= hi; v += step) ticks.push(v)
  return { lo, hi, ticks }
}

// Toạ độ SVG theo phần nghìn: để nguyên mili giây thì vượt giới hạn số của trình duyệt và hình bị mất phần cuối
const x1000 = (t: number, [a, b]: Domain) => ((t - a) / (b - a)) * 1000
const y1000 = (v: number, s: Scale) => ((s.hi - v) / (s.hi - s.lo)) * 1000
const pct = (n: number) => `${n / 10}%`

/** Nét bậc thang; gặp null thì ngắt cả nét lẫn nền. */
function stepPaths(rows: BatteryRow[], k: LineKey, domain: Domain, s: Scale) {
  let line = '', area = '', run = '', first = 0, last = 0
  const end = () => {
    if (run) { line += run; area += `${run}V1000H${first}Z` }
    run = ''
  }
  for (const r of rows) {
    const v = r[k]
    if (v === null) { end(); continue }
    last = +x1000(r.t, domain).toFixed(3)
    const y = +y1000(v, s).toFixed(2)
    if (run) run += `H${last}V${y}`
    else { first = last; run = `M${first} ${y}` }
  }
  end()
  return { line, area }
}

/** Nhãn cho bản ghi cao nhất và thấp nhất; chỗ nào cũng đè lên nét vẽ thì bỏ nhãn. */
function extremeTags(rows: BatteryRow[], k: LineKey, unit: string, domain: Domain, s: Scale, w: number, L: Tr): Tag[] {
  const recs = rows.filter(r => r[k] !== null && (k === 'level' ? r.levelRec : r.tempRec))
  if (!w || !recs.length) return []
  const px = (r: BatteryRow) => x1000(r.t, domain) * w / 1000
  const py = (v: number) => y1000(v, s) * PLOT_H / 1000
  const hits = (l: number, t: number, r: number, b: number) => rows.some((row, i) => {
    const v = row[k]
    if (v === null) return false
    const x = px(row), y = py(v), next = rows[i + 1]
    const nv = next ? next[k] : null
    if (!next || nv === null) return x > l && x < r && y > t && y < b
    const nx = px(next), ny = py(nv)
    return (nx > l && x < r && y > t && y < b) || (nx > l && nx < r && Math.max(y, ny) > t && Math.min(y, ny) < b)
  })
  const max = Math.max(...minMax(recs, k)), min = Math.min(...minMax(recs, k))
  const out: Tag[] = []
  const H = 15
  for (const v of max === min ? [max] : [max, min]) {
    const top = v === max
    const word = max === min || w < 600 ? '' : top ? L('Cao nhất ', 'Highest ') : L('Thấp nhất ', 'Lowest ')
    const text = `${word}${v}${unit}`
    const tw = text.length * 7 + 2
    const find = (): Tag | null => {
      for (const row of recs.filter(r => r[k] === v).slice(0, 20)) {
        const x = px(row), y = py(v)
        const ty = top ? y - H - 6 : y + 4
        const side = Math.min(y - H / 2, PLOT_H - H - 1)
        const spots = [[x - tw / 2, ty], [x - 4, ty], [x - tw + 4, ty], [x + 9, side], [x - tw - 9, side], [x - tw / 2, y - H - 6]]
        for (const [l, t] of spots) {
          if (l < 0 || l + tw > w || t < -22 || t + H > PLOT_H) continue
          if (out.some(o => l < o.left + o.text.length * 7 + 8 && l + tw + 8 > o.left && t < o.top + H && t + H > o.top)) continue
          if (!hits(l - 2, t, l + tw + 2, t + H)) return { left: l, top: t, text, row }
        }
      }
      return null
    }
    const tag = find()
    if (tag) out.push(tag)
  }
  return out
}
function minMax(recs: BatteryRow[], k: LineKey): [number, number] {
  let a = Infinity, b = -Infinity
  for (const r of recs) { a = Math.min(a, r[k]!); b = Math.max(b, r[k]!) }
  return [a, b]
}

/** Vạch giờ thưa bớt theo bề rộng; bước 2/4/8 vẫn giữ mốc nửa đêm. */
function xTicks(domain: Domain, w: number): number[] {
  const all = timeTicks(domain)
  if (all.length < 2) return all.length ? all : domain
  const step = all[1] - all[0]
  const every = [1, 2, 4].find(n => !w || (all.length / n) * 52 <= w) ?? 8
  const some = all.filter(t => Math.round(t / step) % every === 0)
  return some.length ? some : [all[0]]
}

function StepPlot({ rows, domain, k, unit, scale, ticks, width, at, label, L }: {
  rows: BatteryRow[]; domain: Domain; k: LineKey; unit: string; scale: Scale; ticks: number[]; width: number
  at: { t: number; v: number | null } | null; label: string; L: Tr
}) {
  const { line, area } = useMemo(() => stepPaths(rows, k, domain, scale), [rows, k, domain, scale])
  const dots = useMemo(() => isolated(rows, k), [rows, k])
  const tags = useMemo(() => extremeTags(rows, k, unit, domain, scale, width, L), [rows, k, unit, domain, scale, width, L])
  const dot = (t: number, v: number, cls = '') => <i key={`${cls}${t}`} className={`ds-bat-dot ${cls}`} style={{ left: pct(x1000(t, domain)), top: pct(y1000(v, scale)) }} />
  return (
    <div className={`ds-bat-plot ds-bat-${k}`} role="img" aria-label={`${label}, ${fmtTime(domain[0])} – ${fmtTime(domain[1])}`}>
      <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
        {ticks.map(t => <path key={t} className="ds-bat-vgrid" d={`M${x1000(t, domain)} 0V1000`} />)}
        {scale.ticks.map(v => <path key={v} className={v === scale.lo ? 'ds-bat-base' : 'ds-bat-grid'} d={`M0 ${y1000(v, scale)}H1000`} />)}
        {k === 'level' && <path className="ds-bat-area" d={area} />}
        <path className="ds-bat-line" d={line} />
      </svg>
      {scale.ticks.map(v => <span key={v} className="ds-bat-y" style={{ top: pct(y1000(v, scale)) }}>{v}</span>)}
      {at && <i className="ds-bat-cursor" style={{ left: pct(x1000(at.t, domain)) }} />}
      {dots.map(r => dot(r.t, r[k]!))}
      {tags.map(g => dot(g.row.t, g.row[k]!, 'ds-bat-ext'))}
      {tags.map(g => <span key={g.text} className="ds-bat-tag" style={{ left: g.left, top: g.top }}>{g.text}</span>)}
      {at && at.v !== null && dot(at.t, at.v, 'ds-bat-now')}
    </div>
  )
}

const rects = (spans: ScreenSpan[], domain: Domain) =>
  spans.map(s => `M${x1000(s.from, domain).toFixed(3)} 0H${x1000(s.to, domain).toFixed(3)}V1H${x1000(s.from, domain).toFixed(3)}Z`).join('')

/** Cùng ngày thì chỉ ghi ngày một lần. */
const fmtRange = (a: number, b: number) => {
  const x = fmtTime(a), y = fmtTime(b)
  return `${x} – ${x.slice(0, 10) === y.slice(0, 10) ? y.slice(11) : y}`
}

interface Hover { t: number; y: number }

/** Dòng cuối cùng có t <= mốc cần tìm. */
function rowAt(rows: BatteryRow[], t: number): number {
  let a = 0, b = rows.length - 1
  while (a < b) { const m = (a + b + 1) >> 1; if (rows[m].t <= t) a = m; else b = m - 1 }
  return a
}
/** buildBattery chèn dòng rỗng ngay 1 ms sau bản ghi cuối trước khoảng trống. */
const isGap = (rows: BatteryRow[], i: number) => i > 0 && rows[i].t === rows[i - 1].t + 1

export function BatteryBlocks({ points, all, L }: { points: SignalPoint[]; all: SignalPoint[]; id: string; L: Tr }) {
  const { rows, spans, domain } = useMemo(() => buildBattery(points), [points])
  const screenRecs = useMemo(() => new Map(points.filter(p => p.metric === 'screen' && p.value !== null).map(p => [parseTs(p.ts), p.value ? 'on' : 'off'] as const)), [points])
  const temps = useMemo(() => tempScale(rows), [rows])
  const [hover, setHover] = useState<Hover | null>(null)
  const [width, setWidth] = useState(0)
  const [open, setOpen] = useState<Metric | null>(null)
  const tableId = useId()
  const measure = useCallback((el: HTMLDivElement | null) => {
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const ticks = useMemo(() => (domain ? xTicks(domain, width) : []), [domain, width])

  const has = (m: Metric) => points.some(p => p.metric === m && p.value !== null)
  const had = (m: Metric) => all.some(p => p.metric === m && p.value !== null)
  const shown = METRICS.filter(had)
  const filled = shown.filter(has)
  const title = L('Pin và màn hình', 'Battery and screen')
  if (!domain || !filled.length) {
    return <Block title={title} icon={BatteryMedium}><NoData filtered={shown.length > 0} L={L} /></Block>
  }

  const stateText: Record<ScreenState, string> = { on: L('Bật', 'On'), off: L('Tắt', 'Off'), unknown: L('Không rõ', 'Unknown') }
  // Khoảng ngày vừa đổi thì mốc đang rê có thể nằm ngoài trục
  const cur = hover && hover.t >= domain[0] && hover.t <= domain[1] ? hover : null
  const i = cur ? rowAt(rows, cur.t) : 0
  const at = (k: LineKey) => (cur ? { t: cur.t, v: rows[i][k] } : null)

  const move = (e: PointerEvent<HTMLDivElement>) => {
    const b = e.currentTarget.getBoundingClientRect()
    const perPx = (domain[1] - domain[0]) / b.width
    const raw = Math.min(domain[1], Math.max(domain[0], domain[0] + (e.clientX - b.left) * perPx))
    const j = rowAt(rows, raw)
    // Gần một bản ghi thì bắt đúng giờ của bản ghi đó
    const near = [j - 1, j, j + 1].filter(n => rows[n] && !isGap(rows, n)).map(n => rows[n].t)
      .sort((p, q) => Math.abs(p - raw) - Math.abs(q - raw))[0]
    const t = near !== undefined && Math.abs(near - raw) <= SNAP_PX * perPx ? near : Math.round(raw / 1000) * 1000
    setHover({ t, y: e.clientY - b.top })
  }

  const tipLine = (k: LineKey, unit: string, m: Metric) => {
    const v = rows[i][k]
    const rec = k === 'level' ? 'levelRec' : 'tempRec'
    let j = i
    while (j > 0 && !rows[j][rec]) j--
    return (
      <div key={m} className="ds-bat-tiprow">
        <i className={`ds-bat-key ds-bat-${k}`} />
        <p><b>{v === null ? stateText.unknown : `${v}${unit}`}</b> {metricLabel(m, L)}
          {v !== null && rows[j].t !== cur!.t && <em>{L('giữ từ bản ghi trước', 'held from the previous record')}, <span>{fmtTime(rows[j].t)}</span></em>}
        </p>
      </div>
    )
  }
  const tipScreen = () => {
    const t = cur!.t
    const span = spans.find(s => t > s.from && t <= s.to)
    const rec = screenRecs.get(t)
    const state: ScreenState = rec ?? span?.state ?? 'unknown'
    const range = rec ? spans.find(s => s.state === rec && t >= s.from && t <= s.to) : span
    return (
      <div key="screen" className="ds-bat-tiprow">
        <i className={`ds-bat-sw ds-${state === 'unknown' ? 'unk' : state}`} />
        <p><b>{stateText[state]}</b> {L('Màn hình', 'Screen')}{range && <em>{fmtRange(range.from, range.to)}</em>}</p>
      </div>
    )
  }
  const tip = () => {
    if (!cur) return null
    const x = x1000(cur.t, domain) * width / 1000
    const left = Math.max(0, Math.min(width - TIP_W, x + TIP_W + 14 > width ? x - TIP_W - 14 : x + 14))
    return (
      <div className="ds-bat-tip" style={{ left, top: Math.max(0, cur.y - 60), width: TIP_W }}>
        <time>{fmtTime(cur.t)}</time>
        {isGap(rows, i)
          ? <p><b>{L('Không có bản ghi', 'No records')}</b><em>{fmtRange(rows[i - 1].t, rows[i + 1].t)}</em></p>
          : filled.map(m => (m === 'screen' ? tipScreen() : m === 'battery_level' ? tipLine('level', '%', m) : tipLine('temp', ' °C', m)))}
      </div>
    )
  }

  const head: Record<Metric, ReactNode> = {
    battery_level: <><i className="ds-bat-key ds-bat-level" /><b>{metricLabel('battery_level', L)}</b><span>%</span></>,
    screen: <><i className="ds-bat-sw ds-on" /><b>{metricLabel('screen', L)}</b>
      {has('screen') && <span className="ds-legend"><Key cls="ds-on">{stateText.on}</Key><Key cls="ds-off">{stateText.off}</Key><Key cls="ds-unk">{stateText.unknown}</Key></span>}</>,
    battery_temp: <><i className="ds-bat-key ds-bat-temp" /><b>{metricLabel('battery_temp', L)}</b><span>°C</span>
      {has('battery_temp') && <span className="ds-bat-aside">{L('Nhiệt độ đo bên trong pin, không phải nhiệt độ môi trường.', 'Measured inside the battery. This is not the ambient temperature.')}</span>}</>,
  }
  const plot: Record<Metric, () => ReactNode> = {
    battery_level: () => <StepPlot rows={rows} domain={domain} k="level" unit="%" scale={LEVEL_SCALE} ticks={ticks} width={width} at={at('level')} label={metricLabel('battery_level', L)} L={L} />,
    screen: () => (
      <div className="ds-bat-strip" role="img" aria-label={`${metricLabel('screen', L)}, ${fmtTime(domain[0])} – ${fmtTime(domain[1])}`}>
        <svg viewBox="0 0 1000 1" preserveAspectRatio="none" aria-hidden="true">
          <path className="ds-off" d={rects(spans.filter(s => s.state === 'off'), domain)} />
          <path className="ds-on" d={rects(spans.filter(s => s.state === 'on'), domain)} />
        </svg>
        {cur && <i className="ds-bat-cursor" style={{ left: pct(x1000(cur.t, domain)) }} />}
      </div>
    ),
    battery_temp: () => <StepPlot rows={rows} domain={domain} k="temp" unit=" °C" scale={temps} ticks={ticks} width={width} at={at('temp')} label={metricLabel('battery_temp', L)} L={L} />,
  }
  const table = (m: Metric) => {
    if (m === 'screen') {
      return <DataTable L={L} head={[L('Từ', 'From'), L('Đến', 'To'), L('Trạng thái', 'State')]} rows={spans.map(s => [fmtTime(s.from), fmtTime(s.to), stateText[s.state]])} />
    }
    const lv = m === 'battery_level'
    return <DataTable L={L} head={[L('Thời gian', 'Time'), lv ? L('Mức pin (%)', 'Level (%)') : L('Nhiệt độ pin (°C)', 'Battery temperature (°C)')]} num={[1]}
      rows={rows.filter(r => (lv ? r.levelRec : r.tempRec)).map(r => [fmtTime(r.t), lv ? r.level : r.temp])} />
  }

  return (
    <Block title={title} icon={BatteryMedium} sub={`${fmtTime(rows[0].t)} – ${fmtTime(rows[rows.length - 1].t)}`}
      note={L(
        `Máy chỉ ghi khi giá trị thay đổi, nên giá trị được giữ tới bản ghi sau. Nét ngắt ở chỗ quá ${GAP_HOURS} giờ không có bản ghi nào.`,
        `The phone logs changes only, so a value holds until the next record. The line breaks where there are no records for over ${GAP_HOURS} hours.`,
      )}>
      <div className="ds-bat">
        <div className="ds-bat-stack">
          {filled.map(m => <div key={m} className="ds-bat-panel"><div className="ds-bat-head">{head[m]}</div>{plot[m]()}</div>)}
          <div className="ds-bat-x" aria-hidden="true">
            {ticks.map(t => <span key={t} style={{ left: pct(x1000(t, domain)) }}>{tickLabel(t)}</span>)}
          </div>
          <div className="ds-bat-hit" ref={measure} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)}>{tip()}</div>
        </div>
        {shown.filter(m => !has(m)).map(m => <div key={m} className="ds-bat-panel"><div className="ds-bat-head">{head[m]}</div><NoData filtered L={L} /></div>)}
        <div className="ds-bat-tables">
          <span>{L('Bảng số liệu', 'Data tables')}</span>
          {filled.map(m => (
            <button key={m} type="button" aria-expanded={open === m} aria-controls={open === m ? tableId : undefined} onClick={() => setOpen(open === m ? null : m)}>
              {metricLabel(m, L)}<ChevronDown size={14} aria-hidden="true" />
            </button>
          ))}
        </div>
        {open && filled.includes(open) && <div id={tableId} key={open}>{table(open)}</div>}
      </div>
    </Block>
  )
}
