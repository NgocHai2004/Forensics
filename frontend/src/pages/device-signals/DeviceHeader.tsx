import { useMemo } from 'react'
import { ArrowDownUp, BatteryMedium, Footprints, MapPin, Smartphone, Sun, Thermometer, TriangleAlert, Wifi } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { fmtSize } from '../../api'
import { apiText } from './apiText'
import { buildDaily, dayExtent, metricLabel } from './data'
import { NoData } from './parts'
import { fmtDate, parseTs, showTs } from './time'
import type { BlockProps, SignalDevice, SignalPoint, Tr } from './types'
import './header.css'

interface Tile { key: string; icon: LucideIcon; label: string; value?: string; unit?: string; context?: string }
type Fmt = (v: number, digits?: number) => string

const MAX_TILES = 6

/** Ngày đầu – ngày cuối; bỏ qua mốc giờ không đọc được. */
function span(stamps: string[]): string {
  let a = Infinity, b = -Infinity
  for (const s of stamps) {
    const t = parseTs(s)
    if (t === null) continue
    if (t < a) a = t
    if (t > b) b = t
  }
  if (a > b) return ''
  return fmtDate(a) === fmtDate(b) ? fmtDate(a) : `${fmtDate(a)} – ${fmtDate(b)}`
}

const having = (points: SignalPoint[], m: string) => points.filter((p): p is SignalPoint & { value: number } => p.metric === m && p.value !== null)
const sum = (vs: number[]) => vs.length ? vs.reduce((a, b) => a + b, 0) : null   // null = không có mẫu nào, khác với 0

/** Ô nào máy có số liệu thì có mặt; value bỏ trống = không có gì trong khoảng ngày đang lọc. */
function buildTiles(d: SignalDevice, device: SignalDevice, L: Tr, n: Fmt): Tile[] {
  const has = (...ms: string[]) => device.points.some(p => ms.includes(p.metric) && p.value !== null)
  const tiles: Tile[] = []

  if (has('battery_level')) {
    const last = having(d.points, 'battery_level').reduce<(SignalPoint & { value: number }) | null>((a, p) => !a || p.ts >= a.ts ? p : a, null)
    tiles.push({ key: 'level', icon: BatteryMedium, label: L('Mức pin ghi nhận cuối', 'Last recorded battery level'),
      ...(last && { value: n(last.value), unit: '%', context: showTs(last.ts) }) })
  }
  if (has('battery_temp')) {
    const ps = having(d.points, 'battery_temp')
    const lo = ps.reduce((a, p) => Math.min(a, p.value), Infinity), hi = ps.reduce((a, p) => Math.max(a, p.value), -Infinity)
    tiles.push({ key: 'temp', icon: Thermometer, label: metricLabel('battery_temp', L),
      ...(ps.length > 0 && { value: lo === hi ? n(lo, 1) : `${n(lo, 1)} – ${n(hi, 1)}`, unit: '°C', context: lo === hi ? L(`${n(ps.length)} lần đo`, `${n(ps.length)} ${ps.length === 1 ? 'reading' : 'readings'}`) : L('Thấp nhất đến cao nhất', 'Lowest to highest') }) })
  }
  if (device.locations.length) {
    tiles.push({ key: 'loc', icon: MapPin, label: L('Điểm vị trí', 'Location points'),
      ...(d.locations.length > 0 && { value: n(d.locations.length), context: span(d.locations.map(p => p.ts)) || L('Không rõ thời điểm', 'Time unknown') }) })
  }
  if (device.points.some(p => p.metric === 'wifi')) {
    const ps = d.points.filter(p => p.metric === 'wifi')
    const ok = ps.filter(p => p.text.endsWith(' · thành công')).length
    tiles.push({ key: 'wifi', icon: Wifi, label: metricLabel('wifi', L),
      ...(ps.length > 0 && { value: n(ps.length), unit: L('lần', ps.length === 1 ? 'time' : 'times'), context: L(`${n(ok)} lần thành công`, `${n(ok)} succeeded`) }) })
  }
  if (has('net_rx', 'net_tx')) {
    const rx = sum(having(d.points, 'net_rx').map(p => p.value)), tx = sum(having(d.points, 'net_tx').map(p => p.value))
    const size = (v: number | null) => v === null ? '—' : fmtSize(Math.round(v))
    const [value, unit] = size((rx ?? 0) + (tx ?? 0)).split(' ')
    tiles.push({ key: 'net', icon: ArrowDownUp, label: L('Dữ liệu nhận và gửi', 'Data received and sent'),
      ...((rx !== null || tx !== null) && { value, unit, context: L(`Nhận ${size(rx)} · Gửi ${size(tx)}`, `Received ${size(rx)} · Sent ${size(tx)}`) }) })
  }
  if (device.daily.some(s => s.steps !== null)) {
    const days = buildDaily(d.daily).map(s => s.steps).filter((v): v is number => v !== null)
    const total = sum(days)
    tiles.push({ key: 'steps', icon: Footprints, label: L('Tổng số bước', 'Total steps'),
      ...(total !== null && { value: n(total), unit: L('bước', 'steps'), context: L(`${n(days.length)} ngày có bản ghi`, `${n(days.length)} ${days.length === 1 ? 'day' : 'days'} with records`) }) })
  }
  // Để cuối: máy có đủ cả 7 loại thì ô này nhường chỗ, dải màn hình vẫn có ở khối pin
  if (has('screen')) {
    const ps = having(d.points, 'screen')
    const on = ps.filter(p => p.value === 1).length
    tiles.push({ key: 'screen', icon: Sun, label: L('Ghi nhận màn hình bật', 'Screen-on records'),
      ...(ps.length > 0 && { value: n(on), unit: L('lần', on === 1 ? 'time' : 'times'), context: span(ps.map(p => p.ts)) }) })
  }
  return tiles.slice(0, MAX_TILES)
}

