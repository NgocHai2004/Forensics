// Client duy nhất cho backend FastAPI (app/main.py). Mọi page import từ đây, không fetch trực tiếp.

export type Kind = 'image' | 'video' | 'audio' | 'document' | 'other'
export const KIND_LABEL: Record<Kind, string> = { image: 'Ảnh', video: 'Video', audio: 'Âm thanh', document: 'Tài liệu', other: 'Khác' }

export interface FileItem {
  id: number
  path: string
  name: string
  ext: string
  kind: Kind
  size: number
  mtime: string           // 'YYYY-MM-DDTHH:MM:SS'
  sha256: string
  taken_at: string | null
  lat: number | null
  lon: number | null
  width: number | null
  height: number | null
  caption: string | null
  ocr_text: string | null
  tags: string | null     // JSON array string
  text_content: string | null
  thumb: string | null
  indexed_at: string
  error: string | null
  thumb_url: string | null  // '/thumb/<id>'
  file_url: string          // '/file/<id>'
  collection: string | null // bộ dữ liệu (phân loại) khi index/upload
  device: string | null     // thiết bị thu giữ (devices.name) trong vụ án
}

export interface IndexRun {
  id: number
  folder: string
  started_at: string
  finished_at: string | null
  total: number
  done: number
  status: 'running' | 'done' | 'error'
  message: string | null
}

export interface Stats {
  total: number
  total_size: number
  by_kind: Partial<Record<Kind, number>>
  by_month: { month: string; count: number }[]   // month 'YYYY-MM', tăng dần
  by_day: { day: string; count: number }[]       // 7 ngày gần nhất 'YYYY-MM-DD', tăng dần, ngày trống = 0
  with_gps: number
  captioned: number
  errors: number
  last_run: IndexRun | null
}

export interface SystemStats {
  cpu: number                  // % toàn máy
  cores: number
  load: number                 // load average 1 phút
  ram: { used: number; total: number }    // byte
  disk: { used: number; total: number }   // byte, ổ chứa dữ liệu index
  gpu: { name: string; util: number; mem_used: number; mem_total: number; temp: number } | null  // null khi không đọc được nvidia-smi
}

export interface User { username: string; created_at: string }

export interface FilesPage { items: FileItem[]; total: number; page: number; limit: number }

export interface ChatMsg { role: 'user' | 'assistant'; content: string }

// loc: "00:02:10" (audio/video) | "trang 3" | "slide 4" | "Sheet1 dòng 5" | null
export interface Source { id: number; name: string; kind: Kind; thumb_url: string | null; file_url: string; caption: string | null; loc: string | null }

/** Link mở đúng vị trí: thời gian -> media fragment #t=<giây>, "trang N" -> #page=N (trình xem PDF). */
export const locUrl = (url: string, loc?: string | null) => {
  if (!loc) return url
  if (/^\d{1,2}(:\d{2}){1,2}$/.test(loc)) return `${url}#t=${loc.split(':').reduce((a, x) => a * 60 + Number(x), 0)}`
  const p = /^trang (\d+)$/i.exec(loc)
  return p ? `${url}#page=${p[1]}` : url
}

export interface AskResult { answer: string; sources: Source[] }

export type IndexStatus = IndexRun | { status: 'idle' }

export interface Case {
  name: string                 // = files.collection
  code?: string | null
  note: string | null
  officer?: string | null      // người phụ trách
  place?: string | null        // địa điểm thu giữ
  seized_on?: string | null    // ngày thu giữ YYYY-MM-DD
  created_at: string
  count: number
  by_kind: Partial<Record<Kind, number>>
  device_count: number         // số thiết bị thu giữ trong vụ án
  subject_count?: number
  total_bytes?: number
}

export type CaseExtra = { officer?: string; place?: string; seized_on?: string }
export type SubjectExtra = { id_no?: string; dob?: string; phone?: string }
export type SubjectRole = 'suspect' | 'related' | 'victim' | 'other'
export interface Subject {
  id: number
  case_name: string
  name: string
  role: SubjectRole
  note: string | null
  id_no?: string | null        // CCCD / hộ chiếu
  dob?: string | null          // ngày sinh YYYY-MM-DD
  phone?: string | null
  created_at: string
  device_count: number
}

