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
  duplicates: Copy,
  ocr: ScanText,
  deleted: ArchiveRestore,
  marked: Star,
}
function Glyph({ id }: { id: string }) {
  const Icon = icons[id]
  return <Icon size={17} />
}
import { useEffect, useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import { CaseShell } from '../components/CaseRail'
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
    [msg, setMsg] = useState('')
  const raw = ['allocated', 'deleted', 'carve'].includes(method)
  const upload = local && method !== 'folder'
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault()
        const form = e.currentTarget,
          fd = new FormData(form)
        const params = {
          device: String(fd.get('device')),
          method,
          expected: String(fd.get('expected') || '').trim(),
          offset: String(fd.get('offset') || 0),
          md5: String(fd.has('md5')),
        }
        setBusy(true)
        setMsg('Đang gửi…')
        try {
          const res = upload
            ? await call(base.replace('ACTION', 'upload') + '&' + new URLSearchParams(params), 'POST', fd)
            : await call(base.replace('ACTION', 'sources'), 'POST', { ...params, path: fd.get('path') })
          setMsg('Đã tiếp nhận nguồn #' + res.id)
          reload()
        } catch (err) {
          setMsg(String(err))
        } finally {
          setBusy(false)
        }
      }}
    >
      <h3>Nhập chứng cứ</h3>
      <fieldset>
        <legend>1 · Thiết bị</legend>
        <select name="device" required>
          <option value="">Chọn thiết bị</option>
          {devices.map((d) => (
            <option key={d.name}>{d.name}</option>
          ))}
        </select>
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
          Nguồn lớn dùng thư mục máy chủ /evidence/case.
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
  const [items, setItems] = useState<Row[]>([]),
    [total, setTotal] = useState(0),
    [idx, setIdx] = useState(0),
    [version, setVersion] = useState(0)
  const reload = () => setVersion((v) => v + 1)
  const jRunning = summary.sources.some((s) => s.state === 'running')
  const panel = ['tasks', 'verify', 'history'].includes(mode)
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
            new URLSearchParams({ mode, peer, q, app, device, start, end, category, page: String(page) }),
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
  }, [base, mode, peer, q, app, device, start, end, category, page, version, panel])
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
        <nav aria-label="Công cụ điều tra">
          {['tasks', 'verify', 'history', 'all'].map((k) => (
            <button
              key={k}
              {...hint(modes[k])}
              className={mode === k && !category ? 'on' : ''}
              onClick={() => show(k)}
            >
              <Glyph id={k} />
            </button>
          ))}
          <hr />
          {Object.entries(types).map(([k, v]) => (
            <button
              key={k}
              {...hint(v + ' · ' + sum('total', k).toLocaleString('vi') + ' tệp')}
              className={category === k ? 'on' : ''}
              onClick={() => show('all', k)}
            >
              <Glyph id={k} />
            </button>
          ))}
          <hr />
          {['communications', 'databases', 'timeline', 'duplicates', 'deleted', 'ocr', 'marked'].map((k) => (
            <button key={k} {...hint(modes[k])} className={mode === k ? 'on' : ''} onClick={() => show(k)}>
              <Glyph id={k} />
            </button>
          ))}
          <Link to={link + '/faces'} {...hint('Khuôn mặt · CDS')}>
            <ScanFace size={17} />
          </Link>
          <Link to={link + '/entities'} {...hint('Thực thể · CDS')}>
            <Network size={17} />
          </Link>
        </nav>
        {treeOpen && devices.length > 0 && <aside className="rv-tree" aria-label="Cây chứng cứ">
          <h3>Hồ sơ · {name}</h3>
          <button onClick={() => { reset(); setDevice('') }}>Mọi thiết bị <b>{sum('total')}</b></button>
          {devices.map(d => <details key={d.name} open={device === d.name}>
            <summary><Smartphone size={15} /> {d.name}</summary>
            <button onClick={() => { reset(); setDevice(d.name); setCategory(''); setMode('all') }}>Tất cả <b>{groups.filter(g => g.device === d.name).reduce((n,g) => n + Number(g.total),0)}</b></button>
            {Object.entries(types).map(([key,label]) => <button key={key} onClick={() => { reset(); setDevice(d.name); setCategory(key); setMode('all') }}>{label}<b>{groups.filter(g => g.device === d.name && g.category === key).reduce((n,g) => n + Number(g.total),0)}</b></button>)}
          </details>)}
        </aside>}
        <section>
          <header>
            <button {...hint(treeOpen ? 'Ẩn cây chứng cứ' : 'Hiện cây chứng cứ')} onClick={() => setTreeOpen(!treeOpen)}><Files size={17}/></button>
            <h2>{mode === 'all' && category ? types[category] : modes[mode]}</h2>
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
                  · {methods[s.method]}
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
                    items.map((f, i) => (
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
                    ))}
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
