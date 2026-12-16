// i18n tối giản: key = chuỗi tiếng Anh (mặc định). Bản VI là map ngược. Lưu lựa chọn vào localStorage.
import { createContext, useContext, useState } from 'react'
import type { ReactNode } from 'react'

const KEY = 'mf_lang'
const THEME_KEY = 'mf_theme'
export type Theme = 'dark' | 'light'

// từ khoá EN -> VI, chỉ cho các chuỗi GIAO DIỆN (label/button/tab/header). Dữ liệu (tên file, tên vụ) không dịch.
const VI: Record<string, string> = {
  'Collect USB / ADB': 'Thu thập USB / ADB',
  'Upload files': 'Tải lên tệp',
  'Package & Report': 'Đóng gói & Báo cáo',
  Devices: 'Thiết bị',
  Graph: 'Sơ đồ',
  'Evidence: ': 'Chứng cứ: ',
  'Artifacts: ': 'Loại dữ liệu: ',
  'All devices': 'Tất cả thiết bị',
  'All types': 'Tất cả loại',
  'Messages & Chats (CHAT)': 'Tin nhắn & Hội thoại (CHAT)',
  'Call logs (CALLS)': 'Nhật ký cuộc gọi (CALLS)',
  'Contacts (CONTACTS)': 'Danh bạ (CONTACTS)',
  'Images & Video (MEDIA)': 'Hình ảnh & Video (MEDIA)',
  'Documents & Logs': 'Tài liệu & Nhật ký',
  'All evidence': 'Toàn bộ chứng cứ',
  'Loading case data...': 'Đang nạp dữ liệu điều tra...',
  'Chat ID / Source': 'Chat ID / Nguồn',
  'Author / Sender': 'Author / Người gửi',
  'Recipient / Receiver': 'Recipient / Người nhận',
  'Message / Extracted text': 'Message / Nội dung trích xuất',
  Showing: 'Hiển thị',
  records: 'bản ghi',
  'Download original': 'Tải về tệp gốc',
  'Forensic Tags': 'Thẻ nghiệp vụ (Forensic Tags)',
  'Investigator notes': 'Ghi chú của điều tra viên',
  'Related profiles (Profiles)': 'Hồ sơ đối tượng liên đới (Profiles)',
  'Extracting: ': 'Đang trích xuất: ',
  'Android / iOS phone': 'Điện thoại Android / iOS',
  'HDD / USB drive': 'Ổ cứng / USB',
  'Camera DVR': 'Đầu thu Camera',
  'Laptop / PC': 'Laptop / Máy tính',
  Other: 'Khác',
  'Unassigned (Common evidence)': 'Không gán (Chứng cứ chung)',
  'Exported packages': 'Các gói chứng cứ đã xuất',
  'No packages created yet.': 'Chưa có gói chứng cứ nào được tạo.',
  Phone: 'Điện thoại',
  Connected: 'Kết nối',
  'No connection': 'Không kết nối',
  errors: 'lỗi',
  Unassigned: 'Không gán',
  // --- Subcategory (cây danh mục) ---
  'Zalo / OTT chat': 'Tin nhắn Zalo / OTT',
  'Outgoing call': 'Cuộc gọi đi',
  'Incoming call': 'Cuộc gọi đến',
  'Camera log': 'Nhật ký Camera',
  'Photos / Video': 'Ảnh chụp / Video',
  'Video recording': 'Video ghi hình',
  'Transaction log': 'Nhật ký giao dịch',
  'Documents & Notes': 'Tài liệu & Ghi chú',
  // --- Metadata keys ---
  'File name': 'Tên tệp',
  Size: 'Dung lượng',
  'Seized device': 'Thiết bị thu giữ',
  'Modified time': 'Thời gian sửa đổi',
  'SHA-256 hash': 'Mã băm SHA-256',
  'Original path': 'Đường dẫn tệp gốc',
  'AI description': 'Mô tả AI',
  'OCR text': 'Chữ nhận dạng OCR',
  Sender: 'Người gửi',
  Recipient: 'Người nhận',
  'Sent time': 'Thời gian gửi',
  'Message text': 'Nội dung tin nhắn',
  'Phone number': 'Số điện thoại',
  'Call direction': 'Hướng cuộc gọi',
  'Duration (s)': 'Thời lượng (giây)',
  Time: 'Thời gian',
  'Full name': 'Họ và tên',
  Email: 'Email',
  Resolution: 'Độ phân giải',
  'GPS coordinates': 'Tọa độ GPS',
  // --- author/recipient hằng ---
  'Device owner': 'Chủ máy',
  'Camera system': 'Hệ thống Camera',
  'Storage server': 'Máy chủ lưu trữ',
  Storage: 'Bộ nhớ lưu trữ',
  'E-wallet / Bank': 'Ví điện tử / Ngân hàng',
  'Device storage': 'Bộ nhớ máy',
  'Unassigned device': 'Chưa gán thiết bị',
  // --- chuỗi giao diện khác ---
  'No text preview available.': 'Không có nội dung văn bản xem trước.',
  Conversation: 'Luồng tin nhắn',
  General: 'Chung',
  'Cannot load case data': 'Không tải được dữ liệu vụ án',
  'Cannot start extraction': 'Không khởi động được trích xuất',
  'Starting...': 'Đang kích hoạt...',
  'Start collection': 'Bắt đầu thu thập',
  'Uploading...': 'Đang tải lên...',
  'Upload now': 'Tải lên ngay',
  'Creating...': 'Đang tạo...',
  Package: 'Đóng gói',
  'Enter new tag name...': 'Nhập tên thẻ mới...',
  'Note on behavior or evidence link...': 'Ghi chú đánh giá hành vi hoặc liên kết chứng cứ...',
  'e.g. Samsung Galaxy A52 (0987654321)': 'Ví dụ: Samsung Galaxy A52 (0987654321)',
  'Packaging note (e.g. Handover to prosecutor round 1)...': 'Ghi chú đóng gói (VD: Bàn giao Viện kiểm sát đợt 1)...',
  'Device name (e.g. iPhone 13 of Le Van C)...': 'Tên thiết bị (VD: iPhone 13 của Lê Văn C)...',
  'Sign out': 'Đăng xuất',
  FILTERS: 'BỘ LỌC',
  'Date: All': 'Ngày: Toàn bộ',
  'Tags: All': 'Thẻ: Tất cả',
  'Type a search term...': 'Nhập từ khoá tìm kiếm...',
  GO: 'TÌM',
  // --- nhãn cố định trước đây viết cứng tiếng Anh ---
  'FORENSIC INVESTIGATION': 'GIÁM ĐỊNH ĐIỀU TRA',
  'Artifacts Categories': 'Danh mục dữ liệu',
  Evidence: 'Chứng cứ',
  PREVIEW: 'XEM TRƯỚC',
  'DETAILS & ARTIFACT INFORMATION': 'CHI TIẾT & THÔNG TIN DỮ LIỆU',
  'Message Sent Date/Time': 'Thời gian gửi',
  'Time zone: GMT+7 (Hanoi, Bangkok)': 'Múi giờ: GMT+7 (Hà Nội, Băng Cốc)',
  'Column view': 'Dạng bảng',
  'Grid view': 'Dạng lưới ảnh',
  'Conversation view': 'Dạng hội thoại',
  'Phone contacts': 'Danh bạ điện thoại',
  'SMS / MMS': 'Tin nhắn SMS / MMS',
}

