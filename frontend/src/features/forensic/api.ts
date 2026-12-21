/**
 * Client gọi API Forensic + tiện ích hiển thị dùng chung giữa các tab.
 */
export class ApiError extends Error {
  status: number;
  data: unknown;
  constructor(message: string, status: number, data: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export async function api<T = Record<string, unknown>>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const headers = new Headers(rest.headers);
  let body = rest.body;
  if (json !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(json);
  }
  const r = await fetch(`/api/cds/forensic${path}`, { ...rest, headers, body, cache: "no-store" });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError((data as { error?: string }).error || `Lỗi ${r.status}`, r.status, data);
  return data as T;
}

export function fmtBytes(n: number | string | null | undefined): string {
  const v = Number(n ?? 0);
  if (!Number.isFinite(v) || v <= 0) return "0 B";
  const u = ["B", "KB", "MB", "GB", "TB", "PB"];
  const i = Math.min(Math.floor(Math.log(v) / Math.log(1024)), u.length - 1);
  return `${(v / 1024 ** i).toLocaleString("vi-VN", { maximumFractionDigits: i ? 1 : 0 })} ${u[i]}`;
}

export function fmtNum(n: number | string | null | undefined): string {
  return Number(n ?? 0).toLocaleString("vi-VN");
}

/** Giờ Việt Nam. */
export function fmtTime(t: string | null | undefined): string {
  if (!t) return "—";
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return String(t);
  return d.toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour12: false });
}

/** Trạng thái → màu theo quy ước VAULT: xám chưa, xanh dương đang, xanh lá xong, vàng cảnh báo, đỏ lỗi. */
export type Tone = "gray" | "blue" | "green" | "yellow" | "red";

export const FILE_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: "Chưa xử lý", tone: "gray" },
  processing: { label: "Đang xử lý", tone: "blue" },
  done: { label: "Đã tiếp nhận", tone: "green" },
  warning: { label: "Có cảnh báo", tone: "yellow" },
  error: { label: "Lỗi", tone: "red" },
  unsupported: { label: "Chưa hỗ trợ phân tích", tone: "gray" },
  skipped: { label: "Đã bỏ qua", tone: "gray" },
};

export const SOURCE_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: "Chưa nạp", tone: "gray" },
  ingesting: { label: "Đang nạp", tone: "blue" },
  processing: { label: "Đang xử lý", tone: "blue" },
  ready: { label: "Sẵn sàng", tone: "green" },
  warning: { label: "Có cảnh báo", tone: "yellow" },
  error: { label: "Có lỗi", tone: "red" },
  paused: { label: "Tạm dừng", tone: "gray" },
  removed: { label: "Đã gỡ", tone: "gray" },
};

export const CASE_STATUS: Record<string, string> = {
  open: "Đang mở",
  analyzing: "Đang phân tích",
  closed: "Đã đóng",
  archived: "Lưu trữ",
};

export const ROLE_LABEL: Record<string, string> = {
  owner: "Chủ hồ sơ",
  analyst: "Phân tích viên",
  viewer: "Người xem",
};

export const DEVICE_TYPES: { key: string; label: string }[] = [
  { key: "android", label: "Điện thoại Android" },
  { key: "ios", label: "Điện thoại iOS" },
  { key: "windows", label: "Máy tính Windows" },
  { key: "macos", label: "Máy tính macOS" },
  { key: "linux", label: "Máy tính Linux" },
  { key: "hdd_ssd", label: "Ổ cứng HDD/SSD" },
  { key: "usb_sdcard", label: "USB / thẻ nhớ" },
  { key: "other", label: "Nguồn khác" },
];
export const deviceLabel = (k: string) => DEVICE_TYPES.find((d) => d.key === k)?.label ?? k;

export const CATEGORY_LABEL: Record<string, string> = {
  image: "Hình ảnh",
  video: "Video",
  audio: "Âm thanh",
  document: "Tài liệu",
  archive: "Tệp nén",
  database: "Cơ sở dữ liệu",
  email: "Email",
  text: "Văn bản",
  other: "Khác",
  unknown: "Chưa nhận dạng",
};

