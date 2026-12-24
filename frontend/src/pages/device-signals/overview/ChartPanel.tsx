import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, MouseEvent } from 'react'
import { List, MessageSquareText, X } from 'lucide-react'
import { fmtSize } from '../../../api'
import { eventText } from '../apiText'
import type { Tr } from '../types'
import { DAY, fmtDate, fmtHour, isoDay } from '../time'
import type { ChartBin, ChartModel, ChartStep, ChartUnit, DayRange, DeviceView } from './types'
import './chart.css'

// Đã kiểm với cả ba màu máy trong model.ts: người mù màu vẫn phân biệt được (ΔE thấp nhất 14,9), tương phản với nền trắng trên 3:1
const SECOND = '#7a2e8e'
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const ONE_ROW = 1000    // đủ rộng để tiêu đề nằm trên một hàng
const NARROW = 480      // hẹp hơn thì ghi chú xuống chân khung
const TOP_MIN = 560     // đủ rộng để có danh sách bên phải
const PAD_TOP = 8
const AXIS = 29         // hai hàng nhãn ngày
const BAR_MAX = 28

type Num = (v: number, digits?: number) => string
interface Scale { lo: number; hi: number; ticks: number[] }

const isEmpty = (b: ChartBin) => b.values.every(v => v === null)
const sumOf = (b: ChartBin) => b.values.reduce<number>((a, v) => a + (v ?? 0), 0)
const monthOf = (t: number) => { const d = new Date(t); return d.getUTCFullYear() * 12 + d.getUTCMonth() }
const monthsIn = (b: ChartBin) => monthOf(b.t1 - 1) - monthOf(b.t0) + 1

/** Cùng cách viết số với thẻ máy. */
function show(v: number | null, unit: ChartUnit, n: Num): string {
  if (v === null) return '—'
  if (unit === 'bytes') return fmtSize(Math.round(v))
  if (unit === 'metres') return v >= 1000 ? `${n(v / 1000, 1)} km` : `${n(v)} m`
  return unit === 'percent' ? `${n(v)} %` : unit === 'celsius' ? `${n(v, 1)} °C` : n(v)
}
function showSpan([lo = null, hi = null]: (number | null)[], unit: ChartUnit, n: Num): string {
  if (lo === null || hi === null) return '—'
  return lo === hi ? show(lo, unit, n) : `${n(lo, unit === 'celsius' ? 1 : 0)}–${show(hi, unit, n)}`
}

/** Các bước tròn 1, 2, 2,5, 5, 10... từ min trở lên. */
function* steps(min: number) {
  for (let p = 10 ** Math.floor(Math.log10(min)); ; p *= 10) for (const k of [1, 2, 2.5, 5]) if (k * p >= min) yield k * p
}
const upTo = (from: number, to: number, step: number) => Array.from({ length: Math.floor((to - from) / step + 1e-6) + 1 }, (_, i) => from + i * step)

/** Trục đứng với 2 đến 4 vạch ở số tròn. Chỉ gọi khi có ít nhất một cột có số. */
function scaleOf({ form, unit, bins }: ChartModel): Scale {
  if (unit === 'percent') return { lo: 0, hi: 100, ticks: [0, 50, 100] }
  if (form === 'range') {
    const all = bins.flatMap(b => b.values.filter(v => v !== null))
    const min = Math.min(...all), max = Math.max(...all)
    for (const s of steps(1)) {
      const lo = Math.floor(min / s) * s, hi = Math.max(lo + s, Math.ceil(max / s) * s)
      if ((hi - lo) / s <= 3) return { lo, hi, ticks: upTo(lo, hi, s) }
    }
  }
  const max = Math.max(...bins.map(sumOf))
  if (max <= 0) return { lo: 0, hi: 1, ticks: [0, 1] }
  // Byte và mét chia vạch theo đúng đơn vị sẽ in ra
  const per = unit === 'bytes' ? 1024 ** Math.min(4, Math.max(0, Math.floor(Math.log2(max) / 10))) : unit === 'metres' && max >= 1000 ? 1000 : 1
  for (const s of steps(per > 1 ? 0.5 : 1)) {
    if (per === 1 && !Number.isInteger(s)) continue
    if (max / per / s < 4) return { lo: 0, hi: Math.max(max, s * per), ticks: upTo(0, Math.max(max / per, s), s).map(v => v * per) }
  }
  return { lo: 0, hi: max, ticks: [0, max] }
}
function tickText(v: number, unit: ChartUnit, top: number, n: Num, lang: string): string {
  if (unit === 'bytes') return v === 0 ? '0' : fmtSize(v).replace('.0 ', ' ')
  if (unit === 'metres') return v === 0 ? '0' : top >= 1000 ? `${n(v / 1000, 1)} km` : `${n(v)} m`
  if (unit === 'percent' || unit === 'celsius') return show(v, unit, n)
  return v < 1e6 ? n(v) : v.toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US', { notation: 'compact', compactDisplay: lang === 'vi' ? 'long' : 'short', maximumFractionDigits: 1 })
}

