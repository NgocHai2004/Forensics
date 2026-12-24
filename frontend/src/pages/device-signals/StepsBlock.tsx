import { useMemo } from 'react'
import { Footprints } from 'lucide-react'
import { SlotBars } from './SlotBars'
import { buildDaily, metricLabel } from './data'
import type { Slot } from './data'
import { Block, DataTable, Key, NoData, TableView } from './parts'
import { DAY, fmtDate, fmtDay } from './time'
import type { BlockProps } from './types'

/** Khoảng dài: vạch ở ngày 1 và 15 hằng tháng. Ngắn thì để biểu đồ tự chọn. */
function monthTicks(days: Slot[]): number[] | undefined {
  if (days.length <= 45) return undefined
  const both = days.length <= 400
  return days.map(s => s.t).filter(t => { const n = new Date(t).getUTCDate(); return n === 1 || (both && n === 15) })
}

export function StepsBlock({ d, device, L, lang }: BlockProps) {
  const days = useMemo(() => buildDaily(d.daily), [d])
  const ticks = useMemo(() => monthTicks(days), [days])
  // null = không có bản ghi, khác với 0
  const n = (v: number | null) => v === null ? '—' : v.toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US', { maximumFractionDigits: 0 })
  const title = L('Số bước mỗi ngày', 'Steps per day')

  const counted = days.filter(s => s.steps !== null)
  const total = counted.reduce((a, s) => a + (s.steps ?? 0), 0)
  const first = days[0]?.t, last = days[days.length - 1]?.t
  const span = days.length ? Math.round((last - first) / DAY) + 1 : 0
  const range = days.length > 1 ? `${fmtDate(first)} – ${fmtDate(last)}` : days.length ? fmtDate(first) : ''
  const sub = days.length ? [
    range,
    counted.length > 0 && L(`Tổng ${n(total)} bước`, `${n(total)} steps in total`),
    L(`${counted.length}/${span} ngày có bản ghi`, `${counted.length} of ${span} days recorded`),
  ].filter(Boolean).join(' · ') : undefined
  const holes = counted.length < span

  return (
    <Block icon={Footprints} title={title} sub={sub}
      legend={holes && counted.length > 0 && <Key cls="ds-rec">{L('Ngày có bản ghi', 'Recorded day')}</Key>}
      note={holes && <>
        {counted.some(s => s.steps === 0)
          ? L('Ngày không có cột và không có chấm là ngày không có bản ghi, không phải 0 bước. Có chấm mà không có cột là bản ghi 0 bước.', 'A day without a bar or a dot has no record; it does not mean 0 steps. A dot without a bar is a record of 0 steps.')
          : L('Ngày không có cột là ngày không có bản ghi, không phải 0 bước.', 'A day without a bar has no record; it does not mean 0 steps.')}
        {days.length < span && ` ${L('Khoảng ngày quá dài nên biểu đồ bỏ qua các ngày không có bản ghi; các cột cạnh nhau có thể không phải ngày liền nhau.', 'The range is too long, so the chart leaves out unrecorded days; neighbouring bars may not be consecutive days.')}`}
      </>}>
      {days.length ? <>
        <SlotBars slots={days} series={[{ key: 'steps', color: 'var(--ds-1)' }]} xTicks={ticks} fmtX={fmtDay} fmtY={n} label={title}
          recorded={holes ? s => s.steps !== null : undefined}
          scrollHint={L('Cuộn ngang để xem hết khoảng ngày.', 'Scroll sideways to see the full range.')}
          tip={s => <>
            <b>{s.steps === null ? L('Không có bản ghi số bước', 'No step record') : `${n(s.steps)} ${L('bước', 'steps')}`}</b>
            <span>{metricLabel('distance', L)}: {s.distance === null ? '—' : `${n(s.distance)} m`}</span>
            <span>{metricLabel('floors', L)}: {n(s.floors)}</span>
            <time>{fmtDate(s.t)}</time>
          </>} />
        <TableView L={L}>{() => (
          <DataTable L={L} num={[1, 2, 3]} head={[L('Ngày', 'Date'), metricLabel('steps', L), L('Quãng đường (m)', 'Distance (m)'), metricLabel('floors', L)]}
            rows={days.map(s => [fmtDate(s.t), n(s.steps), n(s.distance), n(s.floors)])} />
        )}</TableView>
      </> : <NoData filtered={device.daily.length > 0} L={L} />}
    </Block>
  )
}
