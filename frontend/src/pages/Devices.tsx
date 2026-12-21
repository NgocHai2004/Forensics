import { ErrorToast } from '../components/ErrorToast'
import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { FormEvent, MouseEvent, ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { MapPin, Route, FolderPlus, ArrowLeft, FolderCog, X, ChevronLeft, ChevronRight, ChevronDown, HardDrive, Smartphone, Layers, Files, AlertTriangle, Plus, LogOut, Play, RotateCcw, KeyRound, Download, RefreshCw, History, Pencil, Trash2, Eye, FolderOpen, Activity, Network, Package } from 'lucide-react'
import { logout } from '../auth'
import { DeviceThumb } from '../components/DeviceThumb'
import { CaseShell } from '../components/CaseRail'
import { ForensicLoader } from '../components/ForensicLoader'
const ForensicForceGraph = lazy(() => import('../components/force-graph/ForensicForceGraph'))
import { useI18n } from '../i18n'
import { NotificationBell, useNotify } from '../notify'
import { api, ApiError, fmtSize } from '../api'
import type { AuditEntry, Case, Device, Subject, FileItem, Kind, DeviceAcqState, DeviceInfo, SystemStats, SyncItem, LocationPoint } from '../api'

type Usb = Awaited<ReturnType<typeof api.usb>>['items'][number]
type Stage = DeviceAcqState['stage']
type Card = { name: string; serial: string | null; usb?: Usb; dev?: Device }

const STAGE_CONFIG: Record<
  Stage,
  { label: string; enLabel: string; btn: string; enBtn: string; borderCls: string }
> = {
  // màu vạch trái của thẻ thay cho nhãn (viền ngoài để xám nhạt): vàng = đã có image, xanh dương = đang chạy, xanh lá = xong, đỏ = lỗi
  new: { label: 'Chưa image', enLabel: 'Not imaged', btn: 'Thu thập dữ liệu', enBtn: 'Collect Data', borderCls: 'border-l-line' },
  imaging: { label: 'Đang image…', enLabel: 'Imaging…', btn: 'Đang đóng gói…', enBtn: 'Creating image…', borderCls: 'border-l-blue-500' },
  imaged: { label: 'Đã image', enLabel: 'Imaged', btn: 'Bắt đầu trích xuất', enBtn: 'Start Extraction', borderCls: 'border-l-amber-400' },
  partial: { label: 'Thu dở', enLabel: 'Partial', btn: 'Tiếp tục trích xuất', enBtn: 'Resume Extraction', borderCls: 'border-l-amber-400' },
  extracting: { label: 'Đang thu…', enLabel: 'Extracting…', btn: 'Đang trích xuất…', enBtn: 'Extracting…', borderCls: 'border-l-blue-500' },
  done: { label: 'Hoàn tất', enLabel: 'Done', btn: 'Xem chứng cứ vụ án', enBtn: 'View Case Evidence', borderCls: 'border-l-emerald-500' },
  error: { label: 'Lỗi', enLabel: 'Error', btn: 'Trích xuất lại', enBtn: 'Retry Extraction', borderCls: 'border-l-rose-500' },
}

const CASE_KEY = 'mf_case'
const MAP_COLORS = ['#0078d4', '#16a34a', '#d97706', '#9333ea', '#0891b2', '#4f46e5', '#0d9488', '#65a30d']
// loại tệp cho dashboard: cùng key/màu với STORE ở CaseDetail.tsx và _STORE_SQL ở main.py
const FIELD = 'h-10 w-full rounded-lg border border-line bg-card px-3 text-sm text-ink placeholder:text-muted focus:border-primary focus:outline-none'
const BTN = 'inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-white transition-colors duration-150 hover:bg-primary-hover disabled:opacity-50'
const BTN2 = 'inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-line bg-card px-4 text-sm font-medium text-ink transition-colors duration-150 hover:bg-hover'
const DLG = 'm-auto w-[min(28rem,calc(100vw-2rem))] rounded-xl bg-card p-0 text-ink shadow-xl backdrop:bg-navy/40'
const CLOSE = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted transition-colors duration-150 hover:bg-hover hover:text-ink'

const SYNC_LABEL: Record<SyncItem['status'], string> = {
  pending: 'Chờ gửi', sending: 'Đang gửi', done: 'Đã đồng bộ', error: 'Lỗi gửi', skipped: 'Bỏ qua',
}
const SYNC_CLS: Record<SyncItem['status'], string> = {
  pending: 'bg-amber-50 text-amber-700', sending: 'bg-blue-50 text-blue-700', done: 'bg-emerald-50 text-emerald-700',
  error: 'bg-rose-50 text-rose-700', skipped: 'bg-slate-100 text-muted',
}

function formatDateTime(dStr?: string) {
  if (!dStr) return '—'
  try {
    const d = new Date(dStr)
    if (isNaN(d.getTime())) return dStr
    const pad = (n: number) => n.toString().padStart(2, '0')
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  } catch {
    return dStr
  }
}

// Nút icon trên thẻ: nhãn hiện ngay khi di chuột / focus (title của trình duyệt hiện chậm, không hiện khi dùng bàn phím).
// Bọc span: nút bị khoá vẫn hiện lý do; chặn click lan lên thẻ (thẻ trích xuất xong bấm vào là mở chứng cứ).
function IconBtn({ label, tip, disabled, onClick, children }: {
  label: string; tip: string; disabled?: boolean; onClick: (e: MouseEvent) => void; children: ReactNode
}) {
  const id = useId()
  return (
    <span className="group/tip relative flex shrink-0" onClick={e => e.stopPropagation()}>
      <button type="button" disabled={disabled} onClick={onClick} aria-label={label} aria-describedby={tip !== label ? id : undefined}
        className="cursor-pointer rounded p-0.5 text-primary transition-colors hover:bg-primary-soft disabled:cursor-not-allowed disabled:text-muted/50 disabled:hover:bg-transparent">
        {children}
      </button>
      <span id={id} role="tooltip"
        className="invisible pointer-events-none absolute top-full right-0 z-50 mt-1 w-max max-w-56 rounded-md bg-[#071530] px-2 py-1 text-xs font-medium leading-snug text-white opacity-0 shadow-xl border border-white/20 transition-opacity duration-100 group-hover/tip:visible group-hover/tip:opacity-100 group-focus-within/tip:visible group-focus-within/tip:opacity-100">
        {tip}
      </span>
    </span>
  )
}

export default function Devices() {
  const navigate = useNavigate()
  const { lang, theme } = useI18n()
  const isVi = lang === 'vi'
  const L = (vi: string, en: string) => (isVi ? vi : en)
  const [cases, setCases] = useState<Case[] | null>(null)
  const [searchParams, setSearchParams] = useSearchParams()
  const urlCase = searchParams.get('case') || ''
  const urlSubject = searchParams.get('subject')
  const rawDeviceParam = searchParams.get('device') || ''
  const [caseName, setCaseName] = useState('')
  const [subjects, setSubjects] = useState<Subject[]>([])
  const [subjectId, setSubjectId] = useState<number | null>(urlSubject ? Number(urlSubject) : null)
  const [mapOpen, setMapOpen] = useState(searchParams.get('open') === 'map')
  const [graphOpen, setGraphOpen] = useState(searchParams.get('open') === 'graph')
  // mở từ rail trang Đối tượng (?open=) thì đóng là quay về trang đó
  const backToSubjects = () => navigate(`/cases/${encodeURIComponent(urlCase)}/subjects`)
  const closeMap = () => (searchParams.get('open') === 'map' && urlCase ? backToSubjects() : navigate('/cases'))
  const closeGraph = () => (searchParams.get('open') === 'graph' && urlCase ? backToSubjects() : navigate('/cases'))
  const fromRail = searchParams.get('open') === 'map' || searchParams.get('open') === 'graph'
  // chuyển map <-> graph trên rail chỉ đổi query, trang không mount lại
  useEffect(() => {
    const o = searchParams.get('open')
    if (o === 'map' || o === 'graph') { setMapOpen(o === 'map'); setGraphOpen(o === 'graph') }
  }, [searchParams])
  const [mapLoading, setMapLoading] = useState(false)
  const [mapPoints, setMapPoints] = useState<LocationPoint[]>([])
  const [mapDevices, setMapDevices] = useState<string[]>([])
  const [mapHidden, setMapHidden] = useState<Record<string, boolean>>({})
  const [mapShowPath, setMapShowPath] = useState(true)
  const [mapDetail, setMapDetail] = useState<{ pt: LocationPoint; text?: string; loading?: boolean } | null>(null)
  const openMapDetail = (pt: LocationPoint) => {
    setMapCrossDetail(null)
    const s = (pt.source || '').toLowerCase()
    const isMedia = s.includes('ảnh') || s.includes('image') || s.includes('video')
    if (isMedia) {
      setMapDetail({ pt, loading: false })
      return
    }
    setMapDetail({ pt, loading: true })
    fetch(pt.url)
      .then((r) => r.text())
      .then((text) => setMapDetail({ pt, text, loading: false }))
      .catch(() => setMapDetail({ pt, text: pt.detail, loading: false }))
  }
  const [mapFrom, setMapFrom] = useState('')
  const [mapNow, setMapNow] = useState(() => new Date())
  useEffect(() => {
    if (!mapOpen) return
    const t = setInterval(() => setMapNow(new Date()), 30000)
    return () => clearInterval(t)
  }, [mapOpen])
  const [mapTo, setMapTo] = useState('')
  const mapDivRef = useRef<HTMLDivElement>(null)
  const mapInstRef = useRef<any>(null)
  const [mapOpenDevs, setMapOpenDevs] = useState<Record<string, boolean>>({})
  const [mapOpenCats, setMapOpenCats] = useState<Record<string, boolean>>({})
  const [mapLoc1, setMapLoc1] = useState('')
  const [mapLoc2, setMapLoc2] = useState('')

  const mapLoc1Options = useMemo(() => {
    const counts = new Map<string, number>()
    for (const p of mapPoints) {
      if (mapHidden[p.device]) continue
      const l1 = (p.loc1 || '').trim()
      if (l1) counts.set(l1, (counts.get(l1) || 0) + 1)
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])
  }, [mapPoints, mapHidden])

  const mapLoc2Options = useMemo(() => {
    if (!mapLoc1) return []
    const counts = new Map<string, number>()
    for (const p of mapPoints) {
      if (mapHidden[p.device]) continue
      if ((p.loc1 || '').trim() !== mapLoc1) continue
      const l2 = (p.loc2 || '').trim()
      if (l2) counts.set(l2, (counts.get(l2) || 0) + 1)
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])
  }, [mapPoints, mapHidden, mapLoc1])

  const mapFiltered = useMemo(() => mapPoints.filter((p) => {
    if (mapHidden[p.device]) return false
    const d = (p.time || '').slice(0, 10)
    if (mapFrom && (!d || d < mapFrom)) return false
    if (mapTo && (!d || d > mapTo)) return false
    if (mapLoc1 && (p.loc1 || '').trim() !== mapLoc1) return false
    if (mapLoc2 && (p.loc2 || '').trim() !== mapLoc2) return false
    return true
  }), [mapPoints, mapHidden, mapFrom, mapTo, mapLoc1, mapLoc2])

  const [mapCrossDetail, setMapCrossDetail] = useState<{
    key: string; lat: number; lon: number; pts: LocationPoint[]; devs: string[]; minTime: string; maxTime: string
  } | null>(null)

  const haversineM = (lat1: number, lon1: number, lat2: number, lon2: number) => {
    const R = 6371000
    const toRad = (v: number) => (v * Math.PI) / 180
    const dLat = toRad(lat2 - lat1)
    const dLon = toRad(lon2 - lon1)
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2
    return 2 * R * Math.asin(Math.sqrt(a))
  }

  const mapCross = useMemo(() => {
    const clusters: Array<{ lat: number; lon: number; pts: LocationPoint[] }> = []
    for (const p of mapFiltered) {
      let found = null as (typeof clusters)[number] | null
      for (const c of clusters) {
        if (haversineM(c.lat, c.lon, p.lat, p.lon) <= 50) {
          found = c
          break
        }
      }
      if (found) found.pts.push(p)
      else clusters.push({ lat: p.lat, lon: p.lon, pts: [p] })
    }
    return clusters
      .map((c, idx) => {
        const devs = Array.from(new Set(c.pts.map((x) => x.device)))
        const times = c.pts.map((x) => x.time).filter(Boolean).sort()
        return {
          key: `cross-${idx}-${c.lat.toFixed(5)}-${c.lon.toFixed(5)}`,
          lat: c.lat,
          lon: c.lon,
          pts: c.pts,
          devs,
          minTime: times[0] || '',
          maxTime: times[times.length - 1] || '',
        }
      })
      .filter((c) => c.devs.length >= 2)
      .sort((a, b) => b.pts.length - a.pts.length)
  }, [mapFiltered])

  const mapTimeline = useMemo(() => {
    return [...mapFiltered].sort((a, b) => (b.time || '').localeCompare(a.time || ''))
  }, [mapFiltered])

  const mapTree = useMemo(() => {
    const catOf = (source: string) => {
      const s = (source || '').toLowerCase()
      if (s.includes('ảnh') || s.includes('image') || s.includes('photo')) return 'photo'
      if (s.includes('chat') || s.includes('zalo') || s.includes('telegram') || s.includes('messenger')) return 'chat'
      if (s.includes('video')) return 'video'
      return 'loc'
    }
    const byDev = new Map<string, Record<'photo' | 'chat' | 'video' | 'loc', LocationPoint[]>>()
    for (const p of mapFiltered) {
      let cats = byDev.get(p.device)
      if (!cats) {
        cats = { photo: [], chat: [], video: [], loc: [] }
        byDev.set(p.device, cats)
      }
      cats[catOf(p.source)].push(p)
    }
    return Array.from(byDev.entries()).map(([device, cats]) => ({
      device,
      total: cats.photo.length + cats.chat.length + cats.video.length + cats.loc.length,
      cats,
    }))
  }, [mapFiltered])

  const focusMapPoint = (pt: LocationPoint, openDetail = true) => {
    mapInstRef.current?.setView([pt.lat, pt.lon], Math.max(mapInstRef.current?.getZoom?.() || 12, 16), { animate: true })
    if (openDetail) openMapDetail(pt)
  }

  const [devs, setDevs] = useState<Device[]>([])
  const activeDevice = useMemo(() => {
    if (!rawDeviceParam) return ''
    if (/^\d+$/.test(rawDeviceParam)) return devs.find(d => String(d.id) === rawDeviceParam)?.name ?? ''
    return rawDeviceParam
  }, [rawDeviceParam, devs])
  const waitingDevice = !!(rawDeviceParam && /^\d+$/.test(rawDeviceParam) && !activeDevice)

  useEffect(() => {
    if (!mapOpen || !caseName || caseName === '__all__' || waitingDevice) return
    let alive = true
    setMapLoading(true)
    setMapPoints([]); setMapDevices([]); setMapDetail(null); setMapLoc1(''); setMapLoc2('')
    api.mapLocations(caseName === '__all__' ? '__all__' : caseName,activeDevice || undefined)
      .then((r) => {
        if (!alive) return
        const items = activeDevice ? r.items.filter(p => p.device === activeDevice) : r.items
        const devList = activeDevice ? r.devices.filter(d => d === activeDevice) : r.devices
        setMapPoints(items)
        setMapDevices(devList)
        setMapHidden({})
      })
      .catch(() => { if (alive) { setMapPoints([]); setMapDevices([]) } })
      .finally(() => { if (alive) setMapLoading(false) })
    return () => { alive = false }
  }, [mapOpen, caseName, activeDevice, waitingDevice])

  useEffect(() => {
    if (!mapOpen || !mapDivRef.current) return
    const filtered = mapFiltered
    let map: any = null
    let cancelled = false
    const render = () => {
      const L = (window as any).L
      if (cancelled || !L || !mapDivRef.current) return
      map = L.map(mapDivRef.current).setView([21.0285, 105.8542], 12)
      mapInstRef.current = map
      L.tileLayer('/api/tiles/{z}/{x}/{y}.png', {
        maxZoom: 18, maxNativeZoom: 14,
        attribution: '&copy; OpenStreetMap',
      }).addTo(map)
      const colorMap: Record<string, string> = {}
      mapDevices.forEach((dev, i) => { colorMap[dev] = MAP_COLORS[i % MAP_COLORS.length] })
      const byDev: Record<string, [number, number][]> = {}
      const bounds: [number, number][] = []
      const esc = (s: string) => String(s || '').replace(/[<>&"]/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[ch] || ch))
      const clusters = new Map<string, typeof filtered>()
      const clusterCenters: Array<{ key: string; lat: number; lon: number }> = []
      filtered.forEach((pt) => {
        const ll: [number, number] = [pt.lat, pt.lon]
        bounds.push(ll)
        ;(byDev[pt.device] ||= []).push(ll)
        let matchedKey: string | null = null
        for (const cc of clusterCenters) {
          if (haversineM(cc.lat, cc.lon, pt.lat, pt.lon) <= 50) {
            matchedKey = cc.key
            break
          }
        }
        if (!matchedKey) {
          matchedKey = `c-${clusterCenters.length}`
          clusterCenters.push({ key: matchedKey, lat: pt.lat, lon: pt.lon })
          clusters.set(matchedKey, [pt])
        } else {
          clusters.get(matchedKey)!.push(pt)
        }
      })

      const kindSvg = (source: string, sz = 16) => {
        const s = (source || '').toLowerCase()
        if (s.includes('ảnh') || s.includes('image') || s.includes('photo')) {
          return `<svg width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="#fff"><path d="M9 3L7.17 5H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3.17L15 3H9zm3 14.5A4.5 4.5 0 1 1 16.5 13 4.5 4.5 0 0 1 12 17.5z"/></svg>`
        }
        if (s.includes('video')) {
          return `<svg width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="#fff"><path d="M17 10.5V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3.5l5 4v-11l-5 4z"/></svg>`
        }
        if (s.includes('chat') || s.includes('zalo') || s.includes('telegram') || s.includes('messenger') || s.includes('tin nhắn')) {
          return `<svg width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="#fff"><path d="M20 2H4a2 2 0 0 0-2 2v18l4-4h14a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2z"/></svg>`
        }
        return `<svg width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="#fff"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5A2.5 2.5 0 1 1 14.5 9 2.5 2.5 0 0 1 12 11.5z"/></svg>`
      }

      const sortedClusters = Array.from(clusters.values()).sort((a, b) => {
        const ac = new Set(a.map((p) => p.device)).size >= 2 ? 1 : 0
        const bc = new Set(b.map((p) => p.device)).size >= 2 ? 1 : 0
        return ac - bc
      })
      sortedClusters.forEach((pts) => {
        const first = pts[0]
        const ll: [number, number] = [first.lat, first.lon]
        const devsInCluster = Array.from(new Set(pts.map((p) => p.device)))
        const isMulti = pts.length >= 2
        const isCrossDevice = devsInCluster.length >= 2

        if (!isMulti) {
          const col = colorMap[first.device] || '#0078d4'
          const icon = L.divIcon({
            className: '',
            iconSize: [28, 28],
            iconAnchor: [14, 14],
            html: `<div style="width:28px;height:28px;border-radius:9999px;background:${col};border:2.5px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;cursor:pointer;">${kindSvg(first.source, 16)}</div>`,
          })
          const mk = L.marker(ll, { icon }).addTo(map)
          const idx0 = filtered.indexOf(first)
          const thumbHtml = first.thumb
            ? `<img src="${first.thumb}" data-map-idx="${idx0}" style="max-width:190px;max-height:130px;border-radius:6px;margin-bottom:6px;display:block;object-fit:cover;cursor:pointer;" />`
            : ''
          mk.bindPopup(
            `<div data-map-idx="${idx0}" style="min-width:190px;font-size:12px;cursor:pointer;">${thumbHtml}<div style="font-weight:700;color:${col};margin-bottom:2px;">${esc(first.device)}</div><div><b>${esc(first.time || (lang === 'en' ? 'Unknown time' : 'Không rõ giờ'))}</b> · ${esc(first.source)}</div><div style="color:#1e293b;margin:3px 0;text-decoration:underline;text-decoration-color:#94a3b8;">${esc(first.detail)}</div><div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-top:4px;"><code style="font-size:11px;color:#64748b;">${first.lat.toFixed(6)}, ${first.lon.toFixed(6)}</code><span style="font-size:11px;font-weight:700;color:#0284c7;">${lang === 'en' ? 'View details →' : 'Xem chi tiết →'}</span></div></div>`,
            { maxWidth: 290 }
          )
        } else {
          const col = colorMap[first.device] || '#0078d4'
          const hiColor = isCrossDevice ? '#ef4444' : col
          const ringColor = isCrossDevice ? '#fef08a' : '#ffffff'
          if (isCrossDevice) {
            L.circleMarker(ll, {
            radius: 16,
            color: hiColor,
            weight: 2,
            opacity: 0.6,
            fillColor: hiColor,
            fillOpacity: 0.22,
              interactive: false,
            }).addTo(map)
          }
          const warnSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="#fff"><path d="M12 2L1 21h22L12 2zm1 14h-2v-2h2v2zm0-4h-2V8h2v4z"/></svg>'
          const innerIcon = isCrossDevice ? warnSvg : kindSvg(first.source, 18)
          const pulseStyle = isCrossDevice ? 'animation:mfCrossPulse 1.2s ease-in-out infinite;' : ''
          const sz = isCrossDevice ? 36 : 30
          const half = sz / 2
          const icon = L.divIcon({
            className: '',
            iconSize: [sz, sz],
            iconAnchor: [half, half],
            html: `<div style="position:relative;width:${sz}px;height:${sz}px;border-radius:9999px;background:${hiColor};color:#fff;border:2.5px solid ${ringColor};box-shadow:0 0 14px ${hiColor};display:flex;align-items:center;justify-content:center;cursor:pointer;${pulseStyle}">${innerIcon}<span style="position:absolute;top:-6px;right:-7px;min-width:17px;height:17px;padding:0 4px;border-radius:9999px;background:${isCrossDevice ? '#b91c1c' : '#0f172a'};color:#fff;border:1.5px solid #fff;font-size:10px;font-weight:800;line-height:14px;text-align:center;">${pts.length}</span></div>`,
          })
          const mk = L.marker(ll, { icon, zIndexOffset: isCrossDevice ? 5000 : 10, riseOnHover: true }).addTo(map)
          const rowsHtml = pts.map((p) => {
            const pCol = colorMap[p.device] || '#0078d4'
            const pIdx = filtered.indexOf(p)
            const thumb = p.thumb
              ? `<img src="${p.thumb}" style="width:46px;height:46px;border-radius:4px;object-fit:cover;flex-shrink:0;border:1px solid #e2e8f0;" />`
              : ''
            return `<div data-map-idx="${pIdx}" style="display:flex;gap:8px;padding:6px 4px;border-bottom:1px solid #f1f5f9;cursor:pointer;border-radius:4px;" onmouseover="this.style.background='#f8fafc'" onmouseout="this.style.background='transparent'">${thumb}<div style="min-width:0;flex:1;"><div style="font-weight:700;color:${pCol};font-size:11.5px;">${esc(p.device)}</div><div style="font-size:11px;"><b>${esc(p.time || (lang === 'en' ? 'Unknown time' : 'Không rõ giờ'))}</b> · ${esc(p.source)}</div><div style="color:#334155;font-size:11px;word-break:break-word;text-decoration:underline;text-decoration-color:#cbd5e1;">${esc(p.detail)}</div><div style="font-size:10.5px;font-weight:700;color:#0284c7;margin-top:2px;">${lang === 'en' ? 'View details →' : 'Xem chi tiết →'}</div></div></div>`
          }).join('')
          mk.bindPopup(
            `<div style="min-width:240px;max-width:320px;font-size:12px;"><div style="font-weight:800;color:${hiColor};margin-bottom:4px;">${isCrossDevice ? `⚠ Giao nhau đa thiết bị: ${pts.length} bản ghi (${devsInCluster.length} thiết bị)` : `${esc(first.device)}: ${pts.length} bản ghi tại đây`}</div><code style="font-size:10.5px;color:#64748b;">${first.lat.toFixed(6)}, ${first.lon.toFixed(6)}</code><div style="max-height:220px;overflow-y:auto;margin-top:4px;">${rowsHtml}</div></div>`,
            { maxWidth: 340 }
          )
        }
      })
      if (mapShowPath) {
        Object.entries(byDev).forEach(([dev, pts]) => {
          if (pts.length > 1) {
            L.polyline(pts, { color: colorMap[dev] || '#0078d4', weight: 2.5, opacity: 0.75, dashArray: '5, 5' }).addTo(map)
          }
        })
      }
      if (bounds.length === 1) map.setView(bounds[0], 15)
      else if (bounds.length > 1) map.fitBounds(bounds, { padding: [32, 32] })
      setTimeout(() => map?.invalidateSize(), 80)
    }
    if ((window as any).L) {
      render()
    } else {
      if (!document.getElementById('leaflet-css')) {
        const l = document.createElement('link')
        l.id = 'leaflet-css'; l.rel = 'stylesheet'; l.href = '/vendor/leaflet/leaflet.css'
        document.head.appendChild(l)
      }
      const sc = document.createElement('script')
      sc.src = '/vendor/leaflet/leaflet.js'
      sc.onload = render
      document.head.appendChild(sc)
    }
    const hostEl = mapDivRef.current
    const onPopupClick = (ev: Event) => {
      const target = (ev.target as HTMLElement | null)?.closest('[data-map-idx]') as HTMLElement | null
      if (!target) return
      const idx = Number(target.getAttribute('data-map-idx'))
      if (Number.isInteger(idx) && filtered[idx]) {
        openMapDetail(filtered[idx])
      }
    }
    hostEl?.addEventListener('click', onPopupClick)
    return () => {
      cancelled = true
      hostEl?.removeEventListener('click', onPopupClick)
      if (map) map.remove()
      if (mapInstRef.current === map) mapInstRef.current = null
    }
  }, [mapOpen, mapFiltered, mapDevices, mapShowPath])
  const [usb, setUsb] = useState<Usb[]>([])
  const [states, setStates] = useState<Record<string, DeviceAcqState>>({})
  const [err, setErr] = useState('')
  // dự kiến dữ liệu lấy được của máy đang cắm: undefined = chưa hỏi, null = đang ước tính, { error } = không đọc được (kèm lý do)
  const [est, setEst] = useState<Record<string, { bytes: number; files: number | null } | { error: string } | null>>({})
  const [newName, setNewName] = useState('')
  const [createErr, setCreateErr] = useState('')
  const [busyCreating, setBusyCreating] = useState(false)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [page, setPage] = useState(0)
  useEffect(() => setPage(0), [caseName])
  // thống kê loại tệp của cả vụ án (server đếm trên toàn bộ tệp); 30 s cập nhật một lần
  const [fstat, setFstat] = useState<{ by: Record<string, { n: number; size: number }>; n: number; size: number } | null>(null)
  const [globalFstat, setGlobalFstat] = useState<{ by: Record<string, { n: number; size: number }>; n: number; size: number } | null>(null)
  const [globalDevs, setGlobalDevs] = useState<(Device & { _case: string })[]>([])

  useEffect(() => {
    const active = (cases ?? []).filter(c => c.count > 0 || c.device_count > 0)
    if (!active.length) { setGlobalFstat(null); setGlobalDevs([]); return }
    let alive = true
    Promise.all(
      active.map(c =>
        Promise.all([
          api.fileStats(c.name).catch(() => null),
          api.devices(c.name).then(r => r.items.map(d => ({ ...d, _case: c.name }))).catch(() => []),
        ])
      )
    ).then(rows => {
      if (!alive) return
      const by: Record<string, { n: number; size: number }> = {}
      let n = 0, size = 0
      const devsAll: (Device & { _case: string })[] = []
      for (const [fs, ds] of rows) {
        if (fs) {
          n += fs.n || 0
          size += fs.size || 0
          for (const [k, v] of Object.entries(fs.by || {})) {
            if (!by[k]) by[k] = { n: 0, size: 0 }
            by[k].n += v.n || 0
            by[k].size += v.size || 0
          }
        }
        devsAll.push(...ds)
      }
      setGlobalFstat({ by, n, size })
      setGlobalDevs(devsAll)
    })
    return () => { alive = false }
  }, [cases, devs])
  const [sys, setSys] = useState<SystemStats | null>(null)
  useEffect(() => {
    if (!caseName) return setFstat(null)
    let alive = true
    const load = () => {
      api.fileStats(caseName).then(s => alive && setFstat(s)).catch(() => {})
      api.cases().then(cs => alive && setCases(cs)).catch(() => {}) // số vụ án / thiết bị / tệp toàn hệ thống
      api.system().then(s => alive && setSys(s)).catch(() => {})
    }
    load()
    const id = setInterval(load, 30000)
    return () => { alive = false; clearInterval(id) }
  }, [caseName])
  const dlg = useRef<HTMLDialogElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    api.cases()
      .then((cs) => {
        setCases(cs)
        const saved = localStorage.getItem(CASE_KEY)
        const picked = urlCase || (fromRail ? '__all__' : cs.find(c => c.name === saved)?.name || cs[0]?.name || '')
        setCaseName(picked)
        if (picked && picked !== '__all__') localStorage.setItem(CASE_KEY, picked)
      })
      .catch((e: Error) => setErr(e.message))
  }, [urlCase, fromRail])

  const pickCase = (name: string) => {
    setCaseName(name)
    localStorage.setItem(CASE_KEY, name)
    setSubjectId(null)
  }

  useEffect(() => {
    if (!caseName) { setSubjects([]); return }
    api.subjects(caseName)
      .then(r => {
        setSubjects(r.subjects)
        if (urlSubject && r.subjects.some(s => s.id === Number(urlSubject))) {
          setSubjectId(Number(urlSubject))
        }
      })
      .catch(() => setSubjects([]))
  }, [caseName, urlSubject])

  const [mgrEditCase, setMgrEditCase] = useState<string | null>(null)
  const [mgrEditVal, setMgrEditVal] = useState('')
  const [mgrDelCase, setMgrDelCase] = useState<string | null>(null)
  const [mgrBusy, setMgrBusy] = useState(false)

  const openCreate = () => {
    setNewName('')
    setCreateErr('')
    setMgrEditCase(null)
    setMgrDelCase(null)
    api.cases().then(setCases).catch(() => {})
    dlg.current?.showModal()
    nameRef.current?.focus()
  }

  const doRenameCase = async (oldName: string) => {
    const nxt = mgrEditVal.trim()
    if (!nxt || nxt === oldName) { setMgrEditCase(null); return }
    setMgrBusy(true)
    setCreateErr('')
    try {
      const updated = await api.updateCase(oldName, nxt, cases?.find(x => x.name === oldName)?.note ?? '')
      setCases(cs => (cs ?? []).map(x => (x.name === oldName ? { ...x, name: updated.name } : x)))
      if (caseName === oldName) pickCase(updated.name)
      setMgrEditCase(null)
      notify(L(`Đã đổi tên vụ án "${oldName}" thành "${updated.name}"`, `Renamed case "${oldName}" to "${updated.name}"`))
    } catch (e) {
      setCreateErr(e instanceof ApiError ? e.message : L('Không đổi tên được vụ án', 'Cannot rename case'))
    } finally {
      setMgrBusy(false)
    }
  }

  const doDeleteCase = async (target: string) => {
    setMgrBusy(true)
    setCreateErr('')
    try {
      await api.deleteCase(target)
      const rest = (cases ?? []).filter(x => x.name !== target)
      setCases(rest)
      if (caseName === target) pickCase(rest[0]?.name ?? '')
      setMgrDelCase(null)
      notify(L(`Đã xoá vụ án "${target}"`, `Deleted case "${target}"`))
    } catch (e) {
      setCreateErr(e instanceof ApiError ? e.message : L('Không xoá được vụ án', 'Cannot delete case'))
    } finally {
      setMgrBusy(false)
    }
  }

  const closeOnBackdrop = (e: MouseEvent<HTMLDialogElement>) => {
    if (e.target === e.currentTarget) e.currentTarget.close()
  }

  // Đồng bộ về hệ thống trung tâm: chọn thiết bị trong vụ án -> đưa vào hàng chờ gửi image + metadata
  const syncDlg = useRef<HTMLDialogElement>(null)
  const auditDlg = useRef<HTMLDialogElement>(null)
  const [auditItems, setAuditItems] = useState<AuditEntry[]>([])
  const [auditBusy, setAuditBusy] = useState(false)
  const [auditOnlyCase, setAuditOnlyCase] = useState(true)
  const loadAudit = () => {
    setAuditBusy(true)
    api.audit(100).then(setAuditItems).catch(() => setAuditItems([])).finally(() => setAuditBusy(false))
  }
  const openAudit = () => { loadAudit(); auditDlg.current?.showModal() }
  useEffect(() => {
    api.audit(12).then(setAuditItems).catch(() => {})
    const iv = setInterval(() => api.audit(12).then(setAuditItems).catch(() => {}), 30000)
    return () => clearInterval(iv)
  }, [caseName])
  const renameDlg = useRef<HTMLDialogElement>(null)
  const [renamingDev, setRenamingDev] = useState<string | null>(null)
  const [renameVal, setRenameVal] = useState('')
  const [renameErr, setRenameErr] = useState('')
  const [renameBusy, setRenameBusy] = useState(false)
  const [renameConfirm, setRenameConfirm] = useState(false)
  const delDlg = useRef<HTMLDialogElement>(null)
  const [deletingDev, setDeletingDev] = useState<string | null>(null)
  const [delErr, setDelErr] = useState('')
  const [delBusy, setDelBusy] = useState(false)
  const { notify } = useNotify()
  const showToast = notify

  const openRename = (devName: string, e: MouseEvent) => {
    e.stopPropagation()
    setRenamingDev(devName)
    setRenameVal(devName)
    setRenameErr('')
    setRenameConfirm(false)
    renameDlg.current?.showModal()
  }
  const submitRename = async (e: FormEvent) => {
    e.preventDefault()
    if (!caseName || !renamingDev) return
    const next = renameVal.trim()
    if (!next) { setRenameErr(L('Nhập tên thiết bị', 'Enter device name')); return }
    if (next === renamingDev) { setRenameErr(L('Tên mới trùng với tên hiện tại', 'New name is identical to current name')); return }
    if (!renameConfirm) { setRenameConfirm(true); return }
    setRenameBusy(true); setRenameErr('')
    try {
      await api.renameDevice(caseName, renamingDev, next)
      renameDlg.current?.close()
      api.devices(caseName).then(r => setDevs(r.items)).catch(() => {})
      showToast(L(`Đã đổi tên thiết bị "${renamingDev}" thành "${next}"`, `Renamed device "${renamingDev}" to "${next}"`))
    } catch (x) {
      setRenameErr(x instanceof ApiError ? x.message : L('Không đổi tên được thiết bị', 'Cannot rename device'))
    } finally { setRenameBusy(false) }
  }
  const openDelete = (devName: string, e: MouseEvent) => {
    e.stopPropagation()
    setDeletingDev(devName)
    setDelErr('')
    delDlg.current?.showModal()
  }
  const confirmDelete = async () => {
    if (!caseName || !deletingDev) return
    setDelBusy(true); setDelErr('')
    try {
      await api.deleteDevice(caseName, deletingDev)
      delDlg.current?.close()
      api.devices(caseName).then(r => setDevs(r.items)).catch(() => {})
      showToast(L(`Đã xoá thiết bị "${deletingDev}" khỏi vụ án`, `Deleted device "${deletingDev}" from case`))
    } catch (x) {
      setDelErr(x instanceof ApiError ? x.message : L('Không xoá được thiết bị', 'Cannot delete device'))
    } finally { setDelBusy(false) }
  }
  const [syncSel, setSyncSel] = useState<Set<string>>(new Set())
  const [syncs, setSyncs] = useState<Record<string, SyncItem>>({})
  const [syncBusy, setSyncBusy] = useState(false)
  const [syncMsg, setSyncMsg] = useState('')
  const byDevice = (items: SyncItem[]) => Object.fromEntries(items.filter(s => s.status !== 'skipped').map(s => [s.device, s]))

  useEffect(() => {
    if (!caseName) { setSyncs({}); return }
    api.syncs(caseName).then(r => setSyncs(byDevice(r.items))).catch(() => {})
  }, [caseName])

  const hasActiveSync = Object.values(syncs).some(s => s.status === 'pending' || s.status === 'sending')
  useEffect(() => {
    if (!caseName || !hasActiveSync) return
    const t = setInterval(() => {
      api.syncs(caseName).then(r => setSyncs(byDevice(r.items))).catch(() => {})
    }, 2000)
    return () => clearInterval(t)
  }, [caseName, hasActiveSync])

  const [syncExpand, setSyncExpand] = useState<string | null>(null)
  const [syncFiles, setSyncFiles] = useState<Record<string, FileItem[]>>({})
  const [syncFilesTotal, setSyncFilesTotal] = useState<Record<string, number>>({})
  const [syncFilesPage, setSyncFilesPage] = useState<Record<string, number>>({})
  const [syncFilesQ, setSyncFilesQ] = useState<Record<string, string>>({})
  const [syncFilesKind, setSyncFilesKind] = useState<Record<string, Kind | ''>>({})
  const [syncFilesStats, setSyncFilesStats] = useState<Record<string, Record<string, { n: number; size: number }>>>({})
  const [syncFilesBusy, setSyncFilesBusy] = useState<string | null>(null)
  const [syncFileSel, setSyncFileSel] = useState<Record<string, Set<number>>>({})
  const previewDlg = useRef<HTMLDialogElement>(null)
  const [previewFile, setPreviewFile] = useState<(FileItem & { _dev?: string }) | null>(null)
  const [previewBusy, setPreviewBusy] = useState(false)

  const openSyncPreview = async (devName: string, f: FileItem) => {
    setPreviewFile({ ...f, _dev: devName })
    previewDlg.current?.showModal()
    if (!f.text_content && f.kind !== 'image' && f.kind !== 'video' && f.kind !== 'audio') {
      setPreviewBusy(true)
      try {
        const full = await api.file(f.id)
        setPreviewFile({ ...full, _dev: devName })
      } catch {
        // giữ dữ liệu hiện có nếu lỗi
      } finally {
        setPreviewBusy(false)
      }
    }
  }

  const openSync = (onlyDev?: string) => {
    setSyncSel(new Set(onlyDev ? [onlyDev] : []))
    setSyncMsg('')
    setSyncExpand(onlyDev ?? null)
    setSyncFiles({})
    setSyncFilesTotal({})
    setSyncFilesPage({})
    setSyncFilesQ({})
    setSyncFilesKind({})
    setSyncFilesStats({})
    setSyncFileSel({})
    api.syncs(caseName).then(r => setSyncs(byDevice(r.items))).catch(() => setSyncs({}))
    if (onlyDev) loadSyncFiles(onlyDev)
    syncDlg.current?.showModal()
  }

  const toggleSync = (name: string) => setSyncSel(s => {
    const n = new Set(s)
    if (!n.delete(name)) n.add(name)
    return n
  })

  const loadSyncFiles = async (name: string, page = 1, q = syncFilesQ[name] ?? '', kind: Kind | '' = syncFilesKind[name] ?? '', append = false) => {
    setSyncFilesBusy(name)
    try {
      const res = await api.files({ collection: caseName, device: name, page, limit: 200, q: q.trim() || undefined, kind: kind || undefined })
      setSyncFiles(m => ({ ...m, [name]: append ? [...(m[name] ?? []), ...res.items] : res.items }))
      setSyncFilesTotal(m => ({ ...m, [name]: res.total }))
      setSyncFilesPage(m => ({ ...m, [name]: page }))
    } catch {
      if (!append) setSyncFiles(m => ({ ...m, [name]: [] }))
    } finally {
      setSyncFilesBusy(null)
    }
  }

  const toggleExpandSync = async (name: string) => {
    if (syncExpand === name) { setSyncExpand(null); return }
    setSyncExpand(name)
    if (!syncFilesStats[name]) {
      api.fileStats(caseName, name).then(st => setSyncFilesStats(m => ({ ...m, [name]: st.by ?? {} }))).catch(() => {})
    }
    if (!syncFiles[name]) {
      await loadSyncFiles(name, 1, syncFilesQ[name] ?? '', syncFilesKind[name] ?? '', false)
    }
  }

  const toggleSyncFile = (devName: string, fileId: number) => {
    setSyncFileSel(m => {
      const cur = new Set(m[devName] ?? [])
      if (!cur.delete(fileId)) cur.add(fileId)
      if (cur.size > 0) setSyncSel(s => new Set(s).add(devName))
      return { ...m, [devName]: cur }
    })
  }

  const toggleAllSyncFiles = (devName: string, checked: boolean) => {
    const list = syncFiles[devName] ?? []
    setSyncFileSel(m => ({ ...m, [devName]: new Set(checked ? list.map(f => f.id) : []) }))
    if (checked && list.length) setSyncSel(s => new Set(s).add(devName))
  }

  const doSync = async () => {
    setSyncBusy(true)
    setSyncMsg('')
    try {
      const filesMap: Record<string, number[]> = {}
      for (const dev of syncSel) {
        if (syncFileSel[dev]?.size) filesMap[dev] = [...syncFileSel[dev]]
      }
      const r = await api.syncQueue(caseName, [...syncSel], Object.keys(filesMap).length ? filesMap : undefined)
      setSyncs(m => ({ ...m, ...byDevice(r.items) }))
      setSyncSel(new Set())
      const queued = r.items.filter(s => s.status !== 'skipped').length
      setSyncMsg(L(`Đã đưa ${queued} thiết bị vào hàng chờ đồng bộ`, `Queued ${queued} device(s) for sync`)
        + (queued < r.items.length ? L(`; bỏ qua ${r.items.length - queued} máy chưa đóng gói`, `; skipped ${r.items.length - queued} unimaged device(s)`) : ''))
    } catch (e) {
      setSyncMsg((e as Error).message)
    } finally {
      setSyncBusy(false)
    }
  }

  const create = async (e: FormEvent) => {
    e.preventDefault()
    if (!newName.trim()) { setCreateErr(L('Nhập tên vụ án', 'Enter case name')); return }
    setBusyCreating(true)
    setCreateErr('')
    try {
      const c = await api.createCase(newName.trim())
      setCases(cs => [c, ...(cs ?? [])])
      pickCase(c.name)
      dlg.current?.close()
      notify(L(`Tạo vụ án "${c.name}" thành công`, `Created case "${c.name}"`))
    } catch (e) {
      setCreateErr(e instanceof ApiError ? e.message : L('Không gọi được máy chủ', 'Cannot reach server'))
    } finally {
      setBusyCreating(false)
    }
  }

  const copyText = (text: string, key: string) => {
    if (!text) return
    navigator.clipboard?.writeText(text)
    setCopiedKey(key)
    setTimeout(() => setCopiedKey(k => (k === key ? null : k)), 1800)
  }

  useEffect(() => {
    let alive = true
    if (fromRail) {
      if (caseName && caseName !== '__all__') {
        api.devices(caseName).then(r => {if (alive) setDevs(r.items)})
          .catch(() => {if (alive) setDevs([])})
      }
      return () => {alive = false}
    }
    let busy = false // lượt trước chưa xong thì bỏ qua: tránh poll chồng chiếm hết 6 kết nối, ảnh bản đồ không tải được
    const tick = () => {
      if (busy) return
      busy = true
      Promise.all([api.usb(), api.deviceStatus(), caseName ? api.devices(caseName) : null])
        .then(([u, s, dv]) => {
          if (!alive) return
          setUsb(u.items.filter(d => d.type === 'phone' || d.type === 'hdd'))
          setStates(Object.fromEntries(s.items.map(x => [`${x.case}\n${x.device}`, x])))
          setDevs(dv ? dv.items : [])
        })
        .catch(() => {}) // lỗi poll (vd backend đang khởi động lại) không hiện banner; giữ dữ liệu cũ, lần poll sau tự cập nhật
        .finally(() => { busy = false })
    }

    tick()
    const id = setInterval(tick, 2000)
    return () => { alive = false; clearInterval(id) }
  }, [caseName, fromRail])

  // Ước tính theo serial; khi trạng thái adb của máy đổi (vd. vừa bật Gỡ lỗi USB) thì hỏi lại, không cần tải lại trang
  const adbSeen = useRef<Record<string, string | null | undefined>>({})
  useEffect(() => {
    for (const d of usb) {
      const sn = d.serial
      if (!sn) continue
      const cur = est[sn]
      const adbChanged = adbSeen.current[sn] !== d.adb
      if (sn in est && !(adbChanged && cur && 'error' in cur)) continue
      adbSeen.current[sn] = d.adb
      setEst(m => ({ ...m, [sn]: null }))
      api.deviceEstimate(sn)
        .then(r => setEst(m => ({ ...m, [sn]: r })))
        .catch((e: Error) => setEst(m => ({ ...m, [sn]: { error: e instanceof ApiError ? e.message : 'Không gọi được máy chủ' } })))
    }
  }, [usb, est])

  // Ghép nối danh sách thiết bị
  const cards: Card[] = []
  const taken = new Set<string>()

  for (const d of usb) {
    const dev = devs.find(x => !taken.has(x.name) && (x.serial ? x.serial === d.serial : x.name === d.name))
    const clash = !dev && (devs.some(x => x.name === d.name) || usb.some(o => o !== d && o.name === d.name))
    const name = dev?.name ?? (clash ? `${d.name} · ${(d.serial ?? '').slice(-4)}` : d.name)
    taken.add(name)
    cards.push({ name, serial: d.serial ?? null, usb: d, dev })
  }

  for (const x of devs) {
    if (!taken.has(x.name) && x.stage !== 'new') {
      cards.push({ name: x.name, serial: x.serial ?? null, dev: x })
    }
  }

  // 20 thẻ/trang = 4 hàng x 5 cột (dashboard biểu đồ ở trên); số trang giảm khi bớt máy thì kẹp về trang cuối
  const PAGE = 16
  const pages = Math.max(1, Math.ceil(cards.length / PAGE))
  const pg = Math.min(page, pages - 1)

  // Đóng gói chỉ khi bấm nút trên thẻ; máy đã có image (đóng xong) thì tự trích xuất tiếp
  // tin "hoàn tất / lỗi" do máy chủ ghi vào nhật ký, chuông đọc ở mọi trang (notify.tsx)

  const autoTried = useRef<Record<string, string>>({})
  useEffect(() => {
    if (!caseName || caseName === '__all__' || fromRail) return
    for (const c of cards) {
      const st = states[`${caseName}\n${c.name}`]
      const stage: Stage = (st && st.stage !== 'new' ? st.stage : c.dev?.stage) ?? 'new'
      if (st?.running || stage !== 'imaged' || autoTried.current[`x:${caseName}\n${c.name}`]) continue
      autoTried.current[`x:${caseName}\n${c.name}`] = '1'
      api.deviceExtract(caseName, c.name).catch((e: Error) => setErr(e.message))
    }
  })

  // Thu thập lại iPhone: backup mã hoá lần này lấy thêm Keychain, Safari, nhật ký cuộc gọi, Wi-Fi, Health
  const reacquire = async (c: Card, e: MouseEvent) => {
    e.stopPropagation()
    if (!caseName || !c.serial) return
    setErr('')
    try {
      if (subjectId != null) await api.createDevice(caseName, c.name, c.usb?.type || 'phone', subjectId).catch(() => {})
      await api.deviceImage(caseName, c.name, c.serial)
      notify(L(`Bắt đầu thu thập & đóng gói "${c.name}"`, `Started acquisition for "${c.name}"`))
    } catch (err) {
      setErr((err as Error).message)
    }
  }

  const act = async (c: Card, stage: Stage) => {
    if (!caseName) return
    setErr('')
    try {
      if (stage === 'new') {
        if (!c.usb) return
        const ready = !!(c.usb.ios || c.usb.adb === 'device' || (c.usb.type === 'hdd' && c.usb.size))
        if (!ready || !c.serial) {
          setErr(!c.serial ? L('Không xác định được số sê-ri', 'Missing serial number')
            : c.usb.adb === 'offline' ? L('Thiết bị đang ngoại tuyến', 'Device offline')
            : c.usb.type === 'hdd'
            ? L('Chưa có thẻ nhớ trong khe', 'No memory card inserted')
            : L('Chưa cấp quyền USB', 'USB not authorized'))
          return
        }
        if (subjectId != null) {
          await api.createDevice(caseName, c.name, c.usb?.type || 'phone', subjectId).catch(() => {})
        }
        await api.deviceImage(caseName, c.name, c.serial)
        notify(L(`Bắt đầu thu thập & đóng gói "${c.name}"`, `Started acquisition for "${c.name}"`))
      } else if ((stage === 'partial' || stage === 'error') && c.serial) {
        await api.deviceImage(caseName, c.name, c.serial)
        notify(L(`Tiếp tục thu thập dữ liệu "${c.name}"`, `Resumed acquisition for "${c.name}"`))
      } else if (stage === 'imaged' || stage === 'partial' || stage === 'error') {
        await api.deviceExtract(caseName, c.name)
        notify(L(`Bắt đầu trích xuất dữ liệu "${c.name}"`, `Started extraction for "${c.name}"`))
      } else if (stage === 'done') {
        navigate(`/cases/${encodeURIComponent(caseName)}?device=${devs.find(x => x.name === c.name)?.id ?? encodeURIComponent(c.name)}`)
      }
    } catch (e) {
      setErr((e as Error).message)
    }
  }

  const railView = fromRail && (mapOpen || graphOpen)
  const caseViews = (
    <>
      {graphOpen && caseName && (
        <div
          className={railView ? 'flex flex-1 min-h-0 min-w-0' : 'fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-2 backdrop-blur-sm'}
          role="dialog"
          aria-modal="true"
          aria-label={L('Đồ thị quan hệ vụ án', 'Relationship Graph')}
          onClick={closeGraph}
        >
          <div
            className={`${railView ? 'h-full w-full rounded-xl' : 'h-[95vh] w-[97vw] rounded-2xl'} overflow-hidden border border-slate-200 bg-[#f5f7fa] shadow-2xl`}
            onClick={(e) => e.stopPropagation()}
          >
            <Suspense fallback={<div className="flex h-full items-center justify-center"><ForensicLoader label={L('Đang dựng đồ thị quan hệ…', 'Building relationship graph…')} /></div>}>
              {waitingDevice ? <div className="flex h-full items-center justify-center"><ForensicLoader label={L('Đang dựng đồ thị quan hệ…', 'Building relationship graph…')} /></div> : <ForensicForceGraph key={activeDevice} caseName={caseName} deviceName={activeDevice} lang={lang} theme={theme} onClose={railView ? undefined : closeGraph} />}
            </Suspense>
          </div>
        </div>
      )}

      {mapOpen && (
        <div className={railView ? 'flex flex-1 min-h-0 min-w-0' : 'fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-[1px] p-1.5'}>
          <style>{`@keyframes mfCrossPulse { 0%, 100% { transform: scale(1); box-shadow: 0 0 0 0 rgba(239,68,68,0.85), 0 0 14px #ef4444; } 50% { transform: scale(1.14); box-shadow: 0 0 0 10px rgba(239,68,68,0), 0 0 22px #ef4444; } }`}</style>
          <div className={`${railView ? 'h-full w-full' : 'h-[95vh] w-[97vw]'} flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-800 shadow-2xl`}>
            <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-slate-50 min-h-9 px-3 py-1 text-xs text-slate-700" style={{ fontFamily: "'Source Sans 3', ui-sans-serif, system-ui, sans-serif" }}>
              <div className="flex items-baseline gap-3 whitespace-nowrap">
                <b className="font-semibold">{L('Bản đồ GPS', 'GPS Map')}</b>
                <span className="text-slate-500 first-letter:uppercase">{mapNow.toLocaleDateString(lang === 'en' ? 'en-US' : 'vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' })}</span>
                <span className="border-l border-slate-200 pl-3 font-bold text-slate-700">{mapNow.toLocaleTimeString(lang === 'en' ? 'en-US' : 'vi-VN', { hour: '2-digit', minute: '2-digit' })}</span>
              </div>
              <div className="flex flex-1 items-center justify-center gap-3.5 whitespace-nowrap text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-px font-semibold text-emerald-700">
                  <i className={`h-1.5 w-1.5 rounded-full ${mapLoading ? 'bg-amber-500' : 'bg-emerald-500'}`} />
                  {mapLoading ? L('Đang tải', 'Loading') : L('Sẵn sàng', 'Ready')}
                </span>
                <span><b className="text-xs text-slate-700">{mapPoints.length.toLocaleString()}</b> {L('Điểm tọa độ', 'Points')}</span>
                <span><b className="text-xs text-slate-700">{mapDevices.length}</b> {L('Thiết bị', 'Devices')}</span>
                <span><b className="text-xs text-slate-700">{mapCross.length}</b> {L('Giao nhau', 'Cross-Links')}</span>
                <span><b className="text-xs text-slate-700">{mapLoc1Options.length}</b> {L('Tỉnh / Thành', 'Provinces')}</span>
              </div>
              <div className="ml-auto flex flex-wrap items-center gap-1.5 text-xs">
                {/* Lọc địa điểm 2 cấp dạng select: Tỉnh / Thành phố -> Quận / Huyện */}
                <select
                  value={mapLoc1}
                  onChange={(e) => { setMapLoc1(e.target.value); setMapLoc2('') }}
                  className="h-7 max-w-40 rounded border border-slate-300 bg-white px-2 text-xs text-slate-700 focus:border-[#0284c7] focus:outline-none cursor-pointer"
                  title={L('Chọn Tỉnh / Thành phố', 'Select Province / City')}
                >
                  <option value="">{L('Tỉnh / Thành phố', 'Province / City')}</option>
                  {mapLoc1Options.map(([l1, cnt]) => (
                    <option key={l1} value={l1}>{l1} ({cnt})</option>
                  ))}
                </select>
                <select
                  value={mapLoc2}
                  disabled={!mapLoc1}
                  onChange={(e) => setMapLoc2(e.target.value)}
                  className="h-7 max-w-40 rounded border border-slate-300 bg-white px-2 text-xs text-slate-700 focus:border-[#0284c7] focus:outline-none cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                  title={L('Chọn Quận / Huyện', 'Select District / Ward')}
                >
                  <option value="">{L('Quận / Huyện', 'District / Ward')}</option>
                  {mapLoc2Options.map(([l2, cnt]) => (
                    <option key={l2} value={l2}>{l2} ({cnt})</option>
                  ))}
                </select>
                <input
                  type="date"
                  value={mapFrom}
                  onChange={(e) => setMapFrom(e.target.value)}
                  className="h-7 rounded border border-slate-300 bg-white px-2 text-xs text-slate-700"
                  title={L('Từ ngày', 'From date')}
                />
                <input
                  type="date"
                  value={mapTo}
                  onChange={(e) => setMapTo(e.target.value)}
                  className="h-7 rounded border border-slate-300 bg-white px-2 text-xs text-slate-700"
                  title={L('Đến ngày', 'To date')}
                />
                {(mapFrom || mapTo) && (
                  <button
                    type="button"
                    onClick={() => { setMapFrom(''); setMapTo('') }}
                    className="rounded p-1 text-slate-500 hover:bg-slate-200 cursor-pointer"
                    title={L('Xoá lọc ngày', 'Clear date filter')}
                  >
                    <X size={13} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMapShowPath((v) => !v)}
                  className={`inline-flex h-7 items-center gap-1 rounded border px-2.5 text-xs font-medium cursor-pointer transition-colors ${
                    mapShowPath ? 'border-[#0284c7] bg-[#0284c7]/10 text-[#0284c7]' : 'border-slate-300 bg-white text-slate-600'
                  }`}
                >
                  <Route size={12} />
                  <span>{L('Nối lộ trình', 'Show Path')}</span>
                </button>
                {!railView && (
                  <button
                    type="button"
                    onClick={closeMap}
                    className="rounded p-1 text-slate-600 hover:bg-slate-200 cursor-pointer"
                  >
                    <X size={17} />
                  </button>
                )}
              </div>
            </div>

            <div className="flex min-h-0 flex-1 overflow-hidden">
              {/* Menu trái: Giao nhau đa thiết bị + Chi tiết dữ liệu GPS */}
              <aside className="hidden lg:flex w-72 shrink-0 flex-col border-r border-slate-200 min-h-0">
                <div className="border-b border-slate-200 px-3 py-2">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#111827]">{L('Thiết bị', 'Devices')}</span>
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700"><span className="h-2 w-2 rounded-full bg-red-500" />{L('Giao nhau', 'Cross-device')}</span>
                  </div>
                  {mapDevices.length === 0 && !mapLoading && (
                    <span className="text-xs text-slate-400 italic">{L('Chưa có dữ liệu GPS trong vụ án này', 'No GPS data in this case yet')}</span>
                  )}
                  <div className="flex flex-wrap gap-1.5">
                {mapDevices.map((dev, idx) => {
                  const col = MAP_COLORS[idx % MAP_COLORS.length]
                  const hidden = Boolean(mapHidden[dev])
                  const cnt = mapPoints.filter((p) => p.device === dev).length
                  return (
                    <button
                      key={dev}
                      type="button"
                      onClick={() => setMapHidden((h) => ({ ...h, [dev]: !h[dev] }))}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium cursor-pointer transition-colors ${
                        hidden ? 'border-slate-200 bg-white text-slate-400 opacity-50' : 'border-slate-300 bg-white text-slate-800 shadow-2xs'
                      }`}
                    >
                      <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: col }} />
                      <span>{dev}</span>
                      <span className="text-xs text-slate-400">({cnt})</span>
                    </button>
                  )
                })}
                  </div>
                </div>
                <div className="border-b border-slate-200 bg-rose-50/70 px-3 py-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-rose-700">
                      {L('Giao nhau đa thiết bị', 'Cross-device Overlaps')}
                    </span>
                    <span className="rounded-full bg-rose-600 px-1.5 py-0.5 text-xs font-semibold text-white">{mapCross.length}</span>
                  </div>
                  <div className="mt-1.5 max-h-36 space-y-1 overflow-y-auto pr-0.5">
                    {mapCross.length === 0 ? (
                      <div className="text-xs text-slate-400 italic">{L('Không có điểm giao nhau', 'No overlaps found')}</div>
                    ) : mapCross.map((c) => (
                      <button
                        key={c.key}
                        type="button"
                        onClick={() => {
                          setMapDetail(null)
                          setMapCrossDetail(c)
                          mapInstRef.current?.setView([c.lat, c.lon], 17, { animate: true })
                        }}
                        className="w-full rounded-lg border border-rose-200 bg-white px-2 py-1.5 text-left transition-colors hover:bg-rose-50 cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-1 text-xs font-semibold text-rose-700">
                          <span className="truncate">{c.devs.join(' ↔ ')}</span>
                          <span className="shrink-0 rounded bg-rose-100 px-1 text-xs">{c.pts.length}</span>
                        </div>
                        <div className="mt-0.5 text-xs font-mono text-slate-500">{c.lat.toFixed(5)}, {c.lon.toFixed(5)} · R≤50m</div>
                        {c.minTime && (
                          <div className="mt-0.5 truncate text-xs text-slate-500">{c.minTime === c.maxTime ? c.minTime : `${c.minTime} → ${c.maxTime}`}</div>
                        )}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex h-9 items-center justify-between border-b border-slate-200 bg-slate-50 px-3">
                  <span className="text-xs font-semibold text-[#111827]">
                    {L('Dữ liệu có GPS', 'GPS Records')} ({mapFiltered.length})
                  </span>
                </div>
                <div className="flex-1 space-y-1.5 overflow-y-auto p-2">
                  {mapTree.length === 0 ? (
                    <div className="py-4 text-center text-xs text-slate-400 italic">{L('Không có dữ liệu GPS', 'No GPS data')}</div>
                  ) : mapTree.map((node) => {
                    const col = MAP_COLORS[Math.max(0, mapDevices.indexOf(node.device)) % MAP_COLORS.length]
                    const devOpen = Boolean(mapOpenDevs[node.device])
                    const catMeta: Array<{ key: 'photo' | 'chat' | 'video' | 'loc'; label: string }> = [
                      { key: 'photo', label: L('Ảnh', 'Photos') },
                      { key: 'chat', label: 'Chat' },
                      { key: 'video', label: 'Video' },
                      { key: 'loc', label: L('Vị trí khác', 'Locations') },
                    ]
                    return (
                      <div key={node.device} className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                        <button
                          type="button"
                          onClick={() => setMapOpenDevs((m) => ({ ...m, [node.device]: !m[node.device] }))}
                          className="flex w-full items-center gap-1.5 px-2.5 py-2 text-left text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                        >
                          {devOpen ? <ChevronDown size={13} className="shrink-0 text-slate-500" /> : <ChevronRight size={13} className="shrink-0 text-slate-500" />}
                          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: col }} />
                          <span className="truncate flex-1">{node.device}</span>
                          <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-600">{node.total}</span>
                        </button>
                        {devOpen && (
                          <div className="border-t border-slate-100 bg-slate-50/50 pl-3 pr-1.5 py-1 space-y-1">
                            {catMeta.filter((cm) => node.cats[cm.key].length > 0).map((cm) => {
                              const items = node.cats[cm.key]
                              const cKey = `${node.device}\n${cm.key}`
                              const catOpen = Boolean(mapOpenCats[cKey])
                              return (
                                <div key={cKey} className="rounded border border-slate-200/80 bg-white overflow-hidden">
                                  <button
                                    type="button"
                                    onClick={() => setMapOpenCats((m) => ({ ...m, [cKey]: !m[cKey] }))}
                                    className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                                  >
                                    {catOpen ? <ChevronDown size={12} className="shrink-0 text-slate-400" /> : <ChevronRight size={12} className="shrink-0 text-slate-400" />}
                                    <span className="flex-1 truncate">{cm.label}</span>
                                    <span className="rounded bg-sky-500/15 px-1.5 text-xs font-semibold text-sky-400">{items.length}</span>
                                  </button>
                                  {catOpen && (
                                    <div className="border-t border-slate-100 max-h-56 overflow-y-auto divide-y divide-slate-100">
                                      {items.slice(0, 200).map((p, idx) => (
                                        <button
                                          key={`${p.id}-${idx}`}
                                          type="button"
                                          onClick={() => focusMapPoint(p, true)}
                                          className="flex w-full items-center gap-2 px-2 py-1.5 text-left hover:bg-sky-500/15 cursor-pointer"
                                        >
                                          {p.thumb && (
                                            <img src={p.thumb} alt="" className="h-7 w-7 shrink-0 rounded object-cover border border-slate-200" />
                                          )}
                                          <div className="min-w-0 flex-1">
                                            <div className="truncate text-xs font-medium text-slate-800">{p.detail}</div>
                                            <div className="flex justify-between text-xs text-slate-400">
                                              <span>{p.time || (lang === 'en' ? 'Unknown time' : 'Không rõ giờ')}</span>
                                              <span className="font-mono">{p.lat.toFixed(4)}, {p.lon.toFixed(4)}</span>
                                            </div>
                                          </div>
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              )
                            })}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </aside>

              {/* Bản đồ trung tâm */}
              <div className="relative flex-1 bg-slate-100 min-w-0">
                {mapLoading && (
                  <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/70 text-xs font-medium text-slate-600">
                    {L('Đang tải dữ liệu tọa độ GPS...', 'Loading GPS coordinates...')}
                  </div>
                )}
                <div ref={mapDivRef} className="h-full w-full" />
              {mapCrossDetail && !mapDetail && (
                <div className="absolute inset-y-3 right-3 z-[1000] flex w-[min(28rem,calc(100%-1.5rem))] flex-col overflow-hidden rounded-xl border border-rose-200 bg-white shadow-2xl">
                  <div className="flex items-start justify-between gap-2 border-b border-rose-200 bg-rose-50 px-3.5 py-2.5">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-rose-700">
                        {L('Chi tiết giao nhau (bán kính ≤ 50m)', 'Overlap Details (radius ≤ 50m)')}
                      </div>
                      <div className="mt-0.5 text-xs font-semibold text-slate-800">
                        {mapCrossDetail.pts.length} {L('bản ghi', 'records')} · {mapCrossDetail.devs.length} {L('thiết bị', 'devices')} ({mapCrossDetail.devs.join(' ↔ ')})
                      </div>
                      <div className="mt-0.5 text-xs text-slate-600">
                        {mapCrossDetail.minTime
                          ? (mapCrossDetail.minTime === mapCrossDetail.maxTime
                              ? `${L('Thời gian:', 'Time:')} ${mapCrossDetail.minTime}`
                              : `${L('Khoảng thời gian:', 'Time range:')} ${mapCrossDetail.minTime} → ${mapCrossDetail.maxTime}`)
                          : L('Không rõ thời gian', 'Unknown time')}
                      </div>
                    </div>
                    <button type="button" onClick={() => setMapCrossDetail(null)} className="rounded p-1 text-slate-500 hover:bg-rose-100 cursor-pointer">
                      <X size={15} />
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5 border-b border-slate-100 bg-slate-50/70 px-3 py-2">
                    {mapCrossDetail.devs.map((dev) => {
                      const col = MAP_COLORS[Math.max(0, mapDevices.indexOf(dev)) % MAP_COLORS.length]
                      const cnt = mapCrossDetail.pts.filter((p) => p.device === dev).length
                      return (
                        <span key={dev} className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-xs font-semibold text-slate-700">
                          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: col }} />
                          {dev}: {cnt}
                        </span>
                      )
                    })}
                  </div>
                  <div className="flex-1 space-y-1.5 overflow-y-auto p-3 text-xs">
                    {[...mapCrossDetail.pts]
                      .sort((a, b) => (a.time || '').localeCompare(b.time || ''))
                      .map((p, idx) => {
                        const col = MAP_COLORS[Math.max(0, mapDevices.indexOf(p.device)) % MAP_COLORS.length]
                        const dist = Math.round(haversineM(mapCrossDetail.lat, mapCrossDetail.lon, p.lat, p.lon))
                        return (
                          <button
                            key={`cd-${p.id}-${idx}`}
                            type="button"
                            onClick={() => openMapDetail(p)}
                            className="flex w-full items-start gap-2.5 rounded-lg border border-slate-200 bg-white p-2 text-left transition-colors hover:border-sky-300 hover:bg-yellow-50/50 cursor-pointer"
                          >
                            {p.thumb && (
                              <img src={p.thumb} alt="" className="h-11 w-11 shrink-0 rounded object-cover border border-slate-200" />
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: col }}>
                                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: col }} />
                                <span className="truncate">{p.device}</span>
                                <span className="ml-auto shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-600">{dist}m</span>
                              </div>
                              <div className="mt-0.5 text-xs font-semibold text-slate-800">{p.time || (lang === 'en' ? 'Unknown time' : 'Không rõ giờ')} · <span className="font-normal text-yellow-700">{p.source}</span></div>
                              <div className="mt-0.5 truncate text-xs text-slate-600">{p.detail}</div>
                            </div>
                          </button>
                        )
                      })}
                  </div>
                </div>
              )}
              {mapDetail && (() => {
                const pt = mapDetail.pt
                const s = (pt.source || '').toLowerCase()
                const isImg = s.includes('ảnh') || s.includes('image')
                const isVid = s.includes('video')
                const lines = (mapDetail.text || '').split(/\r?\n/).filter((l) => l.trim())
                const media = isImg || isVid
                return (
                  <div className={`absolute right-3 top-3 z-[1000] flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl ${
                    media ? 'max-h-[calc(100%-1.5rem)] w-[min(20rem,calc(100%-1.5rem))]' : 'bottom-3 w-[min(28rem,calc(100%-1.5rem))]'
                  }`}>
                    <div className="flex items-start justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3.5 py-2.5">
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-slate-900">{pt.device} · {pt.source}</div>
                        <div className="text-xs text-slate-500">{pt.time || L('Không rõ giờ', 'Unknown time')} · {pt.lat.toFixed(6)}, {pt.lon.toFixed(6)}</div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => { setMapDetail(null); setMapOpen(false); navigate(`/cases/${encodeURIComponent(caseName)}?device=${devs.find(x => x.name === pt.device)?.id ?? encodeURIComponent(pt.device)}`) }}
                          className="rounded border border-yellow-200 bg-yellow-50 px-2 py-1 text-xs font-semibold text-yellow-700 hover:bg-yellow-100 cursor-pointer"
                        >
                          {L('Mở vụ án', 'Open Case')}
                        </button>
                        <button type="button" onClick={() => setMapDetail(null)} className="rounded p-1 text-slate-500 hover:bg-slate-200 cursor-pointer">
                          <X size={15} />
                        </button>
                      </div>
                    </div>
                    <div className={`overflow-y-auto text-xs text-slate-800 ${media ? 'p-2' : 'flex-1 p-3'}`}>
                      {isImg ? (
                        <div className="space-y-2">
                          <a href={pt.url} target="_blank" rel="noreferrer">
                            <img src={pt.thumb || pt.url} alt={pt.detail} className="aspect-square w-full rounded-lg border border-slate-200 object-cover bg-black/20" />
                          </a>
                          <div className="text-xs font-medium text-slate-700 break-all">{pt.detail}</div>
                        </div>
                      ) : isVid ? (
                        <div className="space-y-2">
                          <video src={pt.url} controls autoPlay className="aspect-square w-full rounded-lg bg-black object-contain" />
                          <div className="text-xs font-medium text-slate-700 break-all">{pt.detail}</div>
                        </div>
                      ) : mapDetail.loading ? (
                        <div className="py-8 text-center text-slate-500">{L('Đang tải nội dung hội thoại…', 'Loading conversation…')}</div>
                      ) : (
                        <div className="space-y-1.5">
                          {lines.map((ln, idx) => {
                            const parts = ln.split(' | ')
                            const isMatch = !!pt.time && ln.includes(pt.time.slice(0, 16))
                            if (parts.length >= 3) {
                              const [tStr, sender, ...rest] = parts
                              const msg = rest.join(' | ')
                              const isMe = sender.trim() === 'Chủ máy'
                              return (
                                <div key={idx} ref={isMatch ? (el) => el?.scrollIntoView({ block: 'center' }) : undefined} className={`rounded-lg px-2.5 py-1.5 ${isMatch ? 'ring-2 ring-amber-400 bg-amber-50' : isMe ? 'bg-yellow-50 ml-4' : 'bg-slate-100 mr-4'}`}>
                                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                                    <span className="font-semibold text-slate-700">{sender}</span>
                                    <span>{tStr}</span>
                                  </div>
                                  <div className="mt-0.5 whitespace-pre-wrap break-words text-xs text-slate-900">{msg}</div>
                                </div>
                              )
                            }
                            return (
                              <div key={idx} className={`rounded px-2 py-1 text-xs ${isMatch ? 'bg-amber-50 ring-1 ring-amber-400 font-semibold' : 'text-slate-600'}`}>{ln}</div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )
              })()}
              </div>

              {/* Menu phải: Lịch sử di chuyển theo thời gian */}
              <aside className="hidden lg:flex w-72 shrink-0 flex-col border-l border-slate-200 min-h-0">
                <div className="flex h-9 items-center justify-between border-b border-slate-200 bg-slate-50 px-3">
                  <span className="text-xs font-semibold text-[#111827]">
                    {L('Lịch sử di chuyển', 'Location History')}
                  </span>
                  <span className="rounded-full bg-slate-200 px-1.5 py-0.5 text-xs font-semibold text-slate-700">{mapTimeline.length}</span>
                </div>

                <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
                  {mapTimeline.length === 0 ? (
                    <div className="py-6 text-center text-xs text-slate-400 italic">{L('Chưa có lịch sử tọa độ', 'No location history')}</div>
                  ) : mapTimeline.slice(0, 400).map((p, i) => {
                    const col = MAP_COLORS[Math.max(0, mapDevices.indexOf(p.device)) % MAP_COLORS.length]
                    return (
                      <button
                        key={`tl-${p.id}-${i}`}
                        type="button"
                        onClick={() => focusMapPoint(p, true)}
                        className="relative w-full rounded-lg border border-slate-200 bg-white pl-4 pr-2.5 py-1.5 text-left transition-colors hover:border-sky-300 hover:bg-yellow-50/50 cursor-pointer"
                      >
                        <span className="absolute left-1.5 top-2.5 h-2 w-2 rounded-full" style={{ backgroundColor: col }} />
                        <div className="flex items-center justify-between gap-1 text-xs">
                          <span className="font-semibold text-slate-800">{p.time || (lang === 'en' ? 'Unknown time' : 'Không rõ giờ')}</span>
                          <span className="truncate text-xs font-medium text-yellow-700">{p.source}</span>
                        </div>
                        <div className="truncate text-xs font-medium text-slate-700">{p.device}</div>
                        <div className="truncate text-xs text-slate-500">{p.detail}</div>
                      </button>
                    )
                  })}
                </div>
              </aside>
            </div>
          </div>
        </div>
      )}
    </>
  )
  if (railView) return <CaseShell caseName={urlCase} active={mapOpen ? 'map' : 'graph'} deviceParam={rawDeviceParam || undefined} deviceLabel={activeDevice || rawDeviceParam || undefined}>
    {urlCase !== '__all__' && <label className="df-scope">
      <b>{L('Phạm vi','Scope')}</b>
      <select aria-label={L('Thiết bị','Device')} value={activeDevice} onChange={e => {
        const next = new URLSearchParams(searchParams)
        const device = devs.find(d=>d.name===e.target.value)
        if (device) next.set('device',String(device.id ?? device.name))
        else next.delete('device')
        setSearchParams(next)
      }}>
        <option value="">{L('Toàn bộ vụ án','Whole case')}</option>
        {devs.map(d=><option key={d.name} value={d.name}>{d.name}</option>)}
      </select>
    </label>}
    {caseViews}
  </CaseShell>

  return (
    <div className={`${theme === 'dark' ? 'app-bg' : theme === 'light' ? 'app-bg-light' : 'bg-canvas'} h-dvh w-full overflow-hidden text-ink flex flex-col`}>
      {/* Header: cùng kiểu thanh menu trang chứng cứ (CaseDetail ROW 1) */}
      <header className="sticky top-0 z-30 shrink-0 text-[#111827] border-b border-slate-200">
        <div className="flex h-11 items-center justify-between px-3">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => navigate(caseName ? `/cases/${encodeURIComponent(caseName)}/subjects` : '/')}
              title={L('Quay lại vụ án', 'Back to case')}
              className="inline-flex items-center gap-1 rounded bg-slate-100 hover:bg-slate-200 text-[#111827] px-2 py-1 text-xs font-medium transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft size={13} />
              <span className="hidden sm:inline">{caseName || L('Trang chủ', 'Home')}</span>
            </button>
            <div className="flex items-center min-w-0">
              <span className="case-highlight-box">
                <span className="case-highlight-inner px-3 py-1 text-sm font-medium text-[#111827] whitespace-nowrap">
                  Forensic Investigation
                </span>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <select
              value={caseName}
              onChange={e => pickCase(e.target.value)}
              title={L("Chọn vụ án / dự án", "Select case / project")}
              className="inline-flex items-center max-w-[220px] rounded bg-[#ffffff] hover:bg-slate-100 text-[#111827] border border-slate-200 px-2 py-1 text-xs font-medium transition-colors cursor-pointer outline-none [&>option]:bg-[#111a25] [&>option]:text-[#e7eef8]"
            >
              {!cases?.length && <option value="" className="bg-[#ffffff] text-[#111827]">{L("Chưa có vụ án", "No cases yet")}</option>}
              {cases?.map(c => (
                <option key={c.name} value={c.name} className="bg-[#ffffff] text-[#111827]">{c.name}</option>
              ))}
            </select>
            {subjects.length > 0 && (
              <select
                value={subjectId ?? ''}
                onChange={e => setSubjectId(e.target.value ? Number(e.target.value) : null)}
                title={L('Chọn đối tượng gắn khi trích xuất', 'Select subject for extraction')}
                className="inline-flex items-center max-w-[160px] rounded bg-[#ffffff] hover:bg-slate-100 text-[#111827] border border-slate-200 px-2 py-1 text-xs font-medium transition-colors cursor-pointer outline-none [&>option]:bg-[#111a25] [&>option]:text-[#e7eef8]"
              >
                <option value="" className="bg-[#ffffff] text-[#111827]">{L('Đối tượng: --', 'Subject: --')}</option>
                {subjects.map(s => (
                  <option key={s.id} value={s.id} className="bg-[#ffffff] text-[#111827]">{s.name}</option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={openCreate}
              title={L("Quản lý vụ án", "Manage Cases")}
              aria-label={L("Quản lý vụ án", "Manage Cases")}
              className="inline-flex items-center gap-1 rounded bg-slate-100 hover:bg-[#0284c7] hover:text-white text-[#111827] px-1.5 py-1 text-xs font-medium cursor-pointer transition-colors"
            >
              <FolderCog size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={!caseName}
              onClick={() => openSync()}
              className="inline-flex items-center gap-1.5 rounded bg-white/10 hover:bg-white/20 disabled:opacity-40 text-white px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer"
            >
              <RefreshCw size={13} aria-hidden="true" />
              <span>{L('Đồng bộ', 'Sync')}</span>
            </button>
            <NotificationBell />
            <button
              type="button"
              onClick={() => { logout(); navigate('/login') }}
              title={L('Đăng xuất', 'Sign out')} aria-label={L('Đăng xuất', 'Sign out')}
              className="inline-flex items-center gap-1.5 rounded bg-slate-100 hover:bg-red-200 text-[#111827] px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ml-1"
            >
              <LogOut size={13} />
              
            </button>
          </div>
        </div>
      </header>

      {/* Trang vừa 1 màn hình, không cuộn: biểu đồ cao vừa đủ, danh sách thiết bị (2 hàng x 5 cột) giãn lấp phần còn lại;
          cửa sổ quá thấp thì chỉ vùng này cuộn */}
      <main className="flex w-full min-h-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden px-4 sm:px-6 lg:px-8 py-2">
        <div className="mb-2 shrink-0">

        {cases?.length === 0 && (
          <div className="card mb-5 flex items-center justify-between gap-3 p-4 text-sm text-muted border-amber-200 bg-amber-50">
            <span>{L('Chưa có hồ sơ vụ án nào. Hãy tạo vụ án để bắt đầu quản lý và thu thập thiết bị.', 'No case records yet. Create a case to start managing and acquiring devices.')}</span>
            <button type="button" onClick={openCreate} className={BTN}>
              <FolderPlus className="h-4 w-4" aria-hidden="true" /> {L("Tạo vụ án", "Create Case")}
            </button>
          </div>
        )}

        <ErrorToast msg={err} onClose={() => setErr('')} />

        {/* Dashboard thống kê đồng bộ toàn hệ thống (hiển thị giống nhau ở mọi vụ án) */}
        {caseName && (() => {
          const allDevList = globalDevs.length ? globalDevs : devs.map(d => ({ ...d, _case: caseName }))
          const fsUse = globalFstat ?? fstat
          const totalN = fsUse?.n ?? (cases ?? []).reduce((s, c) => s + c.count, 0)
          const allDevs = (cases ?? []).reduce((s, c) => s + c.device_count, 0) || allDevList.length
          const allFiles = (cases ?? []).reduce((s, c) => s + c.count, 0) || totalN
          const diskPct = sys ? Math.round((100 * sys.disk.used) / sys.disk.total) : 0
          const sysKpis = [
            {
              k: L('Vụ án', 'Cases'),
              v: (cases?.length ?? 0).toLocaleString(isVi ? 'vi' : 'en'),
              sub: `${(cases ?? []).filter(c => c.count).length} ${L('vụ có dữ liệu', 'cases with data')}`,
              icon: <FolderOpen size={20} className="text-[#0284c7]" />,
              accent: 'from-[#0284c7]/20 to-[#0284c7]/5 border-[#0284c7]/35',
              wave: '#0ea5e9',
            },
            {
              k: L('Thiết bị', 'Devices'),
              v: allDevs.toLocaleString(isVi ? 'vi' : 'en'),
              sub: L('trên mọi vụ án', 'across all cases'),
              icon: <Smartphone size={20} className="text-[#0284c7]" />,
              accent: 'from-[#38bdf8]/20 to-[#2563eb]/5 border-[#38bdf8]/35',
              wave: '#38bdf8',
            },
            {
              k: L('Tổng tệp', 'Total Files'),
              v: allFiles.toLocaleString(isVi ? 'vi' : 'en'),
              sub: L('đã trích xuất', 'extracted'),
              icon: <Files size={20} className="text-[#a855f7]" />,
              accent: 'from-[#a855f7]/20 to-[#6366f1]/5 border-[#a855f7]/35',
              wave: '#a855f7',
            },
            {
              k: L('Ổ lưu trữ', 'Storage'),
              v: sys ? `${diskPct}%` : '–',
              sub: sys ? `${fmtSize(sys.disk.used)} / ${fmtSize(sys.disk.total)}` : L('đang đọc…', 'reading…'),
              icon: null,
              accent: 'from-[#14b8a6]/20 to-[#0284c7]/5 border-[#14b8a6]/35',
              wave: '#14b8a6',
            },
          ]
          return (
            <section aria-label={L("Thống kê", "Statistics")} className="space-y-2">
              <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                {sysKpis.map((item, idx) => (
                  <div key={item.k} className="rounded-xl border border-[#111827]/8 bg-white px-4 py-3" style={{ boxShadow: `inset 0 2px 0 ${['#22d3ee', '#fbbf24', '#34d399', '#a78bfa'][idx % 4]}` }}>
                    <dt className="text-sm text-[#4b5565]">{item.k}</dt>
                    <dd className="mt-1 font-mono text-2xl font-medium tabular-nums leading-tight text-[#111827]">{item.v}</dd>
                    {idx === 3 && sys ? (
                      <dd className="mt-2 h-1 w-full overflow-hidden rounded-full bg-[#eceff4]" aria-hidden="true">
                        <div className="h-full rounded-full" style={{ width: `${diskPct}%`, backgroundColor: diskPct > 85 ? '#f87171' : '#a78bfa' }} />
                      </dd>
                    ) : null}
                    <dd className="mt-1 truncate text-xs text-[#6b7487]">{item.sub}</dd>
                  </div>
                ))}
              </dl>

            </section>
          )
        })()}
        </div>

        <div className="grid min-h-0 flex-1 gap-2.5 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_350px]">
        <div className={`flex min-h-0 flex-col rounded-2xl border p-3 shadow-sm backdrop-blur-md ${theme === 'dark' ? 'border-[#0284c7]/25 bg-[#040d21]/55' : theme === 'light' ? 'border-sky-300/50 bg-white/55' : 'border-line bg-card/60'}`}>
        {!cards.length && (
          <div className="card m-auto max-w-lg p-8 text-center text-muted border-dashed border-2">
            <Smartphone className="mx-auto h-11 w-11 text-muted/40 mb-2.5" />
            <p className="font-medium text-ink">{L("Chưa có thiết bị nào trong vụ án", "No devices in this case yet")}</p>
            <p className="text-xs text-muted mt-1">
              {L('Cắm thiết bị & cấp quyền USB để thu thập', 'Connect device & authorize USB')}
            </p>
          </div>
        )}

        {/* Danh sách thiết bị: lưới thích ứng theo số lượng máy, thẻ 3 tầng gọn gàng */}
        {cards.length > 0 && (
          <div className="mb-2.5 flex shrink-0 flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h3 className={`flex items-center gap-2 font-display text-sm font-semibold ${theme === 'dark' ? 'text-white' : 'text-navy'}`}>
                <FolderOpen size={15} className="text-[#0284c7]" aria-hidden="true" />
                <span>{L('Thiết bị vụ án', 'Case Devices')}</span>
                <span className="text-[#0284c7]">{caseName}</span>
                <span className={`text-xs font-normal ${theme === 'dark' ? 'text-slate-300' : 'text-muted'}`}>({cards.length})</span>
              </h3>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${usb.length ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-500' : theme === 'dark' ? 'border-white/15 bg-white/10 text-slate-300' : 'border-slate-300 bg-slate-100 text-slate-600'}`}
                title="Devices connected"
              >
                <HardDrive size={12} aria-hidden="true" />
                <span className={`h-1.5 w-1.5 rounded-full ${usb.length ? 'bg-emerald-500' : 'bg-slate-400'}`} aria-hidden="true" />
                {usb.length > 0 ? `${L('Cắm', 'On')}: ${usb.length}` : L('Không kết nối', 'No connection')}
              </span>
              <button
                type="button"
                disabled={!caseName}
                onClick={() => navigate(`/cases/${encodeURIComponent(caseName)}`)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#0284c7]/40 bg-[#0284c7]/10 hover:bg-[#0284c7]/20 px-3 py-1 text-xs font-medium text-[#0284c7] transition-colors cursor-pointer disabled:opacity-40"
              >
                <Files size={13} />
                <span>{L('Chứng cứ', 'Evidence')}</span>
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={!caseName}
                onClick={() => setMapOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/50 bg-emerald-500/10 hover:bg-emerald-500/20 px-3 py-1 text-xs font-medium text-emerald-500 transition-colors cursor-pointer disabled:opacity-40"
                title={L('Xem bản đồ GPS tất cả thiết bị (mỗi thiết bị 1 màu)', 'View GPS map of all devices (color-coded)')}
              >
                <MapPin size={13} />
                <span>{L('Bản đồ GPS', 'GPS Map')}</span>
              </button>
              <button
                type="button"
                disabled={!caseName}
                onClick={() => setGraphOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/50 bg-sky-500/10 hover:bg-sky-500/20 px-3 py-1 text-xs font-medium text-sky-400 transition-colors cursor-pointer disabled:opacity-40"
                title={L('Xem đồ thị mạng quan hệ vụ án (Force Graph)', 'View Forensic Relationship Graph')}
              >
                <Network size={13} />
                <span>{L('Đồ thị quan hệ', 'Relationship Graph')}</span>
              </button>
            </div>
            {pages > 1 && (
              <nav className="flex shrink-0 items-center gap-1 text-xs" aria-label={L('Phân trang thiết bị', 'Device pagination')}>
                <span className={`mr-1 text-xs tabular-nums ${theme === 'dark' ? 'text-slate-300' : 'text-muted'}`}>{pg * PAGE + 1}–{Math.min((pg + 1) * PAGE, cards.length)} / {cards.length} {L('thiết bị', 'devices')}</span>
                <button type="button" onClick={() => setPage(pg - 1)} disabled={pg === 0} aria-label="Trang trước"
                  className={`rounded-md border p-1 disabled:opacity-40 ${theme === 'dark' ? 'border-white/20 text-white hover:bg-white/10' : 'border-line bg-card/80 text-ink hover:bg-hover'}`}>
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                {Array.from({ length: pages }, (_, n) => (
                  <button key={n} type="button" onClick={() => setPage(n)} aria-current={n === pg ? 'page' : undefined}
                    className={`min-w-6 rounded-md border px-1.5 py-0.5 font-medium ${n === pg ? 'border-primary bg-primary text-white' : theme === 'dark' ? 'border-white/20 text-white hover:bg-white/10' : 'border-line bg-card/80 text-ink hover:bg-hover'}`}>
                    {n + 1}
                  </button>
                ))}
                <button type="button" onClick={() => setPage(pg + 1)} disabled={pg === pages - 1} aria-label="Trang sau"
                  className={`rounded-md border p-1 disabled:opacity-40 ${theme === 'dark' ? 'border-white/20 text-white hover:bg-white/10' : 'border-line bg-card/80 text-ink hover:bg-hover'}`}>
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </nav>
            )}
          </div>
        )}
        <div className={`grid min-h-0 flex-1 grid-cols-2 gap-2 overflow-y-auto lg:overflow-visible pr-0.5 md:grid-cols-3 lg:grid-cols-4 ${cards.slice(pg * PAGE, (pg + 1) * PAGE).length >= 13 ? 'lg:content-between' : 'content-start'}`}>
          {cards.slice(pg * PAGE, (pg + 1) * PAGE).map((c, i) => {
            const st = states[`${caseName}\n${c.name}`]
            const stage: Stage = (st && st.stage !== 'new' ? st.stage : c.dev?.stage) ?? 'new'
            const isBusy = stage === 'imaging' || stage === 'extracting'
            const openable = stage === 'done' || stage === 'extracting' || (stage === 'imaging' && ((st?.files ?? 0) > 0 || (c.dev?.count ?? 0) > 0)) || ((stage === 'partial' || stage === 'error') && (c.dev?.count ?? 0) > 0) // đang thu dở hoặc đang trích xuất vẫn bấm vào xem phần đã trích được
            const imageName = c.dev?.image_name || st?.image_name
            const serialDisplay = c.dev?.info?.serial || c.serial || c.usb?.serial || c.dev?.serial || null
            const isIos = c.usb ? !!c.usb.ios : (c.name.toLowerCase().includes('iphone') || c.name.toLowerCase().includes('ipad'))
            const cfg = STAGE_CONFIG[stage]
            // đóng gói lỗi (stage quay về 'new' kèm lỗi) cũng viền đỏ như trích xuất lỗi
            // lần chạy gần nhất lỗi (vd không kết nối được thiết bị) thì viền đỏ, kể cả máy đã trích xuất xong từ trước
            const border = st?.error ? STAGE_CONFIG.error.borderCls : isBusy ? 'border-l-amber-400' : cfg.borderCls
            const statusText = (st?.phase === 'verify' ? L('Đang xác minh SHA-256', 'Verifying SHA-256') : st?.phase === 'ai' && stage === 'done' ? L(`Đã trích xuất · AI phân tích nền ${st.pct}%`, `Extracted · AI background ${st.pct}%`) : (isVi ? cfg.label : cfg.enLabel)) +
              (stage === 'partial' && c.dev?.raw_count ? ` · ${c.dev.count.toLocaleString('vi')}/${c.dev.raw_count.toLocaleString('vi')} tệp` : '')
            const inf: DeviceInfo = c.dev?.info ?? {}
            const used = inf.storage_total ? inf.storage_total - (inf.storage_free ?? 0) : 0
            // thông tin máy đọc từ dữ liệu đã thu (getprop / ideviceinfo); dòng trống thì ẩn
            const infoRows: [string, string | null | undefined][] = [
              [L('Hệ điều hành', 'OS'), [inf.os, inf.patch && `${L('bản vá', 'patch')} ${inf.patch}`].filter(Boolean).join(' · ')],
              ['IMEI', inf.imei], [L('Số điện thoại', 'Phone'), inf.phone], [L('Nhà mạng', 'Carrier'), inf.sim], [L('Bản build', 'Build'), inf.build],
            ]

            const doneStyle = isBusy
              ? (theme === 'dark' ? 'border-amber-400/60 bg-amber-500/15' : 'border-amber-400/80 bg-amber-50/90')
              : !st?.error && stage === 'done'
                ? (theme === 'dark' ? 'border-emerald-400/60 bg-emerald-500/20' : 'border-emerald-400/75 bg-emerald-50')
                : 'border-line bg-card'
            const clickable = openable || (!!c.usb && !isBusy) || (!isBusy && (stage === 'imaged' || stage === 'partial' || stage === 'error'))

            return (
              <div
                key={c.name}
                tabIndex={0}
                aria-describedby={`dv-detail-${i}`}
                role={openable ? 'link' : clickable ? 'button' : undefined}
                onClick={clickable ? () => act(c, openable ? 'done' : stage) : undefined}
                onKeyDown={clickable ? e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); act(c, openable ? 'done' : stage) } } : undefined}
                className={`card group relative flex flex-col justify-between gap-1.5 rounded-xl border border-l-4 ${doneStyle} ${border} p-2 shadow-sm outline-none transition-colors duration-150 hover:z-20 hover:shadow-md focus-visible:ring-2 focus-visible:ring-primary/50 focus-within:z-20 ${clickable ? 'cursor-pointer' : ''}`}
              >
                {(c.usb || isBusy) && <span aria-hidden="true" className={`usb-ring ${isBusy ? 'usb-ring-busy' : (!st?.error && stage === 'done' ? 'usb-ring-done' : '')}`} />}
                {/* Header: Ảnh + Tên + Trạng thái/Dung lượng + Nút Sửa/Xoá */}
                <div className="flex items-center gap-2.5">
                  <div className={`flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border ${theme === 'dark' ? 'border-white/15 bg-white/5' : 'border-line bg-slate-50/90'} text-primary`}>
                    <DeviceThumb
                      name={c.dev?.info?.name || c.usb?.name || c.name.split(' · ')[0]}
                      serial={c.serial}
                      ios={isIos}
                      type={c.usb?.type === 'hdd' || c.dev?.type === 'hdd' ? 'hdd' : undefined}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <h3 className={`truncate font-display text-[13px] font-semibold leading-tight ${theme === 'dark' ? 'text-white' : 'text-navy'}`} title={c.name}>{c.name}</h3>
                      <div className="flex shrink-0 items-center gap-0.5" onClick={e => e.stopPropagation()}>
                        {isBusy && (
                          <span className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-semibold tabular-nums ${theme === 'dark' ? 'border-amber-400/60 bg-amber-500/20 text-amber-300' : 'border-amber-400 bg-amber-100 text-amber-700'}`}>
                            <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true" />
                            <span>{st?.pct ?? 0}%</span>
                          </span>
                        )}
                        {(stage === 'partial' || stage === 'error') && c.usb && c.serial && (
                          <IconBtn disabled={!caseName} onClick={() => act(c, 'new')} label={L(`Tiếp tục thu thập ${c.name}`, `Resume acquisition ${c.name}`)} tip={L('Tiếp tục thu thập dữ liệu từ thiết bị', 'Resume data acquisition from device')}>
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          </IconBtn>
                        )}
                        {(stage === 'imaged' || stage === 'partial' || stage === 'error') && (
                          <IconBtn disabled={!caseName} onClick={() => act(c, stage)} label={`${isVi ? cfg.btn : cfg.enBtn} ${c.name}`} tip={isVi ? cfg.btn : cfg.enBtn}>
                            {stage === 'error' ? <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> : <Play className="h-3.5 w-3.5" aria-hidden="true" />}
                          </IconBtn>
                        )}
                        {isIos && c.usb && c.serial && stage === 'imaged' && (
                          <IconBtn disabled={!caseName} onClick={(e) => reacquire(c, e)} label={`Thu thập lại (backup mã hoá) ${c.name}`}
                            tip="Thu thập lại (backup mã hoá): lấy thêm Keychain, Safari, cuộc gọi, Wi-Fi, Health.">
                            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                          </IconBtn>
                        )}
                        {c.dev && (
                          <>
                            {(stage === 'done' || stage === 'partial' || stage === 'imaged' || (c.dev?.count ?? 0) > 0) && (() => {
                              const pkgId = c.dev?.image_id || st?.image_id
                              const packing = Boolean(st?.running && st?.phase === 'package')
                              if (pkgId) {
                                return (
                                  <IconBtn
                                    onClick={() => window.open(`/api/images/${pkgId}/file`, '_blank')}
                                    label={`${L('Tải gói', 'Download')} ${c.name}`}
                                    tip={L('Đã đóng gói — bấm để tải file (.tar)', 'Packaged — click to download (.tar)')}
                                  >
                                    <Download className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                                  </IconBtn>
                                )
                              }
                              return (
                                <IconBtn
                                  disabled={packing || isBusy}
                                  onClick={() => {
                                    if (!caseName) return
                                    api.devicePackage(caseName, c.name)
                                      .then(() => notify(L(`Bắt đầu đóng gói "${c.name}"`, `Started packaging "${c.name}"`)))
                                      .catch((e: Error) => setErr(e.message))
                                  }}
                                  label={`${L('Đóng gói', 'Package')} ${c.name}`}
                                  tip={packing ? L('Đang đóng gói (.tar)…', 'Packaging (.tar)…') : L('Đóng gói dữ liệu đã thu (.tar)', 'Package collected data (.tar)')}
                                >
                                  <Package className={`h-3.5 w-3.5 ${packing ? 'animate-pulse text-amber-400' : 'text-sky-400'}`} aria-hidden="true" />
                                </IconBtn>
                              )
                            })()}
                            <IconBtn disabled={isBusy} onClick={e => openRename(c.name, e)} label={`${L('Sửa tên', 'Rename')} ${c.name}`} tip={L('Đổi tên', 'Rename')}>
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            </IconBtn>
                            <IconBtn disabled={isBusy} onClick={e => openDelete(c.name, e)} label={`${L('Xoá', 'Delete')} ${c.name}`} tip={L('Xoá', 'Delete')}>
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </IconBtn>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                      <span className="inline-flex items-center gap-1">
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${c.usb ? 'bg-emerald-500' : 'bg-slate-400'}`} aria-hidden="true" />
                        <span>{c.usb ? L('Cắm', 'On') : L('Rút', 'Off')} · {c.usb?.type === 'hdd' || c.dev?.type === 'hdd' ? 'USB' : isIos ? 'iOS' : 'Android'}</span>
                      </span>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${
                        isBusy
                          ? (theme === 'dark' ? 'bg-amber-500/20 text-white/80' : 'bg-amber-100 text-amber-800')
                          : !st?.error && stage === 'done'
                            ? (theme === 'dark' ? 'bg-emerald-500/20 text-white/80' : 'bg-emerald-100 text-emerald-800')
                            : (theme === 'dark' ? 'bg-white/10 text-slate-200' : 'bg-slate-100 text-slate-600')
                      }`}>
                        {isBusy
                          ? `${fmtSize(st?.bytes ?? 0)}${st?.total_bytes ? ` / ${fmtSize(st.total_bytes)}` : ''}`
                          : c.dev?.count
                            ? `${c.dev.count.toLocaleString(isVi ? 'vi' : 'en')} ${L('tệp', 'files')} • ${fmtSize(c.dev.size ?? 0)}`
                            : (c.dev?.raw_size ? `${(c.dev.raw_count ?? 0).toLocaleString(isVi ? 'vi' : 'en')} ${L('tệp', 'files')} • ${fmtSize(c.dev.raw_size)}` : '0 B')}
                      </span>
                    </div>
                  </div>
                </div>

                {(() => {
                  const showBar = isBusy || (!st?.error && stage === 'done') || (stage === 'partial' && !!c.dev?.raw_count)
                  const estItem = c.serial ? est[c.serial] : undefined
                  const estTotal = estItem && !('error' in estItem) ? estItem.bytes : 0
                  const pctVal = isBusy
                    ? (st?.pct ?? 0)
                    : stage === 'done'
                      ? 100
                      : !c.dev?.image_id && estTotal > 0 && c.dev?.raw_size
                        ? Math.min(99, Math.round((100 * c.dev.raw_size) / estTotal))
                        : Math.min(99, Math.round((100 * (c.dev?.count ?? 0)) / Math.max(1, c.dev?.raw_count ?? 1)))
                  return (
                    <div className={`flex items-center gap-2 ${showBar ? '' : 'invisible'}`} aria-hidden={!showBar}>
                      <div className={`h-1.5 flex-1 overflow-hidden rounded-full ${isBusy || stage === 'partial' ? 'bg-amber-500/20' : 'bg-emerald-500/20'}`}>
                        <div
                          className={`h-full rounded-full transition-colors duration-300 ${isBusy || stage === 'partial' ? 'bg-amber-400' : 'bg-emerald-500'}`}
                          style={{ width: `${Math.max(4, pctVal)}%` }}
                        />
                      </div>
                      <span className={`text-xs font-semibold tabular-nums leading-none ${isBusy || stage === 'partial' ? 'text-amber-500' : 'text-emerald-600'}`}>{pctVal}%</span>
                    </div>
                  )
                })()}

                <div className="grid grid-cols-10 gap-x-1 gap-y-1.5 justify-items-center border-t border-line/60 pt-2">
                  {[
                    {
                      key: 'zalo',
                      label: 'Zalo',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#0068FF" />
                          <path d="M12 4.5c-4.42 0-8 3.1-8 6.92 0 2.13 1.12 4.04 2.88 5.31-.12.92-.52 2.02-1.15 2.77 1.35-.14 2.75-.64 3.68-1.26.82.22 1.69.34 2.59.34 4.42 0 8-3.1 8-6.92S16.42 4.5 12 4.5z" fill="#fff" />
                          <path d="M7.6 10.1h3.2l-3.1 3.5h3.2" fill="none" stroke="#0068FF" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
                          <circle cx="13.1" cy="12.3" r="1.25" fill="none" stroke="#0068FF" strokeWidth="1.2" />
                          <path d="M16.2 9.8v3.7" stroke="#0068FF" strokeWidth="1.25" strokeLinecap="round" />
                        </svg>
                      ),
                    },
                    {
                      key: 'messenger',
                      label: 'Messenger',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <defs>
                            <linearGradient id={`msgG-${i}`} x1="0%" y1="100%" x2="100%" y2="0%">
                              <stop offset="0%" stopColor="#0099FF" />
                              <stop offset="55%" stopColor="#A033FF" />
                              <stop offset="100%" stopColor="#FF5280" />
                            </linearGradient>
                          </defs>
                          <rect width="24" height="24" rx="6" fill="#0d1b36" />
                          <path d="M12 4C7.3 4 3.5 7.45 3.5 11.7c0 2.42 1.24 4.58 3.18 5.99V20.5l2.84-1.56c.79.22 1.62.34 2.48.34 4.7 0 8.5-3.45 8.5-7.58C20.5 7.45 16.7 4 12 4z" fill={`url(#msgG-${i})`} />
                          <path d="M12.85 13.75 10.68 11.44 6.5 13.75l4.6-4.88 2.22 2.31 4.13-2.31-4.6 4.88z" fill="#fff" />
                        </svg>
                      ),
                    },
                    {
                      key: 'facebook',
                      label: 'Facebook',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#1877F2" />
                          <path d="M15.7 13.3l.55-3.55h-3.4V7.45c0-.97.48-1.92 2-1.92h1.55V2.5s-1.4-.24-2.75-.24c-2.8 0-4.63 1.7-4.63 4.77v2.72H5.9v3.55h3.12V22h3.83v-8.7h2.85z" fill="#fff" />
                        </svg>
                      ),
                    },
                    {
                      key: 'telegram',
                      label: 'Telegram',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#26A5E4" />
                          <path d="M18.9 6.2 4.8 11.65c-.96.38-.95.92-.18 1.16l3.62 1.13 8.38-5.28c.4-.24.76-.11.46.16l-6.79 6.13-.26 3.74c.38 0 .55-.17.76-.38l1.82-1.77 3.78 2.79c.7.39 1.2.19 1.37-.64l2.48-11.68c.25-1.02-.39-1.48-1.34-1.01z" fill="#fff" />
                        </svg>
                      ),
                    },
                    {
                      key: 'sms',
                      label: L('Tin nhắn', 'Messages'),
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#22C55E" />
                          <path d="M12 5.2c-4.14 0-7.5 2.78-7.5 6.2 0 1.88 1.02 3.56 2.63 4.7l-.72 2.7 2.96-1.47c.82.22 1.7.34 2.63.34 4.14 0 7.5-2.78 7.5-6.2s-3.36-6.27-7.5-6.27z" fill="#fff" />
                          <circle cx="9.2" cy="11.4" r="1" fill="#22C55E" />
                          <circle cx="12" cy="11.4" r="1" fill="#22C55E" />
                          <circle cx="14.8" cy="11.4" r="1" fill="#22C55E" />
                        </svg>
                      ),
                    },
                    {
                      key: 'photo',
                      label: L('Ảnh', 'Photos'),
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#0EA5E9" />
                          <circle cx="8.5" cy="8.5" r="2" fill="#FDE047" />
                          <path d="M4.5 18.5 9.8 12.2l3.4 3.9 2.5-2.8 3.8 5.2H4.5z" fill="#fff" />
                        </svg>
                      ),
                    },
                    {
                      key: 'video',
                      label: 'Video',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#EF4444" />
                          <path d="M9.5 7.5v9l7.5-4.5-7.5-4.5z" fill="#fff" />
                        </svg>
                      ),
                    },
                    {
                      key: 'audio',
                      label: L('Âm thanh', 'Audio'),
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <defs>
                            <linearGradient id={`audG-${i}`} x1="0%" y1="0%" x2="100%" y2="100%">
                              <stop offset="0%" stopColor="#EC4899" />
                              <stop offset="100%" stopColor="#8B5CF6" />
                            </linearGradient>
                          </defs>
                          <rect width="24" height="24" rx="6" fill={`url(#audG-${i})`} />
                          <path d="M15.8 6v8.2a2.6 2.6 0 1 1-1.6-2.4V8.5l-4.6 1.1v5.8a2.6 2.6 0 1 1-1.6-2.4V8.1l7.8-2.1z" fill="#fff" />
                        </svg>
                      ),
                    },
                    {
                      key: 'call',
                      label: L('Cuộc gọi & Danh bạ', 'Calls & Contacts'),
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#16A34A" />
                          <path d="M17.2 14.7c-.85 0-1.68-.14-2.45-.4a.82.82 0 0 0-.82.2l-1.52 1.52a11.7 11.7 0 0 1-5.13-5.13l1.52-1.52c.24-.23.31-.56.2-.86-.26-.77-.4-1.6-.4-2.45a.83.83 0 0 0-.83-.83H5.5a.83.83 0 0 0-.83.83C4.67 13.7 10.3 19.33 17.2 19.33a.83.83 0 0 0 .83-.83v-2.97a.83.83 0 0 0-.83-.83z" fill="#fff" />
                        </svg>
                      ),
                    },
                    {
                      key: 'doc',
                      label: L('Tài liệu', 'Documents'),
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#6366F1" />
                          <path d="M7.5 5h6.2L17 8.3V19H7.5V5z" fill="#fff" />
                          <path d="M13.5 5v3.5H17" fill="#C7D2FE" />
                          <path d="M9.5 11.5h5M9.5 14h5M9.5 16.5h3.2" stroke="#6366F1" strokeWidth="1.2" strokeLinecap="round" />
                        </svg>
                      ),
                    },
                    {
                      key: 'wechat',
                      label: 'WeChat',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#07C160" />
                          <ellipse cx="9.8" cy="10.5" rx="5.2" ry="4.2" fill="#fff" />
                          <ellipse cx="14.8" cy="13.8" rx="4.4" ry="3.6" fill="#E6F9EE" stroke="#07C160" strokeWidth="0.6" />
                          <circle cx="8.1" cy="10" r="0.8" fill="#07C160" />
                          <circle cx="11.4" cy="10" r="0.8" fill="#07C160" />
                          <circle cx="13.5" cy="13.5" r="0.7" fill="#07C160" />
                          <circle cx="16.1" cy="13.5" r="0.7" fill="#07C160" />
                        </svg>
                      ),
                    },
                    {
                      key: 'viber',
                      label: 'Viber',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#7360F2" />
                          <path d="M12 4.5c-4.2 0-7.2 2.7-7.2 6.5 0 2.1 1 3.9 2.6 5.1v2.8l2.5-1.4c.7.2 1.4.3 2.1.3 4.2 0 7.2-2.7 7.2-6.8S16.2 4.5 12 4.5z" fill="#fff" />
                          <path d="M10.1 8.5c-.3-.4-.6-.4-.9-.2l-.7.6c-.3.3-.4.8-.1 1.4.7 1.4 2.1 2.8 3.5 3.5.6.3 1.1.2 1.4-.1l.6-.7c.2-.3.2-.6-.2-.9l-1-.7c-.3-.2-.6-.1-.8.1l-.3.4c-.8-.4-1.5-1.1-1.9-1.9l.4-.3c.2-.2.3-.5.1-.8l-.1-.4z" fill="#7360F2" />
                        </svg>
                      ),
                    },
                    {
                      key: 'whatsapp',
                      label: 'WhatsApp',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#25D366" />
                          <path d="M12 4.8a7 7 0 0 0-6.1 10.4L5 19l3.9-.9A7 7 0 1 0 12 4.8z" fill="#fff" />
                          <path d="M9.8 9.1c-.2-.4-.4-.4-.6-.4h-.5c-.2 0-.5.1-.7.4-.2.3-.9.9-.9 2.1s.9 2.4 1 2.6c.1.2 1.8 2.8 4.4 3.8 2.1.8 2.6.7 3 .6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.1-1.2-.1-.1-.3-.2-.6-.4l-1.5-.7c-.2-.1-.4-.1-.6.1l-.6.8c-.1.2-.3.2-.6.1-.3-.1-1.3-.5-2.4-1.5-.9-.8-1.5-1.8-1.7-2.1-.1-.3 0-.4.1-.6l.5-.6c.1-.2.2-.4.1-.6l-.7-1.6z" fill="#25D366" />
                        </svg>
                      ),
                    },
                    {
                      key: 'instagram',
                      label: 'Instagram',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <defs>
                            <linearGradient id={`igG-${i}`} x1="0%" y1="100%" x2="100%" y2="0%">
                              <stop offset="0%" stopColor="#F58529" />
                              <stop offset="50%" stopColor="#DD2A7B" />
                              <stop offset="100%" stopColor="#8134AF" />
                            </linearGradient>
                          </defs>
                          <rect width="24" height="24" rx="6" fill={`url(#igG-${i})`} />
                          <rect x="5.5" y="5.5" width="13" height="13" rx="3.8" fill="none" stroke="#fff" strokeWidth="1.7" />
                          <circle cx="12" cy="12" r="3.1" fill="none" stroke="#fff" strokeWidth="1.7" />
                          <circle cx="15.7" cy="8.3" r="0.9" fill="#fff" />
                        </svg>
                      ),
                    },
                    {
                      key: 'tiktok',
                      label: 'TikTok',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#111827" />
                          <path d="M14.2 6.2c.6 1.1 1.6 1.8 2.8 2v2.1a5 5 0 0 1-2.8-.9v4.5a4.2 4.2 0 1 1-3.6-4.2v2.2a2.1 2.1 0 1 0 1.5 2V6.2h2.1z" fill="#fff" />
                        </svg>
                      ),
                    },
                    {
                      key: 'line',
                      label: 'LINE',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#00B900" />
                          <path d="M12 5.2c-4.1 0-7.5 2.7-7.5 6 0 2.9 2.6 5.4 6.1 5.9.2.1.6.2.7.5.1.2 0 .6 0 .8l-.2 1c0 .2-.1.6.5.3.6-.3 3.4-2 4.6-3.4 1.9-1.5 3.3-3.2 3.3-5.1 0-3.3-3.4-6-7.5-6z" fill="#fff" />
                        </svg>
                      ),
                    },
                    {
                      key: 'map',
                      label: L('Bản đồ / GPS', 'Map / GPS'),
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#0284C7" />
                          <path d="M12 5a4.8 4.8 0 0 0-4.8 4.8c0 3.6 4.8 9.2 4.8 9.2s4.8-5.6 4.8-9.2A4.8 4.8 0 0 0 12 5z" fill="#fff" />
                          <circle cx="12" cy="9.8" r="1.8" fill="#0284C7" />
                        </svg>
                      ),
                    },
                    {
                      key: 'email',
                      label: 'Email',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#EA4335" />
                          <rect x="4.8" y="7" width="14.4" height="10" rx="1.8" fill="#fff" />
                          <path d="M5.4 7.6 12 12.6l6.6-5" fill="none" stroke="#EA4335" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      ),
                    },
                    {
                      key: 'browser',
                      label: L('Trình duyệt', 'Browser'),
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#3B82F6" />
                          <circle cx="12" cy="12" r="6.2" fill="none" stroke="#fff" strokeWidth="1.5" />
                          <path d="M14.8 9.2 13 13l-3.8 1.8L11 11l3.8-1.8z" fill="#fff" />
                        </svg>
                      ),
                    },
                    {
                      key: 'archive',
                      label: L('Tệp nén', 'Archives'),
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                          <rect width="24" height="24" rx="6" fill="#EC4899" />
                          <rect x="6" y="6.5" width="12" height="11" rx="1.8" fill="#fff" />
                          <path d="M10.5 6.5h3v4.5h-3z" fill="#EC4899" />
                          <path d="M9.5 14h5" stroke="#EC4899" strokeWidth="1.4" strokeLinecap="round" />
                        </svg>
                      ),
                    },
                  ].map(p => {
                    const cnt = c.dev?.app_counts?.[p.key] ?? 0
                    const agState = st?.screen_apps?.[p.key]
                    const isAgRun = agState === 'running'
                    const isAgSkip = agState === 'not_logged_in' && cnt === 0
                    const isAgDone = (agState === 'done' && !isAgSkip) || cnt > 0
                    const fmt = cnt >= 1000 ? `${(cnt / 1000).toFixed(cnt >= 10000 ? 0 : 1)}k` : String(cnt)
                    return (
                      <span
                        key={p.key}
                        title={`${p.label}: ${cnt.toLocaleString('vi')}${isAgRun ? ' (đang chạy agent)' : isAgSkip ? ' (chưa đăng nhập — bỏ qua)' : ''}`}
                        className={`inline-flex shrink-0 items-center gap-1 rounded ${
                          isAgRun
                            ? 'ring-2 ring-amber-400'
                            : !isAgDone
                            ? 'opacity-40 grayscale-[40%]'
                            : ''
                        }`}
                      >
                        <span className="flex h-4 w-4 items-center justify-center [&>svg]:h-4 [&>svg]:w-4">{p.icon}</span>
                        {cnt > 0 && <span className="font-mono text-xs tabular-nums text-slate-500">{fmt}</span>}
                      </span>
                    )
                  })}
                </div>

                {/* Chi tiết: hiện khi di chuột hoặc focus (bàn phím/chạm) vào thẻ; nằm trong thẻ nên rê chuột lên vẫn giữ.
                    Mở lên trên: khung ẩn treo dưới hàng thẻ cuối kéo dài trang, sinh thanh cuộn.
                    shortcut: cửa sổ quá thấp thì đầu khung có thể bị cắt ở mép trên vùng cuộn; khi đó cần tính hướng mở theo chỗ trống */}
                <div
                  id={`dv-detail-${i}`}
                  onClick={e => e.stopPropagation()}
                  className={`invisible absolute left-0 right-0 z-40 space-y-1.5 border border-primary/40 ${theme === 'dark' ? 'bg-[#071530]' : 'bg-white'} p-3 text-xs opacity-0 shadow-lg transition-opacity duration-150 group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100 bottom-full -mb-px rounded-t-xl`}
                >
                  {/* Phần chính: thông tin máy + dung lượng */}
                  <p className="font-display text-[13px] font-semibold text-navy">
                    {inf.name || c.name}
                    {inf.model && inf.model !== inf.name && <span className="font-sans text-xs font-normal text-muted"> · {inf.model}</span>}
                  </p>
                  <p className="text-xs font-semibold text-ink">{statusText}</p>
                  {!inf.name && <p className="text-xs italic text-muted">{L("Có thông tin sau thu thập", "Info after imaging")}</p>}
                  {infoRows.filter(([, v]) => v).map(([k, v]) => (
                    <div key={k} className="flex items-start justify-between gap-2 text-muted">
                      <span className="shrink-0">{k}</span>
                      <span className="sensitive min-w-0 break-words text-right font-mono tabular-nums text-ink">{v}</span>
                    </div>
                  ))}
                  <div className="flex items-center justify-between gap-2 text-muted">
                    <span>Serial</span>
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="sensitive truncate font-mono tabular-nums text-xs font-semibold text-ink">{serialDisplay ?? L('Chưa rõ', 'Unknown')}</span>
                      {serialDisplay && (
                        <button type="button" onClick={() => copyText(serialDisplay, `sn_${c.name}`)} className="shrink-0 text-xs text-primary hover:underline">
                          {copiedKey === `sn_${c.name}` ? L('Đã chép', 'Copied') : L('Chép', 'Copy')}
                        </button>
                      )}
                    </span>
                  </div>
                  {c.usb?.usb_id && (
                    <div className="flex items-center justify-between gap-2 text-muted">
                      <span>{L('Cổng USB', 'USB Port')}</span>
                      <span className="font-mono text-xs text-ink">{c.usb.usb_id}</span>
                    </div>
                  )}
                  {inf.storage_total ? (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-muted">
                        <span>{L('Bộ nhớ máy', 'Device Storage')}</span>
                        <span className="text-ink">{fmtSize(used)} / {fmtSize(inf.storage_total)}</span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-slate-200" role="img" aria-label={`Đã dùng ${Math.round((100 * used) / inf.storage_total)}% bộ nhớ máy`}>
                        <div className="h-full rounded-full bg-primary" style={{ width: `${(100 * used) / inf.storage_total}%` }} />
                      </div>
                    </div>
                  ) : null}
                  <div className="flex items-center justify-between gap-2 text-muted">
                    <span className="flex items-center gap-1"><Files className="h-3 w-3 text-slate-400" aria-hidden="true" /> {L('Dữ liệu trích xuất', 'Extracted Data')}</span>
                    <span className="font-semibold text-ink">{(() => {
                      const e = c.serial ? est[c.serial] : undefined
                      const estB = e && !('error' in e) ? e.bytes : 0
                      if (c.dev?.count && c.dev.raw_count) {
                        const rem = !c.dev.image_id && estB > 0 && c.dev.raw_size ? ` · còn ~${fmtSize(Math.max(0, estB - c.dev.raw_size))}` : ''
                        return `${fmtSize(c.dev.size ?? 0)} · ${c.dev.count.toLocaleString('vi')} / ${c.dev.raw_count.toLocaleString('vi')} tệp (dở${rem})`
                      }
                      if (c.dev?.count) return `${fmtSize(c.dev.size ?? 0)} · ${c.dev.count.toLocaleString('vi')} tệp`
                      if (c.dev?.raw_size) {
                        if (!c.dev.image_id && estB > 0) {
                          return `${fmtSize(c.dev.raw_size)} / ~${fmtSize(estB)} (còn ~${fmtSize(Math.max(0, estB - c.dev.raw_size))})`
                        }
                        return `${fmtSize(c.dev.raw_size)} · ${(c.dev.raw_count ?? 0).toLocaleString('vi')} tệp (chờ trích xuất)`
                      }
                      if (e === null) return L('Đang ước tính…', 'Estimating…')
                      if (e && 'error' in e) return <span className="text-danger">{L("Không đọc được máy", "Cannot read device")}</span>
                      if (e) return `Dự kiến ~${fmtSize(e.bytes)}${e.files != null ? ` · ${e.files} tệp` : ''}`
                      return L('0 B · 0 tệp', '0 B · 0 files')
                    })()}</span>
                  </div>
                  {stage === 'partial' && c.dev?.raw_size ? (() => {
                    const e = c.serial ? est[c.serial] : undefined
                    const estB = e && !('error' in e) ? e.bytes : 0
                    const remainB = estB > 0 ? Math.max(0, estB - c.dev.raw_size) : 0
                    return (
                      <p className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1.5 text-xs leading-snug text-amber-800">
                        {!c.dev.image_id
                          ? `Đã thu về ${fmtSize(c.dev.raw_size)}${estB > 0 ? ` / ~${fmtSize(estB)} (còn ~${fmtSize(remainB)})` : ''} · ${(c.dev.raw_count ?? 0).toLocaleString('vi')} tệp. Bấm Tiếp tục thu thập để kéo phần còn lại.`
                          : `Đã thu về ${fmtSize(c.dev.raw_size)} · ${(c.dev.raw_count ?? 0).toLocaleString('vi')} tệp (đã đóng gói, kiểm tra SHA-256 để xác minh). Lần trích xuất trước bị ngắt${c.dev.index_run?.message ? ` (${c.dev.index_run.message})` : ''}; bấm Tiếp tục để lập chỉ mục phần còn lại.`}
                      </p>
                    )
                  })() : null}
                  {(() => {
                    const e = c.serial && !c.dev?.count && !c.dev?.raw_size ? est[c.serial] : undefined
                    return e && 'error' in e ? (
                      <p className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1.5 text-xs leading-snug text-amber-800">{e.error}</p>
                    ) : null
                  })()}
                  <hr className="border-line" />
                  {imageName && (
                    <div className="flex items-center justify-between gap-2 text-muted">
                      <span className="flex shrink-0 items-center gap-1"><HardDrive className="h-3 w-3 text-slate-400" aria-hidden="true" /> {L('Gói chứng cứ logic', 'Logical evidence package')}</span>
                      <span className="truncate font-mono text-xs text-ink" title={imageName}>{imageName}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2 text-muted">
                    <span className="flex items-center gap-1"><Layers className="h-3 w-3 text-slate-400" aria-hidden="true" /> {L('Tiếp nhận', 'Acquired')}</span>
                    <span className="text-ink">{formatDateTime(c.dev?.created_at)}</span>
                  </div>
                  {isBusy && st && (
                    <div className="space-y-0.5 text-xs text-muted">
                      <div className="flex justify-between"><span>{st.files} {L('tệp', 'files')}</span><span>{fmtSize(st.bytes)}</span></div>
                      {st.log && <p className="truncate font-mono" title={st.log}>{st.log}</p>}
                    </div>
                  )}
                  {st?.error && (
                    <p className="flex items-start gap-1.5 rounded-md border border-rose-200 bg-rose-50 p-2 text-xs text-rose-700">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="line-clamp-3 break-words" title={st.error}>{st.error}</span>
                    </p>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        </div>

        {/* Panel phải (Phương án A): Kết nối USB & Giám sát tiến trình */}
        <aside className={`hidden lg:flex min-h-0 flex-col gap-2.5 rounded-2xl border p-3 shadow-sm backdrop-blur-md ${theme === 'dark' ? 'border-[#0284c7]/25 bg-[#040d21]/55' : theme === 'light' ? 'border-sky-300/50 bg-white/55' : 'border-line bg-card/60'}`}>
          <div className="flex items-center justify-between border-b border-line/60 pb-2">
            <h3 className={`flex items-center gap-2 font-display text-sm font-semibold ${theme === 'dark' ? 'text-white' : 'text-navy'}`}>
              <Activity size={15} className="text-[#0284c7]" aria-hidden="true" />
              <span>{L('Trung tâm tác vụ', 'Live Activity')}</span>
            </h3>
            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${usb.length ? 'bg-emerald-500/15 text-emerald-500' : 'bg-slate-500/15 text-muted'}`}>
              {usb.length} USB
            </span>
          </div>

          <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto pr-0.5">
            <div>
              <p className="mb-1.5 text-xs font-semibold text-muted">{L('Cổng USB', 'USB Ports')}</p>
              {usb.length === 0 ? (
                <div className="rounded-lg border border-dashed border-line px-2.5 py-1.5 text-center text-xs text-muted">
                  {L('Chưa cắm USB', 'No USB')}
                </div>
              ) : (
                <ul className="space-y-1.5">
                  {usb.map((u, idx) => {
                    const ready = !!(u.ios || u.adb === 'device' || (u.type === 'hdd' && u.size))
                    return (
                      <li key={u.serial ?? `${u.name}-${idx}`} className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-xs ${ready ? 'border-emerald-500/35 bg-emerald-500/10' : 'border-amber-500/35 bg-amber-500/10'}`}>
                        <div className="min-w-0 flex-1">
                          <p className={`truncate font-semibold ${theme === 'dark' ? 'text-white' : 'text-navy'}`}>{u.name}</p>
                          <p className="truncate font-mono text-xs text-muted">{u.serial || u.usb_id || 'USB'}</p>
                        </div>
                        <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${ready ? 'bg-emerald-500/20 text-emerald-500' : 'bg-amber-500/20 text-amber-500'}`}>
                          {u.ios ? 'iOS Ready' : u.adb === 'device' ? 'ADB OK' : u.type === 'hdd' ? 'Disk OK' : L('Chờ quyền', 'Auth')}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>

            <div>
              <p className="mb-1.5 text-xs font-semibold text-muted">{L('Tiến trình', 'Acquisitions')}</p>
              {cards.length === 0 ? (
                <p className="text-xs text-muted">{L('Chưa có phiên thu thập nào.', 'No acquisition sessions yet.')}</p>
              ) : (
                <ul className="space-y-1.5">
                  {cards.slice(0, 6).map(c => {
                    const st = states[`${caseName}\n${c.name}`]
                    const stage: Stage = (st && st.stage !== 'new' ? st.stage : c.dev?.stage) ?? 'new'
                    const busy = stage === 'imaging' || stage === 'extracting'
                    return (
                      <li key={c.name} className={`rounded-xl border px-2.5 py-2 text-xs ${
                        st?.error || stage === 'error'
                          ? 'border-rose-500/35 bg-rose-500/10'
                          : stage === 'done'
                          ? 'border-emerald-500/35 bg-emerald-500/10'
                          : busy
                          ? 'border-[#0284c7]/40 bg-[#0284c7]/10'
                          : 'border-line bg-card/60'
                      }`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className={`truncate font-medium ${theme === 'dark' ? 'text-white' : 'text-ink'}`}>{c.name}</span>
                          <span className={`shrink-0 text-xs font-semibold ${
                            st?.error || stage === 'error' ? 'text-rose-500' : stage === 'done' ? 'text-emerald-500' : busy ? 'text-[#0284c7]' : 'text-muted'
                          }`}>
                            {st?.error || stage === 'error' ? L('Lỗi', 'Error') : stage === 'done' ? L('Xong', 'Done') : busy ? `${st?.pct ?? 0}%` : L('Chờ', 'Idle')}
                          </span>
                        </div>
                        <div className="mt-1 h-[22px] overflow-hidden">
                          {busy && st ? (
                            <div className="space-y-0.5">
                              <div className="h-1.5 overflow-hidden rounded-full bg-slate-700/30">
                                <div className="h-full rounded-full bg-[#0284c7] transition-colors duration-300" style={{ width: `${st.pct}%` }} />
                              </div>
                              <p className="truncate font-mono text-xs text-muted" title={st.log}>{st.log}</p>
                            </div>
                          ) : c.dev?.count ? (
                            <p className="text-xs text-muted">{c.dev.count.toLocaleString('vi')} {L('tệp', 'files')} · {fmtSize(c.dev.size ?? 0)}</p>
                          ) : null}
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>

            {Object.values(syncs).length > 0 && (
              <div>
                <p className="mb-1.5 text-xs font-semibold text-muted">{L('Đồng bộ CDS', 'CDS Sync Queue')}</p>
                <ul className="space-y-1">
                  {Object.values(syncs).slice(0, 4).map(sy => {
                    const pct = sy.status === 'sending' && sy.total > 0 ? Math.min(99, Math.round((100 * sy.sent) / sy.total)) : null
                    return (
                      <li key={sy.device} className="rounded-lg border border-line bg-card/60 px-2.5 py-1.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className={`truncate font-medium ${theme === 'dark' ? 'text-white' : 'text-ink'}`}>{sy.device}</span>
                          <span className={`shrink-0 rounded px-1.5 py-0.5 text-xs font-semibold ${SYNC_CLS[sy.status]}`}>
                            {SYNC_LABEL[sy.status]}{pct !== null ? ` ${pct}%` : ''}
                          </span>
                        </div>
                        {pct !== null && (
                          <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-slate-700/40">
                            <div className="h-full bg-blue-500 transition-colors duration-300" style={{ width: `${pct}%` }} />
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <p className="text-xs font-semibold text-muted">{L('Sự kiện', 'Event Log')}</p>
                <button type="button" onClick={openAudit} className="text-xs font-medium text-[#0284c7] hover:underline">{L('Tất cả', 'All')}</button>
              </div>
              <div className={`space-y-1 rounded-xl border p-2 font-mono text-xs leading-snug ${theme === 'dark' ? 'border-white/10 bg-[#041024]/70 text-slate-300' : 'border-line bg-bg/70 text-ink'}`}>
                {auditItems.length === 0 ? (
                  <p className="text-muted">{L('Chưa có sự kiện nào.', 'No events yet.')}</p>
                ) : (
                  auditItems.slice(0, 6).map((a, idx) => (
                    <p key={a.id ?? idx} className="truncate" title={`${a.created_at} ${a.action}: ${a.detail}`}>
                      <span className="text-[#0284c7]">[{a.created_at.slice(11, 19) || a.created_at.slice(0, 10)}]</span> {a.action}: {a.detail || a.target}
                    </p>
                  ))
                )}
              </div>
            </div>
          </div>
        </aside>
        </div>
      </main>

      {/* Màn hình quản lý vụ án */}
      <dialog ref={dlg} aria-labelledby="new-case-title" onClick={closeOnBackdrop} className="m-auto w-[min(46rem,calc(100vw-2rem))] max-h-[88vh] rounded-xl bg-card p-0 text-ink shadow-xl backdrop:bg-navy/40">
        <div className="flex flex-col gap-4 p-5">
          <div className="flex items-center justify-between gap-2 border-b border-line pb-3">
            <h2 id="new-case-title" className="flex items-center gap-2 font-display text-base font-semibold text-navy">
              <FolderPlus className="h-4 w-4 text-primary" aria-hidden="true" /> {L("Quản lý vụ án", "Case Management")} ({cases?.length ?? 0})
            </h2>
            <button type="button" onClick={() => dlg.current?.close()} aria-label={L("Đóng", "Close")} className={CLOSE}>
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={create} noValidate className="flex items-center gap-2">
            <input
              ref={nameRef}
              id="new-case-name"
              value={newName}
              onChange={e => { setNewName(e.target.value); setCreateErr('') }}
              maxLength={60}
              placeholder={L("Nhập tên vụ án mới (VD: Vu-an-01-2026)…", "Enter new case name…")}
              aria-invalid={!!createErr}
              className={`${FIELD} flex-1`}
            />
            <button type="submit" disabled={busyCreating} className={BTN}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {busyCreating ? L('Đang tạo…', 'Creating…') : L('Tạo vụ án', 'Create')}
            </button>
          </form>

          <p id="new-case-err" role="alert" title={createErr} className="h-4 truncate text-xs text-rose-400 font-medium">
            {createErr}
          </p>

          {mgrDelCase && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-400/40 bg-sky-500/10 px-3 py-2 text-xs">
              <span>{L('Xác nhận xoá vụ án', 'Confirm delete case')} <strong className="text-white">{mgrDelCase}</strong>?</span>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setMgrDelCase(null)} className="rounded border border-line px-2.5 py-1 text-xs hover:bg-white/10 cursor-pointer">{L('Huỷ', 'Cancel')}</button>
                <button type="button" disabled={mgrBusy} onClick={() => doDeleteCase(mgrDelCase)} className="rounded bg-rose-600 hover:bg-rose-500 px-2.5 py-1 text-xs font-medium text-white cursor-pointer disabled:opacity-50">
                  {mgrBusy ? L('Đang xoá…', 'Deleting…') : L('Xoá vụ án', 'Delete')}
                </button>
              </div>
            </div>
          )}

          <div className="max-h-[52vh] space-y-2 overflow-y-auto pr-1">
            {!cases?.length ? (
              <p className="py-8 text-center text-sm text-muted">{L('Chưa có vụ án nào.', 'No cases yet.')}</p>
            ) : (
              cases.map(c => {
                const active = c.name === caseName
                const editing = mgrEditCase === c.name
                return (
                  <div
                    key={c.name}
                    className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors ${active ? 'border-primary/60 bg-primary/10' : 'border-line hover:bg-white/5'}`}
                  >
                    {editing ? (
                      <div className="flex flex-1 items-center gap-2">
                        <input
                          type="text"
                          value={mgrEditVal}
                          onChange={e => setMgrEditVal(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') { e.preventDefault(); doRenameCase(c.name) }
                            if (e.key === 'Escape') setMgrEditCase(null)
                          }}
                          autoFocus
                          className={`${FIELD} py-1 text-xs flex-1`}
                        />
                        <button type="button" disabled={mgrBusy} onClick={() => doRenameCase(c.name)} className="rounded bg-primary px-2.5 py-1 text-xs font-medium text-white cursor-pointer">
                          {L('Lưu', 'Save')}
                        </button>
                        <button type="button" onClick={() => setMgrEditCase(null)} className="rounded border border-line px-2.5 py-1 text-xs text-muted hover:text-ink cursor-pointer">
                          {L('Huỷ', 'Cancel')}
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => { pickCase(c.name); dlg.current?.close() }}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-2">
                            <span className="truncate font-semibold text-ink">{c.name}</span>
                            {active && (
                              <span className="shrink-0 rounded bg-primary/20 px-1.5 py-0.5 text-xs font-semibold text-primary">
                                {L('Đang chọn', 'Active')}
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-xs text-muted">
                            {(c.device_count ?? 0)} {L('thiết bị', 'devices')} · {(c.count ?? 0).toLocaleString(isVi ? 'vi' : 'en')} {L('tài liệu', 'files')} · {formatDateTime(c.created_at)}
                          </p>
                        </button>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => { setMgrEditCase(c.name); setMgrEditVal(c.name); setMgrDelCase(null) }}
                            title={L('Đổi tên vụ án', 'Rename case')}
                            className="rounded p-1.5 text-[#0284c7] hover:bg-white/10 cursor-pointer"
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => { setMgrDelCase(c.name); setMgrEditCase(null) }}
                            title={L('Xoá vụ án', 'Delete case')}
                            className="rounded p-1.5 text-[#0284c7] hover:bg-white/10 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )
              })
            )}
          </div>

          <div className="flex justify-end border-t border-line pt-2">
            <button type="button" onClick={() => dlg.current?.close()} className={BTN2}>
              {L('Đóng', 'Close')}
            </button>
          </div>
        </div>
      </dialog>

      {/* Đồng bộ vụ án với máy chủ phân tích: chọn thiết bị đã đóng gói -> hàng chờ gửi lên hệ thống trung tâm */}
      <dialog ref={syncDlg} aria-labelledby="sync-title" onClick={closeOnBackdrop} className="m-auto w-[min(60rem,calc(100vw-2rem))] max-h-[90vh] rounded-xl bg-card p-0 text-ink shadow-xl backdrop:bg-navy/40">
        {(() => {
          const inCase = cards.filter(c => c.dev)
          const okNames = inCase.filter(c => c.dev?.image_name || (c.dev?.count ?? 0) > 0).map(c => c.dev?.name ?? c.name)
          return (
            <div className="flex flex-col gap-4 p-5">
              <div className="flex items-center justify-between gap-2 border-b border-line pb-3">
                <h2 id="sync-title" className="flex min-w-0 items-center gap-2 font-display text-base font-semibold text-navy">
                  <RefreshCw className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  <span className="truncate">{L("Đồng bộ vụ án với máy chủ phân tích", "Sync Case")} {caseName}</span>
                </h2>
                <button type="button" onClick={() => syncDlg.current?.close()} aria-label="Đóng" className={CLOSE}>
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="text-xs leading-relaxed text-muted">
                {L('Gửi sang mục Forensic của CDS: vụ án thành hồ sơ, mỗi thiết bị thành một nguồn. Không chọn tệp: gửi toàn bộ dữ liệu đã trích của thiết bị, chia khúc, mất mạng thì gửi tiếp.', 'Send to CDS Forensic: the case becomes a case file, each device a source. No files picked: send all extracted data of the device, chunked and resumable.')}
              </p>
              <label className="flex items-center gap-2 text-sm font-medium text-ink">
                <input
                  type="checkbox"
                  disabled={!okNames.length}
                  checked={okNames.length > 0 && okNames.every(n => syncSel.has(n))}
                  onChange={e => setSyncSel(new Set(e.target.checked ? okNames : []))}
                  className="h-4 w-4 accent-primary"
                />
                {L(`Chọn tất cả (${okNames.length} thiết bị sẵn sàng)`, `Select all (${okNames.length} ready devices)`)}
              </label>
              <fieldset className="max-h-[52vh] space-y-2 overflow-y-auto pr-1">
                <legend className="sr-only">Thiết bị trong vụ án</legend>
                {!inCase.length && <p className="text-sm text-muted">Vụ án chưa có thiết bị</p>}
                {inCase.map(c => {
                  const name = c.dev?.name ?? c.name
                  const ok = !!(c.dev?.image_name || (c.dev?.count ?? 0) > 0)
                  const s = syncs[name]
                  const expanded = syncExpand === name
                  const flist = syncFiles[name]
                  const fsel = syncFileSel[name]
                  return (
                    <div key={name} className={`rounded-lg border border-line ${ok ? '' : 'opacity-60'}`}>
                      <div className={`flex items-center gap-3 px-3 py-2 text-sm ${ok ? 'hover:bg-hover' : ''}`}>
                        <input
                          type="checkbox"
                          disabled={!ok}
                          checked={syncSel.has(name)}
                          onChange={() => toggleSync(name)}
                          className="h-4 w-4 shrink-0 accent-primary cursor-pointer disabled:cursor-not-allowed"
                        />
                        <button
                          type="button"
                          onClick={() => toggleExpandSync(name)}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                          title={L('Bấm để chọn tài liệu trong thiết bị', 'Click to select files in device')}
                        >
                          <span className="block truncate font-medium text-ink">{name}</span>
                          <span className="block truncate text-xs text-muted">
                            {c.dev?.image_name ? c.dev.image_name : (c.dev?.count ? L('Đã trích xuất (chưa đóng gói)', 'Extracted (unpackaged)') : L('Chưa đóng gói', 'Not imaged yet'))}
                            {c.dev?.count ? ` · ${c.dev.count.toLocaleString(isVi ? 'vi' : 'en')} ${L('tài liệu', 'files')}` : ''}
                            {fsel?.size ? ` (${L('lọc chọn', 'filtered')} ${fsel.size})` : (c.dev?.count ? ` (${L('gửi toàn bộ', 'send all')})` : '')}
                          </span>
                        </button>
                        {s && (() => {
                          const pct = s.status === 'sending' && s.total > 0 ? Math.min(99, Math.round((100 * s.sent) / s.total)) : null
                          const lbl = isVi ? SYNC_LABEL[s.status] : ({ pending: 'Pending', sending: 'Sending', done: 'Synced', error: 'Error', skipped: 'Skipped' }[s.status])
                          return (
                            <div className="flex shrink-0 flex-col items-end gap-1" title={s.error || ''}>
                              <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${lbl ? SYNC_CLS[s.status] : ''}`}>
                                {lbl}{pct !== null ? ` ${pct}%` : ''}
                              </span>
                              {pct !== null && (
                                <div className="h-1 w-20 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                                  <div className="h-full bg-blue-500 transition-colors duration-300" style={{ width: `${pct}%` }} />
                                </div>
                              )}
                            </div>
                          )
                        })()}
                        <button
                          type="button"
                          onClick={() => toggleExpandSync(name)}
                          aria-label={L('Chọn tài liệu', 'Select files')}
                          className="shrink-0 rounded p-1 text-muted hover:bg-white/10 hover:text-ink cursor-pointer"
                        >
                          <ChevronDown className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180 text-primary' : ''}`} />
                        </button>
                      </div>
                      {expanded && (
                        <div className="border-t border-line bg-black/20 px-3 py-2 text-xs space-y-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {([
                              ['', L('Tất cả', 'All'), c.dev?.count ?? 0],
                              ['image', L('Ảnh', 'Images'), syncFilesStats[name]?.image?.n ?? 0],
                              ['video', L('Video', 'Videos'), syncFilesStats[name]?.video?.n ?? 0],
                              ['audio', L('Âm thanh', 'Audio'), syncFilesStats[name]?.audio?.n ?? 0],
                              ['document', L('Tài liệu', 'Documents'), syncFilesStats[name]?.document?.n ?? 0],
                              ['other', L('Khác', 'Other'), syncFilesStats[name]?.other?.n ?? 0],
                            ] as [Kind | '', string, number][]).map(([k, label, cnt]) => {
                              if (k && syncFilesStats[name] && !cnt) return null
                              const active = (syncFilesKind[name] ?? '') === k
                              return (
                                <button
                                  key={k || 'all'}
                                  type="button"
                                  onClick={() => {
                                    setSyncFilesKind(m => ({ ...m, [name]: k }))
                                    loadSyncFiles(name, 1, syncFilesQ[name] ?? '', k, false)
                                  }}
                                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium cursor-pointer transition-colors ${active ? 'bg-primary text-white' : 'border border-line text-muted hover:text-ink hover:bg-white/10'}`}
                                >
                                  {label}{cnt > 0 ? ` (${cnt.toLocaleString(isVi ? 'vi' : 'en')})` : ''}
                                </button>
                              )
                            })}
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={syncFilesQ[name] ?? ''}
                              onChange={e => {
                                const q = e.target.value
                                setSyncFilesQ(m => ({ ...m, [name]: q }))
                              }}
                              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); loadSyncFiles(name, 1, syncFilesQ[name] ?? '', syncFilesKind[name] ?? '', false) } }}
                              placeholder={L('Tìm tên tài liệu để chọn lẻ (để trống nếu gửi toàn bộ)…', 'Search file name to pick specific files…')}
                              className="flex-1 rounded border border-line bg-bg px-2.5 py-1 text-xs text-ink outline-none focus:border-primary"
                            />
                            <button
                              type="button"
                              onClick={() => loadSyncFiles(name, 1, syncFilesQ[name] ?? '', syncFilesKind[name] ?? '', false)}
                              className="rounded border border-line px-2.5 py-1 text-xs text-ink hover:bg-white/10 cursor-pointer"
                            >
                              {L('Tìm', 'Search')}
                            </button>
                            {!!fsel?.size && (
                              <button
                                type="button"
                                onClick={() => setSyncFileSel(m => ({ ...m, [name]: new Set() }))}
                                className="rounded border border-line px-2 py-1 text-xs text-muted hover:text-ink cursor-pointer"
                              >
                                {L('Bỏ lọc (gửi hết)', 'Clear filter')}
                              </button>
                            )}
                          </div>
                          {syncFilesBusy === name && !flist?.length ? (
                            <p className="py-2 text-center text-muted">{L('Đang tải danh sách tài liệu…', 'Loading files…')}</p>
                          ) : !flist?.length ? (
                            <p className="py-2 text-center text-muted">{L('Không tìm thấy tài liệu nào.', 'No files found.')}</p>
                          ) : (
                            <div className="space-y-1">
                              <div className="flex items-center justify-between gap-2 pb-1 border-b border-line/60">
                                <label className="flex items-center gap-2 font-medium text-ink cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={flist.length > 0 && flist.every(f => fsel?.has(f.id))}
                                    onChange={e => toggleAllSyncFiles(name, e.target.checked)}
                                    className="h-3.5 w-3.5 accent-primary"
                                  />
                                  <span>
                                    {L('Chọn danh sách đang hiện', 'Select loaded')} ({flist.length} / {(syncFilesTotal[name] ?? flist.length).toLocaleString(isVi ? 'vi' : 'en')})
                                  </span>
                                </label>
                                <span className="text-xs text-muted">
                                  {fsel?.size ? L(`Chỉ gửi ${fsel.size} tệp đã chọn`, `Sending ${fsel.size} selected`) : L('Mặc định: gửi toàn bộ', 'Default: send all')}
                                </span>
                              </div>
                              <div className="max-h-64 space-y-1 overflow-y-auto pt-1 pr-1">
                                {flist.map(f => (
                                  <div key={f.id} className="flex items-center gap-2 rounded px-1.5 py-1 hover:bg-white/5">
                                    <label className="flex min-w-0 flex-1 items-center gap-2 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={!!fsel?.has(f.id)}
                                        onChange={() => toggleSyncFile(name, f.id)}
                                        className="h-3.5 w-3.5 shrink-0 accent-primary"
                                      />
                                      <span className="min-w-0 flex-1 truncate text-ink" title={f.name}>{f.name}</span>
                                    </label>
                                    <span className="shrink-0 font-mono tabular-nums text-xs text-muted">{fmtSize(f.size)}</span>
                                    <button
                                      type="button"
                                      onClick={() => openSyncPreview(name, f)}
                                      title={L('Xem nội dung trước khi gửi', 'Preview content')}
                                      aria-label={L('Xem nội dung', 'Preview')}
                                      className="shrink-0 rounded p-1 text-muted hover:bg-white/10 hover:text-sky-300 cursor-pointer"
                                    >
                                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                              {(syncFilesTotal[name] ?? 0) > flist.length && (
                                <div className="pt-1 text-center">
                                  <button
                                    type="button"
                                    disabled={syncFilesBusy === name}
                                    onClick={() => loadSyncFiles(name, (syncFilesPage[name] ?? 1) + 1, syncFilesQ[name] ?? '', syncFilesKind[name] ?? '', true)}
                                    className="rounded border border-line px-3 py-1 text-xs text-ink hover:bg-white/10 cursor-pointer disabled:opacity-50"
                                  >
                                    {syncFilesBusy === name ? L('Đang tải…', 'Loading…') : L(`Tải thêm (${(syncFilesTotal[name] - flist.length).toLocaleString('vi')} còn lại)`, `Load more (${syncFilesTotal[name] - flist.length} left)`)}
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </fieldset>
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Trên CDS chỉ thành viên của hồ sơ mới xem được. Tệp đã gửi mà không thay đổi thì không gửi lại.
              </p>
              {syncMsg && <p role="status" className="text-xs font-medium text-ink">{syncMsg}</p>}
              <div className="flex justify-end gap-2 border-t border-line pt-2">
                <button type="button" onClick={() => syncDlg.current?.close()} className={BTN2}>
                  Đóng
                </button>
                <button type="button" disabled={!syncSel.size || syncBusy} onClick={doSync} className={BTN}>
                  <RefreshCw className={`h-4 w-4 ${syncBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
                  {syncBusy ? 'Đang xử lý…' : `Đồng bộ (${syncSel.size})`}
                </button>
              </div>
            </div>
          )
        })()}
      </dialog>
      {/* Xem nhanh nội dung tệp trước khi đồng bộ */}
      <dialog ref={previewDlg} onClick={closeOnBackdrop} className={`${DLG} w-[min(52rem,calc(100vw-2rem))] max-h-[88vh]`}>
        {previewFile && (
          <div className="flex flex-col gap-3 p-5">
            <div className="flex items-start justify-between gap-3 border-b border-line pb-3">
              <div className="min-w-0 flex-1">
                <h3 className="truncate font-display text-base font-semibold text-navy" title={previewFile.name}>{previewFile.name}</h3>
                <p className="truncate text-xs text-muted" title={previewFile.path}>{fmtSize(previewFile.size)} · {previewFile.path}</p>
              </div>
              <button type="button" onClick={() => previewDlg.current?.close()} aria-label={L('Đóng', 'Close')} className={CLOSE}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-[60vh] overflow-y-auto">
              {previewFile.kind === 'image' ? (
                <div className="space-y-2 text-center">
                  <img src={previewFile.file_url} alt={previewFile.name} className="mx-auto max-h-[55vh] rounded-lg object-contain" />
                  {(previewFile.caption || previewFile.ocr_text) && (
                    <p className="text-left text-xs text-muted whitespace-pre-wrap">{previewFile.caption || previewFile.ocr_text}</p>
                  )}
                </div>
              ) : previewFile.kind === 'video' ? (
                <video src={previewFile.file_url} controls className="max-h-[55vh] w-full rounded-lg bg-black" />
              ) : previewFile.kind === 'audio' ? (
                <audio src={previewFile.file_url} controls className="w-full" />
              ) : previewBusy ? (
                <p className="py-8 text-center text-sm text-muted">{L('Đang tải nội dung…', 'Loading content…')}</p>
              ) : (previewFile.text_content || previewFile.ocr_text) ? (
                <pre className="whitespace-pre-wrap break-words rounded-lg border border-line bg-black/30 p-3 font-mono text-xs leading-relaxed text-ink">
                  {previewFile.text_content || previewFile.ocr_text}
                </pre>
              ) : (
                <div className="py-6 text-center space-y-2">
                  <p className="text-sm text-muted">{L('Tệp không có nội dung văn bản xem trước.', 'No text preview available.')}</p>
                  <a href={previewFile.file_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs font-medium text-primary hover:bg-white/5">
                    {L('Mở tệp gốc', 'Open raw file')}
                  </a>
                </div>
              )}
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
              {previewFile._dev ? (
                <button
                  type="button"
                  onClick={() => toggleSyncFile(previewFile._dev!, previewFile.id)}
                  className={BTN2}
                >
                  {syncFileSel[previewFile._dev]?.has(previewFile.id)
                    ? L('Bỏ chọn tệp này', 'Unselect file')
                    : L('Chọn gửi tệp này', 'Select this file')}
                </button>
              ) : <span />}
              <button type="button" onClick={() => previewDlg.current?.close()} className={BTN}>
                {L('Đóng', 'Close')}
              </button>
            </div>
          </div>
        )}
      </dialog>

      {/* Dialog sửa tên thiết bị */}
      <dialog ref={renameDlg} onClick={e => e.target === renameDlg.current && renameDlg.current.close()} className={DLG}>
        <form onSubmit={submitRename} className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-display text-base font-semibold text-navy">
              <Pencil className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>{L('Đổi tên thiết bị', 'Rename Device')}</span>
            </h2>
            <button type="button" onClick={() => renameDlg.current?.close()} aria-label={L('Đóng', 'Close')} className={CLOSE}><X className="h-4 w-4" /></button>
          </div>
          {!renameConfirm ? (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-muted">{L('Tên thiết bị mới', 'New device name')}</label>
              <input
                type="text"
                value={renameVal}
                onChange={e => { setRenameVal(e.target.value); setRenameErr('') }}
                className={FIELD}
                autoFocus
              />
              {renameErr && <p className="mt-1.5 text-xs text-danger">{renameErr}</p>}
            </div>
          ) : (
            <div className="rounded-lg border border-sky-400/35 bg-sky-500/10 p-3 text-sm text-ink leading-relaxed">
              {L('Xác nhận đổi tên thiết bị', 'Confirm renaming device')} <strong className="text-white">{renamingDev}</strong> {L('thành', 'to')} <strong className="text-[#0284c7]">{renameVal.trim()}</strong>?
              {renameErr && <p className="mt-1.5 text-xs text-danger">{renameErr}</p>}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-1">
            {renameConfirm ? (
              <button type="button" onClick={() => { setRenameConfirm(false); setRenameErr('') }} className={BTN2}>{L('Quay lại', 'Back')}</button>
            ) : (
              <button type="button" onClick={() => renameDlg.current?.close()} className={BTN2}>{L('Hủy', 'Cancel')}</button>
            )}
            <button type="submit" disabled={renameBusy} className={BTN}>
              {renameBusy ? L('Đang lưu…', 'Saving…') : renameConfirm ? L('Xác nhận đổi tên', 'Confirm Rename') : L('Tiếp tục', 'Continue')}
            </button>
          </div>
        </form>
      </dialog>

      {/* Dialog xác nhận xoá thiết bị */}
      <dialog ref={delDlg} onClick={e => !delBusy && e.target === delDlg.current && delDlg.current.close()} className={DLG}>
        <div className="p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-line pb-3">
            <h2 className="flex items-center gap-2 font-display text-base font-semibold text-rose-500">
              <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{L('Xoá thiết bị', 'Delete Device')}</span>
            </h2>
            <button type="button" disabled={delBusy} onClick={() => delDlg.current?.close()} aria-label={L('Đóng', 'Close')} className={CLOSE}><X className="h-4 w-4" /></button>
          </div>
          <div className="space-y-3">
            <p className="text-sm text-ink leading-relaxed">
              {L('Xoá thiết bị', 'Delete device')}{' '}
              <span className="inline-block rounded bg-hover px-1.5 py-0.5 font-semibold text-navy">{deletingDev}</span>{' '}
              {L('khỏi vụ án', 'from case')}{' '}
              <span className="font-semibold text-navy">{caseName}</span>?
            </p>
            <div className="flex items-start gap-2.5 rounded-lg border border-rose-500/25 bg-rose-500/10 p-3 text-xs leading-relaxed text-ink">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" aria-hidden="true" />
              <span>{L('Xoá vĩnh viễn dữ liệu và tệp đóng gói của thiết bị này.', 'Permanently delete data and packages for this device.')}</span>
            </div>
            {delErr && (
              <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-500">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{delErr}</span>
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2 border-t border-line pt-3">
            <button type="button" disabled={delBusy} onClick={() => delDlg.current?.close()} className={BTN2}>{L('Hủy', 'Cancel')}</button>
            <button type="button" disabled={delBusy} onClick={confirmDelete} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-rose-600 px-4 text-sm font-medium text-white transition-colors hover:bg-rose-500 cursor-pointer disabled:opacity-50">
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              <span>{delBusy ? L('Đang xoá…', 'Deleting…') : L('Xoá vĩnh viễn', 'Delete permanently')}</span>
            </button>
          </div>
        </div>
      </dialog>

      {/* Nhật ký vụ án (Audit log) */}
      <dialog ref={auditDlg} onClick={e => e.target === auditDlg.current && auditDlg.current.close()} className={`${DLG} w-[min(42rem,calc(100vw-2rem))]`}>
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <h2 className="flex items-center gap-2 font-display text-base font-semibold text-navy">
            <History className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>{L('Nhật ký vụ án', 'Case Log')}{auditOnlyCase && caseName ? ` · ${caseName}` : ''}</span>
          </h2>
          <div className="flex items-center gap-2">
            {caseName && (
              <button
                type="button"
                onClick={() => setAuditOnlyCase(!auditOnlyCase)}
                className="rounded border border-line px-2 py-1 text-xs text-ink hover:bg-hover cursor-pointer"
              >
                {auditOnlyCase ? L('Vụ này', 'This case') : L('Tất cả', 'All cases')}
              </button>
            )}
            <button
              type="button"
              onClick={loadAudit}
              disabled={auditBusy}
              title={L('Làm mới', 'Refresh')}
              className="rounded border border-line p-1.5 text-ink hover:bg-hover cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${auditBusy ? 'animate-spin' : ''}`} />
            </button>
            <button type="button" onClick={() => auditDlg.current?.close()} aria-label={L('Đóng', 'Close')} className={CLOSE}><X className="h-4 w-4" /></button>
          </div>
        </div>
        <div className="max-h-[65vh] overflow-y-auto p-4">
          {(() => {
            const list = auditOnlyCase && caseName
              ? auditItems.filter(a => !a.target || a.target === caseName || a.target.startsWith(`${caseName}/`) || a.target.includes(caseName))
              : auditItems
            if (auditBusy && !list.length) return <p className="py-8 text-center text-sm text-muted">{L('Đang tải nhật ký…', 'Loading log…')}</p>
            if (!list.length) return <p className="py-8 text-center text-sm text-muted">{L('Chưa có nhật ký hoạt động nào.', 'No activity recorded yet.')}</p>
            const actLabel = (a: string) => (isVi ? ({
              'case.create': 'Tạo vụ án',
              'case.rename': 'Đổi tên vụ án',
              'case.delete': 'Xoá vụ án',
              'device.create': 'Thêm thiết bị',
              'device.delete': 'Xoá thiết bị',
              'device.rename': 'Đổi tên thiết bị',
              'device.image': 'Đóng gói dữ liệu',
              'device.extract': 'Trích xuất',
              'pull.start': 'Thu thập ADB',
              'package.create': 'Đóng gói chứng cứ',
              'sync.queue': 'Xếp hàng đồng bộ',
              'sync.send': 'Đã gửi đồng bộ',
              'phone.connect': 'Cắm thiết bị',
              'phone.disconnect': 'Rút thiết bị',
              'file.delete': 'Xoá tệp',
            }[a] ?? a) : a)
            const detailLabel = (d: string) => (isVi ? ({
              'hdd': 'Thẻ nhớ / USB',
              'phone': 'Điện thoại',
              'usb': 'USB',
            }[d] ?? d) : d)
            return (
              <ul className="divide-y divide-line text-xs">
                {list.map(a => (
                  <li key={a.id} className="flex items-start justify-between gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-primary-soft px-1.5 py-0.5 font-mono text-xs font-semibold text-primary">
                          {actLabel(a.action)}
                        </span>
                        {a.target && <span className="truncate font-medium text-ink">{a.target}</span>}
                      </div>
                      {a.detail && <p className="mt-0.5 truncate text-xs text-muted">{detailLabel(a.detail)}</p>}
                    </div>
                    <span className="shrink-0 font-mono tabular-nums text-xs text-muted">{formatDateTime(a.created_at)}</span>
                  </li>
                ))}
              </ul>
            )
          })()}
        </div>
      </dialog>

      {caseViews}

    </div>
  )
}
