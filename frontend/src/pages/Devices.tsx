import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent, MouseEvent, ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { FolderPlus, FolderCog, X, ChevronLeft, ChevronRight, ChevronDown, HardDrive, Smartphone, Layers, Files, AlertTriangle, Plus, LogOut, Play, RotateCcw, KeyRound, Download, RefreshCw, History, Pencil, Trash2, Eye, FolderOpen, BarChart3, PieChart, ListTree, CheckCircle2, Activity } from 'lucide-react'
import { logout } from '../auth'
import { DeviceThumb } from '../components/DeviceThumb'
import { useI18n } from '../i18n'
import { NotificationBell, useNotify } from '../notify'
import { api, ApiError, fmtSize } from '../api'
import type { AuditEntry, Case, Device, FileItem, Kind, DeviceAcqState, DeviceInfo, SystemStats, SyncItem } from '../api'

type Usb = Awaited<ReturnType<typeof api.usb>>['items'][number]
type Stage = DeviceAcqState['stage']
type Card = { name: string; serial: string | null; usb?: Usb; dev?: Device }

const STAGE_CONFIG: Record<
  Stage,
  { label: string; enLabel: string; btn: string; enBtn: string; borderCls: string }
> = {
  // màu vạch trái của thẻ thay cho nhãn (viền ngoài để xám nhạt): vàng = đã có image, xanh dương = đang chạy, xanh lá = xong, đỏ = lỗi
  new: { label: 'Chưa image', enLabel: 'Not imaged', btn: 'Đóng image & Hash SHA-256', enBtn: 'Create Image & SHA-256', borderCls: 'border-l-line' },
  imaging: { label: 'Đang image…', enLabel: 'Imaging…', btn: 'Đang đóng image…', enBtn: 'Creating image…', borderCls: 'border-l-blue-500' },
  imaged: { label: 'Đã image', enLabel: 'Imaged', btn: 'Bắt đầu trích xuất', enBtn: 'Start Extraction', borderCls: 'border-l-amber-400' },
  partial: { label: 'Thu dở', enLabel: 'Partial', btn: 'Tiếp tục trích xuất', enBtn: 'Resume Extraction', borderCls: 'border-l-amber-400' },
  extracting: { label: 'Đang thu…', enLabel: 'Extracting…', btn: 'Đang trích xuất…', enBtn: 'Extracting…', borderCls: 'border-l-blue-500' },
  done: { label: 'Hoàn tất', enLabel: 'Done', btn: 'Xem chứng cứ vụ án', enBtn: 'View Case Evidence', borderCls: 'border-l-emerald-500' },
  error: { label: 'Lỗi', enLabel: 'Error', btn: 'Trích xuất lại', enBtn: 'Retry Extraction', borderCls: 'border-l-rose-500' },
}

const CASE_KEY = 'mf_case'
// loại tệp cho dashboard: cùng key/màu với STORE ở CaseDetail.tsx và _STORE_SQL ở main.py
const FILE_TYPES = [
  { key: 'image', label: 'Hình ảnh', en: 'Images', color: '#2a78d6' },
  { key: 'video', label: 'Video', en: 'Videos', color: '#eb6834' },
  { key: 'audio', label: 'Âm thanh', en: 'Audio', color: '#1baf7a' },
  { key: 'document', label: 'Tài liệu', en: 'Documents', color: '#eda100' },
  { key: 'chat', label: 'Tin nhắn', en: 'Messages', color: '#0ea5e9' },
  { key: 'archive', label: 'Tệp nén', en: 'Archives', color: '#e87ba4' },
  { key: 'apk', label: 'Tệp cài đặt', en: 'Installers', color: '#008300' },
  { key: 'appdata', label: 'Dữ liệu ứng dụng', en: 'App Data', color: '#6250d6' },
  { key: 'system', label: 'Hệ thống', en: 'System', color: '#e34948' },
  { key: 'other', label: 'Khác', en: 'Other', color: '#9ca3af' },
]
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
        className="invisible pointer-events-none absolute top-full right-0 z-50 mt-1 w-max max-w-56 rounded-md bg-[#0a1f44] px-2 py-1 text-[11px] font-medium leading-snug text-white opacity-0 shadow-xl border border-white/20 transition-opacity duration-100 group-hover/tip:visible group-hover/tip:opacity-100 group-focus-within/tip:visible group-focus-within/tip:opacity-100">
        {tip}
      </span>
    </span>
  )
}

