/**
 * Nhóm thao tác nhật ký — dùng chung server (lọc SQL, CSV) và client (màu, biểu tượng, chip lọc).
 * Không import gì phía server để client dùng được.
 */
export type AuditGroup = "access" | "evidence" | "analysis" | "ai" | "report" | "admin";

export const AUDIT_GROUPS: { key: AuditGroup; label: string; hint: string }[] = [
  { key: "evidence", label: "Nạp & bảo toàn", hint: "Khai báo nguồn, lượt nạp, tiếp nhận tệp, đối chiếu SHA-256, xử lý" },
  { key: "access", label: "Truy cập dữ liệu", hint: "Xem, xem trước, tải bản sao, tìm kiếm, quy trình đọc dữ liệu" },
  { key: "analysis", label: "Khai thác", hint: "Đánh dấu, ghi chú, tag, nhân vật, đối tượng, sơ đồ, nhãn ảnh" },
  { key: "ai", label: "AI", hint: "Hỏi trợ lý, AI soạn nháp, mô phỏng" },
  { key: "report", label: "Báo cáo", hint: "Tạo, sửa, gửi duyệt, duyệt, xuất, đưa vào VAULT" },
  { key: "admin", label: "Quản trị", hint: "Hồ sơ, thành viên, chính sách, kiểm tra / xuất nhật ký" },
];

/** Tiền tố → nhóm. Kiểm theo thứ tự: luật cụ thể trước. */
const RULES: [RegExp, AuditGroup][] = [
  [/^(report\.ai_draft|assistant\.|simulation\.|mirofish\.)/, "ai"],
  [/^report\./, "report"],
  [/^(file\.|search$|flow\.read$)/, "access"],
  [/^(source\.|ingest\.|upload\.|case\.purge)/, "evidence"],
  [/^(bookmark|note|tag|face|person|subject|edge|graph|photo)\./, "analysis"],
];

export function auditGroupOf(action: string): AuditGroup {
  for (const [re, g] of RULES) if (re.test(action)) return g;
  return "admin";
}

/** Biểu thức SQL tương đương auditGroupOf (cột `action`) — giữ đồng bộ với RULES. */
export const AUDIT_GROUP_SQL = `CASE
  WHEN action ~ '^(report\\.ai_draft|assistant\\.|simulation\\.|mirofish\\.)' THEN 'ai'
  WHEN action ~ '^report\\.' THEN 'report'
  WHEN action ~ '^(file\\.|search$|flow\\.read$)' THEN 'access'
  WHEN action ~ '^(source\\.|ingest\\.|upload\\.|case\\.purge)' THEN 'evidence'
  WHEN action ~ '^(bookmark|note|tag|face|person|subject|edge|graph|photo)\\.' THEN 'analysis'
  ELSE 'admin' END`;
