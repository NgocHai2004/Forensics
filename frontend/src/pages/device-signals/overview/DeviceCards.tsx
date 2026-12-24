import { useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { ArrowDownUp, BatteryMedium, ChevronDown, ChevronLeft, ChevronRight, MapPin, Thermometer, TriangleAlert, Wifi } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { fmtSize } from '../../../api'
import { apiText } from '../apiText'
import { metricLabel } from '../data'
import type { DayRange, Tr } from '../types'
import { platformLabel, statsIn } from './model'
import type { ChartPick, DeviceView, Platform, Span, Stats } from './types'
import './cards.css'

/** big: ô hai dòng có biểu tượng; còn lại là một dòng nhãn – số. */
interface Figure { key: string; big?: LucideIcon; label: string; value: string | null; names?: string[]; title?: string }
type Fmt = (v: number, digits?: number) => string

// Mọi dòng đều cao cố định và không xuống dòng, nên tính được bố cục từ kích thước khung mà không phải vẽ thử.
// Các số này được đưa xuống cards.css qua biến CSS. Mức gọn nhất: tên hay gặp chỉ còn trong title.
interface Density { group: number; head: number; big: number; line: number; pad: number; gap: number; warn: number; names: boolean }
const ROOMY: Density = { group: 22, head: 36, big: 36, line: 21, pad: 12, gap: 8, warn: 18, names: true }
const DENSE: Density = { group: 20, head: 32, big: 32, line: 18, pad: 10, gap: 6, warn: 0, names: true }
const TIGHT: Density = { group: 18, head: 28, big: 31, line: 17, pad: 8, gap: 5, warn: 0, names: false }
const BORDER = 2
const PAGER = 28
const CAPTION = 22
const TAB_MIN = 104
const TAB_GAP = 6
const TAB_PAGER = 2 * PAGER + 2 * TAB_GAP
const MAX_CUT = 2   // số hàng tối đa được giấu sau "+N" trước khi chuyển sang thu gọn thẻ

const PLATFORMS: Platform[] = ['android', 'iphone', 'other']
const EXTRAS = ['call', 'sms', 'notification', 'bluetooth', 'unlock', 'charge', 'location_use']
const NAMED = new Set(['bluetooth'])

/** Nhãn của một số liệu, dùng chung cho ô trên thẻ và tiêu đề biểu đồ. */
export const figureLabel = (key: string, L: Tr): string => ({
  battery: metricLabel('battery_level', L),
  temp: metricLabel('battery_temp', L),
  net: L('Mạng nhận / gửi', 'Net received / sent'),
  wifi: L('Wi-Fi kết nối được / lỗi', 'Wi-Fi joined / failed'),
  screen: L('Bật màn hình', 'Screen-on records'),
}[key] ?? metricLabel(key, L))

/** Máy có loại số liệu nào thì có mục đó; value null = khoảng ngày đang xem không có bản ghi. */
export function figures(view: DeviceView, s: Stats | null, L: Tr, n: Fmt): Figure[] {
  const t = view.total
  const span = (v: Span | null | undefined, unit: string, digits = 0) => (v ? `${v.lo === v.hi ? n(v.lo, digits) : `${n(v.lo, digits)}–${n(v.hi, digits)}`} ${unit}` : null)
  const size = (v: number | null) => (v === null ? '—' : fmtSize(Math.round(v)))
  const count = (v: number | null | undefined) => (v === null || v === undefined ? null : n(v))
  const out: Figure[] = []
  const add = (key: string, f: Omit<Figure, 'key' | 'label'>) => out.push({ key, label: figureLabel(key, L), ...f })
  if (t.battery) add('battery', { big: BatteryMedium, value: span(s?.battery, '%') })
  if (t.temp) add('temp', { big: Thermometer, value: span(s?.temp, '°C', 1) })
  if (t.rx !== null || t.tx !== null) add('net', { big: ArrowDownUp, value: !s || (s.rx === null && s.tx === null) ? null : `${size(s.rx)} / ${size(s.tx)}` })
  if (t.wifi) add('wifi', { big: Wifi, value: s?.wifi ? `${n(s.wifi.ok)} / ${s.wifi.fail === null ? '—' : n(s.wifi.fail)}` : null, names: s?.wifi?.names.slice(0, 1) })
  if (t.screenOn !== null) add('screen', { value: count(s?.screenOn) })
  if (t.steps !== null) add('steps', { value: count(s?.steps) })
  if (t.distance !== null) {
    const m = s?.distance ?? null
    add('distance', { value: m === null ? null : m >= 1000 ? `${n(m / 1000, 1)} km` : `${n(m)} m` })
  }
  if (t.floors !== null) add('floors', { value: count(s?.floors) })
  const keys = Object.keys(t.extra)
  for (const k of [...EXTRAS.filter(k => keys.includes(k)), ...keys.filter(k => !EXTRAS.includes(k)).sort()]) {
    const x = s?.extra[k]
    add(k, { value: count(x?.count), names: NAMED.has(k) ? x?.top : undefined,
      title: x && L(`${n(x.count)} bản ghi`, `${n(x.count)} ${x.count === 1 ? 'record' : 'records'}`) })
  }
  return out
}

/** Hàng chiếm chỗ của một thẻ. Tính theo cả kỳ, để đổi khoảng ngày không làm các thẻ nhảy bố cục. */
function rowsOf({ total: t }: DeviceView, d: Density, cols = 2) {
  const big = [t.battery, t.temp, t.rx ?? t.tx, t.wifi].filter(v => v !== null).length
  const keys = Object.keys(t.extra)
  const wide = d.names ? keys.filter(k => NAMED.has(k)).length : 0
  const small = [t.screenOn, t.steps, t.distance, t.floors].filter(v => v !== null).length + keys.length - wide
  return { big: Math.ceil(big / cols), line: wide + Math.ceil(small / cols), any: big + small + wide > 0 }
}
/** Chiều cao thân thẻ khi giấu bớt cut hàng cuối. */
function bodyHeight(v: DeviceView, d: Density, warn: boolean, cut = 0, cols = 2) {
  const r = rowsOf(v, d, cols)
  return d.pad + (warn ? d.warn : 0) + (r.any ? r.big * d.big + Math.max(Math.min(1, r.line), r.line - cut) * d.line : d.big)
}

interface Plan { density: Density; cut: number; per: number; open: 'all' | 'one' | 'none' }

function planColumn(views: DeviceView[], h: number, current: DeviceView | undefined, warn: (v: DeviceView) => boolean): Plan {
  const count = views.length
  const groups = new Set(views.map(v => v.platform)).size
  const card = (v: DeviceView, d: Density, cut = 0) => BORDER + d.head + bodyHeight(v, d, warn(v), cut)
  const step = (d: Density) => BORDER + d.head + d.gap
  const headings = (d: Density) => groups * (d.group + d.gap)
  const tries: [Density, number][] = [[ROOMY, 0], [DENSE, 0], [TIGHT, 0]]
  for (let cut = 1; cut <= MAX_CUT; cut++) tries.push([TIGHT, cut])
  for (const [density, cut] of tries)
    if (headings(density) + views.reduce((a, v) => a + card(v, density, cut) + density.gap, -density.gap) <= h) return { density, cut, per: count, open: 'all' }
  const closed = (d: Density) => headings(d) + count * step(d) - d.gap
  for (const [density, cut] of tries)
    if (closed(density) + (current ? bodyHeight(current, density, warn(current), cut) : 0) <= h) return { density, cut, per: count, open: 'one' }
  // Chia trang: chừa chỗ cho thẻ cao nhất và đủ các tiêu đề nhóm, để lật trang nào cũng vừa
  const paged = (per: number, body: number) => Math.min(groups, per) * (TIGHT.group + TIGHT.gap) + per * step(TIGHT) + body + (per < count ? PAGER : -TIGHT.gap) <= h
  const most = (body: number) => { let per = 0; while (per < count && paged(per + 1, body)) per++; return per }
  for (let cut = 0; cut <= MAX_CUT + 2; cut++) {
    const per = most(Math.max(...views.map(v => bodyHeight(v, TIGHT, false, cut))))
    if (per) return { density: TIGHT, cut, per, open: 'one' }
  }
  return { density: TIGHT, cut: 0, per: Math.max(1, most(0)), open: 'none' }
}

/** Mỗi máy một thẻ, xếp theo loại điện thoại, nổi trên bản đồ. Không bao giờ cuộn: hết chỗ thì gọn lại, giấu bớt sau "+N", thu về tiêu đề, rồi chia trang. */
export function DeviceCards({ views: given, range, picked, onPick, L, lang }: {
  views: DeviceView[]; range: DayRange; picked: ChartPick | null; onPick: (p: ChartPick | null) => void; L: Tr; lang: string
}) {
  const root = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const [anchor, setAnchor] = useState(0)                                  // máy đầu trang đang xem
  const [chosen, setChosen] = useState<string | null | undefined>()        // máy đang mở; undefined = máy đầu, null = thu hết
  const [turned, setTurned] = useState<Record<string, number>>({})         // máy -> lượt "+N" đang xem

  // Chỉ đo khung do trang cha định cỡ, không đo nội dung, nên kết quả vẽ không làm đo lại
  useLayoutEffect(() => {
    const el = root.current
    if (!el) return
    const measure = () => setSize(old => {
      const w = el.clientWidth, h = el.clientHeight
      return old && old.w === w && old.h === h ? old : { w, h }
    })
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    measure()
    return () => watch.disconnect()
  }, [])

  const n: Fmt = (v, digits = 0) => v.toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US', { maximumFractionDigits: digits })
  const views = PLATFORMS.flatMap(p => given.filter(v => v.platform === p))
  // Chỉ báo khi máy không đọc được; phần đọc thiếu không hiện trên thẻ
  const warn = (v: DeviceView) => Boolean(v.full.error)
  const statsOf = new Map(views.map(v => [v, statsIn(v, range)]))
  const pick = (page: DeviceView[]) => (chosen === null ? undefined : page.find(v => v.device === chosen) ?? page[0])
  const pageStart = (per: number) => Math.floor(Math.min(anchor, views.length - 1) / per) * per

  const places = (v: DeviceView) => {
    const count = statsOf.get(v)?.locations ?? 0
    const text = count ? L(`${n(count)} vị trí`, `${n(count)} ${count === 1 ? 'location' : 'locations'}`) : L('Không có bản ghi vị trí', 'No location records')
    return <span className="dc-places" title={text}><MapPin size={13} aria-hidden="true" /><span aria-hidden="true">{count ? n(count) : '—'}</span><span className="sr-only">{text}</span></span>
  }

  /** open: undefined = thẻ luôn mở, tiêu đề chỉ là chữ. */
  const head = (v: DeviceView, open?: boolean, tab = false) => {
    const inner = (
      <>
        <span className="dc-badge" aria-hidden="true">{v.letter}</span>
        <span className="dc-name" title={v.name}>{v.name}</span>
        {v.full.error && (
          <span className="dc-warn" title={apiText(v.full.error, L)}><TriangleAlert size={13} aria-hidden="true" />
            <span className={tab ? 'sr-only' : undefined}>{L('Lỗi đọc', 'Read error')}</span></span>
        )}
        {!tab && places(v)}
        {!tab && open !== undefined && <ChevronDown className="dc-chevron" size={15} aria-hidden="true" />}
      </>
    )
    return open === undefined ? <div className="dc-head">{inner}</div>
      : <button type="button" className="dc-head" aria-expanded={open} onClick={() => setChosen(open && !tab ? null : v.device)}>{inner}</button>
  }

  const body = (v: DeviceView, d: Density, cut: number, cols = 2) => {
    const stats = statsOf.get(v) ?? null
    const list = figures(v, stats, L, n)
    const bad = Boolean(v.full.error) || v.full.source_errors.length > 0
    // Khoảng ngày đang xem không có gì thì vẫn giữ các ô để bấm được; lý do nằm trong title
    let line = '', none = L('Không có bản ghi', 'No record')
    if (!list.length) line = bad ? L('Không đọc được số liệu của máy này', 'This device’s readings could not be read') : v.total.locations ? L('Máy này chỉ có dữ liệu vị trí', 'This device only has location data') : L('Máy này không có dữ liệu', 'This device has no data')
    else if (!stats) none = bad ? L('Không có dữ liệu, có thể do lỗi đọc', 'No data here, maybe because of a read error') : L('Không có dữ liệu trong khoảng ngày này', 'No data in this date range')

    const big = list.filter(f => f.big), small = list.filter(f => !f.big)
    // Mục có tên hay gặp chiếm cả hàng; mức gọn thì mọi mục đều nửa hàng
    const wide = (f: Figure) => d.names && NAMED.has(f.key)
    const isPicked = (f: Figure) => picked?.device === v.device && picked.key === f.key
    // Hết chỗ: ô cuối thành "+N", bấm để xoay vòng qua các mục còn lại. Chưa xoay thì mở đúng lượt có mục đang vẽ biểu đồ
    const rows = Math.max(1, rowsOf(v, d, cols).line - cut), slots = rows * cols
    const cutting = cut > 0 && small.length > slots
    const turns = cutting ? Math.ceil(small.length / (slots - 1)) : 1
    const turn = cutting ? (turned[v.device] ?? Math.max(0, Math.floor(small.findIndex(isPicked) / (slots - 1)))) % turns : 0
    const shown = cutting ? small.slice(turn * (slots - 1), (turn + 1) * (slots - 1)) : small
    const rest = small.filter(f => !shown.includes(f))
    const said = (f: Figure) => `${f.label}: ${f.value ?? '—'}${f.names?.length ? ` (${f.names.join(', ')})` : ''}`
    const columns = { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }
    const cell = (f: Figure, children: ReactNode) => {
      const on = isPicked(f)
      return (
        <button type="button" className="dc-pick" aria-pressed={on} onClick={() => onPick(on ? null : { device: v.device, key: f.key })}
          title={[`${f.label}: ${f.value ?? none}`, f.title, f.names?.join(', '), on ? L('Bấm để đóng biểu đồ', 'Click to close the chart') : L('Bấm để xem biểu đồ', 'Click to see the chart')].filter(Boolean).join('\n')}>
          {children}
        </button>
      )
    }
    return (
      <div className="dc-body">
        {line ? <p className="dc-line" title={line}>{line}</p> : (
          <>
            {big.length > 0 && (
              <ul className="dc-big" style={columns}>
                {big.map(f => (
                  <li key={f.key}>{cell(f, <>
                    <span className="dc-label">{f.big && <f.big size={13} aria-hidden="true" />}<span>{f.label}</span></span>
                    <span className="dc-data"><span className="dc-value">{f.value ?? '—'}</span>
                      {f.names?.[0] && <span className="dc-names sensitive">{f.names[0]}</span>}</span>
                  </>)}</li>
                ))}
              </ul>
            )}
            {small.length > 0 && (
              <ul className="dc-small" style={columns}>
                {shown.map(f => (
                  <li key={f.key} className={wide(f) ? 'dc-wide' : undefined}>{cell(f, <>
                    <span className="dc-label">{f.label}</span>
                    <span className="dc-data">
                      {wide(f) && f.names && f.names.length > 0 && <span className="dc-names sensitive">{f.names.join(', ')}</span>}
                      <span className="dc-value">{f.value ?? '—'}</span>
                    </span>
                  </>)}</li>
                ))}
                {cutting && (
                  <li className="dc-more" style={{ gridArea: `${rows} / ${cols}` }}>
                    <button type="button" className={rest.some(isPicked) ? 'dc-has' : undefined} onClick={() => setTurned({ ...turned, [v.device]: (turn + 1) % turns })}
                      title={[...rest.map(said), L('Bấm để xem các mục này', 'Click to show these')].join('\n')}>
                      +{rest.length}<span className="sr-only"> {L('mục khác', 'more')}</span></button>
                  </li>
                )}
              </ul>
            )}
          </>
        )}
        {v.full.error && d.warn > 0 && <p className="dc-problem" title={apiText(v.full.error, L)}>{apiText(v.full.error, L)}</p>}
      </div>
    )
  }

  const pager = (start: number, per: number) => (
    <>
      <button type="button" className="dc-page" disabled={start === 0} onClick={() => setAnchor(start - per)} aria-label={L('Các máy trước', 'Previous devices')}><ChevronLeft size={16} aria-hidden="true" /></button>
      <button type="button" className="dc-page" disabled={start + per >= views.length} onClick={() => setAnchor(start + per)} aria-label={L('Các máy sau', 'Next devices')}><ChevronRight size={16} aria-hidden="true" /></button>
    </>
  )
  const color = (v: DeviceView) => ({ '--dc-color': v.color }) as CSSProperties

  let content: ReactNode = null
  let density = TIGHT
  if (size && views.length && size.w >= 330 && size.w > size.h) {
    // Khung ngang và thấp (điện thoại): tiêu đề xếp hàng, một thẻ mở bên dưới
    const all = views.length * (TAB_MIN + TAB_GAP) - TAB_GAP <= size.w
    const per = all ? views.length : Math.max(1, Math.floor((size.w - TAB_PAGER + TAB_GAP) / (TAB_MIN + TAB_GAP)))
    const start = pageStart(per)
    const page = views.slice(start, start + per)
    const open = pick(page) ?? page[0]
    const cols = size.w >= 520 ? 4 : 2
    const left = size.h - (BORDER + TIGHT.head) - TIGHT.gap - BORDER - CAPTION
    let cut = 0
    while (cut < 8 && bodyHeight(open, TIGHT, false, cut, cols) > left) cut++
    content = (
      <>
        <div className="dc-tabs">
          {page.map(v => <div key={v.device} className={`dc-card${v === open ? ' dc-on' : ''}`} style={color(v)}>{head(v, v === open, true)}</div>)}
          {!all && pager(start, per)}
        </div>
        {bodyHeight(open, TIGHT, false, cut, cols) <= left && (
          <section className="dc-card" style={color(open)} aria-label={open.name}>
            <p className="dc-caption"><b title={open.name}>{platformLabel(open.platform, L)} · {open.name}</b>{places(open)}</p>
            {body(open, TIGHT, cut, cols)}
          </section>
        )}
      </>
    )
  } else if (size && views.length) {
    const plan = planColumn(views, size.h, pick(views), warn)
    density = plan.density
    const { per, cut } = plan
    const start = pageStart(per)
    const page = views.slice(start, start + per)
    const one = pick(page)
    content = (
      <>
        {PLATFORMS.filter(p => page.some(v => v.platform === p)).map(p => {
          const total = views.filter(v => v.platform === p).length
          return (
            <section key={p} className="dc-group" aria-label={platformLabel(p, L)}>
              <h2 className="dc-platform"><i style={{ background: page.find(v => v.platform === p)?.color }} />{platformLabel(p, L)} · {n(total)} {L('máy', total === 1 ? 'phone' : 'phones')}</h2>
              {page.filter(v => v.platform === p).map(v => {
                const open = plan.open === 'all' || (plan.open === 'one' && v === one)
                return (
                  <article key={v.device} className="dc-card" style={color(v)} aria-label={v.name}>
                    {head(v, plan.open === 'one' ? open : undefined)}
                    {open && body(v, density, cut)}
                  </article>
                )
              })}
            </section>
          )
        })}
        {per < views.length && (
          <div className="dc-pager">
            <span>{L('Máy', 'Phones')} {page.length > 1 ? `${start + 1}–${start + page.length}` : start + 1} / {views.length}</span>
            {pager(start, per)}
          </div>
        )}
      </>
    )
  }
  const vars = Object.fromEntries((['group', 'head', 'big', 'line', 'gap', 'warn'] as const).map(k => [`--dc-${k}`, `${density[k]}px`]))
  return <div className="dc" ref={root} style={{ ...vars, '--dc-pad': `${density.pad / 2}px` } as CSSProperties}>{content}</div>
}
