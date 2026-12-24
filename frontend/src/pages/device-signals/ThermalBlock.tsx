import { Thermometer } from 'lucide-react'
import { metricLabel } from './data'
import { Block, DataTable, NoData } from './parts'
import { showTs } from './time'
import type { BlockProps } from './types'
import './lists.css'

export function ThermalBlock({ d, device, L, lang }: BlockProps) {
  const rows = d.points.filter(p => p.metric === 'device_temp')
  const num = (v: number | null) => v === null ? '—' : v.toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US', { maximumFractionDigits: 1 })
  return (
    <Block half icon={Thermometer} title={metricLabel('device_temp', L)} sub={rows.length ? L(`${rows.length} số đo`, `${rows.length} readings`) : undefined}
      note={rows.length > 0 && (rows.some(p => !p.cached)
        ? L('Số đo tại một thời điểm, không phải chuỗi theo thời gian và không phải nhiệt độ môi trường.', 'Readings from one moment, not a time series and not the ambient temperature.')
        : L('Không phải nhiệt độ môi trường.', 'Not the ambient temperature.'))}>
      {rows.length ? (
        <div className="ds-thermal">
          <DataTable L={L} num={[2]} head={[L('Cảm biến', 'Sensor'), L('Thang 0–100 °C', 'Scale 0–100 °C'), L('Nhiệt độ (°C)', 'Temperature (°C)'), L('Thời gian', 'Time')]}
            rows={rows.map(p => [
              p.text,
              // Số đã có ở cột bên; ngoài thang thì ghi chữ chứ không vẽ thanh sai độ dài
              p.value === null ? '—' : p.value < 0 || p.value > 100
                ? <span key="m" className="ds-quiet">{L('Ngoài thang', 'Off the scale')}</span>
                : <span key="m" className="ds-meter" aria-hidden="true"><i style={{ width: `${p.value}%` }} /></span>,
              <b key="v" className="ds-temp">{num(p.value)}</b>,
              p.cached ? <span key="t" className="ds-quiet">{L('Lưu đệm, không rõ thời điểm đo', 'Cached, measuring time unknown')}</span> : showTs(p.ts),
            ])} />
        </div>
      ) : <NoData filtered={device.points.some(p => p.metric === 'device_temp')} L={L} />}
    </Block>
  )
}
