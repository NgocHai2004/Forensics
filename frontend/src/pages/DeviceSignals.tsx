import { useEffect, useMemo, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { Activity, TriangleAlert } from 'lucide-react'
import { isAbortError } from '../api'
import { CaseShell } from '../components/CaseRail'
import Empty from '../components/Empty'
import { ForensicLoader } from '../components/ForensicLoader'
import { useI18n } from '../i18n'
import { apiText } from './device-signals/apiText'
import { DeviceSection } from './device-signals/DeviceSection'
import { dayExtent, lastDays, metricLabel } from './device-signals/data'
import { fetchSignals } from './device-signals/fetchSignals'
import { Overview } from './device-signals/overview/Overview'
import { NoData } from './device-signals/parts'
import type { DayRange, SignalDevice, SignalsResponse } from './device-signals/types'
import './device-signals/device-signals.css'

const ALL: DayRange = { from: '', to: '' }
const NONE: SignalDevice[] = []
const CORE = new Set(['battery_level', 'battery_temp', 'device_temp', 'screen', 'wifi', 'net_rx', 'net_tx', 'steps', 'distance', 'floors'])

export default function DeviceSignals() {
  const { name = '' } = useParams()
  const [sp, setSp] = useSearchParams()
  const { lang } = useI18n()
  const L = (vi: string, en: string) => (lang === 'vi' ? vi : en)
  const [data, setData] = useState<SignalsResponse | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [range, setRange] = useState<DayRange>(ALL)
  const [span, setSpan] = useState<DayRange | null>(null)    // khoảng ngày của bản đồ; null = để bản đồ tự chọn ngày mở đầu
  const [lastDay, setLastDay] = useState<DayRange | null>(null)

  useEffect(() => {
    const ctl = new AbortController()
    setData(null); setError(''); setRange(ALL); setSpan(null); setLastDay(null)
    fetchSignals(name, ctl.signal).then(setData).catch(e => {
      if (!ctl.signal.aborted && !isAbortError(e)) setError((e as Error).message || 'Error')
    })
    return () => ctl.abort()
  }, [name, attempt])

  const detail = sp.get('view') === 'detail'
  const setView = (v: 'map' | 'detail') => {
    const next = new URLSearchParams(sp)
    if (v === 'detail') next.set('view', v)
    else next.delete('view')
    setSp(next, { replace: true })
  }

  // Trang chi tiết chưa có khối cho cuộc gọi, tin nhắn...: bỏ ra để khoảng ngày ở đó khớp với những gì hiển thị
  const devices = useMemo(() => data?.devices.map(d => ({ ...d, points: d.points.filter(p => CORE.has(p.metric)) })) ?? NONE, [data])
  const picked = sp.get('device') ?? ''
  const shown = useMemo(() => (picked ? devices.filter(d => d.device === picked) : devices), [devices, picked])
  const ext = useMemo(() => dayExtent(shown), [shown])
  const from = range.from || ext.from, to = range.to || ext.to
  const reversed = Boolean(from && to && from > to)
  const pickDevice = (v: string) => {
    const next = new URLSearchParams(sp)
    if (v) next.set('device', v)
    else next.delete('device')
    setSp(next, { replace: true })
    setRange(ALL)
  }
  const dated = useMemo(() => Boolean(data && dayExtent(data.devices).from), [data])
  const oneDay = dated && (!span || Boolean(span.from && span.from === span.to))
  const changeSpan = (r: DayRange) => { setSpan(r); if (r.from && r.from === r.to) setLastDay(r) }
  const preset = (n: number): DayRange => ({ from: lastDays(ext.to, n), to: ext.to })
  const same = (r: DayRange) => r.from === range.from && r.to === range.to

  return (
    <CaseShell caseName={name} active="signals">
      <div className="ds">
        <div className="df-scope">
          <b>{L('Tín hiệu thiết bị', 'Device signals')}</b>
          <span className="ds-presets" role="group" aria-label={L('Cách xem', 'View')}>
            <button type="button" aria-pressed={!detail && oneDay} disabled={!dated} onClick={() => { setView('map'); if (!oneDay) setSpan(lastDay) }}>{L('Một ngày', 'One day')}</button>
            <button type="button" aria-pressed={!detail && !oneDay} onClick={() => { setView('map'); if (oneDay) setSpan(ALL) }}>{L('Nhiều ngày', 'Many days')}</button>
            <button type="button" aria-pressed={detail} onClick={() => setView('detail')}>{L('Chi tiết từng máy', 'Details per device')}</button>
          </span>
          {detail && devices.length > 0 && <>
            <label>{L('Thiết bị', 'Device')}{' '}
              <select value={picked} onChange={e => pickDevice(e.target.value)}>
                <option value="">{L(`Tất cả (${devices.length})`, `All (${devices.length})`)}</option>
                {picked && !devices.some(d => d.device === picked) && <option value={picked}>{picked}</option>}
                {devices.map(d => <option key={d.device} value={d.device}>{apiText(d.device, L)}</option>)}
              </select>
            </label>
            {ext.from && <>
              <label>{L('Từ ngày', 'From')}{' '}
                <input type="date" value={from} min={ext.from} max={ext.to} onChange={e => setRange({ ...range, from: e.target.value })} /></label>
              <label>{L('Đến ngày', 'To')}{' '}
                <input type="date" value={to} min={ext.from} max={ext.to} onChange={e => setRange({ ...range, to: e.target.value })} /></label>
              <span className="ds-presets">
                <button type="button" aria-pressed={same(ALL)} onClick={() => setRange(ALL)}>{L('Toàn bộ', 'Full range')}</button>
                {[7, 30].map(n => (
                  <button key={n} type="button" aria-pressed={same(preset(n))} onClick={() => setRange(preset(n))}>{L(`${n} ngày cuối`, `Last ${n} days`)}</button>
                ))}
              </span>
            </>}
          </>}
          <span className="ds-tz">{L('Giờ Việt Nam', 'Vietnam time')}</span>
        </div>

        {data && devices.length > 0 && !detail && !error
          ? <Overview key={name} data={data} span={span} onSpan={changeSpan} L={L} lang={lang} />
          : <div className="ds-body">
          {error ? (
            <div className="ds-fail" role="alert">
              <TriangleAlert size={22} aria-hidden="true" />
              <b>{L('Không tải được tín hiệu thiết bị', 'Device signals could not be loaded')}</b>
              <span>{apiText(error, L)}</span>
              <span>{L('Đây là lỗi tải, chưa thể kết luận vụ án có dữ liệu hay không.', 'This is a loading error. It does not tell you whether the case has data.')}</span>
              <button type="button" className="df-action" onClick={() => setAttempt(attempt + 1)}>{L('Thử lại', 'Try again')}</button>
            </div>
          ) : !data ? (
            <div className="ds-wait"><ForensicLoader label={L('Đang đọc tín hiệu thiết bị…', 'Reading device signals…')} /></div>
          ) : <>
            {!devices.length ? (
              <Empty icon={Activity} title={L('Vụ án chưa có thiết bị nào', 'This case has no devices yet')} />
            ) : !shown.length ? (
              <Empty icon={Activity} title={L(`Không có tín hiệu cho thiết bị “${picked}”`, `No signals for device “${picked}”`)} />
            ) : reversed ? (
              <p className="ds-alert" role="alert"><TriangleAlert size={16} aria-hidden="true" /><span>{L('“Từ ngày” đang sau “Đến ngày”.', 'The “From” date is after the “To” date.')}</span></p>
            ) : shown.map(d => <DeviceSection key={d.device} device={d} range={range} locationNote={data.location_note} L={L} lang={lang} />)}
            {data.unsupported.length > 0 && (
              <div className="ds-unsupported">
                {data.unsupported.map(u => (
                  <section key={u.metric} className="ds-block">
                    <header><h3>{metricLabel(u.metric, L)}</h3></header>
                    <NoData reason={apiText(u.reason, L)} L={L} />
                  </section>
                ))}
              </div>
            )}
          </>}
        </div>}
      </div>
    </CaseShell>
  )
}
