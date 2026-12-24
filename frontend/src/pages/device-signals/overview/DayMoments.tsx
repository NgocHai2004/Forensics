import { Fragment, useMemo, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Footprints, LockOpen, MapPin, MessageSquareText, Phone, PlugZap, Smartphone, Wifi } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { eventText } from '../apiText'
import { fmtHour, isoDay } from '../time'
import type { DeviceRecord, RecordMetric, Tr } from '../types'
import { useRecords } from './DayPanel'
import type { Loader } from './DayPanel'
import { clock, nearAt } from './model'
import type { Focus, KeyMoment, MomentKind } from './moments'
import type { DeviceView } from './types'

const ICON: Record<MomentKind, LucideIcon> = { unlock: LockOpen, screen: Smartphone, walk: Footprints, place: MapPin, call: Phone, sms: MessageSquareText, wifi: Wifi, charge: PlugZap }

const OLD = 30 * 60_000   // mức pin ghi trước mốc quá 30 phút thì ghi rõ giờ

/** Các mốc trong ngày theo giờ. Bấm một mốc thì biểu đồ giờ và bản đồ cùng chỉ tới mốc đó. Dài hơn khung thì sang trang, không cuộn. */
export function DayMoments({ rows, height, view, moments, focus, onFocus, onRead, load, L, lang }: {
  rows: number; height: number   // số hàng mỗi trang, chiều cao thẻ: bằng biểu đồ giờ bên cạnh
  view: DeviceView; moments: KeyMoment[]; focus: Focus | null; onFocus: (m: KeyMoment) => void
  onRead: (metric: RecordMetric, thread?: string) => void; load: Loader; L: Tr; lang: string
}) {
  const [first, setFirst] = useState(0)                  // mốc đầu trang; nhớ mốc chứ không nhớ số trang, vì đổi chiều cao thì số hàng đổi
  const [seen, setSeen] = useState<Focus | null>(null)
  const [calls] = useRecords(load, view.device, 'call', moments.some(m => m.kind === 'call'))
  const [messages] = useRecords(load, view.device, 'sms', moments.some(m => m.kind === 'sms'))

  const size = rows, pages = Math.ceil(moments.length / size)
  // Chọn mốc từ biểu đồ hay bản đồ thì lật tới trang có mốc đó; sau đó vẫn lật tay được
  const at = focus?.id ?? null, index = moments.findIndex(m => m.id === at)
  if (focus !== seen) { setSeen(focus); if (index >= 0) setFirst(index) }
  const page = Math.max(0, Math.min(pages - 1, Math.floor(first / size)))
  const turn = (by: number) => { const to = page + by; if (to >= 0 && to < pages) setFirst(to * size) }

  const n = (v: number) => v.toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US')
  const many = (v: number, vi: string, one: string) => L(`${n(v)} ${vi}`, `${n(v)} ${one}${v === 1 ? '' : 's'}`)
  const lasting = (ms: number) => { const m = Math.round(ms / 60_000), h = Math.floor(m / 60); return h ? L(`${h} giờ${m % 60 ? ` ${m % 60} phút` : ''}`, `${h} h${m % 60 ? ` ${m % 60} min` : ''}`) : L(`${m} phút`, `${m} min`) }
  const types = (m: KeyMoment) => m.text.split('|').map(x => eventText(m.kind, x, L).toLowerCase()).join(', ')
  const title = (m: KeyMoment): ReactNode => {
    switch (m.kind) {
      case 'unlock': return m.text === 'first' ? L('Mở khoá lần đầu trong ngày', 'First unlock of the day') : m.text === 'last' ? L('Mở khoá lần cuối trong ngày', 'Last unlock of the day') : L('Mở khoá', 'Unlocked')
      case 'screen': return L(`Màn hình bật lâu nhất, ${lasting(m.end - m.t)}`, `Longest screen-on, ${lasting(m.end - m.t)}`)
      case 'walk': return many(m.count, 'bước chân', 'step')
      case 'call': return `${many(m.count, 'cuộc gọi', 'call')} (${types(m)})`
      case 'sms': return `${many(m.count, 'tin nhắn', 'message')} (${types(m)})`
      case 'wifi': return <>{L('Kết nối Wi-Fi', 'Joined Wi-Fi')} <span className="sensitive">{m.text}</span></>
      case 'charge': return L('Cắm sạc', 'Charger plugged in')
      case 'place': return m.text === 'device' ? many(m.count, 'vị trí do máy ghi', 'phone-recorded location')
        : m.text === 'photo' ? many(m.count, 'ảnh có vị trí', 'geotagged photo') : L(`${n(m.count)} địa điểm được nhắc tới`, `${n(m.count)} mentioned ${m.count === 1 ? 'place' : 'places'}`)
    }
  }
  /** Người trong cuộc gọi, tin nhắn của mốc. */
  const people = useMemo(() => {
    const out = new Map<string, [string, string][]>()
    const match = (kind: MomentKind, rows: DeviceRecord[] | null) => {
      const mine = moments.filter(m => m.kind === kind)
      if (!rows || !mine.length) return
      const day = isoDay(mine[0].t)
      const today = rows.filter(r => r.ts.startsWith(day)).map(r => ({ r, t: clock(r.ts) }))
      for (const m of mine) {
        const who = new Map<string, string>()
        for (const { r, t } of today) if (t !== null && t >= m.t && t <= m.end) who.set(r.thread, r.name || r.number || who.get(r.thread) || (lang === 'vi' ? 'Không rõ số' : 'Unknown number'))
        out.set(m.id, [...who])
      }
    }
    match('call', calls); match('sms', messages)
    return out
  }, [moments, calls, messages, lang])

  /** Dòng phụ: chỉ ghi điều có bản ghi. */
  const detail = (m: KeyMoment): ReactNode[] => {
    const who = people.get(m.id) ?? [], { battery, wifi } = nearAt(view, m.t), out: ReactNode[] = []
    if (who.length) out.push(<><span className="sensitive">{who.slice(0, 2).map(x => x[1]).join(', ')}</span>{who.length > 2 && ` +${who.length - 2}`}</>)
    // Chỉ màn hình mới biết lúc kết thúc; loại khác chỉ biết giờ của bản ghi cuối
    if (fmtHour(m.end) !== fmtHour(m.t)) out.push(m.kind === 'screen' ? L(`Đến ${fmtHour(m.end)}`, `Until ${fmtHour(m.end)}`) : L(`Bản ghi cuối ${fmtHour(m.end)}`, `Last record ${fmtHour(m.end)}`))
    if (m.kind === 'wifi') out.push(L('Lần đầu trong ngày', 'First time that day'))
    if (battery) {
      const at = clock(battery.ts), old = at !== null && m.t - at > OLD ? L(` lúc ${fmtHour(at)}`, ` at ${fmtHour(at)}`) : ''
      out.push(L(`Pin ${n(battery.value)}%${old}`, `Battery ${n(battery.value)}%${old}`))
    }
    if (m.kind !== 'wifi' && !who.length && wifi) out.push(<>{L('Wi-Fi ghi trước đó', 'Last recorded Wi-Fi')} <span className="sensitive">{wifi}</span></>)
    return out
  }

  return (
    <section className="dm" aria-label={L('Các mốc trong ngày', 'Key moments of the day')} style={{ '--c': view.color, height } as CSSProperties}>
      <header>
        <h3>{L('Các mốc trong ngày', 'Key moments')}</h3>
        {pages > 1 && <>
          <span aria-live="polite">{page * size + 1}–{Math.min(moments.length, (page + 1) * size)}/{moments.length}</span>
          <button type="button" aria-disabled={page === 0} onClick={() => turn(-1)} aria-label={L('Các mốc trước', 'Earlier moments')}><ChevronLeft size={16} aria-hidden="true" /></button>
          <button type="button" aria-disabled={page >= pages - 1} onClick={() => turn(1)} aria-label={L('Các mốc sau', 'Later moments')}><ChevronRight size={16} aria-hidden="true" /></button>
        </>}
      </header>
      {moments.length > 0 && <ol style={{ '--n': rows } as CSSProperties}>
        {moments.slice(page * size, (page + 1) * size).map(m => {
          const Icon = ICON[m.kind], on = m.id === at, who = people.get(m.id) ?? [], more = detail(m)
          return (
            <li key={m.id} className={on ? 'is-on' : undefined}>
              <button type="button" className="dm-row" aria-pressed={on} onClick={() => onFocus(m)}
                title={m.near ? L('Bấm để xem trên biểu đồ và bản đồ', 'Click to show on the chart and the map') : L('Bấm để xem trên biểu đồ', 'Click to show on the chart')}>
                <time>{fmtHour(m.t)}</time>
                <Icon size={15} aria-hidden="true" />
                <span><b>{title(m)}</b>
                  {more.length > 0 && <small>{more.map((x, i) => <Fragment key={i}>{i > 0 && ' · '}{x}</Fragment>)}</small>}</span>
                {m.near && !m.points.length && <MapPin size={13} className="dm-near" aria-label={L('Có vị trí trong vòng 30 phút', 'Has a location within 30 minutes')} />}
              </button>
              {m.read && <button type="button" className="dm-read" onClick={() => onRead(m.read!, who.length === 1 ? who[0][0] : undefined)}>{m.read === 'sms' ? L('Đọc', 'Read') : L('Xem', 'See')}</button>}
            </li>
          )
        })}
      </ol>}
      {!moments.length && <p>{L('Không có mốc nào đáng chú ý trong ngày này.', 'No notable moments on this day.')}</p>}
    </section>
  )
}
