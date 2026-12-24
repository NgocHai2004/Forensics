import { ApiError } from '../../api'
import type { DeviceRecord, RecordMetric, SignalLocation, SignalsResponse } from './types'

// Backend cũ chỉ trả GPS của ảnh và chưa có các trường này
const withDefaults = (p: SignalLocation): SignalLocation => ({
  ...p, ts: p.ts ?? '', kind: p.kind ?? 'photo', accuracy_m: p.accuracy_m ?? null, approx: p.approx ?? false, label: p.label ?? '',
})

// Cùng backend và cùng kiểu lỗi (ApiError) với src/api.ts; hàm req() ở đó không export.
export async function fetchSignals(caseName: string, signal: AbortSignal): Promise<SignalsResponse> {
  const r = await fetch(`/api/cases/${encodeURIComponent(caseName)}/signals`, { signal })
  const data = await r.json().catch(() => null)
  if (!r.ok) throw new ApiError(r.status, typeof data?.detail === 'string' ? data.detail : `HTTP ${r.status}`)
  // 200 nhưng không đúng hợp đồng (vd. trang HTML của proxy) là lỗi, không phải "không có dữ liệu"
  if (!Array.isArray(data?.devices)) throw new ApiError(r.status, 'Phản hồi không đúng định dạng')
  return {
    case: data.case,
    location_note: data.location_note || undefined,
    unsupported: data.unsupported ?? [],
    devices: data.devices.map((d: Partial<SignalsResponse['devices'][number]>) => ({
      device: d.device ?? '', error: d.error ?? null, source_errors: d.source_errors ?? [],
      points: d.points ?? [], locations: (d.locations ?? []).map(withDefaults), maps: d.maps ?? [], daily: d.daily ?? [], missing: d.missing ?? [],
    })),
  }
}

export async function fetchRecords(caseName: string, device: string, metric: RecordMetric, signal: AbortSignal): Promise<{ total: number; records: DeviceRecord[] }> {
  const r = await fetch(`/api/cases/${encodeURIComponent(caseName)}/signals/records?${new URLSearchParams({ device, metric })}`, { signal })
  const data = await r.json().catch(() => null)
  if (!r.ok) throw new ApiError(r.status, typeof data?.detail === 'string' ? data.detail : `HTTP ${r.status}`)
  if (!Array.isArray(data?.records)) throw new ApiError(r.status, 'Phản hồi không đúng định dạng')
  return { total: data.total ?? data.records.length, records: data.records }
}
