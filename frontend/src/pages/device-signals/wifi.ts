import type { SignalPoint } from './types'

export type WifiResult = 'ok' | 'fail'
export interface WifiJoin { p: SignalPoint; ssid: string; secs: number | null; result: WifiResult | null; reason: string }

// '<tên mạng> · <n> s · <kết quả>': tên mạng có thể chứa ' · ' hay ngoặc nên neo từ cuối dòng.
const LINE = /^([\s\S]*) · (-?\d+(?:\.\d+)?) s · (?:(thành công)|thất bại(?: \(([^()]*)\))?)$/
// iPhone chỉ ghi lần nối thành công, không có số giây. Thử sau, nếu không số giây sẽ dính vào tên mạng.
const JOINED = /^([\s\S]*) · thành công$/
export function parseWifi(p: SignalPoint): WifiJoin {
  const m = LINE.exec(p.text)
  if (m) return { p, ssid: m[1], secs: Number(m[2]), result: m[3] ? 'ok' : 'fail', reason: m[4] ?? '' }
  const j = p.source.endsWith('.plist') ? JOINED.exec(p.text) : null
  return j
    ? { p, ssid: j[1], secs: null, result: 'ok', reason: '' }
    : { p, ssid: '', secs: null, result: null, reason: '' }
}
