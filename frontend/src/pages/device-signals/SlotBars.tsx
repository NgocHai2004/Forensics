import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { niceMax } from './data'
import type { Slot } from './data'
import './bars.css'

const TOP = 22, AXIS_H = 34, HEIGHT = 224, RIGHT = 14, GAP = 2, MIN_BAR = 4, MAX_BAR = 24
/** Mỗi ô rộng tối thiểu 6px (cột 4px + khe 2px); không đủ chỗ mới cuộn ngang. */
const MIN_SLOT = MIN_BAR + GAP

/** Chỉ bo hai góc ở đầu dữ liệu, chân cột vuông. */
function column(x: number, y: number, w: number, h: number, round: boolean) {
  const r = round ? Math.min(4, w / 2, h) : 0
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`
}

/** Cột theo ngày/giờ. Vừa khung thì không cuộn; phải cuộn thì mở ở cột cao nhất. */
export function SlotBars({ slots, series, base, xTicks, fmtX, fmtY, tip, label, recorded, scrollHint }: {
  slots: Slot[]
  series: { key: string; color: string }[]   // nhiều chuỗi thì xếp chồng
  base?: 1000 | 1024
  xTicks?: number[]
  fmtX: (t: number) => string
  fmtY: (v: number) => string
  tip: (s: Slot) => ReactNode
  label: string
  recorded?: (s: Slot) => boolean             // đánh dấu dưới trục các ô có bản ghi, kể cả ô bằng 0
  scrollHint?: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const [scrolls, setScrolls] = useState(false)
  const keys = series.map(s => s.key).join()
  const { peak, peakAt } = useMemo(() => {
    let peak = 0, peakAt = -1
    slots.forEach((s, i) => {
      const sum = keys.split(',').reduce((a, k) => a + (s[k] ?? 0), 0)
      if (sum > peak) { peak = sum; peakAt = i }
    })
    return { peak, peakAt }
  }, [slots, keys])

  useEffect(() => {
    const el = box.current
    if (!el) return
    if (peakAt >= 0) el.scrollLeft = (peakAt + 0.5) / slots.length * (el.scrollWidth - RIGHT) - el.clientWidth / 2
    const watch = new ResizeObserver(() => setScrolls(slots.length * MIN_SLOT + RIGHT > el.clientWidth))
    watch.observe(el)
    return () => watch.disconnect()
  }, [slots, peakAt])

  const max = niceMax(peak, base)
  const ticks = peak > 0 ? [0, max / 2, max].filter(Number.isInteger) : [0]

  const draw = (i: number) => (p: { x?: number; y?: number; width?: number; height?: number; payload?: Slot }) => {
    const { x = 0, y = 0, width = 0, height = 0, payload } = p
    if (!payload || !payload[series[i].key]) return <g />
    const above = series.slice(i + 1).some(s => (payload[s.key] ?? 0) > 0)
    const w = Math.min(MAX_BAR, Math.max(MIN_BAR, width - GAP))
    const left = x + (width - w) / 2
    // Khe 2px lấy từ đoạn dưới, nên đỉnh cột vẫn đúng bằng tổng; đoạn quá thấp thì không khoét khe
    const cut = above && height >= 3 * GAP ? GAP : 0
    const h = Math.max(1, height - cut)
    const top = y + height - h
    return (
      <g>
        <path d={column(left, top, w, h, !above)} fill={series[i].color} />
        {!above && payload === slots[peakAt] && (
          <text className="ds-peak" x={left + w / 2} y={top - 7} textAnchor={peakAt < slots.length * 0.04 ? 'start' : peakAt > slots.length * 0.96 ? 'end' : 'middle'}>{fmtY(peak)}</text>
        )}
      </g>
    )
  }

  return (
    <>
      <div className="ds-bars">
        <div className="ds-yaxis" aria-hidden="true">
          {ticks.map(v => <span key={v} style={{ top: TOP + (1 - v / max) * (HEIGHT - TOP - AXIS_H) }}>{fmtY(v)}</span>)}
        </div>
        <div className="ds-scroll" ref={box} role="group" aria-label={label}>
          <div className="ds-barplot" style={{ minWidth: slots.length * MIN_SLOT + RIGHT, height: HEIGHT }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={slots} margin={{ top: TOP, right: RIGHT, left: 0, bottom: 0 }} barCategoryGap={0}>
                <CartesianGrid vertical={false} stroke="var(--color-line)" />
                <XAxis dataKey="t" ticks={xTicks} height={AXIS_H} tickMargin={12} tickFormatter={fmtX} minTickGap={16} tick={{ fontSize: 12, fill: 'var(--color-muted)' }} tickLine={false} axisLine={{ stroke: 'var(--color-slate-300)' }} />
                <YAxis hide domain={[0, max]} ticks={ticks} />
                <Tooltip isAnimationActive={false} cursor={{ fill: 'var(--color-hover)' }}
                  content={({ active, payload }) => (active && payload?.[0] ? <div className="ds-tip ds-bartip">{tip(payload[0].payload as Slot)}</div> : null)} />
                {series.map((s, i) => (
                  <Bar key={s.key} dataKey={s.key} stackId="a" fill={s.color} shape={draw(i)} isAnimationActive={false} />
                ))}
              </BarChart>
            </ResponsiveContainer>
            {recorded && (
              <div className="ds-rail" style={{ right: RIGHT, top: HEIGHT - AXIS_H + 5 }} aria-hidden="true">
                {slots.map((s, i) => recorded(s) && <i key={s.t} style={{ left: `${(i + 0.5) / slots.length * 100}%` }} />)}
              </div>
            )}
          </div>
        </div>
      </div>
      {scrolls && scrollHint && <p className="ds-note">{scrollHint}</p>}
    </>
  )
}
