import { apiText } from '../apiText'
import { GAP_HOURS } from '../data'
import { HOUR, parseTs } from '../time'
import type { SignalDevice, SignalPoint, Tr } from '../types'
import { parseWifi } from '../wifi'
import type { DayRange, DeviceView, MapPoint, Moment, Overview, Platform, Reading, Span, Stats } from './types'

const COLORS: Record<Platform, string> = { android: '#0f8a6a', iphone: '#257de0', other: '#d9480f' }

export const platformLabel = (p: Platform, L: Tr): string =>
  p === 'android' ? 'Android' : p === 'iphone' ? 'iPhone' : L('Khác', 'Other')

const APPLE = /\b(?:apple|iphone|ipad|ipod|ios)/i
const ANDROID = /\b(?:android|samsung|galaxy|sm-[a-z]\d|oppo|xiaomi|redmi|poco|huawei|honor|vivo|realme|oneplus|pixel|nokia|tecno|infinix|itel|motorola|vsmart)/i
const ANDROID_SOURCE = /batterystats|thermalservice|netstats|dumpsys|mConnectionEvents/

/** Theo tên máy trước; tên không nói lên gì thì xét nguồn dữ liệu chỉ Android mới có. */
function platformOf(d: SignalDevice): Platform {
  const name = d.device.replace(/_/g, ' ')
  if (APPLE.test(name)) return 'iphone'
  return ANDROID.test(name) || d.points.some(p => ANDROID_SOURCE.test(p.source)) ? 'android' : 'other'
}

/** 10 ký tự đầu của ts (giờ Việt Nam sẵn trong chuỗi); null = không rõ ngày. */
export const dayOf = (ts: string): string | null => (parseTs(ts) === null ? null : ts.slice(0, 10))

const validPos = (lat: number, lon: number) =>
  Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180

const emptyStats = (): Stats => ({
  battery: null, temp: null, screenOn: null, wifi: null, rx: null, tx: null,
  steps: null, distance: null, floors: null, locations: 0, extra: {},
})
const widen = (s: Span | null, v: number): Span => (s ? { lo: Math.min(s.lo, v), hi: Math.max(s.hi, v) } : { lo: v, hi: v })
const plus = (a: number | null, v: number) => (a ?? 0) + v

type Counts = Map<string, number>
const bump = (m: Counts, k: string) => { m.set(k, (m.get(k) ?? 0) + 1) }
/** Nhiều lần nhất trước; bằng nhau thì theo thứ tự xuất hiện. */
const ranked = (m: Counts) => [...m].sort((a, b) => b[1] - a[1]).map(([k]) => k)

/** Số liệu đang cộng dồn, kèm số lần gặp của tên mạng và text. */
export interface Tally { s: Stats; names: Counts; texts: Map<string, Counts> }
export const newTally = (): Tally => ({ s: emptyStats(), names: new Map(), texts: new Map() })
function finish({ s, names, texts }: Tally): Stats {
  if (s.wifi) s.wifi.names = ranked(names)
  for (const [metric, m] of texts) s.extra[metric].top = ranked(m).slice(0, 3)
  return s
}

const VALUED = new Set(['battery_level', 'battery_temp', 'screen', 'net_rx', 'net_tx'])
// device_temp không vào số liệu chung; bước chân, quãng đường, số tầng lấy từ daily
// app_use, app_front: người dùng yêu cầu ẩn lượt mở ứng dụng và ứng dụng lúc pin yếu
const SKIPPED = new Set(['device_temp', 'app_use', 'app_front', 'steps', 'distance', 'floors'])

/** Bản ghi có góp số liệu hay không. Giá trị null là không có số đo; sự kiện thì tự nó là bản ghi. */
export const counts = (p: SignalPoint) => !SKIPPED.has(p.metric) && (!VALUED.has(p.metric) || (p.value !== null && p.value !== undefined))

