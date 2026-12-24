import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, ZoomOut } from 'lucide-react'
import type { DayRange, Tr } from '../types'
import { metricLabel } from '../data'
import { DAY, fmtDate, isoDay, parseTs } from '../time'
import { platformLabel, statsIn } from './model'
import type { DeviceView, Platform, Stats } from './types'
import './strip.css'

const COL_MAX = 48
const MEDIUM = 1180
const ORDER: Platform[] = ['android', 'iphone', 'other']
const WHOLE: DayRange = { from: '', to: '' }
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const showDay = (d: string) => { const t = parseTs(d); return t === null ? d : fmtDate(t) }
const plus = (d: string, n: number) => { const t = parseTs(d); return t === null ? d : isoDay(t + n * DAY) }
/** Số ngày lịch từ a đến b, tính cả hai đầu. */
const span = (a: string, b: string) => { const x = parseTs(a), y = parseTs(b); return x === null || y === null ? 0 : Math.round((y - x) / DAY) + 1 }

type Unit = 'day' | 'week' | 'month' | 'quarter' | 'year'
// Quý và năm chỉ dùng khi màn hình quá hẹp so với kỳ dữ liệu
const UNITS: { unit: Unit; days: number; min: number }[] = [
  { unit: 'day', days: 1, min: 14 }, { unit: 'week', days: 7, min: 13 }, { unit: 'month', days: 30, min: 14 },
  { unit: 'quarter', days: 91, min: 16 }, { unit: 'year', days: 365, min: 28 },
]
/** Một cột: trọn một ngày, tuần (từ thứ Hai), tháng... */
interface Bin { lo: string; hi: string }
interface Window extends Bin { unit: Unit }

function binOf(d: string, unit: Unit): Bin {
  if (unit === 'day') return { lo: d, hi: d }
  const t = parseTs(d) ?? 0
  if (unit === 'week') { const lo = isoDay(t - ((new Date(t).getUTCDay() + 6) % 7) * DAY); return { lo, hi: plus(lo, 6) } }
  const y = +d.slice(0, 4), m = +d.slice(5, 7) - 1
  const size = unit === 'month' ? 1 : unit === 'quarter' ? 3 : 12
  const start = Math.floor(m / size) * size
  return { lo: isoDay(Date.UTC(y, start, 1)), hi: isoDay(Date.UTC(y, start + size, 0)) }
}
function binsOf({ lo, hi, unit }: Window): Bin[] {
  const out: Bin[] = []
  for (let b = binOf(lo, unit); b.lo <= hi; b = binOf(plus(b.hi, 1), unit)) out.push(b)
  return out
}

/** Phần thời gian vẽ trên dải: khoảng đang chọn cộng một ít hai bên, chia cột nhỏ nhất mà vẫn vừa chiều ngang. */
function fitWindow(from: string, to: string, first: string, last: string, room: number): Window {
  const whole = from <= first && to >= last
  const length = span(from, to)
  const wanted = Math.min(45, Math.floor(room / 26))
  for (const { unit, days, min } of UNITS) {
    const around = whole ? 0 : Math.max(Math.ceil(length * 0.12), Math.ceil((wanted - length) / 2), days, 3)
    const a = plus(from, -around), b = plus(to, around)
    const win = { lo: a < first ? first : a, hi: b > last ? last : b, unit }
    if (unit === 'year' || (span(win.lo, win.hi) / days <= room / min + 2 && binsOf(win).length * min <= room)) return win
  }
  return { lo: first, hi: last, unit: 'year' }
}

