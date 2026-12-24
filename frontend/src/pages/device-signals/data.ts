import { DAY, HOUR, isoDay, parseTs } from './time'
import type { DayRange, SignalDay, SignalDevice, SignalPoint, Tr } from './types'

export const metricLabel = (m: string, L: Tr): string => ({
  battery_level: L('Mức pin', 'Battery level'),
  battery_temp: L('Nhiệt độ pin', 'Battery temperature'),
  device_temp: L('Nhiệt độ linh kiện', 'Component temperature'),
  screen: L('Màn hình bật/tắt', 'Screen on/off'),
  wifi: L('Kết nối Wi-Fi', 'Wi-Fi connections'),
  net_rx: L('Dữ liệu nhận', 'Data received'),
  net_tx: L('Dữ liệu gửi', 'Data sent'),
  steps: L('Số bước', 'Steps'),
  distance: L('Quãng đường', 'Distance'),
  floors: L('Số tầng đã leo', 'Floors climbed'),
  locations: L('Vị trí', 'Locations'),
  app_front: L('Ứng dụng lúc pin yếu', 'App on screen at low battery'),
  app_use: L('Lượt mở ứng dụng', 'App openings'),
  call: L('Cuộc gọi', 'Calls'),
  sms: L('Tin nhắn', 'Messages'),
  notification: L('Thông báo', 'Notifications'),
  bluetooth: 'Bluetooth',
  unlock: L('Mở khoá', 'Unlocks'),
  charge: L('Cắm sạc', 'Charging'),
  location_use: L('Ứng dụng dùng định vị', 'Apps using location'),
  humidity: L('Độ ẩm', 'Humidity'),
  ambient_temp: L('Nhiệt độ môi trường', 'Ambient temperature'),
}[m] ?? m)

const inRange = (ts: string, r: DayRange) => {
  if (!r.from && !r.to) return true
  const d = (ts || '').slice(0, 10)
  return /^\d{4}-/.test(d) && (!r.from || d >= r.from) && (!r.to || d <= r.to)
}
export const filterDevice = (d: SignalDevice, r: DayRange): SignalDevice => ({
  ...d,
  points: d.points.filter(p => p.cached || inRange(p.ts, r)),   // lưu đệm: không rõ giờ đo nên không lọc theo ngày
  locations: d.locations.filter(p => inRange(p.ts, r)),
  daily: d.daily.filter(p => inRange(p.date, r)),
})

/** Ngày đầu và ngày cuối có dữ liệu. */
export function dayExtent(devices: SignalDevice[]): DayRange {
  let from = '', to = ''
  const see = (s: string) => {
    if (parseTs(s) === null) return
    const d = s.slice(0, 10)
    if (!from || d < from) from = d
    if (!to || d > to) to = d
  }
  for (const d of devices) {
    d.points.forEach(p => { if (!p.cached) see(p.ts) }); d.locations.forEach(p => see(p.ts)); d.daily.forEach(p => see(p.date))
  }
  return { from, to }
}

/** batterystats chỉ ghi khi có thay đổi. Quá ngần này không có bản ghi nào thì coi là không biết, và ngắt nét. */
export const GAP_HOURS = 3

export interface BatteryRow {
  t: number
  level: number | null
  temp: number | null
  levelRec: boolean   // có bản ghi đúng lúc này; false = giữ từ bản ghi trước
  tempRec: boolean
}
export type ScreenState = 'on' | 'off' | 'unknown'
export interface ScreenSpan { from: number; to: number; state: ScreenState }

