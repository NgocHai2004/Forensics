import { Eye, Maximize2, Route, Search } from 'lucide-react'
import { fmtDay, fmtHour, isoDay, parseTs } from '../time'
import type { MapsAction, Tr } from '../types'
import { around, extent, kmBetween, levelText, mapsOf, pointOf } from './places'
import type { MapPoint } from './types'

const ICON = { search: Search, place: Eye, route: Route }
const SHOWN = 4
const both = (a: { lat: number; lon: number }, b: { lat: number; lon: number }): [number, number, number, number] =>
  [Math.min(a.lat, b.lat), Math.min(a.lon, b.lon), Math.max(a.lat, b.lat), Math.max(a.lon, b.lon)]

/** Chi tiết của một điểm Apple Maps: nơi nào, rộng bao nhiêu, và người dùng đã làm gì trước, sau đó. */
export function PlaceDetail({ point, all, onPick, onArea, L, lang }: {
  point: MapPoint; all: MapPoint[]; onPick: (id: string) => void; onArea: (area: [number, number, number, number]) => void; L: Tr; lang: string
}) {
  const found = mapsOf(point)
  if (!found) return null
  const { item, start } = found
  const num = (n: number) => n.toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US', { maximumFractionDigits: n < 10 ? 1 : 0 })
  const far = (km: number) => (km < 1 ? `${num(Math.max(1, Math.round(km * 1000)))} m` : `${num(km)} km`)
  const history = point.view.full.maps ?? [], near = around(history, item, SHOWN), at = parseTs(point.loc.ts)
  const when = (ts: string) => { const t = parseTs(ts); return t === null ? '—' : at !== null && isoDay(at) === isoDay(t) ? fmtHour(t) : `${fmtDay(t)} ${fmtHour(t)}` }
  const address = start ? item.start!.address : item.address
  const area = !start && item.area, size = area && extent(area)
  const away = start && item.lat !== null && item.lon !== null ? kmBetween(point.loc, { lat: item.lat, lon: item.lon }) : null
  const text = (m: MapsAction) => {
    const name = <span className="sensitive">{m.action === 'search' ? m.query : m.name || L('không rõ tên', 'unnamed')}</span>
    if (m.action === 'search') return <>{L('Tìm', 'Searched')} “{name}”</>
    return m.action === 'route' ? <>{L('Xin chỉ đường tới', 'Asked for directions to')} {name}</> : <>{L('Xem địa điểm', 'Viewed')} {name}</>
  }
  return (
    <>
      <dl className="pd">
        {!start && levelText(item, L) && <div><dt>{L('Loại', 'Type')}</dt><dd>{levelText(item, L)}</dd></div>}
        {address && <div><dt>{start ? L('Máy ở', 'Phone at') : L('Địa chỉ', 'Address')}</dt><dd className="sensitive">{address}</dd></div>}
        {start && item.name && <div><dt>{L('Điểm đến', 'Destination')}</dt><dd><span className="sensitive">{item.address || item.name}</span>{away !== null && L(` · ${far(away)} đường thẳng`, ` · ${far(away)} in a straight line`)}
          {item.lat !== null && item.lon !== null && <button type="button" className="pd-area" onClick={() => onArea(both(point.loc, { lat: item.lat!, lon: item.lon! }))}><Maximize2 size={12} aria-hidden="true" />{L('Xem hai nơi', 'Show both')}</button>}</dd></div>}
        {area && size && <div><dt>{L('Phạm vi', 'Extent')}</dt><dd>~{size[0] >= 1 && size[1] >= 1 ? num(size[0]) : far(size[0])} × {far(size[1])}
          <button type="button" className="pd-area" onClick={() => onArea(area)}><Maximize2 size={12} aria-hidden="true" />{L('Xem vùng', 'Show area')}</button></dd></div>}
      </dl>
      {near.length > 1 && (
        <section className="pd-log">
          <h4>{L('Lịch sử Apple Maps', 'Apple Maps history')}{history.length > near.length && L(` · hiện ${near.length}/${history.length}`, ` · showing ${near.length} of ${history.length}`)}</h4>
          <ol>
            {near.map((m, i) => {
              const Icon = ICON[m.action], to = pointOf(m, point, all), on = m === item
              const line = <><time>{when(m.ts)}</time><Icon size={13} aria-hidden="true" /><span>{text(m)}</span></>
              return <li key={`${m.ts}-${i}`} aria-current={on || undefined}>
                {to && !on ? <button type="button" title={L('Bấm để xem trên bản đồ', 'Click to show on the map')} onClick={e => { e.currentTarget.closest<HTMLElement>('.mc-pop')?.focus({ preventScroll: true }); onPick(to.id) }}>{line}</button> : <div>{line}</div>}</li>
            })}
          </ol>
        </section>
      )}
    </>
  )
}
