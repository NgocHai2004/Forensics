import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Droplets } from 'lucide-react'
import type { DayRange, DeviceRecord, RecordMetric, SignalsResponse, Tr } from '../types'
import { metricLabel } from '../data'
import { fetchRecords } from '../fetchSignals'
import { ChartPanel } from './ChartPanel'
import { bestDay, bestDevice, storyOf } from './day'
import { DayMoments } from './DayMoments'
import { fitOf, momentsHeight, momentsRows } from './moments'
import { DayPanel } from './DayPanel'
import { DayStrip } from './DayStrip'
import { DeviceCards, figureLabel } from './DeviceCards'
import { hasHours, HourPanel } from './HourPanel'
import { MapCanvas } from './MapCanvas'
import { RecordsViewer } from './RecordsViewer'
import { buildOverview, platformLabel } from './model'
import { momentsOf } from './moments'
import type { Focus, KeyMoment } from './moments'
import { buildChart } from './series'
import type { ChartPick, Platform } from './types'
import './overview.css'

const GAP = 12
const CHART = 200       // px, chiều cao biểu đồ khi đủ chỗ
const CHART_MIN = 136   // thấp hơn nữa thì phần cột chỉ còn vài px
const HOURS = 168       // px, diễn biến theo giờ của một ngày
const HOURS_MIN = 120
const WHOLE: DayRange = { from: '', to: '' }
const MAP_MIN = 110     // px bản đồ nên còn thấy phía trên biểu đồ