// Provider cấp lang + t(). EN là mặc định (trả đúng chuỗi code), VI tra bảng ngược.
export type Accent = 'cyan' | 'orange'
const ACCENT_KEY = 'mf_accent'

export const I18nContext = createContext<{ lang: string; set: (l: string) => void; t: (k: string) => string; theme: Theme; setTheme: (m: Theme) => void; accent: Accent; setAccent: (a: Accent) => void; privacy: boolean; setPrivacy: (v: boolean) => void }>({
  lang: 'en', set: () => {}, t: (k) => k, theme: 'light', setTheme: () => {}, accent: 'cyan', setAccent: () => {}, privacy: false, setPrivacy: () => {},
})

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<string>(() => {
    try { return localStorage.getItem(KEY) || 'en' } catch { return 'en' }
  })
  const [accent, setAccentState] = useState<Accent>(() => {
    try {
      const v = localStorage.getItem(ACCENT_KEY)
      const a: Accent = v === 'orange' ? 'orange' : 'cyan'
      document.documentElement.dataset.accent = a
      return a
    } catch { return 'cyan' }
  })
  const [privacy, setPrivacy] = useState(false)
  // Một giao diện sáng duy nhất cho toàn app (unslop): bỏ chế độ HUD tối
  const theme: Theme = 'light'
  const set = (l: string) => { setLang(l); try { localStorage.setItem(KEY, l) } catch {} }
  const setTheme = (m: Theme) => { try { localStorage.setItem(THEME_KEY, m) } catch {} }
  const setAccent = (a: Accent) => {
    setAccentState(a)
    try {
      localStorage.setItem(ACCENT_KEY, a)
      document.documentElement.dataset.accent = a
    } catch {}
  }
  const t = (k: string) => (lang === 'vi' ? VI[k] ?? k : k)
  return <I18nContext.Provider value={{ lang, set, t, theme, setTheme, accent, setAccent, privacy, setPrivacy }}>{children}</I18nContext.Provider>
}

