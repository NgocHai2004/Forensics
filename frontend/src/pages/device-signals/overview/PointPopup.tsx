import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { BatteryMedium, ChevronLeft, ChevronRight, Footprints, ImageOff, Play, Thermometer, TriangleAlert, Wifi, X } from 'lucide-react'
import { apiText } from '../apiText'
import { fmtDay, fmtHour, isoDay, parseTs, showTs } from '../time'
import type { LocationMedia, Tr } from '../types'
import { momentAt } from './model'
import { PhotoViewer } from './PhotoViewer'
import { PlaceDetail } from './PlaceDetail'
import { isRegion, mapsOf } from './places'
import type { MapPoint } from './types'
import './photo.css'

export type Shape = 'device' | 'photo' | 'place' | 'approx'
export const shapeOf = (p: MapPoint): Shape => (p.loc.approx ? 'approx' : p.loc.kind)
export const shapeLabel = (s: Shape, L: Tr) => ({
  device: L('Máy ghi nhận', 'Recorded by the phone'),
  photo: L('GPS của ảnh', 'Photo GPS'),
  place: L('Địa điểm trong ứng dụng / tin nhắn', 'Place in an app or message'),
  approx: L('Toạ độ tra từ tên địa danh', 'Coordinates looked up from a place name'),
})[s]

function warnings(point: MapPoint, L: Tr): string[] {
  const { loc } = point, out: string[] = [], maps = mapsOf(point)
  if (loc.kind === 'place') out.push(maps ? (isRegion(maps.item) ? L('Dấu là điểm giữa vùng đã xem, chưa chắc máy đã đến.', 'Middle of the area viewed, not proof that the phone was here.') : L('Chỉ là nơi được xem, chưa chắc máy đã đến.', 'Only viewed, not proof that the phone was here.'))
    : L('Chỉ là địa điểm được nhắc tới, chưa chắc máy đã đến đây.', 'Only a mentioned place, not proof that the phone was here.'))
  if (loc.approx) out.push(L('Toạ độ tra từ tên địa danh, không phải do máy ghi.', 'Looked up from a place name, not recorded by the phone.'))
  return out
}

/** Ảnh nhỏ bấm để xem lớn; thiếu ảnh nhỏ thì hiện biểu tượng, vẫn mở được bản gốc. */
function Thumb({ media, onOpen, L }: { media: LocationMedia; onOpen: () => void; L: Tr }) {
  const [failed, setFailed] = useState(false)
  const video = media.kind === 'video'
  return (
    <button type="button" className="mc-thumb" onClick={onOpen} aria-haspopup="dialog" aria-label={video ? L('Xem video', 'View video') : L('Xem ảnh lớn', 'View larger photo')}>
      {failed || !media.thumb ? <ImageOff size={20} aria-hidden="true" /> : <img className="sensitive" src={`/thumb/${media.id}`} alt="" onError={() => setFailed(true)} />}
      {video && <Play size={16} aria-hidden="true" />}
    </button>
  )
}

const STRIP = 5
function StripImage({ media }: { media: LocationMedia }) {
  const [failed, setFailed] = useState(false)
  return failed || !media.thumb ? <ImageOff size={16} aria-hidden="true" /> : <img className="sensitive" src={`/thumb/${media.id}`} alt="" onError={() => setFailed(true)} />
}
/** Dãy ảnh cùng một dấu trên bản đồ để chọn nhanh; luôn có ảnh đang xem, bấm ảnh ngoài cùng thì dãy trượt tiếp. */
function PhotoStrip({ group, current, onPick, L }: { group: MapPoint[]; current: string; onPick: (id: string) => void; L: Tr }) {
  const photos = group.filter(p => p.loc.media)
  if (photos.length < 2) return null
  // Điểm không có ảnh thì dãy đứng ở ảnh ngay trước nó
  const now = group.findIndex(p => p.id === current)
  const at = Math.max(0, photos.findLastIndex(p => group.indexOf(p) <= now))
  const start = Math.max(0, Math.min(at - 2, photos.length - STRIP))
  return (
    <div className="mc-strip" role="group" aria-label={L(`${photos.length} ảnh ở đây`, `${photos.length} photos here`)}>
      {photos.slice(start, start + STRIP).map((p, i) => (
        <button key={p.id} type="button" aria-pressed={p.id === current} title={p.loc.ts ? showTs(p.loc.ts) : L('Không rõ thời điểm', 'Unknown time')}
          aria-label={L(`Ảnh ${start + i + 1}/${photos.length}, ${p.view.name}`, `Photo ${start + i + 1}/${photos.length}, ${p.view.name}`)}
          style={{ '--c': p.view.color } as CSSProperties} onClick={() => onPick(p.id)}>
          <StripImage media={p.loc.media!} />
        </button>
      ))}
    </div>
  )
}

