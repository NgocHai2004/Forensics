import { hint } from '../components/hint'
import {PencilLine as EditName} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams, useLocation } from 'react-router-dom'
import {
  LayoutGrid, List, Plus, Cpu, Filter, HardDrive, Inbox, Layers,
  Download, Pencil, Search, ShieldCheck, Smartphone, Trash2, Usb, UserPlus, Users, X,
} from 'lucide-react'
import { api, ApiError, fmtSize, isAbortError } from '../api'
import type { Device, DeviceAcqState, Subject, SubjectRole, SyncState } from '../api'
import { SyncRing } from '../components/SyncRing'
import { trAcqMsg, trDeviceName, useI18n } from '../i18n'
import { CaseShell } from '../components/CaseRail'
import { BrandArt } from '../features/forensic/brandArt'
import { AppCountGrid } from '../components/AppCountGrid'
import { useNotify } from '../notify'

const ROLE_META: Record<SubjectRole, { vi: string; en: string; cls: string }> = {
  suspect: { vi: 'Bị can', en: 'Suspect', cls: 'bg-red-500/15 text-red-500 border-red-500/30' },
  related: { vi: 'Liên quan', en: 'Related', cls: 'bg-amber-500/15 text-amber-500 border-amber-500/30' },
  victim: { vi: 'Nạn nhân', en: 'Victim', cls: 'bg-violet-500/15 text-violet-400 border-violet-500/30' },
  other: { vi: 'Khác', en: 'Other', cls: 'bg-slate-500/15 text-slate-400 border-slate-500/30' },
}

type MediaGroup = 'all' | 'android' | 'ios' | 'usb' | 'sdcard' | 'hdd' | 'nvme'
type UsbItem = Awaited<ReturnType<typeof api.usb>>['items'][number]

export default function CaseSubjects({ overview = false }: { overview?: boolean }) {
  const location = useLocation()
  const [params] = useSearchParams()
  return <DeviceWorkspace key={location.pathname} overview={overview} initialSubject={params.get('subject') || 'all'} />
}