export const ACTION_LABEL: Record<string, string> = {
  "case.create": "Tạo hồ sơ",
  "case.update": "Sửa hồ sơ",
  "case.delete": "Ẩn hồ sơ",
  "case.ai_caption": "Chính sách mô tả ảnh AI",
  "case.purge_request": "Yêu cầu xoá dữ liệu (hết hạn lưu giữ)",
  "case.purge": "Đã xoá dữ liệu hồ sơ (hết hạn lưu giữ)",
  "member.grant": "Cấp quyền",
  "member.revoke": "Thu hồi quyền",
  "source.create": "Khai báo nguồn",
  "source.update": "Sửa nguồn",
  "source.remove": "Gỡ nguồn",
  "source.verify": "Đối chiếu SHA-256",
  "source.pause": "Tạm dừng xử lý",
  "source.resume": "Tiếp tục xử lý",
  "source.cancel": "Huỷ xử lý",
  "source.retry": "Chạy lại bước lỗi",
  "source.skip": "Bỏ qua tệp",
  "ingest.start": "Bắt đầu lượt nạp",
  "ingest.finish": "Kết thúc lượt nạp",
  "upload.complete": "Tiếp nhận tệp",
  "file.view": "Xem thông tin tệp",
  "file.preview": "Xem trước tệp",
  "file.download": "Tải bản sao",
  search: "Tìm kiếm",
  "bookmark.add": "Đánh dấu",
  "bookmark.remove": "Bỏ đánh dấu",
  "note.add": "Thêm ghi chú",
  "note.update": "Sửa ghi chú",
  "note.delete": "Xoá ghi chú",
  "tag.add": "Gắn tag",
  "tag.remove": "Gỡ tag",
  "report.export": "Xuất báo cáo",
  "audit.verify": "Kiểm tra nhật ký",
  "audit.export": "Xuất nhật ký (CSV)",
  "face.enable": "Bật nhận diện khuôn mặt",
  "face.disable": "Tắt nhận diện khuôn mặt",
  "face.params": "Đổi ngưỡng gom nhóm",
  "face.purge": "Xoá dữ liệu khuôn mặt",
  "face.move": "Chuyển / tách / gỡ khuôn mặt",
  "face.undo": "Hoàn tác sửa nhóm",
  "face.recluster": "Gom lại khuôn mặt",
  "person.update": "Sửa nhân vật",
  "person.merge": "Gộp nhân vật",
  "person.reject_pair": "Bác bỏ gợi ý cùng người",
  "subject.create": "Tạo đối tượng",
  "subject.update": "Sửa đối tượng",
  "subject.delete": "Xoá đối tượng",
  "subject.link": "Gắn định danh vào đối tượng",
  "subject.unlink": "Gỡ định danh khỏi đối tượng",
  "subject.reject": "Bác bỏ gợi ý ghép",
  "edge.create": "Vẽ cạnh quan hệ",
  "edge.delete": "Xoá cạnh quan hệ",
  "graph.save": "Lưu sơ đồ",
  "graph.delete": "Xoá sơ đồ",
  "graph.export": "Xuất sơ đồ",
  "assistant.ask": "Hỏi trợ lý AI",
  "assistant.delete": "Ẩn lượt hỏi trợ lý",
  "flow.read": "Quy trình đọc dữ liệu hồ sơ",
  "report.create": "Tạo báo cáo",
  "report.ai_draft": "AI soạn nháp báo cáo",
  "mirofish.project": "Tạo mô phỏng",
  "simulation.create": "Tạo mô phỏng",
  "simulation.run": "Chạy mô phỏng",
  "simulation.report": "Viết báo cáo mô phỏng",
  "simulation.delete": "Xoá mô phỏng",
  "photo.label": "Xác nhận / bác / gắn nhãn ảnh",
  "photo.relabel": "Chạy lại nhãn ảnh",
  "photo.collection.create": "Tạo bộ sưu tập ảnh",
  "photo.collection.rename": "Đổi tên bộ sưu tập ảnh",
  "photo.collection.delete": "Xoá bộ sưu tập ảnh",
  "photo.collection.add": "Thêm ảnh vào bộ sưu tập",
  "photo.collection.remove": "Gỡ ảnh khỏi bộ sưu tập",
  "report.update": "Sửa báo cáo",
  "report.delete": "Xoá báo cáo",
  "report.submit": "Gửi duyệt báo cáo",
  "report.approve": "Duyệt báo cáo",
  "report.reject": "Trả lại báo cáo",
  "report.reopen": "Rút báo cáo về nháp",
  "report.revise": "Tạo bản sửa báo cáo",
  "report.vault": "Đưa báo cáo vào VAULT",
};

