// Mẫu nét đường quan hệ (liền / đứt / chấm) dùng trong bộ lọc, chú giải, panel chi tiết.
const DASH = { 0: undefined, 1: '5 3', 2: '1.5 3' };

export default function LineSample({ color, style = 0, width = 26 }) {
  return (
    <svg className="dash" width={width} height="6" aria-hidden="true">
      <line x1="1" y1="3" x2={width - 1} y2="3" stroke={color} strokeWidth="2" strokeDasharray={DASH[style]} strokeLinecap="round" />
    </svg>
  );
}
