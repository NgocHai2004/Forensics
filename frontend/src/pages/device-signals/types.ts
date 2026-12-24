// Hợp đồng GET /api/cases/{case}/signals. Mọi ts là giờ Việt Nam, chuỗi 'YYYY-MM-DD HH:MM:SS'.
export interface SignalPoint {
  ts: string
  metric: string
  value: number | null
  text: string
  unit: string
  source: string
  cached?: boolean   // device_temp: giá trị lưu đệm, ts chỉ là lúc xuất dữ liệu chứ không phải lúc đo
}
export interface SignalLocation {
  ts: string            // rỗng = không rõ thời điểm
  lat: number
  lon: number
  source: string
  kind: 'device' | 'photo' | 'place'   // máy tự ghi nhận | GPS của ảnh | địa điểm trong ứng dụng hoặc tin nhắn (chưa chắc đã đến)
  accuracy_m: number | null
  approx: boolean       // toạ độ tra ngược từ tên địa danh, không phải do máy ghi
  label: string         // tên địa điểm nếu có
  media?: LocationMedia | null   // tệp ảnh/video của điểm GPS ảnh; không có = chưa tìm được tệp
}
/** Một thao tác trong Apple Maps, cũ trước. area: nam, tây, bắc, đông. start: máy đang ở đâu khi xin chỉ đường, chỉ có khi đi từ "vị trí hiện tại". */
export interface MapsAction {
  ts: string
  action: 'search' | 'place' | 'route'
  query: string
  name: string
  address: string
  level: string
  type: string
  lat: number | null
  lon: number | null
  area: [number, number, number, number] | null
  start: { ts: string; lat: number; lon: number; accuracy_m: number; name: string; address: string } | null
}
/** Tệp đã index: xem nhỏ ở /thumb/{id} (chỉ khi thumb = true), bản gốc ở /file/{id}. */
export interface LocationMedia { id: number; kind: 'image' | 'video'; thumb: boolean }
export type RecordMetric = 'sms' | 'call'
/** Một tin nhắn hoặc cuộc gọi. thread: cùng một người hoặc nhóm; sender chỉ có trong nhóm. */
export interface DeviceRecord { ts: string; thread: string; number: string; name: string; kind: string; sender?: string; body?: string; attachment?: boolean; seconds?: number | null }
export interface SignalDay { date: string; steps: number | null; distance: number | null; floors: number | null }
export interface SignalDevice {
  device: string
  points: SignalPoint[]
  locations: SignalLocation[]
  maps?: MapsAction[]
  daily: SignalDay[]
  missing: string[]
  error?: string | null
  source_errors: string[]
}
export interface SignalsResponse {
  case: string
  devices: SignalDevice[]
  unsupported: { metric: string; reason: string }[]
  location_note?: string
}
export type Tr = (vi: string, en: string) => string
/** Khối theo thiết bị: d đã lọc theo khoảng ngày, device là bản đầy đủ. */
export interface BlockProps { d: SignalDevice; device: SignalDevice; L: Tr; lang: string }

/** Khoảng ngày 'YYYY-MM-DD'; chuỗi rỗng = không giới hạn. */
export interface DayRange { from: string; to: string }