export type CaseRow = {
  id: string;
  code: string;
  name: string;
  description: string;
  unit: string;
  notes: string;
  /** Thông tin thu giữ (migration 015; đồng bộ từ Mobile Forensic). */
  officer?: string;
  seized_place?: string;
  seized_on?: string;
  status: string;
  retention_until: string | null;
  ai_caption?: "all" | "selective" | "off";
  purge_requested_at?: string | null;
  purged_at?: string | null;
  purge_summary?: { files?: number; bytes?: number; blobsDeleted?: number; blobsShared?: number; manifestSha256?: string; vaultExports?: unknown[] } | null;
  created_at: string;
  updated_at: string;
  my_role: string;
  source_count: number;
  subject_count?: number;
  size_bytes: string;
  file_count: number;
  files_finished: number;
  owner_user_id: string;
};

export type SourceRow = {
  id: string;
  case_id: string;
  code: string;
  name: string;
  device_type: string;
  device_info: Record<string, unknown> & { integrity?: { checked_at: string; files: number; mismatched: number } };
  extraction_tool: string;
  extraction_tool_version: string;
  extracted_at: string | null;
  received_at: string;
  received_by: string;
  handover_ref: string;
  status: string;
  file_count: number;
  top_file_count: number;
  size_bytes: string;
  file_status: Record<string, number> | null;
  job_status: Record<string, Record<string, number>> | null;
  ingest_count: number;
};

export type FileRow = {
  id: string;
  source_id: string;
  parent_id: string | null;
  path: string;
  name: string;
  ext: string;
  mime: string | null;
  category: string | null;
  size_bytes: string;
  sha256: string;
  status: string;
  warnings: string[];
  is_deleted: boolean | null;
  created_at: string;
  dup_count: number;
};

/* ---------------- Ảnh thông minh (Khám phá / lưới / bộ sưu tập) ---------------- */

export type LabelLevel = "certain" | "likely" | "suggested";

/** Một ảnh trong lưới (GET media, photos/search). */
export type MediaItem = {
  file_id: string;
  source_id: string;
  width: number | null;
  height: number | null;
  taken_at: string | null;
  taken_at_source: string | null;
  has_gps: boolean;
  camera: string | null;
  thumb: boolean;
  decode_error: string | null;
  name: string;
  path: string;
  face_count: number;
  labels?: { label: string; level: LabelLevel }[];
};

export type PhotoReason = { kind: "visual" | "text" | "label"; detail: string };
export type PhotoHit = MediaItem & { score: number; reasons: PhotoReason[]; case_id?: string; case_code?: string };
export type PhotoSearchRes = { items: PhotoHit[]; degraded: boolean; tookMs: number; hiddenStickers?: number };

/** Bộ sưu tập vụ việc (nhóm 1) — task-10-api-shapes.md. */
export type CollectionQuery = { q?: string; labels?: string[]; from?: string; to?: string; sourceId?: string; personId?: string };
export type PhotoCollection = {
  id: string;
  name: string;
  n: number;
  cover: string | null;
  createdAt: string | null;
  createdBy: string | null;
  editable: boolean;
  query: CollectionQuery | null;
};

/** Nhóm trùng / tương tự (photos/groups). */
export type PhotoGroup = { kind: "dup" | "similar"; groupId: number; n: number; saved: number; cover: string | null };

export type OverviewItem = { label: string; vi: string; count: number; cover: string | null; ai: boolean };
export type PhotoOverview = {
  total: number;
  groups: { id: number; vi: string; items: OverviewItem[] }[];
  time: { month: string; n: number }[];
  noTime: number;
  persons: { id: string; label: string | null; seq: number; n: number; cover_face: string }[];
  places: { province: string; ward: string; n: number }[];
  dup: { groups: number; saved: number };
  similar: { groups: number };
  bookmarked: number;
  collections: PhotoCollection[];
};

/** Ảnh thu nhỏ dẫn xuất (route sẵn có). */
export const thumbUrl = (fileId: string) => `/api/cds/forensic/files/${fileId}/media?thumb=1`;

/** Sự kiện toàn trang: nhãn ảnh vừa đổi (xác nhận / bác / gắn) → tab Hình ảnh tải lại số đếm. */
export const PHOTO_LABELS_CHANGED = "fx:photo-labels-changed";
