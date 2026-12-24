import { hint } from '../components/hint'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams, useLocation } from 'react-router-dom'
import {
  AlertCircle, ArrowRight, CheckCircle2, Clock, Copy, Download, Files, LayoutGrid, List, ListFilter, Loader2, Pencil, Plus, Search, SearchX, ShieldCheck,
  Smartphone, Trash2, Usb, UserPlus, Users,
} from 'lucide-react'
import { api, ApiError, fmtSize, isAbortError } from '../api'
import type { LocationPoint, Case, Device, DeviceAcqState, Subject, SubjectRole, SyncState } from '../api'
import { trAcqMsg, trDeviceName, useI18n } from '../i18n'
import { CaseForm } from '../components/CaseForm'
import { CaseShell } from '../components/CaseRail'
import {
  BanDo, BangMay, BangPhien, ChonMuc, ChuGiai, Dai, DsViec, HinhMay, Hoi, Khung, NhatKy, NhanCDS, SoSanh, congMay, cung, ngay, nhom, useL, useNhatKy, useStats, useViec, ROLE_META, KhungThang,
} from '../components/chuan'
import type { Viec } from '../components/chuan'
import { useNotify } from '../notify'

const moHop = (el: HTMLDialogElement | null) => { if (el && !el.open) el.showModal() }

type MediaGroup = 'all' | 'android' | 'ios' | 'usb' | 'sdcard' | 'hdd' | 'nvme'
type UsbItem = Awaited<ReturnType<typeof api.usb>>['items'][number]

/** Địa danh trích được từ ảnh và dữ liệu định vị của các máy trong hồ sơ, gộp theo phường/xã. */
function ViTri({ caseName, onMo }: { caseName: string; onMo: () => void }) {
  const { L, so, lang } = useL()
  const [ds, setDs] = useState<LocationPoint[] | string | null>(null)
  useEffect(() => {
    let alive = true
    api.mapLocations(caseName).then(r => alive && setDs(r.items)).catch(e => alive && setDs((e as Error).message))
    return () => { alive = false }
  }, [caseName])
  const noi = useMemo(() => {
    const g = new Map<string, { ten: string; n: number; may: Map<string, Map<string, number>>; cuoi: string; p: LocationPoint }>()
    for (const p of Array.isArray(ds) ? ds : []) {
      // chỉ tra được tới tên nước thì coi là chưa rõ phường, xã
      const ten = p.loc2 ? [p.loc2, p.loc1].join(', ') : '', x = g.get(ten) ?? { ten, n: 0, may: new Map<string, Map<string, number>>(), cuoi: '', p }
      const nguon = p.source.replace(' (Gần đây)', ''), m = x.may.get(p.device) ?? new Map<string, number>()
      x.may.set(p.device, m.set(nguon, (m.get(nguon) ?? 0) + 1))
      x.n++; if (p.time > x.cuoi) x.cuoi = p.time
      g.set(ten, x)
    }
    return [...g.values()].sort((a, b) => b.n - a.n)
  }, [ds])
  const ghiTu = (nguon: string, n: number) => nguon === 'Ảnh EXIF' ? L(`${so(n)} ảnh`, `${so(n)} photos`)
    : (nguon === 'Android (gps)' ? L('GPS của máy', 'device GPS') : nguon === 'Android (network)' ? L('định vị qua mạng', 'network location') : nguon) + (n > 1 ? L(` (${so(n)} lần)`, ` (${so(n)} times)`) : '')
  const toaDo = (p: LocationPoint) => `${p.lat.toFixed(3)}; ${p.lon.toFixed(3)}`
  return (
    <Khung ten={L('Vị trí ghi nhận', 'Recorded locations')} c="gian" dem={noi.length ? L(`${so(noi.length)} nơi`, `${so(noi.length)} places`) : ''}
      phai={noi.length > 0 && <button type="button" className="lk" onClick={onMo}>{L('Mở bản đồ', 'Open map')}<ArrowRight size={14} /></button>}>
      {noi.length ? <div className="than sensitive"><table className="vi-tri">
        <colgroup><col style={{ width: '34%' }} /><col /><col style={{ width: 112 }} /></colgroup>
        <thead><tr><th>{L('Nơi', 'Place')}</th><th>{L('Máy và nguồn tọa độ', 'Device and source')}</th><th>{L('Lần gần nhất', 'Latest')}</th></tr></thead>
        <tbody>{noi.map(x => <tr key={x.ten}>
          <td>{x.ten || <>{L('Chưa rõ phường, xã', 'Unnamed place')}<span className="mo" style={{ display: 'block' }}>{L('quanh', 'near')} {toaDo(x.p)}</span></>}</td>
          <td>{[...x.may].map(([may, m]) => <div key={may}><b>{trDeviceName(may, lang).replace(/_/g, '_\u200b')}</b>: {[...m].map(([k, n]) => ghiTu(k, n)).join(', ')}</div>)}</td>
          <td className="so">{ngay(x.cuoi) || <span className="mo">{L('Không rõ', 'Unknown')}</span>}</td>
        </tr>)}</tbody>
      </table></div> : <div className="trong"><p>{ds === null ? L('Đang tải…', 'Loading…') : typeof ds === 'string' ? ds : L('Chưa có tệp nào mang vị trí.', 'No file carries a location yet.')}</p></div>}
    </Khung>
  )
}

export default function CaseSubjects({ overview = false }: { overview?: boolean }) {
  const location = useLocation()
  const [params] = useSearchParams()
  return <DeviceWorkspace key={location.pathname} overview={overview} initialSubject={params.get('subject') || 'all'} />
}

