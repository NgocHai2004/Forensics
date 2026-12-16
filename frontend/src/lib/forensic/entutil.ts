/**
 * Rút THỰC THỂ từ văn bản bằng LUẬT (thuần, test được, không I/O, không gọi model).
 *
 * Học ý tưởng "đồ thị thực thể" của MiroFish nhưng KHÔNG dùng LLM cho định danh có cấu trúc: biển số, số tài khoản,
 * số hoá đơn, số container, CCCD/CMND có mẫu rõ ràng → luật cho kết quả TẤT ĐỊNH, kiểm lại được, không bịa.
 * Chỉ nhận khi có NGỮ CẢNH (từ khoá đứng trước) với loại dễ nhầm (tài khoản, hoá đơn, CCCD) để tránh bắt nhầm số bất kỳ.
 */
export type EntityType = "plate" | "bank_account" | "invoice" | "container" | "id_card" | "place" | "org";
export type Mention = { type: EntityType; value: string; display: string; index: number };

export const ENTITY_LABEL: Record<EntityType, string> = {
  plate: "Biển số xe",
  bank_account: "Số tài khoản",
  invoice: "Số hoá đơn",
  container: "Số container",
  id_card: "CCCD/CMND",
  place: "Địa danh (AI)",
  org: "Tổ chức (AI)",
};
/** Phiên bản bộ luật — tăng khi đổi luật để hệ thống quét lại toàn bộ hồ sơ. */
export const ENTITY_RULES_VERSION = 2;

const ISO_VAL: Record<string, number> = {};
{
  let v = 10;
  for (const ch of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
    if (v % 11 === 0) v++;
    ISO_VAL[ch] = v++;
  }
}
/** Chữ số kiểm tra ISO 6346 của 10 ký tự đầu (4 chữ + 6 số). */
export function isoCheckDigit(code10: string): number {
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const ch = code10[i];
    sum += (/\d/.test(ch) ? Number(ch) : ISO_VAL[ch]) * 2 ** i;
  }
  return (sum % 11) % 10;
}

// Biển số VN: 2 số tỉnh + seri (1–2 chữ, có thể kèm 1 số) + 4–5 số; viết "15C-888.88", "29A 123.45", "51F12345", "15C1-234.56".
const PLATE = /(?<![\p{L}\p{N}])(\d{2})\s?([A-Z]{1,2}\d?)\s?[-–]?\s?(\d{3})[.\s]?(\d{2})(?![\p{N}])|(?<![\p{L}\p{N}])(\d{2})([A-Z])\s?[-–]\s?(\d{4})(?![\p{N}.])/gu;
const CONTAINER = /(?<![\p{L}\p{N}])([A-Z]{3}[UJZ])\s?(\d{6})\s?[-–]?\s?(\d)(?![\p{N}])/gu;
const BANK = /(?:\bSTK\b|\bTK\b|t[àa]i\s+kho[ảa]n|tai\s+khoan|account)\s*(?:s[ốo]\s*)?(?:ng[âa]n\s+h[àa]ng\s*)?[:.#]?\s*((?:\d ?){7,18}\d)(?![.,]?\d)(?! \d)/giu;
const INVOICE = /(?:h[oó][áa]\s*đ[ơo]n|h[oó]a\s*đ[ơo]n|hoa\s*don|(?<![\p{L}\p{N}])H[ĐD](?![\p{L}]))(?:\s*(?:GTGT|gi[áa]\s*tr[ịi]\s*gia\s*t[ăa]ng|đi[ệe]n\s*t[ửu]))?\s*(?:s[ốo])?\s*[:.#-]?\s*(\d{7,8})(?!\d)/giu;
const IDCARD = /(?:CCCD|CMND|c[ăa]n\s*c[ướư][ớơ]?c(?:\s*c[ôo]ng\s*d[âa]n)?|ch[ứư]ng\s*minh\s*nh[âa]n\s*d[âa]n)\D{0,12}?(\d{12}|\d{9})(?!\d)/giu;

/** Rút mọi thực thể có cấu trúc trong một đoạn văn. Trùng (cùng loại + giá trị) chỉ giữ lần đầu. */
export function extractEntities(text: string): Mention[] {
  if (!text) return [];
  const out: Mention[] = [];
  const seen = new Set<string>();
  const push = (m: Mention) => {
    const k = `${m.type}|${m.value}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push(m);
  };
  for (const m of text.matchAll(CONTAINER)) {
    const code = m[1] + m[2];
    if (isoCheckDigit(code) !== Number(m[3])) continue; // sai chữ số kiểm tra → không phải số container hợp lệ
    push({ type: "container", value: `${code}${m[3]}`, display: `${m[1]} ${m[2]}-${m[3]}`, index: m.index ?? 0 });
  }
  for (const m of text.matchAll(PLATE)) {
    if (m[1]) {
      const prov = Number(m[1]);
      if (prov < 11 || prov > 99) continue;
      push({ type: "plate", value: `${m[1]}${m[2]}${m[3]}${m[4]}`, display: `${m[1]}${m[2]}-${m[3]}.${m[4]}`, index: m.index ?? 0 });
    } else {
      const prov = Number(m[5]);
      if (prov < 11 || prov > 99) continue;
      push({ type: "plate", value: `${m[5]}${m[6]}${m[7]}`, display: `${m[5]}${m[6]}-${m[7]}`, index: m.index ?? 0 });
    }
  }
  for (const m of text.matchAll(BANK)) {
    const digits = m[1].replace(/\D/g, "");
    if (digits.length < 8 || digits.length > 19) continue;
    if (/^0[35789]\d{8}$/.test(digits)) continue; // giống SĐT di động → để bộ SĐT xử lý, tránh nhầm
    push({ type: "bank_account", value: digits, display: m[1].trim().replace(/\s+/g, " "), index: m.index ?? 0 });
  }
  for (const m of text.matchAll(INVOICE)) push({ type: "invoice", value: m[1], display: m[1], index: m.index ?? 0 });
  for (const m of text.matchAll(IDCARD)) push({ type: "id_card", value: m[1], display: m[1], index: m.index ?? 0 });
  return out.sort((a, b) => a.index - b.index);
}

/** Khoá gộp địa danh / tổ chức (bỏ dấu, chữ thường, gọn khoảng trắng). */
export function nameKey(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Đoạn trích ngắn quanh vị trí thực thể. */
export function snippetAt(text: string, index: number, span = 70): string {
  const a = Math.max(0, index - span);
  const b = Math.min(text.length, index + span);
  return `${a > 0 ? "…" : ""}${text.slice(a, b).replace(/\s+/g, " ").trim()}${b < text.length ? "…" : ""}`;
}
