import { buildBattery, GAP_HOURS } from '../data'
import { DAY, HOUR, isoDay, parseTs } from '../time'
import type { BatteryRow } from '../data'
import type { DeviceRecord } from '../types'
import { parseWifi } from '../wifi'
import { clock } from './model'
import type { DeviceView, MapPoint, Stats } from './types'

export interface Stretch { a: number; b: number }
/** Một mốc trong ngày. */
export interface Tick { t: number; text: string }
export interface DayStory {
  start: number               // 0 giờ của ngày
  stats: Stats | null         // null = máy không có bản ghi nào trong ngày
  used: { from: number; to: number; sure: boolean } | null   // lần đầu và lần cuối; sure = theo lần mở khoá, không thì theo lần màn hình bật (có thể do thông báo)
  onMs: number                // tổng thời gian biết chắc màn hình bật
  screen: Stretch[]
  unlocks: Tick[]
  walks: Tick[]
  calls: Tick[]
  messages: Tick[]
  charges: Tick[]
  joins: Tick[]               // Wi-Fi nối được, text là tên mạng
  battery: BatteryRow[]
}

const BATTERY = new Set(['battery_level', 'battery_temp', 'screen'])

/** Mọi việc của một máy trong một ngày, theo giờ. */
export function storyOf(view: DeviceView, day: string): DayStory {
  const start = parseTs(day) ?? 0, end = start + DAY
  const near: DeviceView['full']['points'] = []   // kèm ngày trước và vài giờ sau, để biết màn hình đang bật hay tắt lúc 0 giờ và 24 giờ
  const ticks: Record<string, Tick[]> = { unlock: [], steps: [], call: [], sms: [], charge: [] }
  const lit: number[] = []
  const joins: Tick[] = []
  // Loại theo ngày trước khi đọc giờ: một máy có thể có cả trăm nghìn bản ghi
  const wanted = new Set([isoDay(start - DAY), day, isoDay(end)]), after = end + GAP_HOURS * HOUR
  for (const p of view.full.points) {
    if (p.cached || !wanted.has(p.ts.slice(0, 10))) continue
    const t = clock(p.ts)
    if (t === null || t < start - DAY || t >= after) continue
    if (BATTERY.has(p.metric)) near.push(p)
    if (t < start || t >= end) continue
    if (p.metric === 'screen' && p.value === 1) lit.push(t)
    if (p.metric === 'wifi') { const j = parseWifi(p); if (j.result === 'ok' && j.ssid) joins.push({ t, text: j.ssid }) }
    // Đoạn đi bộ có 0 bước không phải là đi bộ
    if (Object.hasOwn(ticks, p.metric) && !(p.metric === 'steps' && !p.value)) ticks[p.metric].push({ t, text: p.metric === 'steps' ? String(p.value) : p.text })
  }
  for (const list of Object.values(ticks)) list.sort((a, b) => a.t - b.t)
  joins.sort((a, b) => a.t - b.t)
  const { rows, spans } = buildBattery(near)
  const screen = spans.filter(s => s.state === 'on' && s.to > start && s.from < end).map(s => ({ a: Math.max(s.from, start), b: Math.min(s.to, end) }))
  const sure = ticks.unlock.length > 0
  const moments = sure ? ticks.unlock.map(u => u.t) : lit
  return {
    start, stats: view.days.get(day) ?? null, screen, onMs: screen.reduce((n, s) => n + s.b - s.a, 0),
    used: moments.length ? { from: Math.min(...moments), to: Math.max(...moments), sure } : null,
    unlocks: ticks.unlock, walks: ticks.steps, calls: ticks.call, messages: ticks.sms, charges: ticks.charge, joins,
    battery: rows.filter(r => r.t >= start && r.t < end),
  }
}

/** Ngày trả lời được nhiều câu hỏi nhất: có dùng máy, có đi bộ, có liên lạc; có vị trí được ưu tiên vì còn xem được trên bản đồ. */
const richness = (s: Stats | undefined) => (!s ? 0
  : Number(s.screenOn !== null || Boolean(s.extra.unlock)) + Number(Boolean(s.steps)) + Number(Boolean(s.extra.call || s.extra.sms)) + (s.locations > 0 ? 2 : 0))

/** Máy có nhiều điều để kể nhất trong ngày; không máy nào có bản ghi thì null. */
export function bestDevice(views: DeviceView[], day: string): DeviceView | null {
  const had = views.filter(v => v.days.has(day))
  return had.length ? had.reduce((a, b) => (richness(b.days.get(day)) > richness(a.days.get(day)) ? b : a)) : null
}
/** Ngày mở đầu; bằng nhau thì lấy ngày gần đây nhất. days đã xếp tăng dần. */
export function bestDay(views: DeviceView[], days: string[]): string {
  let best = '', top = -1
  for (const d of days) {
    const n = views.reduce((a, v) => a + richness(v.days.get(d)), 0)
    if (n >= top) { best = d; top = n }
  }
  return best
}

export interface Person { id: string; name: string; calls: number; messages: number }
/** Người liên lạc nhiều nhất trong ngày. Cùng một số thì gọi và nhắn tính chung. */
export function peopleOf(calls: DeviceRecord[], messages: DeviceRecord[], day: string): Person[] {
  const m = new Map<string, Person>()
  const add = (list: DeviceRecord[], key: 'calls' | 'messages') => {
    for (const r of list) {
      if (r.ts.slice(0, 10) !== day) continue
      const p = m.get(r.thread) ?? { id: r.thread, name: '', calls: 0, messages: 0 }
      p.name = r.name || p.name || r.number
      p[key]++
      m.set(r.thread, p)
    }
  }
  add(calls, 'calls'); add(messages, 'messages')
  return [...m.values()].sort((a, b) => b.calls + b.messages - a.calls - a.messages)
}

export const kindCount = (points: MapPoint[], kind: 'device' | 'photo' | 'place') => points.filter(p => p.loc.kind === kind).length
