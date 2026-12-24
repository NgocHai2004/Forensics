import { useEffect, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, MapPin, MessageSquareText, Phone, Smartphone, Users } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { eventText } from '../apiText'
import { fmtDate, fmtHour, parseTs } from '../time'
import type { DeviceRecord, RecordMetric, Tr } from '../types'
import { figures } from './DeviceCards'
import { platformLabel } from './model'
import { kindCount, peopleOf } from './day'
import type { DayStory, Tick } from './day'
import type { ChartPick, DeviceView, MapPoint } from './types'
import './day.css'

const PEOPLE = 3
const TABS = 3     // nhiều máy hơn thì dùng ô chọn
const WEEKDAYS = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy']
const EN_WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export type Loader = (device: string, metric: RecordMetric) => Promise<DeviceRecord[]>

/** Danh sách của ngày (null = chưa có) và hàm tải lại khi tải lỗi. */
export function useRecords(load: Loader, device: string, metric: RecordMetric, wanted: boolean): [DeviceRecord[] | null, (() => void) | null] {
  const [got, setGot] = useState<{ device: string; rows: DeviceRecord[] } | null>(null)
  const [failed, setFailed] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!wanted) return
    let live = true
    load(device, metric).then(rows => { if (live) { setGot({ device, rows }); setFailed('') } }, () => { if (live) { setGot(null); setFailed(device) } })
    return () => { live = false }
  }, [load, device, metric, wanted, attempt])
  return [got?.device === device ? got.rows : null, wanted && failed === device ? () => { setFailed(''); setAttempt(attempt + 1) } : null]
}