export function addPoint({ s, names, texts }: Tally, p: SignalPoint) {
  if (p.metric === 'wifi') {
    s.wifi ??= { ok: 0, fail: null, names: [] }
    const { result, ssid, secs } = parseWifi(p)
    if (result === 'fail' || secs !== null) s.wifi.fail ??= 0   // nguồn có ghi cả lần lỗi
    // Cùng cách đếm với đầu trang chi tiết: dòng không tách được vẫn tính nếu ghi rõ thành công
    if (result === 'ok' || p.text.endsWith(' · thành công')) s.wifi.ok++
    else if (result === 'fail') s.wifi.fail = (s.wifi.fail ?? 0) + 1
    if (result === 'ok' && ssid) bump(names, ssid)
    return
  }
  const v = p.value ?? null
  if (!VALUED.has(p.metric)) {
    const x = s.extra[p.metric] ??= { count: 0, sum: null, top: [] }
    x.count++
    if (v !== null) x.sum = plus(x.sum, v)
    if (p.text?.trim()) {
      let m = texts.get(p.metric)
      if (!m) texts.set(p.metric, m = new Map())
      bump(m, p.text)
    }
    return
  }
  if (v === null) return
  if (p.metric === 'battery_level') s.battery = widen(s.battery, v)
  else if (p.metric === 'battery_temp') s.temp = widen(s.temp, v)
  else if (p.metric === 'screen') s.screenOn = plus(s.screenOn, v === 1 ? 1 : 0)
  else if (p.metric === 'net_rx') s.rx = plus(s.rx, v)
  else if (p.metric === 'net_tx') s.tx = plus(s.tx, v)
}

/** Đưa từng bản ghi vào các ô mà pick chọn theo ngày của nó (null = không rõ ngày). */
function tally(d: SignalDevice, pick: (day: string | null) => Tally[]) {
  for (const p of d.points) {
    if (!counts(p)) continue
    for (const x of pick(p.cached ? null : dayOf(p.ts))) addPoint(x, p)   // lưu đệm: ts không phải lúc đo
  }
  // Chỉ đếm điểm vẽ được, để số trên thẻ khớp với bản đồ
  for (const p of d.locations) if (validPos(p.lat, p.lon)) for (const x of pick(dayOf(p.ts))) x.s.locations++
  // Mỗi ngày một bản ghi, trùng ngày thì lấy bản sau, giống buildDaily
  const daily = new Map<string, SignalDevice['daily'][number]>()
  for (const r of d.daily) { const day = dayOf(r.date); if (day) daily.set(day, r) }
  for (const [day, r] of daily) for (const k of ['steps', 'distance', 'floors'] as const) {
    const v = r[k]
    if (v === null || v === undefined) continue
    for (const x of pick(day)) x.s[k] = plus(x.s[k], v)
  }
}

function buildStats(d: SignalDevice): { days: Map<string, Stats>; total: Stats } {
  const total = newTally()
  const byDay = new Map<string, Tally>()
  tally(d, day => {
    if (!day) return [total]
    let x = byDay.get(day)
    if (!x) byDay.set(day, x = newTally())
    return [total, x]
  })
  return { total: finish(total), days: new Map([...byDay].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, finish(x)])) }
}

const hasRecord = (s: Stats) => s.locations > 0 || Object.keys(s.extra).length > 0
  || [s.battery, s.temp, s.screenOn, s.wifi, s.rx, s.tx, s.steps, s.distance, s.floors].some(v => v !== null)

const KEEP = 8
const ranges = new WeakMap<DeviceView, Map<string, Stats | null>>()

/** Số liệu trong [from, to], tính cả hai đầu. null = không có bản ghi nào. Bản ghi không rõ ngày chỉ tính khi xem cả kỳ. */
export function statsIn(view: DeviceView, { from, to }: DayRange): Stats | null {
  if (!from && !to) return hasRecord(view.total) ? view.total : null
  if (from && from === to) return view.days.get(from) ?? null
  let cache = ranges.get(view)
  if (!cache) ranges.set(view, cache = new Map())
  const key = `${from}|${to}`
  const hit = cache.get(key)
  if (hit !== undefined) return hit
  const x = newTally(), one = [x], none: Tally[] = []
  tally(view.full, day => (day && (!from || day >= from) && (!to || day <= to) ? one : none))
  const s = finish(x)
  const out = hasRecord(s) ? s : null
  if (cache.size >= KEEP) cache.delete(cache.keys().next().value!)
  cache.set(key, out)
  return out
}