// Gói chứng cứ đã đóng gói (app/packaging.py): archive tar.gz + manifest SHA256
export interface PackageItem {
  id: number
  source: string
  name: string
  size: number
  sha256: string
  status: 'pending' | 'running' | 'done' | 'error' | 'verified' | 'corrupt'
  error: string | null
  created_at: string
  extracted_count?: number | null
  recovered_count?: number | null
  image_kind?: string
}

// Nhật ký hoạt động (audit log): chuỗi hành động trên vụ án/thiết bị/gói chứng cứ
export interface AuditEntry { id: number; created_at: string; action: string; target: string | null; detail: string | null }

// Phiên thu thập (mỗi lần pull điện thoại): mã phiên, thiết bị, thời gian, dung lượng, trạng thái
export interface SessionItem {
  id: number; case_name: string; device: string; operator: string | null
  started_at: string; finished_at: string | null; bytes: number
  status: 'running' | 'done' | 'error'; error: string | null
}

export interface DeviceAcqState {
  running: boolean
  case: string
  device: string
  serial: string | null
  stage: 'new' | 'imaging' | 'imaged' | 'partial' | 'extracting' | 'done' | 'error'
  phase: 'count' | 'pull' | 'package' | 'verify' | 'index' | 'ai' | null
  files: number
  total_files: number
  bytes: number
  total_bytes: number
  pct: number
  done: boolean
  error: string | null
  log: string
  image_id?: number | null; image_sha256: string | null
  image_name: string | null
  screen_apps?: Record<string, "running" | "done" | "not_logged_in">
}

export type DeviceType = 'laptop' | 'hdd' | 'phone' | 'camera' | 'video' | 'other'
export interface Device {
  id?: number; name: string; type: DeviceType; note: string | null; created_at: string; count: number
  subject_id?: number | null
  serial?: string | null                    // máy đã đóng image: serial để nhận lại khi cắm
  stage?: 'new' | 'imaged' | 'partial' | 'done'  // suy từ dữ liệu: có gói image / trích xuất dở (bị ngắt) / xong
  image_id?: number | null; image_sha256?: string | null; image_name?: string | null
  size?: number                             // tổng dung lượng dữ liệu đã trích xuất (byte)
  raw_size?: number; app_counts?: Record<string, number>; raw_count?: number    // chưa trích xuất xong: dữ liệu thô đã thu về
  index_run?: { status: 'running' | 'done' | 'error'; done: number; total: number; message: string | null } | null
  info?: DeviceInfo                         // thông tin máy đọc từ dữ liệu đã thu
}
// Đồng bộ về hệ thống trung tâm: lần gần nhất của mỗi thiết bị (skipped = chưa đóng image, không vào hàng chờ)
export interface SyncState { case_name: string; device: string; status: SyncItem['status'] | null; sent: number; total: number; state: 'sending' | 'done' | 'none' }
export interface SyncItem {
  device: string; status: 'pending' | 'sending' | 'done' | 'error' | 'skipped'; error?: string | null
  package_name?: string; sha256?: string; size?: number; created_at?: string; total: number; sent: number; failed: number
}
// Thông tin máy từ getprop/dumpsys (Android) hoặc ideviceinfo (iPhone) đã thu; storage_* = bộ nhớ máy (byte)
export interface DeviceInfo {
  chipset?: string | null
  name?: string | null; model?: string | null; os?: string | null; patch?: string | null; build?: string | null
  serial?: string | null; sim?: string | null; imei?: string | null; phone?: string | null
  storage_total?: number; storage_free?: number
}

// Ổ đĩa vật lý máy chủ (NVMe/M.2, SATA, USB) từ /sys/block — chỉ nhận diện, không đọc nội dung
export interface DiskItem { name: string; size: number; model: string | null; serial: string | null; transport: string; partitions: number }

// Trạng thái thiết bị ADB (cảnh báo chủ động): state = device (sẵn sàng) | unauthorized | offline | ...
export interface PhoneStatus { devices: { serial: string; state: string }[]; bad: { serial: string; state: string }[] }

