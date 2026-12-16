/**
 * Nguồn DUY NHẤT cho thang màu + token màu của bản đồ số.
 *
 * Trước đây thang màu bị chép ở hai nơi (hằng RAMP_STOPS trong VietnamMap3D và
 * một chuỗi `linear-gradient(...)` inline trong MapView) nên sửa một bên là
 * lệch màu chú giải với màu vẽ. Từ bản 2D, cả hai đọc từ file này:
 * `colorFor()` cho canvas, `rampCss()` cho dải chú giải.
 *
 * Có HAI thang vì một thang không dùng được cho cả hai nền: thang tối (mốc 0 là
 * xanh mực #33465a) trên nền giấy sáng gần như tàng hình, còn thang sáng trên
 * nền đêm thì chói. Mỗi nền có thang riêng, cùng số mốc và cùng ý nghĩa.
 */

export type MapTheme = "dark" | "light";

/** Một mốc màu: tỉ lệ 0..1 → hex. */
export type RampStop = [number, string];

/** Thang màu nền TỐI — giữ nguyên bộ mốc của bản 3D để không đổi cảm giác màu. */
export const RAMP_DARK: RampStop[] = [
  [0.0, "#33465a"], // nền đất trung tính (rất ít / 0 tài liệu)
  [0.18, "#2f7d68"], // xanh lục
  [0.45, "#5aa84f"], // lục sáng
  [0.7, "#e0a23a"], // vàng hổ phách
  [1.0, "#ff6b3d"], // cam đậm — mật độ cao nhất
];

/**
 * Thang màu nền SÁNG (kiểu bản đồ giấy). Mốc 0 tối hơn hẳn thang tối tính theo
 * độ tương phản: #9fb0c0 trên nền #eef3f7 đạt ~1.9:1, đủ để tỉnh 0 tài liệu
 * vẫn đọc ra hình dạng; nếu lấy #cbd5e1 thì gần như biến mất.
 */
export const RAMP_LIGHT: RampStop[] = [
  [0.0, "#9fb0c0"],
  [0.18, "#6fae9b"],
  [0.45, "#4f9d5d"],
  [0.7, "#d98a2b"],
  [1.0, "#c2410c"],
];

/** Thang màu theo nền. */
export function rampOf(theme: MapTheme): RampStop[] {
  return theme === "light" ? RAMP_LIGHT : RAMP_DARK;
}

/** Token màu cho canvas (phần nền do CSS lo, xem `.vnmap-stage[data-theme]`). */
export type MapThemeTokens = {
  /** Lưới kinh/vĩ tuyến. */
  graticule: string;
  /** Viền tỉnh ở trạng thái thường. */
  provinceStroke: string;
  /** Viền + quầng của tỉnh đang rê chuột. */
  provinceHover: string;
  /** Viền tỉnh đang chọn. */
  provinceActive: string;
  /** Viền xã. */
  communeStroke: string;
  /** Viền xã đang rê chuột / đang chọn. */
  communeActive: string;
  /**
   * Viền của vùng CÓ tài liệu. Cần vì màu thang không đủ: khi cả tỉnh chỉ có
   * một xã được cấp ít tài liệu, màu của nó nằm sát mốc 0 nên gần như không
   * phân biệt được với xã trắng. Viền này (cộng với số in trên nhãn) làm "có
   * tài liệu" đọc được mà không phải dựa vào màu — đúng yêu cầu không dùng màu
   * làm kênh thông tin duy nhất.
   */
  hasDocsStroke: string;
  /** Màu chữ "Đang tải…" vẽ trên canvas. */
  notice: string;
};

export const MAP_THEMES: Record<MapTheme, MapThemeTokens> = {
  dark: {
    graticule: "rgba(140, 190, 235, 0.09)",
    provinceStroke: "rgba(223, 241, 255, 0.25)",
    provinceHover: "#dff1ff",
    provinceActive: "#ff7a3c",
    communeStroke: "rgba(207, 230, 255, 0.28)",
    communeActive: "#ffd27a",
    hasDocsStroke: "rgba(255, 255, 255, 0.88)",
    notice: "rgba(143, 182, 216, 0.95)",
  },
  light: {
    graticule: "rgba(90, 110, 130, 0.13)",
    provinceStroke: "rgba(70, 60, 45, 0.38)",
    provinceHover: "#1f2937",
    provinceActive: "#b45309",
    communeStroke: "rgba(70, 60, 45, 0.3)",
    communeActive: "#b45309",
    hasDocsStroke: "rgba(24, 24, 27, 0.72)",
    // Chữ trên nền sáng phải ĐẬM: bài học từ /login — chữ trắng trên cam chỉ
    // đạt 2.6:1, không đọc được.
    notice: "rgba(60, 72, 88, 0.95)",
  },
};

/** Khoá localStorage nhớ lựa chọn nền (theo nếp `cds:vault:collapsed`). */
export const MAP_THEME_KEY = "cds:map:theme";

/** Đọc lựa chọn đã lưu; mặc định "dark" (HUD Veronica vốn nền tối). */
export function readMapTheme(): MapTheme {
  if (typeof window === "undefined") return "dark";
  try {
    const v = window.localStorage.getItem(MAP_THEME_KEY);
    return v === "light" ? "light" : "dark";
  } catch {
    // Chế độ riêng tư / chặn storage → dùng mặc định, không làm vỡ trang.
    return "dark";
  }
}

/** Lưu lựa chọn nền. Nuốt lỗi storage để không chặn thao tác đổi nền. */
export function writeMapTheme(theme: MapTheme): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(MAP_THEME_KEY, theme);
  } catch {
    /* không lưu được thì thôi — nền hiện tại vẫn đổi bình thường */
  }
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

/** Nội suy màu giữa hai hex theo tỉ lệ 0..1. Luôn trả về hex. */
function mixHex(a: string, b: string, t: number): string {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  const to2 = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${to2(r1 + (r2 - r1) * t)}${to2(g1 + (g2 - g1) * t)}${to2(b1 + (b2 - b1) * t)}`;
}

/**
 * Màu nội suy LIÊN TỤC theo tỉ lệ value/max (0..1) — dải mượt kiểu bản đồ nhiệt,
 * không phải 5 bậc thô. `max <= 0` (chưa có số liệu) → mốc 0.
 */
export function colorFor(value: number, max: number, theme: MapTheme): string {
  const stops = rampOf(theme);
  const r = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  let i = 0;
  while (i < stops.length - 1 && r > stops[i + 1][0]) i++;
  const [t0, c0] = stops[i];
  const [t1, c1] = stops[Math.min(i + 1, stops.length - 1)];
  if (t1 <= t0) return c0;
  return mixHex(c0, c1, Math.max(0, Math.min(1, (r - t0) / (t1 - t0))));
}

/** Chuỗi `linear-gradient` cho dải chú giải — khớp đúng `colorFor`. */
export function rampCss(theme: MapTheme): string {
  const stops = rampOf(theme)
    .map(([at, hex]) => `${hex} ${(at * 100).toFixed(0)}%`)
    .join(", ");
  return `linear-gradient(90deg, ${stops})`;
}
