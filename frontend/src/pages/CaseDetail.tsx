import { hint } from '../components/hint'
import { FileInput as AcquireIcon } from 'lucide-react'
import { Tablet, Laptop, HardDrive as DiskIcon, Usb as UsbIcon, Camera as CameraIcon, Film as MediaIcon, Box as UnknownIcon, CardSim as CardIcon } from 'lucide-react'
import { BrandArt, brandOf } from '../features/forensic/brandArt'
import { ErrorToast } from '../components/ErrorToast'
import { ForensicLoader } from '../components/ForensicLoader'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  Archive,
  Bookmark,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  RefreshCw,
  Repeat,
  Rows3,
  Play,
  Download,
  FileText,
  FolderOpen,
  Film,
  Headphones,
  Link2,
  MapPin,
  Search,
  Smile,
  HardDrive,
  Image as ImageIcon,
  Layers,
  MessageCircle,
  MessageSquare,
  Network,
  PhoneCall,
  QrCode,
  ShieldCheck,
  Smartphone,
  Tag,
  Upload,
  User,
  Users,
  X,
  Plus,
  Trash2,
  History } from 'lucide-react'
import { Seal } from '../components/Seal'
import { api, fmtSize, isAbortError } from '../api'
import type { AuditEntry, Device, DeviceType, FileItem, FilesPage, Graph, PackageItem, TelegramQrStatus } from '../api'
import { graphHtml } from '../graphHtml'
import { askConfirm } from '../components/ConfirmDialog'
import { useI18n } from '../i18n'
import { useNotify } from '../notify'
import { DeviceThumb } from '../components/DeviceThumb'
import { AppCountGrid } from '../components/AppCountGrid'
import { AppFileList } from '../components/AppFileList'
import { FilePreview } from '../components/FilePreview'
import { CaseShell } from '../components/CaseRail'

const VIS = '/vendor/vis-network.min.js'
const VIEWS = ['column', 'grid', 'conversation'] as const
const VIEW_LABEL = { column: 'Column view', grid: 'Grid view', conversation: 'Conversation view' } as const

export interface ArtifactItem {
  id: string
  category: 'chat' | 'call' | 'contact' | 'media' | 'document' | 'other' | 'network' | 'health' | 'activity' | 'account' | 'system_rec' | 'browser' | 'share' | 'recovered_rec'
  subCategory: string
  chatId: string
  profileName: string
  author: string
  recipient: string
  displayName: string
  timestamp: string
  content: string
  raw?: FileItem
  metadata: Record<string, string | number | null | undefined>
  threadId?: string
  threadMessages?: {
    id: string
    author: string
    timestamp: string
    text: string
    isOutgoing?: boolean
  }[]
}

const DEVICE_LABELS: Record<DeviceType, string> = {
  laptop: 'Laptop / PC',
  hdd: 'HDD / USB drive',
  phone: 'Phone',
  camera: 'Camera DVR',
  video: 'Video / Audio',
  other: 'Other',
}

// Product references from https://fdn2.gsmarena.com/vv/bigpic/ (same filenames).
function modelPhoto(d: Device) {
  if (d.type !== 'phone' && d.type !== 'other') return
  const model = [d.info?.model, d.info?.name, d.name].filter(Boolean).join(' ').replace(/_/g, ' ')
  if (/\bSM-X133\b|\bGalaxy Tab A11\b(?!\s*(?:\+|plus))/i.test(model)) return 'samsung-galaxy-tab-a11'
  if (/\bRMX1919\b|\brealme 5\b(?!\s*(?:pro|i\b|s\b))/i.test(model)) return 'realme-5'
  if (/\biPhone 7\b(?!\s*(?:\+|plus))|\biPhone9,[13]\b/i.test(model)) return 'apple-iphone-7r4'
}

function deviceAppearance(d: Device) {
  const info = d.info as (Device['info'] & { brand?: string; manufacturer?: string }) | undefined
  const text = [info?.brand, info?.manufacturer, info?.name, info?.model, d.name].filter(Boolean).join(' ')
  const ios = /iphone|ipad|ios/i.test(text + ' ' + info?.os)
  const mobile = d.type === 'phone' || d.type === 'other'
  const tablet = mobile && /\b(ipad|tablet|galaxy[ _-]*tab|sm-[tx]\d{3}|xiaomi pad|redmi pad|matepad|oneplus pad)/i.test(text)
  const storage = d.type === 'hdd' || d.type === 'other'
  const usb = storage && /\busb\b/i.test(text.replaceAll('_', ' '))
  const sd = storage && /\b(micro[ -]?)?sd( card)?\b/i.test(text.replaceAll('_', ' '))
  const Icon = tablet ? Tablet : sd ? CardIcon : usb ? UsbIcon :
    ({ phone: Smartphone, laptop: Laptop, hdd: DiskIcon, camera: CameraIcon, video: MediaIcon, other: UnknownIcon })[d.type] || UnknownIcon
  return { Icon, text, ios, brand: brandOf(text), label: tablet ? 'Tablet' : sd ? 'SD Card' : usb ? 'USB' : DEVICE_LABELS[d.type] || d.type }
}

// Loại tệp kiểu màn Lưu trữ Samsung. Màu theo thứ tự cố định (bảng màu đã kiểm mù màu), "Khác" màu trung tính.
const STORE = [
  { key: 'chat', label: 'Tin nhắn', en: 'Messages', color: '#38bdf8' },
  { key: 'image', label: 'Hình ảnh', en: 'Images', color: '#60a5fa' },
  { key: 'video', label: 'Video', en: 'Videos', color: '#fb923c' },
  { key: 'audio', label: 'Âm thanh', en: 'Audio', color: '#2dd4bf' },
  { key: 'document', label: 'Tài liệu', en: 'Documents', color: '#facc15' },
  { key: 'archive', label: 'Tệp nén', en: 'Archives', color: '#f472b6' },
  { key: 'apk', label: 'Tệp cài đặt', en: 'Installers', color: '#4ade80' },
  { key: 'appdata', label: 'Dữ liệu ứng dụng', en: 'App Data', color: '#a78bfa' },
  { key: 'system', label: 'Hệ thống', en: 'System', color: '#f87171' },
  { key: 'other', label: 'Khác', en: 'Other', color: '#94a3b8' },
] as const
type StoreKey = (typeof STORE)[number]['key']
// Tệp của app đồng bộ cloud trên máy (Mi Cloud, iCloud Drive, Google Drive/Photos, Dropbox, OneDrive). Khớp _CLOUD_SQL ở main.py
const CLOUD_RE = /cloud|dropbox|onedrive|skydrive|mobile documents|com\.google\.android\.apps\.(docs|photos)/i
const ARCHIVE = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz'])
const APPDATA = new Set(['sqlite', 'sqlite3', 'db', 'plist', 'json', 'xml'])
// Thứ tự quy tắc: dữ liệu hệ thống (AndroidQF) > apk > tệp nén > dữ liệu ứng dụng > loại gốc của indexer
// Loại tin trong khung chat (nhãn do main._zalo_export ghi đầu nội dung)
const MSG_KINDS: [string, string][] = [['', 'Tất cả'], ['text', 'Chữ'], ['[Ảnh]', 'Ảnh'], ['[Video]', 'Video'], ['[Tin nhắn thoại]', 'Thoại'],
  ['[Tệp]', 'Tệp'], ['[Liên kết]', 'Liên kết'], ['[Vị trí]', 'Vị trí'], ['[Sticker]', 'Sticker'], ['[Danh thiếp]', 'Danh thiếp']]
const msgKindOf = (t: string) => MSG_KINDS.find(([k]) => k && k !== 'text' && t.startsWith(k))?.[0] ?? (t.startsWith('[') ? 'other' : 'text')
// Avatar chữ cái + màu cố định theo tên (khung chat kiểu Zalo)
const initials = (n: string) => (n.replace(/^(ID|Nhóm)\s+/, '').trim().split(/\s+/).slice(-2).map((w) => w[0]).join('') || '?').toUpperCase()
const avatarColor = (n: string) => `hsl(${[...n].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)} 55% 45%)`
const storeOf = (f: FileItem): StoreKey => {
  const ext = f.ext.toLowerCase().replace(/^\./, '')
  if (f.path.includes('/_chat/')) return 'chat'
  if (f.path.includes('/_aqf/') || f.name === 'sim.txt') return 'system'
  if (ext === 'apk') return 'apk'
  if (ARCHIVE.has(ext)) return 'archive'
  if (APPDATA.has(ext)) return 'appdata'
  return f.kind
}

// Nhóm đối tượng kiểu app Ảnh iPhone. Server phân nhóm (OBJ_KW trong app/main.py), đếm và lọc trên toàn bộ ảnh/video của vụ án.
const OBJ: { key: string; label: string }[] = [
  { key: 'person', label: 'Người' },
  { key: 'vehicle', label: 'Phương tiện' },
  { key: 'qr', label: 'Mã QR' },
  { key: 'paper', label: 'Giấy tờ' },
  { key: 'money', label: 'Tiền & giao dịch' },
  { key: 'screen', label: 'Màn hình ứng dụng' },
  { key: 'gps', label: 'Có vị trí' },
  { key: 'text', label: 'Có chữ' },
  { key: 'other', label: 'Khác' },
]

const fileMeta = (f: FileItem) => ({
  'File name': f.name,
  'Seized device': f.device || 'Unassigned device',
  'Size': fmtSize(f.size),
  'Modified time': f.mtime.replace('T', ' '),
  'SHA-256 hash': f.sha256,
  'Original path': f.path,
  'AI description': f.caption || null,
  'OCR text': f.ocr_text || null,
})

function HighlightText({ text, query }: { text?: string | null; query: string }) {
  const s = text || '-'
  const q = query.trim()
  if (!q || s === '-') return <>{s}</>
  const idx = s.toLowerCase().indexOf(q.toLowerCase())
  if (idx === -1) return <>{s}</>
  return (
    <>
      {s.slice(0, idx)}
      <mark className="rounded bg-[#0284c7]/30 px-0.5 text-inherit">{s.slice(idx, idx + q.length)}</mark>
      {s.slice(idx + q.length)}
    </>
  )
}

function parseTsParts(ts?: string): { key: string; y: number; mo: number; sort: string } {
  const t = (ts || '').trim()
  let m = /^(\d{4})[-:/](\d{2})(?:[-:/](\d{2}))?(.*)$/.exec(t)
  if (m) {
    const y = Number(m[1]), mo = Number(m[2])
    if (y >= 1970 && y <= 2100 && mo >= 1 && mo <= 12) {
      return { key: `${m[1]}-${m[2]}`, y, mo, sort: `${m[1]}-${m[2]}-${m[3] || '00'}${m[4] || ''}` }
    }
  }
  m = /^(\d{2})\/(\d{2})\/(\d{4})(.*)$/.exec(t)
  if (m) {
    const y = Number(m[3]), mo = Number(m[2])
    if (y >= 1970 && y <= 2100 && mo >= 1 && mo <= 12) {
      return { key: `${m[3]}-${m[2]}`, y, mo, sort: `${m[3]}-${m[2]}-${m[1]}${m[4] || ''}` }
    }
  }
  return { key: 'unknown', y: 0, mo: 0, sort: '' }
}