// type: case | device | phone | email | plate | imei; name: tên trong danh bạ (SĐT); files: số tài liệu nhắc tới / của thiết bị
// cases: số vụ án cùng nhắc tới thực thể này (chỉ có ở sơ đồ tất cả vụ án)
export interface GraphNode { id: string; type: string; label: string; dtype?: DeviceType; name?: string | null; files?: number; cases?: number }
// rels: [loại liên kết, số lần]; ev: dòng bằng chứng (file id, tên file, vị trí, câu gốc), tối đa 30
export interface Evidence { id: number; file: string; loc: string | null; text: string }
export interface GraphEdge { from: string; to: string; rels: [string, number][]; n: number; ev: Evidence[] }
export interface Graph { nodes: GraphNode[]; edges: GraphEdge[] }


const _ERR_EN: Record<string, string> = {
  'hết phiên đăng nhập, đăng nhập lại': 'Session expired, please sign in again',
  'Máy chủ đang khởi động lại hoặc bận, thử lại sau giây lát': 'Server is restarting or busy, please try again in a moment',
  'sai tên đăng nhập hoặc mật khẩu': 'Invalid username or password',
  'không có vụ án': 'Case not found',
  'tên vụ án đã tồn tại': 'Case name already exists',
  'thiếu tên vụ án': 'Case name is required',
  'thiếu tên đối tượng': 'Subject name is required',
  'thiếu tên thiết bị': 'Device name is required',
  'chưa chọn thiết bị': 'No device selected',
  'chưa có dữ liệu thiết bị để đóng gói': 'No device data to package',
  'chưa đóng image cho thiết bị này': 'Image not created for this device yet',
  'Khe chưa có thẻ nhớ': 'No memory card in slot',
  'Chưa có điện thoại nào cho phép gỡ lỗi USB. Bấm "Cho phép" trên màn hình điện thoại rồi thử lại.': 'No phone authorized for USB debugging. Tap "Allow" on the phone and retry.',
}
function _trErr(msg: string): string {
  try { if (localStorage.getItem('mf_lang') === 'vi') return msg } catch {}
  return _ERR_EN[msg] ?? msg
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

let _navCtrl = new AbortController()
export function resetNavigationAbort() {
  _navCtrl.abort()
  _navCtrl = new AbortController()
}
export function isAbortError(e: unknown): boolean {
  return e instanceof DOMException && e.name === 'AbortError'
}

const _swr = new Map<string, { data: unknown; ts: number }>()
function peekSwr<T>(key: string, maxAgeMs = 120_000): T | undefined {
  const hit = _swr.get(key)
  if (!hit || Date.now() - hit.ts > maxAgeMs) return undefined
  return hit.data as T
}
function invalidateSwr(prefix?: string) {
  if (!prefix) { _swr.clear(); return }
  for (const k of _swr.keys()) if (k.startsWith(prefix)) _swr.delete(k)
}

async function req<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, body === undefined ? { signal: _navCtrl.signal } : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new ApiError(r.status, typeof data.detail === 'string' ? _trErr(data.detail) : r.status >= 500 ? _trErr(_trErr('Máy chủ đang khởi động lại hoặc bận, thử lại sau giây lát')) : `HTTP ${r.status}`)
  return data as T
}

async function swrReq<T>(key: string, url: string): Promise<T> {
  const data = await req<T>(url)
  _swr.set(key, { data, ts: Date.now() })
  return data
}

// Bộ lọc tệp trên toàn bộ vụ án (server); giá trị rỗng/false thì bỏ khỏi URL
export interface FileQuery { collection: string; device?: string; store?: string; cloud?: boolean; q?: string; date_from?: string; date_to?: string; src?: string; gps?: boolean }
const fileQs = (p: FileQuery & { obj?: string; page?: number }) =>
  new URLSearchParams(Object.entries(p).filter(([, v]) => v !== undefined && v !== '' && v !== false).map(([k, v]) => [k, String(v)]))

export interface LocationPoint {
  id: number
  device: string
  lat: number
  lon: number
  time: string
  source: string
  detail: string
  thumb: string | null
  url: string
  loc1?: string
  loc2?: string
}

