/**
 * Chính sách vận hành Forensic (hàm THUẦN — dùng chung route Next + worker, có test).
 *  - Mô tả ảnh bằng AI theo hồ sơ: all / selective / off.
 *  - Khung giờ chạy hàng "llm" (vision model dùng chung GPU với CĐS): FORENSIC_LLM_HOURS="22-6" (giờ VN).
 *  - Hạn lưu giữ: quá hạn khi ngày hôm nay (giờ VN) đã SAU retention_until.
 */
export const CAPTION_POLICIES = ["all", "selective", "off"] as const;
export type CaptionPolicy = (typeof CAPTION_POLICIES)[number];

/** Cạnh ngắn dưới mức này coi là biểu tượng / ảnh thu nhỏ. */
export const SELECTIVE_MIN_SIDE = 300;
const CACHE_DIR = /(^|\/)(cache|caches|\.?thumbnails?|\.?thumbs?|emojis?|stickers?|avatars?|icons?|\.trash|\.Trash-\d+|Android\/(?:data|media|obb)|_aqf\/apk)(\/|$)/i;

export type CaptionDecision = { ok: true } | { ok: false; reason: string };

/** Ảnh này có gửi vision model không. `dupCaptioned` = đã có ảnh gần trùng (cùng dHash) được mô tả / đang xếp mô tả. */
export function captionWanted(
  policy: string,
  img: { width: number | null; height: number | null; path: string; dupCaptioned?: boolean }
): CaptionDecision {
  if (policy === "off") return { ok: false, reason: "hồ sơ tắt mô tả ảnh bằng AI" };
  const normPath = img.path.replace(/!\//g, "/");
  if (CACHE_DIR.test(normPath)) return { ok: false, reason: "thư mục bộ nhớ đệm / hệ thống app" };
  if (img.width && img.height && Math.min(img.width, img.height) < SELECTIVE_MIN_SIDE) {
    return { ok: false, reason: `ảnh nhỏ (< ${SELECTIVE_MIN_SIDE}px)` };
  }
  if (policy !== "selective") return { ok: true };
  // Đường dẫn trong gói dạng "goi.zip!/a/b" → tách theo cả "/" lẫn "!/".
  if (CACHE_DIR.test(img.path.replace(/!\//g, "/"))) return { ok: false, reason: "thư mục bộ nhớ đệm / biểu tượng (chế độ chọn lọc)" };
  if (img.width && img.height && Math.min(img.width, img.height) < SELECTIVE_MIN_SIDE) {
    return { ok: false, reason: `ảnh nhỏ (< ${SELECTIVE_MIN_SIDE}px, chế độ chọn lọc)` };
  }
  if (img.dupCaptioned) return { ok: false, reason: "gần trùng ảnh đã mô tả (chế độ chọn lọc)" };
  return { ok: true };
}

/** Giờ hiện tại theo giờ Việt Nam (UTC+7, không có giờ mùa hè). */
export function vnHour(d = new Date()): number {
  return (d.getUTCHours() + 7) % 24;
}

/** "22-6" → từ 22h đến TRƯỚC 6h; "8-17" → 8h…16h59. Rỗng / sai cú pháp → null (không giới hạn). */
export function parseHours(spec: string | undefined | null): { from: number; to: number } | null {
  const m = /^\s*(\d{1,2})\s*-\s*(\d{1,2})\s*$/.exec(spec ?? "");
  if (!m) return null;
  const from = Number(m[1]);
  const to = Number(m[2]) % 24;
  if (from > 23 || Number(m[2]) > 24 || from === to) return null;
  return { from, to };
}

export function inHourWindow(spec: string | undefined | null, d = new Date()): boolean {
  const w = parseHours(spec);
  if (!w) return true;
  const h = vnHour(d);
  return w.from < w.to ? h >= w.from && h < w.to : h >= w.from || h < w.to;
}

/** Ngày hôm nay theo giờ VN dạng YYYY-MM-DD. */
export function vnToday(d = new Date()): string {
  return new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
}

/** Quá hạn lưu giữ: hôm nay (VN) đã SAU ngày hạn (ngày hạn là ngày cuối còn giữ). Nhận chuỗi YYYY-MM-DD. */
export function retentionExpired(retentionUntil: string | null | undefined, d = new Date()): boolean {
  if (!retentionUntil || !/^\d{4}-\d{2}-\d{2}/.test(retentionUntil)) return false;
  return vnToday(d) > retentionUntil.slice(0, 10);
}
