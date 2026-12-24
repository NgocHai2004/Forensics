import { useEffect, useMemo, useRef, useState } from 'react'
import { Info, MapPin } from 'lucide-react'
import { apiText } from './apiText'
import { Block, NoData } from './parts'
import { fmtDate, fmtTime, parseTs, showTs } from './time'
import type { SignalLocation, Tr } from './types'
import './lists.css'

declare global { interface Window { L?: any } }

let leaflet: Promise<any> | null = null
/** Leaflet có sẵn trong /vendor và ô bản đồ ngoại tuyến /api/tiles, đúng như CaseDetail. */
export function loadLeaflet(): Promise<any> {
  if (window.L) return Promise.resolve(window.L)
  leaflet ??= new Promise((ok, fail) => {
    if (!document.getElementById('leaflet-css')) {
      const l = document.createElement('link')
      l.id = 'leaflet-css'; l.rel = 'stylesheet'; l.href = '/vendor/leaflet/leaflet.css'
      document.head.appendChild(l)
    }
    const s = document.createElement('script')
    s.src = '/vendor/leaflet/leaflet.js'
    s.onload = () => ok(window.L)
    s.onerror = () => { leaflet = null; fail(new Error('leaflet')) }
    document.head.appendChild(s)
  })
  return leaflet
}

// Vùng có ô bản đồ thật trong /data/tiles: [zoom, nam, bắc, tây, đông]. Thiếu ô thì máy chủ phóng to ô mức cha nên ảnh mờ.
// Thêm ô bản đồ mới thì cập nhật bảng này; bảng cũ chỉ làm mức phóng ban đầu xa hơn cần thiết.
const TILES = [
  [14, 20.838, 21.351, 105.579, 106.062], [14, 20.138, 20.365, 105.798, 106.062],
  [13, 10.617, 10.92, 106.523, 106.875], [13, 15.919, 16.172, 108.062, 108.325],
  [12, 19.973, 21.617, 104.941, 107.227], [12, 10.574, 10.92, 106.523, 106.875], [12, 15.877, 16.215, 108.018, 108.369],
  [11, 10.488, 11.006, 106.523, 106.875], [11, 15.792, 16.299, 107.93, 108.457],
  [10, 8.059, 23.564, 101.953, 109.688],
]
export const sharpZoom = (p: Pick<SignalLocation, 'lat' | 'lon'>) => TILES.find(([, s, n, w, e]) => p.lat >= s && p.lat <= n && p.lon >= w && p.lon <= e)?.[0] ?? 4
const NEAR = 26    // px: gần hơn thế này thì gộp thành một dấu có số đếm
const PAGE = 100

// Nội dung lấy từ máy bị thu giữ: chỉ đưa vào bằng textContent, không ghép chuỗi HTML
function popup(p: SignalLocation, others: number, L: Tr) {
  const el = document.createElement('div')
  el.className = 'ds-pop'
  const add = (tag: string, s: string) => { const x = document.createElement(tag); x.textContent = s; el.appendChild(x); el.appendChild(document.createElement('br')) }
  add('b', p.ts ? showTs(p.ts) : L('Không rõ giờ', 'Unknown time'))
  add('span', apiText(p.source, L))
  add('span', `${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}`)
  if (others) add('span', L(`Còn ${others} điểm khác sát đây, xem trong danh sách`, `${others} more points close by, see the list`))
  return el
}

const validPos = (p: SignalLocation) =>
  Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180

/** Gộp các điểm sát nhau trên màn hình. Dấu đặt tại một điểm có thật, không lấy trung bình. */
function cluster(m: any, pts: SignalLocation[]): number[][] {
  const cells = new Map<string, { x: number; y: number; ids: number[] }[]>()
  const out: number[][] = []
  pts.forEach((p, i) => {
    const { x, y } = m.project([p.lat, p.lon])
    const cx = Math.floor(x / NEAR), cy = Math.floor(y / NEAR)
    for (let a = cx - 1; a <= cx + 1; a++) for (let b = cy - 1; b <= cy + 1; b++) {
      const hit = cells.get(`${a}:${b}`)?.find(c => Math.hypot(c.x - x, c.y - y) < NEAR)
      if (hit) { hit.ids.push(i); return }
    }
    const c = { x, y, ids: [i] }
    out.push(c.ids)
    const key = `${cx}:${cy}`
    cells.set(key, [...(cells.get(key) ?? []), c])
  })
  return out
}

