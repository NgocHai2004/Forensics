import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  Cpu, Filter, HardDrive, Inbox, Layers,
  Pencil, Search, Smartphone, Trash2, Usb, UserPlus, Users, X,
} from 'lucide-react'
import { api, ApiError, fmtSize, isAbortError } from '../api'
import type { Device, DeviceAcqState, Subject, SubjectRole, SyncState } from '../api'
import { SyncRing } from '../components/SyncRing'
import { trAcqMsg, trDeviceName, useI18n } from '../i18n'
import { DeviceThumb } from '../components/DeviceThumb'
import { CaseShell } from '../components/CaseRail'
import { AppCountGrid } from '../components/AppCountGrid'

const ROLE_META: Record<SubjectRole, { vi: string; en: string; cls: string }> = {
  suspect: { vi: 'Bị can', en: 'Suspect', cls: 'bg-red-500/15 text-red-500 border-red-500/30' },
  related: { vi: 'Liên quan', en: 'Related', cls: 'bg-amber-500/15 text-amber-500 border-amber-500/30' },
  victim: { vi: 'Nạn nhân', en: 'Victim', cls: 'bg-violet-500/15 text-violet-400 border-violet-500/30' },
  other: { vi: 'Khác', en: 'Other', cls: 'bg-slate-500/15 text-slate-400 border-slate-500/30' },
}

type MediaGroup = 'all' | 'android' | 'ios' | 'usb' | 'sdcard' | 'hdd' | 'nvme'
type UsbItem = Awaited<ReturnType<typeof api.usb>>['items'][number]

