import { useMemo, useState } from 'react'
import { ArrowDownUp } from 'lucide-react'
import { fmtSize } from '../../api'
import { SlotBars } from './SlotBars'
import { buildTraffic, metricLabel } from './data'
import type { Slot } from './data'
import { Block, DataTable, Key, NoData, TableView } from './parts'
import { DAY, HOUR, fmtDate, fmtDay, fmtHour, fmtTime } from './time'
import type { BlockProps } from './types'

const SERIES = [{ key: 'net_rx', color: 'var(--ds-1)' }, { key: 'net_tx', color: 'var(--ds-2)' }]
const dayOf = (t: number) => Math.floor(t / DAY) * DAY   // t đã là giờ Việt Nam nên đây là ngày Việt Nam
/** Có bản ghi nhưng bằng 0 B: phải khác với không có bản ghi. */
const zero = (s: Slot) => (s.net_rx !== null || s.net_tx !== null) && !s.net_rx && !s.net_tx
const add = (a: number | null, b: number | null) => a === null ? b : b === null ? a : a + b

/** Cộng các giờ vào ngày. Ngày không có giờ nào có bản ghi vẫn là null. */
function byDay(hours: Slot[]): Slot[] {
  const m = new Map<number, Slot>()
  for (const h of hours) {
    const t = dayOf(h.t)
    const s = m.get(t) ?? { t, net_rx: null, net_tx: null, hours: 0 }
    if (h.net_rx !== null || h.net_tx !== null) s.hours = (s.hours ?? 0) + 1
    s.net_rx = add(s.net_rx, h.net_rx)
    s.net_tx = add(s.net_tx, h.net_tx)
    m.set(t, s)
  }
  return [...m.values()]
}

