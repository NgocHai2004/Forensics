import { useMemo, useState } from 'react'
import { CircleCheck, CircleX, Wifi } from 'lucide-react'
import { wifiText } from './apiText'
import { metricLabel } from './data'
import { Block, DataTable, NoData } from './parts'
import { showTs } from './time'
import type { BlockProps, Tr } from './types'
import { parseWifi } from './wifi'
import type { WifiResult as Result } from './wifi'
import './lists.css'

const level = (dbm: number) => (dbm >= -55 ? 4 : dbm >= -67 ? 3 : dbm >= -75 ? 2 : 1)

function Signal({ dbm, text, L }: { dbm: number | null; text: string; L: Tr }) {
  if (dbm === null) return <>—</>
  const k = level(dbm)
  const label = L(`${k} trên 4 vạch sóng`, `${k} of 4 signal bars`)
  return (
    <span className="ds-signal">
      <svg width="18" height="14" viewBox="0 0 18 14" role="img" aria-label={label}>
        <title>{label}</title>
        {[1, 2, 3, 4].map(i => <rect key={i} className={i <= k ? 'ds-lit' : undefined} x={(i - 1) * 5} y={14 - i * 3.5} width="3" height={i * 3.5} rx="0.75" />)}
      </svg>
      {text}
    </span>
  )
}

export function WifiBlock({ d, device, L, lang }: BlockProps) {
  const [show, setShow] = useState<Result | 'all'>('all')
  const joins = useMemo(() => d.points.filter(p => p.metric === 'wifi').map(parseWifi), [d])
  const num = (v: number) => v.toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US', { maximumFractionDigits: 1 })
  const count = (r: Result | null) => joins.filter(j => j.result === r).length
  const raw = count(null)
  const rows = show === 'all' ? joins : joins.filter(j => j.result === show)
  const sources = [...new Set(joins.map(j => j.p.source).filter(Boolean))].join(', ')
  const tabs: [Result | 'all', string, number][] = [
    ['all', L('Tất cả', 'All'), joins.length],
    ['ok', L('Thành công', 'Connected'), count('ok')],
    ['fail', L('Thất bại', 'Failed'), count('fail')],
  ]

  return (
    <Block half icon={Wifi} title={metricLabel('wifi', L)} sub={joins.length ? L(`${joins.length} lần`, `${joins.length} connections`) : undefined}
      note={joins.length > 0 && <>
        {L('Vạch sóng: 4 vạch từ -55 dBm, 3 vạch từ -67, 2 vạch từ -75, yếu hơn là 1 vạch.', 'Signal bars: 4 from -55 dBm, 3 from -67, 2 from -75, 1 when weaker.')}
        {raw > 0 && ' ' + L(`${raw} dòng không tách được kết quả, chỉ hiện ở Tất cả.`, `${raw} rows have no readable result and appear only under All.`)}
        {sources && ` ${L('Nguồn', 'Source')}: ${sources}`}
      </>}>
      {!joins.length ? <NoData filtered={device.points.some(p => p.metric === 'wifi')} L={L} /> : <>
        <div className="ds-filter" role="group" aria-label={L('Lọc theo kết quả', 'Filter by result')}>
          {tabs.map(([k, name, c]) => (
            <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)}>{name} <span>{c}</span></button>
          ))}
        </div>
        {rows.length ? (
          <div className="ds-wifi">
            <DataTable key={show} L={L} num={[2]}
              head={[L('Thời gian', 'Time'), L('Tên mạng', 'Network'), L('Thời gian kết nối', 'Time to connect'), L('Kết quả', 'Result'), L('Tín hiệu (dBm)', 'Signal (dBm)')]}
              rows={rows.map(({ p, ssid, secs, result, reason }) => [
                <span key="t" className="ds-nowrap">{showTs(p.ts)}</span>,
                result === null ? <span key="n" className="sensitive">{wifiText(p.text, L)}</span>
                  : ssid ? <span key="n" className="ds-ssid sensitive">{ssid}</span>
                    : <span key="n" className="ds-quiet">{L('Không có tên', 'No name')}</span>,
                secs === null || secs < 0 ? '—' : <span key="d" className="ds-nowrap">{num(secs)} s</span>,
                result === null ? '—' : <span key="r" className="ds-result">
                  <span className={`ds-pill ds-${result}`}>
                    {result === 'ok' ? <CircleCheck size={13} aria-hidden="true" /> : <CircleX size={13} aria-hidden="true" />}
                    {result === 'ok' ? L('Thành công', 'Connected') : L('Thất bại', 'Failed')}
                  </span>
                  {reason && <small>{reason}</small>}
                </span>,
                <Signal key="s" dbm={p.value} text={p.value === null ? '' : num(p.value)} L={L} />,
              ])} />
          </div>
        ) : <p className="ds-empty"><b>{L('Không có lần kết nối nào với kết quả này', 'No connections with this result')}</b></p>}
      </>}
    </Block>
  )
}