export default function CaseSubjects() {
  const { name = '' } = useParams()
  const caseName = decodeURIComponent(name)
  const navigate = useNavigate()
  const { lang, theme } = useI18n()
  const L = (vi: string, en: string) => (lang === 'vi' ? vi : en)
  const isDark = theme === 'dark'
  const isLightHud = theme === 'light'

  const cachedSubj = api.peekSubjects(caseName)
  const cachedDevs = api.peekDevices(caseName)
  const [subjects, setSubjects] = useState<Subject[]>(() => cachedSubj?.subjects ?? [])
  const [devices, setDevices] = useState<Device[]>(() => cachedDevs?.items ?? [])
  const [loading, setLoading] = useState(() => !(cachedSubj && cachedDevs))
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [activeTab, setActiveTab] = useState<string>('all')
  const [mediaFilter, setMediaFilter] = useState<MediaGroup>('all')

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

  const load = useCallback(async () => {
    if (!caseName) return
    try {
      const [sRes, dRes] = await Promise.all([api.subjects(caseName), api.devices(caseName)])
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
      if (subjectId != null) await api.createDevice(caseName, devName, u.type, subjectId).catch(() => {})
      await api.deviceImage(caseName, devName, u.serial)
    } catch (e) {
      setErr((e as Error).message)
    }
  }
  const extract = (devName: string) => {
    setErr('')
    api.deviceExtract(caseName, devName).catch((e: Error) => setErr(e.message))
  }

  // Đóng image xong thì tự trích xuất tiếp (mỗi máy thử 1 lần mỗi lần mở trang)
  const autoTried = useRef(new Set<string>())
  useEffect(() => {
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

  const assignDevice = async (deviceName: string, subjectIdStr: string) => {
    const subjectId = subjectIdStr ? Number(subjectIdStr) : null
    try {
      await api.assignDeviceSubject(caseName, deviceName, subjectId)
      await load()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : L('Gán đối tượng thất bại', 'Failed to assign subject'))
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

  const renderDeviceCard = (d: Device) => {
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
    return (
      <div
        key={d.name}
        onClick={() => {
          if (canView) {
            navigate(`/cases/${encodeURIComponent((d as Device & { case_name?: string }).case_name || caseName)}?device=${d.id ?? encodeURIComponent(d.name)}`)
          } else if (resumable && u) {
            void acquire(d.name, u, null)
          } else if (!busy && (stage === 'imaged' || stage === 'partial' || stage === 'error')) {
            extract(d.name)
          }
        }}
        className={`group relative rounded-xl border p-3 transition-colors cursor-pointer flex flex-col justify-between gap-2.5 ${
          d.stage === 'done'
            ? isDark
              ? 'bg-emerald-950/35 border-emerald-500/40 hover:border-emerald-400 text-white'
              : 'bg-emerald-50/85 border-emerald-300 hover:border-emerald-500 text-slate-800 shadow-xs'
            : isDark
              ? 'bg-[#071530]/85 border-sky-400/20 hover:border-[#0284c7]/60 text-white'
              : 'bg-white border-slate-200 hover:border-[#0284c7] text-slate-800 shadow-xs'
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
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={`h-10 w-10 rounded-lg border shrink-0 overflow-hidden p-1 flex items-center justify-center ${
              isDark ? 'bg-[#040d21] border-white/10' : 'bg-slate-50 border-slate-200'
            }`}>
              <DeviceThumb
                serial={serialVal || undefined}
                ios={(inf.os || '').toLowerCase().includes('ios') || d.name.toLowerCase().includes('iphone')}
                name={inf.name || d.name}
                type={d.type}
                className="h-6 w-6 text-[#0284c7]"
              />
            </div>
            <div className="min-w-0">
              {devRename?.oldName === d.name ? (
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
                  className="block h-4 w-full min-w-0 rounded-sm bg-transparent p-0 text-xs font-semibold leading-4 outline-none ring-1 ring-[#0284c7]"
                />
              ) : (
                <div className="text-xs font-semibold truncate" title={trDeviceName(d.name, lang)}>{trDeviceName(d.name, lang)}</div>
              )}
              <div className="flex items-center gap-1.5 text-xs opacity-75 tabular-nums">
                {(() => {
                  const mKey = classifyDevice(d)
                  const mb = MEDIA_BADGE[mKey]
                  const iconKind = MEDIA_FILTERS.find(f => f.key === mKey)?.icon
                  return (
                    <span className={`inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-xs font-semibold ${mb.cls}`} title={mb.label}>
                      {renderGroupIcon(iconKind)}
                      <span>{mb.label}</span>
                    </span>
                  )
                })()}
                <span>{liveTotal ? `${fmtSize(liveBytes)} / ${fmtSize(liveTotal)}` : fmtSize(liveBytes)} · {liveCount.toLocaleString('vi')}</span>
                {u && (
                  <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-emerald-500/15 px-1 py-0.5 text-xs font-semibold text-emerald-500" title={L('Thiết bị đang cắm vào máy chủ', 'Device plugged in')}>
                    <Usb size={11} className="" aria-hidden="true" />
                    <span>{L('Đang cắm', 'Plugged in')}</span>
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0" onClick={e => e.stopPropagation()}>
            {busy ? (
              <span className="rounded px-1.5 py-0.5 text-xs font-semibold tabular-nums bg-amber-500/15 text-amber-500">
                {stage === 'extracting' ? L('Đang trích xuất', 'Extracting') : L('Đang thu thập', 'Acquiring')} · {fmtSize(liveBytes)} · {acq?.pct ?? 0}%
              </span>
            ) : acq?.error ? (
              <span className="rounded px-1.5 py-0.5 text-xs font-semibold bg-red-500/15 text-red-500" title={acq.error}>{L('Lỗi', 'Error')}</span>
            ) : (
              <span className={`rounded px-1.5 py-0.5 text-xs font-semibold tabular-nums ${st.cls}`}>
                {st.text} · {donePct}%
              </span>
            )}
            {resumable && u && (
              <button
                type="button"
                onClick={() => void acquire(d.name, u, null)}
                title={stage === 'new' ? L('Thu thập', 'Acquire') : L('Tiếp tục thu thập', 'Resume acquisition')}
                className="rounded bg-[#0284c7] hover:bg-[#0369a1] px-1.5 py-0.5 text-xs font-semibold text-white cursor-pointer"
              >
                {stage === 'new' ? L('Thu thập', 'Acquire') : L('Tiếp tục', 'Resume')}
              </button>
            )}
            <label
              title={d.subject_id != null ? `${L('Gán đối tượng', 'Assign subject')}: ${subjects.find(x => x.id === d.subject_id)?.name ?? ''}` : L('Gán đối tượng', 'Assign subject')}
              className={`relative p-1 rounded hover:opacity-100 hover:bg-current/10 cursor-pointer ${d.subject_id != null ? 'text-[#0284c7] opacity-100' : 'opacity-55'}`}
            >
              {d.subject_id != null ? <Users size={12} /> : <UserPlus size={12} />}
              <select
                value={d.subject_id != null ? String(d.subject_id) : ''}
                onChange={e => assignDevice(d.name, e.target.value)}
                aria-label={L('Gán đối tượng', 'Assign subject')}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              >
                <option value="">{L('-- Chưa phân loại --', '-- Unassigned --')}</option>
                {subjects.map(sub => (
                  <option key={sub.id} value={String(sub.id)}>{sub.name}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => setDevRename({ oldName: d.name, value: d.name })}
              title={L('Đổi tên', 'Rename')}
              className="p-1 rounded opacity-55 hover:opacity-100 hover:bg-current/10 cursor-pointer"
            >
              <Pencil size={12} />
            </button>
            <button
              type="button"
              onClick={() => setDevDel(d.name)}
              title={L('Xóa', 'Delete')}
              className="p-1 rounded opacity-55 hover:opacity-100 hover:text-red-500 hover:bg-red-500/10 cursor-pointer"
            >
              <Trash2 size={12} />
            </button>
          </div>
        </div>

        <AppCountGrid counts={d.app_counts} theme={theme} lang={lang} onlyActive />

        {acq && (busy || acq.error) && (
          <div className={`text-xs truncate ${acq.error ? 'text-red-500' : 'opacity-70'}`} title={trAcqMsg(acq.error || acq.log, lang)}>
            {trAcqMsg(acq.error || acq.log, lang)}
          </div>
        )}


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
    <CaseShell caseName={caseName} active="subjects">
      <div className={`flex-1 min-w-0 min-h-0 flex flex-col lg:flex-row rounded-xl border overflow-hidden ${panelCls}`}>
        <aside className={`w-full lg:w-56 xl:w-60 shrink-0 flex flex-col min-h-0 border-b lg:border-b-0 lg:border-r ${isDark || isLightHud ? "border-current/10" : "border-slate-200"}`}>
          <div className={`shrink-0 h-9 flex items-center justify-between px-3 border-b ${hdrCls}`}>
            <div className="flex items-center gap-2">
              <Users size={15} className="text-amber-500" />
              <h2 className="font-sans text-xs font-semibold">{L('Đối tượng', 'Subjects')}</h2>
              <span className="rounded-full bg-current/10 px-1.5 py-0.5 text-xs font-semibold tabular-nums">
                {subjects.length}
              </span>
            </div>
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex h-6 items-center gap-1 rounded-md bg-[#0284c7] hover:bg-[#0369a1] text-white px-2 text-xs font-medium cursor-pointer"
            >
              <UserPlus size={12} />
              <span>{L('Thêm', 'Add')}</span>
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
            <button
              type="button"
              onClick={() => setActiveTab('all')}
              className={`w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors cursor-pointer ${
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
              className={`w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors cursor-pointer ${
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

            {subjects.length > 0 && <div className="my-1.5 border-t border-current/10" />}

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
                  className={`group relative rounded-xl px-2 py-1.5 transition-colors cursor-pointer flex items-start justify-between gap-1.5 ${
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

              {/* Icon lọc loại thiết bị góc phải: di chuột (hover) hiện danh sách phân loại */}
              <div className="relative group">
                <button
                  type="button"
                  title={L('Phân loại thiết bị', 'Device types')}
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
                  className={`invisible opacity-0 group-hover:visible group-hover:opacity-100 transition-opacity duration-150 absolute right-0 top-full mt-1 w-44 z-50 rounded-xl border p-1.5 shadow-xl ${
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

          <div className="flex-1 min-h-0 overflow-y-auto p-4">
            {loading ? (
              <div className="h-full flex items-center justify-center text-sm opacity-60">{L('Đang tải...', 'Loading...')}</div>
            ) : visibleDevices.length === 0 && plugged.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center py-12 opacity-60">
                <Smartphone size={32} className="mb-2 opacity-50" />
                <div className="text-sm font-medium">{L('Chưa có thiết bị nào', 'No devices found')}</div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {plugged.map(({ u, name: devName }) => {
                  const acq = states[devName]
                  const ready = !!(u.ios || u.adb === 'device' || (u.type === 'hdd' && u.size))
                  const hint = trAcqMsg(acq?.error || (acq?.running ? acq.log : ''), lang) || (ready ? '' : u.type === 'hdd'
                    ? L('Chưa có thẻ nhớ / ổ trong khe', 'No media inserted')
                    : L('Chưa cấp quyền USB: bật Gỡ lỗi USB và bấm Cho phép trên máy', 'USB not authorized'))
                  return (
                    <div
                      key={`usb:${u.serial ?? devName}`}
                      className={`rounded-xl border border-dashed p-3 flex flex-col gap-2 ${
                        isDark ? 'bg-[#071530]/85 border-emerald-400/50 text-white' : 'bg-white border-emerald-400 text-slate-800 shadow-xs'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className={`h-10 w-10 rounded-lg border shrink-0 overflow-hidden p-1 flex items-center justify-center ${
                          isDark ? 'bg-[#040d21] border-white/10' : 'bg-slate-50 border-slate-200'
                        }`}>
                          <DeviceThumb serial={u.serial || undefined} ios={!!u.ios} name={devName} type={u.type} className="h-6 w-6 text-[#0284c7]" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold truncate" title={devName}>{devName}</div>
                          <div className="flex items-center gap-1.5 text-xs opacity-75 tabular-nums">
                            <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-emerald-500/15 px-1 py-0.5 text-xs font-semibold text-emerald-500">
                              <Usb size={11} className="" aria-hidden="true" />
                              <span>{L('Đang cắm', 'Plugged in')}</span>
                            </span>
                            {u.size ? <span>{u.used != null ? `${fmtSize(u.used)} / ${fmtSize(u.size)}` : fmtSize(u.size)}</span> : null}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={!!acq?.running}
                          onClick={() => void acquire(devName, u, activeTab !== 'all' && activeTab !== 'unassigned' ? Number(activeTab) : null)}
                          className="shrink-0 rounded-md bg-[#0284c7] hover:bg-[#0369a1] disabled:opacity-60 px-2 py-1 text-xs font-semibold text-white cursor-pointer disabled:cursor-default tabular-nums"
                        >
                          {acq?.running ? `${acq.pct}%` : L('Thu thập', 'Acquire')}
                        </button>
                      </div>
                      {hint && (
                        <div className={`text-xs truncate ${acq?.error ? 'text-red-500' : 'opacity-70'}`} title={hint}>{hint}</div>
                      )}
                    </div>
                  )
                })}
                {visibleDevices.map(renderDeviceCard)}
              </div>
            )}
          </div>
        </section>
      </div>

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