/** Nhãn dưới mỗi cột, cùng kiểu với dải ngày: số ngày, tháng, hoặc năm; cột giờ thì ghi giờ. months: số tháng của cột dài nhất. */
function binText(b: ChartBin, step: ChartStep, months: number, width: number, lang: string): string {
  const iso = isoDay(b.t0), m = +iso.slice(5, 7)
  if (step === 'hour') return fmtHour(b.t0).slice(0, 2)
  if (step !== 'month') return iso.slice(8, 10)
  if (months >= 12) return iso.slice(0, 4)
  const name = (k: number) => (lang === 'vi' ? `T${k}` : EN_MONTHS[k - 1])
  if (monthsIn(b) > 1 && width >= 52) return `${name(m)}–${name(new Date(b.t1 - 1).getUTCMonth() + 1)}`
  return width < 27 ? String(m) : name(m)
}
/** Hàng nhãn thứ hai: ngày cho cột giờ, tháng cho cột ngày và tuần, năm cho cột tháng. */
function groupsOf(bins: ChartBin[], step: ChartStep, months: number, width: number, lang: string) {
  if (months >= 12) return []
  const key = (b: ChartBin) => isoDay(b.t0).slice(0, step === 'hour' ? 10 : step === 'month' ? 4 : 7)
  const starts = bins.flatMap((b, i) => (i === 0 || key(bins[i - 1]) !== key(b) ? [i] : []))
  return starts.map((at, i) => {
    const room = ((starts[i + 1] ?? bins.length) - at) * width - 4
    const [year, month = '1'] = key(bins[at]).split('-')
    const short = lang === 'vi' ? `T${+month}` : EN_MONTHS[+month - 1]
    const names = step === 'hour' ? [fmtDate(bins[at].t0), fmtDate(bins[at].t0).slice(0, 5)]
      : step === 'month' ? [year, `'${year.slice(2)}`] : [lang === 'vi' ? `${short}/${year}` : `${short} ${year}`, short, String(+month)]
    return { at, text: names.find(s => s.length * 6.2 <= room) ?? '' }
  })
}

/** Cột tròn hai góc trên. */
function column(x: number, y: number, w: number, h: number, r: number): string {
  const k = Math.min(r, w / 2, h)
  return `M${x} ${y + h}V${y + k}q0 ${-k} ${k} ${-k}h${w - 2 * k}q${k} 0 ${k} ${k}V${y + h}Z`
}

