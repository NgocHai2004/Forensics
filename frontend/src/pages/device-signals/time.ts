// Giờ trong dữ liệu đã là giờ Việt Nam. Coi chuỗi như UTC khi đọc và khi in, để múi giờ trình duyệt không làm lệch.
export const HOUR = 3_600_000
export const DAY = 24 * HOUR

export function parseTs(ts: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(ts || '')
  if (!m) return null
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0))
}

const p2 = (n: number) => String(n).padStart(2, '0')
export const fmtDay = (t: number) => { const d = new Date(t); return `${p2(d.getUTCDate())}/${p2(d.getUTCMonth() + 1)}` }
export const fmtDate = (t: number) => `${fmtDay(t)}/${new Date(t).getUTCFullYear()}`
export const fmtHour = (t: number) => { const d = new Date(t); return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}` }
export const fmtTime = (t: number) => `${fmtDate(t)} ${fmtHour(t)}:${p2(new Date(t).getUTCSeconds())}`
export const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10)
export const showTs = (ts: string) => { const t = parseTs(ts); return t === null ? ts : fmtTime(t) }

const STEPS = [HOUR / 12, HOUR / 4, HOUR / 2, HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 7 * DAY, 14 * DAY, 30 * DAY, 90 * DAY, 365 * DAY]
/** Vạch trục thời gian ở mốc giờ/ngày tròn, tối đa khoảng 8 vạch. */
export function timeTicks([a, b]: [number, number]): number[] {
  const step = STEPS.find(s => (b - a) / s <= 8) ?? Math.ceil((b - a) / 8 / DAY) * DAY
  const out: number[] = []
  for (let t = Math.ceil(a / step) * step; t <= b; t += step) out.push(t)
  return out
}
export const tickLabel = (t: number) => (t % DAY === 0 ? fmtDay(t) : fmtHour(t))
