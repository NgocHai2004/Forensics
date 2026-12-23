import { EvidenceInspector } from './EvidenceInspector'
import { Database, Binary, MessageCircleMore, FileJson, ListFilter } from 'lucide-react'
import { Clock3, Camera, CalendarDays, PanelRightClose, PanelRightOpen } from 'lucide-react'
import { hint } from '../components/hint'
import {
  ListChecks,
  ShieldCheck,
  History,
  Files,
  Contact,
  Phone,
  MessagesSquare,
  UserRound,
  MapPin,
  Image,
  Headphones,
  Film,
  FileText,
  Box,
  CalendarClock,
  Copy,
  ScanText,
  ArchiveRestore,
  Star,
  ScanFace,
  Sparkles,
  Network,
  RefreshCw,
  FilterX,
  Save,
  FileInput,
  Handshake,
  Download,
  FileSpreadsheet,
  FileType,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Folders,
  Smartphone,
  Info,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
const icons: Record<string, LucideIcon> = {
  databases: Database,
  communications: MessageCircleMore,
  tasks: ListChecks,
  verify: ShieldCheck,
  history: History,
  all: Files,
  contacts: Contact,
  calls: Phone,
  chat: MessagesSquare,
  accounts: UserRound,
  gps: MapPin,
  image: Image,
  audio: Headphones,
  video: Film,
  document: FileText,
  other: Box,
  timeline: CalendarClock,
  analysis: Sparkles,
  duplicates: Copy,
  ocr: ScanText,
  deleted: ArchiveRestore,
  marked: Star,
}
function Glyph({ id }: { id: string }) {
  const Icon = icons[id]
  return <Icon size={17} />
}
import { Fragment, useEffect, useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import { CaseShell } from '../components/CaseRail'
import { DeviceThumb } from '../components/DeviceThumb'
import { api, fmtSize } from '../api'
import type { PackageItem } from '../api'
import { useI18n } from '../i18n'
import './review.css'

type Row = Record<string, any>
type Summary = { groups: Row[]; devices: Row[]; sources: Row[]; events: Row[]; tasks: Row[]; sync: Row[] }
const types: Record<string, string> = {
  contacts: 'Danh bạ',
  calls: 'Cuộc gọi',
  chat: 'Tin nhắn',
  accounts: 'Tài khoản',
  gps: 'Vị trí',
  image: 'Hình ảnh',
  audio: 'Âm thanh',
  video: 'Video',
  document: 'Tài liệu',
  other: 'Khác',
}
const modes: Record<string, string> = {
  databases: 'Cơ sở dữ liệu',
  communications: 'Liên lạc',
  all: 'Tất cả',
  timeline: 'Dòng thời gian',
  analysis: 'Phân tích tự động',
  duplicates: 'Tệp trùng SHA-256',
  ocr: 'Có chữ OCR',
  deleted: 'Phục hồi dữ liệu',
  marked: 'Đã chọn báo cáo',
  tasks: 'Nguồn & tác vụ',
  verify: 'Toàn vẹn',
  history: 'Bàn giao & nhật ký',
}
const methods: Record<string, string> = {
  carve: 'Ảnh RAW · tìm JPEG/PNG theo chữ ký',
  file: 'Một tệp',
  archive: 'Gói TAR / ZIP, bản sao lưu dạng nén',
  folder: 'Thư mục / bản sao lưu',
  allocated: 'Ảnh RAW · tệp hiện hữu',
  deleted: 'Ảnh RAW · phục hồi tệp đã xóa',
}
const states: Record<string, string> = {
  running: 'Đang xử lý',
  done: 'Hoàn tất',
  partial: 'Chưa đầy đủ',
  error: 'Lỗi',
  verified: 'Đã xác minh',
  corrupt: 'Sai lệch',
  pending: 'Chờ xử lý',
}
function uploadFormWithProgress(
  url: string,
  fd: FormData,
  onProgress: (loaded: number, total: number) => void,
): Promise<Row> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', url)
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) onProgress(ev.loaded, ev.total)
    }
    xhr.onload = () => {
      try {
        const j = JSON.parse(xhr.responseText || '{}')
        if (xhr.status >= 200 && xhr.status < 300) resolve(j)
        else reject(Error(typeof j.detail === 'string' ? j.detail : `HTTP ${xhr.status}`))
      } catch {
        reject(Error(`HTTP ${xhr.status}`))
      }
    }
    xhr.onerror = () => reject(Error('Lỗi kết nối khi tải lên'))
    xhr.send(fd)
  })
}
async function call(url: string, method = 'GET', data?: object) {
  const r = await fetch(url, {
    method,
    headers: data && !(data instanceof FormData) ? { 'Content-Type': 'application/json' } : {},
    body: data instanceof FormData ? data : JSON.stringify(data),
  })
  const j = await r.json()
  if (!r.ok) throw Error(typeof j.detail === 'string' ? j.detail : 'Không thực hiện được yêu cầu')
  return j
}
function Details({ row, base, reload }: { row: Row; base: string; reload: () => void }) {
  const lines = String(row.content || '')
    .replace(/^\[Nguồn: [^\]]+\] */, '')
    .split('\n')
    .filter((line) => line.includes(' | '))
    .map((line) => line.split(' | '))
  const [note, setNote] = useState(row.note || ''),
    [tag, setTag] = useState(row.tag || ''),
    [star, setStar] = useState(!!row.starred)
  const [msg, setMsg] = useState('')
  const [inspect, setInspect] = useState(false)
  const url = '/file/' + row.id
  async function save() {
    try {
      await call(base.replace('ACTION', 'marks/' + row.id), 'PUT', {
        note,
        tag,
        starred: star,
        sha256: row.sha256,
      })
      setMsg('Đã lưu')
      reload()
    } catch (e) {
      setMsg(String(e))
    }
  }
  return (
    <aside className="rv-detail">
      <button
        className="rv-star"
        {...hint(star ? 'Bỏ chọn báo cáo' : 'Chọn tệp cho báo cáo')}
        aria-pressed={star}
        onClick={async () => {
          const next = !star
          setStar(next)
          try {
            await call(base.replace('ACTION', 'marks/' + row.id), 'PUT', { note, tag, starred: next, sha256: row.sha256 })
            reload()
          } catch (error) {
            setStar(!next)
            setMsg(String(error))
          }
        }}
      >
        <Star size={17} fill={star ? 'currentColor' : 'none'} />
      </button>{' '}
      <button {...hint('Xem HEX và bảng SQLite')} onClick={() => setInspect(true)}>
        <Binary size={17} />
      </button>
      {inspect && (
        <EvidenceInspector
          url={base.replace('ACTION', 'inspect/' + row.id)}
          name={row.name}
          close={() => setInspect(false)}
        />
      )}
      <a href={url} target="_blank" rel="noreferrer">
        #{row.id} · {row.name} ↗
      </a>
      {row.kind === 'image' && <img src={'/thumb/' + row.id} alt={row.name} />}
      {row.kind === 'video' && <video controls src={url} />}
      {row.kind === 'audio' && <audio controls src={url} />}
      {row.method === 'carve' && (
        <p>
          Ảnh tìm theo chữ ký · vị trí byte 0x{row.name.split('_')[1]?.split('.')[0]} · chưa xác định trạng
          thái xóa
        </p>
      )}
      {row.body && <div className="rv-message"><strong>{String(row.body).split(' | ')[1] || 'Sự kiện'}</strong><p>{String(row.body).split(' | ').slice(3).join(' | ') || row.body}</p><small>{row.dt || row.taken_at || row.mtime} · {row.path}</small></div>}
      {lines.length > 1 &&
        !/^\d{4}-/.test(lines[0][0]) &&
        ['calls', 'contacts', 'chat', 'accounts', 'gps'].includes(row.category) && (
          <details>
            <summary>Bản ghi trong trích đoạn</summary>
            {lines.slice(1).map((line, i) => (
              <article key={i}>
                {line.map((v, j) => (
                  <div key={j}>
                    <small>{lines[0][j]}</small>
                    {v}
                  </div>
                ))}
              </article>
            ))}
          </details>
        )}
      <details open>
        <summary>Thông tin nguồn</summary>
        <dl>
          {Object.entries({
            'Thiết bị': row.device,
            'Ứng dụng': row.app,
            'Nguồn nhập': row.origin,
            'Phương thức': row.method === 'derived' ? 'Bản ghi phân tích' : methods[row.method],
            'Tiếp nhận': row.actor,
            'Ngày nhập': row.started,
            'Đường dẫn': row.path,
            'Kích thước': fmtSize(row.size),
            'Ghi nhận': row.taken_at,
            'Sửa đổi': row.mtime,
            'Lập chỉ mục': row.indexed_at,
            'SHA-256': row.sha256,
            'SHA-256 nguồn': row.source_hash,
          }).map(([k, v]) =>
            v ? (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{String(v)}</dd>
              </div>
            ) : null,
          )}
        </dl>
      </details>
      <input value={tag} maxLength={100} placeholder="Nhãn" onChange={(e) => setTag(e.target.value)} />
      <textarea
        placeholder="Ghi chú"
        maxLength={4000}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <button className="primary rv-save" onClick={save} {...hint('Lưu ghi chú và lựa chọn')}>
        <Save size={17} />
      </button>{' '}
      {msg}
      {row.content && !row.body && (
        <>
          <h4>Trích đoạn</h4>
          <pre>{row.content}</pre>
        </>
      )}
      {(row.ocr || row.caption) && (
        <>
          <h4>Kết quả AI · cần đối chiếu</h4>
          <pre>
            {row.caption}
            {'\n'}
            {row.ocr}
          </pre>
        </>
      )}
    </aside>
  )
}
function Intake({
  devices,
  base,
  reload,
  recovery = false,
}: {
  recovery?: boolean
  devices: Row[]
  base: string
  reload: () => void
}) {
  const [method, setMethod] = useState(recovery ? 'carve' : 'archive'),
    [local, setLocal] = useState(true),
    [busy, setBusy] = useState(false),
    [msg, setMsg] = useState(''),
    [devChoice, setDevChoice] = useState(''),
    [newDevName, setNewDevName] = useState(''),
    [upProg, setUpProg] = useState<{ loaded: number; total: number } | null>(null)
  const raw = ['allocated', 'deleted', 'carve'].includes(method)
  const upload = local && method !== 'folder'
  const caseName = new URL(base, location.origin).searchParams.get('case') || ''
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault()
        const form = e.currentTarget,
          fd = new FormData(form)
        let targetDev = devChoice
        setBusy(true)
        setUpProg(null)
        setMsg('Đang chuẩn bị…')
        try {
          if (targetDev === '__new__') {
            targetDev = newDevName.trim()
            if (!targetDev) throw Error('Nhập tên thiết bị mới')
            await api.createDevice(caseName, targetDev, 'phone')
          }
          const params = {
            device: targetDev,
            method,
            expected: String(fd.get('expected') || '').trim(),
            offset: String(fd.get('offset') || 0),
            md5: String(fd.has('md5')),
          }
          const res = upload
            ? await uploadFormWithProgress(
                base.replace('ACTION', 'upload') + '&' + new URLSearchParams(params),
                fd,
                (loaded, total) => {
                  setUpProg({ loaded, total })
                  const pct = total ? Math.round((loaded * 100) / total) : 0
                  setMsg(`Đang tải image lên: ${pct}% (${fmtSize(loaded)} / ${fmtSize(total)})`)
                },
              )
            : await call(base.replace('ACTION', 'sources'), 'POST', { ...params, path: fd.get('path') })
          setMsg('Đã tiếp nhận nguồn #' + res.id)
          setUpProg(null)
          reload()
        } catch (err) {
          setMsg(String(err))
        } finally {
          setBusy(false)
        }
      }}
    >
      <h3>Nhập chứng cứ / Load Image thiết bị</h3>
      <fieldset>
        <legend>1 · Thiết bị</legend>
        <select name="device" required value={devChoice} onChange={(e) => setDevChoice(e.target.value)}>
          <option value="">Chọn thiết bị</option>
          {devices.map((d) => (
            <option key={d.name} value={d.name}>{d.name}</option>
          ))}
          <option value="__new__">+ Tạo thiết bị mới ngay…</option>
        </select>
        {devChoice === '__new__' && (
          <input
            required
            placeholder="Tên thiết bị mới (vd: iPhone_Nghi_Can_2)"
            value={newDevName}
            onChange={(e) => setNewDevName(e.target.value)}
          />
        )}
      </fieldset>
      <fieldset>
        <legend>2 · Nguồn</legend>
        <select value={method} onChange={(e) => setMethod(e.target.value)}>
          {Object.entries(methods)
            .filter(([k]) => !recovery || ['deleted', 'carve'].includes(k))
            .map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
        </select>
        {method !== 'folder' && (
          <label>
            <input type="checkbox" checked={local} onChange={(e) => setLocal(e.target.checked)} /> Tải từ máy
            này
          </label>
        )}
        {upload ? (
          <input required type="file" name="file" />
        ) : (
          <input required name="path" placeholder="Đường dẫn tương đối trong /evidence/case" />
        )}
        {raw && (
          <label>
            Sector bắt đầu (0 nếu là phân vùng) <input type="number" min="0" name="offset" defaultValue="0" />
          </label>
        )}
        <p>
          {method === 'carve'
            ? 'RAW đã giải mã · sector 512 B · ảnh liền mạch ≤ 32 MiB, tối đa 10.000 ảnh. '
            : raw
              ? 'Chỉ ảnh RAW đã giải mã. Phục hồi dựa trên metadata còn lại. '
              : ''}
          Hỗ trợ tải image trực tiếp từ trình duyệt tới 64 GB (hoặc đọc từ /evidence/case trên máy chủ).
        </p>
      </fieldset>
      <fieldset>
        <legend>3 · Đối chiếu</legend>
        {method === 'folder' && <p>Với thư mục, mã băm tính trên danh sách đường dẫn và SHA-256 từng tệp.</p>}
        <input name="expected" pattern="[a-fA-F0-9]{64}" placeholder="SHA-256 tham chiếu (tùy chọn)" />
        <label>
          <input type="checkbox" name="md5" /> Tính thêm MD5
        </label>
        <button disabled={busy} className="primary" {...hint('Nhập và phân tích')}>
          <FileInput size={17} />
        </button>{' '}
        {upProg && upProg.total > 0 && (
          <div>
            <progress value={upProg.loaded} max={upProg.total} />{' '}
            <span>{Math.round((upProg.loaded * 100) / upProg.total)}%</span>
          </div>
        )}
        {msg}
      </fieldset>
    </form>
  )
}
export default function Review() {
  const { name = '' } = useParams(),
    { theme } = useI18n()
  const base = '/api/review/ACTION?case=' + encodeURIComponent(name),
    link = '/cases/' + encodeURIComponent(name)
  const [summary, setSummary] = useState<Summary>({
    groups: [],
    devices: [],
    sources: [],
    tasks: [],
    events: [],
    sync: [],
  })
  const [packs, setPacks] = useState<PackageItem[]>([]),
    [err, setErr] = useState(''),
    [busy, setBusy] = useState(false)
  const [mode, setMode] = useState('all'),
    [category, setCategory] = useState(''),
    [app, setApp] = useState(''),
    [device, setDevice] = useState('')
  const [peer, setPeer] = useState('')
  const [q, setQ] = useState(''),
    [start, setStart] = useState(''),
    [end, setEnd] = useState(''),
    [page, setPage] = useState(1)
  const [plugins, setPlugins] = useState<Row[]>([])
  useEffect(() => {
    call(base.replace('ACTION', 'parsers'))
      .then(setPlugins)
      .catch((e) => setErr(String(e)))
  }, [base])
  const [expanded, setExpanded] = useState(true)
  const [treeOpen, setTreeOpen] = useState(true)
  const [treeExp, setTreeExp] = useState<Record<string, boolean>>({ sources: true, devices: true })
  const toggleExp = (k: string) => setTreeExp((prev) => ({ ...prev, [k]: !prev[k] }))
  const isChecked = (cur: string, val: string) =>
    cur === '' ? true : cur === '__none__' ? false : cur.split(',').includes(val)
  const toggleMulti = (cur: string, val: string, allVals: string[]) => {
    const set = new Set(cur === '' ? allVals : cur === '__none__' ? [] : cur.split(',').filter(Boolean))
    if (set.has(val)) set.delete(val)
    else set.add(val)
    if (set.size === 0) return '__none__'
    if (allVals.length > 0 && allVals.every((v) => set.has(v))) return ''
    return Array.from(set).join(',')
  }
  const fmtCount = (n: number) => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
  const catColor = (k: string) =>
    ({
      contacts: '#0284c7',
      calls: '#16a34a',
      chat: '#0ea5e9',
      accounts: '#6366f1',
      gps: '#e11d48',
      image: '#d97706',
      audio: '#8b5cf6',
      video: '#dc2626',
      document: '#2563eb',
      other: '#64748b',
    }[k] || '#64748b')
  const appColor = (a: string) => {
    const l = a.toLowerCase()
    if (l.includes('whatsapp')) return '#22c55e'
    if (l.includes('messenger') || l.includes('facebook')) return '#0084ff'
    if (l.includes('teams')) return '#6366f1'
    if (l.includes('zalo') || l.includes('telegram')) return '#0ea5e9'
    if (l.includes('call') || l.includes('phone') || l.includes('event')) return '#16a34a'
    return '#0284c7'
  }
  const [origin, setOrigin] = useState<'' | 'extracted' | 'recovered'>('')
  const [items, setItems] = useState<Row[]>([]),
    [total, setTotal] = useState(0),
    [idx, setIdx] = useState(0),
    [version, setVersion] = useState(0)
  const reload = () => setVersion((v) => v + 1)
  const jRunning = summary.sources.some((s) => s.state === 'running')
  const [analysisData, setAnalysisData] = useState<{ categories: Row[]; phones: Row[]; urls: Row[] } | null>(null)
  const [analysisBusy, setAnalysisBusy] = useState(false)
  const [analysisCat, setAnalysisCat] = useState<string>('id_cards')
  const panel = ['tasks', 'verify', 'history', 'analysis'].includes(mode)
  useEffect(() => {
    if (mode !== 'analysis') return
    let alive = true
    setAnalysisBusy(true)
    call(base.replace('ACTION', 'analysis') + '&' + new URLSearchParams({ device }))
      .then((j) => {
        if (alive) {
          setAnalysisData(j)
          const firstNonEmpty = (j?.categories || []).find((c: Row) => c.count > 0)
          if (firstNonEmpty) setAnalysisCat(firstNonEmpty.key)
        }
      })
      .catch((e) => { if (alive) setErr(String(e)) })
      .finally(() => { if (alive) setAnalysisBusy(false) })
    return () => { alive = false }
  }, [base, mode, device, version])
  useEffect(() => {
    let alive = true
    Promise.all([call(base.replace('ACTION', 'summary')), api.images(name)])
      .then(([j, p]) => {
        if (alive) {
          setSummary(j)
          setPacks(p)
        }
      })
      .catch((e) => {
        if (alive) setErr(String(e))
      })
    const timer = mode === 'tasks' || (mode === 'deleted' && jRunning) ? setTimeout(reload, 5000) : 0
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [base, name, mode, version, jRunning])
  useEffect(() => {
    if (panel) return
    let alive = true
    setBusy(true)
    const timer = setTimeout(
      () =>
        call(
          base.replace('ACTION', ['timeline', 'communications'].includes(mode) ? 'timeline' : 'files') +
            '&' +
            new URLSearchParams({ mode, peer, q, app, device, start, end, category, origin, page: String(page) }),
        )
          .then((j) => {
            if (alive) {
              setItems(j.items)
              setTotal(j.total)
              setIdx((i) => (i < j.items.length ? i : 0))
            }
          })
          .catch((e) => {
            if (alive) {
              setItems([])
              setErr(String(e))
            }
          })
          .finally(() => {
            if (alive) setBusy(false)
          }),
      250,
    )
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [base, mode, peer, q, app, device, start, end, category, origin, page, version, panel])
  function reset() {
    setPage(1)
    setIdx(0)
    setErr('')
  }
  function show(m: string, c = '') {
    reset()
    setPeer('')
    setMode(m)
    setCategory(c)
    setApp('')
  }
  const { groups, devices, sources, events, tasks, sync } = summary
  const sum = (key: string, c = '') =>
    groups.reduce((n, g) => n + (!c || c === g.category ? Number(g[key]) : 0), 0)
  const row = items[idx]
  function contact(f: Row) {
    const parts = String(f.body).split(' | ')
    return (
      (f.category === 'calls' || f.name.startsWith('tin_nhan_sms') ? parts[1] : parts[2]) ||
      parts[1] ||
      f.name
    )
  }
  function communicationText(f: Row) {
    const parts = String(f.body).split(' | ')
    return (
      (f.category === 'calls' || f.name.startsWith('tin_nhan_sms') ? parts[2] : parts[1]) +
      ' · ' +
      parts.slice(3).join(' | ')
    )
  }
  const apps = Array.from(new Set(groups.map((g) => g.app).filter(Boolean))).sort()
  return (
    <CaseShell
      caseName={name}
      active="review"
      status={
        <span>
          {sum('total')} tệp · {fmtSize(sum('bytes'))} · Chờ AI {sum('pending')} ·{' '}
          {packs.filter((p) => p.status === 'verified').length}/{packs.length} gói đã xác minh
        </span>
      }
    >
      <div className={'rv ' + (theme === 'dark' ? 'night' : '')}>

        {treeOpen && (() => {
          const allCats = Object.keys(types).filter((k) => sum('total', k) > 0)
          const allDevs = devices.map((d) => d.name)
          const hasFilter = Boolean(device || category || app)
          const allAppsChecked = app === ''
          const allDevsChecked = device === ''
          return (
            <aside className="rv-tree" aria-label="Bộ lọc chứng cứ">
              <div className="rv-tree-head">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <ListFilter size={14} /> Bộ lọc
                </span>
                {hasFilter && (
                  <button
                    type="button"
                    onClick={() => {
                      reset()
                      setDevice('')
                      setCategory('')
                      setApp('')
                    }}
                    {...hint('Xóa tất cả bộ lọc')}
                  >
                    <FilterX size={12} /> Bỏ lọc
                  </button>
                )}
              </div>
              <div className="rv-tree-body">
                {allCats.map((key) => {
                  const cnt = sum('total', key)
                  const catApps = Array.from(
                    new Set(groups.filter((g) => g.category === key && g.app).map((g) => String(g.app))),
                  ).sort()
                  const isOpen = Boolean(treeExp['cat:' + key])
                  const checked = isChecked(category, key)
                  const CatIcon = icons[key] || Files
                  return (
                    <div key={key}>
                      <div className={'rv-tree-row' + (category === key ? ' on' : '')}>
                        <input
                          type="checkbox"
                          checked={checked}
                          aria-label={types[key]}
                          onChange={() => {
                            reset()
                            setCategory(toggleMulti(category, key, allCats))
                            if (panel) setMode('all')
                          }}
                        />
                        {catApps.length > 0 ? (
                          <button
                            type="button"
                            className="rv-tree-chev"
                            onClick={() => toggleExp('cat:' + key)}
                            aria-label={isOpen ? 'Thu gọn' : 'Mở rộng'}
                          >
                            {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                          </button>
                        ) : (
                          <span className="rv-tree-chev" />
                        )}
                        <span className="rv-tree-ico" style={{ color: catColor(key) }}>
                          <CatIcon size={15} />
                        </span>
                        <button
                          type="button"
                          className="rv-tree-lbl parent"
                          onClick={() => {
                            reset()
                            setCategory(category === key ? '' : key)
                            if (panel) setMode('all')
                          }}
                        >
                          {types[key]}
                        </button>
                        <span className="rv-tree-cnt">{fmtCount(cnt)}</span>
                      </div>
                      {catApps.length > 0 && isOpen && (
                        <div className="rv-tree-children">
                          {catApps.map((a) => {
                            const acnt = groups
                              .filter((g) => g.category === key && g.app === a)
                              .reduce((n, g) => n + Number(g.total), 0)
                            return (
                              <div key={a} className={'rv-tree-row' + (app === a && category === key ? ' on' : '')}>
                                <input
                                  type="checkbox"
                                  checked={isChecked(app, a)}
                                  aria-label={a}
                                  onChange={() => {
                                    reset()
                                    setApp(toggleMulti(app, a, apps))
                                    if (panel) setMode('all')
                                  }}
                                />
                                <span className="rv-tree-chev" />
                                <span className="rv-tree-ico" style={{ color: appColor(a) }}>
                                  <MessageCircleMore size={14} />
                                </span>
                                <button
                                  type="button"
                                  className="rv-tree-lbl"
                                  onClick={() => {
                                    reset()
                                    setCategory(key)
                                    setApp(app === a ? '' : a)
                                    if (panel) setMode('all')
                                  }}
                                >
                                  {a}
                                </button>
                                <span className="rv-tree-cnt">{fmtCount(acnt)}</span>
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                })}

                {apps.length > 0 && (
                  <div>
                    <div className="rv-tree-row">
                      <input
                        type="checkbox"
                        checked={allAppsChecked}
                        aria-label="Nguồn dữ liệu"
                        onChange={() => {
                          reset()
                          setApp(allAppsChecked ? '__none__' : '')
                          if (panel) setMode('all')
                        }}
                      />
                      <button
                        type="button"
                        className="rv-tree-chev"
                        onClick={() => toggleExp('sources')}
                        aria-label={treeExp.sources ? 'Thu gọn' : 'Mở rộng'}
                      >
                        {treeExp.sources ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      </button>
                      <span className="rv-tree-ico" style={{ color: '#d97706' }}>
                        <Folders size={15} />
                      </span>
                      <button
                        type="button"
                        className="rv-tree-lbl parent"
                        onClick={() => toggleExp('sources')}
                      >
                        Nguồn dữ liệu
                      </button>
                      <span className="rv-tree-cnt">{fmtCount(apps.length)}</span>
                    </div>
                    {treeExp.sources && (
                      <div className="rv-tree-children">
                        {apps.map((a) => {
                          const acnt = groups
                            .filter((g) => g.app === a)
                            .reduce((n, g) => n + Number(g.total), 0)
                          return (
                            <div key={a} className={'rv-tree-row' + (app === a ? ' on' : '')}>
                              <input
                                type="checkbox"
                                checked={isChecked(app, a)}
                                aria-label={a}
                                onChange={() => {
                                  reset()
                                  setApp(toggleMulti(app, a, apps))
                                  if (panel) setMode('all')
                                }}
                              />
                              <span className="rv-tree-chev" />
                              <span className="rv-tree-ico" style={{ color: appColor(a) }}>
                                <MessageCircleMore size={15} />
                              </span>
                              <button
                                type="button"
                                className="rv-tree-lbl"
                                onClick={() => {
                                  reset()
                                  setApp(app === a ? '' : a)
                                  if (panel) setMode('all')
                                }}
                              >
                                {a}
                              </button>
                              <span className="rv-tree-cnt">{fmtCount(acnt)}</span>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}

                {devices.length > 0 && (
                  <div>
                    <div className="rv-tree-row">
                      <input
                        type="checkbox"
                        checked={allDevsChecked}
                        aria-label="Thiết bị"
                        onChange={() => {
                          reset()
                          setDevice(allDevsChecked ? '__none__' : '')
                          if (panel) setMode('all')
                        }}
                      />
                      <button
                        type="button"
                        className="rv-tree-chev"
                        onClick={() => toggleExp('devices')}
                        aria-label={treeExp.devices ? 'Thu gọn' : 'Mở rộng'}
                      >
                        {treeExp.devices ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      </button>
                      <span className="rv-tree-ico" style={{ color: '#0284c7' }}>
                        <Smartphone size={15} />
                      </span>
                      <button
                        type="button"
                        className="rv-tree-lbl parent"
                        onClick={() => toggleExp('devices')}
                      >
                        Thiết bị
                      </button>
                      <span className="rv-tree-cnt">{fmtCount(devices.length)}</span>
                    </div>
                    {treeExp.devices && (
                      <div className="rv-tree-children">
                        {devices.map((d) => {
                          const dcnt = groups
                            .filter((g) => g.device === d.name)
                            .reduce((n, g) => n + Number(g.total), 0)
                          const dOpen = Boolean(treeExp['dev:' + d.name])
                          return (
                            <div key={d.name}>
                              <div className={'rv-tree-row' + (device === d.name ? ' on' : '')}>
                                <input
                                  type="checkbox"
                                  checked={isChecked(device, d.name)}
                                  aria-label={d.name}
                                  onChange={() => {
                                    reset()
                                    setDevice(toggleMulti(device, d.name, allDevs))
                                    if (panel) setMode('all')
                                  }}
                                />
                                <button
                                  type="button"
                                  className="rv-tree-chev"
                                  onClick={() => toggleExp('dev:' + d.name)}
                                  aria-label={dOpen ? 'Thu gọn' : 'Mở rộng'}
                                >
                                  {dOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                                </button>
                                <span className="rv-tree-ico" style={{ color: '#0284c7' }}>
                                  <DeviceThumb name={d.name} serial={d.serial} type={d.type} className="h-4 w-4" />
                                </span>
                                <button
                                  type="button"
                                  className="rv-tree-lbl"
                                  onClick={() => {
                                    reset()
                                    setDevice(device === d.name ? '' : d.name)
                                    setCategory('')
                                    if (panel) setMode('all')
                                  }}
                                >
                                  {d.name}
                                </button>
                                <span className="rv-tree-cnt">{fmtCount(dcnt)}</span>
                              </div>
                              {dOpen && (
                                <div className="rv-tree-children">
                                  {Object.entries(types)
                                    .filter(([key]) =>
                                      groups.some((g) => g.device === d.name && g.category === key && Number(g.total) > 0),
                                    )
                                    .map(([key, label]) => {
                                      const ccnt = groups
                                        .filter((g) => g.device === d.name && g.category === key)
                                        .reduce((n, g) => n + Number(g.total), 0)
                                      const CatIcon = icons[key] || Files
                                      return (
                                        <div
                                          key={key}
                                          className={'rv-tree-row' + (device === d.name && category === key ? ' on' : '')}
                                        >
                                          <input
                                            type="checkbox"
                                            checked={isChecked(device, d.name) && isChecked(category, key)}
                                            aria-label={label}
                                            onChange={() => {
                                              reset()
                                              setDevice(toggleMulti(device, d.name, allDevs))
                                              setCategory(toggleMulti(category, key, allCats))
                                              if (panel) setMode('all')
                                            }}
                                          />
                                          <span className="rv-tree-chev" />
                                          <span className="rv-tree-ico" style={{ color: catColor(key) }}>
                                            <CatIcon size={14} />
                                          </span>
                                          <button
                                            type="button"
                                            className="rv-tree-lbl"
                                            onClick={() => {
                                              reset()
                                              setDevice(d.name)
                                              setCategory(key)
                                              if (panel) setMode('all')
                                            }}
                                          >
                                            {label}
                                          </button>
                                          <span className="rv-tree-cnt">{fmtCount(ccnt)}</span>
                                        </div>
                                      )
                                    })}
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}
                <div>
                  <div className="rv-tree-row">
                    <span className="rv-tree-chev" style={{ width: 14 }} />
                    <button
                      type="button"
                      className="rv-tree-chev"
                      onClick={() => toggleExp('modes')}
                      aria-label={treeExp.modes ? 'Thu gọn' : 'Mở rộng'}
                    >
                      {treeExp.modes ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    </button>
                    <span className="rv-tree-ico" style={{ color: '#0369a1' }}>
                      <ListChecks size={15} />
                    </span>
                    <button
                      type="button"
                      className="rv-tree-lbl parent"
                      onClick={() => toggleExp('modes')}
                    >
                      Công cụ điều tra
                    </button>
                  </div>
                  {treeExp.modes && (
                    <div className="rv-tree-children">
                      {(['all', 'communications', 'databases', 'timeline', 'analysis', 'duplicates', 'deleted', 'ocr', 'marked', 'tasks', 'verify', 'history'] as const).map((k) => {
                        const MIcon = icons[k] || Files
                        const mcnt =
                          k === 'all' ? sum('total')
                          : k === 'marked' ? sum('marked')
                          : k === 'deleted' ? sum('recovered')
                          : k === 'ocr' ? sum('ocr')
                          : k === 'verify' ? packs.filter((p) => p.status === 'verified').length
                          : null
                        return (
                          <div key={k} className={'rv-tree-row' + (mode === k && !category ? ' on' : '')}>
                            <span className="rv-tree-chev" style={{ width: 14 }} />
                            <span className="rv-tree-chev" />
                            <span className="rv-tree-ico" style={{ color: mode === k ? '#0284c7' : '#64748b' }}>
                              <MIcon size={14} />
                            </span>
                            <button
                              type="button"
                              className="rv-tree-lbl"
                              onClick={() => show(k)}
                            >
                              {modes[k]}
                            </button>
                            {mcnt !== null && <span className="rv-tree-cnt">{fmtCount(mcnt)}</span>}
                          </div>
                        )
                      })}
                      <Link to={link + '/faces'} className="rv-tree-row" style={{ textDecoration: 'none', color: 'inherit' }}>
                        <span className="rv-tree-chev" style={{ width: 14 }} />
                        <span className="rv-tree-chev" />
                        <span className="rv-tree-ico" style={{ color: '#0284c7' }}>
                          <ScanFace size={14} />
                        </span>
                        <span className="rv-tree-lbl">Khuôn mặt · CDS</span>
                      </Link>
                      <Link to={link + '/entities'} className="rv-tree-row" style={{ textDecoration: 'none', color: 'inherit' }}>
                        <span className="rv-tree-chev" style={{ width: 14 }} />
                        <span className="rv-tree-chev" />
                        <span className="rv-tree-ico" style={{ color: '#6366f1' }}>
                          <Network size={14} />
                        </span>
                        <span className="rv-tree-lbl">Thực thể · CDS</span>
                      </Link>
                    </div>
                  )}
                </div>
              </div>
            </aside>
          )
        })()}
        <section>
          <header>
            <button {...hint(treeOpen ? 'Ẩn cây chứng cứ' : 'Hiện cây chứng cứ')} onClick={() => setTreeOpen(!treeOpen)}><Files size={17}/></button>
            <h2>{mode === 'all' && category ? types[category] : modes[mode]}</h2>
            {mode === 'analysis' && (
            <div className="rv-analysis">
              <div className="rv-analysis-hdr">
                <strong>Phân tích tự động (Image Analyzer &amp; Intelligence)</strong>
                {analysisBusy && <small>Đang quét dữ liệu…</small>}
              </div>
              {analysisData && (
                <>
                  <div className="rv-analysis-grid">
                    {analysisData.categories.map((cat) => (
                      <button
                        key={cat.key}
                        type="button"
                        className={'rv-analysis-card' + (analysisCat === cat.key ? ' on' : '')}
                        onClick={() => {
                          setAnalysisCat(cat.key)
                          if (cat.items?.length) {
                            setItems(cat.items)
                            setIdx(0)
                          }
                        }}
                      >
                        <span>{cat.label}</span>
                        <b>{fmtCount(cat.count)}</b>
                      </button>
                    ))}
                  </div>

                  {(() => {
                    const activeCat = analysisData.categories.find((c) => c.key === analysisCat)
                    if (!activeCat) return null
                    return (
                      <div className="rv-analysis-list">
                        <h4>
                          {activeCat.label} ({fmtCount(activeCat.count)}) — bấm dòng để xem trước
                        </h4>
                        {activeCat.items.length === 0 ? (
                          <p className="rv-empty-sub">Chưa phát hiện tệp nào thuộc nhóm này.</p>
                        ) : (
                          <table>
                            <thead>
                              <tr>
                                <th>Tên tệp</th>
                                <th>Thiết bị</th>
                                <th>Nguồn</th>
                                <th>OCR / Mô tả</th>
                              </tr>
                            </thead>
                            <tbody>
                              {activeCat.items.map((it: Row, i: number) => (
                                <tr
                                  key={it.id}
                                  className={items[idx]?.id === it.id ? 'on' : ''}
                                  onClick={() => {
                                    setItems(activeCat.items)
                                    setIdx(i)
                                  }}
                                >
                                  <td>{it.name}</td>
                                  <td>{it.device}</td>
                                  <td>{it.app || types[it.category] || it.kind}</td>
                                  <td><small className="rv-snippet">{(it.ocr || it.caption || it.content || '').slice(0, 120)}</small></td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </div>
                    )
                  })()}

                  <div className="rv-intel-cols">
                    <div className="rv-intel-box">
                      <h4>Số điện thoại phát hiện ({analysisData.phones.length})</h4>
                      <div className="rv-intel-pills">
                        {analysisData.phones.map((p) => (
                          <button
                            key={p.value}
                            type="button"
                            onClick={() => {
                              setQ(p.value)
                              setMode('all')
                            }}
                          >
                            {p.value} <em>({p.count})</em>
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="rv-intel-box">
                      <h4>Liên kết / URL ({analysisData.urls.length})</h4>
                      <div className="rv-intel-pills">
                        {analysisData.urls.map((u) => (
                          <button
                            key={u.value}
                            type="button"
                            onClick={() => {
                              setQ(u.value)
                              setMode('all')
                            }}
                          >
                            {u.value} <em>({u.count})</em>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
          {!panel && (
              <div className="rv-pages">
                <button
                  disabled={page === 1}
                  onClick={() => {
                    setPage(page - 1)
                    setIdx(0)
                  }}
                  {...hint('Trang trước')}
                >
                  <ChevronLeft size={17} />
                </button>{' '}
                {page} / {Math.max(1, Math.ceil(total / 50))}{' '}
                <button
                  disabled={page * 50 >= total}
                  onClick={() => {
                    setPage(page + 1)
                    setIdx(0)
                  }}
                  {...hint('Trang sau')}
                >
                  <ChevronRight size={17} />
                </button>{' '}
                {busy ? 'Đang tải…' : total.toLocaleString('vi') + ' kết quả'}
              </div>
            )}
            {!panel && (
              <div className="rv-cards">
                <button onClick={() => show('all')} {...hint('Tổng số tệp')}>
                  <Glyph id="all" />
                  <b>{sum('total').toLocaleString('vi')}</b>
                </button>
                <button onClick={() => show('marked')} {...hint('Đã chọn')}>
                  <Glyph id="marked" />
                  <b>{sum('marked')}</b>
                </button>
                <button onClick={() => show('deleted')} {...hint('Phục hồi')}>
                  <Glyph id="deleted" />
                  <b>{sum('recovered')}</b>
                </button>
                <button onClick={() => show('ocr')} {...hint('Có OCR')}>
                  <Glyph id="ocr" />
                  <b>{sum('ocr')}</b>
                </button>
                <button onClick={() => show('verify')} {...hint('Đã xác minh')}>
                  <Glyph id="verify" />
                  <b>
                    {packs.filter((p) => p.status === 'verified').length}/{packs.length}
                  </b>
                </button>
              </div>
            )}
            <button
              onClick={() => {
                setErr('')
                reload()
              }}
              {...hint('Cập nhật')}
            >
              <RefreshCw size={17} />
            </button>
            {!panel && (
              <button
                {...hint(expanded ? 'Thu gọn chi tiết' : 'Mở chi tiết')}
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}
              </button>
            )}
          </header>
          {err && <p role="alert">{err}</p>}
          {mode === 'tasks' && (
            <>
              <Link to={link + '/subjects'} {...hint('Đăng ký thiết bị hoặc thu thập trực tiếp →')}>
                <Smartphone size={17} />
              </Link>
              {devices.map((d) => (
                <article key={d.name}>
                  {d.name} · {d.type} · {d.serial || 'Chưa có số sê-ri'} · {d.note}
                </article>
              ))}
              <Intake devices={devices} base={base} reload={reload} />
              <details>
                <summary>Bộ đọc ứng dụng ({plugins.length})</summary>
                {plugins.map((p) => (
                  <p key={p.key}>
                    {p.label} · v{p.version}
                  </p>
                ))}
              </details>
              <h3>Trung tâm tác vụ</h3>
              {sources.map((s) => (
                <article key={s.id}>
                  <strong>
                    #{s.id} · {s.device} · {s.origin}
                  </strong>{' '}
                  · {methods[s.method]} · {['carve', 'deleted'].includes(s.method) ? 'Nguồn khôi phục' : 'Nguồn trích xuất'}
                  <p>
                    {states[s.state]} · {s.detail}
                  </p>
                  {s.total > 0 && (
                    <div>
                      <progress value={s.done} max={s.total} /> {s.done}/{s.total} tệp
                    </div>
                  )}
                  {s.actor} · {s.started}
                  <details>
                    <summary>SHA-256</summary>
                    {s.sha256 || '…'}
                  </details>
                  {s.md5 && <div>MD5 {s.md5}</div>}
                </article>
              ))}
              {tasks.map((t, i) => (
                <article key={i}>
                  {t.device} · {t.started_at} · {states[t.status] || t.status} · {t.files} tệp ·{' '}
                  {fmtSize(t.bytes)} {t.error}
                </article>
              ))}
              <h3>Đồng bộ máy chủ phân tích</h3>
              {sync.length
                ? sync.map((s, i) => (
                    <p key={i}>
                      {s.device} · {s.status}
                    </p>
                  ))
                : 'Chưa có lịch sử đồng bộ'}
            </>
          )}
          {mode === 'verify' && (
            <>
              {busy && <p>Đang xử lý…</p>}
              {!packs.length && 'Chưa có gói chứng cứ logic.'}
              {packs.map((p) => (
                <article key={p.id}>
                  <strong>{p.name}</strong> · {fmtSize(p.size)} · {p.created_at}
                  <p>{p.sha256}</p>
                  <b data-state={p.status}>{p.status === 'done' ? 'Chưa xác minh' : states[p.status]}</b>{' '}
                  <span className={`inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold mr-1 ${
                    p.image_kind === 'recovered' ? 'bg-amber-100 text-amber-800' :
                    p.image_kind === 'mixed' ? 'bg-indigo-100 text-indigo-800' :
                    'bg-sky-100 text-sky-800'
                  }`}>
                    {p.image_kind === 'recovered' ? 'Image: Khôi phục' : p.image_kind === 'mixed' ? 'Image: Trích xuất + Khôi phục' : 'Image: Trích xuất'}
                  </span>
                  {p.extracted_count != null && (
                    <span className="text-[11px] text-slate-600 mr-1">
                      (Trích xuất: {p.extracted_count} · Khôi phục: {p.recovered_count ?? 0})
                    </span>
                  )}
                  {p.error}
                  <button
                    disabled={busy || p.status === 'running' || p.status === 'error'}
                    onClick={async () => {
                      setBusy(true)
                      try {
                        await api.verifyImage(p.id)
                        reload()
                      } catch (e) {
                        setErr(String(e))
                      } finally {
                        setBusy(false)
                      }
                    }}
                    {...hint('Xác minh toàn gói')}
                  >
                    <ShieldCheck size={17} />
                  </button>
                  <a href={api.imageUrl(p.id)} {...hint('Tải gói')}>
                    <Download size={17} />
                  </a>
                </article>
              ))}
            </>
          )}
          {mode === 'history' && (
            <>
              <form
                onSubmit={async (e) => {
                  e.preventDefault()
                  const f = e.currentTarget
                  try {
                    await call(
                      base.replace('ACTION', 'transfer'),
                      'POST',
                      Object.fromEntries(new FormData(f)),
                    )
                    f.reset()
                    reload()
                  } catch (ex) {
                    setErr(String(ex))
                  }
                }}
              >
                <select name="device" required>
                  <option value="">Thiết bị</option>
                  {devices.map((d) => (
                    <option key={d.name}>{d.name}</option>
                  ))}
                </select>
                <input name="recipient" required placeholder="Người nhận" />
                <input name="reason" required placeholder="Lý do bàn giao" />
                <button className="primary" {...hint('Ghi nhận bàn giao')}>
                  <Handshake size={17} />
                </button>
              </form>
              {events.map((e) => (
                <article key={e.id}>
                  <strong>{e.action}</strong> · {e.actor} · {new Date(e.at).toLocaleString('vi')}
                  <p>{e.detail}</p>
                </article>
              ))}
            </>
          )}
          {!panel && (
            <>
              {mode === 'deleted' && (
                <>
                  <details>
                    <summary>Phục hồi từ ảnh RAW</summary>
                    <Intake recovery devices={devices} base={base} reload={reload} />
                  </details>
                  {sources
                    .filter((s) => ['carve', 'deleted'].includes(s.method))
                    .slice(0, 3)
                    .map((s) => (
                      <p key={s.id}>
                        #{s.id} · {s.origin} · {states[s.state]} · {s.detail}
                      </p>
                    ))}
                </>
              )}
              {mode === 'communications' && peer && (
                <button
                  onClick={() => {
                    reset()
                    setPeer('')
                  }}
                >
                  {peer} ×
                </button>
              )}
              <div className="rv-filter">
                <input
                  type="search"
                  placeholder="Tìm tên, nội dung, số điện thoại…"
                  value={q}
                  onChange={(e) => {
                    reset()
                    setQ(e.target.value)
                  }}
                />
                <select
                  aria-label="Thiết bị"
                  value={device}
                  onChange={(e) => {
                    reset()
                    setDevice(e.target.value)
                  }}
                >
                  <option value="">Mọi thiết bị</option>
                  {Array.from(
                    new Set([...devices.map((d) => d.name), ...groups.map((g) => g.device).filter(Boolean)]),
                  ).map((d) => (
                    <option key={d}>{d}</option>
                  ))}
                </select>
                <select
                  aria-label="Loại chứng cứ"
                  value={category}
                  onChange={(e) => {
                    reset()
                    setCategory(e.target.value)
                  }}
                >
                  <option value="">Mọi loại</option>
                  {Object.entries(types).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Phân loại nguồn"
                  value={origin}
                  onChange={(e) => {
                    reset()
                    setOrigin(e.target.value as '' | 'extracted' | 'recovered')
                  }}
                >
                  <option value="">Trích xuất & Khôi phục</option>
                  <option value="extracted">Chỉ dữ liệu trích xuất</option>
                  <option value="recovered">Chỉ dữ liệu khôi phục</option>
                </select>
                <select
                  aria-label="Ứng dụng"
                  value={app}
                  onChange={(e) => {
                    reset()
                    setApp(e.target.value)
                  }}
                >
                  <option value="">Mọi ứng dụng</option>
                  {apps.map((a) => (
                    <option key={a}>{a}</option>
                  ))}
                </select>
                <input
                  type="date"
                  aria-label="Từ ngày"
                  value={start}
                  onChange={(e) => {
                    reset()
                    setStart(e.target.value)
                  }}
                />
                <input
                  type="date"
                  aria-label="Đến ngày"
                  value={end}
                  onChange={(e) => {
                    reset()
                    setEnd(e.target.value)
                  }}
                />
                <button onClick={() => show(mode)} {...hint('Xóa bộ lọc')}>
                  <FilterX size={17} />
                </button>
              </div>
              {mode === 'marked' && sum('marked') > 0 && (
                <p>
                  <a
                    href={base.replace('ACTION', 'report/jsonl')}
                    {...hint('Tải toàn bộ bản ghi đã chọn · JSONL')}
                  >
                    <FileJson size={17} />
                  </a>{' '}
                  {sum('marked')} tệp ·{' '}
                  {sum('marked') > 1000 ? (
                    <small>Trên 1.000 tệp · dùng JSONL</small>
                  ) : (
                    <>
                      <a href={base.replace('ACTION', 'report/docx')} {...hint('Xuất Word')}>
                        <FileText size={17} />
                      </a>{' '}
                      ·{' '}
                      <a href={base.replace('ACTION', 'report/xlsx')} {...hint('Xuất Excel')}>
                        <FileSpreadsheet size={17} />
                      </a>{' '}
                      ·{' '}
                      <a href={base.replace('ACTION', 'report/pdf')} {...hint('Xuất PDF')}>
                        <FileType size={17} />
                      </a>
                    </>
                  )}
                </p>
              )}
              {mode === 'timeline' && (
                <button type="button" {...hint('Ưu tiên giờ sự kiện, sau đó ngày ghi nhận hoặc sửa tệp')}>
                  <Info size={16} />
                </button>
              )}

              <table>
                <thead>
                  <tr>
                    <th>Thời gian</th>
                    <th>Thiết bị</th>
                    <th>Nguồn</th>
                    <th>{mode === 'communications' ? 'Liên hệ / Nhóm' : 'Chứng cứ'}</th>
                    <th>{mode === 'communications' ? 'Nội dung' : 'Trích đoạn'}</th>
                  </tr>
                </thead>
                <tbody>
                  {!busy &&
                    items.map((f, i) => {
                      const curDt = (f.dt || f.taken_at || f.mtime || '').replace('T', ' ')
                      const curDay = curDt.slice(0, 10) || 'Chưa rõ ngày'
                      const prevDt = i > 0 ? (items[i - 1].dt || items[i - 1].taken_at || items[i - 1].mtime || '').replace('T', ' ') : ''
                      const prevDay = prevDt.slice(0, 10) || 'Chưa rõ ngày'
                      const showDayHdr = mode === 'timeline' && (i === 0 || curDay !== prevDay)
                      return (
                        <Fragment key={i}>
                          {showDayHdr && (
                            <tr className="rv-day-hdr">
                              <td colSpan={5}>
                                <CalendarDays size={14} style={{ display: 'inline', verticalAlign: '-2px', marginRight: 6 }} />
                                <strong>{curDay}</strong>
                              </td>
                            </tr>
                          )}
                      <tr key={i} className={i === idx ? 'on' : ''} onClick={() => setIdx(i)}>
                        <td>
                          <span
                            tabIndex={0}
                            className="rv-time"
                            {...hint(
                              f.body ? 'Giờ sự kiện theo bản ghi nguồn' : f.taken_at ? 'Ghi nhận' : 'Sửa tệp',
                            )}
                          >
                            {f.body ? (
                              <CalendarDays size={14} />
                            ) : f.taken_at ? (
                              <Camera size={14} />
                            ) : (
                              <Clock3 size={14} />
                            )}
                          </span>
                          {(f.dt || f.taken_at || f.mtime).replace('T', ' ').slice(0, 19)}
                        </td>
                        <td title={f.device}>{f.device}</td>
                        <td>{f.app || types[f.category]}</td>
                        <td>
                          {mode === 'communications' ? (
                            <button
                              {...hint('Lọc theo liên hệ hoặc nhóm')}
                              onClick={() => {
                                reset()
                                setPeer(
                                  f.category === 'calls'
                                    ? contact(f).match(/\(([^()]*)\)$/)?.[1] || contact(f)
                                    : contact(f),
                                )
                              }}
                            >
                              <ListFilter size={13} />
                              {contact(f)}
                            </button>
                          ) : (
                            <button onClick={() => setExpanded(true)}>
                              {f.starred ? '★ ' : ''}
                              {f.name}
                            </button>
                          )}
                        </td>
                        <td>
                          <small className="rv-snippet">
                            <span className={`inline-block rounded px-1 py-0.5 text-[10px] font-semibold mr-1 ${
                              f.is_recovered || ['carve', 'deleted'].includes(f.method)
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-sky-100 text-sky-800'
                            }`}>
                              {f.is_recovered || ['carve', 'deleted'].includes(f.method) ? (f.recovery_source ? `Khôi phục · ${f.recovery_source}` : 'Khôi phục') : 'Trích xuất'}
                            </span>
                            {f.method === 'carve'
                              ? 'Theo chữ ký · '
                              : f.method === 'deleted'
                                ? 'Theo metadata · '
                                : ''}
                            {f.tag}{' '}
                            {mode === 'communications'
                              ? communicationText(f)
                              : f.body ||
                                f.note ||
                                f.content?.replace(/^\d{4}-\d{2}-\d{2} [\d:]+ \| /, '').slice(0, 100)}
                          </small>
                        </td>
                      </tr>
                        </Fragment>
                      )
                    })}
                </tbody>
              </table>
              {!busy && !total && <p>Không có kết quả trong phạm vi đã chọn.</p>}
            </>
          )}
        </section>
        {expanded && !panel && row && (
          <Details key={name + ':' + row.id + ':' + row.sha256} row={row} base={base} reload={reload} />
        )}
      </div>
    </CaseShell>
  )
}
