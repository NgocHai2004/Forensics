import type { Tr } from './types'

// API trả chữ tiếng Việt. Dịch ở đây khi giao diện là tiếng Anh; câu lạ thì giữ nguyên, không giấu đi.
const EXACT: Record<string, string> = {
  'Dữ liệu đã trích xuất không có số đo độ ẩm.': 'The extracted data has no humidity readings.',
  'Dữ liệu đã trích xuất chỉ có nhiệt độ pin và linh kiện, không phải nhiệt độ môi trường.': 'The extracted data only has battery and component temperatures, not the ambient temperature.',
  'Máy ghi nhận là vị trí do chính máy lưu; GPS của ảnh là nơi chụp ảnh (ảnh có thể nhận từ người khác, giờ EXIF được coi là giờ Việt Nam). Địa điểm trong ứng dụng hoặc tin nhắn không chứng minh máy đã đến đó, toạ độ có thể được tra từ tên địa danh.':
    'Recorded by the phone means the phone itself stored the position. Photo GPS is where the photo was taken (it may have come from someone else; EXIF times are treated as Vietnam time). A place in an app or message does not prove the phone was there, and its coordinates may have been looked up from the place name.',
  'Android: ứng dụng nhận vị trí': 'Android: app received location',
  'Android: ứng dụng yêu cầu vị trí': 'Android: app requested location',
  'Liên kết bản đồ trong SMS': 'Map link in an SMS',
  'Liên kết bản đồ trong SMS nhận được': 'Map link in a received SMS',
  'Liên kết bản đồ trong SMS đã gửi': 'Map link in a sent SMS',
  'Apple Maps (điểm xuất phát)': 'Apple Maps (route start)',
  'Apple Maps (Đã lưu)': 'Apple Maps (Saved)',
  'Apple Maps (Tìm kiếm)': 'Apple Maps (Search)',
  'Google Maps (Gần đây)': 'Google Maps (Recent)',
  'Ảnh EXIF': 'Photo EXIF',
  'Ảnh iPhone (Photos.sqlite)': 'iPhone photo (Photos.sqlite)',
  'Không đọc được tín hiệu của thiết bị': 'The device signals could not be read',
  'Không tra được tệp ảnh iPhone': 'The iPhone photo files could not be looked up',
  'Không đọc được vị trí ảnh iPhone': 'The iPhone photo locations could not be read',
  'Phản hồi không đúng định dạng': 'The server sent an unexpected response',
  'Chưa phân thiết bị': 'Unassigned device',
  'không có vụ án': 'Case not found',
  'không có thiết bị': 'Device not found',
  'Không đọc được tệp nguồn': 'The source file could not be read',
  'hết phiên đăng nhập, đăng nhập lại': 'Your session has expired. Sign in again.',
}
const LABEL: Record<string, string> = {
  'Apple Maps': 'Apple Maps',
  'Pin và màn hình': 'Battery and screen', 'Nhiệt độ thiết bị': 'Device temperature', 'Lưu lượng mạng': 'Network traffic',
  'Wi-Fi': 'Wi-Fi', 'Số bước': 'Steps', 'Quãng đường': 'Distance', 'Số tầng': 'Floors', 'Múi giờ': 'Time zone',
  'Ứng dụng đã mở': 'Apps opened', 'Mở khóa': 'Unlocks', 'Sạc pin': 'Charging', 'Tin nhắn SMS': 'Messages', 'Thông báo': 'Notifications',
  'Vị trí máy': 'Phone location', 'Ứng dụng dùng vị trí': 'Apps using location', 'Địa điểm trong tin nhắn': 'Places in messages', 'Toạ độ trong báo cáo lỗi': 'Coordinates in error reports', 'Cuộc gọi': 'Calls', 'Tin nhắn': 'Messages', 'Hoạt động': 'Activity', 'Địa điểm bản đồ': 'Map places',
}
const PROBLEM: [RegExp, string][] = [
  [/^(\d+) dòng bị bỏ vì không xác định được năm$/, '$1 rows left out because their year is unknown'],
  [/^không nhận ra định dạng nhật ký vị trí$/, 'location log format not recognised'],
  [/^không nhận ra định dạng nhật ký sử dụng$/, 'usage log format not recognised'],
  [/^(\d+) sự kiện không đọc được$/, '$1 events could not be read'],
  [/^(\d+) mốc giờ không đọc được$/, '$1 times could not be read'],
  [/^(\d+) dòng không đọc được$/, '$1 rows could not be read'],
  [/^(\d+) (?:cuộc gọi|tin nhắn|thông báo) không rõ thời điểm$/, '$1 records have no known time'],
  [/^(\d+) bản ghi bị bỏ vì không rõ thời điểm$/, '$1 records left out because their time is unknown'],
  [/^(\d+) nhật ký pin yếu không đọc được$/, '$1 low-battery logs could not be read'],
  [/^(\d+) cuộc gọi bị bỏ vì không rõ loại$/, '$1 calls left out because their type is unknown'],
  [/^không đọc được (\d+) tệp nguồn$/, '$1 source files could not be read'],
  [/^thiếu mốc giờ của máy, các điểm không có thời gian$/, 'the phone’s clock reference is missing, so the points have no time'],
  [/^(\d+) dòng không đọc được toạ độ$/, '$1 rows have unreadable coordinates'],
  [/^(\d+) điểm không xác định được giờ$/, '$1 points have no known time'],
  [/^không nhận ra định dạng lịch sử pin$/, 'battery history format not recognised'],
  [/^không nhận ra định dạng$/, 'format not recognised'],
  [/^(\d+) giá trị hoặc mốc giờ không đọc được$/, '$1 values or times could not be read'],
  [/^(\d+) số đo không rõ thời điểm$/, '$1 readings have no known time'],
  [/^không phân tích được dữ liệu$/, 'the data could not be parsed'],
  [/^tệp nguồn bị cắt hoặc đọc dở, dữ liệu có thể thiếu$/, 'the source file is cut off or was only partly read, so data may be missing'],
  [/^máy hết giờ khi xuất, dữ liệu có thể thiếu$/, 'the phone timed out during export, so data may be missing'],
  [/^(\d+) lần kết nối không đọc được$/, '$1 connections could not be read'],
  [/^không đọc được tệp nguồn$/, 'the source file could not be read'],
  [/^(\d+) dòng không đọc được giờ hoặc giá trị$/, '$1 rows have an unreadable time or value'],
  [/^(\d+) dòng bị bỏ vì đơn vị không chắc chắn$/, '$1 rows left out because their unit is uncertain'],
  [/^không xác định được múi giờ của máy, giờ được giữ nguyên theo máy$/, 'the phone’s time zone is unknown, so times are shown as the phone recorded them'],
]

