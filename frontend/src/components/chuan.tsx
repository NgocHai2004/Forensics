// Mảnh dùng chung của 4 trang theo chuẩn giao diện (danh sách hồ sơ, tổng quan, thiết bị, tìm kiếm). Kiểu ở chuan.css.
import './chuan.css'
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react'
import { Activity, Bell, Bluetooth, Camera, Contact, HeartPulse, KeyRound, Settings, Shapes,
  AtSign, AudioLines, Calendar, Check, ChevronDown, CirclePlay, FileArchive, FileText, FileWarning, Film, Globe, HardDrive, Image, Laptop, MapPin,
  MessageSquare, MessagesSquare, Package, Phone, RefreshCw, Smartphone, StickyNote, Tablet, Trash2, Users, Wallet, Wifi, type LucideIcon, Hourglass, BatteryMedium, ShieldCheck, ScanSearch, RadioTower, Eraser } from 'lucide-react'
import { api } from '../api'
import type { SubjectRole, AuditEntry, Case, Device, SessionItem, Stats, Subject, SyncState } from '../api'
import { trDeviceName, useI18n } from '../i18n'
import { hint } from './hint'

const mau = (m: string, them?: CSSProperties) => ({ '--m': `var(--${m})`, ...them }) as CSSProperties

export function useL() {
  const { lang } = useI18n()
  return useMemo(() => {
    const vi = lang === 'vi', loc = vi ? 'vi-VN' : 'en-US'
    const so = (x: number) => x.toLocaleString(loc)
    return {
      lang, vi, so,
      L: (a: string, b: string) => (vi ? a : b),
      gb: (b: number) => {
        let k = 0
        while (b >= 1024 && k < 4) { b /= 1024; k++ }
        return `${b.toLocaleString(loc, { maximumFractionDigits: k ? 1 : 0 })} ${['B', 'KB', 'MB', 'GB', 'TB'][k]}`
      },
    }
  }, [lang])
}
// Máy chủ ghi giờ địa phương 'YYYY-MM-DDTHH:MM:SS' -> cắt chuỗi, không đổi múi giờ
export const ngay = (s?: string | null) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '')
export const gio = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)} ${s.slice(11, 16)}`

// ---- loại dữ liệu ----
export type Nhom = 'anh' | 'tin' | 'video' | 'goi' | 'am' | 'tailieu' | 'khac'
const NHOM: Record<Nhom, [string, string]> = {
  anh: ['Ảnh', 'Photos'], tin: ['Tin nhắn', 'Messages'], video: ['Video', 'Video'], goi: ['Cuộc gọi', 'Calls'], am: ['Âm thanh', 'Audio'], tailieu: ['Tài liệu', 'Documents'], khac: ['Loại khác', 'Other'],
}
const KIND_NHOM: Record<string, Nhom> = { image: 'anh', video: 'video', audio: 'am', document: 'tailieu', other: 'khac' }
// khóa app_counts của /api/devices -> [tên, nhóm màu, biểu tượng, loại trên trang Tìm kiếm nếu có]
const chat = (ten: string): Muc => [ten, ten, 'tin', MessagesSquare]
type Muc = [string, string, Nhom, LucideIcon, string?]
const MUC: Record<string, Muc> = {
  photo: ['Ảnh', 'Photos', 'anh', Image, 'image'], sms: ['Tin nhắn', 'Messages', 'tin', MessageSquare, 'message'], call: ['Cuộc gọi và danh bạ', 'Calls and contacts', 'goi', Phone],
  video: ['Video', 'Video', 'video', Film, 'video'], audio: ['Âm thanh', 'Audio', 'am', AudioLines, 'audio'], doc: ['Tài liệu', 'Documents', 'tailieu', FileText, 'document'],
  zalo: chat('Zalo'), messenger: chat('Messenger'), facebook: chat('Facebook'), telegram: chat('Telegram'), wechat: chat('WeChat'), viber: chat('Viber'), whatsapp: chat('WhatsApp'),
  instagram: chat('Instagram'), tiktok: chat('TikTok'), line: chat('LINE'), x: chat('X / Twitter'), snapchat: chat('Snapchat'), threads: chat('Threads'), skype: chat('Skype / Teams'),
  ott_cache: ['Tệp tạm ứng dụng chat', 'Chat app cache', 'khac', MessagesSquare], trash: ['Thùng rác', 'Trash', 'khac', Trash2], wifi: ['Wi-Fi', 'Wi-Fi', 'khac', Wifi],
  archive: ['Tệp nén', 'Archives', 'khac', FileArchive], map: ['Vị trí', 'Locations', 'khac', MapPin, 'location'], youtube: ['YouTube', 'YouTube', 'khac', CirclePlay],
  notes: ['Ghi chú', 'Notes', 'khac', StickyNote], apk: ['Ứng dụng và cài đặt', 'Apps and settings', 'khac', Package], email: ['Email', 'Email', 'khac', AtSign, 'email'],
  browser: ['Trình duyệt', 'Browser', 'khac', Globe, 'web'], calendar: ['Lịch', 'Calendar', 'khac', Calendar], wallet: ['Ví và ngân hàng', 'Wallet and bank', 'khac', Wallet],
  activity: ['Hoạt động máy', 'Device activity', 'khac', Activity], exif: ['Dữ liệu chụp ảnh', 'Photo capture data', 'khac', Camera], contact: ['Danh bạ', 'Contacts', 'khac', Contact],
  account: ['Tài khoản và quyền', 'Accounts and permissions', 'khac', KeyRound], health: ['Sức khỏe', 'Health', 'khac', HeartPulse], notify: ['Thông báo', 'Notifications', 'khac', Bell],
  config: ['Cấu hình máy', 'Device settings', 'khac', Settings], bluetooth: ['Bluetooth', 'Bluetooth', 'khac', Bluetooth],
  app_usage: ['Dùng ứng dụng', 'App usage', 'khac', Hourglass], battery: ['Pin và nguồn', 'Battery and power', 'khac', BatteryMedium], permission: ['Quyền ứng dụng', 'App permissions', 'khac', ShieldCheck],
  apk_scan: ['Kết quả quét ứng dụng', 'App scan results', 'khac', ScanSearch], bts: ['Trạm phát sóng', 'Cell towers', 'khac', RadioTower], sqlite_deleted: ['Bản ghi đã xóa', 'Deleted records', 'khac', Eraser],
}
const muc = (k: string): Muc => MUC[k] ?? [k, k, 'khac', Package]
type Dem = Partial<Record<Nhom, number>>
export const nhom = (d?: Record<string, number>) => {
  const r: Dem = {}
  for (const [k, v] of Object.entries(d ?? {})) if (v > 0) r[muc(k)[2]] = (r[muc(k)[2]] ?? 0) + v
  return r
}
export const nhomKieu = (c: Case) => {
  const r: Dem = {}
  for (const [k, v] of Object.entries(c.by_kind ?? {})) if (v) r[KIND_NHOM[k] ?? 'khac'] = v
  return r
}
export const congMay = (ds: Device[]) => {
  const r: Record<string, number> = {}
  for (const d of ds) for (const [k, v] of Object.entries(d.app_counts ?? {})) if (v > 0) r[k] = (r[k] ?? 0) + v
  return r
}
const tong = (a: number[]) => a.reduce((x, y) => x + y, 0)

// ---- mảnh nhỏ ----
/** cao: chiều cao cố định (px), không phụ thuộc dữ liệu. Thêm c="gian" để giãn theo màn hình; màn thấp thì về lại đúng `cao`. */
export const cung = (cao: number, ti = 1) => ({ ['--cao' as string]: `${cao}px`, ['--ti' as string]: ti }) as CSSProperties
export function Khung({ ten, dem, phai, c = '', cao, ti, children }: { ten: string; dem?: ReactNode; phai?: ReactNode; c?: string; cao?: number; ti?: number; children: ReactNode }) {
  return (
    <section className={`khung ${cao ? 'cung' : ''} ${c}`} style={cao ? cung(cao, ti) : undefined}>
      <header className="dau-khung"><h2>{ten}</h2>{dem != null && dem !== '' && <span className="mo cat">{dem}</span>}<span className="day" />{phai}</header>
      {children}
    </section>
  )
}

export function Dai({ o, ct, lon }: { o: Dem; ct?: Record<string, number>; lon?: boolean }) {
  const { vi, so } = useL()
  const ds = (Object.keys(NHOM) as Nhom[]).filter(k => o[k])
  if (!ds.length) return <span className="mo">{vi ? 'Chưa có dữ liệu' : 'No data yet'}</span>
  const chu = (k: Nhom) => `${NHOM[k][vi ? 0 : 1]}: ${so(o[k]!)}`, t = tong(ds.map(k => o[k]!))
  const pt = (v: number) => { const p = (v / t) * 100; return p < 0.1 ? `<${vi ? '0,1' : '0.1'}%` : `${p.toLocaleString(vi ? 'vi-VN' : 'en-US', { maximumFractionDigits: 1 })}%` }
  // bảng khi trỏ vào thanh: [màu, tên, số, %]; dòng không màu là thành phần con của mục "Khác"
  const bang = ds.flatMap(k => [[k, NHOM[k][vi ? 0 : 1], so(o[k]!), pt(o[k]!)], ...(k === 'khac' ? Object.entries(ct ?? {}).filter(([m, v]) => v > 0 && muc(m)[2] === 'khac').sort((a, b) => b[1] - a[1]).map(([m, v]) => ['', muc(m)[vi ? 0 : 1], so(v), pt(v)]) : [])])
  return (
    <div className="dai-vung" data-hint={ds.map(chu).join(', ')} data-bang={JSON.stringify([...bang, ['', ct ? (vi ? 'Tổng số mục' : 'Total items') : (vi ? 'Tổng số tệp' : 'Total files'), so(t), '']])}>
      <div className={`dai ${lon ? 'lon' : ''}`} role="img" aria-label={ds.map(chu).join(', ')}>{ds.map(k => <i key={k} style={mau(k, { flex: `${o[k]} 1 0` })} />)}</div>
    </div>
  )
}

export function ChuGiai({ o }: { o: Dem }) {
  const { vi, so } = useL()
  return <div className="cg">{(Object.keys(o) as Nhom[]).sort((a, b) => o[b]! - o[a]!).map(k => <span key={k}><i style={mau(k)} />{NHOM[k][vi ? 0 : 1]}<span className="so">{so(o[k]!)}</span></span>)}</div>
}

/** Danh sách thả xuống thay <select> mặc định: bấm ngoài / Esc đóng, mũi tên lên xuống để chọn. */
export function ChonMuc<T extends string>({ nhan, val, ds, onChon, c = 'nut', nut, disabled }: {
  nhan: string; val: T; ds: [T, string][]; onChon: (v: T) => void; c?: string; nut?: ReactNode; disabled?: boolean
}) {
  const [o, setO] = useState<{ x: number; y: number; w: number } | null>(null)
  const goc = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const m = menu.current
    if (!o || !m) return
    const r = goc.current!.getBoundingClientRect()
    m.style.left = Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8)) + 'px'
    m.style.top = (r.bottom + 4 + m.offsetHeight > innerHeight - 8 ? Math.max(8, r.top - 4 - m.offsetHeight) : r.bottom + 4) + 'px'
    ;(m.querySelector<HTMLElement>('[aria-checked="true"]') ?? m.querySelector<HTMLElement>('button'))?.focus()
  }, [o])
  useEffect(() => {
    if (!o) return
    const ngoai = (e: Event) => { if (!menu.current?.contains(e.target as Node) && !goc.current?.contains(e.target as Node)) setO(null) }
    document.addEventListener('pointerdown', ngoai)
    document.addEventListener('scroll', ngoai, true)
    window.addEventListener('resize', ngoai)
    return () => { document.removeEventListener('pointerdown', ngoai); document.removeEventListener('scroll', ngoai, true); window.removeEventListener('resize', ngoai) }
  }, [o])
  const phim = (e: KeyboardEvent) => {
    e.stopPropagation()
    if (e.key === 'Escape' || e.key === 'Tab') { setO(null); goc.current?.focus() }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const b = [...menu.current!.querySelectorAll('button')], k = b.indexOf(document.activeElement as HTMLButtonElement)
    b[(k + (e.key === 'ArrowDown' ? 1 : -1) + b.length) % b.length].focus()
  }
  return (
    <span style={{ display: 'contents' }} onClick={e => e.stopPropagation()}>
      <button ref={goc} type="button" className={c} disabled={disabled} aria-haspopup="menu" aria-expanded={!!o} {...hint(nhan)}
        onClick={() => { const r = goc.current!.getBoundingClientRect(); setO(o ? null : { x: r.left, y: r.bottom, w: r.width }) }}>
        {nut ?? <>{ds.find(x => x[0] === val)?.[1] ?? nhan}<ChevronDown size={14} /></>}
      </button>
      {o && <div ref={menu} role="menu" aria-label={nhan} className="menu" style={{ left: o.x, top: o.y, minWidth: Math.max(180, o.w) }} onKeyDown={phim}>
        {ds.map(([k, t]) => <button key={k} type="button" role="menuitemradio" aria-checked={k === val} onClick={() => { setO(null); goc.current?.focus(); onChon(k) }}>{t}{k === val && <Check size={15} />}</button>)}
      </div>}
    </span>
  )
}

/** Hỏi lại trước việc khó đảo ngược. Mặc định đứng ở nút Hủy để lỡ Enter cũng không chạy. */
export function Hoi({ ten, children, nut, xoa, ban, onOk, onHuy }: { ten: string; children: ReactNode; nut: string; xoa?: boolean; ban?: boolean; onOk: () => void; onHuy: () => void }) {
  const { L } = useL()
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return (
    <dialog ref={ref} className="hop" aria-label={ten} onCancel={e => { e.preventDefault(); if (!ban) onHuy() }}>
      <form onSubmit={e => { e.preventDefault(); if (!ban) onOk() }}>
        <h2>{ten}</h2><div>{children}</div>
        <footer><button type="button" autoFocus className="nut" disabled={ban} onClick={onHuy}>{L('Hủy', 'Cancel')}</button><button className={`nut ${xoa ? 'do' : 'chinh'}`} disabled={ban}>{ban ? L('Đang làm…', 'Working…') : nut}</button></footer>
      </form>
    </dialog>
  )
}

export const HinhMay = ({ d, c = 18 }: { d: Device; c?: number }) => {
  if (d.type === 'laptop') return <Laptop size={c} />
  if (d.type === 'hdd') return <HardDrive size={c} />
  if (d.type === 'video' || d.type === 'camera') return <Film size={c} />
  return /ipad|\bSM-[XT]\d|tablet/i.test(`${d.name} ${d.info?.model ?? ''}`) ? <Tablet size={c} /> : <Smartphone size={c} />
}

export function NhanCDS({ sy }: { sy?: SyncState }) {
  const { L } = useL()
  if (sy?.state === 'sending') return <span className="nhan">{sy.status === 'pending' ? L('Chờ gửi', 'Queued') : L('Đang gửi ', 'Sending ') + Math.min(100, Math.round((100 * sy.sent) / Math.max(1, sy.total))) + '%'}</span>
  if (sy?.state === 'done') return <span className="nhan tot">{L('Đã đồng bộ', 'Synced')}</span>
  if (sy?.status === 'error') return <span className="nhan loi">{L('Gửi lỗi', 'Send failed')}</span>
  return <span className="nhan cho">{sy?.status === 'done' ? L('Cần đồng bộ lại', 'Resync needed') : L('Chưa đồng bộ', 'Not synced')}</span>
}

// ---- bảng thiết bị ----
export function BangMay({ ds, syncs, chu, trangThai, chon, onChon, onXem, tenMay, than }: {
  ds: Device[]; syncs: Record<string, SyncState>; chu: (d: Device) => ReactNode; trangThai: (d: Device) => ReactNode
  chon?: Device; onChon?: (d: Device) => void; onXem?: (d: Device) => void; tenMay?: (d: Device) => ReactNode; than?: React.Ref<HTMLDivElement>
}) {
  const { L, so, gb, lang } = useL()
  return (
    <div className="than" ref={than}><table>
      <colgroup><col /><col className="an-hep" style={{ width: 148 }} /><col className="an-hep" style={{ width: 104 }} /><col className="an-nho" style={{ width: 164 }} /><col className="cot-dai" style={{ width: onXem ? 220 : 180 }} /><col style={{ width: 76 }} /><col style={{ width: 92 }} /><col className="an-hep" style={{ width: 118 }} /><col style={{ width: 136 }} />{onXem && <col style={{ width: 122 }} />}</colgroup>
      <thead><tr><th>{L('Thiết bị', 'Device')}</th><th className="an-hep">{L('Mã máy', 'Model')}</th><th className="an-hep">{L('Hệ điều hành', 'OS')}</th><th className="an-nho">{L('Chủ sở hữu', 'Owner')}</th><th>{L('Thành phần dữ liệu', 'Data mix')}</th><th className="p">{L('Tệp', 'Files')}</th><th className="p">{L('Dung lượng', 'Size')}</th><th className="an-hep">{L('Thu', 'Acquired')}</th><th>CDS</th>{onXem && <th />}</tr></thead>
      <tbody>{ds.map(d => (
        <tr key={d.id ?? d.name} {...(onChon ? { 'data-chon': '', tabIndex: 0, 'aria-selected': d === chon, onClick: () => onChon(d), onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' && e.target === e.currentTarget) onChon(d) } } : {})}>
          <td><div className="may"><HinhMay d={d} /><span className="cat" title={d.name}>{tenMay?.(d) ?? <b>{trDeviceName(d.name, lang)}</b>}</span></div></td>
          <td className="an-hep">{d.info?.model || <span className="mo">{L('Chưa đọc được', 'Unknown')}</span>}</td>
          <td className="an-hep">{d.info?.os || <span className="mo">{L('Chưa đọc được', 'Unknown')}</span>}</td>
          <td className="an-nho">{chu(d)}</td><td><Dai o={nhom(d.app_counts)} ct={d.app_counts} /></td>
          <td className="p so">{so(d.count || d.raw_count || 0)}</td><td className="p so">{gb(d.size || d.raw_size || 0)}</td>
          <td className="an-hep">{trangThai(d)}</td><td><NhanCDS sy={syncs[d.name]} /></td>
          {onXem && <td className="p"><button type="button" className="lk" onClick={e => { e.stopPropagation(); onXem(d) }}>{L('Xem chứng cứ', 'View evidence')}</button></td>}
        </tr>
      ))}</tbody>
    </table></div>
  )
}

/** Mỗi cột một máy; thanh màu là tỷ lệ trong chính máy đó. */
export function SoSanh({ ds, chon }: { ds: Device[]; chon?: Device }) {
  const { vi, L, so, lang } = useL()
  const cong = congMay(ds), hang = Object.keys(cong).sort((a, b) => cong[b] - cong[a]), t = ds.map(d => tong(Object.values(d.app_counts ?? {})))
  if (!hang.length) return <div className="trong"><p>{L('Chưa có dữ liệu để so sánh. Thu và trích xuất xong thì số liệu hiện ở đây.', 'Nothing to compare yet. Figures appear once extraction finishes.')}</p></div>
  return (
    <div className="than"><table className="ss" style={{ minWidth: 192 + ds.length * 118 }}>
      <colgroup><col style={{ width: 192 }} />{ds.map(d => <col key={d.id ?? d.name} />)}</colgroup>
      <thead><tr><th>{L('Loại dữ liệu', 'Data type')}</th>{ds.map(d => <th key={d.id ?? d.name} aria-selected={d === chon}><span className="cat" style={{ display: 'block' }} title={d.name}>{trDeviceName(d.name, lang).replace(/_/g, '_\u200b')}</span></th>)}</tr></thead>
      <tbody>{hang.map(k => { const [a, b, m, Ic] = muc(k); const ten = vi ? a : b; return (
        <tr key={k}><td><span className="loai"><Ic size={16} style={{ color: `var(--${m})` }} />{ten}</span></td>{ds.map((d, j) => {
          const v = d.app_counts?.[k] ?? 0, p = t[j] ? (v / t[j]) * 100 : 0
          return <td key={d.id ?? d.name} aria-selected={d === chon}><div className="ov" data-hint={v ? `${ten}: ${p.toLocaleString(vi ? 'vi-VN' : 'en-US', { maximumFractionDigits: 1 })}% ${L('số mục trong máy này', 'of items on this device')}` : undefined}><span className={`so ${v ? '' : 'khong'}`}>{so(v)}</span><u><i style={mau(m, { width: `${v ? Math.max(p, 0.6) : 0}%` })} /></u></div></td>
        })}</tr>) })}</tbody>
    </table></div>
  )
}

// ---- phiên thu, nhật ký ----
export function useNhatKy(caseName?: string, lamLai = '') {
  const [phien, setPhien] = useState<SessionItem[]>([])
  const [nk, setNk] = useState<AuditEntry[]>([])
  useEffect(() => {
    let alive = true
    const c = caseName === '__all__' ? undefined : caseName
    api.sessions(c).then(r => alive && setPhien([...r].sort((a, b) => b.started_at.localeCompare(a.started_at)))).catch(() => {})
    // sync.skip lặp lại mỗi lần quét, không phải việc người dùng làm
    api.audit(200).then(r => alive && setNk(r.filter(x => x.action !== 'sync.skip' && (!c || (x.target ?? '').toLowerCase().includes(c.toLowerCase()))))).catch(() => {})
    return () => { alive = false }
  }, [caseName, lamLai])
  return { phien, nk }
}
const thoiGian = (s: SessionItem, vi: boolean) => {
  if (!s.finished_at) return s.status === 'error' ? (vi ? 'Lỗi' : 'Failed') : (vi ? 'Đang thu' : 'Running')
  const g = Math.max(0, Math.round((Date.parse(s.finished_at) - Date.parse(s.started_at)) / 1000)), p = Math.floor(g / 60)
  return vi ? `${p ? `${p} phút ` : ''}${g % 60} giây` : `${p ? `${p} min ` : ''}${g % 60} s`
}
export function BangPhien({ ds, gon }: { ds: SessionItem[]; gon?: boolean }) {
  const { L, vi, gb } = useL()
  if (!ds.length) return <div className="trong"><p>{L('Chưa có phiên thu nào.', 'No acquisition sessions yet.')}</p></div>
  if (gon) return <div className="than">{ds.map(p => <div className="nk" key={p.id}><span className="so">{gio(p.started_at)}</span><div title={p.error || undefined} style={{ display: 'flex', gap: 8 }}><span className="cat">{p.device} <small style={{ whiteSpace: 'nowrap', display: 'inline-block' }}>{thoiGian(p, vi)}</small></span><span className="so" style={{ marginLeft: 'auto', color: 'inherit', whiteSpace: 'nowrap' }}>{gb(p.bytes)}</span></div></div>)}</div>
  return (
    <div className="than"><table>
      <colgroup><col style={{ width: 112 }} /><col /><col style={{ width: 92 }} /><col style={{ width: 130 }} /></colgroup>
      <thead><tr><th>{L('Bắt đầu', 'Started')}</th><th>{L('Thiết bị', 'Device')}</th><th className="p">{L('Dung lượng', 'Size')}</th><th className="p">{L('Thời gian thu', 'Duration')}</th></tr></thead>
      <tbody>{ds.map(p => <tr key={p.id}><td className="so">{gio(p.started_at)}</td><td title={p.error || p.device}><b>{p.device}</b></td><td className="p so">{gb(p.bytes)}</td><td className="p">{p.status === 'error' ? <span className="nhan loi">{L('Lỗi', 'Failed')}</span> : thoiGian(p, vi)}</td></tr>)}</tbody>
    </table></div>
  )
}
const VIEC: Record<string, [string, string]> = {
  'sync.all_done': ['Đồng bộ xong', 'Sync finished'], 'sync.send': ['Gửi dữ liệu về CDS', 'Sent to CDS'], 'sync.queue': ['Xếp hàng đồng bộ', 'Queued for sync'], 'sync.error': ['Đồng bộ lỗi', 'Sync failed'],
  'acq.done': ['Thu dữ liệu xong', 'Acquisition finished'], 'acq.error': ['Thu dữ liệu lỗi', 'Acquisition failed'], 'parser.done': ['Phân tích dữ liệu xong', 'Parsing finished'], 'device.image': ['Bắt đầu tạo ảnh thiết bị', 'Imaging started'],
  'device.create': ['Thêm thiết bị', 'Device added'], 'device.rename': ['Đổi tên thiết bị', 'Device renamed'], 'device.delete': ['Xóa thiết bị', 'Device deleted'], 'case.create': ['Tạo hồ sơ', 'Case created'], 'case.rename': ['Đổi tên hồ sơ', 'Case renamed'],
  'device.assign_subject': ['Gán chủ sở hữu', 'Owner assigned'], 'device.extract': ['Trích xuất dữ liệu', 'Data extracted'], 'device.package': ['Đóng gói dữ liệu', 'Data packaged'], 'package.create': ['Tạo gói dữ liệu', 'Package created'], 'device.screen_agent': ['Cài trình hỗ trợ màn hình', 'Screen agent'],
  'laptop.acquire': ['Thu dữ liệu laptop', 'Laptop acquisition'], 'video.capture': ['Thu video', 'Video capture'], 'pull.start': ['Bắt đầu sao chép', 'Copy started'], 'phone.connect': ['Cắm điện thoại', 'Phone connected'], 'phone.disconnect': ['Rút điện thoại', 'Phone disconnected'], 'file.delete': ['Xóa tệp', 'File deleted'], 'trash.purge': ['Dọn thùng rác', 'Trash emptied'],
  'case.update': ['Sửa hồ sơ', 'Case edited'], 'case.delete': ['Xóa hồ sơ', 'Case deleted'], 'subject.create': ['Thêm đối tượng', 'Subject added'], 'subject.update': ['Sửa đối tượng', 'Subject edited'], 'subject.delete': ['Xóa đối tượng', 'Subject deleted'],
}
export function NhatKy({ ds, trongHoSo }: { ds: AuditEntry[]; trongHoSo?: boolean }) {
  const { vi, L } = useL()
  if (!ds.length) return <div className="trong"><p>{L('Chưa có hoạt động nào.', 'No activity yet.')}</p></div>
  // target = "tên vụ án/thiết bị": đang ở trong hồ sơ thì chỉ cần tên thiết bị
  const ten = (t: string) => (t.includes('/') ? t.slice(t.lastIndexOf('/') + 1) : trongHoSo ? '' : t)
  return <div className="than">{ds.map(x => <div className="nk" key={x.id}><span className="so">{gio(x.created_at)}</span><div title={[x.target, x.detail].filter(Boolean).join('\n')}>{VIEC[x.action]?.[vi ? 0 : 1] ?? x.action} <small>{ten(x.target ?? '')}</small></div></div>)}</div>
}

// ---- cột theo tháng ----
export function CotThang({ by, k = 14, ky = 'gan' }: { by: Stats['by_month']; k?: number; ky?: string }) {
  const { L, so } = useL()
  // ky: 'gan' = k tháng gần nhất, 'nam' = tổng từng năm (10 năm gần nhất), 'YYYY' = 12 tháng của năm đó
  const theoNam = ky === 'nam'
  // khung hẹp: số viết gọn cho khỏi chạm nhau, số đầy đủ vẫn có khi trỏ vào cột
  const gon = (v: number) => v < 1000 ? so(v) : `${so(Math.round(v / 1000))}k`
  const co: Record<string, number> = {}
  for (const x of by) { const t = theoNam ? x.month.slice(0, 4) : x.month; co[t] = (co[t] ?? 0) + x.count }
  const hom = new Date(), hai = (n: number) => String(n).padStart(2, '0')
  const ds = theoNam ? Array.from({ length: 10 }, (_, j) => String(hom.getFullYear() - 9 + j))
    : ky !== 'gan' ? Array.from({ length: 12 }, (_, j) => `${ky}-${hai(j + 1)}`)
    : Array.from({ length: k }, (_, j) => { const d = new Date(hom.getFullYear(), hom.getMonth() - k + 1 + j, 1); return `${d.getFullYear()}-${hai(d.getMonth() + 1)}` })
  const mx = Math.max(1, ...ds.map(t => co[t] ?? 0)), ngoai = tong(by.filter(x => !ds.includes(theoNam ? x.month.slice(0, 4) : x.month)).map(x => x.count))
  return (
    <>
      <div className="cot-thang">{ds.map(t => { const v = co[t] ?? 0, nhanT = theoNam ? t : `${t.slice(5)}/${t.slice(2, 4)}`, truc = ky === 'gan' || theoNam ? nhanT : t.slice(5); return (
        <div key={t} data-hint={`${theoNam ? L('Năm', 'Year') : L('Tháng', 'Month')} ${nhanT}: ${so(v)} ${L('tệp', 'files')}`}><div className="g"><span className="v so"><span className="du">{so(v)}</span><span className="gon">{gon(v)}</span></span><i style={{ height: `${(v / mx) * 82}%`, minHeight: v ? 2 : 0 }} /></div><div className="t">{truc}</div></div>) })}</div>
      {ngoai > 0 && <p className="ghi">{L(`${so(ngoai)} tệp mang ngày ngoài khoảng này không vẽ ở đây.`, `${so(ngoai)} files dated outside this range are not drawn.`)}</p>}
    </>
  )
}

/** Khung tệp theo thời gian, chọn được khoảng xem. Chưa có số liệu thì hiện `trong`. */
export function KhungThang({ by, k, trong, dem, c }: { by?: Stats['by_month']; k: number; trong: ReactNode; dem?: ReactNode; c?: string }) {
  const { L } = useL()
  const [ky, setKy] = useState('gan')
  const nam = [...new Set((by ?? []).map(x => x.month.slice(0, 4)))].sort().reverse()
  const chon: [string, string][] = [['gan', L(`${k} tháng gần nhất`, `Last ${k} months`)], ['nam', L('Tổng theo năm', 'Totals by year')], ...nam.map(y => [y, L(`Năm ${y}`, `Year ${y}`)] as [string, string])]
  return (
    <Khung ten={L('Tệp theo thời gian tạo', 'Files by date created')} dem={dem} c={c} phai={by && <ChonMuc nhan={L('Khoảng thời gian', 'Period')} val={ky} ds={chon} onChon={setKy} c="lk" />}>
      {by ? <CotThang by={by} k={k} ky={ky} /> : trong}
    </Khung>
  )
}

export const ROLE_META: Record<SubjectRole, { vi: string; en: string }> = {
  suspect: { vi: 'Bị can', en: 'Suspect' },
  related: { vi: 'Liên quan', en: 'Related' },
  victim: { vi: 'Nạn nhân', en: 'Victim' },
  other: { vi: 'Khác', en: 'Other' },
}

/** Ảnh xem trước của hồ sơ: bỏ tệp dưới 10 KB (biểu tượng ứng dụng), ảnh hỏng thì gọi `bo`. */
export function useAnh(caseName: string, bat: boolean) {
  const [kq, setKq] = useState<{ ten: string; ds: string[] }>({ ten: '', ds: [] })
  useEffect(() => {
    if (!bat) return
    let alive = true
    api.files({ kind: 'image', limit: 200, collection: caseName }).then(r => { const that = r.items.filter(f => f.size > 10_000); if (alive) setKq({ ten: caseName, ds: (that.length ? that : r.items).flatMap(f => f.thumb_url ?? []) }) }).catch(() => {})
    return () => { alive = false }
  }, [caseName, bat])
  const bo = (u: string) => setKq(k => ({ ...k, ds: k.ds.filter(x => x !== u) }))
  return [kq.ten === caseName ? kq.ds : [], bo] as const
}

// ---- bản đồ dữ liệu ----
type O = { k: string; v: number }
/** Chia hình chữ nhật thành các ô theo diện tích, giữ ô gần vuông (squarify). */
export function chiaO<T extends O>(ds: T[], x: number, y: number, w: number, h: number) {
  const ra: (T & { x: number; y: number; w: number; h: number })[] = [], t = tong(ds.map(d => d.v)), con = ds.map(d => ({ ...d, s: (d.v / t) * w * h }))
  while (con.length) {
    const ngan = Math.min(w, h)
    const te = (r: typeof con) => { const s = tong(r.map(d => d.s)); return Math.max(...r.map(d => Math.max((ngan * ngan * d.s) / (s * s), (s * s) / (ngan * ngan * d.s)))) }
    let k = 1
    while (k < con.length && te(con.slice(0, k + 1)) <= te(con.slice(0, k))) k++
    const hang = con.splice(0, k), day = tong(hang.map(d => d.s)) / ngan
    let p = 0
    for (const d of hang) { const l = d.s / day; ra.push(w >= h ? { ...d, x, y: y + p, w: day, h: l } : { ...d, x: x + p, y, w: l, h: day }); p += l }
    if (w >= h) { x += day; w -= day } else { y += day; h -= day }
  }
  return ra
}
export function BanDo({ may, caseName, onMo }: { may: Device[]; caseName: string; onMo: (loai?: string) => void }) {
  const { vi, L, so, lang } = useL()
  const ref = useRef<HTMLDivElement>(null)
  const [co, setCo] = useState<[number, number]>([0, 0])
  useEffect(() => {
    const el = ref.current!, ro = new ResizeObserver(() => setCo([el.clientWidth, el.clientHeight]))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const cong = useMemo(() => congMay(may), [may])
  const [anh, boAnh] = useAnh(caseName, (cong.photo ?? 0) > 0)
  const all = Object.entries(cong).sort((a, b) => b[1] - a[1]), t = tong(all.map(x => x[1]))
  const to = all.filter(([, v]) => v >= t * 0.005), be = all.filter(([, v]) => v < t * 0.005), san = t * Math.max(0.018, 5600 / Math.max(1, co[0] * co[1]))
  // ô nhỏ nới tối thiểu cho đọc được chữ; số in trên ô là số thật
  const ds = [...to.map(([k, v]) => ({ k, that: v, v: Math.max(v, san), ghi: '' })), ...(be.length ? [{ k: '', that: tong(be.map(b => b[1])), v: san, ghi: be.map(([k, v]) => `${muc(k)[vi ? 0 : 1]} ${so(v)}`).join(', ') }] : [])]
  return (
    <div className="bd" ref={ref}>{co[0] > 0 && co[1] > 0 && t > 0 && chiaO(ds, 0, 0, co[0] + 2, co[1] + 2).map(o => {
      const [a, b, m, Ic, loai]: Muc = o.k ? muc(o.k) : ['Mục nhỏ', 'Small items', 'khac', Shapes]
      const w = o.w - 2, h = o.h - 2, ten = vi ? a : b, lon = o.k === 'photo' && w > 200 && h > 120
      const cot = Math.max(3, Math.round(w / 96)), hang = Math.max(1, Math.round((h - 40) / 96))
      const coDs = !lon && h > 60 + may.length * 24 && w > 150
      // đủ chỗ thì vẽ biểu tượng lớn ở giữa ô, chật thì đặt nhỏ trước tên
      const hinh = !lon && h - 62 - (coDs ? may.length * 22 + 16 : 0) >= 30 && w >= 60
      const goc = !lon && !hinh && !coDs && h >= 68 && w >= 90
      // ít ảnh hơn số ô lưới thì bớt hàng/cột, không để lưới hở
      const cotAnh = Math.max(1, Math.min(cot, anh.length)), hangAnh = Math.max(1, Math.min(hang, Math.floor(anh.length / cotAnh)))
      return (
        <button key={o.k} type="button" className={lon ? 'to' : w < 130 || h < 60 ? 'nho' : ''} style={mau(m, { left: o.x, top: o.y, width: w, height: h })}
          data-hint={`${ten}: ${so(o.that)}${o.ghi ? `. ${o.ghi}` : ''}. ${loai ? L('Bấm để mở trong Tìm kiếm', 'Click to open in Search') : L('Bấm để mở Chứng cứ', 'Click to open Evidence')}`} onClick={() => onMo(loai)}>
          <span className="ten"><b>{!hinh && !goc && <Ic className="bieu-nho" size={14} aria-hidden />}{ten}</b><span className="so">{so(o.that)}</span></span>
          {hinh && <span className="bieu" aria-hidden><Ic strokeWidth={1.4} /></span>}
          {goc && <Ic className="bieu-goc" size={18} aria-hidden />}
          {lon && anh.length > 0 && <div className="kham sensitive" style={{ gridTemplate: `repeat(${hangAnh},minmax(0,1fr))/repeat(${cotAnh},minmax(0,1fr))` }}>{anh.slice(0, cotAnh * hangAnh).map(u => <img key={u} src={u} alt="" loading="lazy" onError={() => boAnh(u)} />)}</div>}
          {coDs && <span className="tm">{may.map(d => <Fragment key={d.id ?? d.name}><span><span className="cat">{trDeviceName(d.name, lang).replace(/_/g, '_\u200b')}</span><span className="so">{so(d.app_counts?.[o.k] ?? 0)}</span></span></Fragment>)}</span>}
        </button>
      )
    })}</div>
  )
}

// ---- việc cần xử lý: chỉ suy từ dữ liệu có thật ----
export type Viec = { k: 'doituong' | 'gan' | 'dongbo' | 'thu' | 'loi'; ten: string; ghi: string }
export function useViec(subjects: Subject[], may: Device[], syncs: Record<string, SyncState>, loiChiMuc: number): Viec[] {
  const { L, so } = useL()
  const chuaGan = may.filter(d => d.subject_id == null), doDang = may.filter(d => d.stage && d.stage !== 'done'), chuaGui = may.filter(d => d.stage !== 'new' && !['done', 'sending'].includes(syncs[d.name]?.state ?? 'none'))
  const ten = (ds: Device[]) => ds.slice(0, 3).map(d => d.name).join(', ') + (ds.length > 3 ? ` +${ds.length - 3}` : '')
  const ra: Viec[] = []
  if (!subjects.length) ra.push({ k: 'doituong', ten: L('Chưa có đối tượng nào', 'No subjects yet'), ghi: L('Thêm để gán chủ sở hữu cho máy', 'Add one to assign device owners') })
  if (chuaGan.length) ra.push({ k: 'gan', ten: L(`${chuaGan.length} thiết bị chưa gán chủ sở hữu`, `${chuaGan.length} devices without an owner`), ghi: ten(chuaGan) })
  if (doDang.length) ra.push({ k: 'thu', ten: L(`${doDang.length} thiết bị chưa thu xong`, `${doDang.length} devices not fully acquired`), ghi: ten(doDang) })
  if (chuaGui.length) ra.push({ k: 'dongbo', ten: L(`${chuaGui.length} thiết bị cần đồng bộ CDS`, `${chuaGui.length} devices to sync with CDS`), ghi: L('Chưa gửi, hoặc có tệp mới sau lần gửi', 'Never sent, or new files since last sync') })
  if (loiChiMuc) ra.push({ k: 'loi', ten: L(`${so(loiChiMuc)} tệp lỗi khi lập chỉ mục`, `${so(loiChiMuc)} files failed to index`), ghi: L('Không tìm được nội dung bên trong', 'Their contents cannot be searched') })
  return ra
}
const HINH_VIEC = { doituong: Users, gan: Smartphone, thu: Smartphone, dongbo: RefreshCw, loi: FileWarning }
export function DsViec({ ds, nut }: { ds: Viec[]; nut?: (v: Viec) => ReactNode }) {
  const { L } = useL()
  if (!ds.length) return <div className="trong"><Check size={20} /><p>{L('Không còn việc nào cần xử lý.', 'Nothing needs attention.')}</p></div>
  return <div className="than">{ds.map(v => { const Ic = HINH_VIEC[v.k]; return <div key={v.k} className={`viec ${v.k === 'loi' ? 'loi' : ''}`}><Ic size={18} /><div><b>{v.ten}</b><small className="cat">{v.ghi}</small></div>{nut?.(v)}</div> })}</div>
}
/** Số liệu /api/stats là của toàn hệ thống: chỉ dùng cho một hồ sơ khi hệ thống chỉ có đúng một hồ sơ. */
export function useStats() {
  const [s, setS] = useState<Stats | null>(null)
  useEffect(() => { let alive = true; api.stats().then(r => alive && setS(r)).catch(() => {}); return () => { alive = false } }, [])
  return s
}
export function NhanThu({ d }: { d: Device }) {
  const { L } = useL()
  const [chu, c] = d.stage === 'done' ? [L('Đã xong', 'Done'), 'tot'] : d.stage === 'partial' ? [L('Dở dang', 'Partial'), 'cho'] : d.stage === 'imaged' ? [L('Đã đóng gói', 'Imaged'), ''] : [L('Mới', 'New'), '']
  return <span className={`nhan ${c}`}>{chu}</span>
}
