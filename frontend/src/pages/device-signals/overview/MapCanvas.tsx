import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { MapPinOff } from 'lucide-react'
import { loadLeaflet, sharpZoom } from '../LocationBlock'
import type { Tr } from '../types'
import { mapsOf } from './places'
import { PointPopup, shapeLabel, shapeOf, type Shape } from './PointPopup'
import type { DeviceView, MapPoint } from './types'
import './map.css'

interface Inset { left: number; top: number; right: number; bottom: number }
interface Segment { view: DeviceView; n: number; hollow: boolean }
/** Các điểm chung một dấu trên màn hình; pts[0] là điểm thật mà dấu đặt vào. shots: ảnh hiện trên dấu; up, down: phần dấu ở trên và dưới điểm đó. */
interface Group { key: string; pts: MapPoint[]; segs: Segment[]; shots: MapPoint[]; x: number; y: number; w: number; up: number; down: number }

const SHAPES: Shape[] = ['device', 'photo', 'place', 'approx']
const SIZE = 28      // px, cao và rộng của một dấu
const POPUP = 284    // px
const SHOT = 44      // px, cạnh một ảnh nhỏ
const SHOT_STEP = 30 // px, ảnh sau lệch ảnh trước
const MAX_SHOTS = 3
const GROUP_UP = SIZE / 2 + 2 + SHOT   // dấu gộp: hàng ảnh nằm trên viên số đếm
const MAX_ZOOM = 19
const FAR_ZOOM = 9    // xa hơn mức này thì ngoài Việt Nam không có ảnh nền thật, bản đồ bị nhoè
const LOW = 190      // px: phần bản đồ trống thấp hơn thế này thì chỉ hiện chấm và số đếm
const START: [number, number] = [16.2, 106.5]
const isHollow = (p: MapPoint) => shapeOf(p) === 'place' || shapeOf(p) === 'approx'
const segWidth = (s: Segment) => 15 + (s.view.letter.length + String(s.n).length) * 8
const byTime = (a: MapPoint, b: MapPoint) =>
  Number(a.t === null) - Number(b.t === null) || (a.t ?? 0) - (b.t ?? 0) || (a.id < b.id ? -1 : 1)
const validPos = ({ loc }: MapPoint) =>
  Number.isFinite(loc.lat) && Number.isFinite(loc.lon) && Math.abs(loc.lat) <= 90 && Math.abs(loc.lon) <= 180

function makeGroup(pts: MapPoint[], x: number, y: number, order: Map<string, number>, plain: boolean): Group {
  const by = new Map<string, Segment>()
  for (const p of pts) {
    // Địa điểm chỉ được nhắc tới phải đếm riêng, không lẫn vào số vị trí thật của máy
    const hollow = isHollow(p), key = `${hollow}|${p.view.device}`
    const s = by.get(key)
    if (s) s.n++; else by.set(key, { view: p.view, n: 1, hollow })
  }
  const segs = [...by.values()].sort((a, b) => (order.get(a.view.device) ?? 0) - (order.get(b.view.device) ?? 0) || Number(a.hollow) - Number(b.hollow))
  // Mỗi máy một ảnh trước, còn chỗ thì thêm ảnh sớm nhất
  const photos = plain ? [] : pts.filter(p => p.loc.media?.thumb)
  const firsts = photos.filter((p, i) => photos.findIndex(q => q.view === p.view) === i)
  const shots = [...firsts, ...photos.filter(p => !firsts.includes(p))].slice(0, MAX_SHOTS)
  const base = { key: pts[0].id, pts, segs, shots, x, y }
  if (pts.length === 1) { const size = shots.length ? SHOT : SIZE; return { ...base, w: size, up: size / 2, down: size / 2 } }
  const pill = segs.reduce((w, s) => w + segWidth(s), 4)
  return { ...base, w: shots.length ? Math.max(pill, SHOT + SHOT_STEP * (shots.length - 1)) : pill, up: shots.length ? GROUP_UP : SIZE / 2, down: SIZE / 2 }
}
const overlap = (a: Group, b: Group) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 && a.y - a.up < b.y + b.down && b.y - b.up < a.y + a.down