interface Mark { key: string; at: number; label: string }
/** Nhãn hàng dưới: tháng cho cột ngày/tuần, năm cho cột tháng/quý. */
function groupMarks(bins: Bin[], unit: Unit, width: number, lang: string): Mark[] {
  if (unit === 'year') return []
  const byMonth = unit === 'day' || unit === 'week'
  const key = (b: Bin) => b.lo.slice(0, byMonth ? 7 : 4)
  const starts = bins.flatMap((b, i) => (i === 0 || key(bins[i - 1]) !== key(b) ? [i] : []))
  return starts.map((at, i) => {
    const room = ((starts[i + 1] ?? bins.length) - at) * width - 3 + (i === starts.length - 1 ? 8 : 0)
    const [year, month] = bins[at].lo.split('-')
    const short = lang === 'vi' ? `T${+month}` : EN_MONTHS[+month - 1]
    const names = byMonth ? [lang === 'vi' ? `${short}/${year}` : `${short} ${year}`, short, String(+month)] : [year, `'${year.slice(2)}`]
    return { key: bins[at].lo, at, label: names.find(n => n.length * 6.2 <= room) ?? '' }
  })
}
function binLabel(b: Bin, unit: Unit, width: number, lang: string): string {
  const m = +b.lo.slice(5, 7)
  if (unit === 'month') return width < 27 ? String(m) : lang === 'vi' ? `T${m}` : EN_MONTHS[m - 1]
  if (unit === 'quarter') return `Q${(m + 2) / 3}`
  return unit === 'year' ? b.lo.slice(0, 4) : b.lo.slice(8, 10)
}

/** Loại dữ liệu có trong khoảng, kèm số lượng khi đếm được. */
function kinds(s: Stats, L: Tr, lang: string): string {
  const num = (v: number) => v.toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US', { maximumFractionDigits: 1 })
  const out: string[] = []
  if (s.locations > 0) out.push(L(`${num(s.locations)} vị trí`, `${num(s.locations)} ${s.locations === 1 ? 'location' : 'locations'}`))
  for (const [m, x] of Object.entries(s.extra)) out.push(`${metricLabel(m, L).toLowerCase()} (${num(x.count)})`)
  if (s.battery) out.push(L('pin', 'battery'))
  if (s.temp) out.push(L('nhiệt độ pin', 'battery temperature'))
  if (s.screenOn !== null) out.push(L(`bật màn hình (${num(s.screenOn)})`, `screen on (${num(s.screenOn)})`))
  if (s.wifi) out.push(L(`kết nối Wi-Fi (${num(s.wifi.ok)} được${s.wifi.fail === null ? '' : `, ${num(s.wifi.fail)} lỗi`})`, `Wi-Fi connections (${num(s.wifi.ok)} ok${s.wifi.fail === null ? '' : `, ${num(s.wifi.fail)} failed`})`))
  if (s.rx !== null || s.tx !== null) out.push(L('lưu lượng mạng', 'network traffic'))
  if (s.steps !== null) out.push(L(`${num(s.steps)} bước`, `${num(s.steps)} steps`))
  if (s.distance !== null) out.push(L(`quãng đường ${num(s.distance / 1000)} km`, `${num(s.distance / 1000)} km travelled`))
  if (s.floors !== null) out.push(L(`đã leo ${num(s.floors)} tầng`, `${num(s.floors)} floors climbed`))
  return out.join(', ') || L('có dữ liệu', 'has data')
}

/** Đọc ngày/tháng/năm; sai hoặc gõ dở thì null. */
function readDay(text: string): string | null {
  const m = /^\s*(\d{1,2})[/.\-\s](\d{1,2})[/.\-\s](\d{4})\s*$/.exec(text)
  if (!m || +m[3] < 1900) return null
  const t = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]))
  return t.getUTCMonth() === +m[2] - 1 && t.getUTCDate() === +m[1] ? t.toISOString().slice(0, 10) : null
}

