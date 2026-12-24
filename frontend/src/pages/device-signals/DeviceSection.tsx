import { useMemo } from 'react'
import { BatteryBlocks } from './BatteryBlocks'
import { DeviceHeader } from './DeviceHeader'
import { LocationBlock } from './LocationBlock'
import { StepsBlock } from './StepsBlock'
import { ThermalBlock } from './ThermalBlock'
import { TrafficBlock } from './TrafficBlock'
import { WifiBlock } from './WifiBlock'
import { filterDevice } from './data'
import type { DayRange, SignalDevice, Tr } from './types'

/** Có dữ liệu ở đâu thì hiện khối ở đó; phần thiếu và lỗi đọc nằm ở DeviceHeader. */
export function DeviceSection({ device, range, locationNote, L, lang }: { device: SignalDevice; range: DayRange; locationNote?: string; L: Tr; lang: string }) {
  const d = useMemo(() => filterDevice(device, range), [device, range])
  const had = (m: string) => device.points.some(p => p.metric === m)
  const p = { d, device, L, lang }
  return (
    <article className="ds-device">
      <DeviceHeader {...p} />
      <div className="ds-grid">
        {(had('battery_level') || had('battery_temp') || had('screen')) && <BatteryBlocks points={d.points} all={device.points} id={device.device} L={L} />}
        {device.daily.length > 0 && <StepsBlock {...p} />}
        {(had('net_rx') || had('net_tx')) && <TrafficBlock {...p} />}
        {had('wifi') && <WifiBlock {...p} />}
        {had('device_temp') && <ThermalBlock {...p} />}
        {device.locations.length > 0 && <LocationBlock locations={d.locations} total={device.locations.length} untimed={range.from || range.to ? device.locations.filter(x => !x.ts).length : 0} apiNote={locationNote} L={L} />}
      </div>
    </article>
  )
}