/** Gộp đến khi không còn hai dấu nào đè lên nhau. pts đã xếp theo giờ nên điểm đầu của nhóm là điểm sớm nhất. */
function cluster(map: any, pts: MapPoint[], zoom: number, order: Map<string, number>, plain: boolean): Group[] {
  // Bước 1: lưới, để vài nghìn điểm vẫn nhanh
  const cells = new Map<string, { x: number; y: number; pts: MapPoint[] }[]>()
  const seeds: { x: number; y: number; pts: MapPoint[] }[] = []
  for (const p of pts) {
    const { x, y } = map.project([p.loc.lat, p.loc.lon], zoom)
    const cx = Math.floor(x / SIZE), cy = Math.floor(y / SIZE)
    let hit: { pts: MapPoint[] } | undefined
    for (let a = cx - 1; a <= cx + 1 && !hit; a++) for (let b = cy - 1; b <= cy + 1 && !hit; b++)
      hit = cells.get(`${a}:${b}`)?.find(c => Math.abs(c.x - x) < SIZE && Math.abs(c.y - y) < SIZE)
    if (hit) { hit.pts.push(p); continue }
    const seed = { x, y, pts: [p] }
    seeds.push(seed)
    const key = `${cx}:${cy}`, cell = cells.get(key)
    if (cell) cell.push(seed)
    else cells.set(key, [seed])
  }
  // Bước 2: dấu nhiều máy rộng hơn một ô, gộp tiếp theo khung thật
  let groups = seeds.map(s => makeGroup(s.pts, s.x, s.y, order, plain))
  for (let again = true; again;) {
    again = false
    groups.sort((a, b) => a.y - b.y)
    const gone = new Set<Group>()
    const out: Group[] = []
    for (let i = 0; i < groups.length; i++) {
      let g = groups[i]
      if (gone.has(g)) continue
      for (let j = i + 1; j < groups.length && groups[j].y - groups[i].y < GROUP_UP + SHOT / 2; j++) {
        const o = groups[j]
        if (gone.has(o) || !overlap(g, o)) continue
        gone.add(o)
        const first = byTime(g.pts[0], o.pts[0]) <= 0 ? g : o
        g = makeGroup([...g.pts, ...o.pts].sort(byTime), first.x, first.y, order, plain)
        again = true
      }
      out.push(g)
    }
    groups = out
  }
  return groups
}

/** Ảnh nhỏ trên bản đồ; data-pt để biết bấm vào ảnh nào. Tải lỗi thì còn khung màu và chữ của máy. */
function shotNode(p: MapPoint): HTMLElement {
  const el = document.createElement('span'), img = document.createElement('img'), letter = document.createElement('b')
  el.className = 'mc-shot'
  el.dataset.pt = p.id
  el.style.setProperty('--c', p.view.color)
  img.className = 'sensitive'
  img.alt = ''
  img.draggable = false
  img.loading = 'lazy'
  img.onerror = () => img.remove()
  img.src = `/thumb/${p.loc.media!.id}`
  letter.textContent = p.view.letter
  el.append(img, letter)
  if (p.loc.media!.kind === 'video') { const play = document.createElement('i'); play.className = 'mc-play'; el.append(play) }
  return el
}

function markerNode(g: Group): HTMLElement {
  if (g.shots.length) {
    if (g.pts.length === 1) return shotNode(g.shots[0])
    const stack = document.createElement('span'), row = document.createElement('span')
    stack.className = 'mc-stack'
    row.className = 'mc-shots'
    row.append(...g.shots.map(shotNode))
    stack.append(row, countNode(g))
    return stack
  }
  return countNode(g)
}

function countNode(g: Group): HTMLElement {
  const el = document.createElement('span')
  if (g.pts.length === 1) {
    el.className = `mc-dot mc-${shapeOf(g.pts[0])}`
    el.style.setProperty('--c', g.segs[0].view.color)
    el.textContent = g.segs[0].view.letter
    return el
  }
  el.className = 'mc-pill'
  for (const s of g.segs) {
    const seg = document.createElement('span')
    if (s.hollow) seg.className = 'mc-hollow'
    seg.style.setProperty('--c', s.view.color)
    seg.style.width = `${segWidth(s)}px`
    const letter = document.createElement('b'), n = document.createElement('span')
    letter.textContent = s.view.letter
    n.textContent = String(s.n)
    seg.append(letter, n)
    el.appendChild(seg)
  }
  return el
}