/** Mọi dữ liệu của vụ án trên một bản đồ, vừa đúng một màn hình. */
export function Overview({ data, span, onSpan: setRange, L, lang }: {
  data: SignalsResponse; span: DayRange | null; onSpan: (r: DayRange) => void; L: Tr; lang: string   // span null: tự chọn ngày mở đầu
}) {
  const cards = useRef<HTMLDivElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const [platform, setPlatform] = useState<Platform | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [pick, setPick] = useState<ChartPick | null>(null)
  const [reading, setReading] = useState<{ device: string; metric: RecordMetric; thread?: string } | null>(null)   // đang mở nội dung tin nhắn, cuộc gọi
  const [who, setWho] = useState<string | null>(null)      // máy đang xem trong chế độ một ngày
  const [spot, setSpot] = useState<(Focus & { of: string }) | null>(null)   // mốc đang xem; of = máy và ngày của mốc
  const [inset, setInset] = useState({ left: 0, top: GAP, right: GAP, bottom: 0 })
  const [room, setRoom] = useState(0)     // chiều cao phần bản đồ không bị che khi chưa mở biểu đồ
  const all = useMemo(() => buildOverview(data.devices, (vi, en) => (lang === 'vi' ? vi : en)), [data, lang])
  const platforms = useMemo(() => [...new Set(all.views.map(v => v.platform))].sort(), [all])
  const views = useMemo(() => all.views.filter(v => !platform || v.platform === platform), [all, platform])
  const range = useMemo(() => { const d = span ? '' : bestDay(all.views, all.days); return span ?? (d ? { from: d, to: d } : WHOLE) }, [span, all])
  const open = !range.from && !range.to
  // Đúng một ngày thì kể theo ngày: thời gian là trung tâm, máy để lọc, bản đồ trả lời ở đâu
  const day = range.from && range.from === range.to ? range.from : ''
  const person = day ? all.views.find(v => v.device === who) ?? bestDevice(all.views, day) ?? all.views[0] : undefined
  const story = useMemo(() => (person ? storyOf(person, day) : null), [person, day])
  const shown = useMemo(() => all.points.filter(p => (person ? p.view === person : !platform || p.view.platform === platform)
    && (open || (p.day !== null && (!range.from || p.day >= range.from) && (!range.to || p.day <= range.to)))), [all, platform, range, open, person])

  const moments = useMemo(() => (story ? momentsOf(story, shown) : []), [story, shown])
  const scene = person ? `${person.device}|${day}` : ''
  const focus = spot && spot.of === scene ? spot : null

  const charted = pick && (person ? [person] : views).find(v => v.device === pick.device)
  const model = useMemo(() => (charted && pick ? buildChart(charted, pick.key, range, (vi, en) => (lang === 'vi' ? vi : en)) : null), [charted, pick, range, lang])
  // Điện thoại: không đủ chỗ cho cả bản đồ lẫn biểu đồ thì biểu đồ phủ hết khoảng giữa thẻ máy và dải ngày
  const spare = room - GAP - MAP_MIN
  const fill = inset.left === GAP && spare < CHART_MIN
  // Một ngày: thẻ mốc và biểu đồ giờ cao bằng nhau. Chiều cao chỉ theo màn hình, không theo ngày, để đổi ngày khung không nhảy
  const wide = inset.left !== GAP
  const rows = person && story?.stats && wide && (moments.length > 0 || hasHours(story, shown)) ? momentsRows(room) : 0
  const hours = Boolean(!model && story && spare >= HOURS_MIN && hasHours(story, shown))
  const tall = rows ? Math.max(momentsHeight(rows, room), model ? CHART_MIN : 0) : hours ? Math.round(Math.min(HOURS, spare)) : Math.round(fill ? Math.min(CHART, Math.max(CHART_MIN, room)) : Math.max(CHART_MIN, Math.min(CHART, spare)))
  const lift = hours || (model && !fill) ? tall + GAP : 0
  const covered = useMemo(() => ({ ...inset, bottom: inset.bottom + lift }), [inset, lift])

  // Biểu đồ và khung thông tin của điểm không mở cùng lúc
  const choose = (p: ChartPick | null) => { setPick(p); if (p) setSelected(null) }
  const select = (id: string | null) => {
    setSelected(id)
    if (id === null) return
    setPick(null)
    const m = moments.find(x => x.points.some(p => p.id === id)), p = shown.find(x => x.id === id)
    setSpot(m && p?.t ? { t: p.t, id: m.id, of: scene } : null)
  }
  // Bấm một mốc: biểu đồ giờ kẻ vạch ở giờ đó, bản đồ mở vị trí của mốc hoặc vị trí máy ghi gần giờ nhất
  const visit = (m: KeyMoment | null) => {
    setPick(null)
    setSelected(m?.near?.id ?? null)
    setSpot(m && { t: m.t, id: m.id, of: scene })
  }
  // Bấm lại mốc đang xem thì bỏ chọn; nếu vị trí của nó đã bị đóng thì mở lại
  const toggle = (m: KeyMoment) => visit(focus?.id === m.id && !pick && selected === (m.near?.id ?? null) ? null : m)
  const visitHour = (from: number, to: number) => {
    const m = moments.find(x => x.t >= from && x.t < to) ?? moments.find(x => x.t < to && x.end >= from)
    if (m) { visit(m); setSpot({ t: Math.max(m.t, from), id: m.id, of: scene }) }
    else { setSelected(null); setSpot({ t: from, id: null, of: scene }) }
  }
  const filter = (p: Platform | null) => { setPlatform(p); if (p && charted?.platform !== p) setPick(null) }
  // Sang ngày mà máy đang xem không có gì thì chuyển sang máy có dữ liệu; bấm chọn máy thì giữ đúng máy đó
  const go = (d: string) => setRange({ from: d, to: d })
  const onRange = (r: DayRange) => {
    if (r.from && r.from === r.to && !all.views.find(v => v.device === (who ?? person?.device))?.days.has(r.from)) setWho(null)
    else if (person) setWho(person.device)
    setRange(r)
  }
  // Mỗi danh sách chỉ tải một lần cho cả phiên xem
  const cache = useRef(new Map<string, Promise<DeviceRecord[]>>())
  const load = useCallback((device: string, metric: RecordMetric) => {
    const key = `${metric}|${device}`
    let hit = cache.current.get(key)
    if (!hit) {
      hit = fetchRecords(data.case, device, metric, new AbortController().signal).then(r => r.records)
      hit.catch(() => cache.current.delete(key))
      cache.current.set(key, hit)
    }
    return hit
  }, [data])
  const reader = reading && all.views.find(v => v.device === reading.device)
  const readable = pick?.key === 'sms' || pick?.key === 'call' ? pick.key : null
  const closeChart = () => {
    cards.current?.querySelector<HTMLElement>('.dc-pick[aria-pressed="true"], .dp footer li [aria-pressed="true"]')?.focus()
    setPick(null)
  }

  // Phần bản đồ bị thẻ máy và dải ngày che
  useLayoutEffect(() => {
    const c = cards.current, s = strip.current
    if (!c || !s) return
    const measure = () => {
      c.parentElement!.style.setProperty('--ov-strip', `${s.offsetHeight}px`)
      const wide = c.offsetWidth < c.parentElement!.clientWidth * 0.6
      const top = wide ? GAP : c.offsetTop + c.offsetHeight + GAP, bottom = s.offsetHeight + GAP * 2
      setInset({ left: wide ? c.offsetLeft + c.offsetWidth + GAP : GAP, top, right: GAP, bottom })
      setRoom(c.parentElement!.clientHeight - top - bottom)
    }
    const watch = new ResizeObserver(measure)
    watch.observe(c); watch.observe(s); watch.observe(c.parentElement!)
    measure()
    return () => watch.disconnect()
  }, [])
  useEffect(() => setSpot(null), [scene])
  // Đổi khoảng ngày hay loại máy thì điểm đang chọn có thể không còn trên bản đồ
  useEffect(() => { if (selected && !shown.some(p => p.id === selected)) setSelected(null) }, [shown, selected])

  return (
    <div className="ov">
      <MapCanvas points={shown} views={person ? [person] : views} selected={selected} onSelect={select} inset={covered} hour={focus?.t ?? null} L={L} lang={lang} />
      {!day && platforms.length > 1 && (
        <div className="ov-type" role="group" aria-label={L('Loại điện thoại', 'Phone type')}>
          <button type="button" aria-pressed={!platform} onClick={() => filter(null)}>{L('Tất cả', 'All')}</button>
          {platforms.map(p => <button key={p} type="button" aria-pressed={platform === p} onClick={() => filter(p)}>{platformLabel(p, L)}</button>)}
        </div>
      )}
      <div className={`ov-cards${person ? ' is-day' : ''}${rows ? ' is-grid' : ''}${person && wide ? ` is-${fitOf(room)}` : ''}`} ref={cards}>
        {person && story ? <DayPanel views={all.views} view={person} day={day} story={story} points={shown} picked={model ? pick : null} onView={v => { setWho(v); setPick(null) }} onDay={d => { setWho(person.device); go(d) }}
          onPick={choose} onRead={(metric, thread) => setReading({ device: person.device, metric, thread })} onPlace={() => select(shown[0]?.id ?? null)} load={load} L={L} lang={lang} />
        : <DeviceCards views={views} range={range} picked={model ? pick : null} onPick={choose} L={L} lang={lang} />}
        {person && story && rows > 0 && <DayMoments rows={rows} height={tall} key={scene} view={person} moments={moments} focus={focus} onFocus={toggle} onRead={(metric, thread) => setReading({ device: person.device, metric, thread })} load={load} L={L} lang={lang} />}
      </div>
      {hours && person && story && (
        <div className="ov-chart" style={{ left: inset.left, height: tall }}>
          <HourPanel key={`${person.device}|${day}`} view={person} story={story} points={shown} selected={selected} focus={focus?.t ?? null} onSelect={select} onHour={visitHour} onRead={metric => setReading({ device: person.device, metric })} L={L} lang={lang} />
        </div>
      )}
      {charted && pick && model && (
        <div className="ov-chart" style={{ left: inset.left, height: tall }}>
          <ChartPanel view={charted} model={model} label={figureLabel(pick.key, L)} range={range} onRange={onRange} onClose={closeChart} L={L} lang={lang}
            onRead={readable ? () => setReading({ device: charted.device, metric: readable }) : undefined} />
        </div>
      )}
      {reading && reader && (
        <RecordsViewer caseName={data.case} view={reader} metric={reading.metric} start={reading.thread} label={figureLabel(reading.metric, L)} range={range} onClose={() => setReading(null)} L={L} lang={lang} />
      )}
      <div className="ov-strip" ref={strip}>
        <DayStrip views={views} days={all.days} range={range} onRange={onRange} L={L} lang={lang} />
      </div>
      {data.unsupported.length > 0 && !model && !day && (
        <p className="ov-none"><Droplets size={14} aria-hidden="true" />
          {L('Không máy nào có số đo', 'No phone has readings for')}: {data.unsupported.map(u => metricLabel(u.metric, L).toLowerCase()).join(", ")}</p>
      )}
    </div>
  )
}