export interface TelegramQrStatus {
  running: boolean
  done: boolean
  phase: 'idle' | 'qr' | 'password' | 'pulling' | 'indexing' | 'done' | 'error'
  case: string | null
  device: string | null
  qr_url: string | null
  qr_data_uri: string | null
  account: string | null
  dialogs_done: number
  dialogs_total: number
  messages_count: number
  files_written: number
  current_chat: string | null
  error: string | null
  has_env_creds?: boolean
}

// Cache nhẹ trong RAM + IndexedDB cho danh sách tệp lớn (tránh tải lại hàng chục MB qua LAN khi F5/đổi máy)
const _memFiles = new Map<string, { items: FileItem[]; total: number }>()
function idbOpen(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise((res) => {
    try {
      const rq = indexedDB.open('mf_cache_v1', 1)
      rq.onupgradeneeded = () => { if (!rq.result.objectStoreNames.contains('kv')) rq.result.createObjectStore('kv') }
      rq.onsuccess = () => res(rq.result)
      rq.onerror = () => res(null)
    } catch { res(null) }
  })
}
async function idbGet(k: string): Promise<{ items: FileItem[]; total: number } | null> {
  const db = await idbOpen()
  if (!db) return null
  return new Promise((res) => {
    try {
      const rq = db.transaction('kv', 'readonly').objectStore('kv').get(k)
      rq.onsuccess = () => res((rq.result as { items: FileItem[]; total: number } | undefined) ?? null)
      rq.onerror = () => res(null)
    } catch { res(null) }
  })
}
async function idbSet(k: string, v: { items: FileItem[]; total: number }) {
  const db = await idbOpen()
  if (!db) return
  try {
    const tx = db.transaction('kv', 'readwrite')
    tx.objectStore('kv').put(v, k)
  } catch { /* ignore quota */ }
}