/** Ô chọn ngày. Luôn viết ngày/tháng/năm: ô type="date" hiện theo ngôn ngữ trình duyệt nên 01/02 dễ bị đọc nhầm. */
function DateField({ label, pick, value, min, max, onDate }: {
  label: string; pick: string; value: string; min: string; max: string; onDate: (d: string) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const calendar = useRef<HTMLInputElement>(null)
  const commit = (d: string | null) => {
    setDraft(null)
    if (!d) return
    const inside = d < min ? min : d > max ? max : d
    if (inside !== value) onDate(inside)
  }
  return (
    <span className="strip-date">
      <label><span>{label}</span>
        <input type="text" inputMode="numeric" placeholder="dd/mm/yyyy" maxLength={10} disabled={!min} value={draft ?? (value && showDay(value))}
          onChange={e => setDraft(e.target.value)} onBlur={() => { if (draft !== null) commit(readDay(draft)) }}
          onKeyDown={e => { if (e.key === 'Enter' && draft !== null) commit(readDay(draft)); else if (e.key === 'Escape') setDraft(null) }} /></label>
      <button type="button" aria-label={pick} title={pick} disabled={!min} onClick={() => calendar.current?.showPicker?.()}><CalendarDays size={14} aria-hidden="true" /></button>
      <input ref={calendar} className="strip-calendar" type="date" tabIndex={-1} aria-hidden="true" value={value} min={min} max={max}
        onChange={e => { if (e.target.value >= min && e.target.value <= max) commit(e.target.value) }} />
    </span>
  )
}

/** Dải ngày dưới bản đồ: chọn khoảng thời gian cho cả trang. Mỗi hàng một máy, mỗi cột một ngày,
    tuần hoặc tháng tuỳ độ dài đang xem, nên luôn vừa chiều ngang. Chọn một khoảng thì phóng to vào khoảng đó. */
export function DayStrip({ views, days, range, onRange, L, lang }: {
  views: DeviceView[]; days: string[]; range: DayRange; onRange: (r: DayRange) => void; L: Tr; lang: string
}) {
  const card = useRef<HTMLElement>(null)
  const plot = useRef<HTMLDivElement>(null)
  const tip = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ card: 0, plot: 0 })
  const [active, setActive] = useState<string | null>(null)  // con trỏ bàn phím, một ngày trong cột
  const [pivot, setPivot] = useState<Bin | null>(null)       // đầu cố định khi kéo dài khoảng
  const [drag, setDrag] = useState<{ a: Bin; b: Bin } | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [keyed, setKeyed] = useState(false)

  useLayoutEffect(() => {
    const c = card.current, p = plot.current
    if (!c || !p) return
    const measure = () => setSize(old => (old.card === c.clientWidth && old.plot === p.clientWidth ? old : { card: c.clientWidth, plot: p.clientWidth }))
    const watch = new ResizeObserver(measure)
    watch.observe(c); watch.observe(p)
    measure()
    return () => watch.disconnect()
  }, [])

  const first = days[0] ?? '', last = days[days.length - 1] ?? ''
  const from = range.from || first, to = range.to || last
  const whole = from <= first && to >= last
  const clamp = (d: string) => (d < first ? first : d > last ? last : d)

  const room = size.plot
  const [win, setWin] = useState<Window | null>(null)
  const bins = useMemo(() => (win ? binsOf(win) : []), [win])
  const unit = win?.unit ?? 'day'
  const width = bins.length ? Math.min(COL_MAX, room / bins.length) : 0

  // Đổi khoảng hay đổi kích thước: phóng lại. Khoảng mới vẫn nằm gọn trong phần đang xem thì giữ yên, cột không nhảy chỗ.
  const [seen, setSeen] = useState('')
  const now = [from, to, first, last, room].join('|')
  if (seen !== now && room > 0 && first) {
    setSeen(now)
    if (pivot && clamp(pivot.lo) !== from && clamp(pivot.hi) !== to) setPivot(null)
    const next = fitWindow(from, to, first, last, room)
    const a = bins[0]?.lo ?? '', b = bins[bins.length - 1]?.hi ?? ''
    const same = seen.endsWith(`|${first}|${last}|${room}`) && win?.unit === next.unit
    if (whole || !same || !(from > a || a <= first) || !(to < b || b >= last) || from < a || to > b) setWin(next)
  }

  const lanes = useMemo(() => {
    const groups = ORDER.map(p => ({ platform: p, views: views.filter(v => v.platform === p) })).filter(g => g.views.length > 0)
    return { groups, flat: groups.flatMap((g, i) => g.views.map((view, k) => ({ view, opens: i > 0 && k === 0 }))) }
  }, [views])

  /** Mỗi máy, mỗi cột: số ngày có dữ liệu và có vị trí hay không. */
  const cells = useMemo(() => lanes.flat.map(({ view }) => {
    const out = bins.map(() => ({ days: 0, pin: false }))
    let i = 0
    for (const [d, s] of [...view.days].sort(([a], [b]) => (a < b ? -1 : 1))) {
      while (i < bins.length && bins[i].hi < d) i++
      if (i === bins.length) break
      if (d < bins[i].lo) continue
      out[i].days++
      if (s.locations > 0) out[i].pin = true
    }
    return out
  }), [lanes, bins])
  const marks = useMemo(() => groupMarks(bins, unit, width, lang), [bins, unit, width, lang])

  const cursor = bins.find(b => active !== null && active >= b.lo && active <= b.hi)
    ?? bins.findLast(b => !whole && b.lo <= to && b.hi >= from) ?? bins[bins.length - 1] ?? null
  const tipBin = bins.find(b => b.lo === hover) ?? (keyed ? cursor : null)

  // Khung chú thích nằm trên thẻ, luôn trọn trong cửa sổ
  useLayoutEffect(() => {
    const t = tip.current, c = card.current
    const col = tipBin ? plot.current?.querySelector(`[data-bin="${tipBin.lo}"]`) : null
    if (!t || !c || !col) return
    const r = col.getBoundingClientRect()
    const x = Math.min(r.left + r.width / 2 - t.offsetWidth / 2, window.innerWidth - t.offsetWidth - 8)
    t.style.left = `${Math.max(8, x)}px`
    t.style.top = `${Math.max(8, c.getBoundingClientRect().top - t.offsetHeight - 6)}px`
  })

  /** Chọn trọn cả kỳ thì trả về khoảng mở, để điểm không rõ thời điểm vẫn hiện. */
  const commit = (a: string, b: string) => {
    const lo = a < b ? a : b, hi = a < b ? b : a
    onRange(lo <= first && hi >= last ? WHOLE : { from: lo, to: hi })
  }
  /** Chọn từ cột a đến cột b, đúng các ngày của cột. */
  const pick = (a: Bin, b: Bin) => {
    setPivot(a)
    setActive(clamp(b.lo < a.lo ? b.lo : b.hi))
    commit(clamp(a.lo < b.lo ? a.lo : b.lo), clamp(a.hi > b.hi ? a.hi : b.hi))
  }
  const setEnd = (end: 'from' | 'to') => (d: string) => (end === 'from' ? commit(d, to) : commit(from, d))

  const colAt = (x: number): Bin | null => {
    const box = plot.current?.querySelector('.strip-days')?.getBoundingClientRect()
    return box && width > 0 ? bins[Math.max(0, Math.min(bins.length - 1, Math.floor((x - box.left) / width)))] ?? null : null
  }
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !e.isPrimary) return
    const b = colAt(e.clientX)
    if (!b) return
    setKeyed(false)
    e.currentTarget.setPointerCapture(e.pointerId)
    const fixed = pivot ?? (whole ? b : b.lo < from ? { lo: to, hi: to } : { lo: from, hi: from })
    setDrag({ a: e.shiftKey ? fixed : b, b })
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const b = colAt(e.clientX)
    if (e.pointerType === 'mouse') setHover(b?.lo ?? null)
    if (drag && b && b.lo !== drag.b.lo) setDrag({ a: drag.a, b })
  }
  const onPointerUp = () => { if (drag) { setDrag(null); pick(drag.a, drag.b) } }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !cursor || !win) return
    const next = { ArrowLeft: plus(cursor.lo, -1), ArrowRight: plus(cursor.hi, 1), Home: first, End: last }[e.key]
    if (next !== undefined) {
      const d = clamp(next), b = binOf(d, unit)
      if (e.shiftKey) pick(pivot ?? cursor, b)
      else {
        setActive(d); setPivot(b)
        // Ra khỏi phần đang xem thì dời cả phần đó theo
        const off = d < win.lo ? 1 - span(d, win.lo) : d > win.hi ? span(win.hi, d) - 1 : 0
        if (off && !bins.some(x => x.lo === b.lo)) setWin({ lo: plus(win.lo, off), hi: plus(win.hi, off), unit })
      }
    } else if (e.key === 'Enter' || e.key === ' ') pick(cursor, cursor)
    else if (e.key === 'Escape') { setDrag(null); setPivot(null); onRange(WHOLE) }
    else return
    e.preventDefault()
    setHover(null)
    setKeyed(e.key !== 'Escape')
  }

  // Lùi hoặc tiến đúng bằng độ dài khoảng đang chọn, không ra ngoài kỳ có dữ liệu
  const length = span(from, to)
  const step = (sign: 1 | -1) => {
    let a = plus(from, sign * length)
    if (plus(a, length - 1) > last) a = plus(last, 1 - length)
    if (a < first) a = first
    commit(a, plus(a, length - 1))
  }
  const lastDays = (n: number) => plus(last, 1 - n)

  // Trong lúc kéo, mọi thứ trên thẻ theo khoảng đang kéo
  const lo = drag ? clamp(drag.a.lo < drag.b.lo ? drag.a.lo : drag.b.lo) : from
  const hi = drag ? clamp(drag.a.hi > drag.b.hi ? drag.a.hi : drag.b.hi) : to
  const all = drag ? lo <= first && hi >= last : whole
  const count = days.filter(d => d >= lo && d <= hi && views.some(v => v.days.has(d))).length

  const n = days.length
  const short = size.card < MEDIUM
  const summary = short ? L(`${count} ngày có dữ liệu`, `${count} ${count === 1 ? 'day' : 'days'} with data`)
    : L(`${count} ngày có dữ liệu trong khoảng này`, `${count} ${count === 1 ? 'day' : 'days'} with data in this period`)
  const unitName = { day: L('ngày', 'day'), week: L('tuần', 'week'), month: L('tháng', 'month'), quarter: L('quý', 'quarter'), year: L('năm', 'year') }[unit]
  const lane = views.length <= 4 ? 14 : views.length <= 8 ? 11 : 6
  const dates = (b: Bin) => { const x = clamp(b.lo), y = clamp(b.hi); return x === y ? showDay(x) : `${showDay(x)} – ${showDay(y)}` }
  const describe = (b: Bin, i: number) => [dates(b), ...lanes.flat.map(({ view: v }, k) => {
    const c = cells[k][i]
    return `${v.name}: ${!c.days ? L('không có bản ghi', 'no record') : L(`${c.days} ngày có dữ liệu`, `${c.days} ${c.days === 1 ? 'day' : 'days'} with data`) + (c.pin ? L(', có vị trí', ', has locations') : '')}`
  })].join('. ')

  return (
    <section ref={card} className="strip" aria-label={L('Khoảng thời gian', 'Time period')}
      style={{ '--lane': `${lane}px`, '--col': `${width}px` } as CSSProperties}>
      <header className="strip-head">
        <div className="strip-dates">
          <DateField label={L('Từ ngày', 'From')} pick={L('Mở lịch chọn từ ngày', 'Open the calendar for the start date')} value={lo} min={first} max={last} onDate={setEnd('from')} />
          <DateField label={L('Đến ngày', 'To')} pick={L('Mở lịch chọn đến ngày', 'Open the calendar for the end date')} value={hi} min={first} max={last} onDate={setEnd('to')} />
        </div>
        <div className="strip-tools">
          <button type="button" className={`strip-btn${all ? '' : ' strip-back'}`} disabled={n === 0} aria-pressed={all}
            title={L('Xem lại toàn bộ thời gian', 'Back to the whole period')} onClick={() => onRange(WHOLE)}>{!all && <ZoomOut size={13} aria-hidden="true" />}{L('Toàn bộ', 'All')}</button>
          {[7, 30].map(k => (
            <button key={k} type="button" className="strip-btn" disabled={n === 0 || span(first, last) <= k}
              aria-pressed={!all && lo === lastDays(k) && hi === last} onClick={() => commit(lastDays(k), last)}>{L(`${k} ngày cuối`, `Last ${k} days`)}</button>
          ))}
          <span className="strip-steps">
            <button type="button" className="strip-btn" disabled={n === 0 || from <= first} title={L('Lùi một khoảng', 'Previous period')}
              aria-label={L('Lùi một khoảng', 'Previous period')} onClick={() => step(-1)}><ChevronLeft size={14} aria-hidden="true" /></button>
            <button type="button" className="strip-btn" disabled={n === 0 || to >= last} title={L('Tiến một khoảng', 'Next period')}
              aria-label={L('Tiến một khoảng', 'Next period')} onClick={() => step(1)}><ChevronRight size={14} aria-hidden="true" /></button>
          </span>
        </div>
        <div className="strip-info">
          <span><b aria-live="polite">{summary}</b>{win && <> · {L(`mỗi cột 1 ${unitName}`, `1 ${unitName} per column`)}</>}</span>
          <span className="strip-legend">
            <span><i className="strip-key" />{short ? L('dữ liệu', 'data') : L('có dữ liệu', 'has data')}</span>
            <span><i className="strip-key strip-key-pin" />{short ? L('vị trí', 'location') : L('có vị trí', 'has locations')}</span>
          </span>
        </div>
      </header>

      <div className="strip-body">
        <div className="strip-names" aria-hidden="true">
          {lanes.groups.map(g => (
            <div key={g.platform} className="strip-group">
              <span>{platformLabel(g.platform, L)}</span>
              <ul>{g.views.map(v => <li key={v.device} title={v.name} style={{ '--c': v.color } as CSSProperties}>{lane > 6 && v.letter}</li>)}</ul>
            </div>
          ))}
        </div>
        <div className="strip-plot" ref={plot}>
          {n === 0 && <p className="strip-empty">{L('Không có ngày nào có dữ liệu', 'No day has data')}</p>}
          {bins.length > 0 && (
            <div className={`strip-days${keyed ? ' is-keyed' : ''}`} role="listbox" tabIndex={0} aria-orientation="horizontal" aria-multiselectable="true"
              aria-label={L('Chọn khoảng ngày', 'Choose a period')} aria-activedescendant={cursor ? `strip-${cursor.lo}` : undefined}
              onKeyDown={onKeyDown} onBlur={() => setKeyed(false)} onPointerDown={onPointerDown} onPointerMove={onPointerMove}
              onPointerUp={onPointerUp} onPointerCancel={() => setDrag(null)} onPointerLeave={() => setHover(null)}>
              {bins.map((b, i) => {
                const on = b.lo <= hi && b.hi >= lo
                const total = span(clamp(b.lo), clamp(b.hi))
                return (
                  <div key={b.lo} id={`strip-${b.lo}`} data-bin={b.lo} role="option" aria-selected={on} aria-label={describe(b, i)}
                    className={`strip-col${all ? '' : on ? ' is-on' : ' is-out'}${b === cursor ? ' is-cursor' : ''}${i > 0 && marks.some(m => m.at === i) ? ' is-start' : ''}`}>
                    {lanes.flat.map(({ view: v, opens }, k) => {
                      const c = cells[k][i]
                      // Đậm hơn khi nhiều ngày trong cột có dữ liệu; một ngày cũng phải thấy rõ
                      const tint = unit === 'day' ? 50 : 34 + 40 * Math.min(1, c.days / Math.max(1, total))
                      return (
                        <span key={v.device} className={`strip-cell${c.days ? ' is-data' : ''}${opens ? ' is-first' : ''}`} style={{ '--c': v.color, '--tint': `${tint}%` } as CSSProperties}>
                          {c.pin && <i />}
                        </span>
                      )
                    })}
                    <span className="strip-num">{binLabel(b, unit, width, lang)}</span>
                  </div>
                )
              })}
              {marks.map(m => m.label && <span key={m.key} className="strip-month" aria-hidden="true" style={{ left: m.at * width + 1 }}>{m.label}</span>)}
            </div>
          )}
        </div>
      </div>

      {tipBin && (
        <div className="strip-tip" ref={tip} aria-hidden="true">
          <b>{dates(tipBin)}</b>
          {lanes.flat.map(({ view: v }) => {
            const s = statsIn(v, { from: clamp(tipBin.lo), to: clamp(tipBin.hi) })
            return (
              <div key={v.device}>
                <i style={{ '--c': v.color } as CSSProperties}>{v.letter}</i>
                <span><strong>{v.name}</strong> {s ? kinds(s, L, lang) : <em>{L('không có bản ghi', 'no record')}</em>}</span>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
