/**
 * Báo cáo ổ đĩa do public/tools/disk-collect.py sinh ra (chạy trên máy cắm ổ).
 * Dữ liệu do người dùng tải lên → KHÔNG tin: chỉ giữ trường trong danh sách trắng,
 * cắt độ dài chuỗi, giới hạn số phần tử. Lưu vào sources.device_info.disk.
 */

export type DiskPart = {
  name: string;
  path: string | null;
  type: string | null;
  parent: string | null;
  start_sector: number | null;
  size_bytes: number | null;
  fstype: string | null;
  fsver: string | null;
  uuid: string | null;
  label: string | null;
  partuuid: string | null;
  parttype: string | null;
  partlabel: string | null;
  mountpoint: string | null;
  raid?: Record<string, string> | null;
};

export type DiskReport = {
  format: "cds-disk-report";
  version: 1;
  collector: string | null;
  collected_at: string | null;
  host: string | null;
  device: {
    path: string | null;
    model: string | null;
    serial: string | null;
    vendor: string | null;
    rev: string | null;
    wwn: string | null;
    transport: string | null;
    rotational: boolean | null;
    read_only: boolean | null;
    size_bytes: number | null;
    logical_sector: number | null;
    physical_sector: number | null;
    pttype: string | null;
    ptuuid: string | null;
  };
  partitions: DiskPart[];
  volumes: DiskPart[];
  smart: Record<string, string | number | boolean | null> | null;
  warnings: string[];
};

const RAID_KEYS = ["level", "devices", "array_uuid", "name", "created", "state", "role", "used_size", "updated", "metadata"];
const SMART_KEYS = ["model_family", "model", "serial", "firmware", "passed", "power_on_hours", "power_cycles", "temperature_c", "rotation_rpm", "reallocated", "pending", "uncorrectable"];

type O = Record<string, unknown>;
const obj = (v: unknown): O | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as O) : null);
const s = (v: unknown, max = 200): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const b = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);

function pick<T>(src: O | null, keys: string[], f: (v: unknown) => T): Record<string, T> | null {
  if (!src) return null;
  const out: Record<string, T> = {};
  for (const k of keys) if (k in src) out[k] = f(src[k]);
  return Object.keys(out).length ? out : null;
}

function part(v: unknown): DiskPart | null {
  const p = obj(v);
  const name = s(p?.name, 64);
  if (!p || !name) return null;
  return {
    name,
    path: s(p.path, 128),
    type: s(p.type, 32),
    parent: s(p.parent, 64),
    start_sector: n(p.start_sector),
    size_bytes: n(p.size_bytes),
    fstype: s(p.fstype, 64),
    fsver: s(p.fsver, 32),
    uuid: s(p.uuid, 80),
    label: s(p.label, 128),
    partuuid: s(p.partuuid, 80),
    parttype: s(p.parttype, 80),
    partlabel: s(p.partlabel, 128),
    mountpoint: s(p.mountpoint, 256),
    raid: pick(obj(p.raid), RAID_KEYS, (x) => s(String(x ?? ""), 120) ?? ""),
  };
}

const list = (v: unknown, max: number) => (Array.isArray(v) ? v.slice(0, max).map(part).filter((x): x is DiskPart => !!x) : []);

export function normalizeDiskReport(raw: unknown): { report: DiskReport } | { error: string } {
  const r = obj(raw);
  if (!r || r.format !== "cds-disk-report") return { error: "Không phải báo cáo ổ đĩa của disk-collect.py" };
  if (r.version !== 1) return { error: `Phiên bản báo cáo không hỗ trợ: ${String(r.version)}` };
  const d = obj(r.device);
  if (!d) return { error: "Báo cáo thiếu thông tin thiết bị" };
  const t = s(r.collected_at, 40);
  return {
    report: {
      format: "cds-disk-report",
      version: 1,
      collector: s(r.collector, 60),
      collected_at: t && !Number.isNaN(Date.parse(t)) ? t : null,
      host: s(r.host, 120),
      device: {
        path: s(d.path, 128),
        model: s(d.model, 120),
        serial: s(d.serial, 120),
        vendor: s(d.vendor, 60),
        rev: s(d.rev, 40),
        wwn: s(d.wwn, 60),
        transport: s(d.transport, 20),
        rotational: b(d.rotational),
        read_only: b(d.read_only),
        size_bytes: n(d.size_bytes),
        logical_sector: n(d.logical_sector),
        physical_sector: n(d.physical_sector),
        pttype: s(d.pttype, 20),
        ptuuid: s(d.ptuuid, 80),
      },
      partitions: list(r.partitions, 128),
      volumes: list(r.volumes, 128),
      smart: pick(obj(r.smart), SMART_KEYS, (x) => (typeof x === "string" ? s(x, 120) : typeof x === "boolean" ? x : n(x))),
      warnings: Array.isArray(r.warnings) ? r.warnings.slice(0, 20).map((w) => s(w, 300)).filter((w): w is string => !!w) : [],
    },
  };
}