export default function Devices() {
  const navigate = useNavigate()
  const { lang, t, theme } = useI18n()
  const isVi = lang === 'vi'
  const L = (vi: string, en: string) => (isVi ? vi : en)
  const [cases, setCases] = useState<Case[] | null>(null)
  const [caseName, setCaseName] = useState('')
  const [usb, setUsb] = useState<Usb[]>([])
  const [devs, setDevs] = useState<Device[]>([])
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
        setCaseName(cs.find(c => c.name === saved)?.name ?? cs[0]?.name ?? '')
      })
      .catch((e: Error) => setErr(e.message))
  }, [])

  const pickCase = (name: string) => {
    setCaseName(name)
    localStorage.setItem(CASE_KEY, name)
  }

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
        + (queued < r.items.length ? L(`; bỏ qua ${r.items.length - queued} máy chưa đóng image`, `; skipped ${r.items.length - queued} unimaged device(s)`) : ''))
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
    const tick = () =>
      Promise.all([api.usb(), api.deviceStatus(), caseName ? api.devices(caseName) : null])
        .then(([u, s, dv]) => {
          if (!alive) return
          setUsb(u.items.filter(d => d.type === 'phone' || d.type === 'hdd'))
          setStates(Object.fromEntries(s.items.map(x => [`${x.case}\n${x.device}`, x])))
          setDevs(dv ? dv.items.filter(x => x.type === 'phone' || x.type === 'hdd') : [])
        })
        .catch(() => {}) // lỗi poll (vd backend đang khởi động lại) không hiện banner; giữ dữ liệu cũ, lần poll sau tự cập nhật

    tick()
    const id = setInterval(tick, 2000)
    return () => { alive = false; clearInterval(id) }
  }, [caseName])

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

  // Đóng image chỉ khi bấm nút trên thẻ; máy đã có image (đóng xong) thì tự trích xuất tiếp
  const prevRunRef = useRef<Record<string, boolean>>({})
  useEffect(() => {
    for (const [k, st] of Object.entries(states)) {
      const was = prevRunRef.current[k]
      if (was && !st.running && st.done && !st.error) {
        const dev = k.split('\n')[1] || k
        notify(L(`Hoàn tất xử lý "${dev}"`, `Completed processing "${dev}"`))
      }
      prevRunRef.current[k] = !!st.running
    }
  }, [states])

  const autoTried = useRef<Record<string, string>>({})
  useEffect(() => {
    if (!caseName) return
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
          setErr(c.usb.type === 'hdd'
            ? L('Chưa có thẻ nhớ trong khe', 'No memory card inserted')
            : L(`Thiết bị "${c.name}" chưa bật Gỡ lỗi USB / Tin cậy máy tính`, `Device "${c.name}" has not enabled USB Debugging / Trust Computer`))
          return
        }
        await api.deviceImage(caseName, c.name, c.serial)
        notify(L(`Bắt đầu thu thập & đóng gói "${c.name}"`, `Started acquisition for "${c.name}"`))
      } else if (stage === 'imaged' || stage === 'partial' || stage === 'error') {
        await api.deviceExtract(caseName, c.name)
        notify(L(`Bắt đầu trích xuất dữ liệu "${c.name}"`, `Started extraction for "${c.name}"`))
      } else if (stage === 'done') {
        navigate(`/cases/${encodeURIComponent(caseName)}?device=${encodeURIComponent(c.name)}`)
      }
    } catch (e) {
      setErr((e as Error).message)
    }
  }

  return (
    <div className={`${theme === 'dark' ? 'app-bg' : theme === 'light' ? 'app-bg-light' : 'bg-canvas'} h-dvh w-full overflow-hidden text-ink flex flex-col`}>
      {/* Header: cùng kiểu thanh menu trang chứng cứ (CaseDetail ROW 1) */}
      <header className="sticky top-0 z-30 shrink-0 bg-[#0a1f44] text-white border-b border-[#081833]">
        <div className="flex h-11 items-center justify-between px-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center min-w-0">
              <span className="case-highlight-box">
                <span className="case-highlight-inner px-3 py-0.5 text-[14px] font-extrabold uppercase tracking-wider text-[#00b8ff] whitespace-nowrap">
                  {t('FORENSIC INVESTIGATION')}
                </span>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <select
              value={caseName}
              onChange={e => pickCase(e.target.value)}
              title={L("Chọn vụ án / dự án", "Select case / project")}
              className="inline-flex items-center max-w-[220px] rounded bg-[#0c223c] hover:bg-[#123055] text-white border border-white/20 px-2 py-1 text-xs font-medium transition-colors cursor-pointer outline-none [&>option]:bg-[#0a1f44] [&>option]:text-white"
            >
              {!cases?.length && <option value="" className="bg-[#0a1f44] text-white">{L("Chưa có vụ án", "No cases yet")}</option>}
              {cases?.map(c => (
                <option key={c.name} value={c.name} className="bg-[#0a1f44] text-white">{c.name}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={openCreate}
              title={L("Quản lý vụ án", "Manage Cases")}
              aria-label={L("Quản lý vụ án", "Manage Cases")}
              className="inline-flex items-center gap-1 rounded bg-white/10 hover:bg-[#0077cc] text-white px-1.5 py-1 text-[11px] font-medium cursor-pointer transition-colors"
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
              className="inline-flex items-center gap-1.5 rounded bg-white/10 hover:bg-red-500/20 text-white px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ml-1"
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

        {err && (
          <div className="mb-4 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700" role="alert">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{err}</span>
          </div>
        )}

        {/* Dashboard thống kê đồng bộ toàn hệ thống (hiển thị giống nhau ở mọi vụ án) */}
        {caseName && (() => {
          const allDevList = globalDevs.length ? globalDevs : devs.map(d => ({ ...d, _case: caseName }))
          const devStates = allDevList.map(d => {
            const st = states[`${d._case}\n${d.name}`]
            return { st, stage: ((st && st.stage !== 'new' ? st.stage : d.stage) ?? 'new') as Stage }
          })
          const devTotalCount = Math.max(allDevList.length, cards.length)
          const fsUse = globalFstat ?? fstat
          const totalN = fsUse?.n ?? (cases ?? []).reduce((s, c) => s + c.count, 0)
          const totalSize = fsUse?.size ?? allDevList.reduce((s, d) => s + (d.size ?? 0), 0)
          // 2) cột ngang: tệp theo loại; 3) cột ngang: dung lượng theo thiết bị (toàn hệ thống)
          const types = FILE_TYPES.map(t => ({ ...t, n: fsUse?.by[t.key]?.n ?? 0, size: fsUse?.by[t.key]?.size ?? 0 }))
            .filter(t => t.n).sort((a, b) => b.n - a.n)
          const maxType = Math.max(1, ...types.map(t => t.n))
          const perDev = allDevList.filter(d => d.count).map(d => ({ name: d.name, size: d.size ?? 0, n: d.count })).sort((a, b) => b.size - a.size)
          const maxDev = Math.max(1, ...perDev.map(d => d.size))
          const isDark = theme === 'dark'
          const H = `mb-1.5 flex items-center justify-between text-sm font-semibold ${isDark ? 'text-white' : 'text-navy'}`
          const CARD = `flex flex-col rounded-2xl border p-2.5 shadow-sm backdrop-blur-md ${isDark ? 'border-[#00b8ff]/25 bg-[#061836]/75' : theme === 'light' ? 'border-sky-300/60 bg-white/80' : 'border-line bg-card'}`
          const barTrack = isDark ? 'bg-slate-800/80' : 'bg-slate-200/80'
          const allDevs = (cases ?? []).reduce((s, c) => s + c.device_count, 0) || allDevList.length
          const allFiles = (cases ?? []).reduce((s, c) => s + c.count, 0) || totalN
          const diskPct = sys ? Math.round((100 * sys.disk.used) / sys.disk.total) : 0
          const doneCount = devStates.filter(x => !x.st?.error && x.stage === 'done').length
          const busyCount = devStates.filter(x => !x.st?.error && (x.stage === 'imaging' || x.stage === 'extracting')).length
          const errCount = devStates.filter(x => x.st?.error || x.stage === 'error').length
          const sysKpis = [
            {
              k: L('Vụ án', 'Cases'),
              v: (cases?.length ?? 0).toLocaleString(isVi ? 'vi' : 'en'),
              sub: `${(cases ?? []).filter(c => c.count).length} ${L('vụ có dữ liệu', 'cases with data')}`,
              icon: <FolderOpen size={20} className="text-[#00b8ff]" />,
              accent: 'from-[#00b8ff]/20 to-[#0284c7]/5 border-[#00b8ff]/35',
              wave: '#00b8ff',
            },
            {
              k: L('Thiết bị', 'Devices'),
              v: allDevs.toLocaleString(isVi ? 'vi' : 'en'),
              sub: L('trên mọi vụ án', 'across all cases'),
              icon: <Smartphone size={20} className="text-[#38bdf8]" />,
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
              accent: 'from-[#14b8a6]/20 to-[#00b8ff]/5 border-[#14b8a6]/35',
              wave: '#14b8a6',
            },
          ]
          return (
            <section aria-label={L("Thống kê", "Statistics")} className="space-y-2">
              <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                {sysKpis.map((item, idx) => (
                  <div
                    key={item.k}
                    className={`relative overflow-hidden rounded-2xl border px-3 py-2 shadow-sm backdrop-blur-md transition-all ${isDark ? 'border-[#00b8ff]/25 bg-[#071a38]/80 hover:border-[#00b8ff]/45' : theme === 'light' ? 'border-sky-300/60 bg-white/85 hover:border-sky-400' : 'border-line bg-card'}`}
                  >
                    <div className="relative z-10 flex items-center gap-3.5">
                      {idx === 3 ? (
                        <div className="relative h-10 w-10 shrink-0">
                          <svg viewBox="0 0 36 36" className="h-10 w-10 -rotate-90" aria-hidden="true">
                            <circle cx="18" cy="18" r="14" fill="none" strokeWidth="4" stroke={isDark ? 'rgb(255 255 255 / 0.1)' : 'rgb(148 163 184 / 0.25)'} />
                            <circle cx="18" cy="18" r="14" fill="none" strokeWidth="4" strokeLinecap="round" stroke="#14b8a6"
                              pathLength={100} strokeDasharray={`${diskPct} ${100 - diskPct}`} />
                          </svg>
                        </div>
                      ) : (
                        <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border bg-gradient-to-br ${item.accent}`}>
                          {item.icon}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <dt className={`text-xs font-medium ${isDark ? 'text-slate-300' : 'text-muted'}`}>{item.k}</dt>
                        <dd className={`font-display text-xl sm:text-2xl font-bold tabular-nums leading-tight ${isDark ? 'text-white' : 'text-navy'}`}>{item.v}</dd>
                        <dd className={`mt-0.5 truncate text-[11px] ${isDark ? 'text-slate-400' : 'text-muted'}`}>{item.sub}</dd>
                      </div>
                    </div>
                    <svg viewBox="0 0 120 36" preserveAspectRatio="none" aria-hidden="true" className="pointer-events-none absolute bottom-0 right-0 h-10 w-28 opacity-25">
                      <path d="M0 32 Q 25 28, 45 20 T 85 14 T 120 4 L 120 36 L 0 36 Z" fill={item.wave} fillOpacity="0.25" />
                      <path d="M0 32 Q 25 28, 45 20 T 85 14 T 120 4" fill="none" stroke={item.wave} strokeWidth="1.5" />
                    </svg>
                  </div>
                ))}
              </dl>

              <div className="grid gap-2 lg:grid-cols-3">
              <div className={CARD}>
                <p className={H}>
                  <span className="inline-flex items-center gap-2"><BarChart3 size={16} className="text-[#00b8ff]" />{L('Trạng thái', 'Device Status')}</span>
                  <span className={`text-xs font-normal ${isDark ? 'text-slate-300' : 'text-muted'}`}>{devTotalCount} {L('máy', 'devices')} · {usb.length} {L('đang cắm', 'connected')}</span>
                </p>
                <div className="flex flex-1 flex-col py-0.5">
                    {(() => {
                      const days: { key: string; label: string; n: number }[] = []
                      const nowD = new Date()
                      for (let off = 6; off >= 0; off--) {
                        const d = new Date(nowD.getFullYear(), nowD.getMonth(), nowD.getDate() - off)
                        const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
                        const lbl = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`
                        days.push({ key: k, label: lbl, n: 0 })
                      }
                      const dayMap = new Map(days.map(x => [x.key, x]))
                      const srcDevs = devs.length ? devs : globalDevs
                      srcDevs.forEach(dv => {
                        const k = (dv.created_at || '').slice(0, 10)
                        const hit = dayMap.get(k)
                        if (hit) hit.n += 1
                      })
                      const mx = Math.max(1, ...days.map(x => x.n))
                      const pts = days.map((x, idx) => `${((idx + 0.5) * 100) / 7},${92 - (x.n / mx) * 74}`).join(' ')
                      return (
                        <div className={`flex flex-1 flex-col justify-between rounded-xl border px-3 py-2 ${isDark ? 'border-white/10 bg-white/5' : 'border-line bg-slate-50/70'}`}>
                          <div className="mb-1 flex items-center justify-between text-[11px] text-muted">
                            <span className="font-semibold">{L('7 ngày qua', '7-day Activity')}</span>
                            <span className="tabular-nums font-medium">{days.reduce((a, b) => a + b.n, 0)} {L('máy', 'devices')}</span>
                          </div>
                          <div className="relative h-28 w-full flex-1">
                            <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
                              <polyline fill="none" stroke="#00b8ff" strokeWidth="2.4" vectorEffect="non-scaling-stroke" points={pts} />
                            </svg>
                            <div className="relative grid h-full grid-cols-7 items-end gap-2 pt-4">
                              {days.map(x => (
                                <div key={x.key} className="flex h-full flex-col items-center justify-end" title={`${x.label}: ${x.n} ${L('thiết bị', 'devices')}`}>
                                  <span className={`mb-0.5 text-[10.5px] font-bold tabular-nums leading-none ${x.n > 0 ? (isDark ? 'text-white' : 'text-navy') : 'text-transparent'}`}>{x.n}</span>
                                  <div
                                    className="w-full max-w-7 rounded-t bg-gradient-to-t from-[#0284c7] to-[#00d4ff]/85 transition-all duration-300"
                                    style={{ height: `${x.n > 0 ? Math.max(12, Math.round((x.n / mx) * 100)) : 4}%`, opacity: x.n > 0 ? 1 : 0.2 }}
                                  />
                                </div>
                              ))}
                            </div>
                          </div>
                          <div className="mt-1.5 grid grid-cols-7 gap-2 text-center text-[10.5px] tabular-nums text-muted">
                            {days.map(x => <span key={x.key}>{x.label}</span>)}
                          </div>
                        </div>
                      )
                    })()}
                </div>
                <div className={`mt-1.5 flex items-center justify-between rounded-xl border px-3 py-1.5 text-xs ${
                  errCount > 0
                    ? 'border-rose-500/35 bg-rose-500/10 text-rose-400'
                    : busyCount > 0
                    ? 'border-[#00b8ff]/35 bg-[#00b8ff]/10 text-[#00b8ff]'
                    : doneCount > 0
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-500'
                    : 'border-[#00b8ff]/35 bg-[#00b8ff]/10 text-[#00b8ff]'
                }`}>
                  <span className="font-medium">
                    {errCount > 0
                      ? `${errCount} ${L('thiết bị gặp lỗi', 'device error(s)')}`
                      : busyCount > 0
                      ? `${busyCount} ${L('thiết bị đang xử lý…', 'device(s) processing…')}`
                      : `${L('Đã trích xuất', 'Extracted')}: ${doneCount}/${devStates.length} ${L('thiết bị', 'devices')}`}
                  </span>
                  <CheckCircle2 size={15} className="shrink-0" aria-hidden="true" />
                </div>
              </div>

              <div className={CARD}>
                <p className={H}>
                  <span className="inline-flex items-center gap-2"><ListTree size={16} className="text-[#00b8ff]" />{L('Loại tệp', 'File Types')}</span>
                  <span className={`text-xs font-normal ${isDark ? 'text-slate-300' : 'text-muted'}`}>{totalN.toLocaleString(isVi ? 'vi' : 'en')} {L('tệp', 'files')}</span>
                </p>
                <ul className="flex flex-1 flex-col justify-start gap-2 pt-0.5">
                  {(types.length ? types : FILE_TYPES.slice(0, 5).map(t => ({ ...t, n: 0, size: 0 }))).map(t => (
                    <li key={t.key} className={`grid grid-cols-[7.5rem_1fr_4.2rem] items-center gap-2 text-xs ${t.n === 0 ? 'opacity-45' : ''}`}
                      title={`${t.label}: ${t.n.toLocaleString('vi')} tệp · ${fmtSize(t.size)}`}>
                      <span className={`flex items-center gap-1.5 truncate ${isDark ? 'text-slate-200' : 'text-muted'}`}>
                        <span className="h-2 w-2 rounded-full shrink-0" style={{ background: t.color }} aria-hidden="true" />
                        <span className="truncate">{isVi ? t.label : t.en}</span>
                      </span>
                      <span className={`h-2.5 overflow-hidden rounded-full ${barTrack}`}>
                        <span className="block h-full rounded-full transition-all duration-300" style={{ width: `${t.n > 0 ? Math.max(2, (100 * t.n) / maxType) : 0}%`, background: t.color }} />
                      </span>
                      <span className={`text-right font-semibold tabular-nums ${isDark ? 'text-white' : 'text-ink'}`}>{t.n.toLocaleString('vi')}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className={CARD}>
                <p className={H}>
                  <span className="inline-flex items-center gap-2"><PieChart size={16} className="text-[#00b8ff]" />{L('Dung lượng', 'Device Storage')}</span>
                  <span className={`text-xs font-normal ${isDark ? 'text-slate-300' : 'text-muted'}`}>{fmtSize(totalSize)} · {(perDev.length || cards.length)} {L('máy', 'devices')}</span>
                </p>
                <ul className="flex max-h-56 min-h-0 flex-1 flex-col justify-start gap-1.5 overflow-y-auto pr-1 pt-0.5">
                  {(() => {
                    const storageRows = perDev.length
                      ? perDev
                      : cards.map(c => ({ name: c.name, size: 0, n: 0 }))
                    if (!storageRows.length) {
                      return <li className="m-auto text-xs text-muted">{L('Chưa có thiết bị nào', 'No devices yet')}</li>
                    }
                    return storageRows.map(d => (
                      <li key={d.name} className={`grid shrink-0 grid-cols-[8rem_1fr_4.5rem] items-center gap-2 text-xs ${d.size === 0 ? 'opacity-50' : ''}`}
                        title={`${d.name}: ${fmtSize(d.size)} · ${d.n.toLocaleString('vi')} tệp`}>
                        <span className={`truncate ${isDark ? 'text-slate-200' : 'text-muted'}`}>{d.name}</span>
                        <span className={`h-2.5 overflow-hidden rounded-full ${barTrack}`}>
                          <span className="block h-full rounded-full bg-gradient-to-r from-[#0284c7] to-[#00d4ff] transition-all duration-300" style={{ width: `${d.size > 0 ? Math.max(2, (100 * d.size) / maxDev) : 0}%` }} />
                        </span>
                        <span className={`text-right font-semibold tabular-nums ${isDark ? 'text-white' : 'text-ink'}`}>{fmtSize(d.size)}</span>
                      </li>
                    ))
                  })()}
                </ul>
              </div>
              </div>
            </section>
          )
        })()}
        </div>

        <div className="grid min-h-0 flex-1 gap-2.5 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_350px]">
        <div className={`flex min-h-0 flex-col rounded-2xl border p-3 shadow-sm backdrop-blur-md ${theme === 'dark' ? 'border-[#00b8ff]/25 bg-[#061836]/55' : theme === 'light' ? 'border-sky-300/50 bg-white/55' : 'border-line bg-card/60'}`}>
        {!cards.length && (
          <div className="card m-auto max-w-lg p-8 text-center text-muted border-dashed border-2">
            <Smartphone className="mx-auto h-11 w-11 text-muted/40 mb-2.5" />
            <p className="font-medium text-ink">{L("Chưa có thiết bị nào trong vụ án", "No devices in this case yet")}</p>
            <p className="text-xs text-muted mt-1">
              {L('Kết nối điện thoại hoặc USB vào máy chủ, bật Gỡ lỗi USB (Android) hoặc Tin cậy máy tính (iOS) để bắt đầu thu thập chỉ đọc.', 'Connect a phone or USB drive, enable USB Debugging (Android) or Trust Computer (iOS) to start read-only acquisition.')}
            </p>
          </div>
        )}

        {/* Danh sách thiết bị: lưới thích ứng theo số lượng máy, thẻ 3 tầng gọn gàng */}
        {cards.length > 0 && (
          <div className="mb-2.5 flex shrink-0 flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h3 className={`flex items-center gap-2 font-display text-sm font-semibold ${theme === 'dark' ? 'text-white' : 'text-navy'}`}>
                <FolderOpen size={15} className="text-[#00b8ff]" aria-hidden="true" />
                <span>{L('Thiết bị vụ án', 'Case Devices')}</span>
                <span className="text-[#00b8ff]">{caseName}</span>
                <span className={`text-xs font-normal ${theme === 'dark' ? 'text-slate-300' : 'text-muted'}`}>({cards.length})</span>
              </h3>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${usb.length ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-500' : theme === 'dark' ? 'border-white/15 bg-white/10 text-slate-300' : 'border-slate-300 bg-slate-100 text-slate-600'}`}
                title="Devices connected"
              >
                <HardDrive size={12} aria-hidden="true" />
                <span className={`h-1.5 w-1.5 rounded-full ${usb.length ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} aria-hidden="true" />
                {usb.length > 0 ? `${L('Cắm', 'On')}: ${usb.length}` : L('Không kết nối', 'No connection')}
              </span>
              <button
                type="button"
                disabled={!caseName}
                onClick={() => navigate(`/cases/${encodeURIComponent(caseName)}`)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#00b8ff]/40 bg-[#00b8ff]/10 hover:bg-[#00b8ff]/20 px-3 py-1 text-xs font-medium text-[#00b8ff] transition-colors cursor-pointer disabled:opacity-40"
              >
                <Files size={13} />
                <span>{L('Chứng cứ', 'Evidence')}</span>
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
            {pages > 1 && (
              <nav className="flex shrink-0 items-center gap-1 text-xs" aria-label="Phân trang thiết bị">
                <span className={`mr-1 text-[11px] tabular-nums ${theme === 'dark' ? 'text-slate-300' : 'text-muted'}`}>{pg * PAGE + 1}–{Math.min((pg + 1) * PAGE, cards.length)} / {cards.length} {L('thiết bị', 'devices')}</span>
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
            const openable = stage === 'done' || stage === 'extracting' // đang trích xuất vẫn bấm vào xem phần đã trích được
            const imageName = c.dev?.image_name || st?.image_name
            const serialDisplay = c.dev?.info?.serial || c.serial || c.usb?.serial || c.dev?.serial || null
            const isIos = c.usb ? !!c.usb.ios : (c.name.toLowerCase().includes('iphone') || c.name.toLowerCase().includes('ipad'))
            const cfg = STAGE_CONFIG[stage]
            // đóng image lỗi (stage quay về 'new' kèm lỗi) cũng viền đỏ như trích xuất lỗi
            // lần chạy gần nhất lỗi (vd không kết nối được thiết bị) thì viền đỏ, kể cả máy đã trích xuất xong từ trước
            const border = st?.error ? STAGE_CONFIG.error.borderCls : isBusy ? 'border-l-amber-400' : cfg.borderCls
            const statusText = (st?.phase === 'ai' && stage === 'done' ? L(`Đã trích xuất · AI phân tích nền ${st.pct}%`, `Extracted · AI background ${st.pct}%`) : (isVi ? cfg.label : cfg.enLabel)) +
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
                className={`card group relative flex flex-col justify-between gap-1.5 rounded-xl border border-l-4 ${doneStyle} ${border} p-2 shadow-sm outline-none transition-all duration-150 hover:z-20 hover:shadow-md focus-visible:ring-2 focus-visible:ring-primary/50 focus-within:z-20 ${clickable ? 'cursor-pointer' : ''}`}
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
                      <h3 className={`truncate font-display text-[13px] font-bold leading-tight ${theme === 'dark' ? 'text-white' : 'text-navy'}`} title={c.name}>{c.name}</h3>
                      <div className="flex shrink-0 items-center gap-0.5" onClick={e => e.stopPropagation()}>
                        {isBusy && (
                          <span className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${theme === 'dark' ? 'border-amber-400/60 bg-amber-500/20 text-amber-300' : 'border-amber-400 bg-amber-100 text-amber-700'}`}>
                            <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true" />
                            <span>{st?.pct ?? 0}%</span>
                          </span>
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
                            {stage === 'done' && (
                              <IconBtn
                                disabled={!c.dev.image_id}
                                onClick={() => {
                                  if (c.dev?.image_id) window.open(`/api/images/${c.dev.image_id}/file`, '_blank')
                                }}
                                label={`${L('Tải gói', 'Download')} ${c.name}`}
                                tip={c.dev.image_id ? L('Tải file đóng gói thiết bị (.tar)', 'Download device package (.tar)') : L('Chưa có file gói (.tar)', 'No package file (.tar)')}
                              >
                                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                              </IconBtn>
                            )}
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
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted">
                      <span className="inline-flex items-center gap-1">
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${c.usb ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} aria-hidden="true" />
                        <span>{c.usb ? L('Cắm', 'On') : L('Rút', 'Off')} · {c.usb?.type === 'hdd' || c.dev?.type === 'hdd' ? 'USB' : isIos ? 'iOS' : 'Android'}</span>
                      </span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums ${
                        isBusy
                          ? (theme === 'dark' ? 'bg-amber-500/20 text-amber-200' : 'bg-amber-100 text-amber-800')
                          : !st?.error && stage === 'done'
                            ? (theme === 'dark' ? 'bg-emerald-500/20 text-emerald-200' : 'bg-emerald-100 text-emerald-800')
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

                {(isBusy || (!st?.error && stage === 'done') || (stage === 'partial' && !!c.dev?.raw_count)) && (() => {
                  const pctVal = isBusy
                    ? (st?.pct ?? 0)
                    : stage === 'done'
                      ? 100
                      : Math.min(99, Math.round((100 * (c.dev?.count ?? 0)) / Math.max(1, c.dev?.raw_count ?? 1)))
                  return (
                    <div className="flex items-center gap-2">
                      <div className={`h-1.5 flex-1 overflow-hidden rounded-full ${isBusy || stage === 'partial' ? 'bg-amber-500/20' : 'bg-emerald-500/20'}`}>
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${isBusy || stage === 'partial' ? 'bg-amber-400' : 'bg-emerald-500'}`}
                          style={{ width: `${Math.max(4, pctVal)}%` }}
                        />
                      </div>
                      <span className={`text-[10px] font-bold tabular-nums leading-none ${isBusy || stage === 'partial' ? 'text-amber-500' : 'text-emerald-600'}`}>{pctVal}%</span>
                    </div>
                  )
                })()}

                <div className="grid grid-cols-5 gap-1 border-t border-line/60 pt-1.5">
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
                  ].map(p => {
                    const cnt = c.dev?.app_counts?.[p.key] ?? 0
                    const fmt = cnt >= 1000 ? `${(cnt / 1000).toFixed(cnt >= 10000 ? 0 : 1)}k` : String(cnt)
                    return (
                      <span
                        key={p.key}
                        title={`${p.label}: ${cnt.toLocaleString('vi')}`}
                        className={`inline-flex h-7 items-center justify-center gap-1 rounded-lg border px-1.5 transition-all duration-150 ${
                          cnt > 0
                            ? (theme === 'dark' ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200' : 'border-emerald-400/70 bg-emerald-50 text-emerald-800')
                            : (theme === 'dark' ? 'border-white/10 bg-white/5 text-slate-400 opacity-70' : 'border-slate-200/90 bg-slate-50/90 text-slate-500 opacity-80')
                        }`}
                      >
                        <span className={`flex shrink-0 scale-90 ${cnt === 0 ? 'grayscale-[35%]' : ''}`}>{p.icon}</span>
                        <span className="text-[10.5px] font-semibold tabular-nums leading-none">{fmt}</span>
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
                  className={`invisible absolute left-0 right-0 z-40 space-y-1.5 border border-primary/40 bg-card p-3 text-xs opacity-0 shadow-lg transition-opacity duration-150 group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100 bottom-full -mb-px rounded-t-xl`}
                >
                  {/* Phần chính: thông tin máy + dung lượng */}
                  <p className="font-display text-[13px] font-semibold text-navy">
                    {inf.name || c.name}
                    {inf.model && inf.model !== inf.name && <span className="font-sans text-[11px] font-normal text-muted"> · {inf.model}</span>}
                  </p>
                  <p className="text-[11px] font-semibold text-ink">{statusText}</p>
                  {!inf.name && <p className="text-[10px] italic text-muted">{L("Có thông tin sau image", "Info after imaging")}</p>}
                  {infoRows.filter(([, v]) => v).map(([k, v]) => (
                    <div key={k} className="flex items-start justify-between gap-2 text-muted">
                      <span className="shrink-0">{k}</span>
                      <span className="sensitive min-w-0 break-words text-right font-mono tabular-nums text-ink">{v}</span>
                    </div>
                  ))}
                  <div className="flex items-center justify-between gap-2 text-muted">
                    <span>Serial</span>
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="sensitive truncate font-mono tabular-nums text-[11px] font-semibold text-ink">{serialDisplay ?? L('Chưa rõ', 'Unknown')}</span>
                      {serialDisplay && (
                        <button type="button" onClick={() => copyText(serialDisplay, `sn_${c.name}`)} className="shrink-0 text-[10px] text-primary hover:underline">
                          {copiedKey === `sn_${c.name}` ? L('Đã chép', 'Copied') : L('Chép', 'Copy')}
                        </button>
                      )}
                    </span>
                  </div>
                  {c.usb?.usb_id && (
                    <div className="flex items-center justify-between gap-2 text-muted">
                      <span>{L('Cổng USB', 'USB Port')}</span>
                      <span className="font-mono text-[11px] text-ink">{c.usb.usb_id}</span>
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
                      if (c.dev?.count && c.dev.raw_count) return `${fmtSize(c.dev.size ?? 0)} · ${c.dev.count.toLocaleString('vi')} / ${c.dev.raw_count.toLocaleString('vi')} tệp (dở)`
                      if (c.dev?.count) return `${fmtSize(c.dev.size ?? 0)} · ${c.dev.count.toLocaleString('vi')} tệp`
                      if (c.dev?.raw_size) return `${fmtSize(c.dev.raw_size)} · ${(c.dev.raw_count ?? 0).toLocaleString('vi')} tệp (chờ trích xuất)`
                      const e = c.serial ? est[c.serial] : undefined
                      if (e === null) return L('Đang ước tính…', 'Estimating…')
                      if (e && 'error' in e) return <span className="text-danger">{L("Không đọc được máy", "Cannot read device")}</span>
                      if (e) return `Dự kiến ~${fmtSize(e.bytes)}${e.files != null ? ` · ${e.files} tệp` : ''}`
                      return L('0 B · 0 tệp', '0 B · 0 files')
                    })()}</span>
                  </div>
                  {stage === 'partial' && c.dev?.raw_size ? (
                    <p className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1.5 text-[10px] leading-snug text-amber-800">
                      Đã thu về {fmtSize(c.dev.raw_size)} · {(c.dev.raw_count ?? 0).toLocaleString('vi')} tệp (image nguyên vẹn). Lần trích xuất trước bị ngắt
                      {c.dev.index_run?.message ? ` (${c.dev.index_run.message})` : ''}; bấm Tiếp tục để lập chỉ mục phần còn lại.
                    </p>
                  ) : null}
                  {(() => {
                    const e = c.serial && !c.dev?.count && !c.dev?.raw_size ? est[c.serial] : undefined
                    return e && 'error' in e ? (
                      <p className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1.5 text-[10px] leading-snug text-amber-800">{e.error}</p>
                    ) : null
                  })()}
                  <hr className="border-line" />
                  {imageName && (
                    <div className="flex items-center justify-between gap-2 text-muted">
                      <span className="flex shrink-0 items-center gap-1"><HardDrive className="h-3 w-3 text-slate-400" aria-hidden="true" /> {L('Tệp image', 'Image File')}</span>
                      <span className="truncate font-mono text-[11px] text-ink" title={imageName}>{imageName}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2 text-muted">
                    <span className="flex items-center gap-1"><Layers className="h-3 w-3 text-slate-400" aria-hidden="true" /> {L('Tiếp nhận', 'Acquired')}</span>
                    <span className="text-ink">{formatDateTime(c.dev?.created_at)}</span>
                  </div>
                  {isBusy && st && (
                    <div className="space-y-0.5 text-[10px] text-muted">
                      <div className="flex justify-between"><span>{st.files} {L('tệp', 'files')}</span><span>{fmtSize(st.bytes)}</span></div>
                      {st.log && <p className="truncate font-mono" title={st.log}>{st.log}</p>}
                    </div>
                  )}
                  {st?.error && (
                    <p className="flex items-start gap-1.5 rounded-md border border-rose-200 bg-rose-50 p-2 text-[11px] text-rose-700">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="break-words">{st.error}</span>
                    </p>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        {cards.slice(pg * PAGE, (pg + 1) * PAGE).length < 12 && (
          <div className="mt-2.5 grid shrink-0 gap-2.5 md:grid-cols-2">
            <div className={`rounded-xl border p-3 ${theme === 'dark' ? 'border-[#00b8ff]/20 bg-[#061836]/45' : 'border-line bg-card/75'}`}>
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className={`font-semibold ${theme === 'dark' ? 'text-white' : 'text-navy'}`}>{L('Chứng cứ', 'Evidence')}</span>
                {caseName && (
                  <button type="button" onClick={() => navigate(`/cases/${encodeURIComponent(caseName)}`)} className="text-[11px] font-medium text-[#00b8ff] hover:underline">
                    {L('Mở →', 'Open →')}
                  </button>
                )}
              </div>
              <div className="grid grid-cols-5 gap-1.5 text-center text-[11px]">
                {FILE_TYPES.slice(0, 5).map(ft => (
                  <div key={ft.key} className={`rounded-lg border px-1.5 py-1.5 ${theme === 'dark' ? 'border-white/10 bg-white/5' : 'border-line bg-bg/60'}`}>
                    <div className={`font-bold tabular-nums ${theme === 'dark' ? 'text-white' : 'text-navy'}`}>{(fstat?.by?.[ft.key]?.n ?? 0).toLocaleString('vi')}</div>
                    <div className="truncate text-[10px] text-muted">{isVi ? ft.label : ft.en}</div>
                  </div>
                ))}
              </div>
            </div>
            <div className={`rounded-xl border p-3 ${theme === 'dark' ? 'border-[#00b8ff]/20 bg-[#061836]/45' : 'border-line bg-card/75'}`}>
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className={`font-semibold ${theme === 'dark' ? 'text-white' : 'text-navy'}`}>{L('Tài nguyên', 'Resources')}</span>
                <span className="text-[11px] text-muted">{sys ? `${sys.cores} cores` : '—'}</span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-xs">
                <div className={`rounded-lg border px-2.5 py-1.5 ${theme === 'dark' ? 'border-white/10 bg-white/5' : 'border-line bg-bg/60'}`}>
                  <div className="text-[10px] text-muted">CPU</div>
                  <div className={`font-bold tabular-nums ${theme === 'dark' ? 'text-white' : 'text-navy'}`}>{sys ? `${Math.round(sys.cpu)}%` : '—'}</div>
                </div>
                <div className={`rounded-lg border px-2.5 py-1.5 ${theme === 'dark' ? 'border-white/10 bg-white/5' : 'border-line bg-bg/60'}`}>
                  <div className="text-[10px] text-muted">RAM</div>
                  <div className={`font-bold tabular-nums ${theme === 'dark' ? 'text-white' : 'text-navy'}`}>{sys ? `${Math.round((100 * sys.ram.used) / Math.max(1, sys.ram.total))}%` : '—'}</div>
                </div>
                <div className={`rounded-lg border px-2.5 py-1.5 ${theme === 'dark' ? 'border-white/10 bg-white/5' : 'border-line bg-bg/60'}`}>
                  <div className="text-[10px] text-muted">GPU</div>
                  <div className={`truncate font-bold tabular-nums ${theme === 'dark' ? 'text-white' : 'text-navy'}`}>{sys?.gpu ? `${Math.round(sys.gpu.util)}% · ${sys.gpu.temp}°C` : 'Ready'}</div>
                </div>
              </div>
            </div>
          </div>
        )}

        </div>

        {/* Panel phải (Phương án A): Kết nối USB & Giám sát tiến trình */}
        <aside className={`hidden lg:flex min-h-0 flex-col gap-2.5 rounded-2xl border p-3 shadow-sm backdrop-blur-md ${theme === 'dark' ? 'border-[#00b8ff]/25 bg-[#061836]/55' : theme === 'light' ? 'border-sky-300/50 bg-white/55' : 'border-line bg-card/60'}`}>
          <div className="flex items-center justify-between border-b border-line/60 pb-2">
            <h3 className={`flex items-center gap-2 font-display text-sm font-semibold ${theme === 'dark' ? 'text-white' : 'text-navy'}`}>
              <Activity size={15} className="text-[#00b8ff]" aria-hidden="true" />
              <span>{L('Kết nối & Tiến trình', 'Live Activity')}</span>
            </h3>
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${usb.length ? 'bg-emerald-500/15 text-emerald-500' : 'bg-slate-500/15 text-muted'}`}>
              {usb.length} USB
            </span>
          </div>

          <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto pr-0.5">
            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">{L('Cổng USB', 'USB Ports')}</p>
              {usb.length === 0 ? (
                <div className="rounded-lg border border-dashed border-line px-2.5 py-1.5 text-center text-[11px] text-muted">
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
                          <p className="truncate font-mono text-[10px] text-muted">{u.serial || u.usb_id || 'USB'}</p>
                        </div>
                        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${ready ? 'bg-emerald-500/20 text-emerald-500' : 'bg-amber-500/20 text-amber-500'}`}>
                          {u.ios ? 'iOS Ready' : u.adb === 'device' ? 'ADB OK' : u.type === 'hdd' ? 'Disk OK' : L('Chờ quyền', 'Auth')}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>

            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">{L('Tiến trình', 'Acquisitions')}</p>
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
                          ? 'border-[#00b8ff]/40 bg-[#00b8ff]/10'
                          : 'border-line bg-card/60'
                      }`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className={`truncate font-medium ${theme === 'dark' ? 'text-white' : 'text-ink'}`}>{c.name}</span>
                          <span className={`shrink-0 text-[10px] font-semibold ${
                            st?.error || stage === 'error' ? 'text-rose-500' : stage === 'done' ? 'text-emerald-500' : busy ? 'text-[#00b8ff]' : 'text-muted'
                          }`}>
                            {st?.error || stage === 'error' ? L('Lỗi', 'Error') : stage === 'done' ? L('Xong', 'Done') : busy ? `${st?.pct ?? 0}%` : L('Chờ', 'Idle')}
                          </span>
                        </div>
                        {busy && st && (
                          <div className="mt-1.5 space-y-1">
                            <div className="h-1.5 overflow-hidden rounded-full bg-slate-700/30">
                              <div className="h-full rounded-full bg-[#00b8ff] transition-all duration-300" style={{ width: `${st.pct}%` }} />
                            </div>
                            {st.log && <p className="truncate font-mono text-[10px] text-muted">{st.log}</p>}
                          </div>
                        )}
                        {!busy && c.dev?.count ? (
                          <p className="mt-0.5 text-[10px] text-muted">{c.dev.count.toLocaleString('vi')} {L('tệp', 'files')} · {fmtSize(c.dev.size ?? 0)}</p>
                        ) : null}
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>

            {Object.values(syncs).length > 0 && (
              <div>
                <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">{L('Đồng bộ CDS', 'CDS Sync Queue')}</p>
                <ul className="space-y-1">
                  {Object.values(syncs).slice(0, 4).map(sy => (
                    <li key={sy.device} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-card/60 px-2.5 py-1.5 text-[11px]">
                      <span className={`truncate font-medium ${theme === 'dark' ? 'text-white' : 'text-ink'}`}>{sy.device}</span>
                      <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${SYNC_CLS[sy.status]}`}>{SYNC_LABEL[sy.status]}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">{L('Sự kiện', 'Event Log')}</p>
                <button type="button" onClick={openAudit} className="text-[10px] font-medium text-[#00b8ff] hover:underline">{L('Tất cả', 'All')}</button>
              </div>
              <div className={`space-y-1 rounded-xl border p-2 font-mono text-[10.5px] leading-snug ${theme === 'dark' ? 'border-white/10 bg-[#041024]/70 text-slate-300' : 'border-line bg-bg/70 text-ink'}`}>
                {auditItems.length === 0 ? (
                  <p className="text-muted">{L('Chưa có sự kiện nào.', 'No events yet.')}</p>
                ) : (
                  auditItems.slice(0, 6).map((a, idx) => (
                    <p key={a.id ?? idx} className="truncate" title={`${a.created_at} ${a.action}: ${a.detail}`}>
                      <span className="text-[#00b8ff]">[{a.created_at.slice(11, 19) || a.created_at.slice(0, 10)}]</span> {a.action}: {a.detail || a.target}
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

          {createErr && (
            <p id="new-case-err" role="alert" className="text-xs text-rose-400 font-medium">
              {createErr}
            </p>
          )}

          {mgrDelCase && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-cyan-400/40 bg-cyan-500/10 px-3 py-2 text-xs">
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
                              <span className="shrink-0 rounded bg-primary/20 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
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
                            className="rounded p-1.5 text-[#38c8ff] hover:bg-white/10 cursor-pointer"
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => { setMgrDelCase(c.name); setMgrEditCase(null) }}
                            title={L('Xoá vụ án', 'Delete case')}
                            className="rounded p-1.5 text-[#38c8ff] hover:bg-white/10 cursor-pointer"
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

      {/* Đồng bộ vụ án: chọn thiết bị đã đóng image -> hàng chờ gửi lên hệ thống trung tâm */}
      <dialog ref={syncDlg} aria-labelledby="sync-title" onClick={closeOnBackdrop} className="m-auto w-[min(60rem,calc(100vw-2rem))] max-h-[90vh] rounded-xl bg-card p-0 text-ink shadow-xl backdrop:bg-navy/40">
        {(() => {
          const inCase = cards.filter(c => c.dev)
          const okNames = inCase.filter(c => c.dev?.image_name || (c.dev?.count ?? 0) > 0).map(c => c.dev?.name ?? c.name)
          return (
            <div className="flex flex-col gap-4 p-5">
              <div className="flex items-center justify-between gap-2 border-b border-line pb-3">
                <h2 id="sync-title" className="flex min-w-0 items-center gap-2 font-display text-base font-semibold text-navy">
                  <RefreshCw className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  <span className="truncate">{L("Đồng bộ vụ án", "Sync Case")} {caseName}</span>
                </h2>
                <button type="button" onClick={() => syncDlg.current?.close()} aria-label="Đóng" className={CLOSE}>
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="text-xs leading-relaxed text-muted">
                {L('Gửi sang CDS vào thư mục mang tên vụ án. Không chọn tệp: gửi tin nhắn, danh bạ, cuộc gọi, ghi chú đã trích.', 'Send to CDS into a folder named after the case. No files picked: send extracted chats, contacts, calls, notes.')}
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
                            {c.dev?.image_name ? c.dev.image_name : (c.dev?.count ? L('Đã trích xuất (chưa đóng gói)', 'Extracted (unpackaged)') : L('Chưa đóng image', 'Not imaged yet'))}
                            {c.dev?.count ? ` · ${c.dev.count.toLocaleString(isVi ? 'vi' : 'en')} ${L('tài liệu', 'files')}` : ''}
                            {fsel?.size ? ` (${L('lọc chọn', 'filtered')} ${fsel.size})` : (c.dev?.count ? ` (${L('gửi tin nhắn, danh bạ, ghi chú', 'chats, contacts, notes')})` : '')}
                          </span>
                        </button>
                        {s && (
                          <span className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium ${(isVi ? SYNC_LABEL[s.status] : ({ pending: 'Pending', sending: 'Sending', done: 'Synced', error: 'Error', skipped: 'Skipped' }[s.status])) ? SYNC_CLS[s.status] : ''}`}>
                            {isVi ? SYNC_LABEL[s.status] : ({ pending: 'Pending', sending: 'Sending', done: 'Synced', error: 'Error', skipped: 'Skipped' }[s.status])}
                          </span>
                        )}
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
                                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium cursor-pointer transition-colors ${active ? 'bg-primary text-white' : 'border border-line text-muted hover:text-ink hover:bg-white/10'}`}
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
                                <span className="text-[11px] text-muted">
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
                                    <span className="shrink-0 font-mono tabular-nums text-[10.5px] text-muted">{fmtSize(f.size)}</span>
                                    <button
                                      type="button"
                                      onClick={() => openSyncPreview(name, f)}
                                      title={L('Xem nội dung trước khi gửi', 'Preview content')}
                                      aria-label={L('Xem nội dung', 'Preview')}
                                      className="shrink-0 rounded p-1 text-muted hover:bg-white/10 hover:text-cyan-300 cursor-pointer"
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
                Dữ liệu trong CDS: ai có quyền xem kho đều đọc và hỏi được. Tệp đã gửi mà không đổi nội dung thì không gửi lại.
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
            <div className="rounded-lg border border-cyan-400/35 bg-cyan-500/10 p-3 text-sm text-ink leading-relaxed">
              {L('Xác nhận đổi tên thiết bị', 'Confirm renaming device')} <strong className="text-white">{renamingDev}</strong> {L('thành', 'to')} <strong className="text-[#38c8ff]">{renameVal.trim()}</strong>?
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
      <dialog ref={delDlg} onClick={e => e.target === delDlg.current && delDlg.current.close()} className={DLG}>
        <div className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-display text-base font-semibold text-rose-400">
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              <span>{L('Xoá thiết bị', 'Delete Device')}</span>
            </h2>
            <button type="button" onClick={() => delDlg.current?.close()} aria-label={L('Đóng', 'Close')} className={CLOSE}><X className="h-4 w-4" /></button>
          </div>
          <p className="text-sm text-ink leading-relaxed">
            {L('Xoá thiết bị', 'Delete device')} <strong className="text-white">{deletingDev}</strong> {L('khỏi vụ án', 'from case')} <strong>{caseName}</strong>? {L('Toàn bộ dữ liệu đã trích xuất của thiết bị này sẽ chuyển vào thùng rác.', 'All extracted data for this device will be moved to trash.')}
          </p>
          {delErr && <p className="text-xs text-danger">{delErr}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={() => delDlg.current?.close()} className={BTN2}>{L('Hủy', 'Cancel')}</button>
            <button type="button" disabled={delBusy} onClick={confirmDelete} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-rose-600 hover:bg-rose-500 px-4 text-sm font-medium text-white cursor-pointer disabled:opacity-50">
              {delBusy ? L('Đang xoá…', 'Deleting…') : L('Xoá thiết bị', 'Delete')}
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
                        <span className="rounded bg-primary-soft px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-primary">
                          {actLabel(a.action)}
                        </span>
                        {a.target && <span className="truncate font-medium text-ink">{a.target}</span>}
                      </div>
                      {a.detail && <p className="mt-0.5 truncate text-[11px] text-muted">{detailLabel(a.detail)}</p>}
                    </div>
                    <span className="shrink-0 font-mono tabular-nums text-[11px] text-muted">{formatDateTime(a.created_at)}</span>
                  </li>
                ))}
              </ul>
            )
          })()}
        </div>
      </dialog>

    </div>
  )
}