export function MapCanvas({ points, views, selected, onSelect, inset, hour = null, L, lang }: {
  points: MapPoint[]; views: DeviceView[]; selected: string | null; onSelect: (id: string | null) => void; inset: Inset; hour?: number | null; L: Tr; lang: string
}) {
  const host = useRef<HTMLDivElement>(null)
  const legend = useRef<HTMLUListElement>(null)
  const markers = useRef(new Map<string, any>())
  const latest = useRef({ inset, onSelect })
  const fitted = useRef<{ map: any; key: string; bottom: number; view: string }>({ map: null, key: '', bottom: 0, view: '' })
  const [popEl] = useState(() => document.createElement('div'))
  const [map, setMap] = useState<any>(null)
  const [popup, setPopup] = useState<any>(null)
  const [zoom, setZoom] = useState(5)
  const [failed, setFailed] = useState(false)
  const [outlined, setOutlined] = useState<string | null>(null)   // đang xem cả vùng của điểm này: ô thông tin đóng lại cho khỏi che, khung vẫn vẽ
  const [height, setHeight] = useState(0)
  const plain = height > 0 && height - inset.top - inset.bottom < LOW
  useEffect(() => { latest.current = { inset, onSelect } })

  const pts = useMemo(() => points.filter(validPos).sort(byTime), [points])
  const order = useMemo(() => new Map(views.map((v, i) => [v.device, i])), [views])
  const groups = useMemo(() => (map ? cluster(map, pts, zoom, order, plain) : []), [map, pts, zoom, order, plain])
  const shapes = useMemo(() => { const s = new Set(pts.map(shapeOf)); return SHAPES.filter(x => s.has(x)) }, [pts])
  // Đổi ngôn ngữ tạo mảng mới nhưng cùng tập điểm: không được căn lại bản đồ
  const setKey = useMemo(() => pts.map(p => `${p.id}@${p.loc.lat},${p.loc.lon}`).sort().join('|'), [pts])
  const group = selected === null ? undefined : groups.find(g => g.pts.some(p => p.id === selected))
  const index = group ? group.pts.findIndex(p => p.id === selected) : -1
  const point = group?.pts[index]

  useEffect(() => {
    let alive = true
    let m: any
    let watch: ResizeObserver | undefined
    loadLeaflet().then(lf => {
      if (!alive || !host.current) return
      m = lf.map(host.current, { zoomControl: false, attributionControl: false, zoomAnimation: false, fadeAnimation: false, maxZoom: MAX_ZOOM, minZoom: 3 })
      m.setView(START, 5)
      m.getPane('tilePane').classList.add('sensitive')   // chế độ che thông tin: nền bản đồ cũng lộ nơi chốn
      lf.control.zoom({ position: 'topright' }).addTo(m)
      lf.control.attribution({ position: 'bottomleft', prefix: false }).addTo(m)
      lf.tileLayer('/api/tiles/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap', maxZoom: MAX_ZOOM }).addTo(m)
      m.on('zoomend', () => setZoom(m.getZoom()))
      // Chỉ cho phóng tới mức có ảnh nền thật ở vùng đang xem; quá mức đó máy chủ kéo giãn ảnh cũ nên bản đồ bị vỡ
      m.on('moveend', () => { const c = m.getCenter(); m.setMaxZoom(Math.max(m.getZoom(), sharpZoom({ lat: c.lat, lon: c.lng }))) })
      m.on('click', () => { setOutlined(null); latest.current.onSelect(null) })
      watch = new ResizeObserver(() => { m.invalidateSize(); setHeight(host.current?.clientHeight ?? 0) })
      watch.observe(host.current)
      setPopup(lf.popup({ className: 'mc-popup', minWidth: POPUP, maxWidth: POPUP, offset: [0, -8], closeButton: false, closeOnClick: false, closeOnEscapeKey: false, autoClose: false, autoPan: false }))
      setZoom(5)
      setMap(m)
    }).catch(() => { if (alive) setFailed(true) })
    return () => {
      alive = false
      watch?.disconnect()
      m?.remove()
      setMap(null)
      setPopup(null)
    }
  }, [])

  // Căn vào vùng không bị che, chỉ khi tập điểm thay đổi hoặc bảng biểu đồ mở, đóng ở phía dưới
  useEffect(() => {
    if (!map || !pts.length) return
    const last = fitted.current, same = last.map === map && last.key === setKey
    if (same && Math.abs(last.bottom - inset.bottom) < 24) return   // đổi cỡ lặt vặt
    fitted.current = { ...last, map, key: setKey, bottom: inset.bottom }
    // Đang xem một điểm, hoặc người dùng đã tự phóng, kéo bản đồ: giữ nguyên chỗ đang xem
    if (same && (selected !== null || last.view !== viewOf(map))) return
    map.invalidateSize({ pan: false })
    const { left, top, right, bottom } = latest.current.inset
    const size = map.getSize(), edgeX = 58, edgeY = 34, over = !plain && pts.some(p => p.loc.media?.thumb) ? GROUP_UP - SIZE / 2 : 0   // ảnh nhô lên trên điểm
    const maxZoom = pts.reduce((z, p) => Math.min(z, sharpZoom(p.loc)), 14)
    const at = pts.map(p => [p.loc.lat, p.loc.lon])
    const done = () => { map.setMinZoom(Math.min(FAR_ZOOM, map.getZoom())); fitted.current.view = viewOf(map) }
    const fit = (moreTop: number, moreRight: number) => {
      map.setMinZoom(3)
      map.setMaxZoom(MAX_ZOOM)   // mức trần cũ là của vùng khác; moveend sẽ đặt lại
      const roomX = size.x - left - right - moreRight > edgeX * 2 + 40
      // Biểu đồ mở trên màn hình thấp chỉ còn một dải hẹp: giảm lề để dấu vẫn nằm trong dải đó
      const band = size.y - top - bottom - moreTop, roomY = band > 40, padY = Math.min(edgeY, (band - 40) / 2), lift = Math.min(over, Math.max(0, band - 40 - padY * 2))
      map.fitBounds(at, {
        animate: false, maxZoom,
        paddingTopLeft: [roomX ? left + edgeX : 0, roomY ? top + moreTop + padY + lift : 0],
        paddingBottomRight: [roomX ? right + moreRight + edgeX : 0, roomY ? bottom + padY : 0],
      })
      return roomX && roomY ? map.getZoom() as number : -1   // hết chỗ để né: cách này không dùng được
    }
    fit(0, 0)
    done()
    // Chú giải che mất dấu thì căn lại: né xuống dưới hoặc né sang trái, cách nào giữ được mức phóng lớn hơn
    const o = map.getContainer().getBoundingClientRect(), key = legend.current?.getBoundingClientRect()
    if (!key?.width) return
    const under = at.some(a => { const c = map.latLngToContainerPoint(a); return c.x > key.left - o.left - edgeX && c.y < key.bottom - o.top + SIZE / 2 + over })
    if (!under) return
    const down = key.bottom - o.top - top, aside = o.right - right - key.left
    const byDown = fit(down, 0), byAside = fit(0, aside)
    if (byDown < 0 && byAside < 0) fit(0, 0)
    else if (byDown >= byAside) fit(down, 0)
    done()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setKey đại diện cho pts
  }, [map, setKey, inset.bottom])

  useEffect(() => {
    if (!map) return
    const lf = window.L, layer = lf.layerGroup().addTo(map), made = markers.current
    for (const g of groups) {
      const p = g.pts[0]
      const mark = lf.marker([p.loc.lat, p.loc.lon], { icon: lf.divIcon({ className: 'mc-icon', html: markerNode(g), iconSize: [g.w, g.up + g.down], iconAnchor: [g.w / 2, g.up] }) })
      // Bấm vào một ảnh là xem ảnh đó; bấm viên số đếm thì phóng to đến khi tách ra, hết mức phóng thì mở danh sách
      const act = (e: any) => {
        const shot = (e.originalEvent?.target as Element | undefined)?.closest?.<HTMLElement>('[data-pt]')?.dataset.pt
        if (shot || g.pts.length === 1) { latest.current.onSelect(shot ?? p.id); return }
        const sharp = Math.min(...g.pts.map(q => sharpZoom(q.loc))), ids = new Set(g.pts)
        // Gộp lại với mọi điểm, vì điểm bên cạnh có thể kéo cả nhóm dính nhau
        for (let z = map.getZoom() + 1; z <= sharp; z++) if (!cluster(map, pts, z, order, plain).some(o => ids.has(o.pts[0]) && g.pts.every(q => o.pts.includes(q)))) {
          latest.current.onSelect(null)
          map.setMaxZoom(MAX_ZOOM)
          const spots = g.pts.map(q => map.project([q.loc.lat, q.loc.lon], z)), xs = spots.map(s => s.x), ys = spots.map(s => s.y)
          const { left, top, right, bottom } = latest.current.inset, size = map.getSize()
          // Giữa cụm điểm vào giữa phần bản đồ không bị che
          const cx = (Math.min(...xs) + Math.max(...xs)) / 2 + size.x / 2 - (left + size.x - right) / 2
          const cy = (Math.min(...ys) + Math.max(...ys)) / 2 + size.y / 2 - (top + size.y - bottom) / 2
          map.setView(map.unproject([cx, cy], z), z, { animate: false })
          return
        }
        latest.current.onSelect(p.id)
      }
      mark.on('click', act)
      mark.on('dblclick', () => {})   // bấm nhanh hai lần không được phóng to thêm
      mark.on('keydown', (e: any) => { const k = e.originalEvent; if (k.key === 'Enter' || k.key === ' ') { k.preventDefault(); act({}) } })
      mark.addTo(layer)
      mark.getElement()?.setAttribute('aria-label', g.pts.length === 1
        ? `${p.view.name}, ${shapeLabel(shapeOf(p), L)}`
        : g.segs.map(s => `${s.view.name}: ${L(`${s.n} điểm`, s.n === 1 ? '1 point' : `${s.n} points`)}`).join(', '))
      made.set(g.key, mark)
      if (g.pts.length === 1) accuracy(lf, p)?.addTo(layer)
    }
    return () => { layer.remove(); made.clear() }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- L đổi theo lang
  }, [map, groups, pts, order, plain, lang])

  // Điểm đang chọn: nổi dấu, vòng sai số nếu điểm nằm trong dấu gộp
  useEffect(() => {
    if (!map || !group || !point) return
    const mark = markers.current.get(group.key), el = mark?.getElement()
    el?.classList.add('mc-on')
    mark?.setZIndexOffset(1000)
    const ring = group.pts.length > 1 ? accuracy(window.L, point)?.addTo(map) : null
    return () => { el?.classList.remove('mc-on'); if (mark?._map) mark.setZIndexOffset(0); ring?.remove() }
  }, [map, group, point, lang])

  // Địa điểm Apple Maps: khung phạm vi của nơi đã xem; vạch nối từ chỗ máy đứng tới nơi muốn đến
  useEffect(() => {
    const of = point ?? pts.find(p => p.id === outlined), found = of && mapsOf(of)
    if (!map || !of || !found) return
    const { item, start } = found, lf = window.L, color = of.view.color, style = { color, weight: 1.5, dashArray: '5 5', interactive: false }
    const shape = start
      ? item.lat !== null && item.lon !== null ? lf.layerGroup([lf.polyline([[of.loc.lat, of.loc.lon], [item.lat, item.lon]], style), lf.circleMarker([item.lat, item.lon], { ...style, dashArray: undefined, radius: 6, fillColor: '#fff', fillOpacity: 1 })]) : null
      : item.area ? lf.rectangle([[item.area[0], item.area[1]], [item.area[2], item.area[3]]], { ...style, fillColor: color, fillOpacity: 0.05 }) : null
    shape?.addTo(map)
    return () => { shape?.remove() }
  }, [map, point, pts, outlined])
  // Chọn điểm khác hoặc đổi ngày thì thôi vẽ khung cũ
  useEffect(() => { if (selected !== null) setOutlined(null) }, [selected])
  useEffect(() => setOutlined(null), [setKey, hour])
  const showArea = ([s, w, n, e]: [number, number, number, number]) => {
    const { left, top, right, bottom } = latest.current.inset, floor = map.getMinZoom()
    map.setMinZoom(3)
    map.setMaxZoom(MAX_ZOOM)
    map.fitBounds([[s, w], [n, e]], { animate: false, maxZoom: Math.min(14, sharpZoom({ lat: s, lon: w })), paddingTopLeft: [left + SIZE, top + SIZE], paddingBottomRight: [right + SIZE, bottom + SIZE] })
    map.setMinZoom(Math.min(floor, map.getZoom()))
    setOutlined(shownId ?? null)
    onSelect(null)
    host.current?.focus({ preventScroll: true })
  }

  // Nội dung do React vẽ vào popEl; bề rộng cố định nên Leaflet chỉ cần đặt lại vị trí
  const at = group?.pts[0].loc
  const lat = at?.lat, lon = at?.lon, up = group?.up ?? SIZE / 2
  useEffect(() => {
    if (!map || !popup || lat === undefined || lon === undefined) return
    popup.options.offset = [0, 6 - up]   // nằm trên cả ảnh nhỏ của dấu
    popup.setLatLng([lat, lon])
    if (!map.hasLayer(popup)) popup.setContent(popEl).addTo(map)
  }, [map, popup, popEl, lat, lon, up])
  const open = point !== undefined
  useEffect(() => { if (map && popup && !open) popup.remove() }, [map, popup, open])

  const shownId = point?.id
  useEffect(() => {
    const box = host.current
    if (!map || !popup || !box || !shownId) return
    map.stop()
    const pop = popup.getElement()?.getBoundingClientRect()
    if (!pop) return
    const o = box.getBoundingClientRect(), { left, top, right, bottom } = latest.current.inset
    const area = { l: o.left + left, r: o.right - right, t: o.top + top, b: o.bottom - bottom }
    // Chừa chỗ cho cả dấu bên dưới nếu còn đủ chỗ
    const low = pop.bottom + (pop.height + up + SIZE / 2 <= area.b - area.t ? up + SIZE / 2 : 0)
    let dx = pop.left < area.l ? area.l - pop.left : Math.min(0, area.r - pop.right)
    let dy = pop.top < area.t ? area.t - pop.top : Math.max(area.t - pop.top, Math.min(0, area.b - low))
    // Tránh nút phóng và chú giải ở góc trên phải
    for (const c of [legend.current, box.querySelector('.leaflet-control-zoom')]) {
      const r = c?.getBoundingClientRect()
      if (!r?.width || pop.right + dx <= r.left - 6 || pop.left + dx >= r.right || pop.top + dy >= r.bottom + 6) continue
      const toLeft = r.left - 6 - pop.right, down = r.bottom + 6 - pop.top
      if (pop.left + toLeft >= area.l) dx = toLeft
      else if (low + down <= area.b) dy = down
    }
    if (dx || dy) map.panBy([-dx, -dy], matchMedia('(prefers-reduced-motion: reduce)').matches ? { animate: false } : undefined)
    // Bản đồ căn lại (đổi khoảng ngày, mở biểu đồ) hoặc dấu gộp đổi chỗ thì popup cũng có thể trôi ra ngoài
  }, [map, popup, shownId, setKey, inset.bottom, lat, lon, up])

  const listening = open || outlined !== null
  useEffect(() => {
    if (!listening) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { setOutlined(null); latest.current.onSelect(null) } }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [listening])

  useEffect(() => {
    const name = (cls: string, text: string) => {
      const a = host.current?.querySelector(cls)
      a?.setAttribute('title', text)
      a?.setAttribute('aria-label', text)
    }
    name('.leaflet-control-zoom-in', L('Phóng to', 'Zoom in'))
    name('.leaflet-control-zoom-out', L('Thu nhỏ', 'Zoom out'))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- L đổi theo lang
  }, [map, lang])

  const close = () => {
    if (popEl.contains(document.activeElement)) host.current?.focus({ preventScroll: true })
    onSelect(null)
  }
  const vars = { '--mc-l': `${inset.left}px`, '--mc-t': `${inset.top}px`, '--mc-r': `${inset.right}px`, '--mc-b': `${inset.bottom}px` } as CSSProperties

  return (
    <div className={open ? 'mc mc-open' : 'mc'} style={vars}>
      <div ref={host} className="mc-host" role="region" aria-label={L('Bản đồ vị trí', 'Location map')} />
      {shapes.length > 0 && !failed && (
        <ul ref={legend} className="mc-legend">
          {shapes.map(s => <li key={s}><i className={`mc-dot mc-${s}`} aria-hidden="true" />{shapeLabel(s, L)}</li>)}
        </ul>
      )}
      {(failed || !pts.length) && (
        <div className="mc-notice">
          <p role={failed ? 'alert' : 'status'}><MapPinOff size={16} aria-hidden="true" />
            {failed ? L('Không tải được bản đồ', 'The map could not be loaded') : L('Không có vị trí nào trong lựa chọn này', 'No locations in this selection')}</p>
        </div>
      )}
      {group && point && createPortal(
        <PointPopup point={point} group={group.pts} all={pts} index={index} onArea={showArea} onPick={onSelect} L={L} lang={lang} onClose={close}
          onStep={by => onSelect(group.pts[(index + by + group.pts.length) % group.pts.length].id)} />, popEl)}
    </div>
  )
}

const viewOf = (map: any) => { const c = map.getCenter(); return `${map.getZoom()}/${c.lat.toFixed(5)}/${c.lng.toFixed(5)}` }

/** Vòng sai số theo mét, chỉ cho toạ độ do máy ghi. */
function accuracy(lf: any, p: MapPoint) {
  const r = p.loc.accuracy_m
  if (shapeOf(p) !== 'device' || r === null || !(r > 0)) return null
  return lf.circle([p.loc.lat, p.loc.lon], { radius: r, color: p.view.color, weight: 1, opacity: 0.6, fillColor: p.view.color, fillOpacity: 0.14, interactive: false })
}