/** Nội dung popup của một điểm. Mọi chuỗi từ thiết bị chỉ đi qua text node của React. */
export function PointPopup({ point, group, all, index, onArea, onPick, onStep, onClose, L, lang }: {
  point: MapPoint; group: MapPoint[]; all: MapPoint[]; index: number; onArea: (area: [number, number, number, number]) => void; onPick: (id: string) => void; onStep: (by: 1 | -1) => void; onClose: () => void; L: Tr; lang: string
}) {
  const { view, loc } = point
  const count = group.length
  const root = useRef<HTMLDivElement>(null)
  const [viewing, setViewing] = useState(false)
  // Đóng khung xem thì trả focus về ảnh của điểm đang hiện, có thể khác ảnh lúc mở
  useEffect(() => {
    if (!viewing) return
    return () => { (root.current?.querySelector<HTMLElement>('.mc-thumb') ?? root.current?.querySelector('button'))?.focus({ preventScroll: true }) }
  }, [viewing])
  // Khung xem chỉ dừng ở điểm có tệp, bỏ qua điểm không có ảnh
  const viewStep = (by: 1 | -1) => {
    for (let i = (index + by + count) % count; i !== index; i = (i + by + count) % count)
      if (group[i].loc.media) return onPick(group[i].id)
  }
  const num = (n: number, digits = 0) => n.toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US', { maximumFractionDigits: digits })
  const at = parseTs(loc.ts)
  // Bản ghi có giờ riêng; khác ngày với điểm thì ghi cả ngày
  const when = (ts: string) => {
    const t = parseTs(ts)
    if (t === null) return ts
    return at !== null && isoDay(at) === isoDay(t) ? fmtHour(t) : `${fmtDay(t)} ${fmtHour(t)}`
  }
  const rows: { key: string; icon: ReactNode; name: string; value: ReactNode; time: string }[] = []
  if (at !== null && loc.kind !== 'place') {
    const m = momentAt(view, loc.ts)
    if (m.battery) rows.push({ key: 'b', icon: <BatteryMedium size={14} aria-hidden="true" />, name: L('Pin', 'Battery'), value: `${num(m.battery.value)}%`, time: when(m.battery.ts) })
    if (m.temp) rows.push({ key: 't', icon: <Thermometer size={14} aria-hidden="true" />, name: L('Nhiệt độ pin', 'Battery temp.'), value: `${num(m.temp.value, 1)} °C`, time: when(m.temp.ts) })
    if (m.wifi) rows.push({ key: 'w', icon: <Wifi size={14} aria-hidden="true" />, name: L('Wi-Fi gần nhất', 'Last Wi-Fi joined'), value: <span className="sensitive">{m.wifi.name}</span>, time: when(m.wifi.ts) })
    if (m.day && m.day.steps !== null) rows.push({ key: 's', icon: <Footprints size={14} aria-hidden="true" />, name: L('Số bước', 'Steps'), value: num(m.day.steps), time: L('cả ngày', 'whole day') })
  }
  const warn = warnings(point, L)
  const source = apiText(loc.source, L)

  return (
    <div ref={root} className="mc-pop" role="dialog" tabIndex={-1} aria-label={L(`Vị trí của ${view.name}`, `Location of ${view.name}`)}>
      <header>
        <i className="mc-mark" style={{ background: view.color }}>{view.letter}</i>
        <b title={view.name}>{view.name}</b>
        <button type="button" onClick={onClose} aria-label={L('Đóng', 'Close')}><X size={16} aria-hidden="true" /></button>
      </header>
      <div className="mc-when">
        <time>{loc.ts ? showTs(loc.ts) : L('Không rõ thời điểm', 'Unknown time')}</time>
        {count > 1 && (
          <span className="mc-pager">
            <button type="button" onClick={() => onStep(-1)} aria-label={L('Điểm trước', 'Previous point')}><ChevronLeft size={16} aria-hidden="true" /></button>
            <span aria-live="polite">{index + 1}/{count}</span>
            <button type="button" onClick={() => onStep(1)} aria-label={L('Điểm sau', 'Next point')}><ChevronRight size={16} aria-hidden="true" /></button>
          </span>
        )}
      </div>
      <div className="mc-about">
        <div>
          <p className="mc-clip" title={source}>{shapeLabel(shapeOf(point), L)}{source && ` · ${source}`}</p>
          {loc.label && <p className="mc-clip mc-label sensitive">{loc.label}</p>}
          <p className="mc-pos">
            <span className="sensitive">{loc.lat.toFixed(6)}, {loc.lon.toFixed(6)}</span>
            {loc.accuracy_m !== null && <span>{L(`sai số khoảng ${num(loc.accuracy_m)} m`, `accurate to about ${num(loc.accuracy_m)} m`)}</span>}
          </p>
        </div>
        {loc.media && <Thumb key={loc.media.id} media={loc.media} onOpen={() => setViewing(true)} L={L} />}
      </div>
      <PlaceDetail point={point} all={all} onPick={onPick} onArea={onArea} L={L} lang={lang} />
      <PhotoStrip group={group} current={point.id} onPick={onPick} L={L} />
      {warn.length > 0 && <p className="mc-warn"><TriangleAlert size={14} aria-hidden="true" /><span>{warn.join(' ')}</span></p>}
      {rows.length > 0 && (
        <section>
          <h4>{L('Máy lúc đó', 'Phone at that time')}</h4>
          <dl>
            {rows.map(r => <div key={r.key}><dt>{r.icon}{r.name}</dt><dd>{r.value}</dd><dd><time>{r.time}</time></dd></div>)}
          </dl>
        </section>
      )}
      {viewing && loc.media && (
        <PhotoViewer point={point} media={loc.media} index={index} count={count} L={L} onClose={() => setViewing(false)}
          onStep={group.some((p, i) => i !== index && p.loc.media) ? viewStep : null} />
      )}
    </div>
  )
}