/** Biểu đồ của một số liệu trên thẻ máy, lấp đầy khung do trang cha đặt. Không bao giờ cuộn. */
export function ChartPanel({ view, model, label, range, onRange, onClose, onRead, L, lang }: {
  view: DeviceView; model: ChartModel; label: string; range: DayRange
  onRange: (r: DayRange) => void; onClose: () => void; onRead?: () => void; L: Tr; lang: string
}) {
  const card = useRef<HTMLElement>(null)
  const plot = useRef<HTMLDivElement>(null)
  const tip = useRef<HTMLDivElement>(null)
  const id = useId()
  const [size, setSize] = useState({ card: 0, w: 0, h: 0 })
  const [active, setActive] = useState<number | null>(null)
  const [seen, setSeen] = useState(model)
  if (seen !== model) { setSeen(model); setActive(null) }

  useLayoutEffect(() => {
    const c = card.current, p = plot.current
    if (!c || !p) return
    const measure = () => setSize(old => {
      const next = { card: c.clientWidth, w: p.clientWidth, h: p.clientHeight }
      return old.card === next.card && old.w === next.w && old.h === next.h ? old : next
    })
    const watch = new ResizeObserver(measure)
    watch.observe(c); watch.observe(p)
    measure()
    return () => watch.disconnect()
  }, [])

  // Esc đóng biểu đồ dù con trỏ đang ở đâu, trừ khi nơi đó tự dùng phím này (ô nhập ngày, dải ngày)
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.repeat || e.defaultPrevented || (e.target instanceof Element && e.target.closest('input, textarea, select'))) return
      close.current()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const { form, unit, step, series, bins, totals, undated, top } = model
  const n: Num = (v, digits = 0) => v.toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US', { maximumFractionDigits: digits })
  const colors = [view.color, SECOND]
  const none = bins.every(isEmpty)   // kể cả khi không có cột nào
  const gaps = !none && bins.some(isEmpty)
  const scale = useMemo(() => (none ? null : scaleOf(model)), [model, none])
  // Kỳ rất dài: một cột gộp nhiều tháng dù step vẫn là month. Cột đầu và cuối có thể bị cắt ngắn.
  const months = useMemo(() => (step === 'month' ? Math.max(1, ...bins.map(monthsIn)) : 1), [bins, step])

  const ticks = scale?.ticks.map(v => ({ v, text: tickText(v, unit, scale.hi, n, lang) })) ?? []
  const left = Math.ceil(Math.max(0, ...ticks.map(t => t.text.length)) * 6.3) + 10
  const width = Math.max(0, size.w - left) / Math.max(1, bins.length)
  const height = Math.max(0, size.h - PAD_TOP - AXIS)
  const base = PAD_TOP + height
  const yOf = (v: number) => (scale ? base - ((v - scale.lo) / (scale.hi - scale.lo)) * height : base)
  const bar = Math.max(1, Math.min(BAR_MAX, width * 0.68))
  const lit = Math.min(width, 64)
  const barX = (i: number) => left + (i + 0.5) * width - bar / 2
  const groups = useMemo(() => groupsOf(bins, step, months, width, lang), [bins, step, months, width, lang])
  // Cột hẹp thì cách vài cột mới ghi một nhãn
  const need = months >= 12 ? 32 : 19
  const every = (step === 'hour' ? [1, 2, 3, 4, 6, 12] : [1, 2, 3, 5, 7, 14]).find(k => k * width >= need) ?? Math.ceil(need / Math.max(width, 0.1))

  /** Các ngày của cột, không vượt ra ngoài khoảng đang xem. */
  const daysOf = (b: ChartBin): DayRange => {
    const a = isoDay(b.t0), z = isoDay(b.t1 - 1)
    return { from: range.from && a < range.from ? range.from : a, to: range.to && z > range.to ? range.to : z }
  }
  const period = (b: ChartBin) => {
    if (step === 'hour') return `${fmtDate(b.t0)}, ${fmtHour(b.t0)}–${b.t1 % DAY === 0 ? '24:00' : fmtHour(b.t1)}`
    const d = daysOf(b), a = fmtDate(Date.parse(d.from)), z = fmtDate(Date.parse(d.to))
    return a === z ? a : `${a} – ${z}`
  }
  const noRecord = L('không có bản ghi', 'no record')
  const rangeName = L('Thấp nhất – cao nhất', 'Lowest – highest')
  const lines = (b: ChartBin) => isEmpty(b) ? []
    : form === 'range' ? [{ name: rangeName, text: showSpan(b.values, unit, n) }]
      : series.map((s, k) => ({ name: s.label, text: b.values[k] === null ? noRecord : show(b.values[k], unit, n) }))
  const describe = (b: ChartBin) => `${period(b)}: ${lines(b).map(l => `${l.name} ${l.text}`).join(', ') || noRecord}`

  const canZoom = step !== 'hour' && bins.length > 1
  const zoom = (i: number) => { if (canZoom && bins[i]) onRange(daysOf(bins[i])) }
  const at = (x: number) => {
    const box = plot.current?.getBoundingClientRect()
    const i = box && width > 0 ? Math.floor((x - box.left - left) / width) : -1
    return i >= 0 && i < bins.length ? i : null
  }
  const onClick = (e: MouseEvent) => {
    const i = at(e.clientX)
    if (i === null) return
    // Màn hình cảm ứng không rê được: chạm lần đầu để xem số, chạm lần nữa mới thu khoảng ngày
    if ((e.nativeEvent as globalThis.PointerEvent).pointerType === 'touch' && i !== active) setActive(i)
    else zoom(i)
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const last = bins.length - 1
    const next = { ArrowLeft: active === null ? last : Math.max(0, active - 1), ArrowRight: active === null ? 0 : Math.min(last, active + 1), Home: 0, End: last }[e.key]
    if (next !== undefined) setActive(next)
    else if ((e.key === 'Enter' || e.key === ' ') && active !== null) zoom(active)
    else return
    e.preventDefault()
  }

  // Chú thích nằm cạnh cột, luôn trọn trong khung
  const shown = active === null ? undefined : bins[active]
  useLayoutEffect(() => {
    const t = tip.current, c = card.current, p = plot.current
    if (!t || !c || !p || active === null) return
    const x = p.getBoundingClientRect().left - c.getBoundingClientRect().left - c.clientLeft + barX(active)
    const right = x + bar + 8, room = c.clientWidth - t.offsetWidth - 6
    t.style.left = `${Math.max(6, right <= room ? right : Math.min(room, x - 8 - t.offsetWidth))}px`
    t.style.top = `${Math.max(4, Math.min(c.clientHeight - t.offsetHeight - 4, p.getBoundingClientRect().top - c.getBoundingClientRect().top + 4))}px`
  })

  const oneRow = size.card >= ONE_ROW
  const narrow = size.card < NARROW
  const stepNote = {
    hour: L('mỗi cột 1 giờ', '1 hour per column'), day: L('mỗi cột 1 ngày', '1 day per column'), week: L('mỗi cột 1 tuần', '1 week per column'),
    month: months === 1 ? L('mỗi cột 1 tháng', '1 month per column')
      : months % 12 === 0 ? L(`mỗi cột ${months / 12} năm`, `${months / 12} ${months === 12 ? 'year' : 'years'} per column`) : L(`mỗi cột ${months} tháng`, `${months} months per column`),
  }[step]
  const one = undated === 1
  const undatedFull = L(`${n(undated)} bản ghi không rõ ngày nên không vẽ`, `${n(undated)} ${one ? 'record has' : 'records have'} no date and ${one ? 'is' : 'are'} not drawn`)
  const totalList = form === 'range' ? [{ name: rangeName, text: showSpan(totals, unit, n) }]
    // Một dãy mà tên khác tên số liệu (Wi-Fi chỉ có lần nối được) thì phải nói rõ đang đếm gì
    : series.map((s, k) => ({ name: series.length > 1 || s.label !== label ? s.label : L('Tổng', 'Total'), text: show(totals[k] ?? null, unit, n) }))
  const totalsRow = (
    <dl className="cp-totals">
      {totalList.map((t, k) => (
        <div key={k} title={`${t.name}: ${t.text}`}>
          <dt>{series.length > 1 && <i style={{ background: colors[k] }} />}{t.name}</dt><dd>{t.text}</dd>
        </div>
      ))}
    </dl>
  )
  const notes = !none && (
    <p className="cp-notes">
      <span>{stepNote}</span>
      {gaps && <span><i className="cp-gap-key" />{oneRow ? noRecord : L('không bản ghi', 'no record')}</span>}
      {undated > 0 && <span className="cp-undated" title={undatedFull}>{oneRow ? undatedFull : L(`${n(undated)} không ngày, không vẽ`, `${n(undated)} undated, not drawn`)}</span>}
    </p>
  )

  const rows = size.card >= TOP_MIN ? top.slice(0, Math.max(0, Math.floor((size.h - 18) / 19))) : []
  const most = Math.max(1, ...top.map(t => t.count))

  return (
    <section ref={card} className="cp" aria-label={`${label}, ${view.name}`} style={{ '--c': view.color } as CSSProperties}>
      <header className="cp-head">
        <span className="cp-badge" aria-hidden="true">{view.letter}</span>
        <h3><b title={view.name}>{view.name}</b><span title={label}>{label}</span></h3>
        {oneRow && <>{totalsRow}{notes}</>}
        {onRead && <button type="button" className="cp-read" onClick={onRead}>{model.key === 'sms' ? <MessageSquareText size={14} aria-hidden="true" /> : <List size={14} aria-hidden="true" />}
          {model.key === 'sms' ? L('Đọc tin nhắn', 'Read messages') : L('Xem từng cuộc gọi', 'See each call')}</button>}
        <button type="button" className="cp-close" aria-label={L('Đóng biểu đồ', 'Close chart')} title={L('Đóng (Esc)', 'Close (Esc)')} onClick={onClose}><X size={16} aria-hidden="true" /></button>
      </header>
      {!oneRow && <div className="cp-sub">{totalsRow}{!narrow && notes}</div>}

      <div className="cp-body">
        <div className="cp-plot" ref={plot}>
          {none && <p className="cp-none">{undated > 0 ? undatedFull : L('Không có bản ghi trong khoảng ngày này', 'No records in this date range')}</p>}
          {scale && size.w > 0 && height > 0 && (
            <>
              <svg width={size.w} height={size.h} aria-hidden="true">
                <defs>
                  <pattern id={id} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                    <rect width="5" height="5" className="cp-gap-back" /><rect width="1.2" height="5" className="cp-gap-line" />
                  </pattern>
                </defs>
                {/* Các cột trống liền nhau gộp thành một mảng */}
                {bins.map((b, i) => {
                  if (!isEmpty(b) || (i > 0 && isEmpty(bins[i - 1]))) return null
                  const end = bins.findIndex((x, k) => k > i && !isEmpty(x))
                  return <rect key={b.t0} x={left + i * width} y={PAD_TOP} width={((end < 0 ? bins.length : end) - i) * width} height={height} fill={`url(#${id})`} />
                })}
                {ticks.map(({ v, text }) => (
                  <g key={v}>
                    <line x1={left} x2={size.w} y1={Math.round(yOf(v)) + 0.5} y2={Math.round(yOf(v)) + 0.5} className={v === scale.lo ? 'cp-base' : 'cp-grid'} />
                    <text x={left - 6} y={yOf(v) + 4} textAnchor="end">{text}</text>
                  </g>
                ))}
                {active !== null && <rect x={left + (active + 0.5) * width - lit / 2} y={PAD_TOP} width={lit} height={height + 15} className="cp-active" />}
                {bins.map((b, i) => {
                  const x = barX(i)
                  if (isEmpty(b)) return null
                  if (form === 'range') {
                    const lo = b.values[0] ?? b.values[1] ?? 0, hi = b.values[1] ?? lo
                    const h = Math.max(4, yOf(lo) - yOf(hi))
                    return <rect key={b.t0} x={x} y={Math.max(PAD_TOP, Math.min(base - h, (yOf(lo) + yOf(hi) - h) / 2))} width={bar} height={h} rx={Math.min(3, bar / 2)} fill={view.color} />
                  }
                  // Đo được mà bằng 0: vạch ngang ngay trên trục, khác hẳn mảng gạch chéo của cột trống
                  if (sumOf(b) === 0) return <rect key={b.t0} x={x} y={base - 3} width={bar} height={3} className="cp-zero" />
                  // Hai phần chồng lên nhau: nhận + gửi, được + lỗi đều có tổng có nghĩa. Số rất nhỏ vẫn phải thấy được.
                  const parts = b.values.flatMap((v, k) => (v ? [{ k, h: Math.max(2, (v / scale.hi) * height) }] : []))
                  const over = Math.max(0, parts.reduce((a, p) => a + p.h, 1.5 * (parts.length - 1)) - height)
                  const tall = parts.reduce((a, p) => (p.h > a.h ? p : a))
                  tall.h -= over
                  let y = base
                  return parts.map(({ k, h }, p) => {
                    y -= h + (p > 0 ? 1.5 : 0)
                    return <path key={`${b.t0}-${k}`} d={column(x, y, bar, h, p === parts.length - 1 ? 3 : 0)} fill={colors[k]} />
                  })
                })}
                {groups.map(g => g.at > 0 && <line key={g.at} x1={left + g.at * width} x2={left + g.at * width} y1={width < 16 ? base + 15 : base} y2={size.h} className="cp-start" />)}
                {bins.map((b, i) => {
                  const x = left + (i + 0.5) * width, text = i % every === 0 ? binText(b, step, months, width, lang) : ''
                  return text && x + text.length * 3.1 <= size.w + 1 && <text key={b.t0} x={x} y={base + 13} textAnchor="middle">{text}</text>
                })}
                {groups.map(g => g.text && <text key={g.at} x={left + g.at * width + 3} y={base + 26} className="cp-group">{g.text}</text>)}
              </svg>
              <div className={`cp-hits${canZoom ? ' is-zoom' : ''}`} role="listbox" tabIndex={0} aria-orientation="horizontal"
                aria-label={canZoom ? L(`${label}: dùng phím mũi tên để xem từng cột, Enter để chỉ xem khoảng đó`, `${label}: arrow keys move between columns, Enter shows only that period`) : L(`${label}: dùng phím mũi tên để xem từng cột`, `${label}: arrow keys move between columns`)}
                aria-activedescendant={active === null ? undefined : `${id}-${active}`}
                onKeyDown={onKeyDown} onBlur={() => setActive(null)} onClick={onClick}
                onPointerMove={e => { if (e.pointerType === 'mouse') setActive(at(e.clientX)) }}
                onPointerLeave={e => { if (e.pointerType === 'mouse') setActive(null) }}>
                {bins.map((b, i) => <span key={b.t0} id={`${id}-${i}`} role="option" aria-selected={i === active} aria-label={describe(b)} style={{ left: left + i * width, width }} />)}
              </div>
            </>
          )}
        </div>
        {rows.length > 0 && (
          <div className="cp-top">
            <h4>{L('Gặp nhiều nhất', 'Most frequent')}</h4>
            <ul>
              {rows.map((t, i) => (
                <li key={i}>
                  <span className="cp-top-name sensitive" title={eventText(model.key, t.name, L)}>{eventText(model.key, t.name, L)}</span>
                  <span className="cp-top-bar" aria-hidden="true"><i style={{ width: `${(t.count / most) * 100}%` }} /></span>
                  <span className="cp-top-count">{n(t.count)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {narrow && notes}

      {shown && active !== null && (
        <div className="cp-tip" ref={tip} aria-hidden="true">
          <b>{period(shown)}</b>
          {lines(shown).map((l, k) => <div key={k}>{series.length > 1 && <i style={{ background: colors[k] }} />}<span>{l.name}</span><strong>{l.text}</strong></div>)}
          {isEmpty(shown) && <div>{L('Không có bản ghi', 'No record')}</div>}
          {canZoom && <em>{L('Bấm để chỉ xem khoảng này', 'Click to show only this period')}</em>}
        </div>
      )}
    </section>
  )
}