/** Mức pin, nhiệt độ và màn hình dùng chung một dãy mốc giờ, nên các biểu đồ có cùng trục thời gian. */
export function buildBattery(points: SignalPoint[]) {
  const evs = points
    .filter(p => p.metric === 'battery_level' || p.metric === 'battery_temp' || p.metric === 'screen')
    .map(p => ({ t: parseTs(p.ts), m: p.metric, v: p.value }))
    .filter((e): e is { t: number; m: string; v: number } => e.t !== null && e.v !== null)
    .sort((a, b) => a.t - b.t)
  const rows: BatteryRow[] = []
  const spans: ScreenSpan[] = []
  let level: number | null = null, temp: number | null = null
  let state: ScreenState = 'unknown', since = evs[0]?.t ?? 0
  const close = (to: number) => { if (to > since) spans.push({ from: since, to, state }); since = to }
  let prev: number | null = null
  for (const e of evs) {
    if (prev !== null && e.t - prev > GAP_HOURS * HOUR) {
      close(prev)
      state = 'unknown'
      close(e.t)
      level = temp = null
      rows.push({ t: prev + 1, level, temp, levelRec: false, tempRec: false })
    }
    let row = rows[rows.length - 1]
    if (!row || row.t !== e.t) {
      row = { t: e.t, level, temp, levelRec: false, tempRec: false }
      rows.push(row)
    }
    if (e.m === 'battery_level') { row.level = level = e.v; row.levelRec = true }
    else if (e.m === 'battery_temp') { row.temp = temp = e.v; row.tempRec = true }
    else {
      const next: ScreenState = e.v ? 'on' : 'off'
      if (next !== state) { close(e.t); state = next }
    }
    prev = e.t
  }
  if (prev !== null) close(prev)
  let domain: [number, number] | null = evs.length ? [evs[0].t, evs[evs.length - 1].t] : null
  if (domain && domain[0] === domain[1]) domain = [domain[0] - HOUR / 2, domain[1] + HOUR / 2]
  return { rows, spans, domain }
}

/** Điểm đứng riêng giữa hai khoảng trống: nét vẽ không hiện được, phải vẽ chấm. */
export const isolated = (rows: BatteryRow[], k: 'level' | 'temp') =>
  rows.filter((r, i) => r[k] !== null && (rows[i - 1]?.[k] ?? null) === null && (rows[i + 1]?.[k] ?? null) === null)

const MAX_SLOTS = 5000   // chặn ngày rác (1970, 2001…) làm trục dài vô lý
export type Slot = { t: number } & Record<string, number | null>

/** Lấp ngày/giờ trống bằng null, để khoảng thiếu hiện ra là khoảng thiếu chứ không dồn cột lại. */
function fill(map: Map<number, Slot>, step: number, empty: Record<string, null>): Slot[] {
  const keys = [...map.keys()].sort((a, b) => a - b)
  if (!keys.length) return []
  const last = keys[keys.length - 1]
  if ((last - keys[0]) / step > MAX_SLOTS) return keys.map(k => map.get(k)!)
  const out: Slot[] = []
  for (let t = keys[0]; t <= last; t += step) out.push(map.get(t) ?? ({ t, ...empty } as Slot))
  return out
}

export function buildDaily(daily: SignalDay[]): Slot[] {
  const m = new Map<number, Slot>()
  for (const d of daily) {
    const t = parseTs(d.date)
    if (t !== null) m.set(t, { t, steps: d.steps ?? null, distance: d.distance ?? null, floors: d.floors ?? null })
  }
  return fill(m, DAY, { steps: null, distance: null, floors: null })
}

export function buildTraffic(points: SignalPoint[]): Slot[] {
  const m = new Map<number, Slot>()
  for (const p of points) {
    if ((p.metric !== 'net_rx' && p.metric !== 'net_tx') || p.value === null) continue
    const raw = parseTs(p.ts)
    if (raw === null) continue
    const t = Math.floor(raw / HOUR) * HOUR
    const s = m.get(t) ?? { t, net_rx: null, net_tx: null }
    s[p.metric] = (s[p.metric] ?? 0) + p.value
    m.set(t, s)
  }
  return fill(m, HOUR, { net_rx: null, net_tx: null })
}

/** Đỉnh trục tròn số; base 1024 cho dung lượng để nhãn ra 2 MB chứ không phải 1,9 MB. */
export function niceMax(v: number, base: 1000 | 1024 = 1000): number {
  if (v <= 0) return 1
  let unit = 1
  if (base === 1024) while (v / unit >= 1024) unit *= 1024
  const x = v / unit
  const p = 10 ** Math.floor(Math.log10(x))
  const n = [1, 2, 4, 5, 8, 10].find(k => k * p >= x) ?? 10
  return n * p * unit
}

export const lastDays = (to: string, n: number): string => {
  const t = parseTs(to)
  return t === null ? '' : isoDay(t - (n - 1) * DAY)
}
