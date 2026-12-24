import { HOUR } from '../time'
import type { RecordMetric } from '../types'
import { clock } from './model'
import type { DayStory, Tick } from './day'
import type { MapPoint } from './types'

export type MomentKind = 'unlock' | 'screen' | 'walk' | 'place' | 'call' | 'sms' | 'wifi' | 'charge'
/** Một việc đáng chú ý trong ngày. Các bản ghi cùng loại sát nhau gộp làm một. */
export interface KeyMoment {
  id: string
  kind: MomentKind
  t: number
  end: number
  count: number
  text: string            // tên Wi-Fi, loại cuộc gọi, 'first' | 'last' | 'only' với mở khoá, loại vị trí
  points: MapPoint[]      // vị trí của chính mốc này
  near: MapPoint | null   // vị trí của mốc; không có thì vị trí do máy ghi gần giờ nhất trong ngày, để xem lúc đó máy ở quanh đâu
  read?: RecordMetric
}
/** Chỗ đang xem, dùng chung cho danh sách mốc, biểu đồ giờ và bản đồ. */
export interface Focus { t: number; id: string | null }

const MIN = 60_000
const JOIN = 10 * MIN        // trong vòng 10 phút thì coi là một mốc
const WALK = 30 * MIN
const LONG = 10 * MIN        // màn hình bật ngắn hơn thì không đáng thành mốc
export const NEAR = HOUR / 2 // vị trí cách quá 30 phút thì không gắn vào mốc

function bursts<T extends { t: number }>(list: T[], gap: number): T[][] {
  const out: T[][] = []
  for (const x of list) {
    const last = out.at(-1)
    if (last && x.t - last[0].t <= gap) last.push(x)
    else out.push([x])
  }
  return out
}

export function momentsOf(story: DayStory, points: MapPoint[]): KeyMoment[] {
  const out: KeyMoment[] = []
  const timed = points.filter((p): p is MapPoint & { t: number } => p.t !== null && clock(p.loc.ts) !== null)
  const own = timed.filter(p => p.loc.kind === 'device')
  const near = (t: number, end: number) => {
    const off = (p: { t: number }) => Math.max(t - p.t, p.t - end, 0)
    const best = own.reduce<(typeof own)[number] | null>((a, p) => (!a || off(p) < off(a) ? p : a), null)
    return best && off(best) <= NEAR ? best : null
  }
  const add = (kind: MomentKind, t: number, end: number, count: number, text: string, at: MapPoint[] = [], read?: RecordMetric) =>
    out.push({ id: `${kind}-${t}-${text}`, kind, t, end, count, text, points: at, near: at[0] ?? near(t, end), read })
  const kinds = (g: Tick[]) => [...new Set(g.map(x => x.text))].join('|')

  const u = story.unlocks
  if (u.length === 1) add('unlock', u[0].t, u[0].t, 1, 'only')
  if (u.length > 1) { add('unlock', u[0].t, u[0].t, 1, 'first'); add('unlock', u.at(-1)!.t, u.at(-1)!.t, 1, 'last') }
  const long = story.screen.reduce<{ a: number; b: number } | null>((m, s) => (!m || s.b - s.a > m.b - m.a ? s : m), null)
  if (long && long.b - long.a >= LONG) add('screen', long.a, long.b, 1, '')
  for (const g of bursts(story.walks, WALK)) add('walk', g[0].t, g.at(-1)!.t, g.reduce((n, x) => n + Number(x.text), 0), '')
  for (const g of bursts(story.calls, JOIN)) add('call', g[0].t, g.at(-1)!.t, g.length, kinds(g), [], 'call')
  for (const g of bursts(story.messages, JOIN)) add('sms', g[0].t, g.at(-1)!.t, g.length, kinds(g), [], 'sms')
  for (const g of bursts(story.charges, JOIN)) add('charge', g[0].t, g.at(-1)!.t, g.length, '')
  const seen = new Set<string>()
  for (const j of story.joins) if (!seen.has(j.text)) { seen.add(j.text); add('wifi', j.t, j.t, 1, j.text) }
  for (const kind of ['device', 'photo', 'place'] as const) {
    for (const g of bursts(timed.filter(p => p.loc.kind === kind), JOIN)) add('place', g[0].t, g.at(-1)!.t, g.length, kind, g)
  }
  return out.sort((a, b) => a.t - b.t)
}

// Khung của ngày: phần tóm tắt cần chừng này px khi dài nhất, còn lại chia cho các hàng của thẻ mốc.
// Mức gọn tính từ chỗ trống thật, và số hàng mỗi mức có trần, để cửa sổ cao thêm thì thẻ mốc không bao giờ thấp đi
export type Fit = 'roomy' | 'snug' | 'tight'
export const fitOf = (room: number): Fit => (room >= 670 ? 'roomy' : room >= 576 ? 'snug' : 'tight')
const GAP = 12, LEAST = 2
const SIZE = { roomy: { need: 484, head: 40, row: 44, most: 6 }, snug: { need: 440, head: 38, row: 42, most: 3 }, tight: { need: 376, head: 34, row: 40, most: 2 } }
/** Số hàng mốc vừa với chiều cao; 0 = không đủ chỗ, nhường cho phần tóm tắt. */
export function momentsRows(room: number): number {
  const { need, head, row, most } = SIZE[fitOf(room)], n = Math.floor((room - GAP - need - head - 2) / row)
  return n < LEAST ? 0 : Math.min(most, n)
}
export const momentsHeight = (rows: number, room: number) => { const { head, row } = SIZE[fitOf(room)]; return head + rows * row + 2 }
