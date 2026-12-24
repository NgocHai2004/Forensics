import { useState } from 'react'
import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import type { Tr } from './types'

/** half: chiếm nửa hàng trên màn hình rộng. */
export function Block({ title, sub, note, legend, icon: Icon, half, children }: { title: string; sub?: string; note?: ReactNode; legend?: ReactNode; icon?: LucideIcon; half?: boolean; children: ReactNode }) {
  return (
    <section className={half ? 'ds-block ds-half' : 'ds-block'}>
      <header>
        {Icon && <span className="ds-icon"><Icon size={16} aria-hidden="true" /></span>}
        <h3>{title}</h3>
        {sub && <span className="ds-sub">{sub}</span>}
        {legend && <span className="ds-legend">{legend}</span>}
      </header>
      {children}
      {note && <p className="ds-note">{note}</p>}
    </section>
  )
}

export const Key = ({ cls, children }: { cls: string; children: ReactNode }) => <span className="ds-key"><i className={cls} />{children}</span>

/** Trống vì máy không có dữ liệu, hay trống chỉ vì khoảng ngày đang lọc. */
export function NoData({ filtered, reason, L }: { filtered?: boolean; reason?: string; L: Tr }) {
  return (
    <p className="ds-empty">
      <b>{filtered ? L('Không có dữ liệu trong khoảng ngày đã chọn', 'No data in the selected date range') : L('Không có dữ liệu', 'No data')}</b>
      {reason && <span>{reason}</span>}
    </p>
  )
}

const PAGE = 100
export function DataTable({ head, rows, num = [], onRow, L }: {
  head: string[]
  rows: ReactNode[][]
  num?: number[]                 // cột số, căn phải
  onRow?: (i: number) => void
  L: Tr
}) {
  const [max, setMax] = useState(PAGE)
  return (
    <div className="ds-table">
      <table>
        <thead><tr>{head.map((h, i) => <th key={h} scope="col" className={num.includes(i) ? 'ds-num' : undefined}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.slice(0, max).map((r, i) => (
            <tr key={i} className={onRow && 'ds-click'} onClick={onRow && (() => onRow(i))}>
              {r.map((c, j) => (
                <td key={j} className={num.includes(j) ? 'ds-num' : undefined}>
                  {onRow && j === 0 ? <button type="button" onClick={e => { e.stopPropagation(); onRow(i) }}>{c}</button> : c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > max && (
        <button type="button" className="ds-more" onClick={() => setMax(max + PAGE * 5)}>
          {L(`Hiện thêm (đang xem ${max}/${rows.length})`, `Show more (${max} of ${rows.length})`)}
        </button>
      )}
    </div>
  )
}

/** Bảng số liệu của một biểu đồ; chỉ dựng khi mở. */
export function TableView({ L, children }: { L: Tr; children: () => ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <details className="ds-details" onToggle={e => setOpen(e.currentTarget.open)}>
      <summary>{L('Xem bảng số liệu', 'View as table')}</summary>
      {open && children()}
    </details>
  )
}
