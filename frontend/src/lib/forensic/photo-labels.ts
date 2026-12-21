/**
 * Từ điển nhãn ảnh (dùng chung route + worker, thuần dữ liệu): đủ bộ nhãn spec §4 + `txt.has_text`
 * trong photo-labels.json. Nhãn động `src.app:<package>` (luật đường dẫn) không có trong từ điển.
 * Ngưỡng = thang sigmoid SigLIP2 (nhãn thị giác); ghi đè bằng env FORENSIC_LABEL_THRESHOLDS="k=v,k=v".
 * Ngưỡng hiệu chỉnh 03/12 (Task 8b) trên 334 ảnh thật của 2 hồ sơ prod + 3 fixture bằng
 * scripts/forensic-photo-calibrate.ts (nhãn tay scripts/fixtures/photos-eval.json); bảng ở spec §8.
 * Thang mỗi nhãn khác nhau rất xa (0,0002 … 0,65) — đừng chỉnh đồng loạt. Câu mô tả chỉ tiếng Anh, trừ
 * fin.invoice/fin.receipt/scr.chat: câu tiếng Việt làm SigLIP2 "đọc chữ" → điểm nền cao trên sticker/ảnh có chữ Việt.
 */
import raw from "./photo-labels.json";

export type LabelDef = {
  key: string;
  group: number;
  vi: string;
  /** Cụm từ (viết thường, bỏ dấu) nhận ra nhãn trong câu tìm. */
  words: string[];
  /** Câu mô tả cho zero-shot SigLIP2 (nhãn thị giác), Việt + Anh; điểm = max trên các câu. */
  prompts?: string[];
  threshold?: number;
  visual: boolean;
};

const GROUP_NAMES = [
  "Liên quan vụ việc",
  "Tài liệu, giấy tờ",
  "Tài chính, giao dịch",
  "Tin nhắn, màn hình",
  "Đồ vật, phương tiện",
  "Con người",
  "Địa điểm",
  "Thời gian",
  "Nguồn gốc",
  "Trùng lặp, tương tự",
  "Trạng thái dữ liệu",
  "Đã đánh dấu",
];
/** 12 nhóm spec §4. `name` giữ cho mã đợt 1; `vi` là tên theo giao diện Task 7 (cùng giá trị). */
export const GROUPS: { id: number; vi: string; name: string }[] = GROUP_NAMES.map((vi, i) => ({ id: i + 1, vi, name: vi }));

export const LABELS: LabelDef[] = raw as LabelDef[];

const BY_KEY = new Map(LABELS.map((l) => [l.key, l]));
export const labelDef = (key: string): LabelDef | undefined => BY_KEY.get(key);

/**
 * Mã nhãn model mô tả ảnh được phép trả (`nhan` của caption): bỏ `src.*` / `st.*` — nguồn gốc và trạng thái
 * dữ liệu chỉ xác định bằng đường dẫn/metadata, model nhìn ảnh không biết.
 */
export const CAPTION_LABEL_KEYS: string[] = LABELS.filter((l) => !/^(src|st)\./.test(l.key)).map((l) => l.key);

/** Ngưỡng nhãn không có trong từ điển / không khai ngưỡng (nhãn luật, OCR, nhãn động src.app:*). */
export const DEFAULT_THRESHOLD = 0.5;

let envRaw: string | undefined;
let envMap = new Map<string, number>();
/** Ngưỡng hiển thị của nhãn: env FORENSIC_LABEL_THRESHOLDS ("obj.car=0.2,fin.cash=0.15") > json > 0,5. */
export function labelThreshold(key: string): number {
  const raw = process.env.FORENSIC_LABEL_THRESHOLDS;
  if (raw !== envRaw) {
    envRaw = raw;
    envMap = new Map();
    for (const part of (raw ?? "").split(",")) {
      const [k, v] = part.split("=").map((x) => x?.trim());
      const n = Number(v);
      if (k && v && Number.isFinite(n) && n > 0 && n <= 1) envMap.set(k, n);
    }
  }
  return envMap.get(key) ?? BY_KEY.get(key)?.threshold ?? DEFAULT_THRESHOLD;
}

/** Viết thường, bỏ dấu, đ→d, mọi ký tự không phải chữ/số thành 1 khoảng trắng. */
export function foldVi(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const FOLDED = LABELS.map((l) => ({ key: l.key, words: l.words.map(foldVi).filter(Boolean) }));

/** Các nhãn có cụm từ xuất hiện NGUYÊN TỪ trong câu (không phân biệt dấu/hoa thường), theo thứ tự từ điển. */
export function resolveLabelWords(text: string): string[] {
  const t = ` ${foldVi(text)} `;
  if (!t.trim()) return [];
  return FOLDED.filter((l) => l.words.some((w) => t.includes(` ${w} `))).map((l) => l.key);
}