export default function CaseDetail() {
  const {name} = useParams()
  const [params] = useSearchParams()
  return <EvidenceWorkspace key={JSON.stringify([name,params.get('device')])} />
}
function EvidenceWorkspace() {
  const name = useParams().name ?? ''
  const [sp] = useSearchParams()
  const rawDeviceParam = sp.get('device') ?? ''

  // Dữ liệu vụ án
  const [devs, setDevs] = useState<{ items: Device[]; unassigned: number } | null>(() => api.peekDevices(name) ?? null)
  const [subjects, setSubjects] = useState<{ id: number; name: string; role?: string | null }[]>(() => api.peekSubjects(name)?.subjects ?? [])
  const [treeQ, setTreeQ] = useState('')
  const [treeClosed, setTreeClosed] = useState<Record<string, boolean>>({})
  const activeDevice = useMemo(() => {
    if (!rawDeviceParam) return ''
    if (/^\d+$/.test(rawDeviceParam)) return devs?.items.find((d) => String(d.id) === rawDeviceParam)?.name ?? ''
    return rawDeviceParam
  }, [rawDeviceParam, devs])
  // số đếm icon ứng dụng = đúng số trên thẻ thiết bị (cộng mọi máy khi xem cả vụ)
  const appCounts = useMemo(() => {
    const out: Record<string, number> = {}
    for (const d of devs?.items ?? []) {
      if (activeDevice && d.name !== activeDevice) continue
      for (const [k, v] of Object.entries(d.app_counts ?? {})) out[k] = (out[k] ?? 0) + v
    }
    return out
  }, [devs, activeDevice])
  const [appLabel, setAppLabel] = useState('')
  const _initSig = devs ? devs.items.map((x) => `${x.name}:${x.count}:${x.size ?? 0}`).join('|') : ''
  const _initFiles = _initSig && (!rawDeviceParam || activeDevice) ? api.peekFiles(name, 2000, activeDevice || undefined, _initSig) : undefined
  const [files, setFiles] = useState<FileItem[]>(() => _initFiles?.items ?? [])
  const [fileTotal, setFileTotal] = useState(() => _initFiles?.total ?? 0)
  const [loading, setLoading] = useState(() => !_initFiles)
  const [err, setErr] = useState('')

  // Danh sách vụ án để chọn đổi dự án (app giờ chỉ có 1 trang Magnet).
  const [caseList, setCaseList] = useState<{ name: string }[]>([])
  const navigate = useNavigate()
  const similarButton = (file?: FileItem | null) => file?.kind === 'image' && (
    <button type="button" className="my-2 flex items-center justify-center gap-2 rounded bg-[#16396e] px-3 py-2 text-xs font-semibold text-white hover:bg-[#244e8b]"
      onClick={e => {
        e.stopPropagation()
        navigate(`/cases/${encodeURIComponent(name)}/search`, { state: { evidenceCase: name, sample: file.file_url, thumb: file.thumb_url } })
      }}>
      <Search size={15}/>{L('Tìm ảnh tương tự','Find similar images')}
    </button>
  )
  const { lang, t, theme } = useI18n()
  const isVi = lang === 'vi'
  const L = (vi: string, en: string) => (isVi ? vi : en)
  useEffect(() => {
    api.cases().then((cs) => setCaseList(cs)).catch(() => {})
  }, [])

  // State bộ lọc và chế độ xem Magnet AXIOM
  const [selectedCategory, setSelectedCategory] = useState<string>(sp.get('category') === 'devinfo' ? 'devinfo' : 'all')
  const [selectedSubCategory, setSelectedSubCategory] = useState<string>('all')
  const [originFilter, setOriginFilter] = useState<'all' | 'extracted' | 'recovered'>('all')
  const recoverySourceLabel = (a: { raw?: { path?: string } }) => {
    const p = (a.raw?.path || '').toLowerCase()
    if (p.includes('/_recovered_ott_cache/') || p.includes('/_records/cache_app_ott')) return L('Cache app OTT', 'OTT Cache')
    if (p.includes('/_records/khoi_phuc_sqlite_deleted') || p.includes('/_records/sqlite_deleted')) return 'SQLite Deleted'
    if (p.includes('/$recycle.bin/') || p.includes('/.trash/') || p.includes('/.trashes/')) return L('Thùng rác PC', 'PC Trash')
    if (p.includes('/.trashed-') || p.includes('/_recovered_trash/') || p.includes('/_records/thung_rac') || p.includes('/.thumbnails/')) return L('Thùng rác thiết bị', 'Device Trash')
    if (/\/offset_[0-9a-f]{16}\./.test(p)) return L('Carving chữ ký', 'File Carving')
    return ''
  }
  const isRecoveredArtifact = (a: { category?: string; raw?: { path?: string; tags?: unknown; is_recovered?: boolean } }) => {
    if (a.category === 'recovered_rec') return true
    if (a.raw?.is_recovered) return true
    const p = (a.raw?.path || '').toLowerCase()
    const tg = a.raw?.tags
    const hasTr = Array.isArray(tg) ? (tg as string[]).includes('trashed') : typeof tg === 'string' && tg.includes('trashed')
    return hasTr || /(\/_recovered_trash\/|\/_recovered_ott_cache\/|\/_records\/thung_rac|\/_records\/cache_app_ott|\/_records\/sqlite_deleted|\/\.trashed-|\/\.trash\/|\/\$recycle\.bin\/|\/\.thumbnails\/|\/offset_[0-9a-f]{16}\.)/.test(p)
  }
  const [searchQuery, setSearchQuery] = useState('')
  const [activeSearch, setActiveSearch] = useState('')
  // Bộ lọc nâng cao: khoảng ngày, người vật, chỉ hiện bản ghi có QR
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const timeFrom: string = '', timeTo: string = ''  // time-of-day inputs removed from the filter bar
  const [locationFilter, setLocationFilter] = useState('')
  const [onlyHasGps, setOnlyHasGps] = useState(false)
  const [obj, setObj] = useState('all')
  // Trang tệp lấy từ server khi lọc theo loại tệp/đối tượng (nạp dần 200 tệp/lần)
  const [srv, setSrv] = useState<FilesPage | null>(null)
  const [srvBusy, setSrvBusy] = useState(false)
  const [selectedArtifactId, setSelectedArtifactId] = useState<string | null>(null)
  // Tệp đang xem trước ở cột phải (bấm từ danh sách tệp của ứng dụng)
  const [appFile, setAppFile] = useState<FileItem | null>(null)
  // Đổi danh mục/thiết bị hoặc chọn bản ghi khác thì đóng khung xem tệp
  useEffect(() => { setAppFile(null) }, [selectedCategory, activeDevice, selectedArtifactId])
  const [viewMode, setViewMode] = useState<'column' | 'conversation' | 'grid'>('column')
  const [callSort, setCallSort] = useState<'desc' | 'asc'>('desc')
  const [contextAt, setContextAt] = useState<{x:number;y:number} | null>(null)
  useEffect(() => {
    const close = () => setContextAt(null)
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && !document.querySelector('dialog[open]')) {
        const field = document.querySelector<HTMLInputElement>('[data-evidence-search]')
        if (field) { e.preventDefault(); field.focus(); field.select() }
      }
    }
    document.addEventListener('keydown', key)
    document.addEventListener('click', close)
    document.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('keydown', key)
      document.removeEventListener('click', close)
      document.removeEventListener('scroll', close, true)
    }
  }, [])
  const [lightbox, setLightbox] = useState(false)
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null)
  const [showTagsDrawer, setShowTagsDrawer] = useState(false)
  // Độ rộng cột phải: kéo thanh chia để chỉnh, lưu lại cho lần mở sau
  const [rightW, setRightW] = useState<number>(() => {
    const v = Number(localStorage.getItem('mf.rightW.v2'))
    return v >= 260 ? v : Math.max(280, Math.round(window.innerWidth * 0.26))
  })
  const clampRight = (w: number) => Math.min(Math.max(w, 260), Math.max(320, window.innerWidth * 0.75))
  const saveRightW = (w: number) => {
    const v = Math.round(clampRight(w))
    setRightW(v)
    try { localStorage.setItem('mf.rightW.v2', String(v)) } catch { /* ignore */ }
  }
  const startRightDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const box = { x: e.clientX, w: rightW, last: rightW }
    const move = (ev: globalThis.PointerEvent) => {
      const next = clampRight(box.w - (ev.clientX - box.x))
      box.last = next
      setRightW(next)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.style.cursor = ''
      try { localStorage.setItem('mf.rightW.v2', String(Math.round(box.last))) } catch { /* ignore */ }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    document.body.style.cursor = 'col-resize'
  }

  // Tags & Ghi chú nghiệp vụ
  const [itemTags, setItemTags] = useState<Record<string, string[]>>({
    default: ['Quan trọng', 'Ma túy'],
  })
  const [itemNotes, setItemNotes] = useState<Record<string, string>>({
    default: 'Chứng cứ liên lạc điều phối vận chuyển.',
  })
  const [newTagInput, setNewTagInput] = useState('')
  const [currentNoteInput, setCurrentNoteInput] = useState('')

  // Modals tác vụ
  const [openCollectModal, setOpenCollectModal] = useState(false)
  const [openUploadModal, setOpenUploadModal] = useState(false)
  const { notify } = useNotify()
  const showToast = notify
  const [openPackageModal, setOpenPackageModal] = useState(false)
  const [openDeviceMgrModal, setOpenDeviceMgrModal] = useState(false)
  const [openTgQrModal, setOpenTgQrModal] = useState(false)
  const [tgQrState, setTgQrState] = useState<TelegramQrStatus | null>(null)
  const [tgQrDevice, setTgQrDevice] = useState('')
  const [tgApiId, setTgApiId] = useState(() => localStorage.getItem('tg_api_id') || '')
  const [tgApiHash, setTgApiHash] = useState(() => localStorage.getItem('tg_api_hash') || '')
  const [tgPw, setTgPw] = useState('')
  const [tgBusy, setTgBusy] = useState(false)
  const [tgErr, setTgErr] = useState<string | null>(null)

  useEffect(() => {
    if (!openTgQrModal) return
    if (!tgQrDevice) {
      const def = activeDevice || devs?.items[0]?.name || ''
      if (def) setTgQrDevice(def)
    }
    let alive = true
    const poll = async () => {
      try {
        const st = await api.telegramQrStatus()
        if (!alive) return
        setTgQrState(st)
        if (st.phase === 'done' && st.done) {
          loadData()
        }
      } catch { /* ignore */ }
    }
    poll()
    const iv = setInterval(poll, 1200)
    return () => { alive = false; clearInterval(iv) }
  }, [openTgQrModal, activeDevice, devs?.items])

  const startTgQr = async () => {
    const targetDev = tgQrDevice || activeDevice || devs?.items[0]?.name || ''
    if (!name || !targetDev) {
      setTgErr('Chưa chọn thiết bị để lưu dữ liệu Telegram')
      return
    }
    setTgBusy(true)
    setTgErr(null)
    if (tgApiId.trim()) localStorage.setItem('tg_api_id', tgApiId.trim())
    if (tgApiHash.trim()) localStorage.setItem('tg_api_hash', tgApiHash.trim())
    try {
      const st = await api.telegramQrStart(
        name,
        targetDev,
        tgApiId.trim() ? Number(tgApiId.trim()) : undefined,
        tgApiHash.trim() || undefined,
      )
      setTgQrState(st)
    } catch (e: any) {
      setTgErr(e?.message || 'Không thể khởi tạo Telegram QR')
    } finally {
      setTgBusy(false)
    }
  }

  const submitTgPw = async (e: FormEvent) => {
    e.preventDefault()
    if (!tgPw.trim()) return
    setTgBusy(true)
    try {
      const st = await api.telegramQrPassword(tgPw)
      setTgQrState(st)
      setTgPw('')
    } catch (err: any) {
      setTgErr(err?.message || 'Lỗi gửi mật khẩu 2FA')
    } finally {
      setTgBusy(false)
    }
  }
  const [openAuditModal, setOpenAuditModal] = useState(false)
  const [auditItems, setAuditItems] = useState<AuditEntry[]>([])
  const [auditBusy, setAuditBusy] = useState(false)
  const loadAudit = () => {
    setAuditBusy(true)
    api.audit(100).then(setAuditItems).catch(() => setAuditItems([])).finally(() => setAuditBusy(false))
  }
  const [openGraphModal, setOpenGraphModal] = useState(false)
  const [openCaseMgrModal, setOpenCaseMgrModal] = useState(false)

  // Nạp dữ liệu vụ án từ Backend API (có cache RAM/IndexedDB theo chữ ký thiết bị + hiển thị ngay trang đầu)
  const loadData = async () => {
    try {
      if (files.length === 0) setLoading(true)
      const [d, subRes] = await Promise.all([api.devices(name), api.subjects(name).catch(() => null)])
      setDevs(d)
      if (subRes?.subjects) setSubjects(subRes.subjects)
      const devName = rawDeviceParam
        ? (/^\d+$/.test(rawDeviceParam) ? (d.items.find((x) => String(x.id) === rawDeviceParam)?.name ?? '') : rawDeviceParam)
        : ''
      if (rawDeviceParam && !devName) {
        setFiles([])
        setFileTotal(0)
        setErr(L('Không tìm thấy thiết bị trong vụ án', 'Device not found in this case'))
        return
      }
      setErr('')
      const sig = d.items.map((x) => `${x.name}:${x.count}:${x.size ?? 0}`).join('|')
      const f = await api.allFiles(
        name,
        2000,
        devName || undefined,
        sig,
        (items, total) => {
          setFiles(items)
          setFileTotal(total)
          setLoading(false)
        },
      )
      setFiles(f.items)
      setFileTotal(f.total)
      // 2.000 tệp mới nhất có thể toàn ảnh: nạp riêng hội thoại /_chat/ để mục Tin nhắn không mất
      const have = new Set(f.items.map((x) => x.id))
      for (let p = 1; ; p++) {
        const r = await api.files({ collection: name, device: devName || undefined, path: '/_chat/', page: p, limit: 200 })
        const add = r.items.filter((x) => !have.has(x.id))
        if (add.length) setFiles((prev) => [...prev, ...add])
        if (p * 200 >= r.total) break
      }
    } catch (e) {
      if (isAbortError(e)) return
      setErr(e instanceof Error ? e.message : t('Cannot load case data'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadData()
  }, [name, activeDevice])

  // Trích xuất các tệp chứng cứ thực tế thành các Artifacts chuẩn Magnet AXIOM
  const buildArtifacts = useCallback((files: FileItem[]): ArtifactItem[] => {
    const list: ArtifactItem[] = []

    for (const f of files) {
      const devName = f.device || 'Unassigned device'
      const baseMeta = fileMeta(f)

      // 1. Tin nhắn SMS / Zalo / Chat
      if (
        f.path.includes('/_chat/') ||
        f.name.toLowerCase().includes('tin_nhan') ||
        f.name.toLowerCase().includes('sms') ||
        f.name.toLowerCase().includes('chat') ||
        f.name.toLowerCase().includes('zalo')
      ) {
        // Hội thoại xuất từ CSDL app (main._zalo_export): một tệp = một cuộc chat -> một mục, đủ tin trong khung hội thoại
        if (f.text_content && f.path.includes('/_chat/')) {
          const msgs = f.text_content.split('\n').slice(1).map((line, idx) => {
            const [ts = '', who = '', , ...rest] = line.split(' | ')
            return { id: `chat-${f.id}-${idx}`, author: who, timestamp: ts, text: rest.join(' | '), isOutgoing: who === 'Chủ máy' }
          }).filter((m) => m.timestamp)
          const thread = (f.text_content.split('\n')[1] || '').split(' | ')[2] || f.name
          const last = msgs[msgs.length - 1]
          if (last) {
            list.push({
              id: `chat-${f.id}`,
              category: 'chat',
              subCategory: /\/_chat\/imessage\//.test(f.path) ? 'SMS / MMS' : /\/_chat\/telegram\/|\/_chat\/man_hinh_telegram/.test(f.path) ? 'Telegram' : /\/_chat\/messenger\/|\/_chat\/man_hinh_messenger/.test(f.path) ? 'Messenger' : /\/_chat\/zalo\/|\/_chat\/man_hinh_zalo/.test(f.path) ? 'Zalo' : /\/_chat\/whatsapp\//.test(f.path) ? 'WhatsApp' : /\/_chat\/viber\//.test(f.path) ? 'Viber' : /\/_chat\/instagram\//.test(f.path) ? 'Instagram' : /\/_chat\/tiktok\//.test(f.path) ? 'TikTok' : 'Zalo / OTT chat',
              chatId: thread,
              profileName: thread,
              author: last.author,
              recipient: thread,
              displayName: thread,
              timestamp: last.timestamp,
              content: last.text,
              raw: f,
              threadId: thread,
              metadata: { ...baseMeta, 'Conversation': thread, 'Messages': msgs.length, 'First message': msgs[0].timestamp, 'Last message': last.timestamp },
              threadMessages: msgs,
            })
            continue
          }
        }
        if (f.text_content) {
          const lines = f.text_content.split('\n')
          const isZalo = f.name.toLowerCase().includes('zalo')
          const subCat = isZalo ? 'Zalo' : 'SMS / MMS'
          const threadMsgs: {
            id: string
            author: string
            timestamp: string
            text: string
            isOutgoing?: boolean
          }[] = []

          lines.forEach((line, idx) => {
            if (!line.trim() || line.toLowerCase().includes('thời gian | từ')) return
            const parts = line.split('|').map((p) => p.trim())
            if (parts.length >= 4) {
              const timeStr = parts[0].replace(/csv dòng \d+:\s*/i, '').trim()
              const sender = parts[1]
              const recipient = parts[2]
              const content = parts.slice(3).join(' | ')
              const isOut = idx % 2 === 0
              const threadKey = `${sender} ↔ ${recipient}`

              const msgObj = {
                id: `chat-${f.id}-${idx}`,
                author: sender,
                timestamp: timeStr,
                text: content,
                isOutgoing: isOut,
              }
              threadMsgs.push(msgObj)

              list.push({
                id: `chat-${f.id}-${idx}`,
                category: 'chat',
                subCategory: subCat,
                chatId: threadKey,
                profileName: sender,
                author: sender,
                recipient: recipient,
                displayName: sender,
                timestamp: timeStr,
                content: content,
                raw: f,
                threadId: threadKey,
                metadata: {
                  ...baseMeta,
                  'Sender': sender,
                  'Recipient': recipient,
                  'Sent time': timeStr,
                  'Message text': content,
                },
                threadMessages: [msgObj],
              })
            }
          })

          if (threadMsgs.length > 0) {
            list.forEach((item) => {
              if (item.category === 'chat' && item.raw?.id === f.id) {
                item.threadMessages = threadMsgs
              }
            })
            continue
          }
        }
      }

      // 2. Nhật ký cuộc gọi (Call logs)
      if (f.name.toLowerCase().includes('cuoc_goi') || f.name.toLowerCase().includes('call')) {
        if (f.text_content) {
          const lines = f.text_content.split('\n')
          lines.forEach((line, idx) => {
            if (!line.trim() || line.toLowerCase().includes('thời gian | số')) return
            const parts = line.split('|').map((p) => p.trim())
            if (parts.length >= 4) {
              const timeStr = parts[0].replace(/csv dòng \d+:\s*/i, '').trim()
              const phone = parts[1]
              const direction = parts[2]
              const duration = parts[3]
              list.push({
                id: `call-${f.id}-${idx}`,
                category: 'call',
                subCategory: direction.includes('đi') ? 'Outgoing call' : direction.includes('nhỡ') ? 'Missed call' : 'Incoming call',
                chatId: phone,
                profileName: phone,
                author: direction.includes('đi') ? 'Device owner' : phone,
                recipient: direction.includes('đi') ? phone : 'Device owner',
                displayName: `${phone} (${direction})`,
                timestamp: timeStr,
                content: `Call: ${direction} · Duration: ${duration}s`,
                raw: f,
                metadata: {
                  ...baseMeta,
                  'Phone number': phone,
                  'Call direction': direction,
                  'Duration (s)': duration,
                  'Time': timeStr,
                },
              })
            }
          })
          continue
        }
      }

      // 3. Danh bạ điện thoại (Contacts)
      if (f.name.toLowerCase().includes('danh_ba') || f.name.toLowerCase().includes('contact')) {
        if (f.text_content) {
          const lines = f.text_content.split('\n')
          lines.forEach((line, idx) => {
            if (!line.trim() || line.toLowerCase().includes('tên | số điện thoại')) return
            const parts = line.split('|').map((p) => p.trim())
            if (parts.length >= 2) {
              const contactName = parts[0].replace(/csv dòng \d+:\s*/i, '').trim()
              const phone = parts[1]
              const email = parts[2] || ''
              list.push({
                id: `contact-${f.id}-${idx}`,
                category: 'contact',
                subCategory: 'Phone contacts',
                chatId: phone,
                profileName: contactName,
                author: contactName,
                recipient: phone,
                displayName: contactName,
                timestamp: f.mtime.replace('T', ' '),
                content: `Phone: ${phone}${email ? ` · Email: ${email}` : ''}`,
                raw: f,
                metadata: {
                  ...baseMeta,
                  'Full name': contactName,
                  'Phone number': phone,
                  'Email': email || 'None',
                },
              })
            }
          })
          continue
        }
      }

      // 3b. Dữ liệu cấu trúc ngoại tuyến / hệ thống / khôi phục trong _records/*.txt (làm sạch & chia nhóm hiển thị)
      if ((f.path.includes('/_records/') || f.path.includes('\\_records\\')) && f.text_content) {
        const fn = f.name.toLowerCase()
        let recCat: ArtifactItem['category'] | null = null
        let defaultSub = 'Bản ghi hệ thống'
        if (/^(ket_noi_mang|tram_phat_song|wifi)/.test(fn)) {
          recCat = 'network'
          defaultSub = fn.includes('tram_phat_song') ? 'Trạm phát sóng BTS' : 'Wi-Fi & Bluetooth'
        } else if (fn.startsWith('suc_khoe')) {
          recCat = 'health'
          defaultSub = 'Sức khỏe & Vận động'
        } else if (/^(lich_su_kien|bao_thuc|nhat_ky_su_dung|pin_sac|cam_bien_ket_noi|he_thong|lich_su_kien)/.test(fn)) {
          recCat = 'activity'
          defaultSub = fn.includes('pin_sac') ? 'Pin, Sạc & USB' : fn.includes('nhat_ky') ? 'Lịch sử dùng app' : fn.includes('bao_thuc') ? 'Báo thức' : fn.includes('cam_bien') ? 'Cảm biến & Kết nối' : 'Sự kiện & Hệ thống'
        } else if (/^(tai_khoan|quyen_ung_dung)/.test(fn)) {
          recCat = 'account'
          defaultSub = fn.includes('quyen') ? 'Quyền ứng dụng (TCC)' : 'Tài khoản thiết bị'
        } else if (/^(webkit_|man_hinh_chrome|man_hinh_opera|man_hinh_coccoc|man_hinh_heytap)/.test(fn)) {
          recCat = 'browser'
          defaultSub = fn.includes('cookies') ? 'WebKit Cookies' : fn.includes('safari') ? 'Safari Bookmarks/Tabs' : 'Lịch sử trình duyệt'
        } else if (/^(ung_dung|tu_dien_ban_phim|cau_hinh|phan_tich_apk|phan_tich_wxapkg|exif_camera|tuong_tac_airdrop|chia_se_bluetooth|ghi_am_ios|vi_tri_|biome_ios|wallet_)/.test(fn)) {
          if (fn.startsWith('chia_se_bluetooth') || fn.startsWith('tuong_tac_airdrop')) {
            recCat = 'share'
            defaultSub = fn.startsWith('tuong_tac_airdrop') ? 'AirDrop / Tương tác iOS' : 'Bluetooth OPP'
          } else if (fn.startsWith('ghi_am_ios')) {
            recCat = 'media'
            defaultSub = 'Bản ghi âm (Voice Memos)'
          } else {
            recCat = 'system_rec'
            defaultSub = fn.startsWith('ung_dung') ? 'Ứng dụng cài đặt' : fn.startsWith('tu_dien') ? 'Từ điển bàn phím' : fn.startsWith('exif_') ? 'EXIF Camera & Ảnh' : fn.startsWith('vi_tri_') ? 'Tọa độ ngoại tuyến' : 'Cấu hình & Gói'
          }
        } else if (/^(khoi_phuc_sqlite|thung_rac_khoi_phuc|cache_app_ott)/.test(fn)) {
          recCat = 'recovered_rec'
          defaultSub = fn.startsWith('thung_rac') ? 'Thùng rác khôi phục' : fn.startsWith('cache_app_ott') ? 'Cache app OTT' : 'SQLite Deleted (WAL/Freelist)'
        }

        if (recCat) {
          const lines = f.text_content.split('\n')
          let added = 0
          for (let idx = 0; idx < lines.length && added < 400; idx++) {
            const rawLine = lines[idx].trim()
            if (!rawLine) continue
            if (/^(Loại \||Thời gian \||Tài khoản \||Bundle ID|Vị trí trong DB|Nguồn \||Ứng dụng OTT|Từ \/ Cụm từ|Thành phần \||Tệp ảnh \||Gói ứng dụng \||Luồng Biome)/.test(rawLine)) continue
            const parts = rawLine.split('|').map((p) => p.trim())
            const hasTs = parts.length >= 2 && /^\d{4}-\d{2}-\d{2}/.test(parts[0])
            const tsVal = hasTs ? parts[0] : (/^\d{2}:\d{2}$/.test(parts[0] || '') ? parts[0] : f.mtime.replace('T', ' '))
            let sub = defaultSub
            if (recCat === 'network' && parts[0]) {
              if (/^wi-?fi/i.test(parts[0])) sub = 'Wi-Fi'
              else if (/^bluetooth/i.test(parts[0])) sub = 'Bluetooth'
            }
            const title = (hasTs ? parts.slice(1, 3).filter(Boolean).join(' · ') : parts.slice(0, 2).filter(Boolean).join(' · ')) || rawLine.slice(0, 80)
            const body = (hasTs ? parts.slice(1).filter(Boolean).join(' | ') : parts.filter(Boolean).join(' | ')) || rawLine
            list.push({
              id: `rec-${recCat}-${f.id}-${idx}`,
              category: recCat,
              subCategory: sub,
              chatId: f.name,
              profileName: devName,
              author: parts[1] || parts[0] || devName,
              recipient: devName,
              displayName: title.slice(0, 90),
              timestamp: tsVal,
              content: body,
              raw: f,
              metadata: {
                ...baseMeta,
                'Record file': f.name,
                'Category': sub,
              },
            })
            added++
          }
          continue
        }
      }

      // 4. Nhật ký Camera giám sát
      if (f.name.toLowerCase().includes('camera')) {
        list.push({
          id: `cam-${f.id}`,
          category: 'media',
          subCategory: 'Camera log',
          chatId: f.name,
          profileName: devName,
          author: 'Camera system',
          recipient: 'Storage server',
          displayName: f.name,
          timestamp: f.mtime.replace('T', ' '),
          content: f.text_content ? f.text_content.slice(0, 160) : f.name,
          raw: f,
          metadata: baseMeta,
        })
        continue
      }

      // 5. Hình ảnh & Video
      if (f.kind === 'image' || f.kind === 'video' || f.kind === 'audio') {
        list.push({
          id: `media-${f.id}`,
          category: 'media',
          subCategory: f.kind === 'image' ? 'Photos / Video' : 'Video recording',
          chatId: f.name,
          profileName: devName,
          author: devName,
          recipient: 'Storage',
          displayName: f.name,
          timestamp: f.taken_at ? f.taken_at.replace('T', ' ') : f.mtime.replace('T', ' '),
          content: f.caption || (f.ocr_text ? `OCR: ${f.ocr_text.slice(0, 100)}` : f.name),
          raw: f,
          metadata: {
            ...baseMeta,
            'Resolution': f.width && f.height ? `${f.width} x ${f.height}` : null,
            'GPS coordinates': f.lat !== null && f.lon !== null ? `${f.lat}, ${f.lon}` : null,
          },
        })
        continue
      }

      // 6. Giao dịch & Tài chính
      if (f.name.toLowerCase().includes('giao_dich') || f.name.toLowerCase().includes('momo')) {
        list.push({
          id: `trans-${f.id}`,
          category: 'document',
          subCategory: 'Transaction log',
          chatId: f.name,
          profileName: devName,
          author: devName,
          recipient: 'E-wallet / Bank',
          displayName: f.name,
          timestamp: f.mtime.replace('T', ' '),
          content: f.text_content ? f.text_content.slice(0, 160) : f.name,
          raw: f,
          metadata: baseMeta,
        })
        continue
      }

      // 7. Tài liệu văn bản khác
      list.push({
        id: `doc-${f.id}`,
        category: 'document',
        subCategory: 'Documents & Notes',
        chatId: f.name,
        profileName: devName,
        author: devName,
        recipient: 'Device storage',
        displayName: f.name,
        timestamp: f.mtime.replace('T', ' '),
        content: f.text_content ? f.text_content.slice(0, 160) : f.name,
        raw: f,
        metadata: baseMeta,
      })
    }

    return list
  }, [])
  const artifacts = useMemo(() => buildArtifacts(files), [buildArtifacts, files])

  // Lọc theo loại tệp/đối tượng: mỗi tệp server trả về một dòng; tệp có bản ghi cấp tệp (ảnh, tài liệu...) thì dùng bản ghi đó
  const fileRows = useMemo<ArtifactItem[]>(() => {
    const fs = srv?.items ?? []
    const own = new Map<number, ArtifactItem>()
    for (const a of buildArtifacts(fs)) if (a.raw && /^(media|cam|trans|doc|chat)-/.test(a.id)) own.set(a.raw.id, a)
    return fs.map((f) => own.get(f.id) ?? {
      id: `file-${f.id}`,
      category: f.kind === 'image' || f.kind === 'video' || f.kind === 'audio' ? 'media' : 'document',
      subCategory: 'Documents & Notes',
      chatId: f.name,
      profileName: f.device || 'Unassigned device',
      author: f.device || 'Unassigned device',
      recipient: 'Device storage',
      displayName: f.name,
      timestamp: f.mtime.replace('T', ' '),
      content: f.text_content ? f.text_content.slice(0, 160) : f.name,
      raw: f,
      metadata: fileMeta(f),
    })
  }, [buildArtifacts, srv])

  // Dung lượng theo loại tệp, đi theo bộ lọc thiết bị (như màn Lưu trữ Samsung)
  // Số liệu thật từ server (trang chỉ giữ 20.000 tệp mới nhất); lỗi thì tính từ tệp đã tải
  const [storeView, setStoreView] = useState<'cloud' | 'list'>('list')
  const [storeOpen, setStoreOpen] = useState(false)
  // Thanh bên chỉ hiện khi đủ số liệu (thiết bị, thống kê loại tệp, vị trí) để các mục không chen vào làm nhảy layout
  const [sideDone, setSideDone] = useState({ st: false, loc: false })
  const markSide = (k: 'st' | 'loc') => setSideDone((d) => (d[k] ? d : { ...d, [k]: true }))
  const [srvStore, setSrvStore] = useState<{ by: Record<StoreKey, { n: number; size: number }>; n: number; size: number } | null>(null)
  useEffect(() => {
    if (rawDeviceParam && !activeDevice) return
    api.fileStats(name, activeDevice || undefined, storeView === 'cloud').then((s) => setSrvStore(s as typeof srvStore)).catch(() => setSrvStore(null)).finally(() => markSide('st'))
  }, [name, activeDevice, storeView])
  const storeStats = useMemo(() => {
    if (srvStore?.by && STORE.every(s => srvStore.by[s.key])) return srvStore
    const by = Object.fromEntries(STORE.map((s) => [s.key, { n: 0, size: 0 }])) as Record<StoreKey, { n: number; size: number }>
    let n = 0
    let size = 0
    for (const f of files) {
      if (activeDevice && f.device !== activeDevice) continue
      if (storeView === 'cloud' && !CLOUD_RE.test(f.path)) continue
      const x = by[storeOf(f)]
      x.n++
      x.size += f.size
      n++
      size += f.size
    }
    return { by, n, size }
  }, [files, activeDevice, srvStore, storeView])

  // Lọc theo loại tệp hoặc đối tượng: server đếm và lọc trên toàn bộ tệp của thiết bị (trang chỉ nạp 20.000 tệp mới nhất).
  // Đối tượng chỉ có ở ảnh/video nên bỏ qua khi đang xem Chat/Cuộc gọi/Danh bạ.
  const storeKey = selectedCategory.startsWith('store:') ? selectedCategory.slice(6) : ''
  const objOn = obj !== 'all' && (storeKey || selectedCategory === 'all') ? obj : ''
  const allowConversation = (selectedCategory === 'all' || selectedCategory === 'chat' || storeKey === 'chat') && !objOn
  // Nguồn (app / thư mục lấy được) chọn ở cây Lưu trữ; chỉ áp khi xem theo nguồn/loại tệp, đổi thiết bị thì bỏ
  const [src, setSrc] = useState('')
  useEffect(() => setSrc(''), [activeDevice])
  const srcOn = storeKey || selectedCategory === 'all' ? src : ''
  useEffect(() => {
    if (storeKey === 'chat' || selectedCategory === 'chat') {
      setViewMode('conversation')
    } else if (storeKey === 'image' || storeKey === 'video' || selectedCategory === 'media') {
      setViewMode('grid')
    } else if (srcOn) {
      const ap = apps.find((x) => x.src === srcOn)
      if (ap?.by.chat && !ap.by.image && !ap.by.video && !ap.by.document) setViewMode('conversation')
      else if ((ap?.by.image || ap?.by.video) && !ap?.by.document && !ap?.by.other && !ap?.by.chat) setViewMode('grid')
      else setViewMode('column')
    } else {
      setViewMode('column')
    }
  }, [storeKey, selectedCategory, srcOn])
  const srvMode = !!(storeKey || objOn || srcOn)
  const fq = { collection: name, device: activeDevice, store: storeKey, cloud: storeView === 'cloud', q: activeSearch.trim(), date_from: dateFrom, date_to: dateTo, src: srcOn, gps: onlyHasGps }
  const fqKey = JSON.stringify(fq)
  const [objCounts, setObjCounts] = useState<Record<string, number>>({})
  useEffect(() => {
    let alive = true
    api.fileObjects(fq).then((c) => alive && setObjCounts(c)).catch(() => alive && setObjCounts({}))
    return () => { alive = false }
  }, [fqKey, files])
  // Cây Lưu trữ: Nguồn (Zalo, Messenger, Camera…) -> loại tệp (Tin nhắn, Hình ảnh, Video…)
  const syncDlg = useRef<HTMLDialogElement>(null)
  const [syncBusy, setSyncBusy] = useState(false)
  const [syncMsg, setSyncMsg] = useState('')
  const [syncDev, setSyncDev] = useState('')
  const [syncQ, setSyncQ] = useState('')
  const [syncKind, setSyncKind] = useState<string>('')
  const [syncFiles, setSyncFiles] = useState<FileItem[]>([])
  const [syncTotal, setSyncTotal] = useState(0)
  const [syncLoading, setSyncLoading] = useState(false)
  const [syncSelIds, setSyncSelIds] = useState<Set<number>>(new Set())

  const loadSyncFileList = async (devName: string, q = syncQ, kind = syncKind) => {
    if (!name) return
    setSyncLoading(true)
    try {
      const res = await api.files({
        collection: name,
        device: devName || undefined,
        page: 1,
        limit: 200,
        q: q.trim() || undefined,
        kind: (kind as FileItem['kind']) || undefined,
      })
      setSyncFiles(res.items)
      setSyncTotal(res.total)
    } catch {
      setSyncFiles([])
      setSyncTotal(0)
    } finally {
      setSyncLoading(false)
    }
  }


  const submitCaseSync = async () => {
    if (!name || !syncDev || syncBusy) return
    setSyncBusy(true)
    setSyncMsg('')
    try {
      const filesMap = syncSelIds.size ? { [syncDev]: [...syncSelIds] } : undefined
      await api.syncQueue(name, [syncDev], filesMap)
      setSyncMsg(
        syncSelIds.size
          ? L(`Đã đưa ${syncSelIds.size} tệp của ${syncDev} vào hàng chờ CDS`, `Queued ${syncSelIds.size} files of ${syncDev} for CDS`)
          : L(`Đã đưa toàn bộ dữ liệu ${syncDev} vào hàng chờ CDS`, `Queued all data of ${syncDev} for CDS`),
      )
    } catch (e) {
      setSyncMsg((e as Error).message || L('Lỗi đồng bộ', 'Sync error'))
    } finally {
      setSyncBusy(false)
    }
  }

  const [locPoints, setLocPoints] = useState<{ time: string; lat: number; lon: number; source: string; detail: string; path: string }[]>([])
  const [focusPt, setFocusPt] = useState<number | null>(null)
  const mapEl = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let alive = true
    if (rawDeviceParam && !activeDevice) return
    api.locations(name, activeDevice || undefined).then((r) => alive && setLocPoints(r.points)).catch(() => alive && setLocPoints([])).finally(() => markSide('loc'))
    return () => { alive = false }
  }, [name, activeDevice])

  useEffect(() => {
    if (selectedCategory !== 'map' || !mapEl.current || locPoints.length === 0) return
    let map: any = null
    let cancelled = false
    const render = () => {
      const L = (window as any).L
      if (!L || !mapEl.current || cancelled) return
      mapEl.current.innerHTML = ''
      const pts = focusPt !== null && locPoints[focusPt] ? [locPoints[focusPt]] : locPoints
      map = L.map(mapEl.current).setView([pts[0].lat, pts[0].lon], focusPt !== null ? 15 : 13)
      L.tileLayer('/api/tiles/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap' }).addTo(map)
      const hasKnownTime = (t?: string) => !!t && /\d{4}[-/]\d{2}[-/]\d{2}/.test(t)
      const sliced = locPoints.slice(0, 500).map((pt, origIdx) => ({ pt, origIdx }))
      const chrono = sliced
        .filter(({ pt }) => hasKnownTime(pt.time))
        .sort((a, b) => a.pt.time.localeCompare(b.pt.time))
      const unknown = sliced.filter(({ pt }) => !hasKnownTime(pt.time))
      const routeLatlngs: [number, number][] = chrono.map(({ pt }) => [pt.lat, pt.lon])
      const allLatlngs: [number, number][] = sliced.map(({ pt }) => [pt.lat, pt.lon])
      if (routeLatlngs.length > 1) {
        L.polyline(routeLatlngs, { color: '#0078d4', weight: 2.5, opacity: 0.75 }).addTo(map)
        for (let k = 0; k < chrono.length - 1; k++) {
          const a = chrono[k].pt
          const b = chrono[k + 1].pt
          const dLat = b.lat - a.lat
          const dLon = b.lon - a.lon
          if (Math.abs(dLat) < 1e-6 && Math.abs(dLon) < 1e-6) continue
          const cosLat = Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180)
          const deg = -Math.atan2(dLat, dLon * cosLat) * 180 / Math.PI
          const arrowIcon = L.divIcon({
            className: '',
            iconSize: [18, 18],
            iconAnchor: [9, 9],
            html: `<div style="width:18px;height:18px;display:flex;align-items:center;justify-content:center;transform:rotate(${deg.toFixed(1)}deg);color:#005a9e;font-size:14px;font-weight:900;text-shadow:0 0 2px #fff,0 0 2px #fff;pointer-events:none;">&#10148;</div>`,
          })
          L.marker([(a.lat + b.lat) / 2, (a.lon + b.lon) / 2], { icon: arrowIcon, interactive: false }).addTo(map)
        }
      }
      chrono.forEach(({ pt, origIdx }, seq) => {
        const isFocus = focusPt === origIdx
        const bg = isFocus ? '#dc2626' : seq === 0 ? '#16a34a' : seq === chrono.length - 1 ? '#ea580c' : '#0078d4'
        const pinIcon = L.divIcon({
          className: '',
          iconSize: [22, 22],
          iconAnchor: [11, 11],
          html: `<div style="width:22px;height:22px;border-radius:9999px;background:${bg};color:#fff;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;">${seq + 1}</div>`,
        })
        const mk = L.marker([pt.lat, pt.lon], { icon: pinIcon }).addTo(map)
        mk.bindPopup(`<b>#${seq + 1} · ${pt.time}</b><br/>${pt.source}<br/>${pt.detail}<br/><code>${pt.lat.toFixed(6)}, ${pt.lon.toFixed(6)}</code>`)
        if (isFocus) mk.openPopup()
      })
      unknown.forEach(({ pt, origIdx }) => {
        const isFocus = focusPt === origIdx
        const pinIcon = L.divIcon({
          className: '',
          iconSize: [20, 20],
          iconAnchor: [10, 10],
          html: `<div style="width:20px;height:20px;border-radius:9999px;background:${isFocus ? '#dc2626' : '#64748b'};color:#fff;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.3);display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;">?</div>`,
        })
        const mk = L.marker([pt.lat, pt.lon], { icon: pinIcon }).addTo(map)
        mk.bindPopup(`<b>${pt.time || 'Không rõ giờ'}</b><br/>${pt.source}<br/>${pt.detail}<br/><code>${pt.lat.toFixed(6)}, ${pt.lon.toFixed(6)}</code>`)
        if (isFocus) mk.openPopup()
      })
      if (focusPt === null && allLatlngs.length > 1) map.fitBounds(allLatlngs, { padding: [28, 28] })
      setTimeout(() => map?.invalidateSize(), 60)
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
    return () => { cancelled = true; if (map) map.remove() }
  }, [selectedCategory, locPoints, focusPt])

  const [apps, setApps] = useState<Awaited<ReturnType<typeof api.fileApps>>>([])
  // Lưới ảnh chỉ ở chỗ xem ảnh/video: Ảnh, Video, Media, lọc đối tượng, hoặc app có ảnh/video; Tin nhắn và "Tất cả" thì không
  const srcApp = srcOn ? apps.find((x) => x.src === srcOn) : undefined
  const allowGrid = storeKey === 'image' || storeKey === 'video' || selectedCategory === 'media' || !!objOn || !!(srcApp && (srcApp.by.image || srcApp.by.video))
  const availViews = VIEWS.filter((v) => (v !== 'conversation' || allowConversation) && (v !== 'grid' || allowGrid))
  const effectiveViewMode = !allowConversation && viewMode === 'conversation' ? (storeKey === 'image' || storeKey === 'video' || objOn ? 'grid' : 'column')
    : !allowGrid && viewMode === 'grid' ? 'column' : viewMode
  const nextView = availViews[(availViews.indexOf(effectiveViewMode) + 1) % availViews.length]
  useEffect(() => {
    let alive = true
    if (rawDeviceParam && !activeDevice) return
    api.fileApps(name, activeDevice || undefined, storeView === 'cloud').then((a) => alive && setApps(a)).catch(() => alive && setApps([]))
    return () => { alive = false }
  }, [name, activeDevice, storeView])
  const srvKey = srvMode ? JSON.stringify([fq, objOn]) : ''
  const srvKeyRef = useRef(srvKey)
  srvKeyRef.current = srvKey
  const loadSrv = (page: number) => {
    const k = srvKey
    setSrvBusy(true)
    api.browseFiles({ ...fq, obj: objOn, page })
      // chỉ nối đúng trang kế tiếp: bỏ kết quả của bộ lọc cũ và trang tải trùng
      .then((r) => { if (srvKeyRef.current === k) setSrv((s) => (page === 1 ? r : s && r.page === s.page + 1 ? { ...r, items: [...s.items, ...r.items] } : s)) })
      .catch((e: Error) => { if (srvKeyRef.current === k) setErr(e.message) })
      .finally(() => { if (srvKeyRef.current === k) setSrvBusy(false) })
  }
  useEffect(() => {
    setSrv(null)
    if (srvKey) loadSrv(1)
  }, [srvKey, files])
  // Cuộn tới cuối danh sách thì tự nạp trang tiếp; lỗi thì dừng, bấm nút để thử lại
  const moreRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const el = moreRef.current
    if (!el || !srv) return
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) loadSrv(srv.page + 1) })
    io.observe(el)
    return () => io.disconnect()
  }, [srv])

  const matchTimeAndLocation = useCallback((a: ArtifactItem) => {
    if (timeFrom || timeTo) {
      const hm = (a.timestamp || '').slice(11, 16)
      if (!hm || hm.length < 5) return false
      if (timeFrom && hm < timeFrom) return false
      if (timeTo && hm > timeTo) return false
    }
    if (onlyHasGps || locationFilter.trim()) {
      const metaStr = Object.values(a.metadata || {}).join(' ')
      const blob = `${a.displayName || ''} ${a.content || ''} ${metaStr} ${a.raw?.text_content || ''}`.toLowerCase()
      if (onlyHasGps) {
        const hasCoord = /[-+]?\d{1,2}\.\d{3,},\s*[-+]?\d{1,3}\.\d{3,}/.test(blob)
        if (!hasCoord && !blob.includes('gps') && !blob.includes('tọa độ') && !blob.includes('vị trí') && !blob.includes('location')) {
          return false
        }
      }
      if (locationFilter.trim() && !blob.includes(locationFilter.trim().toLowerCase())) {
        return false
      }
    }
    return true
  }, [timeFrom, timeTo, onlyHasGps, locationFilter])

  const filteredArtifacts = useMemo(() => {
    const byTimeDesc = (list: typeof artifacts) =>
      [...list].sort((a, b) => parseTsParts(b.timestamp).sort.localeCompare(parseTsParts(a.timestamp).sort))
    if (srvMode) {
      const base = (timeFrom || timeTo || onlyHasGps || locationFilter.trim()) ? fileRows.filter(matchTimeAndLocation) : fileRows
      return byTimeDesc(base)
    }
    const out = artifacts.filter((a) => {
      if (activeDevice && a.raw?.device !== activeDevice) return false
      if (storeView === 'cloud' && !(a.raw && CLOUD_RE.test(a.raw.path))) return false
      if (originFilter === 'recovered' && !isRecoveredArtifact(a)) return false
      if (originFilter === 'extracted' && isRecoveredArtifact(a)) return false
      if (selectedCategory !== 'all' && a.category !== selectedCategory) return false
      if (selectedSubCategory === '__trashed__') {
        const p = (a.raw?.path || '').toLowerCase()
        const tg = a.raw?.tags
        const hasTr = Array.isArray(tg) ? (tg as string[]).includes('trashed') : typeof tg === 'string' && tg.includes('trashed')
        if (!hasTr && !/(\/\.trashed-|\/\.trash|\/\.thumbnails\/)/.test(p)) return false
      } else if (selectedSubCategory !== 'all' && a.subCategory !== selectedSubCategory) return false
      if (activeSearch.trim()) {
        const q = activeSearch.toLowerCase()
        const matchName = a.displayName?.toLowerCase().includes(q)
        const matchContent = a.content?.toLowerCase().includes(q)
        const matchAuthor = a.author?.toLowerCase().includes(q)
        const matchRecip = a.recipient?.toLowerCase().includes(q)
        const matchId = a.chatId?.toLowerCase().includes(q)
        if (!matchName && !matchContent && !matchAuthor && !matchRecip && !matchId) return false
      }
      if (dateFrom || dateTo) {
        const d = (a.timestamp || '').slice(0, 10)
        if (!d) return false
        if (dateFrom && d < dateFrom) return false
        if (dateTo && d > dateTo) return false
      }
      return matchTimeAndLocation(a)
    })
    if (selectedCategory === 'call') {
      return [...out].sort((a, b) =>
        callSort === 'desc'
          ? parseTsParts(b.timestamp).sort.localeCompare(parseTsParts(a.timestamp).sort)
          : parseTsParts(a.timestamp).sort.localeCompare(parseTsParts(b.timestamp).sort),
      )
    }
    return byTimeDesc(out)
  }, [srvMode, artifacts, fileRows, activeDevice, storeView, originFilter, selectedCategory, selectedSubCategory, activeSearch, dateFrom, dateTo, matchTimeAndLocation, timeFrom, timeTo, onlyHasGps, locationFilter, callSort])
  const shownTotal = srvMode ? (srv?.total ?? 0) : filteredArtifacts.length

  // Thống kê số lượng từng danh mục
  const categoryCounts = useMemo(() => {
    const c: Record<string, number> = {
      all: artifacts.length,
      chat: 0,
      call: 0,
      contact: 0,
      media: 0,
      document: 0,
      other: 0,
    }
    const sub: Record<string, number> = {}

    for (const a of artifacts) {
      if (activeDevice && a.raw?.device !== activeDevice) continue
      c[a.category] = (c[a.category] || 0) + 1
      sub[a.subCategory] = (sub[a.subCategory] || 0) + 1
    }
    return { c, sub }
  }, [artifacts, activeDevice])

  // Artifact được chọn
  const selectedArtifact = useMemo(() => {
    if (!filteredArtifacts.length) return null
    return filteredArtifacts.find((a) => a.id === selectedArtifactId) || filteredArtifacts[0]
  }, [filteredArtifacts, selectedArtifactId])
  // Tài liệu cấp tệp: Preview hiện toàn bộ chữ đã trích (indexer lưu tối đa 50.000 ký tự), không phải 160 ký tự của dòng danh sách.
  // Bản ghi chat/cuộc gọi/danh bạ giữ nội dung của bản ghi đó.
  const fullText = selectedArtifact && /^(doc|file|trans|cam)-/.test(selectedArtifact.id) ? selectedArtifact.raw?.text_content || '' : ''

  // Grid view kiểu app Ảnh iPhone: chỉ ảnh/video/âm thanh trong bộ lọc hiện tại; bấm ô mở xem lớn
  const gridGroups = useMemo(() => {
    const EN_M = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
    const parseYm = parseTsParts
    const map = new Map<string, { key: string; y: number; mo: number; label: string; items: typeof filteredArtifacts }>()
    for (const a of filteredArtifacts) {
      if (a.category !== 'media') continue
      const p = parseYm(a.timestamp)
      let g = map.get(p.key)
      if (!g) {
        const label = p.key === 'unknown'
          ? (lang === 'en' ? 'Unknown date' : 'Không rõ thời gian')
          : (lang === 'en' ? `${EN_M[p.mo - 1]} ${p.y}` : `Tháng ${p.mo}, ${p.y}`)
        g = { key: p.key, y: p.y, mo: p.mo, label, items: [] }
        map.set(p.key, g)
      }
      g.items.push(a)
    }
    const groups = Array.from(map.values()).sort((a, b) => (b.y - a.y) || (b.mo - a.mo))
    for (const g of groups) {
      g.items.sort((a, b) => parseYm(b.timestamp).sort.localeCompare(parseYm(a.timestamp).sort))
    }
    return groups
  }, [filteredArtifacts, lang])
  const gridItems = useMemo(() => gridGroups.flatMap((g) => g.items), [gridGroups])
  const li = gridItems.findIndex((a) => a.id === selectedArtifactId)
  const lbItem = lightbox && li >= 0 ? gridItems[li] : null
  const go = (step: number) => setSelectedArtifactId(gridItems[(li + step + gridItems.length) % gridItems.length].id)
  useEffect(() => {
    if (!lbItem) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightbox(false)
      else if (e.key === 'ArrowRight') go(1)
      else if (e.key === 'ArrowLeft') go(-1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const storageAppIcon = (name: string) => {
    const k = (name || '').toLowerCase()
    if (k.includes('telegram')) {
      return (
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#26A5E4" />
          <path d="M18.9 6.2 4.8 11.65c-.96.38-.95.92-.18 1.16l3.62 1.13 8.38-5.28c.4-.24.76-.11.46.16l-6.79 6.13-.26 3.74c.38 0 .55-.17.76-.38l1.82-1.77 3.78 2.79c.7.39 1.2.19 1.37-.64l2.48-11.68c.25-1.02-.39-1.48-1.34-1.01z" fill="#fff" />
        </svg>
      )
    }
    if (k.includes('zalo')) {
      return (
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#0068FF" />
          <text x="12" y="16" textAnchor="middle" fill="#fff" fontSize="12" fontWeight="800" fontFamily="sans-serif">Z</text>
        </svg>
      )
    }
    if (k.includes('messenger') || k.includes('orca')) {
      return (
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#0084FF" />
          <path d="M12.85 15.75 10.1 12.8 5 15.75l5.6-6 2.7 2.85 5-2.85-5.45 6z" fill="#fff" />
        </svg>
      )
    }
    if (k.includes('facebook') || k.includes('katana')) {
      return (
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#1877F2" />
          <path d="M15.7 13.3l.55-3.55h-3.4V7.45c0-.97.48-1.92 2-1.92h1.55V2.5s-1.4-.24-2.75-.24c-2.8 0-4.63 1.7-4.63 4.77v2.72H5.9v3.55h3.12V22h3.83v-8.7h2.85z" fill="#fff" />
        </svg>
      )
    }
    if (k.includes('wechat') || k.includes('tencent.xin') || k.includes('tencent.mm')) {
      return (
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#07C160" />
          <circle cx="9.5" cy="11" r="4" fill="#fff" />
          <circle cx="15" cy="14" r="3.2" fill="#E6F9EE" />
        </svg>
      )
    }
    if (k.includes('whatsapp')) {
      return (
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#25D366" />
          <path d="M12 5a7 7 0 0 0-6 10.5L5 19l3.7-.9A7 7 0 1 0 12 5z" fill="#fff" />
        </svg>
      )
    }
    if (k.includes('viber')) {
      return (
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#7360F2" />
          <circle cx="12" cy="11.5" r="5.5" fill="#fff" />
        </svg>
      )
    }
    if (k.includes('tiktok') || k.includes('musically')) {
      return (
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#111827" />
          <path d="M14.2 6.2c.6 1.1 1.6 1.8 2.8 2v2.1a5 5 0 0 1-2.8-.9v4.5a4.2 4.2 0 1 1-3.6-4.2v2.2a2.1 2.1 0 1 0 1.5 2V6.2h2.1z" fill="#fff" />
        </svg>
      )
    }
    if (k.includes('instagram')) {
      return (
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#DD2A7B" />
          <rect x="6" y="6" width="12" height="12" rx="3.5" fill="none" stroke="#fff" strokeWidth="1.8" />
          <circle cx="12" cy="12" r="2.8" fill="none" stroke="#fff" strokeWidth="1.8" />
        </svg>
      )
    }
    if (k.includes('danh bạ') || k.includes('cuộc gọi') || k.includes('call') || k.includes('contact')) {
      return (
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#16A34A" />
          <path d="M17.2 14.7c-.85 0-1.68-.14-2.45-.4a.82.82 0 0 0-.82.2l-1.52 1.52a11.7 11.7 0 0 1-5.13-5.13l1.52-1.52c.24-.23.31-.56.2-.86-.26-.77-.4-1.6-.4-2.45a.83.83 0 0 0-.83-.83H5.5a.83.83 0 0 0-.83.83C4.67 13.7 10.3 19.33 17.2 19.33a.83.83 0 0 0 .83-.83v-2.97a.83.83 0 0 0-.83-.83z" fill="#fff" />
        </svg>
      )
    }
    if (k.includes('camera') || k.includes('ảnh') || k.includes('picture') || k.includes('dcim') || k.includes('photo')) {
      return (
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#0EA5E9" />
          <circle cx="8.5" cy="8.5" r="2" fill="#FDE047" />
          <path d="M4.5 18.5 9.8 12.2l3.4 3.9 2.5-2.8 3.8 5.2H4.5z" fill="#fff" />
        </svg>
      )
    }
    if (k.includes('browser') || k.includes('chrome') || k.includes('safari')) {
      return (
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#3B82F6" />
          <circle cx="12" cy="12" r="6" fill="none" stroke="#fff" strokeWidth="1.6" />
          <path d="M14.8 9.2 13 13l-3.8 1.8L11 11l3.8-1.8z" fill="#fff" />
        </svg>
      )
    }
    if (k.includes('tải về') || k.includes('download')) {
      return (
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#6366F1" />
          <path d="M12 5.5v9m0 0-3.5-3.5M12 14.5l3.5-3.5M6.5 17.5h11" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </svg>
      )
    }
    if (k.includes('google') || k.includes('mail') || k.includes('gmail')) {
      return (
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#EA4335" />
          <rect x="5" y="7.5" width="14" height="9" rx="1.5" fill="#fff" />
          <path d="M5.5 8 12 12.5 18.5 8" fill="none" stroke="#EA4335" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      )
    }
    if (k.includes('document') || k.includes('tài liệu')) {
      return (
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#F59E0B" />
          <path d="M7.5 5.5h6l3.5 3.5V18.5H7.5V5.5z" fill="#fff" />
        </svg>
      )
    }
    if (k.includes('agent')) {
      return (
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#8B5CF6" />
          <rect x="6.5" y="7.5" width="11" height="9" rx="2" fill="#fff" />
          <circle cx="10" cy="12" r="1.1" fill="#8B5CF6" />
          <circle cx="14" cy="12" r="1.1" fill="#8B5CF6" />
        </svg>
      )
    }
    return (
      <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
        <rect width="24" height="24" rx="6" fill="#64748B" />
        <path d="M5.5 8.5A1.5 1.5 0 0 1 7 7h3.3l1.4 1.5H17A1.5 1.5 0 0 1 18.5 10v6.5A1.5 1.5 0 0 1 17 18H7a1.5 1.5 0 0 1-1.5-1.5v-8z" fill="#fff" />
      </svg>
    )
  }

  const chatAppBadge = (app: string) => {
    const k = (app || '').toLowerCase()
    if (k.includes('telegram')) {
      return (
        <span title="Telegram" className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-[#26A5E4] ring-2 ring-white shadow-xs">
          <svg viewBox="0 0 24 24" className="h-2.5 w-2.5" aria-hidden="true"><path d="M18.9 6.2 4.8 11.65c-.96.38-.95.92-.18 1.16l3.62 1.13 8.38-5.28c.4-.24.76-.11.46.16l-6.79 6.13-.26 3.74c.38 0 .55-.17.76-.38l1.82-1.77 3.78 2.79c.7.39 1.2.19 1.37-.64l2.48-11.68c.25-1.02-.39-1.48-1.34-1.01z" fill="#fff"/></svg>
        </span>
      )
    }
    if (k.includes('zalo')) {
      return (
        <span title="Zalo" className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-[#0068FF] text-xs font-semibold text-white ring-2 ring-white shadow-xs">
          Z
        </span>
      )
    }
    if (k.includes('messenger')) {
      return (
        <span title="Messenger" className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-[#0084FF] ring-2 ring-white shadow-xs">
          <svg viewBox="0 0 24 24" className="h-2.5 w-2.5" aria-hidden="true"><path d="M12.85 15.75 10.1 12.8 5 15.75l5.6-6 2.7 2.85 5-2.85-5.45 6z" fill="#fff"/></svg>
        </span>
      )
    }
    if (k.includes('whatsapp')) {
      return (
        <span title="WhatsApp" className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-[#25D366] text-xs font-semibold text-white ring-2 ring-white shadow-xs">
          W
        </span>
      )
    }
    if (k.includes('viber')) {
      return (
        <span title="Viber" className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-[#7360F2] text-xs font-semibold text-white ring-2 ring-white shadow-xs">
          V
        </span>
      )
    }
    if (k.includes('wechat')) {
      return (
        <span title="WeChat" className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-[#07C160] text-xs font-semibold text-white ring-2 ring-white shadow-xs">
          C
        </span>
      )
    }
    return (
      <span title={app || 'SMS / MMS'} className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-[#22C55E] ring-2 ring-white shadow-xs">
        <svg viewBox="0 0 24 24" className="h-2.5 w-2.5" aria-hidden="true"><path d="M12 5.2c-4.14 0-7.5 2.78-7.5 6.2 0 1.88 1.02 3.56 2.63 4.7l-.72 2.7 2.96-1.47c.82.22 1.7.34 2.63.34 4.14 0 7.5-2.78 7.5-6.2s-3.36-6.27-7.5-6.27z" fill="#fff"/></svg>
      </span>
    )
  }

  // Nhóm danh sách hội thoại cho Conversation View
  const conversationThreads = useMemo(() => {
    const map = new Map<
      string,
      { threadId: string; title: string; app: string; count: number; lastMsg: string; timestamp: string }
    >()
    for (const a of filteredArtifacts) {
      if (a.category !== 'chat') continue
      const tid = a.threadId || a.chatId || 'Chung'
      if (!map.has(tid)) {
        map.set(tid, {
          threadId: tid,
          title: a.displayName || a.chatId,
          app: a.subCategory || '',
          count: a.raw?.path.includes('/_chat/') ? a.threadMessages?.length ?? 1 : 1,
          lastMsg: a.content,
          timestamp: a.timestamp,
        })
      } else {
        const t = map.get(tid)!
        t.count += a.raw?.path.includes('/_chat/') ? a.threadMessages?.length ?? 1 : 1
        t.lastMsg = a.content
        t.timestamp = a.timestamp
      }
    }
    return Array.from(map.values()).sort((x, y) => (y.timestamp || '').localeCompare(x.timestamp || ''))
  }, [filteredArtifacts])

  // Khung chat kiểu Zalo: gộp mọi phần của hội thoại (tệp _p1, _p2...), bỏ trùng, theo thời gian; hiện 500 tin cuối, bấm xem tin cũ hơn
  const chatTid = activeThreadId || selectedArtifact?.threadId || ''
  const chatMsgs = useMemo(() => {
    const seen = new Set<string>()
    return filteredArtifacts
      .filter((a) => a.category === 'chat' && (a.threadId || a.chatId) === chatTid)
      .flatMap((a) => a.threadMessages ?? [])
      .filter((m) => !seen.has(m.id) && !!seen.add(m.id))
      .sort((x, y) => x.timestamp.localeCompare(y.timestamp))
  }, [filteredArtifacts, chatTid])
  const [msgKind, setMsgKind] = useState('')
  const [threadSearch, setThreadSearch] = useState('')
  const [chatInSearch, setChatInSearch] = useState('')
  const [showChatInfo, setShowChatInfo] = useState(false)
  const [chatMemberFilter, setChatMemberFilter] = useState('')
  const chatView = useMemo(() => {
    let list = msgKind ? chatMsgs.filter((m) => msgKindOf(m.text) === msgKind) : chatMsgs
    if (chatMemberFilter) list = list.filter((m) => m.author === chatMemberFilter)
    const q = chatInSearch.trim().toLowerCase()
    if (q) list = list.filter((m) => m.text.toLowerCase().includes(q) || m.author.toLowerCase().includes(q))
    return list
  }, [chatMsgs, msgKind, chatInSearch, chatMemberFilter])
  const chatMembersList = useMemo(() => {
    const counts = new Map<string, number>()
    const tidLow = (chatTid || '').trim().toLowerCase()
    const isFakeMember = (nm: string) => {
      const nl = nm.trim().toLowerCase()
      return !nl || nl === tidLow || nl.startsWith('trả lời,') || nl.startsWith('tin nhắn đã ghim') || nm.length > 40
    }
    for (const m of chatMsgs) {
      if (!m.author || isFakeMember(m.author)) continue
      counts.set(m.author, (counts.get(m.author) || 0) + 1)
    }
    if (tidLow) {
      for (const a of artifacts) {
        if (a.category !== 'contact') continue
        if (activeDevice && a.raw?.device !== activeDevice) continue
        const srcInfo = String(a.metadata?.Email || '').toLowerCase()
        if (srcInfo.includes('nhóm:') && srcInfo.includes(tidLow)) {
          const nm = (a.displayName || a.author || '').trim()
          if (nm && !counts.has(nm)) counts.set(nm, 0)
        }
      }
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  }, [chatMsgs, artifacts, activeDevice, chatTid])
  const chatSharedMedia = useMemo(() => {
    const items: { url: string; ext: string; name: string; author: string; timestamp: string }[] = []
    const seen = new Set<string>()
    for (const m of chatMsgs) {
      const ref = m.text.match(/⟦(.+?)⟧/)?.[1]
      if (!ref || seen.has(ref)) continue
      seen.add(ref)
      const ext = ref.split('.').pop()?.toLowerCase() || ''
      const name = ref.split('/').pop() || ref
      items.push({ url: `/api/fileref?p=${encodeURIComponent(ref)}`, ext, name, author: m.author, timestamp: m.timestamp })
    }
    return items
  }, [chatMsgs])
  const chatMembersCount = chatMembersList.length
  const chatSharedLinks = useMemo(() => {
    const urls: string[] = []
    const seen = new Set<string>()
    for (const m of chatMsgs) {
      const ms = m.text.match(/https?:\/\/\S+/g)
      if (ms) for (const u of ms) if (!seen.has(u)) { seen.add(u); urls.push(u) }
    }
    const tidLow = (chatTid || '').trim().toLowerCase()
    if (tidLow) {
      for (const f of fileRows) {
        const rf = f.raw
        if (!rf || (activeDevice && rf.device !== activeDevice)) continue
        if (!rf.name.toLowerCase().startsWith('link_nhom_') || !rf.text_content) continue
        for (const ln of rf.text_content.split('\n').slice(1)) {
          const pts = ln.split(' | ')
          if (pts.length >= 4 && pts[2].trim().toLowerCase() === tidLow) {
            const ms = pts[3].match(/https?:\/\/\S+/g)
            if (ms) for (const u of ms) if (!seen.has(u)) { seen.add(u); urls.push(u) }
          }
        }
      }
    }
    return urls
  }, [chatMsgs, fileRows, activeDevice, chatTid])
  const chatTabFiles = useMemo(() => {
    const out: string[] = []
    const seen = new Set<string>()
    const tidLow = (chatTid || '').trim().toLowerCase()
    if (!tidLow) return out
    for (const f of fileRows) {
      const rf = f.raw
      if (!rf || (activeDevice && rf.device !== activeDevice)) continue
      if (!rf.name.toLowerCase().startsWith('tep_nhom_') || !rf.text_content) continue
      for (const ln of rf.text_content.split('\n').slice(1)) {
        const pts = ln.split(' | ')
        if (pts.length >= 4 && pts[2].trim().toLowerCase() === tidLow) {
          const nm = pts[3].trim()
          if (nm && !seen.has(nm)) { seen.add(nm); out.push(nm) }
        }
      }
    }
    return out
  }, [fileRows, activeDevice, chatTid])
  const [chatInfoSection, setChatInfoSection] = useState<'none' | 'photos' | 'videos' | 'files' | 'audio' | 'links' | 'gifs'>('none')
  const [showMemberSearch, setShowMemberSearch] = useState(false)
  const [memberQuery, setMemberQuery] = useState('')
  const chatInfoCounts = useMemo(() => {
    let photos = 0, videos = 0, files = 0, audio = 0, gifs = 0
    for (const m of chatMsgs) {
      const ref = m.text.match(/⟦(.+?)⟧/)?.[1] || ''
      const ext = ref.split('.').pop()?.toLowerCase() || ''
      const tl = m.text.toLowerCase()
      if (/^(jpe?g|png|webp|heic|jxl)$/.test(ext) || tl.includes('[ảnh]') || /(^|\s)ảnh(\s|$)/.test(tl)) photos++
      else if (/^(mp4|mov|m4v)$/.test(ext) || tl.includes('[video]') || /(^|\s)video(\s|$)/.test(tl)) videos++
      else if (/^(aac|m4a|amr|mp3|opus|ogg)$/.test(ext) || tl.includes('[tin nhắn thoại]') || tl.includes('[ghi âm]')) audio++
      else if (ext === 'gif' || tl.includes('nhãn dán') || tl.includes('[sticker')) gifs++
      else if (ref || tl.includes('[tệp')) files++
    }
    const tidLow = (chatTid || '').trim().toLowerCase()
    if (tidLow) {
      for (const f of fileRows) {
        const rf = f.raw
        if (!rf || (activeDevice && rf.device !== activeDevice)) continue
        if (!rf.name.toLowerCase().startsWith('thong_ke_') || !rf.text_content) continue
        for (const ln of rf.text_content.split('\n').slice(1)) {
          const pts = ln.split(' | ')
          if (pts.length >= 9 && pts[0].trim().toLowerCase() === tidLow) {
            return {
              photos: Number(pts[2]) || photos,
              videos: Number(pts[3]) || videos,
              files: Number(pts[4]) || (files + chatTabFiles.length),
              audio: (Number(pts[5]) || 0) + (Number(pts[6]) || 0) || audio,
              links: Number(pts[7]) || chatSharedLinks.length,
              gifs: Number(pts[8]) || gifs,
            }
          }
        }
      }
    }
    return { photos, videos, files: files + chatTabFiles.length, audio, links: chatSharedLinks.length, gifs }
  }, [chatMsgs, chatSharedLinks, chatTabFiles.length, fileRows, activeDevice, chatTid])
  const chatAppTheme = useMemo(() => {
    const rawSub = selectedSubCategory && selectedSubCategory !== 'all' ? selectedSubCategory : (selectedArtifact?.subCategory || 'Zalo')
    const sc = rawSub.toLowerCase()
    if (theme === 'dark') {
      return {
        name: sc.includes('telegram') ? 'Telegram' : sc.includes('messenger') ? 'Messenger' : (rawSub === 'all' ? 'Chat' : rawSub),
        bg: 'bg-[#040d21]/65',
        out: 'bg-[#0369a1]/85 text-[#eaf4ff] border border-sky-400/30',
        outTime: 'text-white/80',
        accent: 'bg-[#0284c7]',
        link: 'text-[#7dd3fc]',
      }
    }
    if (sc.includes('telegram')) return { name: 'Telegram', bg: 'bg-slate-100', out: 'bg-emerald-50 text-slate-900', outTime: 'text-emerald-700/70', accent: 'bg-[#0088cc]', link: 'text-[#0088cc]' }
    if (sc.includes('messenger')) return { name: 'Messenger', bg: 'bg-slate-50', out: 'bg-[#0084ff] text-white', outTime: 'text-white/75', accent: 'bg-[#0084ff]', link: 'text-[#0084ff]' }
    return { name: rawSub === 'all' ? 'Chat' : rawSub, bg: 'bg-slate-100', out: 'bg-sky-50 text-slate-900', outTime: 'text-slate-400', accent: 'bg-[#0068ff]', link: 'text-[#0284c7]' }
  }, [selectedSubCategory, selectedArtifact?.subCategory, theme])
  const [chatShow, setChatShow] = useState(500)
  const chatEnd = useRef<HTMLDivElement>(null)
  useEffect(() => {
    setChatShow(500)
    setChatMemberFilter('')
    requestAnimationFrame(() => chatEnd.current?.scrollIntoView({ block: 'end' }))
  }, [chatTid, viewMode])

  const midHidden = selectedCategory !== 'map' && viewMode === 'grid' && gridItems.length === 0 && filteredArtifacts.length > 0
  // bộ lọc gộp vào tiêu đề cột Chứng cứ (thay thanh FILTERS riêng)
  const filterLeft = (
    <>

            {/* Filter: Danh mục Artifacts */}
            <div className="relative inline-flex items-center">
              <select
                value={selectedCategory}
                onChange={(e) => {
                  setSelectedCategory(e.target.value)
                  setSelectedSubCategory('all')
                }}
                className="h-6 rounded bg-white text-[#111827] border border-slate-200 px-2 pr-6 text-xs appearance-none cursor-pointer focus:outline-none focus:border-[#0284c7]"
              >
                <option value="all" >{t('Artifacts: ')}{t('All types')}</option>
                <option value="chat" >{t('Messages & Chats (CHAT)')}</option>
                <option value="call" >{t('Call logs (CALLS)')}</option>
                <option value="contact" >{t('Contacts (CONTACTS)')}</option>
                {STORE.map((s) => <option key={s.key} value={`store:${s.key}`} >{L('Tệp:', 'File:')} {isVi ? s.label : s.en}</option>)}
              </select>
              <ChevronDown size={11} className="pointer-events-none absolute right-1.5 text-slate-500" />
            </div>

            {/* Bộ lọc Date & Tags */}
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500">{L("Từ", "From")}</span>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="h-6 rounded bg-white text-[#111827] border border-slate-200 px-1.5 text-xs cursor-pointer focus:outline-none focus:border-[#0284c7]"
            />
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500">{L("Đến", "To")}</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="h-6 rounded bg-white text-[#111827] border border-slate-200 px-1.5 text-xs cursor-pointer focus:outline-none focus:border-[#0284c7]"
            />
            <input
              type="text"
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
              placeholder={L('Địa điểm / GPS...', 'Location / GPS...')}
              title={L('Lọc theo tên địa điểm, địa chỉ, hoặc tọa độ GPS', 'Filter by place, address, or GPS coordinates')}
              className="h-6 w-24 xl:w-28 rounded bg-white text-[#111827] placeholder:text-[#0284c7]/70 border border-slate-200 px-2 text-xs focus:outline-none focus:border-[#0284c7]"
            />
            <button
              type="button"
              onClick={() => setOnlyHasGps((v) => !v)}
              title={L('Chỉ hiện mục có tọa độ GPS / địa điểm', 'Only show items with GPS / location')}
              className={`h-6 shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded border px-2 text-xs font-medium cursor-pointer transition-colors ${
                onlyHasGps ? 'bg-[#0284c7] border-[#0284c7] text-white' : 'bg-white border-slate-200 text-[#111827] hover:border-[#0284c7]'
              }`}
            >
              <MapPin size={11} />
              <span>{L('Có GPS', 'Has GPS')}</span>
            </button>

            {/* Bộ lọc đối tượng (kiểu app Ảnh iPhone) thay cho Người vật + QR + Thẻ: chỉ áp cho ảnh/video */}
            <div className="relative inline-flex items-center">
              <select
                value={objOn || 'all'}
                onChange={(e) => {
                  setObj(e.target.value)
                  // đối tượng chỉ có ở ảnh/video: đang xem Chat/Cuộc gọi/Danh bạ thì chuyển về Tất cả
                  if (e.target.value !== 'all' && !storeKey && selectedCategory !== 'all') {
                    setSelectedCategory('all')
                    setSelectedSubCategory('all')
                  }
                }}
                title={L("Lọc ảnh/video theo đối tượng nhận diện (tag AI, chữ OCR, GPS)", "Filter photos/videos by detected object (AI tag, OCR, GPS)")}
                className="h-6 rounded bg-white text-[#111827] border border-slate-200 px-2 pr-6 text-xs appearance-none cursor-pointer focus:outline-none focus:border-[#0284c7]"
              >
                <option value="all" >{L("Đối tượng: Tất cả", "Objects: All")} ({objCounts.all || 0})</option>
                {OBJ.map((o) => (
                  <option key={o.key} value={o.key} >{o.label} ({objCounts[o.key] || 0})</option>
                ))}
              </select>
              <ChevronDown size={11} className="pointer-events-none absolute right-1.5 text-slate-500" />
            </div>
          {/* Ô tìm kiếm Search + GO */}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              setActiveSearch(searchQuery)
            }}
            className="flex items-center gap-1"
          >
            <div className="relative flex items-center">
              <input
                type="text"
                placeholder={t('Type a search term...')}
                data-evidence-search
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-6 w-28 xl:w-36 rounded bg-white text-slate-900 placeholder:text-slate-400 px-2 text-xs border border-slate-300 focus:outline-none focus:ring-1 focus:ring-[#0284c7]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('')
                    setActiveSearch('')
                  }}
                  className="absolute right-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X size={12} />
                </button>
              )}
            </div>
            <button
              type="submit"
              className="h-6 px-2.5 rounded bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-semibold cursor-pointer"
            >
              {t('GO')}
            </button>
          </form>
    </>
  )

  return (
    <CaseShell caseName={name} active="evidence" deviceParam={rawDeviceParam || undefined} deviceLabel={activeDevice || rawDeviceParam || undefined}>
    <div className={`${theme === 'dark' ? 'case-hud ' : theme === 'light' ? 'case-hud-light ' : ''}flex flex-col flex-1 min-w-0 min-h-0 rounded-xl border border-line bg-[#f5f7fa] text-[#111827] font-sans overflow-hidden select-none`}>
      {/* =========================================================================
          ROW 1: MAGNET AXIOM TOP BAR
          ========================================================================= */}

      {/* Thông báo lỗi nếu có */}
      <ErrorToast msg={err ? `${L('Lỗi:', 'Error:')} ${err}` : ''} onClose={() => setErr('')} />

      {/* =========================================================================
          ROW 3: MAGNET AXIOM 3-PANE WORKSPACE
          ========================================================================= */}
      {midHidden && (
        <div className="h-9 shrink-0 px-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">{filterLeft}</div>
        </div>
      )}
      <div className="flex flex-1 min-h-0 overflow-hidden relative">
        {/* =====================================================================
            CỘT 1 (TRÁI): ARTIFACTS CATEGORIES TREE
            ===================================================================== */}
        <aside className="w-48 lg:w-[17%] lg:min-w-48 lg:max-w-64 shrink-0 bg-white border-r border-slate-200 flex flex-col overflow-hidden">
          {/* Tìm nút trong cây & nút quản lý thu thập */}
          <div className="p-2 border-b border-slate-200 bg-slate-50 space-y-1.5">
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={treeQ}
                onChange={(e) => setTreeQ(e.target.value)}
                placeholder={L('Tìm nút trong cây…', 'Search tree…')}
                className="h-7 w-full rounded-md border border-slate-300 bg-white pl-7 pr-2 text-xs text-slate-800 outline-none focus:border-[#0284c7]"
              />
            </div>
            <div className="flex items-center justify-between gap-1 text-[11px]">
              <button
                type="button"
                onClick={() => { navigate(`/cases/${encodeURIComponent(name)}`); setSelectedCategory('all'); setSelectedSubCategory('all'); setSrc('') }}
                className="inline-flex items-center gap-1 font-semibold text-[#0284c7] hover:underline truncate cursor-pointer"
                title={name}
              >
                <FolderOpen size={13} className="shrink-0" />
                <span className="truncate">{name} ({shownTotal.toLocaleString('vi')})</span>
              </button>
              <button
                type="button"
                {...hint(L('Thu thập','Acquire'))} onClick={() => navigate(`/cases/${encodeURIComponent(name)}/subjects?add=1`)}
                className="shrink-0 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 hover:border-[#0284c7] hover:text-[#0284c7] cursor-pointer"
              >
                <AcquireIcon size={16}/>
              </button>
            </div>
          </div>

          {/* Cây phân cấp: Hồ sơ -> Đối tượng -> Thiết bị */}
          {(() => {
            const devList = (devs && 'items' in devs ? devs.items : []).filter(d => !rawDeviceParam || (activeDevice && d.name === activeDevice))
            const needle = treeQ.trim().toLowerCase()
            const toggleNode = (k: string) => setTreeClosed(prev => ({ ...prev, [k]: !prev[k] }))
            const pickDevice = (dName: string, cat = 'devinfo') => {
              setSrc('')
              setSelectedCategory(cat)
              setSelectedSubCategory('all')
              navigate(`/cases/${encodeURIComponent(name)}?device=${encodeURIComponent(dName)}&category=devinfo`)
            }
            const unassignedDevs = devList.filter(d => !(d as any).subject_id)
            const renderDevNode = (d: Device) => {
              const { Icon } = deviceAppearance(d)
              const dLabel = (d as any).label || d.name
              if (needle && !dLabel.toLowerCase().includes(needle) && !d.name.toLowerCase().includes(needle)) return null
              const isOn = activeDevice === d.name
              return (
                <button
                  key={d.name}
                  type="button"
                  onClick={() => pickDevice(d.name, 'devinfo')}
                  className={`flex h-7 w-full items-center gap-1.5 rounded-md pl-6 pr-2 text-left text-xs transition-colors cursor-pointer ${
                    isOn ? 'bg-sky-50 text-[#0284c7] font-semibold' : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Icon size={13} className="shrink-0 text-[#0284c7]" />
                  <span className="truncate flex-1">{dLabel}</span>
                  <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">{(d.count ?? 0).toLocaleString('vi')}</span>
                </button>
              )
            }
            return (
              <div className="border-b border-slate-200 px-1.5 py-1.5 space-y-0.5 max-h-56 overflow-y-auto text-xs">
                {subjects.map(s => {
                  const sDevs = devList.filter(d => (d as any).subject_id === s.id)
                  const sMatch = !needle || s.name.toLowerCase().includes(needle) || sDevs.some(d => ((d as any).label || d.name).toLowerCase().includes(needle))
                  if (!sMatch || (rawDeviceParam && !sDevs.length)) return null
                  const sKey = `sub:${s.id}`
                  const isOpen = !treeClosed[sKey]
                  return (
                    <div key={sKey}>
                      <button
                        type="button"
                        onClick={() => toggleNode(sKey)}
                        className="flex h-7 w-full items-center gap-1.5 rounded-md px-1.5 text-left font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
                      >
                        <ChevronRight size={12} className={`shrink-0 text-slate-400 transition-transform ${isOpen ? 'rotate-90' : ''}`} />
                        <User size={13} className="shrink-0 text-amber-600" />
                        <span className="truncate flex-1">{s.name}</span>
                        <span className="font-mono text-[10px] text-slate-400">{sDevs.length}</span>
                      </button>
                      {isOpen && sDevs.map(renderDevNode)}
                    </div>
                  )
                })}
                {unassignedDevs.length > 0 && (
                  <div>
                    <button
                      type="button"
                      onClick={() => toggleNode('sub:unassigned')}
                      className="flex h-7 w-full items-center gap-1.5 rounded-md px-1.5 text-left font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
                    >
                      <ChevronRight size={12} className={`shrink-0 text-slate-400 transition-transform ${!treeClosed['sub:unassigned'] ? 'rotate-90' : ''}`} />
                      <HardDrive size={13} className="shrink-0 text-slate-400" />
                      <span className="truncate flex-1">{L('Thiết bị độc lập', 'Devices')}</span>
                      <span className="font-mono text-[10px] text-slate-400">{unassignedDevs.length}</span>
                    </button>
                    {!treeClosed['sub:unassigned'] && unassignedDevs.map(renderDevNode)}
                  </div>
                )}
              </div>
            )
          })()}

          {/* Danh sách các cây danh mục */}
          <div className="flex-1 overflow-y-auto p-1.5 space-y-1 text-xs">
            {/* Nhóm 3: Lưu trữ & Ứng dụng (đóng/mở gọn 1 dòng) */}
            <div className="pt-1 pb-0.5">
              <button
                type="button"
                onClick={() => setStoreOpen((v) => !v)}
                className="w-full flex items-center justify-between rounded-md border border-slate-200 bg-slate-50/80 px-2 py-1.5 text-left transition-colors hover:bg-slate-100 cursor-pointer"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <HardDrive size={13} className="shrink-0 text-slate-600" />
                  <span className="truncate text-xs font-semibold text-[#111827]">
                    {L('Lưu trữ', 'Storage')} · {fmtSize(storeStats.size)}
                  </span>
                </span>
                <ChevronDown size={13} className={`shrink-0 text-slate-500 transition-transform ${storeOpen || src ? 'rotate-180' : ''}`} />
              </button>

              {(storeOpen || Boolean(src)) && (
                <div className="mt-1 space-y-1 rounded-md border border-slate-200 bg-white p-1.5">
                  <div
                    className="flex h-1.5 gap-0.5 overflow-hidden rounded bg-slate-200"
                    role="img"
                    aria-label={STORE.filter((s) => storeStats.by[s.key].size).map((s) => `${s.label} ${fmtSize(storeStats.by[s.key].size)}`).join(', ') || 'Chưa có tệp'}
                  >
                    {STORE.filter((s) => storeStats.by[s.key].size > 0).map((s) => (
                      <div
                        key={s.key}
                        className="min-w-[2px]"
                        style={{ flexGrow: storeStats.by[s.key].size, backgroundColor: s.color }}
                        title={`${s.label}: ${fmtSize(storeStats.by[s.key].size)} (${Math.round((100 * storeStats.by[s.key].size) / storeStats.size)}%)`}
                      />
                    ))}
                  </div>
                  <div role="radiogroup" aria-label="Kiểu hiển thị" className="flex gap-3 px-1 py-0.5 text-xs text-slate-600">
                    {([['cloud', 'Cloud'], ['list', L('Bình thường', 'Normal')]] as const).map(([v, label]) => (
                      <label key={v} className="flex items-center gap-1 cursor-pointer">
                        <input type="radio" name="storeView" checked={storeView === v} onChange={() => setStoreView(v)} className="accent-[#0284c7]" />
                        {label}
                      </label>
                    ))}
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 px-0.5 pt-0.5">
                    {apps.map((ap) => {
                      const appOn = src === ap.src
                      const badge = ap.n >= 1000 ? `${(ap.n / 1000).toFixed(1)}k` : String(ap.n)
                      const shortName = ap.src.replace(/^com\.(google\.android\.apps\.|google\.android\.|android\.|heytap\.)/i, '')
                      return (
                        <button
                          key={ap.src}
                          type="button"
                          aria-pressed={appOn}
                          title={`${ap.src} · ${ap.n.toLocaleString('vi')} tệp · ${fmtSize(ap.size)}`}
                          onClick={() => {
                            setSrc(ap.by.chat || !(appOn && selectedCategory === 'all') ? ap.src : '')
                            setSelectedCategory(ap.by.chat ? 'store:chat' : 'all')
                            setSelectedSubCategory('all')
                          }}
                          className={`flex flex-col items-center gap-1 rounded-lg py-1 px-0.5 text-center transition-colors cursor-pointer ${
                            appOn ? 'bg-[#eceff4] shadow-[inset_0_0_0_1px_rgb(17_24_39/0.08)]' : 'hover:bg-slate-50'
                          }`}
                        >
                          <span className="flex h-8 w-8 items-center justify-center [&>svg]:h-8 [&>svg]:w-8">
                            {storageAppIcon(ap.src)}
                          </span>
                          <span className={`w-full truncate text-xs leading-tight ${appOn ? 'text-[#111827] font-medium' : 'text-slate-700'}`}>
                            {shortName}
                          </span>
                          <span className="font-mono text-xs leading-none tabular-nums text-slate-500">{badge}</span>
                        </button>
                      )
                    })}
                  </div>
                  {(() => {
                    const activeAp = apps.find((ap) => ap.src === src)
                    if (!activeAp || activeAp.by.chat) return null
                    return (
                      <div className="mt-1 flex flex-wrap gap-1 rounded-md border border-slate-200 bg-slate-50/70 p-1">
                        {STORE.filter((s) => activeAp.by[s.key]).map((s) => {
                          const [n, size] = activeAp.by[s.key]
                          const on = selectedCategory === `store:${s.key}`
                          return (
                            <button
                              key={s.key}
                              type="button"
                              title={`${s.label}: ${n} tệp · ${fmtSize(size)}`}
                              onClick={() => {
                                setSelectedCategory(`store:${s.key}`)
                                setSelectedSubCategory('all')
                              }}
                              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium transition-colors cursor-pointer ${
                                on ? 'bg-[#0284c7] text-white' : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: on ? '#fff' : s.color }} aria-hidden="true" />
                              <span>{s.label}</span>
                              <span className={`tabular-nums text-xs ${on ? 'text-white/90' : 'text-slate-400'}`}>{n}</span>
                            </button>
                          )
                        })}
                      </div>
                    )
                  })()}
                </div>
              )}
            </div>


            {/* Danh mục: danh sách dòng gọn, số đếm mono bên phải; mục đang chọn là một bậc bề mặt */}
            {(() => {
              const HUE: Record<string, string> = { chat: '#38bdf8', call: '#34d399', contact: '#fbbf24', map: '#fb7185', network: '#0284c7', health: '#ec4899', activity: '#8b5cf6', account: '#f59e0b', system_rec: '#64748b', browser: '#0ea5e9', share: '#10b981', recovered_rec: '#d97706' }
              const hueOf = (k: string): string => HUE[k] ?? STORE.find((s) => s.key === k)?.color ?? '#94a3b8'
              const row = (key: string, icon: ReactNode, label: string, cnt: number, active: boolean, onClick: () => void) => (
                <button
                  key={key}
                  type="button"
                  title={`${label}: ${cnt.toLocaleString('vi')}`}
                  onClick={onClick}
                  aria-current={active ? 'true' : undefined}
                  className={`flex h-8 w-full items-center gap-2.5 rounded-lg px-2 text-left text-sm transition-colors cursor-pointer ${
                    active ? 'bg-[#eceff4] font-medium text-[#111827]' : 'text-slate-700 hover:bg-slate-50'
                  } ${cnt === 0 ? 'opacity-50' : ''}`}
                  style={active ? { boxShadow: `inset 2px 0 0 ${hueOf(key)}` } : undefined}
                >
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center" style={{ color: hueOf(key) }}>{icon}</span>
                  <span className="min-w-0 flex-1 truncate">{label}</span>
                  <span className="shrink-0 font-mono text-xs tabular-nums text-slate-500" style={{ color: active ? hueOf(key) : undefined }}>{cnt.toLocaleString('vi')}</span>
                </button>
              )
              const ic = { size: 16, strokeWidth: 1.5 }
              const records = [
                { key: 'chat', label: L('Tin nhắn', 'Messages'), cnt: categoryCounts.c.chat || 0, icon: <MessageSquare {...ic} />, go: () => { setSrc(''); setSelectedCategory('chat'); setSelectedSubCategory('all') } },
                { key: 'call', label: L('Cuộc gọi', 'Calls'), cnt: categoryCounts.c.call || 0, icon: <PhoneCall {...ic} />, go: () => { setSrc(''); setSelectedCategory('call'); setSelectedSubCategory('all') } },
                { key: 'contact', label: L('Danh bạ', 'Contacts'), cnt: categoryCounts.c.contact || 0, icon: <Users {...ic} />, go: () => { setSrc(''); setSelectedCategory('contact'); setSelectedSubCategory('all') } },
                { key: 'map', label: L('Vị trí', 'Locations'), cnt: locPoints.length, icon: <MapPin {...ic} />, go: () => { setSrc(''); setSelectedCategory('map'); setSelectedSubCategory('all'); setFocusPt(null) } },
                { key: 'account', label: L('Tài khoản & Quyền', 'Accounts & Permissions'), cnt: categoryCounts.c.account || 0, icon: <Users {...ic} />, go: () => { setSrc(''); setSelectedCategory('account'); setSelectedSubCategory('all') } },
                { key: 'health', label: L('Sức khỏe & Cảm biến', 'Health & Sensors'), cnt: categoryCounts.c.health || 0, icon: <Smile {...ic} />, go: () => { setSrc(''); setSelectedCategory('health'); setSelectedSubCategory('all') } },
                { key: 'share', label: L('Chia sẻ ngoại tuyến', 'Offline Share (BT/AirDrop)'), cnt: categoryCounts.c.share || 0, icon: <Repeat {...ic} />, go: () => { setSrc(''); setSelectedCategory('share'); setSelectedSubCategory('all') } },
                { key: 'network', label: L('Mạng, Wi-Fi & BT', 'Network, Wi-Fi & BT'), cnt: categoryCounts.c.network || 0, icon: <Network {...ic} />, go: () => { setSrc(''); setSelectedCategory('network'); setSelectedSubCategory('all') } },
                { key: 'activity', label: L('Hoạt động, Lịch & Pin', 'Activity, Events & Power'), cnt: categoryCounts.c.activity || 0, icon: <Layers {...ic} />, go: () => { setSrc(''); setSelectedCategory('activity'); setSelectedSubCategory('all') } },
                { key: 'browser', label: L('Trình duyệt & WebKit', 'Browsers & WebKit'), cnt: categoryCounts.c.browser || 0, icon: <Bookmark {...ic} />, go: () => { setSrc(''); setSelectedCategory('browser'); setSelectedSubCategory('all') } },
                { key: 'system_rec', label: L('Ứng dụng, Từ điển & EXIF', 'Apps, Dict & EXIF'), cnt: categoryCounts.c.system_rec || 0, icon: <FolderOpen {...ic} />, go: () => { setSrc(''); setSelectedCategory('system_rec'); setSelectedSubCategory('all') } },
                { key: 'recovered_rec', label: L('SQLite / Thùng rác / Cache OTT', 'SQLite / Trash / OTT Cache'), cnt: categoryCounts.c.recovered_rec || 0, icon: <Archive {...ic} />, go: () => { setSrc(''); setSelectedCategory('recovered_rec'); setSelectedSubCategory('all') } },
              ].filter((it) => it.cnt > 0 || selectedCategory === it.key)
              const stores = STORE.filter((st) => st.key !== 'chat' && st.key !== 'apk' && ((storeStats.by[st.key]?.n ?? 0) > 0 || selectedCategory === `store:${st.key}`))
              const storeIcon = (k: string) =>
                k === 'image' ? <ImageIcon {...ic} /> :
                k === 'video' ? <Film {...ic} /> :
                k === 'audio' ? <Headphones {...ic} /> :
                k === 'document' ? <FileText {...ic} /> :
                k === 'archive' ? <Archive {...ic} /> :
                <Layers {...ic} />
              const head = (t: string) => <div className="px-2 pb-1 pt-4 text-xs font-medium text-slate-500 first:pt-2">{t}</div>
              const devItems = (devs && 'items' in devs ? devs.items : [])
              const visibleDevs = devItems.filter((d) => !activeDevice || d.name === activeDevice)
              const recByKey = Object.fromEntries(records.map((r) => [r.key, r]))
              const storeByKey = Object.fromEntries(stores.map((s) => [s.key, s]))
              const trCnt = artifacts.filter((a) => {
                if (activeDevice && a.raw?.device !== activeDevice) return false
                const p = (a.raw?.path || '').toLowerCase()
                const tg = a.raw?.tags
                const hasTr = Array.isArray(tg) ? (tg as string[]).includes('trashed') : typeof tg === 'string' && tg.includes('trashed')
                return hasTr || /(\/\.trashed-|\/\.trash|\/\.thumbnails\/)/.test(p)
              }).length
              const renderStore = (k: StoreKey, customLabel?: string) => {
                const st = storeByKey[k]
                if (!st) return null
                const fullLabel = customLabel || (isVi ? st.label : st.en)
                const label = st.key === 'document' && !customLabel ? L('Tài liệu', 'Documents') : fullLabel
                return row(st.key, storeIcon(st.key), label, storeStats.by[st.key]?.n ?? 0, selectedCategory === `store:${st.key}` && selectedSubCategory !== '__trashed__' && !src,
                  () => { setSrc(''); setSelectedCategory(`store:${st.key}`); setSelectedSubCategory('all') })
              }
              return (
                <div className="flex flex-col gap-0.5" style={sideDone.st && sideDone.loc && !!devs && !loading ? undefined : { visibility: 'hidden' }}>
                  {head(L('01. Thông tin thiết bị', '01. Device Information'))}
                  {row('devinfo', <Smartphone {...ic} />, L('Thông tin thiết bị', 'Device Info'), visibleDevs.length, selectedCategory === 'devinfo' && !src, () => { setSrc(''); setSelectedCategory('devinfo'); setSelectedSubCategory('all') })}

                  {(recByKey.contact || storeByKey.appdata) && head(L('02. Dữ liệu người dùng', '02. User Data'))}
                  {recByKey.contact && row('contact', recByKey.contact.icon, recByKey.contact.label, recByKey.contact.cnt, selectedCategory === 'contact' && !src, recByKey.contact.go)}
                  {recByKey.account && row('account', recByKey.account.icon, recByKey.account.label, recByKey.account.cnt, selectedCategory === 'account' && !src, recByKey.account.go)}
                  {recByKey.health && row('health', recByKey.health.icon, recByKey.health.label, recByKey.health.cnt, selectedCategory === 'health' && !src, recByKey.health.go)}
                  {renderStore('appdata')}

                  {(recByKey.chat || recByKey.call) && head(L('03. Liên lạc', '03. Communication'))}
                  {recByKey.chat && row('chat', recByKey.chat.icon, recByKey.chat.label, recByKey.chat.cnt, selectedCategory === 'chat' && !src, recByKey.chat.go)}
                  {recByKey.call && row('call', recByKey.call.icon, recByKey.call.label, recByKey.call.cnt, selectedCategory === 'call' && !src, recByKey.call.go)}
                  {recByKey.share && row('share', recByKey.share.icon, recByKey.share.label, recByKey.share.cnt, selectedCategory === 'share' && !src, recByKey.share.go)}

                  {head(L('04. Ứng dụng & mạng xã hội', '04. Applications & OTT'))}
                  <AppCountGrid
                    tiles
                    hide={['photo', 'video', 'audio', 'doc', 'archive', 'call', 'map', 'sms']}
                    counts={appCounts}
                    lang={lang}
                    picked={selectedCategory.startsWith('app:') ? selectedCategory.slice(4) : ''}
                    onPick={(k, label) => { setSrc(''); setAppLabel(label); setSelectedCategory(`app:${k}`); setSelectedSubCategory('all') }}
                  />
                  {renderStore('apk')}

                  {(storeByKey.image || storeByKey.video || storeByKey.audio) && head(L('05. Hình ảnh, video, âm thanh', '05. Media'))}
                  {renderStore('image')}
                  {renderStore('video')}
                  {renderStore('audio')}

                  {recByKey.map && head(L('06. Dữ liệu vị trí', '06. Location'))}
                  {recByKey.map && row('map', recByKey.map.icon, recByKey.map.label, recByKey.map.cnt, selectedCategory === 'map' && !src, recByKey.map.go)}

                  {(storeByKey.document || storeByKey.archive || storeByKey.system || storeByKey.other) && head(L('07. Hệ thống & tệp tin', '07. System & Files'))}
                  {recByKey.network && row('network', recByKey.network.icon, recByKey.network.label, recByKey.network.cnt, selectedCategory === 'network' && !src, recByKey.network.go)}
                  {recByKey.activity && row('activity', recByKey.activity.icon, recByKey.activity.label, recByKey.activity.cnt, selectedCategory === 'activity' && !src, recByKey.activity.go)}
                  {recByKey.browser && row('browser', recByKey.browser.icon, recByKey.browser.label, recByKey.browser.cnt, selectedCategory === 'browser' && !src, recByKey.browser.go)}
                  {recByKey.system_rec && row('system_rec', recByKey.system_rec.icon, recByKey.system_rec.label, recByKey.system_rec.cnt, selectedCategory === 'system_rec' && !src, recByKey.system_rec.go)}
                  {renderStore('document')}
                  {renderStore('archive')}
                  {renderStore('system')}
                  {renderStore('other')}

                  {head(L('08. Bảo mật & chứng cứ', '08. Security & Evidence'))}
                  {(() => {
                    const recAll = artifacts.filter((a) => (!activeDevice || a.raw?.device === activeDevice) && isRecoveredArtifact(a)).length
                    const extAll = Math.max(0, artifacts.filter((a) => !activeDevice || a.raw?.device === activeDevice).length - recAll)
                    return (
                      <>
                        {row('all-ev', <ShieldCheck {...ic} />, L('Toàn bộ chứng cứ', 'All Evidence'), shownTotal, originFilter === 'all' && selectedCategory === 'all' && selectedSubCategory !== '__trashed__' && !src, () => { setSrc(''); setOriginFilter('all'); setSelectedCategory('all'); setSelectedSubCategory('all') })}
                        {row('ext-ev', <Layers {...ic} />, L('Dữ liệu trích xuất', 'Extracted Data'), extAll, originFilter === 'extracted', () => { setSrc(''); setOriginFilter('extracted'); setSelectedCategory('all'); setSelectedSubCategory('all') })}
                        {recByKey.recovered_rec && row('recovered_rec', recByKey.recovered_rec.icon, recByKey.recovered_rec.label, recByKey.recovered_rec.cnt, selectedCategory === 'recovered_rec' && !src, recByKey.recovered_rec.go)}
                        {row('rec-ev', <Archive {...ic} />, L('Dữ liệu khôi phục', 'Recovered Data'), recAll, originFilter === 'recovered', () => { setSrc(''); setOriginFilter('recovered'); setSelectedCategory('all'); setSelectedSubCategory('all') })}
                        {trCnt > 0 && row('trashed', <Trash2 {...ic} />, L('Đã xóa gần đây', 'Recently deleted'), trCnt, selectedSubCategory === '__trashed__', () => { setSrc(''); setOriginFilter('all'); setSelectedCategory('all'); setSelectedSubCategory('__trashed__') })}
                      </>
                    )
                  })()}
                </div>
              )
            })()}

          </div>

          {/* Footer Cột trái */}
          <div className="h-8 px-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500">
            <span className="truncate">{activeDevice || t('Devices')}</span>
            <span className="text-[#0284c7] font-semibold" title={files.length < fileTotal ? 'Đang hiện các tệp mới nhất' : undefined}>{files.length < fileTotal ? `${files.length}/${fileTotal}` : files.length} {L('tệp', 'files')}</span>
          </div>
        </aside>

        {/* =====================================================================
            CỘT 2 (GIỮA): EVIDENCE GRID / CONVERSATION VIEW
            ===================================================================== */}
        <section className="flex-1 flex flex-col min-w-0 bg-white overflow-hidden border-r border-slate-200">
          {/* Header Cột giữa */}
          <div className="h-9 px-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 text-xs">
            <div className="flex min-w-0 items-center gap-2 overflow-x-auto scrollbar-none">
              <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-[11px] shrink-0">
                {([
                  ['all', L('Tất cả', 'All')],
                  ['extracted', L('Trích xuất', 'Extracted')],
                  ['recovered', L('Khôi phục', 'Recovered')],
                ] as const).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setOriginFilter(k)}
                    className={`px-2 py-0.5 rounded font-medium cursor-pointer ${
                      originFilter === k
                        ? k === 'recovered' ? 'bg-amber-600 text-white' : 'bg-[#0284c7] text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              {activeSearch && (
                <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-xs font-medium">
                  {L("Lọc:", "Filter:")} "{activeSearch}"
                </span>
              )}
              {filterLeft}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
            {/* Một nút chuyển vòng chế độ xem: Column -> Grid -> Conversation -> Column */}
            {availViews.length > 1 && ((selectedCategory === 'all' && (!src || !!(apps.find((x) => x.src === src)?.by.image || apps.find((x) => x.src === src)?.by.video || apps.find((x) => x.src === src)?.by.chat))) || selectedCategory === 'chat' || selectedCategory === 'media' || storeKey === 'chat' || storeKey === 'image' || storeKey === 'video') && (
              <button
                type="button"
                onClick={() => setViewMode(nextView)}
                title={`Bấm để chuyển sang ${t(VIEW_LABEL[nextView])}`}
                className="h-6 px-2.5 rounded text-xs font-medium transition-colors cursor-pointer flex items-center gap-1 bg-[#0284c7] hover:bg-[#0369a1] text-white shadow-xs"
              >
                {effectiveViewMode === 'grid' ? <LayoutGrid size={12} /> : effectiveViewMode === 'conversation' ? <MessageSquare size={12} /> : <Rows3 size={12} />}
                <span>{t(VIEW_LABEL[effectiveViewMode])}</span>
                <Repeat size={11} className="opacity-70" />
              </button>
            )}
            </div>
          </div>
          {['network', 'health', 'activity', 'account', 'system_rec', 'browser', 'share', 'recovered_rec'].includes(selectedCategory) && (() => {
            const subs = Array.from(new Set(artifacts.filter(a => a.category === selectedCategory && (!activeDevice || a.raw?.device === activeDevice)).map(a => a.subCategory)))
            if (subs.length <= 1) return null
            return (
              <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-slate-200 bg-white px-3 py-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => setSelectedSubCategory('all')}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium cursor-pointer ${selectedSubCategory === 'all' ? 'bg-[#0284c7] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
                >
                  {L('Tất cả', 'All')}
                </button>
                {subs.map((sub) => (
                  <button
                    key={sub}
                    type="button"
                    onClick={() => setSelectedSubCategory(sub)}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium cursor-pointer ${selectedSubCategory === sub ? 'bg-[#0284c7] text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
                  >
                    <span>{sub}</span>
                    <span className="tabular-nums opacity-80">{categoryCounts.sub[sub] || 0}</span>
                  </button>
                ))}
              </div>
            )
          })()}
          {selectedCategory === 'call' && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-1.5 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { sub: 'all', label: L('Tất cả', 'All'), cnt: categoryCounts.c.call || 0 },
                  { sub: 'Outgoing call', label: L('Gọi đi', 'Outgoing'), cnt: categoryCounts.sub['Outgoing call'] || 0 },
                  { sub: 'Incoming call', label: L('Gọi đến', 'Incoming'), cnt: categoryCounts.sub['Incoming call'] || 0 },
                ].map((opt) => {
                  const on = selectedSubCategory === opt.sub
                  return (
                    <button
                      key={opt.sub}
                      type="button"
                      onClick={() => setSelectedSubCategory(opt.sub)}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition-colors cursor-pointer ${
                        on
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80'
                      }`}
                    >
                      <span>{opt.label}</span>
                      <span className={`tabular-nums text-xs ${on ? 'text-white/90' : 'text-slate-500'}`}>{opt.cnt}</span>
                    </button>
                  )
                })}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-slate-600">
                <button
                  type="button"
                  onClick={() => setCallSort((v) => (v === 'desc' ? 'asc' : 'desc'))}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                  title={L('Đổi thứ tự thời gian', 'Toggle time order')}
                >
                  <span>{callSort === 'desc' ? L('Mới nhất ↓', 'Newest ↓') : L('Cũ nhất ↑', 'Oldest ↑')}</span>
                </button>
                <span className="text-slate-400">|</span>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  aria-label={L('Từ ngày', 'From date')}
                  className="h-6 rounded border border-slate-200 bg-white px-1.5 text-xs text-slate-700 outline-none focus:border-[#0284c7]"
                />
                <span className="text-slate-400">–</span>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  aria-label={L('Đến ngày', 'To date')}
                  className="h-6 rounded border border-slate-200 bg-white px-1.5 text-xs text-slate-700 outline-none focus:border-[#0284c7]"
                />
                {(dateFrom || dateTo) && (
                  <button
                    type="button"
                    onClick={() => { setDateFrom(''); setDateTo('') }}
                    className="rounded px-1.5 py-0.5 text-xs text-rose-600 hover:bg-rose-50 cursor-pointer"
                  >
                    {L('Xoá', 'Clear')}
                  </button>
                )}
              </div>
            </div>
          )}
          {src && (() => {
            const ap = apps.find((x) => x.src === src)
            if (!ap?.by.chat) return null
            return (
              <div role="radiogroup" aria-label={`Lọc trong ${src}`} className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-slate-200 bg-white px-3 py-1.5 text-xs">
                <span className="mr-1 font-semibold text-[#111827]">{src}</span>
                {STORE.filter((s) => ap.by[s.key]).map((s) => {
                  const on = storeKey === s.key
                  return (
                    <button
                      key={s.key}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => {
                        setSelectedCategory(`store:${s.key}`)
                        setSelectedSubCategory('all')
                        if (s.key !== 'chat' && viewMode === 'conversation') setViewMode(s.key === 'image' || s.key === 'video' ? 'grid' : 'column')
                      }}
                      className={`cursor-pointer rounded-full border px-2.5 py-0.5 transition-colors ${on ? 'border-[#0068ff] bg-[#0068ff] text-white' : 'border-slate-200 text-slate-600 hover:bg-slate-100'}`}
                    >
                      {s.key === 'chat' ? L('Hội thoại', 'Chats') : (isVi ? s.label : s.en)} <span className="tabular-nums opacity-75">{ap.by[s.key][0]}</span>
                    </button>
                  )
                })}
              </div>
            )
          })()}

          {/* Vùng hiển thị bảng dữ liệu chứng cứ */}
          <div className="flex-1 overflow-auto">
            {(srvMode ? (!srv && srvBusy) : loading) ? (
              <div className="flex h-full items-center justify-center"><ForensicLoader label={L('Đang nạp dữ liệu chứng cứ…', 'Loading case evidence…')} /></div>
            ) : selectedCategory === 'devinfo' ? (
              <div className="p-4 sm:p-6 space-y-4 bg-white min-h-full">
                {(devs && 'items' in devs ? devs.items : []).filter((d) => !activeDevice || d.name === activeDevice).length === 0 ? (
                  <div className="p-12 text-center text-xs text-slate-400">{L('Chưa có thiết bị nào', 'No devices')}</div>
                ) : (
                  (devs && 'items' in devs ? devs.items : []).filter((d) => !activeDevice || d.name === activeDevice).map((d) => {
                    const photo = modelPhoto(d)
                    const { Icon, text, ios, brand, label } = deviceAppearance(d)
                    const info = (d.info || {}) as Record<string, any>
                    const rows: [string, string][] = [
                      [L('Tên thiết bị', 'Device Name'), info.name || (d as any).label || d.name],
                      [L('Hãng sản xuất', 'Brand'), info.brand || info.manufacturer || '—'],
                      ['Model', info.model || '—'],
                      [L('Hệ điều hành', 'OS'), info.os || '—'],
                      ['SDK / API', info.sdk ? String(info.sdk) : '—'],
                      [L('Bản vá bảo mật', 'Security Patch'), info.patch || '—'],
                      ['Build ID', info.build || '—'],
                      ['Serial', info.serial || '—'],
                      ['IMEI', info.imei || '—'],
                      [L('Số điện thoại', 'Phone'), info.phone || '—'],
                      [L('Nhà mạng / SIM', 'Carrier'), info.sim || '—'],
                      [L('Kiến trúc CPU', 'CPU ABI'), info.cpu_abi || '—'],
                      ['Board / Hardware', [info.board, info.hardware].filter(Boolean).join(' / ') || '—'],
                      [L('Mã hóa (Crypto)', 'Encryption'), info.crypto || '—'],
                      [L('Ngôn ngữ / Múi giờ', 'Locale / Timezone'), [info.locale, info.timezone].filter(Boolean).join(' · ') || '—'],
                      ['Wi-Fi MAC', info.wifi_mac || '—'],
                      ['Bluetooth MAC', info.bt_mac || '—'],
                      ['Baseband', info.baseband || '—'],
                      ['UDID / ICCID', [info.udid, info.iccid].filter(Boolean).join(' / ') || '—'],
                      [L('Dung lượng lưu trữ', 'Storage'), info.storage_total ? `${fmtSize(info.storage_free || 0)} ${L('trống', 'free')} / ${fmtSize(info.storage_total)}` : fmtSize(d.size || 0)],
                      [L('Tổng tệp đã trích xuất', 'Extracted Files'), (d.count ?? 0).toLocaleString('vi')],
                    ]
                    return (
                      <div key={d.name} className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            {photo ? (
                              <img className="h-[42px] w-[42px] shrink-0 object-contain mix-blend-multiply"
                                src={`/device-models/${photo}.jpg`}
                                alt={L('Ảnh minh họa mẫu máy', 'Model reference image')}
                                title={L('Ảnh minh họa mẫu máy, màu thực tế có thể khác', 'Model reference image, actual color may vary')} />
                            ) : (
                              <div className="h-[42px] w-[42px] shrink-0 flex items-center justify-center">
                                <DeviceThumb
                                  name={info.name || (d as any).label || d.name}
                                  serial={d.serial}
                                  ios={ios}
                                  type={d.type}
                                  className="h-[42px] w-[42px]"
                                />
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="font-semibold text-base text-slate-900 truncate">{info.name || (d as any).label || d.name}</div>
                              <div className="text-xs text-slate-500">{d.name} · {label === 'Tablet' ? L('Máy tính bảng', 'Tablet') : t(label)}</div>
                            </div>
                          </div>
                          <span className="rounded-full bg-sky-500/10 text-[#0284c7] px-2.5 py-0.5 text-xs font-mono font-semibold">
                            {(d.count ?? 0).toLocaleString('vi')} {L('tệp', 'files')} · {fmtSize(d.size || 0)}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 divide-y md:divide-y-0 md:gap-px bg-slate-100">
                          {rows.map(([k, v]) => (
                            <div key={k} className="bg-white px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                              <span className="text-slate-500 shrink-0">{k}</span>
                              <span className="font-mono text-slate-900 font-medium text-right truncate" title={v}>{v}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )
                  })
                )}
              </div>
            ) : selectedCategory.startsWith('app:') ? (
              <AppFileList key={`${selectedCategory}|${activeDevice}`} collection={name ?? ''} device={activeDevice} app={selectedCategory.slice(4)} label={appLabel} lang={lang} selectedId={appFile?.id ?? null} onSelect={setAppFile} />
            ) : selectedCategory === 'map' ? (
              <div className="flex h-full flex-col overflow-hidden bg-white">
                <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs">
                  <span className="font-semibold text-[#111827]">{L('Vị trí & Tọa độ', 'Locations')} ({locPoints.length})</span>
                  {focusPt !== null && (
                    <button type="button" onClick={() => setFocusPt(null)} className="cursor-pointer rounded border border-slate-300 bg-white px-2 py-0.5 text-xs text-slate-700 hover:bg-slate-100">
                      {L('Xem toàn bộ tuyến', 'Fit all points')}
                    </button>
                  )}
                </div>
                {locPoints.length === 0 ? (
                  <div className="flex flex-1 items-center justify-center p-8 text-xs text-slate-500">
                    {L('Chưa có dữ liệu tọa độ (EXIF ảnh, vị trí thiết bị hoặc Google Timeline).', 'No location data yet.')}
                  </div>
                ) : (
                  <div ref={mapEl} className="min-h-0 flex-1 w-full bg-slate-100 flex items-center justify-center text-xs text-slate-500">
                    {L('Đang tải bản đồ OpenStreetMap…', 'Loading OpenStreetMap…')}
                  </div>
                )}
              </div>
            ) : filteredArtifacts.length === 0 ? (
              <div className="p-12 text-center text-slate-400 text-xs">
                {L('Không có dữ liệu phù hợp', 'No matching records')}
              </div>
            ) : effectiveViewMode === 'grid' ? (
              gridItems.length === 0 ? (
                <div className="p-12 text-center text-slate-400 text-xs space-y-2"><p>{L("Không có ảnh/video nào trong bộ lọc hiện tại.", "No photos or videos match the current filter.")}</p><button type="button" onClick={() => setViewMode('column')} className="rounded bg-[#0284c7] hover:bg-[#0369a1] text-white px-3 py-1 text-xs font-medium cursor-pointer">{L("Chuyển sang Column view", "Switch to Column view")}</button></div>
              ) : (
                <div className="pb-2">
                  {gridGroups.map((grp) => (
                    <section key={grp.key}>
                      <div className="sticky top-0 z-10 flex items-center justify-between bg-white/92 backdrop-blur-xs border-b border-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-800">
                        <span>{grp.label}</span>
                        <span className="font-mono text-[11px] font-normal text-slate-500 tabular-nums">{grp.items.length}</span>
                      </div>
                      <div className="grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-0.5 p-0.5">
                        {grp.items.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            title={`${item.displayName} • ${item.timestamp}`}
                            onClick={() => setSelectedArtifactId(item.id)}
                        onDoubleClick={() => { if (gridItems.some(g=>g.id===item.id)) setLightbox(true); else if (item.raw) setAppFile(item.raw) }}
                        onContextMenu={e => {
                          e.preventDefault()
                          setSelectedArtifactId(item.id)
                          setContextAt({x:Math.min(e.clientX,window.innerWidth-232),y:Math.min(e.clientY,window.innerHeight-130)})
                        }}
                            onKeyDown={e=>{if(e.key==='Enter'){setSelectedArtifactId(item.id);setLightbox(true)}}}
                            className={`relative aspect-square overflow-hidden bg-slate-200 cursor-pointer ${
                              selectedArtifact?.id === item.id ? 'outline-2 -outline-offset-2 outline-[#0284c7]' : ''
                            }`}
                          >
                            {item.raw?.thumb_url ? (
                              <img src={item.raw.thumb_url} alt={item.displayName} loading="lazy" className="h-full w-full object-cover" />
                            ) : (
                              <span className="flex h-full items-center justify-center text-slate-400"><ImageIcon size={22} /></span>
                            )}
                            {item.raw?.kind === 'video' && <Play size={14} className="absolute bottom-1 right-1 fill-white text-white drop-shadow" />}
                          </button>
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              )
            ) : effectiveViewMode === 'conversation' && allowConversation && conversationThreads.length > 0 ? (
              /* Conversation View */
              <div className="flex h-full">
                {/* Danh sách hội thoại */}
                <div className="w-68 shrink-0 border-r border-slate-200 bg-white overflow-y-auto">
                  <div className="sticky top-0 z-10 bg-white border-b border-slate-200 p-2">
                    <input
                      type="text"
                      value={threadSearch}
                      onChange={(e) => setThreadSearch(e.target.value)}
                      placeholder={L('Tìm kiếm cuộc trò chuyện...', 'Search conversations...')}
                      className="w-full rounded-full bg-slate-100 px-3 py-1.5 text-xs text-slate-700 outline-none focus:ring-1 focus:ring-[#0068ff]"
                    />
                  </div>
                  <div className="p-1.5 space-y-0.5">
                  {conversationThreads
                    .filter((th) => !threadSearch.trim() || th.title.toLowerCase().includes(threadSearch.trim().toLowerCase()) || th.lastMsg.toLowerCase().includes(threadSearch.trim().toLowerCase()))
                    .map((th) => {
                    const isThreadActive =
                      (activeThreadId || selectedArtifact?.threadId) === th.threadId
                    return (
                      <button
                        key={th.threadId}
                        type="button"
                        onClick={() => {
                          setActiveThreadId(th.threadId)
                          const firstOfThread = filteredArtifacts.find(
                            (a) => a.threadId === th.threadId || a.chatId === th.threadId
                          )
                          if (firstOfThread) setSelectedArtifactId(firstOfThread.id)
                        }}
                        className={`w-full text-left p-2 rounded border transition-colors cursor-pointer flex items-start gap-2 ${
                          isThreadActive
                            ? 'bg-[#0284c7]/10 border-[#0284c7] text-[#0284c7] shadow-xs'
                            : 'bg-white border-slate-200 hover:border-slate-300 text-slate-700'
                        }`}
                      >
                        <div
                          className="relative h-9 w-9 rounded-full flex items-center justify-center shrink-0 text-xs font-semibold text-white"
                          style={{ backgroundColor: avatarColor(th.title) }}
                        >
                          {initials(th.title)}
                          {chatAppBadge(th.app)}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-semibold text-xs truncate">
                              {th.title}
                            </span>
                            <span className="text-xs text-slate-400 shrink-0">{th.timestamp.slice(11, 16) || th.count}</span>
                          </div>
                          <div className="flex items-center justify-between gap-1 mt-0.5">
                            <p className="text-xs text-slate-500 truncate">{th.lastMsg}</p>
                            <span className="rounded-full bg-slate-100 px-1.5 text-xs text-slate-500 shrink-0">{th.count}</span>
                          </div>
                        </div>
                      </button>
                    )
                  })}
                  </div>
                </div>

                {/* Luồng tin nhắn trong hội thoại: giao diện theo đúng app (Zalo / Telegram / Messenger) */}
                <div className={`flex min-w-0 flex-1 flex-col ${chatAppTheme.bg}`}>
                  <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-white px-3.5">
                    <button
                      type="button"
                      onClick={() => setShowChatInfo((v) => !v)}
                      title={L('Bấm để xem thông tin hội thoại & thành viên', 'Click for chat info & members')}
                      className="flex items-center gap-2.5 min-w-0 text-left rounded-lg px-1.5 py-1 -ml-1.5 hover:bg-slate-100 transition-colors cursor-pointer"
                    >
                      <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white" style={{ backgroundColor: avatarColor(chatTid || '?') }}>
                        {initials(chatTid || '?')}
                        {chatAppBadge(selectedArtifact?.subCategory || chatAppTheme.name)}
                      </div>
                      <div className="min-w-0">
                        <h3 className="truncate text-[13px] font-semibold text-slate-800 flex items-center gap-1">
                          <span>{chatTid || L('Chọn một hội thoại', 'Select a conversation')}</span>
                          <ChevronRight size={13} className={`text-slate-400 transition-transform ${showChatInfo ? 'rotate-90' : ''}`} />
                        </h3>
                        <p className="text-xs text-slate-500">
                          {chatAppTheme.name}
                          {chatMembersCount >= 3 ? ` · ${chatMembersCount} thành viên` : ''}
                          {` · ${chatMsgs.length.toLocaleString(isVi ? 'vi' : 'en')} ${L('tin nhắn', 'messages')}`}
                        </p>
                      </div>
                    </button>
                    <div className="flex items-center gap-2">
                      {chatMemberFilter && (
                        <button
                          type="button"
                          onClick={() => setChatMemberFilter('')}
                          className="rounded-full bg-[#0284c7]/10 text-[#0284c7] px-2.5 py-0.5 text-xs font-semibold cursor-pointer hover:bg-slate-100"
                        >
                          {chatMemberFilter} &times;
                        </button>
                      )}
                      <input
                        type="text"
                        value={chatInSearch}
                        onChange={(e) => setChatInSearch(e.target.value)}
                        placeholder={L('Tìm trong hội thoại...', 'Find in chat...')}
                        className="w-44 rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-700 outline-none focus:ring-1 focus:ring-[#0068ff]"
                      />
                    </div>
                  </div>
                  <div className="flex-1 overflow-y-auto px-4 py-3">
                    <div role="radiogroup" aria-label="Loại tin" className={`sticky top-0 z-10 -mx-4 -mt-3 mb-2 flex flex-wrap gap-1 backdrop-blur-md px-4 py-1.5 text-xs border-b ${theme === 'dark' ? 'bg-[#040d21]/90 border-sky-400/20' : 'bg-white/80 border-slate-200/60'}`}>
                      {MSG_KINDS.map(([k, label]) => {
                        const n = k ? chatMsgs.filter((m) => msgKindOf(m.text) === k).length : chatMsgs.length
                        if (k && !n) return null
                        return (
                          <button key={k || '*'} type="button" role="radio" aria-checked={msgKind === k} onClick={() => setMsgKind(k)}
                            className={`cursor-pointer rounded-full px-2 py-0.5 transition-colors ${msgKind === k ? 'bg-[#0284c7] text-white' : theme === 'dark' ? 'bg-[#071530] text-white/80 border border-sky-400/20 hover:bg-[#0c234a]' : 'bg-white/80 text-slate-600 hover:bg-white'}`}>
                            {label} <span className="tabular-nums opacity-75">{n}</span>
                          </button>
                        )
                      })}
                    </div>
                    {chatView.length > chatShow && (
                      <div className="mb-2 text-center">
                        <button type="button" onClick={() => setChatShow((n) => n + 500)} className="cursor-pointer rounded-full bg-white/80 px-3 py-1 text-xs text-[#0284c7] shadow-xs hover:bg-white">
                          {L('Xem tin cũ hơn', 'Load older')} ({(chatView.length - chatShow).toLocaleString(isVi ? 'vi' : 'en')})
                        </button>
                      </div>
                    )}
                    {chatView.slice(-chatShow).map((m, i, arr) => {
                      const prev = arr[i - 1]
                      const day = m.timestamp.slice(0, 10)
                      const newDay = !prev || prev.timestamp.slice(0, 10) !== day
                      const head = newDay || prev.author !== m.author
                      const ref = m.text.match(/⟦(.+?)⟧/)?.[1]
                      const text = m.text.replace(/\s*⟦.+?⟧/, '')
                      const media = /^\[[^\]]+\]/.test(text)
                      const url = ref ? `/api/fileref?p=${encodeURIComponent(ref)}` : ''
                      const ext = ref?.split('.').pop()?.toLowerCase() ?? ''
                      return (
                        <div key={m.id}>
                          {newDay && (
                            <div className="my-3 text-center">
                              <span className="rounded-full bg-black/20 px-2.5 py-0.5 text-xs text-white">{day.split('-').reverse().join('/')}</span>
                            </div>
                          )}
                          <div className={`flex items-end gap-1.5 ${m.isOutgoing ? 'justify-end' : 'justify-start'} ${head ? 'mt-2' : 'mt-0.5'}`}>
                            {!m.isOutgoing && (
                              <div
                                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white ${head ? '' : 'invisible'}`}
                                style={{ backgroundColor: avatarColor(m.author) }}
                                title={m.author}
                              >
                                {initials(m.author)}
                              </div>
                            )}
                            <div
                              className={`max-w-[70%] rounded-2xl px-3 py-1.5 text-[13px] leading-snug shadow-xs ${
                                m.isOutgoing ? chatAppTheme.out : 'bg-white text-slate-900'
                              }`}
                            >
                              {!m.isOutgoing && head && <div className="mb-0.5 text-xs font-semibold" style={{ color: avatarColor(m.author) }}>{m.author}</div>}
                              {ref && /^(jpe?g|png|gif|webp|heic|jxl)$/.test(ext) ? (
                                <a href={url} target="_blank" rel="noreferrer"><img src={`${url}&thumb=1`} alt="Ảnh trong tin nhắn" loading="lazy" className="max-h-60 max-w-full rounded" /></a>
                              ) : ref && /^(mp4|mov|m4v)$/.test(ext) ? (
                                <video src={url} controls preload="none" className="max-h-60 max-w-full rounded" />
                              ) : ref && /^(aac|m4a|amr|mp3|opus|ogg)$/.test(ext) ? (
                                <audio src={url} controls preload="none" className="h-8 max-w-full" />
                              ) : ref ? (
                                <a href={url} target="_blank" rel="noreferrer" className="text-[#0284c7] underline">{text} · mở tệp</a>
                              ) : null}
                              {(!ref || !/^\[(Ảnh|Video|Tin nhắn thoại)\]$/.test(text)) && (() => {
                                const bodyTxt = ref && media && /^\[(Ảnh|Video|Tin nhắn thoại)\]/.test(text) ? text.replace(/^\[[^\]]+\]\s*/, '') : text
                                const parts = bodyTxt.split(/(https?:\/\/\S+)/g)
                                return (
                                  <div className={`whitespace-pre-wrap break-words ${media ? 'italic opacity-80' : ''}`}>
                                    {parts.map((pt, pi) => /^https?:\/\//.test(pt) ? (
                                      <a key={pi} href={pt} target="_blank" rel="noreferrer" className={`underline ${m.isOutgoing && chatAppTheme.name === 'Messenger' ? 'text-white' : chatAppTheme.link}`}>{pt}</a>
                                    ) : <Fragment key={pi}>{pt}</Fragment>)}
                                  </div>
                                )
                              })()}
                              <div className={`mt-0.5 text-right text-xs ${m.isOutgoing ? chatAppTheme.outTime : 'text-slate-400'}`}>{m.timestamp.slice(11, 16)}</div>
                            </div>
                          </div>
                        </div>
                      )
                    })}
                    <div ref={chatEnd} />
                  </div>
                </div>
                {showChatInfo && (
                  <div className="w-76 shrink-0 border-l border-slate-200 bg-white flex flex-col overflow-y-auto text-slate-800">
                    <div className="relative flex flex-col items-center px-5 pt-6 pb-4 border-b-8 border-slate-100 text-center">
                      <button
                        type="button"
                        onClick={() => setShowChatInfo(false)}
                        className="absolute right-3 top-3 rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
                        title={L('Đóng', 'Close')}
                      >
                        <X size={17} />
                      </button>
                      <div
                        className="flex h-16 w-16 items-center justify-center rounded-full text-xl font-semibold text-white shadow-sm"
                        style={{ backgroundColor: avatarColor(chatTid || '?') }}
                      >
                        {initials(chatTid || '?')}
                      </div>
                      <h4 className="mt-3 text-sm font-semibold text-slate-900 break-words leading-snug">{chatTid}</h4>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {chatMembersCount >= 3 ? `${chatMembersCount} ${L('thành viên', 'members')} · ` : ''}
                        {chatMsgs.length.toLocaleString(isVi ? 'vi' : 'en')} {L('tin nhắn', 'messages')}
                      </p>
                      <span className="mt-1.5 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-500">
                        {chatAppTheme.name}
                      </span>
                    </div>

                    {/* Thống kê media & link kiểu Telegram Desktop (bấm vào từng dòng để xem/lọc) */}
                    <div className="py-1.5 border-b-8 border-slate-100">
                      {[
                        { key: 'photos' as const, icon: ImageIcon, count: chatInfoCounts.photos, label: L('ảnh', 'photos') },
                        { key: 'videos' as const, icon: Film, count: chatInfoCounts.videos, label: L('video', 'videos') },
                        { key: 'files' as const, icon: FileText, count: chatInfoCounts.files, label: L('tệp', 'files') },
                        { key: 'audio' as const, icon: Headphones, count: chatInfoCounts.audio, label: L('tệp âm thanh', 'audio files') },
                        { key: 'links' as const, icon: Link2, count: chatInfoCounts.links, label: L('liên kết đã chia sẻ', 'shared links') },
                        { key: 'gifs' as const, icon: Smile, count: chatInfoCounts.gifs, label: 'GIF / Sticker' },
                      ].map((row) => {
                        const Icon = row.icon
                        const openSec = chatInfoSection === row.key
                        return (
                          <button
                            key={row.key}
                            type="button"
                            onClick={() => setChatInfoSection(openSec ? 'none' : row.key)}
                            className={`w-full flex items-center gap-3.5 px-4 py-2 text-left text-[13px] transition-colors cursor-pointer ${
                              openSec ? 'bg-[#0284c7]/10 text-[#0284c7] font-medium' : 'hover:bg-slate-50 text-slate-700'
                            }`}
                          >
                            <Icon size={17} className={openSec ? 'text-[#0284c7]' : 'text-slate-500'} />
                            <span>{row.count.toLocaleString(isVi ? 'vi' : 'en')} {row.label}</span>
                          </button>
                        )
                      })}

                      {chatInfoSection !== 'none' && (
                        <div className="mx-3 my-2 rounded-lg border border-slate-200 bg-slate-50 p-2 max-h-52 overflow-y-auto">
                          {chatInfoSection === 'links' ? (
                            chatSharedLinks.length === 0 ? (
                              <p className="text-xs text-slate-400 italic">{L('Không có liên kết', 'No shared links')}</p>
                            ) : (
                              <div className="space-y-1">
                                {chatSharedLinks.map((u, ui) => (
                                  <a key={ui} href={u} target="_blank" rel="noreferrer" className="block truncate rounded bg-white px-2 py-1 text-xs text-[#0284c7] hover:underline border border-slate-100">
                                    {u}
                                  </a>
                                ))}
                              </div>
                            )
                          ) : chatInfoSection === 'photos' ? (
                            chatSharedMedia.filter((m) => /^(jpe?g|png|gif|webp|heic|jxl)$/.test(m.ext)).length === 0 ? (
                              <p className="text-xs text-slate-400 italic">{L('Chưa có ảnh đính kèm file', 'No embedded photo files')}</p>
                            ) : (
                              <div className="grid grid-cols-3 gap-1">
                                {chatSharedMedia.filter((m) => /^(jpe?g|png|gif|webp|heic|jxl)$/.test(m.ext)).map((md, mi) => (
                                  <a key={mi} href={md.url} target="_blank" rel="noreferrer" title={`${md.author} • ${md.timestamp}`}>
                                    <img src={`${md.url}&thumb=1`} alt={md.name} loading="lazy" className="h-16 w-full rounded object-cover border border-slate-200" />
                                  </a>
                                ))}
                              </div>
                            )
                          ) : (
                            (() => {
                              const items = chatSharedMedia.filter((m) => {
                                if (chatInfoSection === 'videos') return /^(mp4|mov|m4v)$/.test(m.ext)
                                if (chatInfoSection === 'audio') return /^(aac|m4a|amr|mp3|opus|ogg)$/.test(m.ext)
                                if (chatInfoSection === 'gifs') return m.ext === 'gif'
                                return !/^(jpe?g|png|gif|webp|heic|jxl|mp4|mov|m4v|aac|m4a|amr|mp3|opus|ogg)$/.test(m.ext)
                              })
                              const extraFiles = chatInfoSection === 'files' ? chatTabFiles : []
                              return items.length === 0 && extraFiles.length === 0 ? (
                                <p className="text-xs text-slate-400 italic">{L('Chưa có tệp đính kèm', 'No attached files')}</p>
                              ) : (
                                <div className="space-y-1">
                                  {items.map((md, mi) => (
                                    <a key={mi} href={md.url} target="_blank" rel="noreferrer" className="block truncate rounded bg-white px-2 py-1 text-xs text-[#0284c7] hover:underline border border-slate-100">
                                      {md.name}
                                    </a>
                                  ))}
                                  {extraFiles.map((fn, fi) => (
                                    <div key={`tf-${fi}`} className="truncate rounded bg-white px-2 py-1 text-xs text-slate-700 border border-slate-100">
                                      {fn}
                                    </div>
                                  ))}
                                </div>
                              )
                            })()
                          )}
                        </div>
                      )}
                    </div>

                    {/* Danh sách thành viên kiểu Telegram Desktop */}
                    <div className="p-3.5 flex-1">
                      <div className="mb-2.5 flex items-center justify-between">
                        <div className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                          <Users size={15} className="text-slate-500" />
                          <span>{chatMembersCount} {L('thành viên', 'members')}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => { setShowMemberSearch((v) => !v); setMemberQuery('') }}
                          className="rounded-full p-1 text-slate-500 hover:bg-slate-100 cursor-pointer"
                          title={L('Tìm thành viên', 'Search members')}
                        >
                          <Search size={14} />
                        </button>
                      </div>
                      {showMemberSearch && (
                        <input
                          type="text"
                          value={memberQuery}
                          onChange={(e) => setMemberQuery(e.target.value)}
                          placeholder={L('Tìm tên thành viên...', 'Search member...')}
                          className="mb-2 w-full rounded-full bg-slate-100 px-3 py-1 text-xs outline-none focus:ring-1 focus:ring-[#0068ff]"
                        />
                      )}
                      <div className="space-y-0.5">
                        {chatMembersList
                          .filter((mb) => !memberQuery.trim() || mb.name.toLowerCase().includes(memberQuery.trim().toLowerCase()))
                          .map((mb) => {
                            const active = chatMemberFilter === mb.name
                            return (
                              <button
                                key={mb.name}
                                type="button"
                                onClick={() => setChatMemberFilter(active ? '' : mb.name)}
                                className={`w-full flex items-center justify-between gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors cursor-pointer ${
                                  active ? 'bg-[#0284c7]/10' : 'hover:bg-slate-50'
                                }`}
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <span
                                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
                                    style={{ backgroundColor: avatarColor(mb.name) }}
                                  >
                                    {initials(mb.name)}
                                  </span>
                                  <div className="min-w-0">
                                    <div className={`truncate text-[13px] font-semibold ${active ? 'text-[#0284c7]' : 'text-slate-800'}`}>
                                      {mb.name}
                                    </div>
                                    <div className="text-xs text-slate-400">
                                      {mb.count > 0 ? `${mb.count} ${L('tin nhắn', 'messages')}` : L('thành viên nhóm', 'group member')}
                                    </div>
                                  </div>
                                </div>
                                {mb.name === 'Chủ máy' && (
                                  <span className="rounded bg-violet-50 px-1.5 py-0.5 text-xs font-medium text-violet-600 shrink-0">
                                    {L('chủ máy', 'owner')}
                                  </span>
                                )}
                              </button>
                            )
                          })}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              /* Column View (Bảng chứng cứ) */
              <table className="w-full table-fixed text-left text-[13px] border-collapse">
                <thead className="sticky top-0 bg-slate-100 border-b border-slate-300 text-slate-800 font-medium text-[13px] select-none z-10">
                  <tr>
                    <th className="py-1.5 px-2 border-r border-slate-200 w-11 text-center whitespace-nowrap">#</th>
                    <th className="py-1.5 px-2.5 border-r border-slate-200 w-[15%] whitespace-nowrap truncate" title={t('Source')}>{t('Source')}</th>
                    <th className="py-1.5 px-2.5 border-r border-slate-200 w-[13%] whitespace-nowrap truncate" title={t('Sender')}>{t('Sender')}</th>
                    <th className="py-1.5 px-2.5 border-r border-slate-200 w-[13%] whitespace-nowrap truncate" title={t('Recipient')}>{t('Recipient')}</th>
                    <th className="py-1.5 px-2.5 border-r border-slate-200 w-[16%] whitespace-nowrap truncate" title={t('Time')}>{t('Time')}</th>
                    <th className="py-1.5 px-3 whitespace-nowrap truncate" title={t('Content')}>{t('Content')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredArtifacts.map((item, idx) => {
                    const isSelected = selectedArtifact?.id === item.id
                    return (
                      <tr
                        key={item.id}
                        onClick={() => setSelectedArtifactId(item.id)}
                        onDoubleClick={() => { if (gridItems.some(g=>g.id===item.id)) setLightbox(true); else if (item.raw) setAppFile(item.raw) }}
                        onContextMenu={e => {
                          e.preventDefault()
                          setSelectedArtifactId(item.id)
                          setContextAt({x:Math.min(e.clientX,window.innerWidth-232),y:Math.min(e.clientY,window.innerHeight-130)})
                        }}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-[#0284c7] text-white hover:bg-[#0284c7]'
                            : idx % 2 === 1
                            ? 'bg-slate-50/60 hover:bg-blue-50/60'
                            : 'bg-white hover:bg-blue-50/60'
                        }`}
                      >
                        <td
                          className={`py-1.5 px-2.5 text-center text-xs border-r ${
                            isSelected ? 'border-white/20 text-white/85' : 'border-slate-200 text-slate-500'
                          }`}
                        >
                          {idx + 1}
                        </td>
                        <td
                          className={`py-1.5 px-2.5 font-medium border-r truncate max-w-40 ${
                            isSelected ? 'border-white/20 text-white' : 'border-slate-200 text-[#111827]'
                          }`}
                          title={item.chatId || item.displayName}
                        >
                          <HighlightText text={item.chatId || item.displayName} query={activeSearch} />
                        </td>
                        <td
                          className={`py-1.5 px-2.5 border-r truncate max-w-28 ${
                            isSelected ? 'border-white/20 text-white' : 'border-slate-200 text-slate-800'
                          }`}
                          title={item.author}
                        >
                          <span className="sensitive"><HighlightText text={item.author} query={activeSearch} /></span>
                        </td>
                        <td
                          className={`py-1.5 px-2.5 border-r truncate max-w-28 ${
                            isSelected ? 'border-white/20 text-white' : 'border-slate-200 text-slate-800'
                          }`}
                          title={item.recipient}
                        >
                          <span className="sensitive"><HighlightText text={item.recipient} query={activeSearch} /></span>
                        </td>
                        <td
                          className={`py-1.5 px-2.5 border-r truncate ${
                            isSelected ? 'border-white/20 text-white/85' : 'border-slate-200 text-slate-600'
                          }`}
                        >
                          <span className="font-mono tabular-nums" title={item.timestamp}>{item.timestamp || '-'}</span>
                        </td>
                        <td
                          className={`py-1.5 px-3 truncate max-w-md ${
                            isSelected ? 'text-white' : 'text-slate-800'
                          }`}
                          title={item.content}
                        >
                          <span className="sensitive"><HighlightText text={item.content} query={activeSearch} /></span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
            {srvMode && srv && srv.items.length < srv.total && (
              <button
                ref={moreRef}
                type="button"
                disabled={srvBusy}
                onClick={() => loadSrv(srv.page + 1)}
                className="mx-auto my-2 block rounded border border-slate-200 bg-white px-3 py-1 text-xs text-[#111827] cursor-pointer hover:bg-slate-100 disabled:cursor-wait disabled:opacity-60"
              >
                {srvBusy ? L('Đang tải…', 'Loading…') : `${L('Tải thêm', 'Load more')} (${srv.items.length} / ${srv.total})`}
              </button>
            )}
          </div>

          {/* Footer Cột giữa */}
          <div className="h-8 px-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500">
            <span>{t('Showing')} {filteredArtifacts.length}{srvMode ? ` / ${shownTotal}` : ''} {t('records')}</span>
            <span className="text-slate-400 font-mono">{t('Time zone: GMT+7 (Hanoi, Bangkok)')}</span>
          </div>
        </section>

        {/* =====================================================================
            CỘT 3 (PHẢI): ARTIFACT PREVIEW & DETAILS
            ===================================================================== */}
        {/* Thanh kéo chỉnh độ rộng cột phải */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={L('Kéo để đổi độ rộng cột xem chi tiết', 'Drag to resize the detail column')}
          title={L('Kéo để đổi độ rộng · Nháy đúp để về mặc định', 'Drag to resize · Double-click to reset')}
          tabIndex={0}
          onPointerDown={startRightDrag}
          onDoubleClick={() => { saveRightW(480); try { localStorage.removeItem('mf.rightW.v2') } catch { /* ignore */ } }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') saveRightW(rightW + 24)
            else if (e.key === 'ArrowRight') saveRightW(rightW - 24)
          }}
          className="group relative z-10 w-[6px] shrink-0 cursor-col-resize bg-slate-200/80 hover:bg-sky-400 focus:bg-sky-500 focus:outline-none transition-colors"
        >
          <span className="absolute inset-y-0 -left-1 -right-1" />
        </div>
        <aside style={{ width: rightW, maxWidth: 'clamp(240px, 100% - 28rem, 75vw)' }} className="shrink-0 bg-slate-50 flex flex-col overflow-hidden border-r border-slate-200">
          {selectedCategory === 'map' ? (
            <>
              <div className="h-9 px-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
                <span className="font-semibold text-[#111827]">{L('Mốc tọa độ', 'Location Timeline')} ({locPoints.length})</span>
                {focusPt !== null && (
                  <button type="button" onClick={() => setFocusPt(null)} className="shrink-0 whitespace-nowrap px-2 py-0.5 rounded bg-white text-slate-600 border border-slate-300 text-xs font-medium hover:bg-slate-50 cursor-pointer">
                    {L('Xem toàn bộ', 'Show all')}
                  </button>
                )}
              </div>
              <div className="flex-1 overflow-auto bg-white">
                {locPoints.length === 0 ? (
                  <p className="p-6 text-center text-xs text-slate-400">{L('Chưa có dữ liệu tọa độ.', 'No location data.')}</p>
                ) : (
                  <table className="w-full border-collapse text-left text-[13px]">
                    <thead className="sticky top-0 bg-slate-100 text-[13px] font-medium text-slate-800">
                      <tr>
                        <th className="border-b border-slate-200 px-2.5 py-1.5 whitespace-nowrap">{L('Thời gian & Nguồn', 'Time & Source')}</th>
                        <th className="border-b border-slate-200 px-2.5 py-1.5 text-right whitespace-nowrap">{L('Tọa độ', 'Coords')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {locPoints.map((pt, i) => (
                        <tr
                          key={`${pt.time}-${pt.lat}-${pt.lon}-${i}`}
                          onClick={() => setFocusPt(i)}
                          className={`cursor-pointer border-b border-slate-100 hover:bg-blue-50 ${focusPt === i ? 'bg-blue-50 font-medium' : ''}`}
                        >
                          <td className="px-2.5 py-1.5">
                            <div className="tabular-nums font-medium text-slate-800">{pt.time || 'Không rõ giờ'}</div>
                            <div className="truncate text-xs text-slate-500 max-w-64" title={`${pt.source} · ${pt.detail}`}>
                              {pt.source}{pt.detail ? ` · ${pt.detail}` : ''}
                            </div>
                          </td>
                          <td className="px-2.5 py-1.5 text-right whitespace-nowrap">
                            <div className="font-mono text-xs text-slate-700">{pt.lat.toFixed(5)}, {pt.lon.toFixed(5)}</div>
                            <a href={`https://www.google.com/maps?q=${pt.lat},${pt.lon}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="text-xs text-[#0284c7] hover:underline">
                              Google Maps
                            </a>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          ) : appFile ? (
            <FilePreview file={appFile} lang={lang} onClose={() => setAppFile(null)} />
          ) : (
            <>
          {/* Header Cột phải */}
          <div className="h-9 px-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
            <span
              className="font-semibold text-[#111827] truncate min-w-0 flex-1"
              title={selectedArtifact?.displayName}
            >
              {selectedArtifact?.displayName || 'Artifact Preview'}
            </span>
            <button
              type="button"
              onClick={() => setShowTagsDrawer(!showTagsDrawer)}
              className="px-2 py-0.5 rounded bg-white text-slate-600 border border-slate-300 text-xs font-medium hover:bg-slate-50 cursor-pointer"
            >
              {L('Gắn thẻ', 'Tag')}
            </button>
            {selectedArtifact?.raw?.id != null && (
              <button
                type="button"
                onClick={async () => {
                  const fid = selectedArtifact!.raw!.id
                  if (!(await askConfirm(L('Xoá tài liệu này khỏi vụ án?', 'Delete this file from case?')))) return
                  api
                    .deleteFile(name, fid)
                    .then(() => { loadData(); notify(L("Đã xoá tài liệu khỏi vụ án", "Deleted file from case")) })
                    .catch(() => {})
                }}
                className="ml-1 shrink-0 whitespace-nowrap px-2 py-0.5 rounded bg-[#0284c7]/10 text-[#0284c7] border border-[#0284c7]/40 text-xs font-medium hover:bg-[#0284c7]/20 cursor-pointer"
              >
                <Trash2 size={11} className="inline mr-0.5" /> {L("Xoá", "Delete")}
              </button>
            )}
          </div>

          {/* Nội dung Cột phải */}
          <div className="flex-1 flex flex-col min-h-0 overflow-y-auto">
            {selectedArtifact ? (
              <>
                {/* 1. KHUNG PREVIEW */}
                <div className="border-b border-slate-200 bg-white p-3 flex flex-col shrink-0">
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-150 text-xs font-semibold text-slate-500">
                    <span>{L('Xem trước', 'Preview')}</span>
                    <span className="text-xs text-[#0284c7] font-semibold">
                      {t(selectedArtifact.subCategory)}
                    </span>
                  </div>

                  {/* Hiển thị Bong bóng Chat */}
                  {selectedArtifact.category === 'chat' ? (
                    <div className="space-y-3 py-1 max-h-64 overflow-y-auto pr-1">
                      {selectedArtifact.threadMessages && selectedArtifact.threadMessages.length > 0 ? (
                        selectedArtifact.threadMessages.map((m, i) => (
                          <div
                            key={i}
                            className={`flex flex-col ${m.isOutgoing ? 'items-end' : 'items-start'}`}
                          >
                            <span className="text-xs text-slate-400 mb-0.5 px-1">
                              {m.author} &bull; {m.timestamp}
                            </span>
                            <div
                              className={`max-w-[85%] rounded-2xl px-3 py-2 text-xs leading-relaxed shadow-2xs ${
                                m.isOutgoing
                                  ? 'bg-[#0284c7] text-white rounded-tr-xs'
                                  : 'bg-slate-50 text-slate-800 rounded-tl-xs border border-slate-200/80'
                              }`}
                            >
                              {m.text}
                            </div>
                          </div>
                        ))
                      ) : (
                        <div className="flex flex-col items-start">
                          <span className="text-xs text-slate-400 mb-0.5 px-1">
                            {selectedArtifact.author} &bull; {selectedArtifact.timestamp}
                          </span>
                          <div className="max-w-[90%] rounded-2xl rounded-tl-xs bg-slate-50 text-slate-800 px-3 py-2 text-xs border border-slate-200">
                            {selectedArtifact.content}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : selectedArtifact.raw?.thumb_url ? (
                    <div className="py-2 flex flex-col items-center">
                      <img
                        src={selectedArtifact.raw.thumb_url}
                        alt=""
                        className="max-h-56 rounded border border-slate-200 object-contain shadow-xs"
                      />
                      <a
                        href={selectedArtifact.raw.file_url}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-2 text-xs text-[#0284c7] hover:underline"
                      >
                        {L('Mở tệp ảnh gốc', 'Open original image')}
                      </a>
                    </div>
                  ) : (
                    <div className="py-1">
                      <p className="text-xs text-slate-700 bg-slate-50 p-2.5 rounded border border-slate-200 font-mono leading-relaxed max-h-96 overflow-y-auto whitespace-pre-wrap break-all">
                        {fullText || selectedArtifact.content || 'No text preview available.'}
                      </p>
                      {fullText.length >= 50000 && (
                        <p className="mt-1 text-xs text-slate-500">{L('Chỉ hiện 50.000 ký tự đầu của tệp. Mở tệp gốc để xem toàn bộ.', 'Showing first 50,000 characters. Open original file to view all.')}</p>
                      )}
                    </div>
                  )}
                </div>

                {/* 2. BẢNG THUỘC TÍNH CHI TIẾT */}
                <div className="p-3 bg-slate-50 flex-1">
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-200 text-sm font-medium text-slate-600">
                    <span>{L('Chi tiết', 'Details')}</span>
                    {selectedArtifact.metadata['SHA-256 hash'] && <Seal hash={String(selectedArtifact.metadata['SHA-256 hash'])} />}
                  </div>

                  <dl className="divide-y divide-slate-200/70 text-xs">
                    {Object.entries(selectedArtifact.metadata).map(([key, val]) => {
                      if (!val) return null
                      return (
                        <div key={key} className="py-1.5 flex flex-col gap-0.5">
                          <dt className="text-xs font-semibold text-slate-400">
                            {t(key)}
                          </dt>
                          <dd className="sensitive text-slate-800 break-all select-text font-mono tabular-nums text-xs">
                            {String(val)}
                          </dd>
                        </div>
                      )
                    })}
                  </dl>

                  {similarButton(selectedArtifact.raw)}
                  {selectedArtifact.raw?.file_url && (
                    <div className="mt-4 pt-3 border-t border-slate-200">
                      <a
                        href={selectedArtifact.raw.file_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center justify-center w-full gap-1.5 rounded bg-white hover:bg-slate-50 border border-slate-300 py-1.5 text-xs font-medium text-slate-700 shadow-2xs transition-colors"
                      >
                        <Download size={13} />
                        <span>{L('Tải gốc', 'Download')}</span>
                      </a>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="p-8 text-center text-xs text-slate-400">
                {L('Chọn 1 bản ghi chứng cứ để xem chi tiết', 'Select an evidence record to view details')}
              </div>
            )}
          </div>
            </>
          )}
        </aside>

        {/* =====================================================================
            CỘT 4 (MÉP PHẢI): DẢI TAB DỌC "TAGS, COMMENTS & PROFILES"
            ===================================================================== */}
        <div
          onClick={() => setShowTagsDrawer(!showTagsDrawer)}
          title={L("Mở bảng Gắn thẻ & Ghi chú nghiệp vụ", "Open Tags & Investigator Notes")}
          className="w-7 shrink-0 bg-[#071530] hover:bg-[#0c234a] border-l border-sky-400/20 flex flex-col items-center py-4 select-none cursor-pointer transition-colors"
        >
          <div className="rotate-90 origin-center whitespace-nowrap text-xs font-semibold text-slate-500 mt-16 flex items-center gap-1.5">
            <Tag size={11} />
            <span>{L('THẺ & GHI CHÚ', 'TAGS & NOTES')}</span>
          </div>
        </div>

        {/* SLIDE-OUT DRAWER KHI BẤM "TAGS, COMMENTS & PROFILES" */}
        {showTagsDrawer && (
          <aside className="absolute right-7 top-0 bottom-0 w-80 bg-white border-l border-slate-300 shadow-2xl z-40 flex flex-col">
            <div className="h-9 px-3 bg-[#071530] text-white flex items-center justify-between text-xs font-semibold">
              <span className="flex items-center gap-1.5">
                <Tag size={13} className="text-[#00bcd4]" />
                <span>TAGS, COMMENTS & PROFILES</span>
              </span>
              <button
                type="button"
                onClick={() => setShowTagsDrawer(false)}
                className="p-1 rounded text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-4 text-xs">
              {/* Thẻ điều tra */}
              <div>
                <h4 className="font-semibold text-slate-700 text-xs mb-2 flex items-center gap-1.5">
                  <Bookmark size={13} className="text-[#0284c7]" />
                  <span>{t('Forensic Tags')}</span>
                </h4>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {[
                    'Quan trọng',
                    'Ma túy',
                    'Nghi phạm chính',
                    'Tài chính',
                    'Địa điểm',
                    'Xóa dấu vết',
                  ].map((tg) => {
                    const activeTags = itemTags[selectedArtifact?.id || 'default'] || []
                    const hasTag = activeTags.includes(tg)
                    return (
                      <button
                        key={tg}
                        type="button"
                        onClick={() => {
                          const id = selectedArtifact?.id || 'default'
                          const current = itemTags[id] || []
                          setItemTags({
                            ...itemTags,
                            [id]: hasTag ? current.filter((t) => t !== tg) : [...current, tg],
                          })
                        }}
                        className={`px-2 py-1 rounded text-xs font-medium border transition-colors cursor-pointer ${
                          hasTag
                            ? 'bg-[#0284c7] text-white border-[#0284c7]'
                            : 'bg-slate-50 text-slate-600 border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        {hasTag ? '✓ ' : '+ '}
                        {tg}
                      </button>
                    )
                  })}
                </div>

                <div className="flex items-center gap-1 mt-1">
                  <input
                    type="text"
                    placeholder={t('Enter new tag name...')}
                    value={newTagInput}
                    onChange={(e) => setNewTagInput(e.target.value)}
                    className="flex-1 h-6 px-2 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-[#0284c7]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newTagInput.trim()) return
                      const id = selectedArtifact?.id || 'default'
                      const current = itemTags[id] || []
                      setItemTags({ ...itemTags, [id]: [...current, newTagInput.trim()] })
                      setNewTagInput('')
                    }}
                    className="h-6 px-2 bg-slate-300 hover:bg-slate-200 text-white text-xs rounded cursor-pointer"
                  >
                    Thêm
                  </button>
                </div>
              </div>

              {/* Ghi chú điều tra */}
              <div className="pt-2 border-t border-slate-200">
                <h4 className="font-semibold text-slate-700 text-xs mb-1.5 flex items-center gap-1.5">
                  <MessageCircle size={13} className="text-emerald-600" />
                  <span>{t('Investigator notes')}</span>
                </h4>
                <textarea
                  rows={4}
                  placeholder={t('Note on behavior or evidence link...')}
                  value={
                    currentNoteInput !== ''
                      ? currentNoteInput
                      : itemNotes[selectedArtifact?.id || 'default'] || ''
                  }
                  onChange={(e) => setCurrentNoteInput(e.target.value)}
                  className="w-full p-2 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-[#0284c7] text-slate-800 leading-relaxed"
                />
                <button
                  type="button"
                  onClick={() => {
                    const id = selectedArtifact?.id || 'default'
                    setItemNotes({ ...itemNotes, [id]: currentNoteInput })
                    setCurrentNoteInput('')
                  }}
                  className="mt-1.5 w-full py-1 bg-[#0284c7] hover:bg-[#0369a1] text-white rounded text-xs font-medium transition-colors cursor-pointer"
                >
                  {L('Lưu ghi chú chứng cứ', 'Save Evidence Note')}
                </button>
              </div>

              {/* Hồ sơ liên đới */}
              <div className="pt-2 border-t border-slate-200">
                <h4 className="font-semibold text-slate-700 text-xs mb-2 flex items-center gap-1.5">
                  <User size={13} className="text-purple-600" />
                  <span>{t('Related profiles (Profiles)')}</span>
                </h4>
                <div className="space-y-1.5">
                  <div className="p-2 rounded bg-slate-50 border border-slate-200 flex items-center justify-between">
                    <div>
                      <p className="font-semibold text-slate-800 text-xs">Lê Văn C (Đối tượng chính)</p>
                      <p className="text-xs text-slate-500">SĐT: 0901234567 · Laptop Dell</p>
                    </div>
                    <span className="text-xs px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 font-semibold">
                      Đã gắn
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </aside>
        )}
      </div>

      {/* Thanh trạng thái đáy màn hình (Status bar) */}
      <footer className={`h-7 shrink-0 flex items-center justify-between px-3 text-xs font-mono tabular-nums border-t ${
        theme === 'dark'
          ? 'bg-[#050f22]/90 border-sky-400/25 text-slate-300'
          : theme === 'light'
          ? 'bg-white/85 border-sky-300/40 text-slate-600'
          : 'bg-slate-50 border-slate-200 text-slate-600'
      }`}>
        <div className="flex items-center gap-3 truncate">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            <span>{L('Hệ thống sẵn sàng', 'System Online')}</span>
          </span>
          {activeDevice && (
            <>
              <span className="opacity-40">|</span>
              <span className="truncate sensitive">{L('Thiết bị:', 'Device:')} {activeDevice}</span>
            </>
          )}
          <span className="opacity-40">|</span>
          <span>{L('Hiển thị:', 'Showing:')} {filteredArtifacts.length.toLocaleString(isVi ? 'vi' : 'en')} / {shownTotal.toLocaleString(isVi ? 'vi' : 'en')}</span>
        </div>
        <div className="hidden sm:flex items-center gap-3 shrink-0">
          <span title={t('Time zone: GMT+7 (Hanoi, Bangkok)')}>GMT+7</span>
        </div>
      </footer>

      {/* =========================================================================
          MODALS QUẢN LÝ & TÁC VỤ
          ========================================================================= */}
      {openCollectModal && (
        <CollectModal
          name={name}
          onClose={() => {
            setOpenCollectModal(false)
            loadData()
          }}
        />
      )}

      {openUploadModal && (
        <UploadModal
          name={name}
          devices={devs?.items || []}
          onSuccess={showToast}
          onClose={() => {
            setOpenUploadModal(false)
            loadData()
          }}
        />
      )}


      {openPackageModal && (
        <PackageModal name={name} onClose={() => setOpenPackageModal(false)} />
      )}

      {lbItem?.raw && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex bg-black/95 text-white" onClick={() => setLightbox(false)}>
          <div className="relative flex flex-1 min-w-0 items-center justify-center p-12">
            {lbItem.raw.kind === 'video' ? (
              <video key={lbItem.id} src={lbItem.raw.file_url} poster={lbItem.raw.thumb_url ?? undefined} controls autoPlay className="max-h-full max-w-full" onClick={(e) => e.stopPropagation()} />
            ) : lbItem.raw.kind === 'audio' ? (
              <audio key={lbItem.id} src={lbItem.raw.file_url} controls autoPlay onClick={(e) => e.stopPropagation()} />
            ) : (
              <img
                key={lbItem.id}
                src={lbItem.raw.file_url}
                alt={lbItem.displayName}
                // HEIC gốc của iPhone Chrome không hiển thị được -> lùi về ảnh thu nhỏ JPEG
                onError={(e) => { const th = lbItem.raw?.thumb_url; if (th && !e.currentTarget.src.endsWith(th)) e.currentTarget.src = th }}
                className="max-h-full max-w-full object-contain"
                onClick={(e) => e.stopPropagation()}
              />
            )}
            <span className="absolute top-3 left-4 text-xs text-slate-300">{li + 1} / {gridItems.length}</span>
            <button type="button" aria-label="Đóng" onClick={() => setLightbox(false)} className="absolute top-2 right-3 rounded-full p-1.5 hover:bg-white/15 cursor-pointer"><X size={20} /></button>
            {gridItems.length > 1 && (
              <>
                <button type="button" aria-label="Ảnh trước" onClick={(e) => { e.stopPropagation(); go(-1) }} className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-white/10 p-2 hover:bg-white/25 cursor-pointer"><ChevronLeft size={22} /></button>
                <button type="button" aria-label="Ảnh sau" onClick={(e) => { e.stopPropagation(); go(1) }} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-white/10 p-2 hover:bg-white/25 cursor-pointer"><ChevronRight size={22} /></button>
              </>
            )}
          </div>
          <aside className="hidden md:block w-80 shrink-0 overflow-y-auto bg-[#071530] p-4 text-xs" onClick={(e) => e.stopPropagation()}>
            <p className="mb-3 break-all text-sm font-semibold">{lbItem.displayName}</p>
            <dl className="space-y-2">
              {Object.entries(lbItem.metadata).map(([k, v]) =>
                v ? (
                  <div key={k}>
                    <dt className="text-xs font-semibold text-slate-400">{t(k)}</dt>
                    <dd className="break-all font-mono text-xs text-slate-100 select-text">{String(v)}</dd>
                  </div>
                ) : null,
              )}
            </dl>
            {similarButton(lbItem.raw)}
            <a href={lbItem.raw.file_url} target="_blank" rel="noreferrer" className="mt-4 inline-flex items-center gap-1.5 text-[#7aa2ff] hover:underline">
              <Download size={13} />
              <span>{L('Tải gốc', 'Download')}</span>
            </a>
          </aside>
        </div>
      )}
      {openTgQrModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[1px] p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden text-slate-800">
            <div className="flex items-center justify-between bg-[#071530] px-4 py-3 text-white">
              <div className="flex items-center gap-2">
                <QrCode size={16} className="text-[#0284c7]" />
                <span className="text-sm font-semibold">Kéo Telegram qua mã QR (Telethon)</span>
              </div>
              <button
                type="button"
                onClick={() => setOpenTgQrModal(false)}
                className="rounded p-1 hover:bg-white/10 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Thiết bị lưu dữ liệu</label>
                <select
                  value={tgQrDevice || activeDevice || devs?.items[0]?.name || ''}
                  onChange={(e) => setTgQrDevice(e.target.value)}
                  disabled={Boolean(tgQrState?.running)}
                  className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                >
                  {(devs?.items || []).map((d) => (
                    <option key={d.name} value={d.name}>{d.name}</option>
                  ))}
                </select>
              </div>

              {!tgQrState?.has_env_creds && !tgQrState?.running && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">API ID (my.telegram.org)</label>
                    <input
                      type="text"
                      value={tgApiId}
                      onChange={(e) => setTgApiId(e.target.value)}
                      placeholder="vd: 12345678"
                      className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">API Hash</label>
                    <input
                      type="password"
                      value={tgApiHash}
                      onChange={(e) => setTgApiHash(e.target.value)}
                      placeholder="32 ký tự hex"
                      className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                </div>
              )}

              {(tgErr || tgQrState?.error) && (
                <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-red-700 font-medium">
                  {tgErr || tgQrState?.error}
                </div>
              )}

              {tgQrState?.phase === 'qr' && tgQrState.qr_data_uri && (
                <div className="flex flex-col items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <img src={tgQrState.qr_data_uri} alt="Telegram QR" className="h-48 w-48 rounded bg-white p-1 border" />
                  <p className="text-center text-xs text-slate-600">
                    Mở Telegram trên điện thoại &rarr; <b>Settings &rarr; Devices &rarr; Link Desktop Device</b> &rarr; Quét mã QR này.
                  </p>
                </div>
              )}

              {tgQrState?.phase === 'password' && (
                <form onSubmit={submitTgPw} className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
                  <p className="font-semibold text-amber-800">Tài khoản bật xác thực 2 bước (2FA)</p>
                  <div className="flex gap-2">
                    <input
                      type="password"
                      value={tgPw}
                      onChange={(e) => setTgPw(e.target.value)}
                      placeholder="Nhập mật khẩu 2FA Telegram"
                      className="flex-1 rounded border border-amber-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={tgBusy}
                      className="rounded bg-[#0284c7] px-3 py-1.5 text-white font-semibold cursor-pointer disabled:opacity-50"
                    >
                      Xác nhận
                    </button>
                  </div>
                </form>
              )}

              {(tgQrState?.phase === 'pulling' || tgQrState?.phase === 'indexing') && (
                <div className="space-y-1.5 rounded-lg border border-yellow-200 bg-yellow-50 p-3">
                  <div className="flex justify-between font-semibold text-yellow-900">
                    <span>{tgQrState.phase === 'indexing' ? 'Đang index vào CSDL...' : `Đang kéo: ${tgQrState.current_chat || '...'}`}</span>
                    <span>{tgQrState.dialogs_done}/{tgQrState.dialogs_total}</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-yellow-200 overflow-hidden">
                    <div
                      className="h-full bg-[#0088cc] transition-colors"
                      style={{ width: `${tgQrState.dialogs_total ? Math.round((tgQrState.dialogs_done / tgQrState.dialogs_total) * 100) : 10}%` }}
                    />
                  </div>
                  <p className="text-xs text-yellow-800">
                    Đã tải <b>{tgQrState.messages_count.toLocaleString()}</b> tin nhắn ({tgQrState.files_written} hội thoại)
                  </p>
                </div>
              )}

              {tgQrState?.phase === 'done' && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-800 space-y-1">
                  <p className="font-semibold">Hoàn tất kéo dữ liệu Telegram!</p>
                  <p>Tài khoản: <b>{tgQrState.account}</b></p>
                  <p>Tổng: <b>{tgQrState.messages_count.toLocaleString()}</b> tin nhắn / <b>{tgQrState.files_written}</b> hội thoại.</p>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                {tgQrState?.running ? (
                  <button
                    type="button"
                    onClick={() => api.telegramQrCancel().then(setTgQrState)}
                    className="rounded border border-red-300 bg-red-50 px-3 py-1.5 font-semibold text-red-700 hover:bg-red-100 cursor-pointer"
                  >
                    Hủy phiên
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={tgBusy}
                    onClick={startTgQr}
                    className="rounded bg-[#0088cc] hover:bg-[#0077b3] px-3.5 py-1.5 font-semibold text-white cursor-pointer disabled:opacity-50"
                  >
                    {tgBusy ? 'Đang tạo mã QR...' : 'Tạo mã QR'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
      {openDeviceMgrModal && (
        <DeviceMgrModal
          name={name}
          devs={devs}
          onClose={() => {
            setOpenDeviceMgrModal(false)
            loadData()
          }}
        />
      )}

      {openCaseMgrModal && (
        <CaseManagerDialog
          name={name}
          caseList={caseList}
          onClose={() => setOpenCaseMgrModal(false)}
          onChanged={(newName?: string) => {
            setOpenCaseMgrModal(false)
            if (newName && newName !== '/') navigate(`/cases/${encodeURIComponent(newName)}`)
            else window.location.reload()
          }}
        />
      )}

      {/* Hộp thoại đồng bộ từng tệp của thiết bị sang CDS */}
      <dialog ref={syncDlg} onClick={e => e.target === syncDlg.current && syncDlg.current.close()} className="m-auto w-[min(52rem,calc(100vw-2rem))] max-h-[85vh] rounded-xl bg-white p-0 text-slate-900 shadow-xl backdrop:bg-black/60">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <div>
            <h3 className="text-sm font-semibold text-[#111827]">{L('Đồng bộ sang CDS', 'Sync to CDS')} · {name}</h3>
            <p className="text-xs text-slate-500">
              {L('Chọn thiết bị và tích các tệp cần đẩy sang mục Forensic của CDS (không tích tệp nào: gửi toàn bộ dữ liệu đã trích của thiết bị).', 'Select device and check files to send to CDS Forensic (none checked: sends all extracted data of the device).')}
            </p>
          </div>
          <button type="button" onClick={() => syncDlg.current?.close()} className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800">
            <X size={16} />
          </button>
        </div>
        <div className="space-y-3 p-4 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={syncDev}
              onChange={e => { const d = e.target.value; setSyncDev(d); setSyncSelIds(new Set()); loadSyncFileList(d, syncQ, syncKind) }}
              className="h-8 rounded border border-slate-300 bg-white px-2 text-xs text-slate-800"
            >
              {(devs?.items ?? []).map(d => (
                <option key={d.name} value={d.name}>{d.name} ({d.count.toLocaleString('vi')})</option>
              ))}
            </select>
            <input
              type="text"
              value={syncQ}
              onChange={e => { setSyncQ(e.target.value); loadSyncFileList(syncDev, e.target.value, syncKind) }}
              placeholder={L('Tìm tên tệp…', 'Search file name…')}
              className="h-8 flex-1 min-w-40 rounded border border-slate-300 px-2.5 text-xs text-slate-800"
            />
            <select
              value={syncKind}
              onChange={e => { setSyncKind(e.target.value); loadSyncFileList(syncDev, syncQ, e.target.value) }}
              className="h-8 rounded border border-slate-300 bg-white px-2 text-xs text-slate-800"
            >
              <option value="">{L('Tất cả loại', 'All types')}</option>
              <option value="image">{L('Ảnh', 'Image')}</option>
              <option value="video">Video</option>
              <option value="audio">{L('Âm thanh', 'Audio')}</option>
              <option value="document">{L('Tài liệu', 'Document')}</option>
              <option value="text">{L('Văn bản / Chat', 'Text / Chat')}</option>
            </select>
            <span className="text-xs text-slate-500">
              {L('Đã chọn', 'Selected')}: <b>{syncSelIds.size}</b> / {syncTotal.toLocaleString('vi')}
            </span>
          </div>

          <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-200">
            {syncLoading ? (
              <ForensicLoader variant="compact" label={L('Đang tải danh sách tệp…', 'Loading files…')} />
            ) : syncFiles.length === 0 ? (
              <p className="p-6 text-center text-slate-500">{L('Không có tệp phù hợp.', 'No matching files.')}</p>
            ) : (
              <table className="w-full border-collapse text-left text-[13px]">
                <thead className="sticky top-0 bg-slate-100 text-[13px] font-medium text-slate-800">
                  <tr>
                    <th className="w-8 border-b border-slate-200 px-2 py-1.5">
                      <input
                        type="checkbox"
                        checked={syncFiles.length > 0 && syncFiles.every(f => syncSelIds.has(f.id))}
                        onChange={e => {
                          if (e.target.checked) setSyncSelIds(new Set(syncFiles.map(f => f.id)))
                          else setSyncSelIds(new Set())
                        }}
                      />
                    </th>
                    <th className="border-b border-slate-200 px-2 py-1.5">{L('Tên tệp', 'File name')}</th>
                    <th className="border-b border-slate-200 px-2 py-1.5">{L('Loại', 'Kind')}</th>
                    <th className="border-b border-slate-200 px-2 py-1.5 text-right">{L('Kích thước', 'Size')}</th>
                  </tr>
                </thead>
                <tbody>
                  {syncFiles.map(f => (
                    <tr
                      key={f.id}
                      onClick={() => setSyncSelIds(prev => { const n = new Set(prev); if (!n.delete(f.id)) n.add(f.id); return n })}
                      className="cursor-pointer border-b border-slate-100 hover:bg-blue-50/60"
                    >
                      <td className="px-2 py-1" onClick={e => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={syncSelIds.has(f.id)}
                          onChange={() => setSyncSelIds(prev => { const n = new Set(prev); if (!n.delete(f.id)) n.add(f.id); return n })}
                        />
                      </td>
                      <td className="max-w-xs truncate px-2 py-1 font-medium text-slate-800" title={f.path}>{f.name}</td>
                      <td className="px-2 py-1 text-slate-500">{f.kind}</td>
                      <td className="px-2 py-1 text-right tabular-nums text-slate-600">{fmtSize(f.size)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {syncMsg && (
            <p className="rounded bg-blue-50 px-3 py-2 text-xs font-medium text-[#0284c7]">{syncMsg}</p>
          )}
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-4 py-2.5">
          <button type="button" onClick={() => syncDlg.current?.close()} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
            {L('Đóng', 'Close')}
          </button>
          <button
            type="button"
            disabled={!syncDev || syncBusy}
            onClick={submitCaseSync}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0284c7] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0064b4] disabled:opacity-50"
          >
            <RefreshCw size={13} className={syncBusy ? 'animate-spin' : ''} />
            <span>{syncSelIds.size ? L(`Đồng bộ ${syncSelIds.size} tệp`, `Sync ${syncSelIds.size} files`) : L('Đồng bộ thiết bị này', 'Sync this device')}</span>
          </button>
        </div>
      </dialog>

      {openAuditModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setOpenAuditModal(false)}>
          <div className="w-full max-w-2xl rounded-xl bg-white shadow-2xl overflow-hidden flex flex-col max-h-[82vh]" onClick={e => e.stopPropagation()}>
            <div className="flex h-11 items-center justify-between bg-[#071530] text-white px-4">
              <span className="font-semibold text-xs flex items-center gap-2 text-[#0284c7]">
                <History size={14} />
                {L('Nhật ký vụ án', 'Case Log')}: {name}
              </span>
              <div className="flex items-center gap-2">
                <button type="button" onClick={loadAudit} disabled={auditBusy} className="text-slate-300 hover:text-white cursor-pointer text-xs">
                  {auditBusy ? L('Đang tải…', 'Loading…') : L('Làm mới', 'Refresh')}
                </button>
                <button type="button" onClick={() => setOpenAuditModal(false)} className="text-slate-400 hover:text-white cursor-pointer">
                  <X size={16} />
                </button>
              </div>
            </div>
            <div className="p-4 flex-1 overflow-auto">
              {(() => {
                const list = auditItems.filter(a => !a.target || a.target === name || a.target.startsWith(`${name}/`) || a.target.includes(name))
                if (auditBusy && !list.length) return <p className="py-8 text-center text-xs text-slate-400">{L('Đang tải nhật ký…', 'Loading log…')}</p>
                if (!list.length) return <p className="py-8 text-center text-xs text-slate-400">{L('Chưa có nhật ký hoạt động nào cho vụ án này.', 'No activity recorded for this case.')}</p>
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
                const detailLabel = (d: string) => (isVi ? ({ 'hdd': 'Thẻ nhớ / USB', 'phone': 'Điện thoại', 'usb': 'USB' }[d] ?? d) : d)
                return (
                  <ul className="divide-y divide-slate-200 text-xs">
                    {list.map(a => (
                      <li key={a.id} className="flex items-start justify-between gap-3 py-2">
                        <div className="min-w-0 flex-1">
                          <span className="rounded bg-[#0284c7]/15 px-1.5 py-0.5 font-mono text-xs font-semibold text-[#0284c7] mr-2">
                            {actLabel(a.action)}
                          </span>
                          {a.target && <span className="font-medium text-slate-800">{a.target}</span>}
                          {a.detail && <p className="mt-0.5 text-xs text-slate-500">{detailLabel(a.detail)}</p>}
                        </div>
                        <span className="shrink-0 font-mono tabular-nums text-xs text-slate-400">{a.created_at.replace('T', ' ')}</span>
                      </li>
                    ))}
                  </ul>
                )
              })()}
            </div>
          </div>
        </div>
      )}

      {openGraphModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-5xl rounded-xl bg-white shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex h-11 items-center justify-between bg-[#071530] text-white px-4">
              <span className="font-semibold text-xs flex items-center gap-2 text-[#0284c7]">
                <Network size={14} />
                Sơ đồ liên kết thực thể & bằng chứng vụ án: {name}
              </span>
              <button
                type="button"
                onClick={() => setOpenGraphModal(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-4 flex-1 overflow-auto">
              <GraphView name={name} />
            </div>
          </div>
        </div>
      )}
    </div>
    {contextAt && selectedArtifact && <div className="df-popup flex flex-col text-left" style={{top:contextAt.y,left:contextAt.x}}>
      {li >= 0 && <button className="p-2 text-left hover:bg-slate-100" onClick={()=>setLightbox(true)}>{L('Toàn màn hình','Full screen')}</button>}
      <button className="p-2 text-left hover:bg-slate-100" onClick={()=>setShowTagsDrawer(true)}>{L('Nhãn và ghi chú','Tags and notes')}</button>
      {similarButton(selectedArtifact.raw)}
      {selectedArtifact.raw?.file_url && <a className="p-2 hover:bg-slate-100" href={selectedArtifact.raw.file_url} download>{L('Tải bản gốc','Download original')}</a>}
    </div>}
    </CaseShell>
  )
}

// -------------------------------------------------------------
// SƠ ĐỒ QUAN HỆ GRAPH VIEW XUẤT CHO GRAPH.TSX
// -------------------------------------------------------------
export function GraphView({ name, all = false }: { name: string; all?: boolean }) {
  const [g, setG] = useState<Graph | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    setG(null)
    setErr('')
    ;(all ? api.graphAll() : api.graph(name)).then(setG).catch((e: Error) => setErr(e.message))
  }, [name, all])

  const html = useMemo(
    () => g && graphHtml(name, g, location.origin, { src: location.origin + VIS }),
    [g, name]
  )
  const download = async () => {
    if (!g) return
    try {
      const inline = await fetch(VIS).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.text()
      })
      const url = URL.createObjectURL(
        new Blob([graphHtml(name, g, location.origin, { inline })], { type: 'text/html' })
      )
      const a = document.createElement('a')
      a.href = url
      a.download = `so-do-quan-he-${name}.html`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) {
      setErr(`Không tải được thư viện sơ đồ: ${(e as Error).message}`)
    }
  }

  if (err)
    return (
      <p role="alert" className="text-red-500 text-xs">
        {err}
      </p>
    )
  if (!g || !html)
    return (
      <div
        className="h-[60vh] animate-pulse bg-slate-200 rounded-xl flex items-center justify-center text-xs text-slate-500"
        aria-label="Đang tải sơ đồ"
      >
        Đang xây dựng sơ đồ liên kết thực thể...
      </div>
    )
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <p className="text-xs text-slate-600">
          <strong className="text-slate-800">{g.nodes.length}</strong> đối tượng &bull;{' '}
          <strong className="text-slate-800">{g.edges.length}</strong> liên kết. Bấm vào đường nối để
          xem bằng chứng gốc.
        </p>
        <button
          type="button"
          onClick={() => void download()}
          className="ml-auto inline-flex items-center gap-1.5 rounded bg-[#0284c7] hover:bg-[#0369a1] text-white px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors"
        >
          <Download className="h-3.5 w-3.5" /> Tải file HTML
        </button>
      </div>
      <iframe
        title={`Sơ đồ quan hệ vụ án ${name}`}
        srcDoc={html}
        sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
        className="h-[65vh] w-full rounded border border-slate-300 bg-white"
      />
    </section>
  )
}

// -------------------------------------------------------------
// MODAL THU THẬP DỮ LIỆU ĐIỆN THOẠI USB / ADB
// -------------------------------------------------------------
function CollectModal({ name, onClose }: { name: string; onClose: () => void }) {
  const { lang, t } = useI18n()
  const isVi = lang === 'vi'
  const L = (vi: string, en: string) => (isVi ? vi : en)
  const [type, setType] = useState<DeviceType>('phone')
  const [dn, setDn] = useState('')
  const [usb, setUsb] = useState<{
    type: DeviceType
    name: string
    serial?: string | null
    ios?: boolean
  } | null>(null)
  const [usbList, setUsbList] = useState<
    { type: DeviceType; name: string; serial?: string | null; ios?: boolean }[]
  >([])
  const [pull, setPull] = useState<Awaited<ReturnType<typeof api.pullStatus>> | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    let live = true
    api
      .usb()
      .then((r) => {
        if (!live) return
        const list = (r.items ?? []).map((it: any) => ({
          type: (it.type as DeviceType) || 'phone',
          name: it.name,
          serial: it.serial ?? null,
          ios: it.ios ?? false,
        }))
        setUsbList(list)
        const d = list.find((it: any) => !it.ios) ?? list[0] ?? null
        setUsb(d)
        if (d) {
          setType(d.type)
          setDn(d.name)
        }
      })
      .catch(() => {})
    api
      .pullStatus()
      .then((s) => {
        if (s.running) setPull(s)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    if (!pull?.running) return
    const id = setInterval(() => {
      api
        .pullStatus()
        .then((s) => {
          setPull(s)
          if (!s.running) clearInterval(id)
        })
        .catch(() => {})
    }, 2000)
    return () => clearInterval(id)
  }, [pull?.running])

  const startPull = async (e: FormEvent) => {
    e.preventDefault()
    const targetName = dn.trim()
    if (!targetName) return setErr('Vui lòng nhập tên thiết bị')
    setBusy(true)
    setErr('')
    try {
      await api.pull(name, targetName, usb?.serial ?? undefined)
      const st = await api.pullStatus()
      setPull(st)
    } catch (e) {
      setErr(e instanceof Error ? e.message : t('Cannot start extraction'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-lg rounded-xl bg-white shadow-2xl overflow-hidden">
        <div className="flex h-11 items-center justify-between bg-[#071530] text-white px-4">
          <span className="font-semibold text-xs flex items-center gap-2 text-[#0284c7]">
            <Smartphone size={14} />
            {L('Thu thập dữ liệu USB / ADB', 'Collect USB / ADB Data')}
          </span>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer">
            <X size={16} />
          </button>
        </div>

        <div className="p-4">
          <div role="alert" title={err} className={`mb-3 truncate rounded p-2 text-xs text-red-600 ${err ? 'bg-red-50' : 'invisible'}`}>{err || '\u00a0'}</div>

          {pull?.running ? (
            <div className="space-y-3 py-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">{t('Extracting: ')}{pull.device || t('Devices')}</span>
                <span className="font-semibold text-[#0284c7]">{pull.pct}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                <div
                  className="h-full bg-[#0284c7] transition-colors duration-300"
                  style={{ width: `${pull.pct}%` }}
                />
              </div>
              <p className="text-xs text-slate-500">
                Đã kéo {pull.files}/{pull.total_files} tệp ({fmtSize(pull.bytes)})
              </p>
            </div>
          ) : (
            <form onSubmit={startPull} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Loại thiết bị:
                </label>
                <select
                  value={type}
                  onChange={(e) => setType(e.target.value as DeviceType)}
                  className="w-full rounded border border-slate-300 p-2 text-xs"
                >
                  <option value="phone">{t('Android / iOS phone')}</option>
                  <option value="hdd">{t('HDD / USB drive')}</option>
                  <option value="camera">{t('Camera DVR')}</option>
                  <option value="laptop">{t('Laptop / PC')}</option>
                  <option value="other">{t('Other')}</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Tên thiết bị nhận diện:
                </label>
                <input
                  type="text"
                  value={dn}
                  onChange={(e) => setDn(e.target.value)}
                  placeholder={t('e.g. Samsung Galaxy A52 (0987654321)')}
                  className="w-full rounded border border-slate-300 p-2 text-xs"
                />
              </div>

              {usbList.length > 1 && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Thiết bị đang cắm:
                  </label>
                  <select
                    value={usb?.name ?? ''}
                    onChange={(e) => {
                      const d = usbList.find((u) => u.name === e.target.value)
                      if (d) { setUsb(d); setType(d.type); setDn(d.name) }
                    }}
                    className="w-full rounded border border-slate-300 p-2 text-xs"
                  >
                    {usbList.map((u) => (
                      <option key={u.name + u.serial} value={u.name}>
                        {u.name} {u.ios ? '(iOS — thu qua backup)' : '(Android — thu qua ADB)'}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {usb ? (
                <div className={`rounded p-2 text-xs border flex items-center gap-2 ${usb.ios ? 'bg-amber-50 border-amber-200 text-amber-800' : 'bg-emerald-50 border-emerald-200 text-emerald-800'}`}>
                  <span className={`flex h-9 w-7 shrink-0 items-center justify-center overflow-hidden rounded ${usb.ios ? 'text-red-500' : 'text-emerald-600'}`}>
                    <DeviceThumb name={usb.name} serial={usb.serial} ios={usb.ios} type={usb.type} className="h-4 w-4" />
                  </span>
                  <span>
                    Phát hiện thiết bị kết nối: <strong>{usb.name}</strong> ({usb.serial || 'USB'})
                    {usb.ios && (
                      <span className="block mt-0.5 font-semibold">
                        ✓ iPhone thu được qua iTunes backup: ảnh/video, danh bạ, cuộc gọi, SMS. Dữ liệu app (Zalo/WhatsApp) bị sandbox chặn.
                      </span>
                    )}
                  </span>
                </div>
              ) : (
                <div className="rounded bg-amber-50 border border-amber-200 p-2 text-xs text-amber-800">
                  Chưa phát hiện thiết bị ADB cắm qua USB. Hãy cắm cáp và bật gỡ lỗi USB trên điện thoại.
                </div>
              )}

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Đóng
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded bg-[#0284c7] hover:bg-[#0369a1] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50 cursor-pointer"
                >
                  {busy ? t('Starting...') : t('Start collection')}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}

// -------------------------------------------------------------
// MODAL TẢI LÊN TÀI LIỆU CHỨNG CỨ
// -------------------------------------------------------------
function CaseManagerDialog({
  name,
  caseList,
  onClose,
  onChanged,
}: {
  name: string
  caseList: { name: string }[]
  onClose: () => void
  onChanged: (newName?: string) => void
}) {
  const [newCase, setNewCase] = useState('')
  const [newNote, setNewNote] = useState('')
  const [editName, setEditName] = useState(name)
  const [editNote, setEditNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const createCase = async (e: FormEvent) => {
    e.preventDefault()
    if (!newCase.trim()) return
    setBusy(true)
    setErr('')
    try {
      const c = await api.createCase(newCase.trim(), newNote)
      setNewCase('')
      setNewNote('')
      onChanged(c.name)
    } catch (x) {
      setErr(x instanceof Error ? x.message : 'Lỗi tạo vụ án')
    } finally {
      setBusy(false)
    }
  }
  const renameCase = async (e: FormEvent) => {
    e.preventDefault()
    if (!editName.trim()) return
    setBusy(true)
    setErr('')
    try {
      const c = await api.updateCase(name, editName.trim(), editNote)
      onChanged(c.name)
    } catch (x) {
      setErr(x instanceof Error ? x.message : 'Lỗi đổi tên')
    } finally {
      setBusy(false)
    }
  }
  const deleteCase = async () => {
    if (!(await askConfirm('Xoá vụ án "' + name + '"?', 'Toàn bộ chứng cứ sẽ chuyển vào thùng rác.'))) return
    setBusy(true)
    setErr('')
    try {
      await api.deleteCase(name)
      onChanged('/')
    } catch (x) {
      setErr(x instanceof Error ? x.message : 'Lỗi xoá vụ án')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-lg rounded-xl bg-white shadow-2xl overflow-hidden">
        <div className="flex h-11 items-center justify-between bg-[#071530] text-white px-4">
          <span className="font-semibold text-xs flex items-center gap-2 text-[#0284c7]">
            <Plus size={14} /> Quản lý vụ án / dự án
          </span>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer">
            <X size={16} />
          </button>
        </div>
        <div className="p-4 space-y-4">
          <div role="alert" title={err} className={`truncate rounded p-2 text-xs text-red-600 ${err ? 'bg-red-50' : 'invisible'}`}>{err || '\u00a0'}</div>

          <form onSubmit={createCase} className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700">Tạo vụ án mới:</label>
            <input value={newCase} onChange={(e) => setNewCase(e.target.value)} placeholder="Tên vụ án mới" className="w-full rounded border border-slate-300 p-2 text-xs" />
            <input value={newNote} onChange={(e) => setNewNote(e.target.value)} placeholder="Ghi chú (tuỳ chọn)" className="w-full rounded border border-slate-300 p-2 text-xs" />
            <button type="submit" disabled={busy} className="rounded bg-[#0284c7] hover:bg-[#0369a1] px-3 py-1.5 text-xs text-white disabled:opacity-50 cursor-pointer">
              {busy ? '...' : 'Tạo vụ án'}
            </button>
          </form>

          <div className="border-t border-slate-200 pt-3 space-y-2">
            <label className="block text-xs font-semibold text-slate-700">
              Sửa vụ án hiện tại: <span className="font-normal text-slate-400">{name}</span>
            </label>
            <input value={editName} onChange={(e) => setEditName(e.target.value)} className="w-full rounded border border-slate-300 p-2 text-xs" />
            <input value={editNote} onChange={(e) => setEditNote(e.target.value)} placeholder="Ghi chú (tuỳ chọn)" className="w-full rounded border border-slate-300 p-2 text-xs" />
            <div className="flex gap-2">
              <button type="button" onClick={renameCase} disabled={busy} className="rounded bg-[#0284c7] hover:bg-[#0369a1] px-3 py-1.5 text-xs text-white disabled:opacity-50 cursor-pointer">Đổi tên</button>
              <button type="button" onClick={deleteCase} disabled={busy} className="rounded bg-red-600 hover:bg-red-500 px-3 py-1.5 text-xs text-white disabled:opacity-50 cursor-pointer">Xoá vụ án</button>
            </div>
          </div>

          <div className="border-t border-slate-200 pt-2">
            <h4 className="text-xs font-semibold text-slate-700 mb-1">Các vụ án ({caseList.length}):</h4>
            <div className="max-h-40 overflow-y-auto space-y-1">
              {caseList.map((c) => (
                <div key={c.name} className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-700">{c.name}</div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function UploadModal({
  name,
  devices,
  onSuccess,
  onClose,
}: {
  name: string
  devices: Device[]
  onSuccess?: (msg: string) => void
  onClose: () => void
}) {
  const { lang, t } = useI18n()
  const isVi = lang === 'vi'
  const L = (vi: string, en: string) => (isVi ? vi : en)
  const [fileList, setFileList] = useState<FileList | null>(null)
  const [targetDevice, setTargetDevice] = useState(devices[0]?.name || '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const handleUpload = async (e: FormEvent) => {
    e.preventDefault()
    if (!fileList || fileList.length === 0) return setErr('Vui lòng chọn ít nhất 1 tệp')
    setBusy(true)
    setErr('')
    try {
      const filesArr = Array.from(fileList)
      const res = await api.upload(filesArr, name, targetDevice || undefined)
      const cnt = res.saved || filesArr.length
      onSuccess?.(L(
        `Tải lên thành công ${cnt} tệp${targetDevice ? ` vào thiết bị "${targetDevice}"` : ''}`,
        `Uploaded ${cnt} file(s)${targetDevice ? ` to "${targetDevice}"` : ''} successfully`,
      ))
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Tải lên thất bại')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-md rounded-xl bg-white shadow-2xl overflow-hidden">
        <div className="flex h-11 items-center justify-between bg-[#071530] text-white px-4">
          <span className="font-semibold text-xs flex items-center gap-2 text-[#00bcd4]">
            <Upload size={14} />
            {L('Tải lên tài liệu chứng cứ', 'Upload Evidence Files')}
          </span>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer">
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleUpload} className="p-4 space-y-3">
          <div role="alert" title={err} className={`truncate rounded p-2 text-xs text-red-600 ${err ? 'bg-red-50' : 'invisible'}`}>{err || '\u00a0'}</div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Gán vào thiết bị chứng cứ:
            </label>
            <select
              value={targetDevice}
              onChange={(e) => setTargetDevice(e.target.value)}
              className="w-full rounded border border-slate-300 p-2 text-xs"
            >
              <option value="">{t('Unassigned (Common evidence)')}</option>
              {devices.map((d) => (
                <option key={d.name} value={d.name}>
                  {d.name} ({t(DEVICE_LABELS[d.type])})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Chọn tệp (PDF, CSV, TXT, Ảnh, Video, DB...):
            </label>
            <input
              type="file"
              multiple
              onChange={(e) => setFileList(e.target.files)}
              className="w-full text-xs text-slate-500 file:mr-2 file:rounded file:border-0 file:bg-slate-100 file:px-2.5 file:py-1.5 file:text-xs file:font-semibold file:text-slate-700 hover:file:bg-slate-200"
            />
          </div>

          <div className="pt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Đóng
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded bg-[#0284c7] hover:bg-[#0369a1] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50 cursor-pointer"
            >
              {busy ? t('Uploading...') : t('Upload now')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

// -------------------------------------------------------------
// MODAL ĐÓNG GÓI & XUẤT BÁO CÁO CHỨNG CỨ
// -------------------------------------------------------------
function PackageModal({ name, onClose }: { name: string; onClose: () => void }) {
  const { lang, t } = useI18n()
  const isVi = lang === 'vi'
  const L = (vi: string, en: string) => (isVi ? vi : en)
  const [pkgs, setPkgs] = useState<PackageItem[]>([])
  const [busy, setBusy] = useState(false)
  const [desc, setDesc] = useState('')

  const loadPkgs = async () => {
    try {
      const p = await api.images(name)
      setPkgs(p)
    } catch {}
  }

  useEffect(() => {
    loadPkgs()
  }, [name])

  const createPkg = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      await api.createPackage(name)
      setDesc('')
      await loadPkgs()
    } catch {} finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-lg rounded-xl bg-white shadow-2xl overflow-hidden">
        <div className="flex h-11 items-center justify-between bg-[#071530] text-white px-4">
          <span className="font-semibold text-xs flex items-center gap-2 text-[#00bcd4]">
            <Archive size={14} />
            {L('Đóng gói & Báo cáo hồ sơ chứng cứ vụ án', 'Package & Report Case Evidence')}
          </span>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer">
            <X size={16} />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <form onSubmit={createPkg} className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700">
              Tạo gói nén chứng cứ điện tử:
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder={t('Packaging note (e.g. Handover to prosecutor round 1)...')}
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                className="flex-1 rounded border border-slate-300 p-2 text-xs"
              />
              <button
                type="submit"
                disabled={busy}
                className="rounded bg-[#0284c7] hover:bg-[#0369a1] px-3 py-2 text-xs font-medium text-white disabled:opacity-50 cursor-pointer"
              >
                {busy ? t('Creating...') : t('Package')}
              </button>
            </div>
          </form>

          <div>
            <h4 className="text-xs font-semibold text-slate-700 mb-2">{t('Exported packages')}:</h4>
            {pkgs.length === 0 ? (
              <p className="text-xs text-slate-400 italic">{t('No packages created yet.')}</p>
            ) : (
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {pkgs.map((p) => (
                  <div
                    key={p.name}
                    className="flex items-center justify-between rounded border border-slate-200 p-2 text-xs bg-slate-50"
                  >
                    <div>
                      <p className="font-medium text-slate-800">{p.name}</p>
                      <p className="text-xs text-slate-500 font-mono">
                        {fmtSize(p.size)} · {p.created_at}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className={`rounded px-1.5 py-0.5 font-semibold ${
                          p.image_kind === 'recovered' ? 'bg-amber-100 text-amber-800' :
                          p.image_kind === 'mixed' ? 'bg-indigo-100 text-indigo-800' :
                          'bg-sky-100 text-sky-800'
                        }`}>
                          {p.image_kind === 'recovered' ? 'Image: Khôi phục' : p.image_kind === 'mixed' ? 'Image: Trích xuất + Khôi phục' : 'Image: Trích xuất'}
                        </span>
                        {p.extracted_count != null && (
                          <span className="text-slate-600">
                            Trích xuất: {p.extracted_count} · Khôi phục: {p.recovered_count ?? 0}
                          </span>
                        )}
                      </div>
                    </div>
                    <a
                      href={api.imageUrl(p.id)}
                      download
                      className="rounded bg-white px-2.5 py-1 text-xs border border-slate-300 text-slate-700 hover:bg-slate-100 flex items-center gap-1 cursor-pointer"
                    >
                      <Download size={12} /> Tải về
                    </a>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

// -------------------------------------------------------------
// MODAL QUẢN LÝ THIẾT BỊ VỤ ÁN
// -------------------------------------------------------------
function DeviceMgrModal({
  name,
  devs,
  onClose,
}: {
  name: string
  devs: { items: Device[]; unassigned: number } | null
  onClose: () => void
}) {
  const [newDevName, setNewDevName] = useState('')
  const [newDevType, setNewDevType] = useState<DeviceType>('phone')
  const [busy, setBusy] = useState(false)
  const { lang, t } = useI18n()
  const isVi = lang === 'vi'
  const L = (vi: string, en: string) => (isVi ? vi : en)

  const addDevice = async (e: FormEvent) => {
    e.preventDefault()
    if (!newDevName.trim()) return
    setBusy(true)
    try {
      await api.createDevice(name, newDevName.trim(), newDevType)
      setNewDevName('')
      onClose()
    } catch {} finally {
      setBusy(false)
    }
  }

  const removeDevice = async (dn: string) => {
    if (!(await askConfirm('Xoá thiết bị "' + dn + '"?', 'Toàn bộ tài liệu của thiết bị này cũng bị xoá.'))) return
    setBusy(true)
    try {
      await api.deleteDevice(name, dn)
      onClose()
    } catch {} finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-lg rounded-xl bg-white shadow-2xl overflow-hidden">
        <div className="flex h-11 items-center justify-between bg-[#071530] text-white px-4">
          <span className="font-semibold text-xs flex items-center gap-2 text-[#00bcd4]">
            <HardDrive size={14} />
            {L('Quản lý thiết bị thu giữ trong vụ án', 'Manage Seized Devices in Case')}
          </span>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer">
            <X size={16} />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <form onSubmit={addDevice} className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700">
              Đăng ký thêm thiết bị mới:
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder={t('Device name (e.g. iPhone 13 of Le Van C)...')}
                value={newDevName}
                onChange={(e) => setNewDevName(e.target.value)}
                className="flex-1 rounded border border-slate-300 p-2 text-xs"
              />
              <select
                value={newDevType}
                onChange={(e) => setNewDevType(e.target.value as DeviceType)}
                className="rounded border border-slate-300 p-2 text-xs"
              >
                <option value="phone">{t('Phone')}</option>
                <option value="laptop">{t('Laptop / PC')}</option>
                <option value="hdd">{t('HDD / USB drive')}</option>
                <option value="camera">{t('Camera DVR')}</option>
                <option value="other">{t('Other')}</option>
              </select>
              <button
                type="submit"
                disabled={busy}
                className="rounded bg-[#0284c7] hover:bg-[#0369a1] px-3 py-2 text-xs font-medium text-white disabled:opacity-50 cursor-pointer"
              >
                Thêm
              </button>
            </div>
          </form>

          <div>
            <h4 className="text-xs font-semibold text-slate-700 mb-2">
              Danh sách thiết bị ({devs?.items.length || 0}):
            </h4>
            <div className="space-y-1.5 max-h-52 overflow-y-auto">
              {devs?.items.map((d) => (
                <div
                  key={d.name}
                  className="flex items-center justify-between rounded border border-slate-200 p-2 text-xs bg-slate-50"
                >
                  <div className="flex items-center gap-2">
                    <span className="flex h-9 w-7 shrink-0 items-center justify-center overflow-hidden rounded text-slate-500">
                      <DeviceThumb name={d.info?.name || d.name} serial={d.serial} type={d.type} className="h-4 w-4" />
                    </span>
                    <div>
                      <p className="font-semibold text-slate-800">{d.name}</p>
                      <p className="text-xs text-slate-500">{t(DEVICE_LABELS[d.type])}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-500 font-medium">
                      {d.count || 0} tệp chứng cứ
                    </span>
                    <button
                      type="button"
                      onClick={() => removeDevice(d.name)}
                      disabled={busy}
                      className="text-red-500 hover:text-red-700 cursor-pointer disabled:opacity-40"
                      title="Xoá thiết bị"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

    </div>
  )
}