/** Tên máy, lỗi đọc, các con số chính và phần máy không có dữ liệu. */
export function DeviceHeader({ d, device, L, lang }: BlockProps) {
  const n: Fmt = (v, digits = 0) => v.toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US', { maximumFractionDigits: digits })
  const problems = [...new Set([device.error, ...device.source_errors].filter((e): e is string => Boolean(e)))]
  const trouble = problems.length > 0
  // Có dữ liệu ở đâu thì hiện khối ở đó; phần thiếu gom vào một dòng trên đầu thiết bị
  const lackList = [...device.missing.map(m => metricLabel(m, L)), ...(device.locations.length ? [] : [L('Vị trí', 'Locations')])]
  const lacking = lackList.join(', ')
  const nothing = !device.points.length && !device.locations.length && !device.daily.length
  const period = useMemo(() => { const e = dayExtent([device]); return span([e.from, e.to]) }, [device])
  const tiles = buildTiles(d, device, L, n)

  return (
    <header className="ds-head">
      <div className="ds-head-title">
        <span className="ds-head-icon"><Smartphone size={22} aria-hidden="true" /></span>
        <div>
          <h2>{apiText(device.device, L)}</h2>
          {period && <p>{L('Dữ liệu từ', 'Data from')} {period}</p>}
        </div>
      </div>

      {trouble && (
        <p className="ds-alert" role="alert"><TriangleAlert size={16} aria-hidden="true" />
          <span><b>{nothing ? L('Không đọc được dữ liệu thiết bị này', 'This device’s data could not be read') : L('Một phần dữ liệu thiết bị này không đọc được', 'Some of this device’s data could not be read')}</b>
            {problems.map(e => <span key={e} className="ds-problem">{apiText(e, L)}</span>)}
            {nothing
              ? L('Chưa thể kết luận thiết bị có dữ liệu hay không.', 'This does not tell you whether the device has data.')
              : lacking && <>{L('Chưa có số liệu, có thể do lỗi trên:', 'No readings yet, possibly because of the errors above:')} {lacking}</>}
          </span></p>
      )}

      {nothing && !trouble && <NoData L={L} />}

      {tiles.length > 0 && (
        <dl className="ds-tiles">
          {tiles.map(({ key, icon: Icon, label, value, unit, context }) => (
            <div key={key} className="ds-tile">
              <dt><Icon size={16} aria-hidden="true" />{label}</dt>
              <dd className="ds-figure">{value ?? '—'}{value !== undefined && unit && <> <small>{unit}</small></>}</dd>
              <dd className="ds-context">{value === undefined ? L('Không có dữ liệu trong khoảng ngày đã chọn', 'No data in the selected date range') : context}</dd>
            </div>
          ))}
        </dl>
      )}

      {!trouble && !nothing && lackList.length > 0 && (
        <div className="ds-lack">
          <b>{L('Thiết bị không có dữ liệu:', 'This device has no data for:')}</b>
          <ul>{lackList.map(m => <li key={m}>{m}</li>)}</ul>
        </div>
      )}
    </header>
  )
}