export function LocationBlock({ locations, total, untimed, apiNote, L }: { locations: SignalLocation[]; total: number; untimed: number; apiNote?: string; L: Tr }) {
  const host = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const map = useRef<any>(null)
  const ring = useRef<any>(null)
  const groups = useRef<number[][]>([])
  const onMark = useRef<(i: number) => void>(() => {})
  const [failed, setFailed] = useState(false)
  const [picked, setPicked] = useState<SignalLocation | null>(null)
  const [max, setMax] = useState(PAGE)
  const unknown = L('Không rõ giờ', 'Unknown time')
  // Theo thời gian; điểm không rõ giờ để cuối
  const pts = useMemo(() => locations.filter(validPos).sort((a, b) => Number(!a.ts) - Number(!b.ts) || (a.ts || '').localeCompare(b.ts || '')), [locations])
  const days = useMemo(() => {
    const m = new Map<string, number[]>()
    pts.forEach((p, i) => {
      const t = parseTs(p.ts)
      const k = t === null ? p.ts || '' : fmtDate(t)
      const ids = m.get(k)
      if (ids) ids.push(i)
      else m.set(k, [i])
    })
    return [...m]
  }, [pts])

  useEffect(() => {
    if (!pts.length) return
    let alive = true
    let watch: ResizeObserver | undefined
    loadLeaflet().then(lf => {
      if (!alive || !host.current) return
      const m = lf.map(host.current, { preferCanvas: true, zoomAnimation: false, maxZoom: 19 })
      map.current = m
      m.fitBounds(pts.map(p => [p.lat, p.lon]), { padding: [36, 36], maxZoom: pts.reduce((z, p) => Math.min(z, sharpZoom(p)), 14) })
      lf.tileLayer('/api/tiles/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap', maxZoom: 19 }).addTo(m)
      const blue = getComputedStyle(host.current).getPropertyValue('--ds-1').trim()
      const layer = lf.layerGroup().addTo(m)
      const draw = () => {
        layer.clearLayers()
        groups.current = cluster(m, pts)
        for (const ids of groups.current) {
          const at = [pts[ids[0]].lat, pts[ids[0]].lon]
          let mark
          if (ids.length === 1) mark = lf.circleMarker(at, { radius: 7, color: '#fff', weight: 2, fillColor: blue, fillOpacity: 1 })
          else {
            const n = document.createElement('span')
            n.textContent = String(ids.length)
            const w = 20 + String(ids.length).length * 6
            mark = lf.marker(at, { keyboard: false, icon: lf.divIcon({ className: 'ds-pin', html: n, iconSize: [w, 26] }) })
          }
          mark.on('click', () => onMark.current(ids[0])).addTo(layer)
        }
      }
      draw()
      m.on('zoomend', draw)
      watch = new ResizeObserver(() => m.invalidateSize())
      watch.observe(host.current)
    }).catch(() => alive && setFailed(true))
    return () => {
      alive = false
      watch?.disconnect()
      map.current?.remove()
      map.current = ring.current = null
      groups.current = []
      setPicked(null)
    }
  }, [pts])

  const select = (i: number, move: boolean) => {
    const p = pts[i], m = map.current
    setPicked(p)
    if (!m) return
    const at = [p.lat, p.lon]
    // Đang xem quanh điểm này thì giữ mức người dùng đã phóng; nhảy sang nơi khác thì về mức còn nét
    if (move) m.setView(at, m.getBounds().contains(at) ? Math.max(m.getZoom(), sharpZoom(p)) : sharpZoom(p))
    ring.current?.remove()
    ring.current = window.L.circleMarker(at, { radius: 19, color: '#195b96', weight: 3, fill: false, interactive: false }).addTo(m)
    const others = (groups.current.find(g => g.includes(i))?.length ?? 1) - 1
    m.openPopup(popup(p, others, L), at, { offset: [0, -10] })
    if (move) host.current?.scrollIntoView({ block: 'nearest' })
  }
  useEffect(() => {
    onMark.current = i => {
      setMax(n => Math.max(n, i + 1))
      select(i, false)
      // Chờ dòng được dựng rồi mới cuộn, chỉ cuộn trong danh sách
      requestAnimationFrame(() => {
        const box = list.current, row = box?.querySelector<HTMLElement>(`[data-i="${i}"]`)
        if (box && row) box.scrollTop += row.getBoundingClientRect().top - box.getBoundingClientRect().top - 40
      })
    }
  })
  useEffect(() => { map.current?.closePopup() }, [unknown])  // đổi ngôn ngữ: chữ trong popup đã cũ
  const bad = locations.length - pts.length

  return (
    <Block icon={MapPin} title={L('Vị trí theo thời gian', 'Locations over time')} sub={pts.length ? L(`${pts.length} điểm`, `${pts.length} points`) : undefined}
      note={(pts.length > 0 || bad > 0 || untimed > 0) && <>
        {pts.length > 0 && L('Mỗi chấm là một lần ghi vị trí riêng, không phải tuyến di chuyển. Dấu có số là nhiều điểm nằm sát nhau ở mức thu phóng này. Bấm một dòng để xem trên bản đồ.', 'Each dot is a separate recorded position, not a travelled route. A numbered marker is several points close together at this zoom. Select a row to show it on the map.')}
        {bad > 0 && ' ' + L(`Bỏ qua ${bad} điểm có toạ độ không hợp lệ.`, `${bad} points with invalid coordinates left out.`)}
        {untimed > 0 && ' ' + L(`${untimed} điểm không rõ giờ không hiện khi lọc theo ngày.`, `${untimed} points without a time are hidden while a date filter is on.`)}
      </>}>
      {apiNote && <p className="ds-info"><Info size={15} aria-hidden="true" /><span>{apiText(apiNote, L)}</span></p>}
      {!pts.length ? <NoData filtered={total > locations.length} L={L} /> : (
        <div className="ds-places">
          {failed
            ? <p className="ds-empty" role="alert"><b>{L('Không tải được bản đồ', 'The map could not be loaded')}</b></p>
            : <div ref={host} className="ds-map sensitive" />}
          <div ref={list} className="ds-visits">
            {days.filter(([, ids]) => ids[0] < max).map(([day, ids]) => (
              <section key={day}>
                <h4>{day || unknown}<span>{L(`${ids.length} điểm`, ids.length === 1 ? '1 point' : `${ids.length} points`)}</span></h4>
                <ol>
                  {ids.filter(i => i < max).map(i => {
                    const p = pts[i], t = parseTs(p.ts)
                    return (
                      <li key={i}>
                        <button type="button" data-i={i} aria-pressed={picked === p} onClick={() => select(i, true)}>
                          <time>{t === null ? '—' : fmtTime(t).slice(11)}</time>
                          <span className="sensitive">{p.lat.toFixed(6)}, {p.lon.toFixed(6)}</span>
                          <small>{apiText(p.source, L)}</small>
                        </button>
                      </li>
                    )
                  })}
                </ol>
              </section>
            ))}
            {pts.length > max && (
              <button type="button" className="ds-more" onClick={() => setMax(max + PAGE * 5)}>
                {L(`Hiện thêm (đang xem ${max}/${pts.length})`, `Show more (${max} of ${pts.length})`)}
              </button>
            )}
          </div>
        </div>
      )}
    </Block>
  )
}
