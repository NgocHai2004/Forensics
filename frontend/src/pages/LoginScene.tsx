import type { CSSProperties } from 'react'

// Tranh nền trang đăng nhập: hồ sơ vụ án đứng trước vòng dữ liệu. Bốn dấu hiệu byte (SQLite, JPEG, EXIF GPS, Ogg) nối tới thứ chúng chứa:
// tin nhắn, ảnh, vị trí, tin thoại. Màu, vị trí và nhịp chuyển động nằm trong login.css.
// Số đo bên dưới xuất ra từ cảnh 3D theo tranh 2600x1560; sửa tranh thì phải xuất lại, đừng chỉnh tay.
const ART = import.meta.glob<string>('../assets/login/*.webp', { eager: true, import: 'default' })
const art = (name: string) => ART[`../assets/login/${name}.webp`]

// Phần sáng thêm khi tới lượt từng vật: trái, trên, rộng (% của tranh)
const LIT = {
  cyan: [[4.65, 37.56, 29.92], [17.54, 32.37, 31.65], [17.54, 40.71, 31.19], [4.92, 40.58, 29.65]],
  orange: [[4.65, 37.56, 30.08], [17.62, 32.37, 31.62], [17.62, 40.71, 31.12], [4.96, 40.71, 29.69]],
}
const COLORS = Object.keys(LIT) as (keyof typeof LIT)[]

// Đường từ dòng byte tới vật, sợi chỉ đỏ, và các đoạn sợi chỉ không bị vật khác che
const LINES = ['M503.1 801.6L395 800', 'M859.3 744.9L980 742', 'M898.9 858.3L962 858L1002 932', 'M503.1 915L412 916L385 952']
const THREAD = 'M682.4 1097.4L732.6 1103.5L771.3 1107.4L800.9 1109.3L870.3 1111.5L981.4 1108.8L1016.3 1107.3L1047 1105.2L1097 1100.3L1204 1086L1160 929.6L1138.7 851.4L1085 645L1230.2 569.1L1293.5 534.2L1322.9 517.3L1374.4 486.6L1502 408L1669.7 455.5L1723 469.6L1759 478.5L1794.5 486.8L1847.6 498.4L2016 532L2023.4 566.3L2024.6 573.3L2025.9 586.2L2026 594.5L2025 603.7L2018.9 627.9L2017.8 639L2018.2 646.2L2020 654.1L2022 659.4L2028.9 674.3L2031.5 683.7L2032.1 690.1L2031.7 694.8L2028 710'
const THREAD_SEEN = 'M682.4 1097.4L732.6 1103.5L771.3 1107.4L800.9 1109.3L870.3 1111.5L981.4 1108.8L1016.3 1107.3L1047 1105.2L1097 1100.3L1204 1086L1160 929.6L1123.6 794.1M1085 645L1230.2 569.1L1293.5 534.2L1322.9 517.3L1374.4 486.6L1502 408L1669.7 455.5L1723 469.6L1759 478.5L1794.5 486.8L1847.6 498.4L2016 532L2023.4 566.3L2024.6 573.3L2025.9 586.2L2026 594.5L2025 603.7L2018.9 627.9L2017.8 639L2018.2 646.2L2020 654.1L2022 659.4L2028.9 674.3L2031.5 683.7L2032.1 690.1L2031.7 694.8L2028 710'
// Hai lớp đuôi mờ rồi tới đốm sáng
const LAYERS = ['a', 'b', '']

export default function LoginScene() {
  return (
    <div className="lg-scene" aria-hidden="true">
      {COLORS.map((c) => <img key={c} className="lg-art" data-for={c} src={art(`bg-${c}`)} alt="" />)}
      {COLORS.flatMap((c) => LIT[c].map(([left, top, width], i) => (
        <img
          key={c + i} className="lg-lit" data-for={c} src={art(`lit-${c}-${i + 1}`)} alt=""
          style={{ '--i': i, left: `${left}%`, top: `${top}%`, width: `${width}%` } as CSSProperties}
        />
      )))}
      <svg viewBox="0 0 2600 1560">
        <mask id="lg-seen" maskUnits="userSpaceOnUse" x="0" y="0" width="2600" height="1560">
          <path d={THREAD_SEEN} fill="none" stroke="#fff" strokeWidth="16" />
        </mask>
        {LINES.flatMap((d, i) => LAYERS.map((l) => <path key={i + l} className={`lg-run ${l}`} style={{ '--i': i } as CSSProperties} pathLength={100} d={d} />))}
        <g mask="url(#lg-seen)">
          {LAYERS.map((l) => <path key={l} className={`lg-run t ${l}`} pathLength={100} d={THREAD} />)}
        </g>
      </svg>
    </div>
  )
}