/** Một ngày của một máy, trả lời ba câu: làm gì, ở đâu, liên lạc với ai. */
export function DayPanel({ views, view, day, story, points, picked, onView, onDay, onPick, onRead, onPlace, load, L, lang }: {
  views: DeviceView[]; view: DeviceView; day: string; story: DayStory; points: MapPoint[]; picked: ChartPick | null
  onView: (device: string) => void; onDay: (day: string) => void; onPick: (p: ChartPick | null) => void
  onRead: (metric: RecordMetric, thread?: string) => void; onPlace: () => void; load: Loader; L: Tr; lang: string
}) {
  const [more, setMore] = useState(false)
  const s = story.stats
  const nCalls = s?.extra.call?.count ?? 0, nMessages = s?.extra.sms?.count ?? 0
  const [calls, retryCalls] = useRecords(load, view.device, 'call', nCalls > 0)
  const [messages, retryMessages] = useRecords(load, view.device, 'sms', nMessages > 0)
  // Thiếu một trong hai danh sách thì chưa xếp hạng, để không nói sai ai liên lạc nhiều nhất
  const ready = (!nCalls || calls) && (!nMessages || messages)
  const people = ready ? peopleOf(nCalls ? calls ?? [] : [], nMessages ? messages ?? [] : [], day) : []

  const n = (v: number, digits = 0) => v.toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US', { maximumFractionDigits: digits })
  const some = (v: number, vi: string, one: string, many = `${one}s`) => L(`${n(v)} ${vi}`, `${n(v)} ${v === 1 ? one : many}`)
  const lasting = (ms: number) => {
    const m = Math.round(ms / 60_000), h = Math.floor(m / 60)
    if (!m) return L('dưới 1 phút', 'under 1 minute')
    return h ? L(`${h} giờ${m % 60 ? ` ${m % 60} phút` : ''}`, `${h} h${m % 60 ? ` ${m % 60} min` : ''}`) : L(`${m} phút`, `${m} min`)
  }
  const kinds = (list: Tick[], metric: string) => {
    const m = new Map<string, number>()
    for (const x of list) m.set(x.text, (m.get(x.text) ?? 0) + 1)
    return [...m].map(([k, v]) => `${n(v)} ${eventText(metric, k, L).toLowerCase()}`).join(', ')
  }

  const tabs = [...views].sort((a, b) => a.platform.localeCompare(b.platform))
  const own = [...view.days.keys()]            // xếp tăng dần sẵn trong buildStats
  const before = own.findLast(d => d < day), after = own.find(d => d > day)
  const near = before ?? after
  const t = parseTs(day) ?? 0
  const weekday = (lang === 'vi' ? WEEKDAYS : EN_WEEKDAYS)[new Date(t).getUTCDay()]

  const device = kindCount(points, 'device'), photo = kindCount(points, 'photo'), place = kindCount(points, 'place')
  const wifi = s?.wifi?.names ?? []
  const walked = Boolean(s?.steps)

  const block = (key: string, Icon: LucideIcon, title: string, headline: ReactNode, rest: ReactNode, empty = false) => (
    <section key={key} className={`dp-q${empty ? ' is-empty' : ''}`}>
      <Icon size={17} aria-hidden="true" />
      <div><h3>{title}</h3><p className="dp-answer">{headline}</p>{rest}</div>
    </section>
  )
  const line = (...parts: (string | false | null | undefined)[]) => { const text = parts.filter(Boolean).join(' · '); return text && <p className="dp-line">{text}</p> }

  const doing = () => {
    const walk = walked && s ? L(`Đi ${n(s.steps!)} bước`, `Walked ${some(s.steps!, '', 'step')}`) + (s.distance ? L(`, khoảng ${s.distance >= 1000 ? `${n(s.distance / 1000, 1)} km` : `${n(s.distance)} m`}`, `, about ${s.distance >= 1000 ? `${n(s.distance / 1000, 1)} km` : `${n(s.distance)} m`}`) : '') : ''
    const climb = s?.floors ? some(s.floors, 'tầng đã leo', 'floor climbed', 'floors climbed') : ''
    if (story.used) {
      const { from, to, sure } = story.used
      const vi = sure ? 'Dùng máy' : 'Màn hình bật', en = sure ? 'Phone used' : 'Screen on'
      return block('do', Smartphone, L('Làm gì', 'What was done'),
        from === to ? L(`${vi} lúc ${fmtHour(from)}`, `${en} at ${fmtHour(from)}`) : L(`${vi} trong khoảng ${fmtHour(from)}–${fmtHour(to)}`, `${en} between ${fmtHour(from)} and ${fmtHour(to)}`),
        <>{line(story.unlocks.length > 0 && L(`Mở khoá ${n(story.unlocks.length)} lần`, `Unlocked ${some(story.unlocks.length, '', 'time')}`), story.onMs > 0 && L(`màn hình bật ~${lasting(story.onMs)}`, `screen on ~${lasting(story.onMs)}`))}
          {line(walk, climb)}</>)
    }
    if (walk || climb) return block('do', Smartphone, L('Làm gì', 'What was done'), walk || climb, walk && line(climb))
    return block('do', Smartphone, L('Làm gì', 'What was done'), L('Không có bản ghi dùng máy hay đi bộ', 'No record of phone use or walking'), null, true)
  }
  const where = () => {
    const total = points.length
    const nets = wifi.length > 0 && <p className="dp-line dp-wifi">{L(`Wi-Fi đã kết nối (${wifi.length})`, `Wi-Fi joined (${wifi.length})`)}: <span className="sensitive">{wifi.join(', ')}</span></p>
    if (!total) return block('at', MapPin, L('Ở đâu', 'Where'), L('Không có bản ghi vị trí trong ngày này', 'No location records for this day'), nets, !nets)
    return block('at', MapPin, L('Ở đâu', 'Where'),
      <button type="button" className="dp-link" onClick={onPlace}>{L(`${n(total)} điểm trên bản đồ`, `${some(total, '', 'point')} on the map`)}</button>,
      <>{line(device > 0 && L(`${n(device)} do máy tự ghi`, `${n(device)} recorded by the phone`), photo > 0 && some(photo, 'từ ảnh chụp', 'from a photo', 'from photos'), place > 0 && L(`${n(place)} địa điểm được nhắc tới`, `${n(place)} mentioned ${place === 1 ? 'place' : 'places'}`))}{nets}</>)
  }
  const who = () => {
    const title = L('Liên lạc với ai', 'Calls and messages with')
    if (!nCalls && !nMessages) return block('to', Users, title, L('Không có bản ghi cuộc gọi hay SMS', 'No call or SMS records'), null, true)
    return block('to', Users, title,
      [nCalls > 0 && some(nCalls, 'cuộc gọi', 'call'), nMessages > 0 && some(nMessages, 'tin nhắn', 'message')].filter(Boolean).join(', '),
      <>{line(kinds(story.calls, 'call'), people.length > PEOPLE && L(`${n(people.length)} người`, `${n(people.length)} people`))}
        {(retryCalls || retryMessages) && <p className="dp-line">{L('Không tải được danh sách người.', 'The list of people could not be loaded.')} <button type="button" className="dp-link" onClick={() => { retryCalls?.(); retryMessages?.() }}>{L('Thử lại', 'Try again')}</button></p>}
        {people.length > 0 && <ul className="dp-people">{people.slice(0, PEOPLE).map(p => (
          <li key={`t:${p.id}`}><button type="button" onClick={() => onRead(p.messages ? 'sms' : 'call', p.id)} title={p.messages ? L('Bấm để đọc tin nhắn', 'Click to read the messages') : L('Bấm để xem cuộc gọi', 'Click to see the calls')}>
            <b className="sensitive">{p.name || L('Không rõ số', 'Unknown number')}</b>
            <span>{p.calls > 0 && <><Phone size={12} aria-label={L('cuộc gọi', 'calls')} />{n(p.calls)}</>}{p.messages > 0 && <><MessageSquareText size={12} aria-label={L('tin nhắn', 'messages')} />{n(p.messages)}</>}</span></button></li>
        ))}</ul>}
        <div className="dp-open">
          {nMessages > 0 && <button type="button" onClick={() => onRead('sms')}><MessageSquareText size={13} aria-hidden="true" />{L('Đọc tin nhắn', 'Read messages')}</button>}
          {nCalls > 0 && <button type="button" onClick={() => onRead('call')}><Phone size={13} aria-hidden="true" />{L('Xem cuộc gọi', 'See calls')}</button>}
        </div></>)
  }
  const list = figures(view, s, L, n).filter(f => f.value !== null)

  return (
    <article className="dp" aria-label={L('Một ngày của máy', 'One day of the phone')} style={{ '--c': view.color } as CSSProperties}>
      <header className="dp-head">
        <button type="button" disabled={!before} onClick={() => before && onDay(before)} aria-label={L('Ngày trước có dữ liệu', 'Previous day with data')} title={L('Ngày trước có dữ liệu', 'Previous day with data')}><ChevronLeft size={18} aria-hidden="true" /></button>
        <h2 aria-live="polite"><span>{weekday}</span><b>{fmtDate(t)}</b></h2>
        <button type="button" disabled={!after} onClick={() => after && onDay(after)} aria-label={L('Ngày sau có dữ liệu', 'Next day with data')} title={L('Ngày sau có dữ liệu', 'Next day with data')}><ChevronRight size={18} aria-hidden="true" /></button>
      </header>
      {views.length > TABS ? (
        <label className="dp-choose"><span className="sr-only">{L('Thiết bị', 'Device')}</span>
          <select value={view.device} onChange={e => onView(e.target.value)}>{views.map(v => <option key={v.device} value={v.device}>{platformLabel(v.platform, L)} · {v.name}</option>)}</select></label>
      ) : (
        <div className="dp-tabs" role="group" aria-label={L('Thiết bị', 'Device')}>
          {tabs.map(v => (
            <button key={v.device} type="button" aria-pressed={v === view} className={v.days.has(day) ? undefined : 'is-none'} style={{ '--c': v.color } as CSSProperties} onClick={() => onView(v.device)}
              title={v.days.has(day) ? v.name : L(`${v.name}: không có bản ghi ngày này`, `${v.name}: no record on this day`)}>
              <small>{platformLabel(v.platform, L)}</small><b>{v.name.replace(/^Apple Inc\.? /i, '').replace(/(.) Android$/i, '$1')}</b></button>
          ))}
        </div>
      )}
      {!s ? (
        <div className="dp-none">
          <p>{view.full.error || view.full.source_errors.length ? L('Không có bản ghi trong ngày này, có thể do lỗi đọc.', 'No record on this day, maybe because of a read error.') : L('Máy này không có bản ghi trong ngày này.', 'This phone has no record on this day.')}</p>
          {near && <button type="button" onClick={() => onDay(near)}>{L(`Tới ngày ${fmtDate(parseTs(near) ?? 0)}`, `Go to ${fmtDate(parseTs(near) ?? 0)}`)}</button>}
        </div>
      ) : <>
        {/* Số liệu chi tiết thay chỗ phần tóm tắt, để khung không dài ra và không phải cuộn */}
        {!more && <>{doing()}{where()}{who()}</>}
        {list.length > 0 && (
          <footer className={more ? 'is-open' : undefined}>
            <button type="button" className="dp-more" aria-expanded={more} onClick={() => setMore(!more)}>{more ? L('Quay lại tóm tắt', 'Back to the summary') : L(`Số liệu chi tiết (${list.length})`, `Detailed figures (${list.length})`)}<ChevronDown size={15} aria-hidden="true" /></button>
            {more && <ul>{list.map(f => {
              const on = picked?.device === view.device && picked.key === f.key
              return <li key={f.key}><button type="button" aria-pressed={on} onClick={() => onPick(on ? null : { device: view.device, key: f.key })} title={L('Bấm để xem biểu đồ theo giờ', 'Click to see the chart by hour')}><span>{f.label}</span><b>{f.value}</b></button></li>
            })}</ul>}
          </footer>
        )}
      </>}
    </article>
  )
}
