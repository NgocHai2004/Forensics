import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react'
import { fmtHour, HOUR } from '../time'
import type { RecordMetric, Tr } from '../types'
import type { DayStory, Stretch } from './day'
import type { DeviceView, MapPoint } from './types'

const LABEL = 104
const AXIS = 18
const DAY_MS = 24 * HOUR

interface Lane { key: string; label: string; weight: number; read?: RecordMetric; draw: (y: number, h: number) => ReactNode }

/** Các việc trong ngày xếp theo giờ, 0 đến 24 giờ. Chỉ có hàng cho loại dữ liệu mà ngày đó có. */
export function HourPanel({ view, story, points, selected, focus, onSelect, onHour, onRead, L, lang }: {
  focus: number | null; onHour: (from: number, to: number) => void   // giờ đang xem, chung với danh sách mốc
  view: DeviceView; story: DayStory; points: MapPoint[]; selected: string | null; onSelect: (id: string) => void; onRead: (m: RecordMetric) => void; L: Tr; lang: string
}) {
  const plot = useRef<HTMLDivElement>(null)
  const tip = useRef<HTMLDivElement>(null)
  const clip = useId()
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [hour, setHour] = useState<number | null>(null)
  useLayoutEffect(() => {
    const el = plot.current
    if (!el) return
    const measure = () => setSize(o => (o.w === el.clientWidth && o.h === el.clientHeight ? o : { w: el.clientWidth, h: el.clientHeight }))
    const watch = new ResizeObserver(measure)
    watch.observe(el); measure()
    return () => watch.disconnect()
  }, [])

  const n = (v: number) => v.toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US')
  const { start } = story
  const x = (t: number) => ((t - start) / DAY_MS) * size.w
  const placed = points.filter(p => p.t !== null && /^.{10}[ T]\d{2}:\d{2}/.test(p.loc.ts))
  const ticks = (list: { t: number }[], y: number, h: number, w = 4) => list.map((k, i) => <rect key={i} x={Math.min(size.w - w, Math.max(0, x(k.t) - w / 2))} y={y + h * 0.16} width={w} height={h * 0.68} rx={w / 2} className="hp-tick" />)

  const lanes: Lane[] = []
  if (story.screen.length || story.unlocks.length) lanes.push({ key: 'use', label: story.screen.length ? L('Màn hình bật', 'Screen on') : L('Mở khoá', 'Unlocks'), weight: 1, draw: (y, h) => story.screen.length
    ? story.screen.map(s => <rect key={s.a} x={x(s.a)} y={y + h * 0.16} width={Math.max(2, x(s.b) - x(s.a))} height={h * 0.68} rx={2} className="hp-span" />) : ticks(story.unlocks, y, h) })
  if (story.walks.length) lanes.push({ key: 'walk', label: L('Đi bộ', 'Walking'), weight: 1, draw: (y, h) => ticks(story.walks, y, h, 6) })
  if (placed.length) lanes.push({ key: 'place', label: L('Vị trí', 'Location'), weight: 1, draw: () => null })
  if (story.calls.length) lanes.push({ key: 'call', label: L('Cuộc gọi', 'Calls'), weight: 1, read: 'call', draw: (y, h) => ticks(story.calls, y, h) })
  if (story.messages.length) lanes.push({ key: 'sms', label: L('Tin nhắn', 'Messages'), weight: 1, read: 'sms', draw: (y, h) => ticks(story.messages, y, h) })
  if (story.battery.length) lanes.push({ key: 'battery', label: L('Mức pin', 'Battery level'), weight: 1.7, draw: (y, h) => {
    const parts: string[] = []
    let run: string[] = []
    const yOf = (v: number) => y + h - 3 - (v / 100) * (h - 6)
    for (const r of story.battery) {
      if (r.level === null) { if (run.length) parts.push(run.join(' ')); run = [] }
      else run.push(`${x(r.t).toFixed(1)},${yOf(r.level).toFixed(1)}`)
    }
    if (run.length) parts.push(run.join(' '))
    return <><line x1={0} x2={size.w} y1={yOf(0)} y2={yOf(0)} className="hp-floor" />{parts.map((p, i) => (p.includes(' ') ? <polyline key={i} points={p} className="hp-line" /> : <circle key={i} cx={+p.split(',')[0]} cy={+p.split(',')[1]} r={2.5} className="hp-dot" />))}</>
  } })

  // Ngày chỉ có Wi-Fi hoặc sạc: vẽ hai loại này để thẻ mốc bên cạnh vẫn có biểu đồ đi kèm
  if (!lanes.length) {
    if (story.charges.length) lanes.push({ key: 'charge', label: L('Cắm sạc', 'Charging'), weight: 1, draw: (y, h) => ticks(story.charges, y, h) })
    if (story.joins.length) lanes.push({ key: 'wifi', label: L('Kết nối Wi-Fi', 'Wi-Fi joined'), weight: 1, draw: (y, h) => ticks(story.joins, y, h) })
  }
  const body = Math.max(0, size.h - AXIS), unit = body / Math.max(1, lanes.reduce((a, l) => a + l.weight, 0))
  let at = 0
  const rows = lanes.map(l => { const row = { ...l, y: at, h: l.weight * unit }; at += row.h; return row })

  const within = (t: number, h: number) => t >= start + h * HOUR && t < start + (h + 1) * HOUR
  const overlap = (list: Stretch[], h: number) => list.reduce((a, s) => a + Math.max(0, Math.min(s.b, start + (h + 1) * HOUR) - Math.max(s.a, start + h * HOUR)), 0)
  const facts = (h: number): string[] => {
    const on = Math.round(overlap(story.screen, h) / 60_000)
    const steps = story.walks.filter(w => within(w.t, h)).reduce((a, w) => a + Number(w.text), 0)
    const count = (list: { t: number }[]) => list.filter(k => within(k.t, h)).length
    const c = count(story.calls), m = count(story.messages), u = count(story.unlocks), here = placed.filter(q => within(q.t!, h)), q = here.filter(k => k.loc.kind === 'place').length, p = here.length - q, z = count(story.charges), j = count(story.joins)
    const levels = story.battery.filter(r => r.levelRec && r.level !== null && within(r.t, h)).map(r => r.level!)
    const lo = Math.min(...levels), hi = Math.max(...levels)
    return [
      overlap(story.screen, h) > 0 && L(`Màn hình bật ${on || 'dưới 1'} phút`, `Screen on ${on || 'under 1'} min`), u && L(`Mở khoá ${u} lần`, `${u} ${u === 1 ? 'unlock' : 'unlocks'}`),
      steps && L(`${n(steps)} bước`, `${n(steps)} ${steps === 1 ? 'step' : 'steps'}`), p && L(`${p} vị trí`, `${p} ${p === 1 ? 'location' : 'locations'}`),
      q && L(`${q} địa điểm được nhắc tới`, `${q} mentioned ${q === 1 ? 'place' : 'places'}`),
      c && L(`${c} cuộc gọi`, `${c} ${c === 1 ? 'call' : 'calls'}`), m && L(`${m} tin nhắn`, `${m} ${m === 1 ? 'message' : 'messages'}`),
      z && L('Có cắm sạc', 'Charger plugged in'), j && L(`Kết nối Wi-Fi ${j} lần`, `${j} Wi-Fi ${j === 1 ? 'join' : 'joins'}`), levels.length > 0 && L(`Pin ${lo === hi ? lo : `${lo}–${hi}`} %`, `Battery ${lo === hi ? lo : `${lo}–${hi}`}%`),
    ].filter((v): v is string => Boolean(v))
  }
  const none = L('Không có bản ghi', 'No record')
  const span = (h: number) => `${String(h).padStart(2, '0')}:00–${String(h + 1).padStart(2, '0')}:00`

  useLayoutEffect(() => {
    const t = tip.current
    if (!t || hour === null) return
    const mid = ((hour + 0.5) / 24) * size.w, half = size.w / 48
    const right = mid + half + 8
    t.style.left = `${right + t.offsetWidth <= size.w ? right : Math.max(0, mid - half - 8 - t.offsetWidth)}px`
  })
  const onKeyDown = (e: KeyboardEvent) => {
    const next = { ArrowLeft: Math.max(0, (hour ?? 24) - 1), ArrowRight: Math.min(23, (hour ?? -1) + 1), Home: 0, End: 23 }[e.key]
    if (e.key === 'Enter' && hour !== null && e.target === e.currentTarget) { onHour(start + hour * HOUR, start + (hour + 1) * HOUR); e.preventDefault(); return }
    if (next === undefined || e.ctrlKey || e.metaKey || e.altKey) return
    setHour(next); e.preventDefault()
  }
  const every = size.w >= 620 ? 1 : size.w >= 330 ? 2 : size.w >= 190 ? 4 : 8

  return (
    <section className="hp" aria-label={L('Diễn biến trong ngày', 'Through the day')} style={{ '--c': view.color, '--hp-label': `${LABEL}px`, '--hp-axis': `${AXIS}px` } as CSSProperties}>
      <div className="hp-names">
        {rows.map(r => <div key={r.key} style={{ height: r.h }}>{r.read ? <button type="button" onClick={() => onRead(r.read!)} title={r.read === 'sms' ? L('Bấm để đọc tin nhắn', 'Click to read the messages') : L('Bấm để xem cuộc gọi', 'Click to see the calls')}>{r.label}</button> : r.label}</div>)}
      </div>
      <div className="hp-plot" ref={plot} onPointerLeave={() => setHour(null)}
        onClick={e => { if ((e.target as Element).closest('button')) return; const b = e.currentTarget.getBoundingClientRect(), h = Math.max(0, Math.min(23, Math.floor(((e.clientX - b.left) / b.width) * 24))); onHour(start + h * HOUR, start + (h + 1) * HOUR) }}
        onPointerMove={e => { const b = e.currentTarget.getBoundingClientRect(); setHour(Math.max(0, Math.min(23, Math.floor(((e.clientX - b.left) / b.width) * 24)))) }}>
        {/* Lớp cho bàn phím, để các nút vị trí không nằm trong thanh trượt */}
        <div className="hp-keys" role="slider" tabIndex={0} aria-orientation="horizontal" aria-label={L('Xem từng giờ', 'Look at each hour')} aria-valuemin={0} aria-valuemax={23} aria-valuenow={hour ?? 0}
        aria-valuetext={hour === null ? L('Chưa chọn giờ', 'No hour chosen') : `${span(hour)}: ${facts(hour).join(', ') || none}`}
          onKeyDown={onKeyDown} onBlur={() => setHour(null)} />
        {size.w > 0 && (
          <svg width={size.w} height={size.h} aria-hidden="true">
            <clipPath id={clip}><rect width={size.w} height={size.h} /></clipPath>
            {hour !== null && <rect x={(hour / 24) * size.w} width={size.w / 24} y={0} height={body} className="hp-now" />}
            {Array.from({ length: 25 }, (_, h) => <line key={h} x1={(h / 24) * size.w} x2={(h / 24) * size.w} y1={0} y2={body} className={h % 6 ? 'hp-grid' : 'hp-grid is-main'} />)}
            {rows.map((r, i) => i > 0 && <line key={r.key} x1={0} x2={size.w} y1={r.y} y2={r.y} className="hp-row" />)}
            <g clipPath={`url(#${clip})`}>{rows.map(r => <g key={r.key} data-lane={r.key}>{r.draw(r.y, r.h)}</g>)}</g>
            {focus !== null && focus >= start && focus < start + DAY_MS && <g className="hp-focus"><line x1={x(focus)} x2={x(focus)} y1={0} y2={body} /><circle cx={x(focus)} cy={4} r={4} /></g>}
            {Array.from({ length: 24 }, (_, h) => h % every === 0 && <text key={h} x={(h / 24) * size.w + 2} y={size.h - 4}>{every > 1 ? `${h}:00` : h}</text>)}
          </svg>
        )}
        {rows.filter(r => r.key === 'place').flatMap(r => placed.map(p => (
          <button key={p.id} type="button" className="hp-place" aria-pressed={p.id === selected} style={{ left: Math.max(7, Math.min(size.w - 7, x(p.t!))), top: r.y + r.h / 2 }}
            onClick={() => onSelect(p.id)} aria-label={p.loc.kind === 'place' ? L(`Địa điểm được nhắc tới lúc ${fmtHour(p.t!)}, xem trên bản đồ`, `Place mentioned at ${fmtHour(p.t!)}, show on the map`) : L(`Vị trí lúc ${fmtHour(p.t!)}, xem trên bản đồ`, `Location at ${fmtHour(p.t!)}, show on the map`)} title={L(`${fmtHour(p.t!)} · bấm để xem trên bản đồ`, `${fmtHour(p.t!)} · click to show on the map`)} />
        )))}
        {hour !== null && <div className="hp-tip" ref={tip} aria-hidden="true"><b>{span(hour)}</b>{(facts(hour).length ? facts(hour) : [none]).map(f => <span key={f}>{f}</span>)}</div>}
      </div>
    </section>
  )
}
/** Có gì để vẽ theo giờ hay không. */
export const hasHours = (s: DayStory, points: MapPoint[]) => Boolean(s.screen.length || s.unlocks.length || s.walks.length || s.calls.length || s.messages.length || s.charges.length || s.joins.length || s.battery.length || points.some(p => p.t !== null && p.loc.ts.length > 10))