export function TrafficBlock({ d, device, L }: BlockProps) {
  const [pick, setPick] = useState<'day' | 'hour' | null>(null)
  const hours = useMemo(() => buildTraffic(d.points), [d])
  const days = useMemo(() => byDay(hours), [hours])
  const size = (v: number | null) => v === null ? '—' : fmtSize(Math.round(v))

  const first = hours[0]?.t ?? 0, last = hours[hours.length - 1]?.t ?? 0
  const multi = days.length > 1
  const daily = multi && (pick ?? (last - first > 3 * DAY ? 'day' : 'hour')) === 'day'
  const long = last - first > 2 * DAY
  const slots = daily ? days : hours
  const sum = (k: string) => hours.reduce<number | null>((a, s) => add(a, s[k]), null)
  const rx = metricLabel('net_rx', L), tx = metricLabel('net_tx', L)
  const title = daily ? L('Lưu lượng mạng theo ngày', 'Network traffic per day') : L('Lưu lượng mạng theo giờ', 'Network traffic per hour')

  // Ngày đầu/cuối không có bản ghi đủ từ 00:00 đến hết ngày
  const lateStart = first !== dayOf(first), earlyEnd = last !== dayOf(last) + 23 * HOUR
  const partial = (t: number) => (lateStart && t === dayOf(first)) || (earlyEnd && t === dayOf(last))
  const edge = [
    lateStart && L(`ngày đầu ${fmtDate(first)} chỉ có bản ghi từ ${fmtHour(first)}`, `on the first day, ${fmtDate(first)}, records start at ${fmtHour(first)}`),
    earlyEnd && L(`ngày cuối ${fmtDate(last)} chỉ có bản ghi đến khung giờ ${fmtHour(last)}`, `on the last day, ${fmtDate(last)}, records end with the ${fmtHour(last)} hour`),
  ].filter(Boolean).join('; ')

  const empty = slots.some(s => s.net_rx === null && s.net_tx === null)
  const skipped = hours.length > 0 && hours.length < Math.round((last - first) / HOUR) + 1
  const notes = [
    daily && edge && L(`* Ngày chưa trọn: ${edge}.`, `* Partial days: ${edge}.`),
    daily && L('Di chuột vào cột hoặc mở bảng để xem mỗi ngày có bao nhiêu giờ có bản ghi; giờ thiếu có thể do máy không dùng mạng hoặc do nhật ký không có.', 'Hover a bar or open the table to see how many hours of each day have a record; a missing hour can mean no network use or no log.'),
    slots.some(zero) && L('Chấm dưới trục là lúc có bản ghi 0 B.', 'A dot under the axis marks a recorded 0 B.'),
    empty && (daily
      ? L('Ngày không có bản ghi thì để trống, không có nghĩa là 0 B.', 'Days without a record are left empty; this does not mean 0 B.')
      : L('Giờ không có bản ghi thì để trống, không có nghĩa là 0 B.', 'Hours without a record are left empty; this does not mean 0 B.')),
    skipped && L('Khoảng thời gian quá dài nên biểu đồ bỏ qua phần không có bản ghi; các cột cạnh nhau có thể không liền nhau.', 'The range is too long, so the chart leaves out times without records; neighbouring bars may not be consecutive.'),
  ].filter(Boolean).join(' ')

  const range = dayOf(first) === dayOf(last) ? fmtDate(first) : `${fmtDate(first)} – ${fmtDate(last)}`
  const sub = hours.length ? `${range} · ${L('Tổng nhận', 'Total received')} ${size(sum('net_rx'))} · ${L('Tổng gửi', 'Total sent')} ${size(sum('net_tx'))}` : undefined

  return (
    <Block icon={ArrowDownUp} title={title} sub={sub}
      note={notes}
      legend={hours.length > 0 && <>
        <Key cls="ds-rx">{rx}</Key><Key cls="ds-tx">{tx}</Key>
        {multi && (
          <span className="ds-switch" role="group" aria-label={L('Gộp lưu lượng', 'Group traffic')}>
            <button type="button" aria-pressed={daily} onClick={() => setPick('day')}>{L('Theo ngày', 'Per day')}</button>
            <button type="button" aria-pressed={!daily} onClick={() => setPick('hour')}>{L('Theo giờ', 'Per hour')}</button>
          </span>
        )}
      </>}>
      {hours.length ? <>
        <SlotBars key={daily ? 'day' : 'hour'} slots={slots} base={1024} series={SERIES} label={title}
          xTicks={!daily && long ? hours.filter(s => s.t % DAY === 0).map(s => s.t) : undefined}
          fmtX={t => daily ? fmtDay(t) + (partial(t) ? '*' : '') : long ? fmtDay(t) : `${fmtDay(t)} ${fmtHour(t)}`} fmtY={size} recorded={slots.some(zero) ? zero : undefined}
          scrollHint={daily
            ? L('Cuộn ngang để xem hết. Biểu đồ mở ở ngày nhiều nhất.', 'Scroll sideways to see everything. The chart opens at the busiest day.')
            : L('Cuộn ngang để xem hết. Biểu đồ mở ở giờ nhiều nhất.', 'Scroll sideways to see everything. The chart opens at the busiest hour.')}
          tip={s => <>
            <b>{size(s.net_rx)}</b><span><i className="ds-rx" />{rx}</span>
            <b>{size(s.net_tx)}</b><span><i className="ds-tx" />{tx}</span>
            {daily && <span>{L(`${s.hours}/24 giờ có bản ghi`, `${s.hours} of 24 hours recorded`)}</span>}
            <time>{daily ? fmtDate(s.t) : fmtTime(s.t)}{daily && partial(s.t) && ` (${L('chưa trọn ngày', 'partial day')})`}</time>
          </>} />
        <TableView L={L}>{() => (
          <DataTable key={daily ? 'day' : 'hour'} L={L} num={[1, 2, 3]} head={[daily ? L('Ngày', 'Date') : L('Giờ', 'Hour'), rx, tx, ...(daily ? [L('Số giờ có bản ghi', 'Hours recorded')] : [])]}
            rows={slots.filter(s => s.net_rx !== null || s.net_tx !== null).map(s => [daily ? fmtDate(s.t) + (partial(s.t) ? ' *' : '') : fmtTime(s.t), size(s.net_rx), size(s.net_tx), ...(daily ? [`${s.hours}/24`] : [])])} />
        )}</TableView>
      </> : <NoData filtered={device.points.some(p => p.metric === 'net_rx' || p.metric === 'net_tx')} L={L} />}
    </Block>
  )
}