export const api = {
  stats: () => req<Stats>('/api/stats'),
  system: () => req<SystemStats>('/api/system'),
  trash: () => req<{ size: number }>('/api/trash'),
  purgeTrash: () => req<{ freed: number }>('/api/trash/purge', {}),
  users: () => req<User[]>('/api/users'),
  createUser: (username: string, password: string) => req<User>('/api/users', { username, password }),
  login: (username: string, password: string) => req<{ username: string; open: boolean }>('/api/login', { username, password }),
  // Tải đủ mọi trang (server giới hạn 200/lần) để danh sách và số đếm khớp tổng thật của vụ án.
  // shortcut: chỉ tải 20.000 tệp mới nhất (149k tệp ~ 575 MB JSON làm treo trình duyệt); cần phân trang phía server nếu muốn duyệt hết
  allFiles: async (
    collection: string,
    max = 20000,
    device?: string,
    cacheSig?: string,
    onProgress?: (items: FileItem[], total: number) => void,
  ) => {
    const ck = cacheSig ? `files:${collection}:${device || '*'}:${max}:${cacheSig}` : ''
    if (ck) {
      const mem = _memFiles.get(ck)
      if (mem) {
        onProgress?.(mem.items, mem.total)
        return mem
      }
      const disk = await idbGet(ck)
      if (disk) {
        _memFiles.set(ck, disk)
        onProgress?.(disk.items, disk.total)
        return disk
      }
    }
    const navSig = _navCtrl.signal
    const first = await api.files({ collection, device: device || undefined, page: 1, limit: 200 })
    const items: FileItem[] = [...first.items]
    onProgress?.(items, first.total)
    const pages = Math.min(Math.ceil(first.total / 200), max / 200)
    for (let p = 2; p <= pages; p += 6) {
      if (navSig.aborted) throw new DOMException('Aborted', 'AbortError')
      const rs = await Promise.all(Array.from({ length: Math.min(6, pages - p + 1) }, (_, i) => api.files({ collection, device: device || undefined, page: p + i, limit: 200 })))
      for (const r of rs) items.push(...r.items)
      if (p === 2 || p + 6 > pages || (p - 2) % 18 === 0) onProgress?.([...items], first.total)
    }
    const out = { items, total: first.total }
    if (ck) {
      _memFiles.set(ck, out)
      void idbSet(ck, out)
    }
    return out
  },
  peekFiles: (collection: string, max = 20000, device?: string, cacheSig?: string) =>
    cacheSig ? _memFiles.get(`files:${collection}:${device || '*'}:${max}:${cacheSig}`) : undefined,
  fileObjects: (p: FileQuery) => { const qs = fileQs(p).toString(); return swrReq<Record<string, number>>(`fobj:${qs}`, `/api/files/objects?${qs}`) },
  locations: (collection: string, device?: string) =>
    swrReq<{ points: { time: string; lat: number; lon: number; source: string; detail: string; path: string }[] }>(`loc:${collection}:${device || '*'}`, `/api/locations?collection=${encodeURIComponent(collection)}${device ? `&device=${encodeURIComponent(device)}` : ''}`),
  fileApps: (collection: string, device?: string, cloud = false) =>
    swrReq<{ src: string; n: number; size: number; by: Record<string, [number, number]> }[]>(
      `fapps:${collection}:${device || '*'}:${cloud}`,
      `/api/files/apps?collection=${encodeURIComponent(collection)}${device ? `&device=${encodeURIComponent(device)}` : ''}${cloud ? '&cloud=true' : ''}`),
  fileSources: (p: FileQuery & { obj?: string }) => { const qs = fileQs(p).toString(); return swrReq<[string, number][]>(`fsrc:${qs}`, `/api/files/sources?${qs}`) },
  browseFiles: (p: FileQuery & { obj?: string; page: number }) => { const qs = fileQs(p).toString(); return swrReq<FilesPage>(`browse:${qs}`, `/api/files/browse?${qs}`) },
  fileStats: (collection: string, device?: string, cloud = false) =>
    swrReq<{ by: Record<string, { n: number; size: number }>; n: number; size: number }>(
      `fstats:${collection}:${device || '*'}:${cloud}`,
      `/api/files/stats?collection=${encodeURIComponent(collection)}${device ? `&device=${encodeURIComponent(device)}` : ''}${cloud ? '&cloud=true' : ''}`),
  files: (p: { kind?: Kind; q?: string; page?: number; limit?: number; collection?: string; device?: string; path?: string; app?: string } = {}) => {
    const qs = new URLSearchParams()
    if (p.kind) qs.set('kind', p.kind)
    if (p.app) qs.set('app', p.app)
    if (p.q) qs.set('q', p.q)
    if (p.page) qs.set('page', String(p.page))
    if (p.limit) qs.set('limit', String(p.limit))
    if (p.collection) qs.set('collection', p.collection)
    if (p.device) qs.set('device', p.device)
    if (p.path) qs.set('path', p.path)
    return req<FilesPage>(`/api/files?${qs}`)
  },
  file: (id: number) => req<FileItem>(`/api/files/${id}`),
  deleteFile: (c: string, id: number) => req<{ deleted: number; trashed: number }>('/api/files/delete', { case: c, id }),
  startIndex: (folder: string, collection?: string) =>
    req<{ status: 'started'; folder: string }>('/api/index', { folder, collection: collection || null }),
  indexStatus: () => req<IndexStatus>('/api/index/status'),
  collections: () => req<{ collection: string; count: number }[]>('/api/collections'),
  upload: async (files: File[], collection: string, device?: string) => {
    const fd = new FormData()
    fd.set('collection', collection)
    if (device) fd.set('device', device)
    // chọn thư mục: webkitRelativePath = "thư mục/con/file.jpg" -> server giữ nguyên cây thư mục
    for (const f of files) fd.append('files', f, f.webkitRelativePath || f.name)
    const r = await fetch('/api/upload', { method: 'POST', body: fd })  // không đặt Content-Type để browser tự thêm boundary
    const data = await r.json().catch(() => ({}))
    if (!r.ok) throw new ApiError(r.status, typeof data.detail === 'string' ? _trErr(data.detail) : r.status >= 500 ? _trErr(_trErr('Máy chủ đang khởi động lại hoặc bận, thử lại sau giây lát')) : `HTTP ${r.status}`)
    return data as { saved: number; folder: string; status: 'started' }
  },
  peekCases: () => peekSwr<Case[]>('cases'),
  cases: () => swrReq<Case[]>('cases', '/api/cases'),
  createCase: async (name: string, note?: string, code?: string, extra?: CaseExtra) => { const r = await req<Case>('/api/cases', { name, code: code || null, note: note || null, ...extra }); invalidateSwr('cases'); return r },
  updateCase: async (name: string, newName: string, note: string, code?: string, extra?: CaseExtra) => { const r = await req<Case>('/api/cases/update', { name, new_name: newName, code: code || null, note: note || null, ...extra }); invalidateSwr(); return r },
  deleteCase: async (name: string) => { const r = await req<{ deleted: number; trashed: number; trash: string | null }>('/api/cases/delete', { name }); invalidateSwr(); return r },
  peekSubjects: (c: string) => peekSwr<{ case: Case; subjects: Subject[]; unassigned_devices: number }>(`subjects:${c}`),
  subjects: (c: string) => swrReq<{ case: Case; subjects: Subject[]; unassigned_devices: number }>(`subjects:${c}`, `/api/cases/${encodeURIComponent(c)}/subjects`),
  createSubject: async (c: string, name: string, role: SubjectRole, note?: string, extra?: SubjectExtra) => {
    const r = await req<Subject>(`/api/cases/${encodeURIComponent(c)}/subjects`, { name, role, note: note || null, ...extra }); invalidateSwr(`subjects:${c}`); invalidateSwr('cases'); return r
  },
  updateSubject: async (id: number, name: string, role: SubjectRole, note?: string, extra?: SubjectExtra) => {
    const r = await req<Subject>('/api/subjects/update', { id, name, role, note: note || null, ...extra }); invalidateSwr('subjects:'); return r
  },
  deleteSubject: async (id: number) => { const r = await req<{ ok: boolean }>('/api/subjects/delete', { id }); invalidateSwr('subjects:'); invalidateSwr('devices:'); invalidateSwr('cases'); return r },
  assignDeviceSubject: async (c: string, device: string, subject_id: number | null) => {
    const r = await req<{ ok: boolean }>('/api/devices/assign-subject', { case: c, device, subject_id }); invalidateSwr(`devices:${c}`); invalidateSwr(`subjects:${c}`); return r
  },
  peekDevices: (c: string) => peekSwr<{ items: Device[]; unassigned: number }>(`devices:${c}`),
  devices: (c: string) => swrReq<{ items: Device[]; unassigned: number }>(`devices:${c}`, `/api/devices?case=${encodeURIComponent(c)}`),
  // adb: 'device' sẵn sàng | 'unauthorized' chờ cho phép | 'offline' | null = chưa bật gỡ lỗi USB (chỉ sạc/MTP)
  usb: () => req<{ items: { type: DeviceType; name: string; model?: string | null; serial?: string | null; usb_id?: string | null; ios?: boolean; adb?: string | null; block?: string | null; size?: number; used?: number | null }[] }>('/api/usb'),
  disks: () => req<{ disks: DiskItem[] }>('/api/disk'),
  phoneSim: (serial?: string) => req<{ serial: string; props: Record<string, string> }>(`/api/phone/sim${serial ? `?serial=${encodeURIComponent(serial)}` : ''}`),
  phoneStatus: () => req<PhoneStatus>('/api/phone/status'),
  deviceStatus: () => req<{ items: DeviceAcqState[] }>('/api/device/status'),
  deviceEstimate: (serial: string) => req<{ bytes: number; files: number | null }>(`/api/device/estimate?serial=${encodeURIComponent(serial)}`),
  devicePhysicalTools: () => req<Record<string, { available: boolean; path: string }>>('/api/device/physical-tools'),
  deviceImage: (
    c: string,
    device: string,
    serial?: string,
    opts?: { mode?: string; backup_password?: string; loader_path?: string; app_pkg?: string; max_steps?: number; incremental?: boolean },
  ) =>
    req<{ status: 'started'; serial: string }>('/api/device/image', {
      case: c,
      device,
      serial: serial || null,
      ...(opts || {}),
    }),
  cloudPull: (body: { case: string; device: string; provider: string; username?: string; password?: string; twofa_code?: string; token?: string }) =>
    req<Record<string, unknown>>('/api/cloud/pull', body),
  laptopAcquire: (body: { case: string; device: string; host: string; port?: number; username: string; password?: string; key_path?: string; pull_logs?: boolean }) =>
    req<{ status: 'started'; device: string }>('/api/laptop/acquire', body),
  videoCapture: (body: { case: string; device: string; url: string; duration_sec?: number; fps?: number }) =>
    req<{ status: 'started'; device: string }>('/api/video/capture', body),
  devicePackage: (caseName: string, device: string) =>
    req<{ status: string }>('/api/device/package', { method: 'POST', body: JSON.stringify({ case: caseName, device }) }),
  deviceExtract: (c: string, device: string) => req<{ status: 'started' }>('/api/device/extract', { case: c, device }),
  syncState: (c?: string) => req<{ items: SyncState[] }>(`/api/sync/state${c ? `?case=${encodeURIComponent(c)}` : ''}`),
  syncs: (c: string) => req<{ items: SyncItem[] }>(`/api/sync?case=${encodeURIComponent(c)}`),
  syncQueue: (c: string, devices: string[], files?: Record<string, number[]>) => req<{ items: SyncItem[] }>('/api/sync', { case: c, devices, ...(files ? { files } : {}) }),
  pull: (c: string, device: string, serial?: string) => req<{ status: 'started'; serial: string }>('/api/pull', { case: c, device, serial: serial || null }),
  pullStatus: () => req<{ running: boolean; device: string | null; phase: 'count' | 'pull' | 'index' | null; files: number; total_files: number; bytes: number; total_bytes: number; pct: number; done: boolean; error: string | null; log: string; index?: { status: string; done: number; total: number } }>('/api/pull/status'),
  createDevice: async (c: string, name: string, type: DeviceType, subject_id?: number | null) => { const r = await req<Device>('/api/devices', { case: c, name, type, ...(subject_id != null ? { subject_id } : {}) }); invalidateSwr(`devices:${c}`); invalidateSwr('cases'); return r },
  deleteDevice: async (c: string, name: string) => { const r = await req<{ deleted: number; trashed: number }>('/api/devices/delete', { case: c, name }); invalidateSwr(`devices:${c}`); invalidateSwr('cases'); return r },
  renameDevice: async (c: string, name: string, new_name: string) => { const r = await req<{ renamed: boolean; name: string }>('/api/devices/rename', { case: c, name, new_name }); invalidateSwr(`devices:${c}`); return r },
  createPackage: (c: string, device?: string) => req<{ status: 'started' }>('/api/image', { case: c, device: device || null }),
  images: (c: string) => req<PackageItem[]>(`/api/images?case=${encodeURIComponent(c)}`),
  verifyImage: (id: number) => req<{ status: string; mismatches: string[]; count: number }>(`/api/images/${id}/verify`, {}),
  imageUrl: (id: number) => `/api/images/${id}/file`,
  audit: (limit = 50) => req<AuditEntry[]>(`/api/audit?limit=${limit}`),
  sessions: (c?: string) => req<SessionItem[]>(`/api/sessions${c ? `?case=${encodeURIComponent(c)}` : ''}`),
  graph: (c: string) => req<Graph>(`/api/graph?case=${encodeURIComponent(c)}`),
  graphAll: () => req<Graph>('/api/graph/all'),
  mapLocations: (c: string, device?: string) =>
    req<{ items: LocationPoint[]; devices: string[] }>(`/api/map/locations?case=${encodeURIComponent(c)}${device ? `&device=${encodeURIComponent(device)}` : ''}`),
  telegramQrStatus: () => req<TelegramQrStatus>('/api/telegram/qr/status'),
  telegramQrStart: (c: string, device: string, api_id?: number, api_hash?: string) =>
    req<TelegramQrStatus>('/api/telegram/qr/start', { case: c, device, ...(api_id ? { api_id } : {}), ...(api_hash ? { api_hash } : {}) }),
  telegramQrPassword: (password: string) => req<TelegramQrStatus>('/api/telegram/qr/password', { password }),
  telegramQrCancel: () => req<TelegramQrStatus>('/api/telegram/qr/cancel', {}),
  ask: (question: string, history: ChatMsg[], collection?: string, extra: string[] = []) =>
    req<AskResult>('/api/ask', { question, history, collection: collection || null, extra }),
}

export const fmtSize = (n: number) => {
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++ }
  return `${i ? n.toFixed(1) : n} ${u[i]}`
}