function DeviceWorkspace({overview, initialSubject}: {overview:boolean; initialSubject:string}) {
  const { name = '' } = useParams()
  const caseName = name
  const navigate = useNavigate()
  const { lang } = useI18n()
  const { notify } = useNotify()
  const L = (vi: string, en: string) => (lang === 'vi' ? vi : en)
  const { so, gb } = useL()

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
  const [acqMode, setAcqMode] = useState<string>('combined')
  const [physTool, setPhysTool] = useState<string>('edl')
  const [agentApp, setAgentApp] = useState<string>('')
  const [agentSteps, setAgentSteps] = useState<number>(40)
  const [backupPassword, setBackupPassword] = useState('')
  const [loaderPath, setLoaderPath] = useState('')
  const [sourceKind, setSourceKind] = useState<'usb' | 'laptop' | 'video'>('usb')
  const [customDevName, setCustomDevName] = useState('')
  const [sshHost, setSshHost] = useState('')
  const [sshPort, setSshPort] = useState(22)
  const [sshUser, setSshUser] = useState('')
  const [sshPass, setSshPass] = useState('')
  const [videoUrl, setVideoUrl] = useState('')
  const [videoDuration, setVideoDuration] = useState(30)
  const [videoFps, setVideoFps] = useState(1)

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
    let alive = true
    if (overview) { // tổng quan chỉ cần trạng thái đồng bộ
      const tick = () => api.syncState(caseName).then(r => { if (alive) setSyncs(Object.fromEntries(r.items.map(x => [x.device, x]))) }).catch(() => {})
      tick()
      const id = setInterval(tick, 3000)
      return () => { alive = false; clearInterval(id) }
    }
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
      const effectiveMode = (acqMode === 'physical' && !u.ios) ? physTool : acqMode
      await api.deviceImage(caseName, devName, u.serial, {
        mode: effectiveMode,
        backup_password: backupPassword || undefined,
        loader_path: loaderPath || undefined,
        app_pkg: acqMode === 'agent' ? (agentApp || undefined) : undefined,
        max_steps: acqMode === 'agent' ? agentSteps : undefined,
      })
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

  const nhanThu = (d: Device) => {
    const acq = states[d.name], st = stageOf(d)
    if (acq?.running) return <span className="nhan cho">{L('Đang thu', 'Acquiring')} {acq.pct ?? 0}%</span>
    if (acq?.error || st === 'error') return <span className="nhan loi" title={trAcqMsg(acq?.error || '', lang)}>{L('Cần kiểm tra', 'Check')}</span>
    if (st === 'imaging' || st === 'extracting') return <span className="nhan cho">{L('Đang xử lý', 'Processing')}</span>
    if (d.stage === 'done') return <span className="nhan tot">{L('Đã xong', 'Done')}</span>
    if (d.stage === 'partial') return <span className="nhan cho">{L('Dở dang', 'Partial')}</span>
    return <span className="nhan">{d.stage === 'imaged' ? L('Đã đóng gói', 'Imaged') : L('Mới', 'New')}</span>
  }

  const MEDIA_FILTERS: { key: MediaGroup; label: string }[] = [
    { key: 'all', label: L('Mọi loại nguồn', 'All source types') },
    { key: 'android', label: 'Android' },
    { key: 'ios', label: 'iOS' },
    { key: 'usb', label: 'USB' },
    { key: 'sdcard', label: L('Thẻ nhớ', 'SD card') },
    { key: 'hdd', label: L('Ổ cứng', 'Hard drive') },
    { key: 'nvme', label: 'NVMe' },
  ]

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

  const gan = async (d: Device, value: string) => {
    if (value === '+') return openCreate()
    setAssigningDevice(d.name)
    try {
      await api.assignDeviceSubject(caseName, d.name, value ? Number(value) : null)
      await load()
      notify(L('Đã cập nhật đối tượng của thiết bị', 'Device subject updated'))
    } catch (error) {
      notify(error instanceof Error ? error.message : L('Không thể gán đối tượng', 'Could not assign subject'), true)
    } finally { setAssigningDevice(null) }
  }
  const chonChu = (d: Device, vuong = false) => {
    const ten = subjects.find(x => x.id === d.subject_id)?.name
    return <ChonMuc nhan={L('Gán chủ sở hữu', 'Assign owner')} val={d.subject_id == null ? '' : String(d.subject_id)} disabled={assigningDevice === d.name} onChon={v => void gan(d, v)}
      ds={[['', L('Chưa gán', 'Unassigned')], ...subjects.map(x => [String(x.id), x.name] as [string, string]), ['+', L('Thêm đối tượng…', 'Add subject…')]]}
      c={vuong ? 'nut vuong' : 'lk'} nut={vuong ? <UserPlus size={16} /> : <span>{ten ?? L('Gán chủ', 'Assign')}</span>} />
  }
  const verify = async (d: Device, imgId: number, imgName: string) => {
    try {
      const r = await fetch(`/api/images/${imgId}/verify`, { method: 'POST' })
      const j = await r.json()
      if (!r.ok) throw Error(j.detail)
      notify(j.status === 'verified'
        ? L(`Khớp toàn vẹn SHA-256 (${imgName || d.name})`, `SHA-256 verified (${imgName || d.name})`)
        : L(`Lệch hash (${j.count ?? 0} tệp)`, `Hash mismatch (${j.count ?? 0} files)`), j.status !== 'verified')
    } catch {
      notify(L('Không kiểm chứng được gói chứng cứ', 'Verify failed'), true)
    }
  }

  // các bước thu của máy đang chạy / bị lỗi
  const buocThu = (d: Device, acq: DeviceAcqState) => {
    const stg: string = acq.stage, busy = acq.running, loi = acq.error
    const bytes = busy ? Math.max(acq.bytes || 0, d.size || 0, d.raw_size || 0) : (d.size || d.raw_size || 0)
    const sau = (...x: string[]) => x.includes(stg)
    const noi = stg !== 'imaging' || (acq.phase !== 'count' && bytes > 0)
    const doc = sau('packaging', 'imaged', 'extracting', 'indexing', 'done')
    const bam = Boolean(d.image_sha256 || acq.image_sha256) || sau('extracting', 'indexing', 'done')
    const xong = stg === 'done'
    const ds: [string, boolean, boolean][] = [
      [L('Kết nối, đọc thông số máy', 'Connect, read device info'), noi, busy && !noi],
      [`${L('Đọc dữ liệu', 'Read data')}${bytes > 0 ? ` (${fmtSize(bytes)}${busy && acq.total_bytes ? ` / ${fmtSize(acq.total_bytes)}` : ''})` : ''}`, doc, busy && noi && !doc],
      [L('Tính mã băm SHA-256 và đóng gói', 'Hash (SHA-256) and package'), bam, busy && doc && !bam],
      [L('Đọc khóa, giải mã', 'Read keys, decrypt'), xong || stg === 'indexing', busy && stg === 'extracting'],
      [L('Phân tích ứng dụng, khôi phục dữ liệu xóa', 'Parse apps, recover deleted data'), xong, busy && stg === 'indexing'],
    ]
    const hong = loi ? ds.findIndex(x => !x[1]) : -1
    return <div className="phan"><h3>{L('Tiến trình thu', 'Acquisition')}{busy && <span className="so" style={{ fontWeight: 400 }}>{acq.pct ?? 0}%</span>}</h3>
      {busy && <div className="tien" style={{ marginBottom: 9 }}><i style={{ width: `${Math.min(100, acq.pct ?? 0)}%` }} /></div>}
      <ul className="buoc">{ds.map(([ten, da, dang], k) => <li key={ten} className={da ? 'xong' : k === hong ? 'hong' : dang ? 'dang' : 'cho-doi'}>
        {da ? <CheckCircle2 size={15} /> : k === hong ? <AlertCircle size={15} /> : dang ? <Loader2 size={15} className="animate-spin" /> : <Clock size={15} />}{ten}</li>)}</ul>
      {(loi || (busy && acq.log)) && <p className="mo" style={{ marginTop: 8, fontSize: 13, overflowWrap: 'anywhere', ...(loi ? { color: 'var(--loi)' } : {}) }}>{trAcqMsg(loi || acq.log, lang)}</p>}
    </div>
  }

  const chiTiet = (d: Device) => {
    const inf = (d.info ?? {}) as Record<string, string & number | undefined>
    const acq = states[d.name], stage = stageOf(d), u = usbOf(d), busy = !!acq?.running
    const canView = d.count > 0 || (d.raw_count ?? 0) > 0 || d.stage === 'done' || d.stage === 'partial'
    const resumable = !!u && !busy && (stage === 'new' || stage === 'partial' || stage === 'error')
    const canExtract = !canView && !resumable && !busy && (stage === 'imaged' || stage === 'partial' || stage === 'error')
    const imgId = d.image_id || acq?.image_id, sha = d.image_sha256 || acq?.image_sha256 || '', imgName = d.image_name || acq?.image_name || ''
    const thu = gb(d.size || d.raw_size || 0), tong = inf.storage_total, trong = inf.storage_free, dem = nhom(d.app_counts)
    const kv: [string, string | null | undefined, boolean?][] = [
      [L('Chủ sở hữu', 'Owner'), subjects.find(x => x.id === d.subject_id)?.name ?? L('Chưa gán', 'Unassigned')],
      [L('Hệ điều hành', 'OS'), inf.os], [L('Bản vá bảo mật', 'Security patch'), inf.patch], [L('Bản dựng', 'Build'), inf.build, true], [L('Chip', 'Chipset'), inf.chipset], [L('Số serial', 'Serial'), inf.serial || d.serial, true],
      ['IMEI', inf.imei, true], [L('Số điện thoại', 'Phone number'), inf.phone], ['SIM', inf.sim], [L('Múi giờ', 'Time zone'), inf.timezone], [L('Ngôn ngữ', 'Locale'), inf.locale], [L('Mã hóa', 'Encryption'), inf.crypto === 'file' ? L('Theo từng tệp', 'File-based') : inf.crypto], [L('Khởi động xác minh', 'Verified boot'), inf.root_state],
      [L('Thêm vào hồ sơ', 'Added'), ngay(d.created_at)],
    ]
    return (
      <section className="khung gian" aria-label={d.name}>
        <div className="than" key={d.id ?? d.name}>
          <div className="phan chan-dung"><div className="hinh"><HinhMay d={d} c={34} /></div><div style={{ minWidth: 0 }}>
            {devRename?.oldName === d.name ? <input type="text" className="doi-ten" autoFocus aria-label={L('Tên thiết bị', 'Device name')} value={devRename.value} readOnly={devBusy} onFocus={e => e.currentTarget.select()}
              onChange={e => setDevRename({ oldName: d.name, value: e.target.value })}
              onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.dataset.cancel = '1'; e.currentTarget.blur() } }}
              onBlur={e => { if (e.currentTarget.dataset.cancel) setDevRename(null); else void submitDevRename(d.name, e.currentTarget.value) }} />
              : <h2 style={{ overflowWrap: 'anywhere' }}>{trDeviceName(d.name, lang)}</h2>}
            <p className="mo">{[inf.manufacturer || inf.brand, inf.model].filter(Boolean).join(' ') || L('Chưa đọc được mã máy', 'Model unknown')}</p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 5 }}>{nhanThu(d)}<NhanCDS sy={syncs[d.name]} />{u && <span className="nhan tot"><Usb size={13} />{L('Đang cắm', 'Connected')}</span>}</div>
          </div></div>
          {acq && (busy || acq.error) && buocThu(d, acq)}
          <div className="phan"><h3>{L('Bộ nhớ máy', 'Storage')}<span className="so" style={{ fontWeight: 400 }}>{tong ? `${trong != null ? `${gb(tong - trong)} / ` : ''}${gb(tong)}` : L('Chưa đọc được', 'Unknown')}</span></h3>
            {tong && trong != null ? <><div className="dai lon"><i style={{ ['--m' as string]: 'var(--nhan)', flex: `${tong - trong} 1 0` }} /><i style={{ ['--m' as string]: 'var(--vien)', flex: `${trong} 1 0` }} /></div><p className="mo" style={{ marginTop: 6, fontSize: 13 }}>{L(`Còn trống ${gb(trong)}. Đã thu ${thu}.`, `${gb(trong)} free. ${thu} acquired.`)}</p></>
              : <p className="mo" style={{ fontSize: 13 }}>{L(`Đã thu ${thu}.`, `${thu} acquired.`)}</p>}</div>
          <div className="phan"><h3>{L('Dữ liệu đã thu', 'Acquired data')}<span className="so" style={{ fontWeight: 400 }}>{so(d.count || d.raw_count || 0)} {L('tệp', 'files')}</span></h3><Dai o={dem} lon /><ChuGiai o={dem} /></div>
          <div className="phan"><h3>{L('Thông tin máy', 'Device information')}</h3><dl className="kv">{kv.filter(x => x[1]).map(([a, b, ma]) => <div key={a} style={{ display: 'contents' }}><dt>{a}</dt><dd className={ma ? 'so' : ''}>{b}</dd></div>)}</dl></div>
          <div className="phan"><h3>{L('Mã băm ảnh thu (SHA-256)', 'Image hash (SHA-256)')}<span style={{ display: 'flex', gap: 14 }}>
            {imgId ? <button type="button" className="lk" onClick={() => void verify(d, imgId, imgName)}><ShieldCheck size={14} />{L('Kiểm tra', 'Verify')}</button> : null}
            {sha && <button type="button" className="lk" onClick={() => void chep(sha)}><Copy size={14} />{L('Chép', 'Copy')}</button>}</span></h3>
            <div className="ma">{sha ? <span className="so">{sha}</span> : <span className="mo">{L('Chưa có mã băm', 'No hash yet')}</span>}</div></div>
        </div>
        <footer className="chan">
          {canView && <button type="button" className="nut chinh" onClick={() => viewEvidence(d)}><Files size={16} />{L('Xem chứng cứ', 'View evidence')}</button>}
          {resumable && u && <button type="button" className={`nut ${canView ? '' : 'chinh'}`} onClick={() => void acquire(d.name, u, null)}>{stage === 'new' ? L('Thu thập', 'Acquire') : L('Thu tiếp', 'Resume')}</button>}
          {canExtract && <button type="button" className="nut chinh" onClick={() => extract(d.name)}>{L('Trích xuất dữ liệu', 'Extract data')}</button>}
          {!canView && !resumable && !canExtract && <span className="day" />}
          {imgId ? <a className="nut vuong" href={`/api/images/${imgId}/file`} {...hint(L('Tải ảnh thu', 'Download image'))}><Download size={16} /></a> : null}
          {chonChu(d, true)}
          <button type="button" className="nut vuong" onClick={() => setDevRename({ oldName: d.name, value: d.name })} {...hint(L('Đổi tên', 'Rename'))}><Pencil size={16} /></button>
          <button type="button" className="nut vuong xoa" onClick={() => setDevDel(d.name)} {...hint(L('Xóa thiết bị', 'Delete device'))}><Trash2 size={16} /></button>
        </footer>
      </section>
    )
  }
  const chep = async (sha: string) => {
    // trang chạy http nên navigator.clipboard có thể không có
    try {
      if (navigator.clipboard) await navigator.clipboard.writeText(sha)
      else {
        const t = document.body.appendChild(Object.assign(document.createElement('textarea'), { value: sha }))
        t.select()
        const ok = document.execCommand('copy')
        t.remove()
        if (!ok) throw Error()
      }
      notify(L('Đã chép mã SHA-256', 'SHA-256 copied'))
    } catch { notify(L('Trình duyệt không cho chép, hãy bôi đen mã để chép', 'Copy blocked, select the hash manually'), true) }
  }

  // ---- số liệu quanh hồ sơ ----
  const { phien, nk } = useNhatKy(caseName, devices.map(d => d.stage).join())
  const stats = useStats()
  const [cases, setCases] = useState<Case[]>(() => api.peekCases() ?? [])
  useEffect(() => { if (overview) api.cases().then(setCases).catch(() => {}) }, [overview, record])
  const hoSo = cases.find(c => c.name === caseName)
  const mot = cases.length === 1 ? stats : null
  const viec = useViec(subjects, devices, syncs, mot?.errors ?? 0)
  const [suaHoSo, setSuaHoSo] = useState(false)
  const [hoiDb, setHoiDb] = useState<string[] | null>(null)
  const [banDb, setBanDb] = useState(false)
  const dongBo = async () => {
    setBanDb(true)
    try {
      const r = await api.syncQueue(caseName, hoiDb!)
      const n = r.items.filter(x => x.status !== 'skipped').length, bo = r.items.length - n
      notify(L(`Đã đưa ${n} thiết bị vào hàng chờ đồng bộ`, `Queued ${n} device(s) for sync`) + (bo ? L(`; bỏ qua ${bo} máy chưa đóng gói`, `; skipped ${bo} unimaged`) : ''))
    } catch (e) { notify((e as Error).message, true) } finally { setBanDb(false); setHoiDb(null) }
  }
  const nutViec = (v: Viec) => {
    const [ten, lam] = v.k === 'doituong' ? [L('Thêm', 'Add'), openCreate] : v.k === 'gan' ? [L('Gán', 'Assign'), () => navigate(base + '/subjects?subject=unassigned')] : v.k === 'thu' ? [L('Mở', 'Open'), () => navigate(base + '/subjects')]
      : v.k === 'dongbo' ? [L('Đồng bộ', 'Sync'), () => setHoiDb(devices.filter(d => d.stage !== 'new' && !['done', 'sending'].includes(syncs[d.name]?.state ?? 'none')).map(d => d.name))] : ['', null] as [string, null]
    return lam && <button type="button" className="nut" style={{ height: 28 }} onClick={lam}>{ten}</button>
  }
  const themMay = () => { setOwner(Number(activeTab) ? activeTab : ''); setSerial(''); setAdding(true) }
  const trongMay = (loc: boolean) => <div className="trong">{loc ? <SearchX size={20} /> : <Smartphone size={20} />}<p>{loading ? L('Đang tải…', 'Loading…') : loc ? L('Không có thiết bị nào khớp.', 'No matching devices.') : L('Chưa có thiết bị. Kết nối điện thoại hoặc ổ lưu trữ rồi thêm vào hồ sơ.', 'No devices yet. Connect a phone or drive, then add it.')}</p>
    {!loading && (loc ? <button type="button" className="nut" onClick={() => { setQ(''); setMediaFilter('all'); setActiveTab('all') }}>{L('Bỏ lọc', 'Clear filters')}</button> : caseName !== '__all__' && <button type="button" className="nut" onClick={() => overview ? navigate(base + '/subjects?add=1') : themMay()}><Plus size={16} />{L('Thêm thiết bị', 'Add device')}</button>)}</div>
  const vaiTro = (x: Subject) => ROLE_META[x.role]?.[lang === 'vi' ? 'vi' : 'en'] ?? x.role
  const dbDoiTuong = (x: Subject) => {
    const m = devices.filter(d => d.subject_id === x.id)
    return m.length > 0 && m.every(d => syncs[d.name]?.state === 'done') ? L('đã đồng bộ CDS', 'synced to CDS') : m.some(d => syncs[d.name]?.state === 'sending') ? L('đang đồng bộ CDS', 'syncing to CDS') : L('chưa đồng bộ xong CDS', 'not fully synced')
  }
  const suKien: [string, string | null | undefined][] = [
    [L('Mã hồ sơ', 'Case code'), record?.code], [L('Cán bộ phụ trách', 'Officer'), record?.officer], [L('Địa điểm thu giữ', 'Place of seizure'), record?.place], [L('Ngày thu giữ', 'Seized on'), ngay(record?.seized_on)],
    [L('Tổng số tệp', 'Files'), hoSo && so(hoSo.count)], [L('Dung lượng', 'Size'), hoSo && gb(hoSo.total_bytes ?? 0)],
    ...(mot ? [[L('Tệp có tọa độ', 'With location'), so(mot.with_gps)], [L('Tệp có mô tả AI', 'AI-captioned'), so(mot.captioned)]] as [string, string][] : [[L('Ngày tạo', 'Created'), ngay(record?.created_at)]] as [string, string][]),
  ]
  const tongMuc = Object.values(congMay(devices)).reduce((a, b) => a + b, 0)
  const moMay = (d: Device) => navigate(base + '?device=' + encodeURIComponent(d.id ?? d.name), { state: { fromDevices: true } })

  return (
    <CaseShell moi caseName={caseName} active={overview ? 'overview' : 'subjects'} status={<>
      <span><b>{so(devices.length)}</b> {L('thiết bị', 'devices')}</span><span><b>{so(subjects.length)}</b> {L('đối tượng', 'subjects')}</span>
      <span><b>{gb(devices.reduce((a, d) => a + (d.size || d.raw_size || 0), 0))}</b> {L('đã thu', 'acquired')}</span>
    </>}>
      {overview ? <>
        <div className="thanh" style={{ gap: '0 24px', paddingBlock: 7 }}><h1 style={{ margin: 0 }}>{L('Tổng quan', 'Overview')}</h1>
          <dl className="sk" style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 24px', flex: 1, minWidth: 0 }}>{suKien.map(([a, b]) => <div key={a} style={{ display: 'flex', alignItems: 'baseline', gap: 6, minWidth: 0 }}><dt className="mo" style={{ whiteSpace: 'nowrap' }}>{a}:</dt><dd style={{ fontWeight: 600, minWidth: 0 }}>{b || L('Chưa có', 'None')}</dd></div>)}</dl>
          <div style={{ display: 'flex', gap: 8 }}>{hoSo && <button type="button" className="nut" onClick={() => setSuaHoSo(true)} {...hint(L('Sửa hồ sơ', 'Edit case'))}><Pencil size={16} /><span className="an-hep">{L('Sửa hồ sơ', 'Edit case')}</span></button>}<button type="button" className="nut chinh" onClick={() => navigate(base + '/subjects?add=1')}><Plus size={16} />{L('Thêm thiết bị', 'Add device')}</button></div>
        </div>
        {err && <p role="alert" className="bl">{err}</p>}
        <div className="trang">
          <div className="cot">
            <Khung ten={L('Dữ liệu thu được', 'Acquired data')} c="gian" cao={342} dem={tongMuc > 0 ? L(`${so(tongMuc)} mục trên ${devices.length} thiết bị, diện tích ô theo số lượng, ô nhỏ được nới cho đọc được`, `${so(tongMuc)} items on ${devices.length} devices, area by count, small tiles enlarged to stay readable`) : ''}
              phai={<button type="button" className="lk" onClick={() => navigate(base)}>{L('Mở Chứng cứ', 'Open Evidence')}<ArrowRight size={14} /></button>}>
              {tongMuc > 0 ? <BanDo may={devices} caseName={caseName} onMo={loai => navigate(loai ? `${base}/search?kind=${loai}` : base)} /> : devices.length ? <div className="trong"><Clock size={20} /><p>{L('Thiết bị chưa có dữ liệu đã trích xuất.', 'No extracted data on the devices yet.')}</p></div> : trongMay(false)}
            </Khung>
            <Khung ten={L('Thiết bị', 'Devices')} dem={devices.length} cao={295} phai={<button type="button" className="lk" onClick={() => navigate(base + '/subjects')}>{L('Quản lý thiết bị', 'Manage devices')}<ArrowRight size={14} /></button>}>
              {devices.length ? <BangMay ds={devices} syncs={syncs} chu={chonChu} trangThai={nhanThu} onXem={moMay} /> : trongMay(false)}</Khung>
            <div className="hang cung doi" style={{ gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', ...cung(222) }}>
              <KhungThang key={caseName} by={mot?.by_month} k={12} c="gian" trong={<div className="trong"><p>{stats ? L('Máy chủ mới tính số liệu này cho toàn hệ thống, chưa tách riêng từng hồ sơ.', 'The server only counts this system-wide, not per case.') : L('Đang tải…', 'Loading…')}</p></div>} />
              <ViTri key={caseName} caseName={caseName} onMo={() => navigate('/devices?case=' + encodeURIComponent(caseName) + '&open=map')} />
            </div>
          </div>
          <aside className="cot phai">
            <Khung cao={210} ten={L('Cần xử lý', 'Needs attention')} dem={loading ? '' : viec.length}>{loading ? <div className="trong"><p>{L('Đang tải…', 'Loading…')}</p></div> : <DsViec ds={viec} nut={nutViec} />}</Khung>
            <Khung c="gian" cao={300} ten={L('Đối tượng', 'Subjects')} dem={subjects.length} phai={subjects.length > 0 && <button type="button" className="lk" onClick={openCreate}><UserPlus size={14} />{L('Thêm', 'Add')}</button>}>
              {subjects.length ? <div className="than">{subjects.map(x => <div className="viec" key={x.id}><Users size={18} /><div><b className="cat" style={{ display: 'block' }}>{x.name}</b><small>{vaiTro(x)}, {countByTab[x.id] || 0} {L('thiết bị', 'devices')}</small></div>
                <span className="hd"><button type="button" onClick={() => openEdit(x)} {...hint(L('Sửa đối tượng', 'Edit subject'))}><Pencil size={16} /></button><button type="button" onClick={() => navigate(base + '/subjects?subject=' + x.id)} {...hint(L('Xem thiết bị', 'View devices'))}><Smartphone size={16} /></button></span></div>)}</div>
                : <div className="trong"><Users size={20} /><p>{L('Chưa có đối tượng. Thêm người liên quan để gán chủ sở hữu cho máy.', 'No subjects yet. Add people to assign device owners.')}</p><button type="button" className="nut" onClick={openCreate}><UserPlus size={16} />{L('Thêm', 'Add')}</button></div>}
            </Khung>
            <Khung ten={L('Phiên thu', 'Acquisitions')} dem={phien.length} cao={182}><BangPhien gon ds={phien} /></Khung>
            <Khung ten={L('Nhật ký hồ sơ', 'Case log')} cao={182}><NhatKy ds={nk} trongHoSo /></Khung>
          </aside>
        </div>
      </> : <>
        <div className="thanh"><h1>{L('Thiết bị', 'Devices')}</h1>
          <div className="tab-nhom" role="tablist" aria-label={L('Lọc theo đối tượng', 'Filter by subject')}>
            {([['all', L('Tất cả', 'All')], ['unassigned', L('Chưa gán chủ', 'Unassigned')]] as const).map(([k, t]) => <button key={k} type="button" role="tab" className="tab" aria-selected={activeTab === k} onClick={() => setActiveTab(k)}>{t}<span className="so">{countByTab[k]}</span></button>)}
            {subjects.map(x => { const chon = activeTab === String(x.id); return <span key={x.id} style={{ display: 'flex', alignItems: 'center' }}>
              <button type="button" role="tab" className="tab" aria-selected={chon} data-hint={`${vaiTro(x)}, ${dbDoiTuong(x)}${x.note ? `. ${x.note}` : ''}`} onClick={() => setActiveTab(String(x.id))}><span className="cat" style={{ maxWidth: 160 }}>{x.name}</span><span className="so">{countByTab[String(x.id)] ?? 0}</span></button>
              {chon && <><button type="button" className="nut-nho" onClick={() => openEdit(x)} {...hint(L('Sửa đối tượng', 'Edit subject'))}><Pencil size={14} /></button><button type="button" className="nut-nho" onClick={() => setDelTarget(x)} {...hint(L('Xóa đối tượng', 'Delete subject'))}><Trash2 size={14} /></button></>}</span> })}
          </div>
          {caseName !== '__all__' && <button type="button" className="nut" onClick={openCreate} {...hint(L('Thêm đối tượng', 'Add subject'))}><UserPlus size={16} />{L('Thêm đối tượng', 'Add subject')}</button>}
          <span className="day" />
          <label className="o" style={{ width: 220 }}><Search size={16} /><input value={q} onChange={e => setQ(e.target.value)} placeholder={L('Tìm thiết bị', 'Search devices')} aria-label={L('Tìm thiết bị', 'Search devices')} /></label>
          <ChonMuc<MediaGroup> nhan={L('Loại nguồn', 'Source type')} val={mediaFilter} onChon={setMediaFilter} ds={MEDIA_FILTERS.map(f => [f.key, `${f.label} (${mediaCounts[f.key]})`])} nut={<><ListFilter size={16} />{mediaFilter === 'all' ? L('Lọc', 'Filter') : MEDIA_FILTERS.find(f => f.key === mediaFilter)?.label}</>} />
          <div className="noi">{[false, true].map(m => <button key={String(m)} type="button" className="nut vuong" aria-pressed={grid === m} {...hint(m ? L('Dạng thẻ', 'Cards') : L('Dạng bảng', 'Table'))} onClick={() => { setGrid(m); localStorage.setItem('df.deviceView', m ? 'grid' : 'list') }}>{m ? <LayoutGrid size={16} /> : <List size={16} />}</button>)}</div>
          {caseName !== '__all__' && <button type="button" className="nut chinh" onClick={themMay}><Plus size={16} />{L('Thêm thiết bị', 'Add device')}</button>}
        </div>
        {err && <p role="alert" className="bl">{err}</p>}
        <div className="trang">
          <div className="cot">
            <section className="khung cung gian" style={cung(420)} aria-label={L('Danh sách thiết bị', 'Device list')}>
              {!selected ? trongMay(devices.length > 0) : grid ? <div className="than" ref={gridRef}><div className="luoi">{visibleDevices.map(d => (
                <button key={deviceKey(d)} type="button" className="the" aria-selected={d === selected} onClick={() => selectDevice(deviceKey(d))}>
                  <span className="may"><HinhMay d={d} c={22} /><span className="cat"><b style={{ fontWeight: 600 }}>{trDeviceName(d.name, lang)}</b><br /><span className="mo">{[d.info?.os, d.info?.model].filter(Boolean).join(', ') || L('Chưa đọc được', 'Unknown')}</span></span></span>
                  <Dai ct={d.app_counts} o={nhom(d.app_counts)} /><span style={{ display: 'flex', gap: 8, alignItems: 'center' }}><span className="so">{so(d.count || d.raw_count || 0)} {L('tệp', 'files')}</span><span className="so mo">{gb(d.size || d.raw_size || 0)}</span><span className="day" />{nhanThu(d)}</span>
                </button>))}</div></div>
                : <BangMay than={tableRef} ds={visibleDevices} syncs={syncs} chu={chonChu} trangThai={nhanThu} chon={selected} onChon={d => selectDevice(deviceKey(d))}
                  tenMay={caseName === '__all__' ? d => <><b>{trDeviceName(d.name, lang)}</b><small>{(d as Device & { case_name?: string }).case_name}</small></> : undefined} />}
            </section>
            <div className="hang cung" style={{ gridTemplateColumns: 'minmax(0,1.6fr) minmax(0,1fr)', ...cung(320) }}>
              <Khung ten={L('So sánh dữ liệu giữa các máy', 'Compare devices')} dem={L('thanh màu là tỷ lệ trong từng máy', 'bars show share within each device')}><SoSanh ds={visibleDevices} chon={selected} /></Khung>
              <div className="cot"><Khung ten={L('Phiên thu', 'Acquisitions')} dem={phien.length} cao={148}><BangPhien gon ds={phien} /></Khung><Khung ten={L('Nhật ký hồ sơ', 'Case log')} c="gian" cao={160}><NhatKy ds={nk} trongHoSo /></Khung></div>
            </div>
          </div>
          <aside className="cot phai theo">{selected ? chiTiet(selected) : <Khung ten={L('Chi tiết thiết bị', 'Device details')} c="gian"><div className="trong"><p>{loading ? L('Đang tải…', 'Loading…') : L('Chọn một thiết bị để xem.', 'Select a device to view.')}</p></div></Khung>}</aside>
        </div>
      </>}
      {suaHoSo && hoSo && <CaseForm hoSo={hoSo} onDong={() => setSuaHoSo(false)} onXong={ten => {
        setSuaHoSo(false)
        if (ten !== caseName) navigate(`/cases/${encodeURIComponent(ten)}/overview`, { replace: true })
        else load()
      }} />}
      {hoiDb && <Hoi ten={L('Đồng bộ về CDS', 'Sync to CDS')} nut={L('Đồng bộ', 'Sync')} ban={banDb} onOk={() => void dongBo()} onHuy={() => setHoiDb(null)}>{L(`Đưa toàn bộ dữ liệu của ${hoiDb.length} thiết bị vào hàng chờ gửi về CDS (máy chủ phân tích): ${hoiDb.join(', ')}.`, `Queue all data of ${hoiDb.length} device(s) for CDS (analysis server): ${hoiDb.join(', ')}.`)}</Hoi>}
      <dialog ref={addDialog} onCancel={e => {e.preventDefault(); if (!starting) closeAdd()}}
        className="df-form m-auto w-[min(440px,94vw)] rounded border border-slate-300 bg-white text-slate-800 backdrop:bg-slate-900/40">
        <form className="flex flex-col gap-4 p-5" onSubmit={async e => {
          e.preventDefault()
          if (starting) return
          setStarting(true)
          try {
            if (sourceKind === 'laptop') {
              const devName = (customDevName || `Laptop_${sshHost}`).trim()
              if (owner) await api.createDevice(caseName, devName, 'laptop', Number(owner))
              await api.laptopAcquire({ case: caseName, device: devName, host: sshHost.trim(), port: sshPort || 22, username: sshUser.trim(), password: sshPass })
              setActiveTab('all'); setQ(''); setMediaFilter('all'); closeAdd()
              notify(L('Đã bắt đầu thu thập Laptop SSH','Laptop SSH acquisition started'))
              return
            }
            if (sourceKind === 'video') {
              const devName = (customDevName || `Video_Stream`).trim()
              if (owner) await api.createDevice(caseName, devName, 'video', Number(owner))
              await api.videoCapture({ case: caseName, device: devName, url: videoUrl.trim(), duration_sec: videoDuration || 30, fps: videoFps || 1 })
              setActiveTab('all'); setQ(''); setMediaFilter('all'); closeAdd()
              notify(L('Đã bắt đầu thu luồng Video','Video stream capture started'))
              return
            }
            if (!candidate) return
            if (await acquire(candidate.name,candidate.u,owner ? Number(owner) : null)) {
              setActiveTab('all'); setQ(''); setMediaFilter('all'); closeAdd()
              notify(L('Đã bắt đầu thu thập','Acquisition started'))
            }
          } catch (ex) {
            setErr((ex as Error).message)
          } finally { setStarting(false) }
        }}>
          <h2 className="text-base font-semibold">{L('Thu thập thiết bị','Acquire device')}</h2>
          <div className="flex gap-1.5 text-xs">
            <button type="button" onClick={()=>setSourceKind('usb')} className={`flex-1 rounded border px-2 py-1.5 font-medium ${sourceKind==='usb'?'border-sky-600 bg-sky-50 text-sky-700':'border-slate-300 text-slate-600'}`}>{L('USB / Điện thoại / Ổ đĩa','USB / Phone / Disk')}</button>
            <button type="button" onClick={()=>setSourceKind('laptop')} className={`flex-1 rounded border px-2 py-1.5 font-medium ${sourceKind==='laptop'?'border-sky-600 bg-sky-50 text-sky-700':'border-slate-300 text-slate-600'}`}>{L('Laptop (SSH)','Laptop (SSH)')}</button>
            <button type="button" onClick={()=>setSourceKind('video')} className={`flex-1 rounded border px-2 py-1.5 font-medium ${sourceKind==='video'?'border-sky-600 bg-sky-50 text-sky-700':'border-slate-300 text-slate-600'}`}>{L('Video Stream','Video Stream')}</button>
          </div>
          {sourceKind === 'usb' && (
            <>
              <p>{L('1. Kết nối thiết bị qua USB và cấp quyền truy cập.','1. Connect via USB and allow access.')}</p>
              <label className="grid gap-1">{L('2. Chọn thiết bị','2. Select device')}
                <select required value={serial} onChange={e=>setSerial(e.target.value)}>
                  <option value="">{plugged.length ? L('Chọn thiết bị','Select device') : L('Đang chờ thiết bị mới…','Waiting for a new device…')}</option>
                  {plugged.map(x=><option key={x.name} disabled={!x.u.serial} value={x.u.serial || ''}>{x.name} · {x.u.serial}</option>)}
                </select>
              </label>
            </>
          )}
          {sourceKind === 'laptop' && (
            <div className="grid gap-2">
              <label className="grid gap-1">{L('Tên thiết bị trong vụ án','Device name')}
                <input required value={customDevName} onChange={e=>setCustomDevName(e.target.value)} placeholder="Laptop_nghi_can" className="rounded border border-slate-300 px-2.5 py-1.5 text-sm" />
              </label>
              <div className="grid grid-cols-3 gap-2">
                <label className="col-span-2 grid gap-1">{L('Địa chỉ IP / Host','Host / IP')}
                  <input required value={sshHost} onChange={e=>setSshHost(e.target.value)} placeholder="192.168.1.50" className="rounded border border-slate-300 px-2.5 py-1.5 text-sm" />
                </label>
                <label className="grid gap-1">Port
                  <input type="number" value={sshPort} onChange={e=>setSshPort(Number(e.target.value)||22)} className="rounded border border-slate-300 px-2.5 py-1.5 text-sm" />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="grid gap-1">Username
                  <input required value={sshUser} onChange={e=>setSshUser(e.target.value)} placeholder="user" className="rounded border border-slate-300 px-2.5 py-1.5 text-sm" />
                </label>
                <label className="grid gap-1">{L('Mật khẩu SSH','SSH Password')}
                  <input type="password" value={sshPass} onChange={e=>setSshPass(e.target.value)} className="rounded border border-slate-300 px-2.5 py-1.5 text-sm" />
                </label>
              </div>
            </div>
          )}
          {sourceKind === 'video' && (
            <div className="grid gap-2">
              <label className="grid gap-1">{L('Tên nguồn Video','Video source name')}
                <input required value={customDevName} onChange={e=>setCustomDevName(e.target.value)} placeholder="Camera_Cong_Chinh" className="rounded border border-slate-300 px-2.5 py-1.5 text-sm" />
              </label>
              <label className="grid gap-1">{L('URL luồng (RTSP / HTTP / RTMP)','Stream URL')}
                <input required value={videoUrl} onChange={e=>setVideoUrl(e.target.value)} placeholder="rtsp://192.168.1.100:554/stream1" className="rounded border border-slate-300 px-2.5 py-1.5 text-sm" />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="grid gap-1">{L('Thời lượng ghi (giây)','Duration (sec)')}
                  <input type="number" min={3} max={600} value={videoDuration} onChange={e=>setVideoDuration(Number(e.target.value)||30)} className="rounded border border-slate-300 px-2.5 py-1.5 text-sm" />
                </label>
                <label className="grid gap-1">FPS
                  <input type="number" step="0.5" min={0.2} max={10} value={videoFps} onChange={e=>setVideoFps(Number(e.target.value)||1)} className="rounded border border-slate-300 px-2.5 py-1.5 text-sm" />
                </label>
              </div>
            </div>
          )}
          <label className="grid gap-1">{L('3. Chủ sở hữu','3. Owner')}
            <select value={owner} onChange={e=>setOwner(e.target.value)}>
              <option value="">{L('Chưa gán','Unassigned')}</option>
              {subjects.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
          {sourceKind === 'usb' && (() => {
            const isIos = Boolean(candidate?.u.ios)
            const isDisk = candidate?.u.type === 'hdd'
            return (
              <>
                <label className="grid gap-1">{L('4. Chế độ thu thập','4. Acquisition mode')}
                  <select value={acqMode} onChange={e=>setAcqMode(e.target.value)}>
                    {isDisk ? (
                      <>
                        <option value="combined">{L('Mount + Copy (Tệp đang tồn tại trên ổ/thẻ nhớ)','Mount + Copy (Existing files)')}</option>
                        <option value="block_raw">{L('Block-level Raw (dd) + Sleuthkit (khôi phục file xóa)','Block-level Raw (dd) + Sleuthkit (deleted recovery)')}</option>
                      </>
                    ) : isIos ? (
                      <>
                        <option value="logical">{L('1. Logical (iOS tiêu chuẩn)','1. Logical (Standard iOS)')}</option>
                        <option value="backup">{L('2. iTunes Backup (có mật khẩu / Keychain)','2. iTunes Backup (with password / Keychain)')}</option>
                        <option value="ffs">{L('3. Full File System (iPhone Jailbreak/SSH)','3. Full File System (Jailbroken iOS SSH)')}</option>
                        <option value="physical">{L('4. Physical (checkm8 / Ramdisk SSH)','4. Physical (checkm8 / Ramdisk SSH)')}</option>
                      </>
                    ) : (
                      <>
                        <option value="combined">{L('1. Combined (Gộp ADB + Backup + Storage + Agent)','1. Combined (ADB + Backup + Storage + Agent)')}</option>
                        <option value="agent">{L('2. Android Agent (Mở app + Cuộn chụp + OCR)','2. Android Agent (Screen scroll + OCR)')}</option>
                        <option value="filesystem">{L('3. File system (Máy đã Root: /data/data + /sdcard)','3. File system (Root: /data/data + /sdcard)')}</option>
                        <option value="backup">{L('4. Backup (adb backup + /sdcard)','4. Backup (adb backup + /sdcard)')}</option>
                        <option value="physical">{L('5. Physical (EDL / MTK / Heimdall / Fastboot)','5. Physical (EDL / MTK / Heimdall / Fastboot)')}</option>
                      </>
                    )}
                  </select>
                </label>
                {isIos && (acqMode === 'logical' || acqMode === 'backup') && (
                  <label className="grid gap-1">{L('Mật khẩu iTunes Backup (tùy chọn)','iTunes Backup password (optional)')}
                    <input type="password" value={backupPassword} onChange={e=>setBackupPassword(e.target.value)} placeholder={L('Nhập nếu backup có mã hóa…','Enter if encrypted backup…')} className="rounded border border-slate-300 px-2.5 py-1.5 text-sm" />
                  </label>
                )}
                {!isIos && acqMode === 'agent' && (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="grid gap-1">{L('Ứng dụng mục tiêu','Target app')}
                      <select value={agentApp} onChange={e=>setAgentApp(e.target.value)} className="rounded border border-slate-300 px-2 py-1.5 text-sm">
                        <option value="">{L('Tất cả app đã cài','All installed apps')}</option>
                        <option value="com.facebook.orca">Messenger</option>
                        <option value="com.zing.zalo">Zalo</option>
                        <option value="org.telegram.messenger">Telegram</option>
                        <option value="com.whatsapp">WhatsApp</option>
                        <option value="com.mservice.momotransfer">MoMo</option>
                        <option value="com.grabtaxi.passenger">Grab</option>
                        <option value="com.shopee.vn">Shopee</option>
                      </select>
                    </label>
                    <label className="grid gap-1">{L('Số bước cuộn (steps)','Scroll steps')}
                      <input type="number" min={5} max={200} value={agentSteps} onChange={e=>setAgentSteps(Number(e.target.value) || 40)} className="rounded border border-slate-300 px-2.5 py-1.5 text-sm" />
                    </label>
                  </div>
                )}
                {!isIos && acqMode === 'physical' && (
                  <div className="grid gap-2">
                    <label className="grid gap-1">{L('Giao thức Physical','Physical protocol')}
                      <select value={physTool} onChange={e=>setPhysTool(e.target.value)} className="rounded border border-slate-300 px-2 py-1.5 text-sm">
                        <option value="edl">EDL Qualcomm 9008</option>
                        <option value="mtk">MediaTek Preloader / BROM</option>
                        <option value="heimdall">Samsung Download / Heimdall</option>
                        <option value="fastboot">Fastboot</option>
                      </select>
                    </label>
                    {physTool === 'edl' && (
                      <label className="grid gap-1">{L('Đường dẫn Firehose Loader (.mbn/.elf)','Firehose Loader path (.mbn/.elf)')}
                        <input type="text" value={loaderPath} onChange={e=>setLoaderPath(e.target.value)} placeholder="/data/loaders/prog_firehose_ddr.elf" className="rounded border border-slate-300 px-2.5 py-1.5 text-sm" />
                      </label>
                    )}
                  </div>
                )}
              </>
            )
          })()}
          {err && <p role="alert" className="text-red-700">{err}</p>}
          <div className="flex justify-end gap-4">
            <button type="button" disabled={starting} onClick={closeAdd}>{L('Hủy','Cancel')}</button>
            <button className="df-action" disabled={!candidate || starting}>{L('Bắt đầu thu thập','Start acquisition')}</button>
          </div>
        </form>
      </dialog>
      {modal && <dialog ref={moHop} className="hop" aria-label={L('Đối tượng', 'Subject')} onCancel={e => { e.preventDefault(); if (!busy) setModal(null) }}>
        <form onSubmit={submitModal}>
          <h2>{modal.mode === 'create' ? L('Thêm đối tượng', 'Add subject') : L('Sửa đối tượng', 'Edit subject')}</h2>
          <label>{L('Tên hoặc biệt danh (bắt buộc)', 'Name or alias (required)')}<input autoFocus value={fName} onChange={e => setFName(e.target.value)} /></label>
          <div className="hai">
            <label>{L('Vai trò', 'Role')}<select value={fRole} onChange={e => setFRole(e.target.value as SubjectRole)}>{(Object.keys(ROLE_META) as SubjectRole[]).map(r => <option key={r} value={r}>{ROLE_META[r][lang === 'vi' ? 'vi' : 'en']}</option>)}</select></label>
            <label>{L('Ngày sinh', 'Date of birth')}<input type="date" value={fDob} onChange={e => setFDob(e.target.value)} /></label>
            <label>{L('Số CCCD / hộ chiếu', 'ID / passport no.')}<input value={fIdNo} onChange={e => setFIdNo(e.target.value)} /></label>
            <label>{L('Số điện thoại', 'Phone')}<input type="tel" value={fPhone} onChange={e => setFPhone(e.target.value)} placeholder={L('Nhiều số cách nhau dấu phẩy', 'Comma-separated')} /></label>
          </div>
          <label>{L('Ghi chú', 'Note')}<textarea rows={2} value={fNote} onChange={e => setFNote(e.target.value)} /></label>
          {formErr && <p role="alert" style={{ color: 'var(--loi)' }}>{formErr}</p>}
          <footer><button type="button" className="nut" disabled={busy} onClick={() => setModal(null)}>{L('Hủy', 'Cancel')}</button><button className="nut chinh" disabled={busy}>{busy ? L('Đang lưu…', 'Saving…') : L('Lưu', 'Save')}</button></footer>
        </form>
      </dialog>}
      {delTarget && <Hoi ten={L('Xóa đối tượng', 'Delete subject')} nut={L('Xóa', 'Delete')} xoa ban={delBusy} onOk={() => void confirmDelete()} onHuy={() => setDelTarget(null)}>{L(`Xóa đối tượng "${delTarget.name}"? Thiết bị của người này sẽ chuyển về "Chưa gán chủ".`, `Delete "${delTarget.name}"? Their devices will become unassigned.`)}</Hoi>}
      {devDel && <Hoi ten={L('Xóa thiết bị', 'Delete device')} nut={L('Xóa', 'Delete')} xoa ban={devBusy} onOk={() => void confirmDevDelete()} onHuy={() => setDevDel(null)}>{L(`Xóa thiết bị "${devDel}" và toàn bộ dữ liệu đã trích xuất?`, `Delete device "${devDel}" and all extracted data?`)}</Hoi>}
    </CaseShell>
  )
}