export function useI18n() {
  const { lang, set, t, theme, setTheme, accent, setAccent, privacy, setPrivacy } = useContext(I18nContext)
  return { lang, setLang: set, t, theme, setTheme, accent, setAccent, privacy, setPrivacy }
}

const ACQ_EXACT: Record<string, string> = {
  'Đang kéo dữ liệu (stream tar qua USB)…': 'Pulling data (USB tar stream)…',
  'Đang kéo dữ liệu…': 'Pulling data…',
  'Kéo xong; đang chờ thu thập dữ liệu hệ thống (bugreport)…': 'Pull complete; collecting system diagnostics (bugreport)…',
  'Đang lấy crash report (giữ nguyên trên máy)…': 'Collecting crash reports (read-only)…',
  'Đang đếm dữ liệu trên máy…': 'Counting data on device…',
  'Đã kéo xong dữ liệu — sẵn sàng xem & đóng gói': 'Data pulled — ready to inspect & package',
  'Đang lập chỉ mục dữ liệu thu dở…': 'Indexing partially acquired data…',
  'Đang trích xuất & lập chỉ mục…': 'Extracting & indexing…',
  'Đang dựng lại tên tệp iPhone từ dữ liệu backup…': 'Restoring iPhone filenames from backup…',
  'Đang đọc tin nhắn Zalo, iMessage, WhatsApp…': 'Reading Zalo, iMessage, WhatsApp messages…',
  'Thu dở — đã lập chỉ mục dữ liệu hiện có, có thể xem ngay và tiếp tục thu thập': 'Partial acquisition — existing data indexed, ready to inspect or resume',
  'Đã trích xuất xong; AI phân tích chạy nền': 'Extraction complete; AI analysis running in background',
  'AI bắt đầu phân tích…': 'Starting AI analysis…',
  'AI phân tích xong': 'AI analysis complete',
  'Đang đóng gói image (.tar + SHA-256)…': 'Packaging image (.tar + SHA-256)…',
  'Máy đã có mật khẩu backup của chủ máy: backup sẽ mã hoá bằng mật khẩu đó, cần hỏi chủ máy để giải mã': 'Device has an existing backup password: backup will be encrypted with it',
  'Bật mã hoá backup tạm thời — nhập mật mã khoá màn hình trên iPhone nếu máy hỏi…': 'Enabling temporary backup encryption — enter iPhone passcode if prompted…',
  'Đang backup iPhone (giữ màn hình mở khoá, đã tin tưởng máy này)…': 'Backing up iPhone (keep unlocked and trusted)…',
}

export function trAcqMsg(msg: string | null | undefined, lang: string): string {
  if (!msg || lang === 'vi') return msg || ''
  if (ACQ_EXACT[msg]) return ACQ_EXACT[msg]
  return msg
    .replace(/^Kéo xong; thu thập hệ thống bỏ qua: /, 'Pull complete; system diagnostics skipped: ')
    .replace(/^Đang backup iPhone: ([\d,]+) tệp \((.+)\)$/, 'Backing up iPhone: $1 files ($2)')
    .replace(/^Đang trích xuất ([\d,]+\/[\d,]+) tệp…$/, 'Extracting $1 files…')
    .replace(/^AI đang phân tích ([\d,]+\/[\d,]+) tệp \(ảnh, ghi âm, video, tài liệu scan\)…$/, 'AI analyzing $1 files (images, audio, video, scanned docs)…')
    .replace(/^Đang đóng gói: /, 'Packaging: ')
    .replace(/^Đã đóng gói: /, 'Packaged: ')
    .replace(/^Lỗi đóng gói: /, 'Packaging error: ')
    .replace(/^Lỗi trích xuất: /, 'Extraction error: ')
    .replace(/^Thu dở \((.+)\) — đang lập chỉ mục dữ liệu đã kéo…$/, 'Partial ($1) — indexing pulled data…')
    .replace(/^Lỗi: /, 'Error: ')
}

export function trDeviceName(name: string, lang: string): string {
  if (!name || lang === 'vi') return name
  return name.replace(/^Thẻ nhớ (.+?) · khe (\d+)$/, 'SD card $1 · slot $2')
}
