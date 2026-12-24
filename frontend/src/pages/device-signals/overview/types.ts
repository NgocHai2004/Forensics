import type { DayRange, SignalDevice, SignalLocation } from '../types'

export interface Span { lo: number; hi: number }
export type Platform = 'android' | 'iphone' | 'other'
/** Chỉ số dạng sự kiện: số bản ghi, tổng value (null nếu metric không có value), vài text gặp nhiều nhất. */
export interface Extra { count: number; sum: number | null; top: string[] }
/** Số liệu của một máy trong một ngày (hoặc cả kỳ). null = không có bản ghi, khác với 0. */
export interface Stats {
  battery: Span | null        // %
  temp: Span | null           // °C, pin
  screenOn: number | null     // số lần ghi nhận bật
  wifi: { ok: number; fail: number | null; names: string[] } | null   // fail null: nguồn chỉ ghi lần nối được (iPhone). names: tên mạng nối thành công, nhiều lần nhất trước
  rx: number | null           // byte
  tx: number | null
  steps: number | null
  distance: number | null     // m
  floors: number | null
  locations: number
  extra: Record<string, Extra>   // các chỉ số khác theo metric; không có khoá = không có bản ghi
}
export interface DeviceView {
  device: string              // khoá gốc
  name: string                // tên hiển thị
  platform: Platform
  color: string               // màu theo loại máy: Android một màu, iPhone một màu; phân biệt máy bằng letter
  letter: string              // chữ trên dấu bản đồ, không trùng giữa các máy
  full: SignalDevice
  days: Map<string, Stats>    // YYYY-MM-DD -> số liệu; chỉ có ngày có dữ liệu
  total: Stats
}
export interface MapPoint { id: string; view: DeviceView; loc: SignalLocation; t: number | null; day: string | null }
export interface Reading { value: number; ts: string }
/** Máy đang thế nào quanh một thời điểm: bản ghi gần nhất trước đó, không quá 3 giờ. */
export interface Moment { battery: Reading | null; temp: Reading | null; wifi: { name: string; ts: string } | null; day: Stats | null }
export interface Overview { views: DeviceView[]; days: string[]; points: MapPoint[] }
export type { DayRange }

/** Biểu đồ mở ra khi bấm một số liệu trên thẻ máy. key trùng Figure.key trong DeviceCards: battery, temp, net, wifi, screen, steps, distance, floors hoặc tên metric trong Stats.extra. */
export interface ChartPick { device: string; key: string }
export type ChartUnit = 'percent' | 'celsius' | 'bytes' | 'metres' | 'count'
export type ChartStep = 'hour' | 'day' | 'week' | 'month'
/** Một cột: [t0, t1) theo cùng kiểu mốc thời gian với parseTs. values theo thứ tự series; null = không có bản ghi, khác 0. form range: values = [thấp nhất, cao nhất]. */
export interface ChartBin { t0: number; t1: number; values: (number | null)[] }
export interface ChartModel {
  key: string
  form: 'range' | 'bars'       // range: pin, nhiệt độ (thấp nhất – cao nhất mỗi cột); bars: cộng dồn mỗi cột
  unit: ChartUnit
  step: ChartStep
  series: { id: string; label: string }[]   // range: một series; bars: 1 hoặc 2 (nhận/gửi, được/lỗi)
  bins: ChartBin[]             // liền nhau, phủ hết khoảng đang xem, kể cả cột trống
  totals: (number | null)[]    // bằng đúng số trên thẻ; range: [thấp nhất, cao nhất]
  undated: number              // bản ghi có trong tổng nhưng không rõ ngày nên không vẽ được
  top: { name: string; count: number }[]   // ứng dụng, mạng Wi-Fi... gặp nhiều nhất, tối đa 6
}
