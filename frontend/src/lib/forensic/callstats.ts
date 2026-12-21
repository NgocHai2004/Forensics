/** Phân loại cuộc gọi cho tab Cuộc gọi — một quy tắc dùng chung cho SQL thống kê, bộ lọc và giao diện. */
export type CallCat = "in" | "out" | "missed";

/** Cuộc đến KHÔNG kết nối (nhỡ / từ chối / bị chặn / hộp thư thoại). */
export const MISSED_STATUSES = ["missed", "rejected", "blocked", "voicemail"] as const;

export function callCat(direction: string | null, status: string | null): CallCat {
  if (direction === "out" || status === "outgoing") return "out";
  if (status && (MISSED_STATUSES as readonly string[]).includes(status)) return "missed";
  return "in";
}

/** Tham số lọc artifacts tương ứng từng nhóm (status nhiều giá trị nối bằng dấu phẩy). */
export function catFilter(cat: string | null): { direction?: string; status?: string } {
  if (cat === "out") return { direction: "out" };
  if (cat === "missed") return { status: MISSED_STATUSES.join(",") };
  if (cat === "in") return { direction: "in", status: "answered,answered_externally" };
  return {};
}

/** Cùng quy tắc callCat, viết bằng SQL (alias bảng artifacts = x). */
export const CALL_CAT_SQL = `CASE WHEN x.direction='out' OR x.status='outgoing' THEN 'out'
  WHEN x.status IN (${MISSED_STATUSES.map((s) => `'${s}'`).join(",")}) THEN 'missed' ELSE 'in' END`;

/** Lưới nhịp gọi 7×24: hàng = thứ (0 = Thứ hai … 6 = Chủ nhật), cột = giờ, theo giờ Việt Nam. */
export function heatGrid(rows: { dow: number; hour: number; n: number }[]): number[][] {
  const g = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  for (const r of rows) {
    // Postgres ISODOW: 1 = Thứ hai … 7 = Chủ nhật.
    const d = r.dow - 1;
    if (d >= 0 && d < 7 && r.hour >= 0 && r.hour < 24) g[d][r.hour] += r.n;
  }
  return g;
}