function DeviceWorkspace({overview, initialSubject}: {overview:boolean; initialSubject:string}) {
  const { name = '' } = useParams()
  const caseName = name
  const navigate = useNavigate()
  const { lang, theme } = useI18n()
  const { notify } = useNotify()
  const L = (vi: string, en: string) => (lang === 'vi' ? vi : en)
  const isDark = theme === 'dark'
  const isLightHud = theme === 'light'

  const cachedSubj = api.peekSubjects(caseName)
  const cachedDevs = api.peekDevices(caseName)
  const [subjects, setSubjects] = useState<Subject[]>(() => cachedSubj?.subjects ?? [])
  const [devices, setDevices] = useState<Device[]>(() => cachedDevs?.items ?? [])
  const [loading, setLoading] = useState(() => !(cachedSubj && cachedDevs))
  const [err, setErr] = useState('')
  const base = '/cases/' + encodeURIComponent(caseName)
  const [record, setRecord] = useState(cachedSubj?.case)
  const restored = useRef(window.history.state?.usr?.deviceView).current
  const [q, setQ] = useState<string>(restored?.q || '')
  const [activeTab, setActiveTab] = useState<string>(restored?.activeTab || initialSubject)
  const [mediaFilter, setMediaFilter] = useState<MediaGroup>(restored?.mediaFilter || 'all')

  const [modal, setModal] = useState<{ mode: 'create' | 'edit'; target?: Subject } | null>(null)
  const [fName, setFName] = useState('')
  const [fRole, setFRole] = useState<SubjectRole>('suspect')
  const [fNote, setFNote] = useState('')
  const [fIdNo, setFIdNo] = useState('')
  const [fDob, setFDob] = useState('')
  const [fPhone, setFPhone] = useState('')
  const [busy, setBusy] = useState(false)
  const [formErr, setFormErr] = useState('')

  const [delTarget, setDelTarget] = useState<Subject | null>(null)
  const [delBusy, setDelBusy] = useState(false)

  // Modal sửa / xóa thiết bị
  const [devRename, setDevRename] = useState<{ oldName: string; value: string } | null>(null)
  const [devDel, setDevDel] = useState<string | null>(null)
  const [devBusy, setDevBusy] = useState(false)
  const [assigningDevice, setAssigningDevice] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!caseName) return
    try {
      const [sRes, dRes] = await Promise.all([api.subjects(caseName), api.devices(caseName)])
      setRecord(sRes.case)
      setSubjects(sRes.subjects)
      setDevices(dRes.items)
      setErr('')
    } catch (e) {
      if (isAbortError(e)) return
      setErr(e instanceof ApiError ? e.message : L('Không tải được dữ liệu vụ án', 'Failed to load case'))
    } finally {
      setLoading(false)
    }
  }, [caseName])

  useEffect(() => {
    load()
  }, [load])

  // Máy đang cắm + tiến trình thu thập / trích xuất (trước nằm ở trang /devices)
  const [usb, setUsb] = useState<UsbItem[]>([])
  const [states, setStates] = useState<Record<string, DeviceAcqState>>({})
  const [syncs, setSyncs] = useState<Record<string, SyncState>>({})
  useEffect(() => {
    if (!caseName) return
    if (overview) return
    let alive = true
    let busy = false // lượt trước chưa xong thì bỏ qua: poll chồng chiếm hết 6 kết nối, ảnh bản đồ không tải được
    const tick = () => { if (busy) return; busy = true; Promise.all([api.usb(), api.deviceStatus(), api.devices(caseName), api.syncState(caseName).catch(() => ({ items: [] as SyncState[] }))])
      .then(([u, s, dv, sy]) => {
        if (!alive) return
        setUsb(u.items.filter(x => x.type === 'phone' || x.type === 'hdd'))
        setStates(Object.fromEntries(s.items.filter(x => x.case === caseName).map(x => [x.device, x])))
        setDevices(dv.items)
        setSyncs(Object.fromEntries(sy.items.map(x => [x.device, x])))
      })
      .catch(() => {}) // lỗi poll (backend đang khởi động lại): giữ dữ liệu cũ, lần sau tự cập nhật
      .finally(() => { busy = false }) }
    tick()
    const id = setInterval(tick, 2000)
    return () => { alive = false; clearInterval(id) }
  }, [caseName])

  const usbOf = (d: Device) => usb.find(u => (d.serial ? u.serial === d.serial : u.name === d.name))
  // máy cắm chưa có trong vụ án; trùng tên với máy khác thì thêm 4 số cuối serial (giống trang Thiết bị cũ)
  const plugged = usb
    .filter(u => !devices.some(d => (d.serial ? d.serial === u.serial : d.name === u.name)))
    .map(u => ({
      u,
      name: devices.some(d => d.name === u.name) || usb.some(o => o !== u && o.name === u.name)
        ? `${u.name} · ${(u.serial ?? '').slice(-4)}` : u.name,
    }))
  const stageOf = (d: Device) => {
    const st = states[d.name]
    return st && st.stage !== 'new' ? st.stage : (d.stage ?? 'new')
  }

  const acquire = async (devName: string, u: UsbItem, subjectId: number | null) => {
    setErr('')
    if (!u.serial || !(u.ios || u.adb === 'device' || (u.type === 'hdd' && u.size))) {
      setErr(u.type === 'hdd'
        ? L('Chưa có thẻ nhớ / ổ trong khe', 'No media inserted')
        : L('Chưa cấp quyền USB: bật Gỡ lỗi USB và bấm Cho phép trên máy', 'USB not authorized'))
      return
    }
    try {
      if (subjectId != null) await api.createDevice(caseName, devName, u.type, subjectId)
      await api.deviceImage(caseName, devName, u.serial)
      return true
    } catch (e) {
      setErr((e as Error).message)
    }
  }
  const extract = (devName: string) => {
    setErr('')
    api.deviceExtract(caseName, devName).catch((e: Error) => setErr(e.message))
  }

  // Đóng gói xong thì tự trích xuất tiếp (mỗi máy thử 1 lần mỗi lần mở trang)
  const autoTried = useRef(new Set<string>())
  useEffect(() => {
    if (overview || caseName === '__all__') return
    for (const d of devices) {
      if (states[d.name]?.running || stageOf(d) !== 'imaged' || autoTried.current.has(d.name)) continue
      autoTried.current.add(d.name)
      extract(d.name)
    }
  }, [devices, states])

  const countByTab = useMemo(() => {
    const m: Record<string, number> = { all: devices.length, unassigned: 0 }
    for (const d of devices) {
      if (d.subject_id == null) m.unassigned += 1
      else m[String(d.subject_id)] = (m[String(d.subject_id)] ?? 0) + 1
    }
    return m
  }, [devices])

  const classifyDevice = (d: Device): Exclude<MediaGroup, 'all'> => {
    const n = d.name.toLowerCase()
    const os = (d.info?.os || '').toLowerCase()
    if (os.includes('ios') || n.includes('iphone') || n.includes('ipad')) return 'ios'
    if (os.includes('android') || d.type === 'phone') return 'android'
    if (n.includes('nvme')) return 'nvme'
    if (n.includes('thẻ nhớ') || n.includes('sdcard') || n.includes('sd ') || n.includes('khe')) return 'sdcard'
    if (n.includes('usb')) return 'usb'
    return 'hdd'
  }

  const tabDevices = useMemo(() => {
    return devices.filter(d => {
      if (activeTab === 'unassigned') return d.subject_id == null
      if (activeTab !== 'all') return String(d.subject_id ?? '') === activeTab
      return true
    })
  }, [devices, activeTab])

  const mediaCounts = useMemo(() => {
    const m: Record<MediaGroup, number> = {
      all: tabDevices.length, android: 0, ios: 0, usb: 0, sdcard: 0, hdd: 0, nvme: 0,
    }
    for (const d of tabDevices) m[classifyDevice(d)] += 1
    return m
  }, [tabDevices])

  const visibleDevices = useMemo(() => {
    const s = q.trim().toLowerCase()
    return tabDevices.filter(d => {
      if (mediaFilter !== 'all' && classifyDevice(d) !== mediaFilter) return false
      if (s && !d.name.toLowerCase().includes(s)) return false
      return true
    })
  }, [tabDevices, mediaFilter, q])

  const openCreate = () => {
    setFName('')
    setFRole('suspect')
    setFNote('')
    setFIdNo('')
    setFDob('')
    setFPhone('')
    setFormErr('')
    setModal({ mode: 'create' })
  }

  const openEdit = (sub: Subject) => {
    setFName(sub.name)
    setFRole(sub.role)
    setFNote(sub.note || '')
    setFIdNo(sub.id_no || '')
    setFDob(sub.dob || '')
    setFPhone(sub.phone || '')
    setFormErr('')
    setModal({ mode: 'edit', target: sub })
  }

  const submitModal = async (e: React.FormEvent) => {
    e.preventDefault()
    const nm = fName.trim()
    if (!nm) {
      setFormErr(L('Nhập tên đối tượng', 'Enter subject name'))
      return
    }
    setBusy(true)
    setFormErr('')
    try {
      const extra = { id_no: fIdNo, dob: fDob, phone: fPhone }
      if (modal?.mode === 'create') {
        const created = await api.createSubject(caseName, nm, fRole, fNote.trim() || undefined, extra)
        setActiveTab(String(created.id))
      } else if (modal?.mode === 'edit' && modal.target) {
        await api.updateSubject(modal.target.id, nm, fRole, fNote.trim() || undefined, extra)
      }
      setModal(null)
      await load()
    } catch (e) {
      setFormErr(e instanceof ApiError ? e.message : L('Thao tác thất bại', 'Action failed'))
    } finally {
      setBusy(false)
    }
  }

  const confirmDelete = async () => {
    if (!delTarget) return
    setDelBusy(true)
    try {
      await api.deleteSubject(delTarget.id)
      if (activeTab === String(delTarget.id)) setActiveTab('all')
      setDelTarget(null)
      await load()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : L('Xóa thất bại', 'Delete failed'))
      setDelTarget(null)
    } finally {
      setDelBusy(false)
    }
  }

  const submitDevRename = async (oldName: string, value: string) => {
    const v = value.trim()
    if (!v || v === oldName) { setDevRename(null); return }
    setDevBusy(true)
    try {
      await api.renameDevice(caseName, oldName, v)
      setDevRename(null)
      await load()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : L('Đổi tên thất bại', 'Rename failed'))
    } finally {
      setDevBusy(false)
    }
  }

  const confirmDevDelete = async () => {
    if (!devDel) return
    setDevBusy(true)
    try {
      await api.deleteDevice(caseName, devDel)
      setDevDel(null)
      await load()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : L('Xóa thiết bị thất bại', 'Delete failed'))
      setDevDel(null)
    } finally {
      setDevBusy(false)
    }
  }

  const MEDIA_BADGE: Record<Exclude<MediaGroup, 'all'>, { label: string; cls: string }> = {
    android: { label: 'Android', cls: 'bg-emerald-500/15 text-emerald-500' },
    ios: { label: 'iOS', cls: 'bg-sky-500/15 text-sky-400' },
    usb: { label: 'USB', cls: 'bg-blue-500/15 text-blue-500' },
    sdcard: { label: L('Thẻ nhớ', 'SD'), cls: 'bg-amber-500/15 text-amber-500' },
    hdd: { label: L('Ổ cứng', 'HDD'), cls: 'bg-violet-500/15 text-violet-400' },
    nvme: { label: 'NVMe', cls: 'bg-yellow-500/15 text-yellow-400' },
  }

  const stageLabel = (d: Device) => {
    if (stageOf(d) === 'error') return {text:L('Lỗi','Error'), cls:'text-red-600'}
    if (stageOf(d) === 'imaging' || stageOf(d) === 'extracting') return {text:L('Đang xử lý','Processing'), cls:'text-amber-700'}
    if (d.stage === 'done') return { text: L('Đã xong', 'Done'), cls: 'bg-emerald-500/15 text-emerald-500' }
    if (d.stage === 'partial') return { text: L('Dở dang', 'Partial'), cls: 'bg-amber-500/15 text-amber-500' }
    if (d.stage === 'imaged') return { text: L('Đã đóng gói', 'Imaged'), cls: 'bg-sky-500/15 text-sky-400' }
    return { text: L('Mới', 'New'), cls: 'bg-slate-500/15 text-slate-400' }
  }

  const MEDIA_FILTERS: { key: MediaGroup; label: string; icon?: 'phone' | 'usb' | 'sd' | 'hdd' | 'nvme' }[] = [
    { key: 'all', label: L('Tất cả', 'All') },
    { key: 'android', label: 'Android', icon: 'phone' },
    { key: 'ios', label: 'iOS', icon: 'phone' },
    { key: 'usb', label: 'USB', icon: 'usb' },
    { key: 'sdcard', label: L('Thẻ nhớ', 'SD Card'), icon: 'sd' },
    { key: 'hdd', label: L('Ổ cứng', 'HDD'), icon: 'hdd' },
    { key: 'nvme', label: 'NVMe', icon: 'nvme' },
  ]

  const renderGroupIcon = (kind?: string) => {
    if (kind === 'usb') return <Usb size={12} />
    if (kind === 'hdd') return <HardDrive size={12} />
    if (kind === 'nvme') return <Cpu size={12} />
    if (kind === 'phone' || kind === 'sd') return <Smartphone size={12} />
    return null
  }

  const panelCls = isDark
    ? 'bg-[#071530]/85 border-white/10 text-white'
    : isLightHud
      ? 'bg-white/95 border-slate-200 text-slate-800'
      : 'bg-card border-line text-ink'

  // hàng tiêu đề cột giống trang Chứng cứ
  const hdrCls = !isDark && !isLightHud ? 'bg-slate-50 border-slate-200' : 'border-current/10'

  const [grid, setGrid] = useState(() => localStorage.getItem('df.deviceView') === 'grid')
  const [params, setParams] = useSearchParams()
  const [selectedKey, selectDevice] = useState<string>(restored?.selectedKey || '')
  const tableRef = useRef<HTMLDivElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const scrolled = useRef(false)
  useEffect(() => {
    if (loading || !visibleDevices.length || scrolled.current) return
    scrolled.current = true
    if (gridRef.current) gridRef.current.scrollTop = restored?.top || 0
    if (tableRef.current) tableRef.current.scrollTop = restored?.row || 0
  }, [loading, visibleDevices, restored])
  const viewEvidence = (d:Device) => {
    const state = window.history.state
    const deviceView = {q, activeTab, mediaFilter, selectedKey:deviceKey(d), top:gridRef.current?.scrollTop, row:tableRef.current?.scrollTop}
    window.history.replaceState({...state,usr:{...state?.usr,deviceView}}, '')
    const source = (d as Device & {case_name?:string}).case_name || caseName
    navigate(`/cases/${encodeURIComponent(source)}?device=${encodeURIComponent(d.id ?? d.name)}`,{state:{fromDevices:true}})
  }
  const [adding, setAdding] = useState(params.get('add') === '1')
  const [serial, setSerial] = useState('')
  const [owner, setOwner] = useState('')
  const [starting, setStarting] = useState(false)
  const candidate = plugged.find(x => x.u.serial === serial)
  const closeAdd = () => {
    setAdding(false)
    if (params.has('add')) setParams({}, {replace:true})
  }
  const addDialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (adding) addDialog.current?.showModal()
    else addDialog.current?.close()
  }, [adding])
  const deviceKey = (d: Device) => JSON.stringify([(d as Device & {case_name?: string}).case_name || caseName, d.id ?? d.name])
  const selected = visibleDevices.find(d => deviceKey(d) === selectedKey) ?? visibleDevices[0]

  const renderDeviceCard = (d: Device, details = false) => {
    const st = stageLabel(d)
    // % hoàn thành giống trang Thu thập: xong/đã đóng gói = 100, dở dang = tệp đã trích / tệp thô đã thu (tối đa 99)
    const donePct = d.stage === 'done' || d.stage === 'imaged'
      ? 100
      : d.stage === 'partial'
        ? Math.min(99, Math.round((100 * (d.count || 0)) / Math.max(1, d.raw_count || d.count || 1)))
        : 0
    const canView = d.count > 0 || (d.raw_count ?? 0) > 0 || d.stage === 'done' || d.stage === 'partial'
    const inf = d.info ?? {}
    const used = inf.storage_total && inf.storage_free ? inf.storage_total - inf.storage_free : 0
    const infoRows: [string, string | null | undefined][] = [
      [L('Hệ điều hành', 'OS'), inf.os],
      [L('Số điện thoại', 'Phone'), inf.phone],
    ]
    const serialVal = inf.serial || d.serial
    const acq = states[d.name]
    const stage = stageOf(d)
    const u = usbOf(d)
    const busy = !!acq?.running
    const liveBytes = busy ? Math.max(acq?.bytes || 0, d.size || 0, d.raw_size || 0) : (d.size || d.raw_size || 0)
    const liveTotal = busy && acq?.total_bytes ? acq.total_bytes : 0
    const liveCount = busy ? Math.max(acq?.files || 0, d.count || 0, d.raw_count || 0) : (d.count || d.raw_count || 0)
    const resumable = !!u && !busy && (stage === 'new' || stage === 'partial' || stage === 'error')
    const sy = syncs[d.name]
    const syncing = sy?.state === 'sending'
    const syncPct = syncing && sy.total ? Math.min(100, Math.round((100 * sy.sent) / sy.total)) : 0
    const actions = grid || details ? <>
            {acq && (busy || acq.error) && (
              <div className={`text-[10px] truncate ${acq.error ? 'text-red-500' : 'opacity-70'}`} title={trAcqMsg(acq.error || acq.log, lang)}>
                {trAcqMsg(acq.error || acq.log, lang)}
              </div>
            )}
            {canView && (
              <button type="button" onClick={e => { e.stopPropagation(); viewEvidence(d) }} className="w-full rounded-lg bg-[#0284c7] hover:bg-[#0369a1] py-1.5 text-[11px] font-semibold text-white cursor-pointer">
                {L('Xem chứng cứ', 'View evidence')}
              </button>
            )}
            {resumable && u && (
              <button
                type="button"
                onClick={e => { e.stopPropagation(); void acquire(d.name, u, null) }}
                title={stage === 'new' ? L('Thu thập', 'Acquire') : L('Tiếp tục thu thập', 'Resume acquisition')}
                className="w-full rounded-lg bg-[#0284c7] hover:bg-[#0369a1] py-1 text-[11px] font-semibold text-white cursor-pointer"
              >
                {stage === 'new' ? L('Thu thập', 'Acquire') : L('Tiếp tục', 'Resume')}
              </button>
            )}

            {!canView && !resumable && !busy && (stage === 'imaged' || stage === 'partial' || stage === 'error') && (
              <button type="button" onClick={e => { e.stopPropagation(); extract(d.name) }} className="w-full rounded-lg bg-[#0284c7] hover:bg-[#0369a1] py-1.5 text-[11px] font-semibold text-white cursor-pointer">{L('Trích xuất dữ liệu', 'Extract data')}</button>
            )}
            {(() => {
              const imgId = d.image_id || acq?.image_id
              const sha = d.image_sha256 || acq?.image_sha256 || ''
              const imgName = d.image_name || acq?.image_name || ''
              return (
                <div
                  onClick={e => e.stopPropagation()}
                  className={`flex items-center justify-between gap-1 rounded-xl px-2 py-1 ${
                    isDark ? 'bg-white/10' : 'bg-white border border-slate-200/80 shadow-xs'
                  }`}
                >
                  {imgId ? (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const r = await fetch(`/api/images/${imgId}/verify`, { method: 'POST' })
                          const j = await r.json()
                          if (!r.ok) throw Error(j.detail)
                          notify(
                            j.status === 'verified'
                              ? L(`Khớp toàn vẹn SHA-256 (${imgName || d.name})`, `SHA-256 verified (${imgName || d.name})`)
                              : L(`Lệch hash (${j.count ?? 0} tệp)`, `Hash mismatch (${j.count ?? 0} files)`),
                            j.status !== 'verified',
                          )
                        } catch {
                          notify(L('Không kiểm chứng được gói chứng cứ', 'Verify failed'), true)
                        }
                      }}
                      className="inline-flex items-center gap-1 min-w-0 text-emerald-600 dark:text-emerald-400 font-mono text-[10px] hover:underline cursor-pointer"
                      title={`${imgName}${sha ? ` · SHA-256: ${sha}` : ''} (${L('Bấm để kiểm chứng', 'Click to verify')})`}
                    >
                      <ShieldCheck size={12} className="shrink-0" />
                      <span className="truncate">{sha ? `SHA: ${sha.slice(0, 8)}` : 'SHA'}</span>
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[10px] opacity-45 font-mono truncate">
                      <ShieldCheck size={11} className="shrink-0" />
                      <span>{L('Chưa SHA', 'No SHA')}</span>
                    </span>
                  )}

                  <div className="flex items-center gap-1 shrink-0">
                    {imgId && (
                      <a
                        href={`/api/images/${imgId}/file`}
                        className="p-1 rounded opacity-70 hover:opacity-100 hover:bg-current/10 text-[#0284c7]"
                        title={L('Tải gói chứng cứ gốc', 'Download sealed image')}
                      >
                        <Download size={12} />
                      </a>
                    )}
                    <label className={`relative inline-flex p-1 rounded cursor-pointer ${d.subject_id != null ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400' : 'text-slate-400 hover:bg-current/10'}`} title={d.subject_id != null ? `${L('Đối tượng', 'Subject')}: ${subjects.find(subject => subject.id === d.subject_id)?.name ?? ''}` : L('Gán đối tượng sở hữu', 'Assign subject')}>
                      <UserPlus size={12} aria-hidden="true" />
                      <select
                        aria-label={L('Gán đối tượng sở hữu', 'Assign subject')}
                        value={d.subject_id == null ? '' : String(d.subject_id)}
                        disabled={assigningDevice === d.name}
                        onChange={async e => {
                          const value = e.currentTarget.value
                          setAssigningDevice(d.name)
                          try {
                            await api.assignDeviceSubject(caseName, d.name, value ? Number(value) : null)
                            await load()
                            notify(L('Đã cập nhật đối tượng của thiết bị', 'Device subject updated'))
                          } catch (error) {
                            notify(error instanceof Error ? error.message : L('Không thể gán đối tượng', 'Could not assign subject'), true)
                          } finally { setAssigningDevice(null) }
                        }}
                        className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-wait"
                      >
                        <option value="">{L('Chưa gán đối tượng', 'Unassigned')}</option>
                        {subjects.map(subject => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
                      </select>
                    </label>
                    <button
                      type="button"
                      onClick={() => setDevDel(d.name)}
                      title={L('Xóa', 'Delete')}
                      className="p-1 rounded opacity-60 hover:opacity-100 hover:text-red-500 hover:bg-red-500/10 cursor-pointer"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              )
            })()}
    </> : null
    const deviceTitle = devRename?.oldName === d.name ? (
                  <input
                    type="text"
                    autoFocus
                    value={devRename.value}
                    readOnly={devBusy}
                    onFocus={e => e.currentTarget.select()}
                    onClick={e => e.stopPropagation()}
                    onChange={e => setDevRename({ oldName: d.name, value: e.target.value })}
                    onKeyDown={e => {
                      if (e.key === 'Enter') e.currentTarget.blur()
                      if (e.key === 'Escape') { e.currentTarget.dataset.cancel = '1'; e.currentTarget.blur() }
                    }}
                    onBlur={e => {
                      if (e.currentTarget.dataset.cancel) setDevRename(null)
                      else void submitDevRename(d.name, e.currentTarget.value)
                    }}
                    className={details ? "w-full h-7 border px-2" : "block h-4 w-full min-w-0 rounded-sm bg-transparent p-0 text-[11px] font-bold leading-4 outline-none ring-1 ring-[#0284c7]"}
                  />
                ) : (
                  <div
                    onClick={e => {
                      e.stopPropagation()
                      setDevRename({ oldName: d.name, value: d.name })
                    }}
                    className="text-[11px] font-bold truncate cursor-text hover:underline decoration-dotted underline-offset-2"
                    title={`${trDeviceName(d.name, lang)} (${L('Bấm để sửa tên', 'Click to rename')})`}
                  >
                    {trDeviceName(d.name, lang)}
                  </div>
                )
    if (details) return (
      <section className="df-inspector">
        <div className="min-w-0">
          <div className="font-semibold break-all">{devRename?.oldName === d.name ? deviceTitle : d.name}</div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 mt-2">
            <dt>Model</dt><dd>{inf.model || '—'}</dd>
            <dt>Chipset / nền tảng</dt><dd>{inf.chipset || '—'}</dd>
            <dt>Serial</dt><dd>{serialVal || '—'}</dd>
            <dt>SHA-256</dt><dd className="break-all font-mono text-xs">{d.image_sha256 || acq?.image_sha256 || '—'}</dd>
          </dl>
        </div>
        <div>{Object.values(d.app_counts ?? {}).some(v => v > 0) && <AppCountGrid counts={d.app_counts} theme={theme} lang={lang} onlyActive />}</div>
        <div className="flex flex-col gap-1 min-w-0">
          {actions}
          <button type="button" {...hint(L('Đổi tên','Rename'))} className="border border-current/20 rounded py-1 flex justify-center" onClick={() => setDevRename({oldName:d.name,value:d.name})}><EditName size={15}/></button>
        </div>
      </section>
    )
    if (!grid) {
      const source = (d as Device & { case_name?: string }).case_name
      return (
        <tr key={deviceKey(d)} aria-selected={selected === d} onClick={() => selectDevice(deviceKey(d))}>
          <td><button type="button" className="flex items-center gap-2 font-semibold" onClick={() => selectDevice(deviceKey(d))}>
            <Smartphone size={15} /><span className="truncate max-w-64" title={d.name}>{trDeviceName(d.name, lang)}</span>
          </button>{caseName === '__all__' && source && <small>{source}</small>}</td>
          <td>{inf.os || classifyDevice(d).toUpperCase()}</td>
          <td>{subjects.find(x => x.id === d.subject_id)?.name || L('Chưa gán','Unassigned')}</td>
          <td className="text-right">{liveCount.toLocaleString()}</td>
          <td className="text-right">{fmtSize(liveBytes)}</td>
          <td><span className={`rounded px-2 py-0.5 ${busy ? 'text-amber-700' : acq?.error ? 'text-red-600' : st.cls}`}>
            {busy ? L('Đang thu thập','Acquiring') : acq?.error ? L('Cần kiểm tra','Needs attention') : st.text}
          </span></td>
          <td>{syncing ? syncPct + '%' : sy?.state === 'done' ? L('Đã đồng bộ','Synced') : L('Chưa đồng bộ','Not synced')}</td>
        </tr>
      )
    }
    return (
      <div
        key={d.name}
        onClick={() => {
          if (canView) {
            viewEvidence(d)
          }
        }}
        className={`group relative rounded-[24px] border-[3px] p-1.5 transition-all cursor-pointer flex flex-col shadow-sm ${
          d.stage === 'done'
            ? isDark
              ? 'bg-[#071530] border-emerald-400/75 hover:border-emerald-300 text-white'
              : 'bg-slate-900 border-emerald-500 hover:border-emerald-400 text-slate-800'
            : isDark
              ? 'bg-[#071530] border-sky-400/30 hover:border-[#0284c7] text-white'
              : 'bg-slate-900 border-slate-700 hover:border-[#0284c7] text-slate-800'
        }`}
      >
        <SyncRing
          st={sy?.state ?? 'none'}
          pct={syncPct}
          pending={sy?.status === 'pending'}
          label={sy?.state === 'sending'
            ? (sy.status === 'pending' ? L('Chờ đồng bộ CDS', 'Queued for CDS') : `${L('Đồng bộ CDS', 'Syncing CDS')} ${syncPct}%`)
            : sy?.state === 'done' ? L('Đã đồng bộ CDS', 'Synced to CDS') : L('Chưa đồng bộ CDS', 'Not synced to CDS')}
        />
        <div className={`flex flex-1 flex-col justify-between gap-1 rounded-[18px] px-2 pt-1 pb-1 min-h-[258px] ${
          d.stage === 'done'
            ? isDark ? 'bg-[#081d38]' : 'bg-emerald-50/95'
            : isDark ? 'bg-[#0b1b3a]' : 'bg-slate-50'
        }`}>
          <div className="flex flex-col gap-1">
            <div className="mx-auto flex h-2 w-12 shrink-0 items-center justify-center gap-1 rounded-full bg-slate-900">
              <span className="h-0.5 w-0.5 rounded-full bg-slate-700" />
            </div>

            <div className="flex items-center justify-between gap-1.5 min-w-0">
              <div className="shrink-0 flex items-center justify-center rounded-md bg-white/80 border border-slate-200/70 p-0.5">
                <BrandArt
                  kind={/iphone|ipad|ios/i.test(String(inf.os || d.name)) ? 'ios' : d.type === 'hdd' ? 'disk' : 'android'}
                  text={[(inf as any).brand, (inf as any).manufacturer, inf.name, inf.model, d.name].filter(Boolean).join(' ')}
                  size={26}
                  light={!isDark}
                />
              </div>
              <div className="min-w-0 flex-1">
                {deviceTitle}
              </div>
              {busy ? (
                <span className="rounded px-1 py-0.5 text-[10px] font-semibold tabular-nums whitespace-nowrap shrink-0 bg-amber-500/15 text-amber-600 dark:text-amber-400">
                  {acq?.pct ?? 0}%
                </span>
              ) : acq?.error ? (
                <span className="rounded px-1 py-0.5 text-[10px] font-semibold shrink-0 bg-red-500/15 text-red-500" title={acq.error}>{L('Lỗi', 'Error')}</span>
              ) : (
                <span className={`rounded px-1 py-0.5 text-[10px] font-semibold tabular-nums whitespace-nowrap shrink-0 ${st.cls}`}>
                  {donePct}%
                </span>
              )}
            </div>

            <div className="flex items-center justify-between gap-1 text-[10px] opacity-85 tabular-nums min-w-0 whitespace-nowrap">
              {(() => { const mb = MEDIA_BADGE[classifyDevice(d)]; return <span className={`shrink-0 rounded px-1 py-0.5 text-[9px] font-semibold ${mb.cls}`}>{mb.label}</span> })()}
              <span className="truncate whitespace-nowrap" title={`${liveTotal ? `${fmtSize(liveBytes)} / ${fmtSize(liveTotal)}` : fmtSize(liveBytes)} · ${liveCount.toLocaleString('vi')}`}>
                {liveTotal ? `${fmtSize(liveBytes)}/${fmtSize(liveTotal)}` : fmtSize(liveBytes)} · {liveCount.toLocaleString('vi')}
              </span>
              {u && (
                <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-emerald-500/15 px-1 py-0.5 text-[9px] font-semibold text-emerald-600 dark:text-emerald-400" title={L('Thiết bị đang cắm vào máy chủ', 'Device plugged in')}>
                  <Usb size={9} aria-hidden="true" />
                </span>
              )}
            </div>

            {(inf.os || inf.model || serialVal) && (
              <div className="flex items-center justify-between gap-1 text-[9px] opacity-65 tabular-nums min-w-0 whitespace-nowrap">
                <span className="truncate">{inf.os || inf.model || '-'}</span>
                {serialVal && <span className="shrink-0 font-mono">{serialVal.slice(-6)}</span>}
              </div>
            )}

            {busy && (
              <div className="h-1 w-full overflow-hidden rounded-full bg-current/10">
                <div className="h-full bg-[#0284c7] transition-all" style={{ width: `${Math.min(100, acq?.pct ?? 0)}%` }} />
              </div>
            )}
          </div>

          <div className="flex flex-1 flex-col justify-start pt-0.5">
            <div className={`mb-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold ${busy ? 'bg-amber-500/15 text-amber-600' : acq?.error ? 'bg-red-500/15 text-red-500' : st.cls}`}>
              {busy ? L('Đang thu thập', 'Acquiring') : acq?.error ? L('Cần kiểm tra', 'Needs attention') : st.text}
            </div>
            {Object.values(d.app_counts ?? {}).some(v => v > 0) ? (
              <AppCountGrid counts={d.app_counts} theme={theme} lang={lang} onlyActive phone />
            ) : (
              <div className={`rounded-lg border px-2 py-1.5 text-[10px] space-y-0.5 ${isDark ? 'border-white/10 bg-white/5' : 'border-slate-200/80 bg-white/80'}`}>
                <div className="flex justify-between gap-1"><span className="opacity-60">{L('Trạng thái', 'Status')}:</span><span className="font-medium truncate">{st.text}</span></div>
                {inf.model && <div className="flex justify-between gap-1"><span className="opacity-60">Model:</span><span className="truncate">{inf.model}</span></div>}
                {d.subject_id != null && <div className="flex justify-between gap-1"><span className="opacity-60">{L('Đối tượng', 'Subject')}:</span><span className="truncate font-medium text-[#0284c7]">{subjects.find(x => x.id === d.subject_id)?.name ?? ''}</span></div>}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-1">
            {actions}
            <div className="mx-auto mt-0.5 h-1 w-10 shrink-0 rounded-full bg-current opacity-20" />
          </div>
        </div>


        <div
          onClick={e => e.stopPropagation()}
          className={`invisible absolute left-0 right-0 z-40 space-y-1.5 border border-[#0284c7]/40 ${
            isDark ? 'bg-[#071530] text-white' : 'bg-white text-slate-800'
          } p-3 text-xs opacity-0 shadow-xl transition-opacity duration-150 group-hover:visible group-hover:opacity-100 top-full -mt-px rounded-b-xl pointer-events-none group-hover:pointer-events-auto`}
        >
          <p className="font-semibold text-[13px] text-[#0284c7] truncate">
            {inf.name || d.name}
            {inf.model && inf.model !== inf.name && (
              <span className="font-normal text-xs opacity-70"> · {inf.model}</span>
            )}
          </p>
          {infoRows.filter(([, v]) => v).map(([k, v]) => (
            <div key={k} className="flex items-start justify-between gap-2 opacity-85">
              <span className="shrink-0 opacity-70">{k}</span>
              <span className="min-w-0 break-words text-right font-mono tabular-nums">{v}</span>
            </div>
          ))}
          {inf.storage_total ? (
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2 opacity-85">
                <span className="opacity-70">{L('Bộ nhớ máy', 'Storage')}</span>
                <span className="tabular-nums">{fmtSize(used)} / {fmtSize(inf.storage_total)}</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-slate-200/30">
                <div className="h-full rounded-full bg-[#0284c7]" style={{ width: `${Math.min(100, (100 * used) / inf.storage_total)}%` }} />
              </div>
            </div>
          ) : null}
          <div className="flex items-center justify-between gap-2 pt-1 border-t border-current/10">
            <span className="opacity-70">{L('Đã trích xuất', 'Extracted')}</span>
            <span className="font-semibold tabular-nums">
              {fmtSize(d.size || d.raw_size || 0)} · {(d.count || d.raw_count || 0).toLocaleString('vi')} {L('tệp', 'files')}
            </span>
          </div>
        </div>
      </div>
    )
  }

  return (
    <CaseShell caseName={caseName} active={overview ? 'overview' : 'subjects'}>
      {overview ? (
        <div className="df-summary">
          {err && <p role="alert" className="p-3 text-red-700">{err}</p>}
          <section>
            <header><h1 className="text-base font-semibold break-all">{caseName}</h1>
              <button className="df-action" onClick={() => navigate(base + '/subjects')}>{L('Quản lý thiết bị','Manage devices')}</button>
            </header>
            <dl className="grid grid-cols-2 lg:grid-cols-4 gap-4 p-4">
              {[[L('Mã hồ sơ','Case code'),record?.code],[L('Cán bộ phụ trách','Officer'),record?.officer],
                [L('Ngày tạo','Created'),record?.created_at && new Date(record.created_at).toLocaleDateString(lang)],
                [L('Địa điểm thu giữ','Seizure location'),record?.place]].map(([label,value]) =>
                <div key={label}><dt className="text-xs text-slate-500">{label}</dt><dd className="font-semibold mt-1 break-words">{value || '—'}</dd></div>)}
            </dl>
            {record?.note && <p className="px-4 pb-4">{record.note}</p>}
          </section>
          <section>
            <header><h2>{L('Đối tượng','Subjects')} ({subjects.length})</h2>
              <button className="df-action" onClick={openCreate} {...hint(L('Thêm đối tượng','Add subject'))}><UserPlus size={15}/>{L('Thêm đối tượng','Add subject')}</button></header>
            {subjects.length ? <div className="overflow-auto"><table>
              <thead><tr><th>{L('Họ tên','Name')}</th><th>{L('Vai trò','Role')}</th><th>{L('Thiết bị','Devices')}</th><th>{L('Thao tác','Actions')}</th></tr></thead>
              <tbody>{subjects.map(sub => <tr key={sub.id}>
                <td>{sub.name}</td><td>{ROLE_META[sub.role]?.[lang === 'vi' ? 'vi' : 'en'] || sub.role}</td><td>{countByTab[sub.id] || 0}</td>
                <td><button onClick={() => openEdit(sub)}>{L('Sửa','Edit')}</button>
                  <button className="ml-6" onClick={() => navigate(base+'/subjects?subject='+sub.id)}>{L('Xem thiết bị','View devices')}</button></td>
              </tr>)}</tbody></table></div> : <p className="p-4">{loading ? '…' : L('Chưa có đối tượng. Bạn có thể gán chủ sở hữu sau khi thêm thiết bị.','No subjects yet. You can assign owners later.')}</p>}
          </section>
          <section>
            <header><h2>{L('Thiết bị','Devices')} ({devices.length})</h2>
              <button className="df-action" onClick={() => navigate(base+'/subjects?add=1')}><Plus size={17}/></button></header>
            {devices.length ? <div className="overflow-auto"><table>
              <thead><tr><th>{L('Thiết bị','Device')}</th><th>{L('Chủ sở hữu','Owner')}</th><th>{L('Dung lượng','Size')}</th><th>{L('Trạng thái','Status')}</th><th>{L('Thao tác','Actions')}</th></tr></thead>
              <tbody>{devices.map(d => <tr key={deviceKey(d)}>
                <td>{d.name}</td><td>{subjects.find(x=>x.id===d.subject_id)?.name || L('Chưa gán','Unassigned')}</td>
                <td>{fmtSize(d.size || d.raw_size || 0)}</td><td>{stageLabel(d).text}</td>
                <td>{d.count || d.raw_count || d.stage==='done' ? <button onClick={() => navigate(base+'?device='+encodeURIComponent(d.id ?? d.name), {state:{fromDevices:true}})}>{L('Xem chứng cứ','View evidence')}</button>
                  : <button onClick={() => navigate(base+'/subjects')}>{L('Quản lý','Manage')}</button>}</td>
              </tr>)}</tbody></table></div> : <p className="p-4">{loading ? '…' : L('Kết nối điện thoại hoặc ổ lưu trữ, sau đó chọn Thêm thiết bị.','Connect a phone or drive, then choose Add device.')}</p>}
          </section>
        </div>
      ) : (
      <div className={`flex-1 min-w-0 min-h-0 flex flex-col rounded-xl border overflow-hidden ${panelCls}`}>
        <aside className={`w-full shrink-0 flex items-center gap-1 border-b ${isDark || isLightHud ? "border-current/10" : "border-slate-200"}`}>
          <div className={`shrink-0 flex items-center gap-3 pl-3 ${hdrCls}`}>
            <div className="flex items-center gap-2">
              <Users size={15} className="text-amber-500" />
              <h2 className="font-sans text-xs font-semibold">{L('Đối tượng', 'Subjects')}</h2>
              <span className="rounded-full bg-current/10 px-1.5 py-0.5 text-xs font-semibold tabular-nums">
                {subjects.length}
              </span>
            </div>
            <button
              type="button"
              onClick={openCreate} {...hint(L('Thêm đối tượng','Add subject'))}
              className="inline-flex h-6 items-center gap-1 rounded-md bg-[#0284c7] hover:bg-[#0369a1] text-white px-2 text-xs font-medium cursor-pointer"
            >
              <UserPlus size={12} />

            </button>
          </div>

          <div className="min-w-0 flex items-center gap-2 overflow-x-auto p-1">
            <button
              type="button"
              onClick={() => setActiveTab('all')}
              className={`shrink-0 flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors cursor-pointer ${
                activeTab === 'all'
                  ? 'bg-[#0284c7] text-white'
                  : isDark ? 'hover:bg-white/5 text-white/85' : 'hover:bg-slate-100 text-slate-700'
              }`}
            >
              <span className="inline-flex items-center gap-2"><Layers size={13} className="shrink-0 opacity-80" /><span>{L('Tất cả thiết bị', 'All devices')}</span></span>
              <span className={`rounded-full px-1.5 py-0.5 text-xs tabular-nums ${
                activeTab === 'all' ? 'bg-white/20 text-white' : 'bg-current/10 opacity-75'
              }`}>
                {countByTab.all}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('unassigned')}
              className={`shrink-0 flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors cursor-pointer ${
                activeTab === 'unassigned'
                  ? 'bg-[#0284c7] text-white'
                  : isDark ? 'hover:bg-white/5 text-white/85' : 'hover:bg-slate-100 text-slate-700'
              }`}
            >
              <span className="inline-flex items-center gap-2"><Inbox size={13} className="shrink-0 opacity-80" /><span>{L('Chưa phân loại', 'Unassigned')}</span></span>
              <span className={`rounded-full px-1.5 py-0.5 text-xs tabular-nums ${
                activeTab === 'unassigned' ? 'bg-white/20 text-white' : 'bg-current/10 opacity-75'
              }`}>
                {countByTab.unassigned}
              </span>
            </button>



            {subjects.map(sub => {
              const active = activeTab === String(sub.id)
              const rm = ROLE_META[sub.role] ?? ROLE_META.other
              const cnt = countByTab[String(sub.id)] ?? 0
              const subDevs = devices.filter(d => d.subject_id === sub.id)
              const subSync = subDevs.map(d => syncs[d.name]).filter((x): x is SyncState => Boolean(x))
              const subRun = subSync.filter(x => x.state === 'sending')
              const subSt: 'sending' | 'done' | 'none' = subRun.length > 0
                ? 'sending'
                : subDevs.length > 0 && subSync.length === subDevs.length && subSync.every(x => x.state === 'done')
                  ? 'done'
                  : 'none'
              const subPct = subRun.length > 0
                ? Math.min(100, Math.round((100 * subRun.reduce((n, x) => n + x.sent, 0)) / Math.max(1, subRun.reduce((n, x) => n + x.total, 0))))
                : 0
              return (
                <div
                  key={sub.id}
                  onClick={() => setActiveTab(String(sub.id))}
                  className={`group relative shrink-0 rounded-xl px-2 py-1.5 transition-colors cursor-pointer flex items-start justify-between gap-1.5 ${
                    active
                      ? 'bg-[#0284c7] text-white'
                      : isDark ? 'hover:bg-white/5 text-white' : 'hover:bg-slate-100 text-slate-800'
                  }`}
                >
                  <SyncRing
                    st={subSt}
                    pct={subPct}
                    pending={subSt === 'sending' && subRun.every(x => x.status === 'pending')}
                    label={subSt === 'sending'
                      ? (subRun.every(x => x.status === 'pending') ? L('Chờ đồng bộ CDS', 'Queued for CDS') : `${L('Đồng bộ CDS', 'Syncing CDS')} ${subPct}%`)
                      : subSt === 'done' ? L('Đã đồng bộ CDS', 'Synced to CDS') : L('Chưa đồng bộ CDS', 'Not synced to CDS')}
                  />
                  <div className="flex items-start gap-2 min-w-0">
                    <div className={`h-6 w-6 rounded-md flex items-center justify-center text-xs font-semibold shrink-0 ${
                      active ? 'bg-white/20 text-white' : 'bg-amber-500/15 text-amber-500'
                    }`}>
                      {sub.name.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{sub.name}</div>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span className={`rounded border px-1 text-xs font-semibold ${
                          active ? 'border-white/30 bg-white/15 text-white' : rm.cls
                        }`}>
                          {lang === 'vi' ? rm.vi : rm.en}
                        </span>
                        <span className={`text-xs tabular-nums ${active ? 'text-white/80' : 'opacity-60'}`}>
                          {cnt} {L('thiết bị', 'devices')}
                        </span>
                      </div>
                      {sub.note && (
                        <div className={`text-xs truncate mt-0.5 ${active ? 'text-white/75' : 'opacity-60'}`}>
                          {sub.note}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-0.5 shrink-0" onClick={e => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => openEdit(sub)}
                      title={L('Sửa', 'Edit')}
                      className={`p-1 rounded cursor-pointer ${
                        active ? 'text-white/80 hover:text-white hover:bg-white/15' : 'opacity-50 hover:opacity-100 hover:bg-current/10'
                      }`}
                    >
                      <Pencil size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDelTarget(sub)}
                      title={L('Xóa', 'Delete')}
                      className={`p-1 rounded cursor-pointer ${
                        active ? 'text-white/80 hover:text-white hover:bg-red-500/60' : 'opacity-50 hover:opacity-100 hover:text-red-500 hover:bg-red-500/10'
                      }`}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
          {caseName !== '__all__' && <button type="button" {...hint(L('Thêm thiết bị','Add device'))} className="df-action ml-auto mr-3 shrink-0" onClick={() => {
            setOwner(Number(activeTab) ? activeTab : ''); setSerial(''); setAdding(true)
          }}><Plus size={17}/></button>}
        </aside>

        <section className="flex-1 min-w-0 flex flex-col min-h-0">
          <div className={`shrink-0 h-9 px-3 border-b flex items-center justify-between gap-2 ${hdrCls}`}>
            <div className="relative flex-1 max-w-xs">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50" />
              <input
                type="text"
                value={q}
                onChange={e => setQ(e.target.value)}
                placeholder={L('Tìm thiết bị...', 'Search device...')}
                className={`h-7 w-full rounded-lg border pl-7 pr-2 text-xs outline-none ${
                  isDark
                    ? 'bg-[#040d21] border-white/15 text-white placeholder:text-white/40 focus:border-[#0284c7]'
                    : 'bg-slate-50 border-slate-300 text-slate-800 placeholder:text-slate-400 focus:border-[#0284c7]'
                }`}
              />
            </div>

            <div className="flex items-center gap-2 shrink-0">

              <div className="flex border border-current/20 rounded">
                {[false,true].map(mode => {
                  const label = mode ? L('Lưới','Grid') : L('Danh sách','List')
                  return <button key={label} type="button" {...hint(label)} aria-pressed={grid === mode}
                    className="px-2 h-7 aria-pressed:bg-[#195b96] aria-pressed:text-white"
                    onClick={() => { setGrid(mode); localStorage.setItem('df.deviceView', mode ? 'grid' : 'list') }}>
                    {mode ? <LayoutGrid size={15}/> : <List size={15}/>}
                  </button>
                })}
              </div>
              {/* Icon lọc loại thiết bị góc phải: di chuột (hover) hiện danh sách phân loại */}
              <div className="relative group">
                <button
                  type="button"
                  {...hint(L('Phân loại thiết bị','Device types'))}
                  className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2 text-xs font-medium cursor-pointer transition-colors ${
                    mediaFilter !== 'all'
                      ? 'bg-[#0284c7] border-[#0284c7] text-white'
                      : isDark
                        ? 'bg-white/5 border-white/15 text-white/80 hover:bg-white/10'
                        : 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Filter size={13} />

                  {mediaFilter !== 'all' && (
                    <span>{MEDIA_FILTERS.find(m => m.key === mediaFilter)?.label}</span>
                  )}
                </button>
                <div
                  className={`invisible opacity-0 group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100 transition-opacity duration-150 absolute right-0 top-full mt-1 w-44 z-50 rounded-xl border p-1.5 shadow-xl ${
                    isDark ? 'bg-[#071530] border-white/15 text-white' : 'bg-white border-slate-200 text-slate-800'
                  }`}
                >
                  {MEDIA_FILTERS.map(f => {
                    const cnt = mediaCounts[f.key]
                    const active = mediaFilter === f.key
                    return (
                      <button
                        key={f.key}
                        type="button"
                        onClick={() => setMediaFilter(f.key)}
                        className={`w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#0284c7] text-white'
                            : isDark ? 'hover:bg-white/10 text-white/85' : 'hover:bg-slate-100 text-slate-700'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          {renderGroupIcon(f.icon)}
                          <span>{f.label}</span>
                        </span>
                        <span className={`text-xs tabular-nums ${active ? 'text-white/90' : 'opacity-60'}`}>
                          {cnt}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          </div>

          {err && (
            <div className="mx-4 mt-3 shrink-0 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">
              {err}
            </div>
          )}

          <div ref={gridRef} className="device-grid-container flex-1 min-h-0 overflow-y-auto p-1">
            {loading ? (
              <div className="h-full flex items-center justify-center text-sm opacity-60">{L('Đang tải...', 'Loading...')}</div>
            ) : visibleDevices.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center py-12 opacity-60">
                <Smartphone size={32} className="mb-2 opacity-50" />
                <div className="text-sm font-medium">{L('Không tìm thấy thiết bị', 'No devices found')}</div>
                <p className="mt-1 text-xs">{L('Thử thay đổi bộ lọc, chọn đối tượng khác hoặc kết nối thiết bị với máy chủ.', 'Try a different filter or subject, or connect a device to the server.')}</p>
              </div>
            ) : (
              <>
              <div className="device-grid grid gap-2.5">
                {grid && visibleDevices.map(d => renderDeviceCard(d))}
              </div>
              {!grid && selected && <div className="df-register">
                <div ref={tableRef} className="overflow-auto max-h-[48dvh]">
                  <table className="w-full text-left whitespace-nowrap">
                    <thead><tr>
                      <th>{L('Thiết bị','Device')} ({visibleDevices.length})</th><th>{L('Hệ điều hành','OS')}</th>
                      <th>{L('Đối tượng','Subject')}</th><th className="text-right">{L('Tệp','Files')}</th>
                      <th className="text-right">{L('Dung lượng','Size')}</th><th>{L('Trạng thái','Status')}</th><th>CDS</th>
                    </tr></thead>
                    <tbody>{visibleDevices.map(d => renderDeviceCard(d))}</tbody>
                  </table>
                </div>
                {renderDeviceCard(selected, true)}
              </div>}
              </>
            )}
          </div>
        </section>
      </div>

      )}
      <dialog ref={addDialog} onCancel={e => {e.preventDefault(); if (!starting) closeAdd()}}
        className="df-form m-auto w-[min(440px,94vw)] rounded border border-slate-300 bg-white text-slate-800 backdrop:bg-slate-900/40">
        <form className="flex flex-col gap-4 p-5" onSubmit={async e => {
          e.preventDefault()
          if (!candidate || starting) return
          setStarting(true)
          try {
            if (await acquire(candidate.name,candidate.u,owner ? Number(owner) : null)) {
              setActiveTab('all'); setQ(''); setMediaFilter('all'); closeAdd()
              notify(L('Đã bắt đầu thu thập','Acquisition started'))
            }
          } finally { setStarting(false) }
        }}>
          <h2 className="text-base font-semibold">{L('Thu thập thiết bị','Acquire device')}</h2>
          <p>{L('1. Kết nối thiết bị qua USB và cấp quyền truy cập.','1. Connect via USB and allow access.')}</p>
          <label className="grid gap-1">{L('2. Chọn thiết bị','2. Select device')}
            <select required value={serial} onChange={e=>setSerial(e.target.value)}>
              <option value="">{plugged.length ? L('Chọn thiết bị','Select device') : L('Đang chờ thiết bị mới…','Waiting for a new device…')}</option>
              {plugged.map(x=><option key={x.name} disabled={!x.u.serial} value={x.u.serial || ''}>{x.name} · {x.u.serial}</option>)}
            </select>
          </label>
          <label className="grid gap-1">{L('3. Chủ sở hữu','3. Owner')}
            <select value={owner} onChange={e=>setOwner(e.target.value)}>
              <option value="">{L('Chưa gán','Unassigned')}</option>
              {subjects.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
          {err && <p role="alert" className="text-red-700">{err}</p>}
          <div className="flex justify-end gap-4">
            <button type="button" disabled={starting} onClick={closeAdd}>{L('Hủy','Cancel')}</button>
            <button className="df-action" disabled={!candidate || starting}>{L('Bắt đầu thu thập','Start acquisition')}</button>
          </div>
        </form>
      </dialog>
      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => !busy && setModal(null)}>
          <div
            className={`w-full max-w-md rounded-xl border p-5 shadow-xl ${
              isDark ? 'bg-[#071530] border-white/15 text-white' : 'bg-white border-slate-200 text-slate-800'
            }`}
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold">
                {modal.mode === 'create' ? L('Thêm đối tượng', 'Add Subject') : L('Sửa đối tượng', 'Edit Subject')}
              </h3>
              <button type="button" onClick={() => !busy && setModal(null)} className="p-1 opacity-60 hover:opacity-100 cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <form onSubmit={submitModal} className="space-y-3">
              <div>
                <label className="block text-xs font-medium opacity-75 mb-1">{L('Tên / Biệt danh', 'Name / Alias')} *</label>
                <input
                  type="text"
                  autoFocus
                  value={fName}
                  onChange={e => setFName(e.target.value)}
                  placeholder={L('VD: Nguyễn Văn A', 'e.g. John Doe')}
                  className={`h-9 w-full rounded-lg border px-3 text-sm outline-none ${
                    isDark ? 'bg-[#040d21] border-white/15 text-white' : 'bg-slate-50 border-slate-300 text-slate-800'
                  }`}
                />
              </div>
              <div>
                <label className="block text-xs font-medium opacity-75 mb-1">{L('Vai trò', 'Role')}</label>
                <select
                  value={fRole}
                  onChange={e => setFRole(e.target.value as SubjectRole)}
                  className={`h-9 w-full rounded-lg border px-3 text-sm outline-none ${
                    isDark ? 'bg-[#040d21] border-white/15 text-white' : 'bg-slate-50 border-slate-300 text-slate-800'
                  }`}
                >
                  <option value="suspect">{L('Bị can', 'Suspect')}</option>
                  <option value="related">{L('Liên quan', 'Related')}</option>
                  <option value="victim">{L('Nạn nhân', 'Victim')}</option>
                  <option value="other">{L('Khác', 'Other')}</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium opacity-75 mb-1">{L('Số CCCD / Hộ chiếu', 'ID / Passport no.')}</label>
                  <input
                    type="text"
                    value={fIdNo}
                    onChange={e => setFIdNo(e.target.value)}
                    className={`h-9 w-full rounded-lg border px-3 text-sm outline-none ${
                      isDark ? 'bg-[#040d21] border-white/15 text-white' : 'bg-slate-50 border-slate-300 text-slate-800'
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium opacity-75 mb-1">{L('Ngày sinh', 'Date of birth')}</label>
                  <input
                    type="date"
                    value={fDob}
                    onChange={e => setFDob(e.target.value)}
                    className={`h-9 w-full rounded-lg border px-3 text-sm outline-none ${
                      isDark ? 'bg-[#040d21] border-white/15 text-white' : 'bg-slate-50 border-slate-300 text-slate-800'
                    }`}
                  />
                </div>
              </div>
              <div>
                  <label className="block text-xs font-medium opacity-75 mb-1">{L('Số điện thoại', 'Phone')}</label>
                  <input
                    type="tel"
                    value={fPhone}
                    onChange={e => setFPhone(e.target.value)}
                  placeholder={L('Nhiều số cách nhau dấu phẩy', 'Comma-separated')}
                    className={`h-9 w-full rounded-lg border px-3 text-sm outline-none ${
                      isDark ? 'bg-[#040d21] border-white/15 text-white' : 'bg-slate-50 border-slate-300 text-slate-800'
                    }`}
                  />
                </div>
              <div>
                <label className="block text-xs font-medium opacity-75 mb-1">{L('Ghi chú', 'Note')}</label>
                <textarea
                  rows={2}
                  value={fNote}
                  onChange={e => setFNote(e.target.value)}
                  placeholder={L('Tùy chọn', 'Optional')}
                  className={`w-full rounded-lg border px-3 py-2 text-sm outline-none ${
                    isDark ? 'bg-[#040d21] border-white/15 text-white' : 'bg-slate-50 border-slate-300 text-slate-800'
                  }`}
                />
              </div>
              {formErr && <p className="text-xs text-red-500">{formErr}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setModal(null)}
                  className="h-9 px-3.5 rounded-lg border border-current/15 text-xs font-medium cursor-pointer"
                >
                  {L('Hủy', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="h-9 px-4 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {busy ? L('Đang lưu...', 'Saving...') : L('Lưu', 'Save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {delTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => !delBusy && setDelTarget(null)}>
          <div
            className={`w-full max-w-sm rounded-xl border p-5 shadow-xl ${
              isDark ? 'bg-[#071530] border-white/15 text-white' : 'bg-white border-slate-200 text-slate-800'
            }`}
            onClick={e => e.stopPropagation()}
          >
            <h3 className="text-base font-semibold text-red-500 mb-2">{L('Xóa đối tượng', 'Delete Subject')}</h3>
            <p className="text-sm opacity-85 mb-4">
              {L(`Xóa đối tượng "${delTarget.name}"? Thiết bị sẽ chuyển về "Chưa phân loại".`, `Delete "${delTarget.name}"? Devices will become unassigned.`)}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={delBusy}
                onClick={() => setDelTarget(null)}
                className="h-9 px-3.5 rounded-lg border border-current/15 text-xs font-medium cursor-pointer"
              >
                {L('Hủy', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={delBusy}
                onClick={confirmDelete}
                className="h-9 px-4 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {delBusy ? L('Đang xóa...', 'Deleting...') : L('Xóa', 'Delete')}
              </button>
            </div>
          </div>
        </div>
      )}
      {devDel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => !devBusy && setDevDel(null)}>
          <div
            className={`w-full max-w-sm rounded-xl border p-5 shadow-xl ${
              isDark ? 'bg-[#071530] border-white/15 text-white' : 'bg-white border-slate-200 text-slate-800'
            }`}
            onClick={e => e.stopPropagation()}
          >
            <h3 className="text-base font-semibold text-red-500 mb-2">{L('Xóa thiết bị', 'Delete Device')}</h3>
            <p className="text-sm opacity-85 mb-4">
              {L(`Xóa thiết bị "${devDel}" và toàn bộ dữ liệu đã trích xuất?`, `Delete device "${devDel}" and all extracted data?`)}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={devBusy}
                onClick={() => setDevDel(null)}
                className="h-9 px-3.5 rounded-lg border border-current/15 text-xs font-medium cursor-pointer"
              >
                {L('Hủy', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={devBusy}
                onClick={confirmDevDelete}
                className="h-9 px-4 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {devBusy ? L('Đang xóa...', 'Deleting...') : L('Xóa', 'Delete')}
              </button>
            </div>
          </div>
        </div>
      )}
    </CaseShell>
  )
}
