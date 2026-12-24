import { metricLabel } from '../data'
import { DAY, HOUR, parseTs } from '../time'
import type { SignalPoint, Tr } from '../types'
import { addPoint, clock, counts, dayOf, newTally, statsIn } from './model'
import type { Tally } from './model'
import type { ChartBin, ChartModel, ChartStep, ChartUnit, DayRange, DeviceView, Span, Stats } from './types'

const TOP = 6
const MAX_BINS = 60
const HOUR_DAYS = 2, DAY_DAYS = 62, WEEK_DAYS = 400
// Quá 60 tháng (thường do có ngày rác như 1970) thì mỗi cột gộp nhiều tháng, luôn bắt đầu ở mốc chẵn
const MONTHS = [1, 2, 3, 6, 12, 24, 60, 120, 240, 600, 1200, 2400]

type Values = (number | null)[]
type DailyKey = 'steps' | 'distance' | 'floors'
interface Spec {
  form: ChartModel['form']
  unit: ChartUnit
  metrics: string[]          // metric trong points
  daily?: DailyKey           // lấy từ daily thay cho points
  series: ChartModel['series']
  read: (s: Stats) => Values // đọc đúng ô mà thẻ máy đọc
}

/** null = khoá lạ hoặc máy này không có loại số liệu đó, cùng điều kiện với figures() trên thẻ. */
function specOf(view: DeviceView, key: string, shown: Stats | null, L: Tr): Spec | null {
  const t = view.total
  const range = (metric: string, unit: ChartUnit, pick: (s: Stats) => Span | null): Spec => ({
    form: 'range', unit, metrics: [metric], series: [{ id: key, label: metricLabel(metric, L) }],
    read: s => { const v = pick(s); return v ? [v.lo, v.hi] : [null, null] },
  })
  const one = (label: string, read: (s: Stats) => number | null, more: Partial<Spec> = {}): Spec => ({
    form: 'bars', unit: 'count', metrics: [key], series: [{ id: key, label }], read: s => [read(s)], ...more,
  })
  switch (key) {
    case 'battery': return t.battery && range('battery_level', 'percent', s => s.battery)
    case 'temp': return t.temp && range('battery_temp', 'celsius', s => s.temp)
    case 'net': return t.rx === null && t.tx === null ? null : {
      form: 'bars', unit: 'bytes', metrics: ['net_rx', 'net_tx'], read: s => [s.rx, s.tx],
      series: [{ id: 'rx', label: L('Nhận', 'Received') }, { id: 'tx', label: L('Gửi', 'Sent') }],
    }
    case 'wifi': {
      if (!t.wifi) return null
      const ok = one(L('Kết nối được', 'Joined'), s => s.wifi?.ok ?? null)
      ok.series[0].id = 'ok'
      // Nguồn không ghi lần lỗi thì không có dãy lỗi, để không bị đọc thành 0 lần
      if ((shown?.wifi ?? t.wifi).fail === null) return ok
      return { ...ok, series: [...ok.series, { id: 'fail', label: L('Lỗi', 'Failed') }], read: s => [s.wifi?.ok ?? null, s.wifi?.fail ?? null] }
    }
    case 'screen': return t.screenOn === null ? null : one(L('Bật màn hình', 'Screen-on records'), s => s.screenOn)
    case 'steps': case 'distance': case 'floors':
      return t[key] === null ? null : one(metricLabel(key, L), s => s[key], { daily: key, metrics: [], unit: key === 'distance' ? 'metres' : 'count' })
  }
  return Object.hasOwn(t.extra, key) ? one(metricLabel(key, L), s => s.extra[key]?.count ?? null) : null
}

const monthOf = (t: number) => { const d = new Date(t); return d.getUTCFullYear() * 12 + d.getUTCMonth() }
const monthStart = (m: number) => Date.UTC(1970, m - 1970 * 12, 1)

/** Các cột liền nhau phủ [start, end); start và end là đầu ngày. Cột đầu và cuối bị cắt theo khoảng. */
function binsFor(start: number, end: number, clocked: boolean): { step: ChartStep; edges: number[] } {
  const days = (end - start) / DAY
  const step: ChartStep = days <= HOUR_DAYS && clocked ? 'hour' : days <= DAY_DAYS ? 'day' : days <= WEEK_DAYS ? 'week' : 'month'
  const months = monthOf(end - 1) - monthOf(start) + 1
  const size = MONTHS.find(n => months / n <= MAX_BINS) ?? 12_000
  const next = (t: number) =>
    step === 'hour' ? t + HOUR
      : step === 'day' ? t + DAY
        : step === 'week' ? t + (7 - (new Date(t).getUTCDay() + 6) % 7) * DAY
          : monthStart((Math.floor(monthOf(t) / size) + 1) * size)
  const edges = [start]
  for (let t = next(start); t < end; t = next(t)) edges.push(t)
  edges.push(end)
  return { step, edges }
}