export function apiText(s: string, L: Tr): string {
  const report = /^Báo cáo lỗi ứng dụng \((.*)\)$/.exec(s)
  if (report) return L(s, `App error report (${report[1]})`)
  if (EXACT[s]) return L(s, EXACT[s])
  const cut = s.indexOf(': ')
  const label = cut > 0 ? LABEL[s.slice(0, cut)] : undefined
  if (!label) return s
  const rest = s.slice(cut + 2)
  const hit = PROBLEM.find(([re]) => re.test(rest))
  return hit ? L(s, `${label}: ${rest.replace(hit[0], hit[1])}`) : s
}

/** Chỉ dịch kết quả ở cuối dòng; tên mạng Wi-Fi giữ nguyên. */
export const wifiText = (s: string, L: Tr): string =>
  L(s, s.replace(/ · thành công$/, ' · connected').replace(/ · thất bại( \([^()]*\))?$/, ' · failed$1'))

/** Loại cuộc gọi, tin nhắn, nguồn sạc. Tên ứng dụng, tên mạng là dữ liệu của máy nên giữ nguyên. */
const EVENT: Record<string, Record<string, string>> = {
  call: { 'Gọi đi': 'Outgoing', 'Gọi đến': 'Incoming', 'Gọi nhỡ': 'Missed', 'Không rõ chiều': 'Direction unknown' },
  sms: { 'Gửi': 'Sent', 'Nhận': 'Received' },
  charge: { 'Không dây': 'Wireless', 'Củ sạc': 'Wall charger' },
}
export const eventText = (metric: string, s: string, L: Tr): string => L(s, EVENT[metric]?.[s] ?? s)