/** Chữ cái đầu có nghĩa của tên máy; trùng hoặc không có chữ thì dùng số thứ tự. */
function markFor(name: string, index: number, taken: Set<string>): string {
  const full = name.normalize('NFC')
  const bare = full.replace(/^\s*apple\b(?:\s+inc\b\.?)?[\s,]*/i, '') || full
  let mark = /\p{L}/u.exec(bare)?.[0].toUpperCase() ?? ''
  for (let n = index + 1; !mark || taken.has(mark); n++) mark = String(n)
  taken.add(mark)
  return mark
}

export function buildOverview(devices: SignalDevice[], L: Tr): Overview {
  const taken = new Set<string>()
  const views = devices.map((d, i): DeviceView => {
    const name = apiText(d.device, L).replace(/_/g, ' ').trim() || L('Máy không rõ tên', 'Unnamed device')
    const platform = platformOf(d)
    return { device: d.device, name, platform, color: COLORS[platform], letter: markFor(name, i, taken), full: d, ...buildStats(d) }
  })
  const points = views.flatMap((view, vi) => view.full.locations.flatMap((loc, i): MapPoint[] =>
    validPos(loc.lat, loc.lon) ? [{ id: `${vi}-${i}`, view, loc, t: parseTs(loc.ts), day: dayOf(loc.ts) }] : []))
  points.sort((a, b) => (a.t === null || b.t === null ? Number(a.t === null) - Number(b.t === null) : a.t - b.t))
  return { views, points, days: [...new Set(views.flatMap(v => [...v.days.keys()]))].sort() }
}

interface Timed<T> { t: number; item: T }
interface Track { battery: Timed<Reading>[]; temp: Timed<Reading>[]; wifi: Timed<{ name: string; ts: string }>[] }
const tracks = new WeakMap<DeviceView, Track>()

/** Mốc có cả giờ; chỉ có ngày thì không biết trước hay sau. */
export const clock = (ts: string) => (/^.{10}[ T]\d{2}:\d{2}/.test(ts || '') ? parseTs(ts) : null)

function trackOf(view: DeviceView): Track {
  const hit = tracks.get(view)
  if (hit) return hit
  const k: Track = { battery: [], temp: [], wifi: [] }
  for (const p of view.full.points) {
    if (p.cached) continue
    const list = p.metric === 'battery_level' ? k.battery : p.metric === 'battery_temp' ? k.temp : null
    if (!list && p.metric !== 'wifi') continue
    const t = clock(p.ts)
    if (t === null) continue
    if (list) {
      if (p.value !== null && p.value !== undefined) list.push({ t, item: { value: p.value, ts: p.ts } })
    } else {
      const { result, ssid } = parseWifi(p)
      if (result === 'ok' && ssid) k.wifi.push({ t, item: { name: ssid, ts: p.ts } })
    }
  }
  for (const list of [k.battery, k.temp, k.wifi]) list.sort((a, b) => a.t - b.t)
  tracks.set(view, k)
  return k
}

/** Bản ghi cuối cùng tại hoặc trước t, không quá GAP_HOURS giờ. */
function latest<T>(list: Timed<T>[], t: number): T | null {
  let lo = 0, hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (list[mid].t <= t) lo = mid + 1
    else hi = mid
  }
  const x = list[lo - 1]
  return x && t - x.t <= GAP_HOURS * HOUR ? x.item : null
}

/** Pin và Wi-Fi gần nhất trước một thời điểm. */
export function nearAt(view: DeviceView, t: number): { battery: Reading | null; wifi: string | null } {
  const k = trackOf(view)
  return { battery: latest(k.battery, t), wifi: latest(k.wifi, t)?.name ?? null }
}

export function momentAt(view: DeviceView, ts: string): Moment {
  const day = dayOf(ts), t = clock(ts)
  const stats = day === null ? null : view.days.get(day) ?? null
  if (t === null) return { battery: null, temp: null, wifi: null, day: stats }
  const k = trackOf(view)
  return { battery: latest(k.battery, t), temp: latest(k.temp, t), wifi: latest(k.wifi, t), day: stats }
}