/** Bản ghi có ngày: đầu ngày, thời điểm, và điểm đo hoặc giá trị theo ngày. */
interface Dated { day: number; t: number; p: SignalPoint | null; v: number }

/** Số liệu cho biểu đồ của một ô trên thẻ máy. Tổng lấy thẳng từ statsIn, còn từng cột cộng bằng chính addPoint của model. */
export function buildChart(view: DeviceView, key: string, range: DayRange, L: Tr): ChartModel | null {
  const shown = statsIn(view, range)
  const spec = specOf(view, key, shown, L)
  if (!spec) return null
  const { from, to } = range
  const open = !from && !to
  const { read, daily } = spec
  const blank: Values = spec.form === 'range' ? [null, null] : spec.series.map(() => null)

  const dated: Dated[] = []
  const all = newTally()   // chỉ để xếp hạng tên, theo đúng thứ tự bản ghi
  let undated = 0, clocked = !daily
  const inside = (day: string) => (!from || day >= from) && (!to || day <= to)
  if (daily) {
    // Mỗi ngày một bản ghi, trùng ngày thì lấy bản sau
    const last = new Map<string, number | null>()
    for (const r of view.full.daily) { const day = dayOf(r.date); if (day) last.set(day, r[daily] ?? null) }
    for (const [day, v] of last) if (v !== null && inside(day)) { const t = parseTs(day)!; dated.push({ day: t, t, p: null, v }) }
  } else {
    for (const p of view.full.points) {
      if (!spec.metrics.includes(p.metric) || !counts(p)) continue
      const day = p.cached ? null : dayOf(p.ts)
      if (day === null) {
        if (!open) continue
        addPoint(all, p)
        const x = newTally()
        addPoint(x, p)
        // Lần tắt màn hình hay dòng Wi-Fi không rõ kết quả không góp vào tổng số lần
        if (spec.unit !== 'count' || read(x.s).some(v => v)) undated++
        continue
      }
      if (!inside(day)) continue
      addPoint(all, p)
      const start = parseTs(day)!, t = clock(p.ts)
      if (t === null) clocked = false
      dated.push({ day: start, t: Math.min(t ?? start, start + DAY - 1), p, v: 0 })   // '24:00' vẫn thuộc ngày ghi trong chuỗi
    }
  }

  // Đầu để mở thì theo bản ghi đầu/cuối của chính chỉ số này, tính trọn ngày
  let lo = Infinity, hi = -Infinity
  for (const d of dated) { if (d.day < lo) lo = d.day; if (d.day > hi) hi = d.day }
  const start = parseTs(from) ?? lo, end = (parseTs(to) ?? hi) + DAY
  let bins: ChartBin[] = [], step: ChartStep = 'day'
  if (Number.isFinite(start) && Number.isFinite(end) && start < end) {
    const cut = binsFor(start, end, clocked), { edges } = cut
    step = cut.step
    const cells: (Tally | null)[] = edges.slice(1).map(() => null)
    for (const d of dated) {
      let a = 0, b = cells.length - 1
      while (a < b) { const mid = (a + b + 1) >> 1; if (edges[mid] <= d.t) a = mid; else b = mid - 1 }
      const x = cells[a] ??= newTally()
      if (d.p) addPoint(x, d.p)
      else if (daily) x.s[daily] = (x.s[daily] ?? 0) + d.v
    }
    // Màn hình chỉ được ghi khi bật hoặc tắt. Giờ mà máy vẫn ghi pin là giờ có theo dõi: 0 lần bật, không phải thiếu bản ghi
    if (key === 'screen' && step === 'hour') {
      for (const p of view.full.points) {
        if (p.cached || (p.metric !== 'battery_level' && p.metric !== 'battery_temp')) continue
        const t = clock(p.ts)
        if (t === null || t < start || t >= end) continue
        const i = Math.floor((t - start) / HOUR)
        if (!cells[i]) { cells[i] = newTally(); cells[i]!.s.screenOn = 0 }
      }
    }
    bins = cells.map((x, i) => ({ t0: edges[i], t1: edges[i + 1], values: x ? read(x.s) : [...blank] }))
  }

  const names = key === 'wifi' ? all.names : all.texts.get(key)
  const top = [...names ?? []].sort((a, b) => b[1] - a[1]).slice(0, TOP).map(([name, count]) => ({ name, count }))
  return { key, form: spec.form, unit: spec.unit, step, series: spec.series, bins, totals: shown ? read(shown) : blank, undated, top }
}
