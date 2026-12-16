"use client";

import { useRef, useState } from "react";
import { Download, HardDrive, TriangleAlert, Upload } from "lucide-react";
import type { DiskPart, DiskReport } from "@/lib/forensic/diskreport";
import { normalizeDiskReport } from "@/lib/forensic/diskreport";
import { api, fmtBytes, fmtNum, fmtTime, type SourceRow } from "../api";
import { ErrorBox, Panel } from "../ui";

const MAX_BYTES = 2 * 1024 * 1024;
const v = (x: unknown) => (x === null || x === undefined || x === "" ? "—" : String(x));

/** Đọc + kiểm tra o-dia.json phía trình duyệt (server vẫn kiểm lại). Ném Error kèm lý do. */
export async function readDiskReport(f: File): Promise<DiskReport> {
  if (f.size > MAX_BYTES) throw new Error("Tệp quá lớn — báo cáo ổ đĩa thường chỉ vài chục KB.");
  let json: unknown;
  try {
    json = JSON.parse(await f.text());
  } catch {
    throw new Error("Tệp không phải JSON hợp lệ.");
  }
  const r = normalizeDiskReport(json);
  if ("error" in r) throw new Error(r.error);
  return r.report;
}

const FS_LABEL: Record<string, string> = {
  linux_raid_member: "Thành viên RAID",
  LVM2_member: "Thành viên LVM",
  crypto_LUKS: "Mã hoá LUKS",
  swap: "Swap",
};

/** Cột RAID: dòng chính "RAID1 · md0", dòng phụ số ổ / vai trò / trạng thái (bỏ chú thích của mdadm). */
function raidCell(r: DiskPart["raid"]) {
  if (!r) return { main: "—", sub: "" };
  const main = [r.level?.toUpperCase(), r.name].filter(Boolean).join(" · ") || "RAID";
  // Báo cáo bản đầu ghi "a hoạt động / b làm việc / c lỗi"; với 0.90, "lỗi" tính cả khe trống.
  const old = r.state?.match(/^(\d+) hoạt động \/ \d+ làm việc \/ (\d+) lỗi$/);
  const sub = old
    ? `${old[1]}/${r.devices} khe có ổ · ${old[2]} khe trống hoặc lỗi`
    : r.state?.includes("khe")
      ? r.state
      : [r.devices && `${r.devices} ổ`, r.role?.replace(/^Active device (\d+)$/, "ổ này là số $1"), r.state?.replace(/\s*\(.*\)\s*$/, "")].filter(Boolean).join(" · ");
  return { main, sub };
}

function PartTable({ rows, label }: { rows: DiskPart[]; label: string }) {
  return (
    <div style={{ overflowX: "auto" }}>
      <table className="fx-table fx-table--compact fx-disk-t" aria-label={label}>
        <thead>
          <tr>
            <th>Phân vùng</th>
            <th className="num">Sector bắt đầu</th>
            <th className="num">Dung lượng</th>
            <th>Hệ thống tệp</th>
            <th>RAID</th>
            <th>UUID</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => {
            const raid = raidCell(p.raid);
            const name = p.label ?? p.partlabel;
            return (
              <tr key={p.name}>
                <td>
                  <span className="mono">{p.name}</span>
                  {name && <span className="fx-disk-sub">{name}</span>}
                </td>
                <td className="num mono">{p.start_sector == null ? "—" : fmtNum(p.start_sector)}</td>
                <td className="num" title={p.size_bytes == null ? undefined : `${fmtNum(p.size_bytes)} byte`}>
                  {p.size_bytes == null ? "—" : fmtBytes(p.size_bytes)}
                </td>
                <td>
                  {[p.fstype ? (FS_LABEL[p.fstype] ?? p.fstype) : null, p.fsver].filter(Boolean).join(" ") || "—"}
                  {p.parttype && <span className="fx-disk-sub">{p.parttype}</span>}
                </td>
                <td>
                  {raid.main}
                  {raid.sub && <span className="fx-disk-sub">{raid.sub}</span>}
                </td>
                <td className="mono fx-disk-uuid">{v(p.uuid)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Thông tin ổ đĩa (model, serial, phân vùng, RAID, SMART) nạp từ báo cáo của disk-collect.py. */
export function DiskInfo({ s, canEdit, onSaved }: { s: SourceRow; canEdit: boolean; onSaved: () => Promise<void> }) {
  const disk = s.device_info?.disk as DiskReport | undefined;
  const input = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const upload = async (f: File | undefined) => {
    if (!f) return;
    setErr(null);
    try {
      const report = await readDiskReport(f);
      setBusy(true);
      await api(`/sources/${s.id}`, { method: "PATCH", json: { disk: report } });
      await onSaved();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  const actions = (
    <>
      <a className="setting-btn fx-btn-sm" href="/tools/disk-collect.py" download>
        <Download size={13} aria-hidden /> Công cụ thu thập
      </a>
      {canEdit && (
        <>
          <input ref={input} type="file" accept=".json,application/json" className="sr-only" onChange={(e) => void upload(e.target.files?.[0])} />
          <button type="button" className="setting-btn fx-btn-sm" disabled={busy} onClick={() => input.current?.click()}>
            <Upload size={13} aria-hidden /> {busy ? "Đang nạp…" : disk ? "Nạp lại báo cáo" : "Nạp báo cáo ổ đĩa"}
          </button>
        </>
      )}
    </>
  );

  if (!disk)
    return (
      <Panel title="Thông tin ổ đĩa" icon={<HardDrive size={15} aria-hidden />} id="fx-src-disk" actions={actions}>
        <ErrorBox error={err} />
        <ol className="setting-hint" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.8 }}>
          <li>Tải “Công cụ thu thập” về máy đang cắm ổ cần phân tích (Linux, có Python 3).</li>
          <li>
            Khoá chỉ đọc rồi chạy: <code>sudo blockdev --setro /dev/sdX && sudo python3 disk-collect.py /dev/sdX &gt; o-dia.json</code>
          </li>
          <li>Bấm “Nạp báo cáo ổ đĩa” và chọn tệp o-dia.json — model, serial, phân vùng, RAID, SMART sẽ hiện ở đây.</li>
        </ol>
      </Panel>
    );

  const d = disk.device;
  const sm = disk.smart;
  const sectors = d.size_bytes && d.logical_sector ? d.size_bytes / d.logical_sector : null;
  return (
    <Panel
      title="Thông tin ổ đĩa"
      icon={<HardDrive size={15} aria-hidden />}
      id="fx-src-disk"
      actions={actions}
      sub={`Thu thập ${fmtTime(disk.collected_at)}${disk.host ? ` trên máy ${disk.host}` : ""}${disk.collector ? ` · ${disk.collector}` : ""}`}
    >
      <ErrorBox error={err} />
      {d.read_only === false && (
        <p className="fx-banner" role="status">
          <TriangleAlert size={14} aria-hidden /> Khi thu thập, ổ KHÔNG ở chế độ chỉ đọc — ghi rõ trong biên bản.
        </p>
      )}
      <div className="fx-disk-kv">
      <dl className="fx-dl">
        <dt>Model</dt>
        <dd>{v(d.model)}</dd>
        <dt>Serial</dt>
        <dd className="mono">{v(d.serial)}</dd>
        <dt>Dung lượng</dt>
        <dd>
          {d.size_bytes == null ? "—" : `${fmtBytes(d.size_bytes)} · ${fmtNum(d.size_bytes)} byte`}
          {sectors ? <span className="fx-disk-sub">{fmtNum(sectors)} sector × {v(d.logical_sector)} B (vật lý {v(d.physical_sector)} B)</span> : null}
        </dd>
        <dt>Bảng phân vùng</dt>
        <dd>
          {v(d.pttype?.toUpperCase())}
          {d.ptuuid ? <span className="mono"> · {d.ptuuid}</span> : null}
        </dd>
      </dl>
      <dl className="fx-dl">
        <dt>Giao tiếp</dt>
        <dd>{[d.transport?.toUpperCase(), d.rotational == null ? null : d.rotational ? "đĩa quay (HDD)" : "SSD"].filter(Boolean).join(" · ") || "—"}</dd>
        <dt>Firmware / WWN</dt>
        <dd className="mono">{[sm?.firmware ?? d.rev, d.wwn].filter(Boolean).join(" · ") || "—"}</dd>
        <dt>Chế độ đọc</dt>
        <dd className={d.read_only ? "fx-text-green" : d.read_only === false ? "fx-text-red" : ""}>
          {d.read_only ? "Chỉ đọc" : d.read_only === false ? "Có thể ghi" : "—"}
        </dd>
        <dt>SMART</dt>
        <dd className={sm?.passed === false ? "fx-text-red" : ""}>
          {sm
            ? [
                sm.passed == null ? null : sm.passed ? "Đạt" : "KHÔNG đạt",
                sm.power_on_hours != null && `${fmtNum(sm.power_on_hours as number)} giờ chạy`,
                sm.temperature_c != null && `${sm.temperature_c}°C`,
              ]
                .filter(Boolean)
                .join(" · ") || "—"
            : "—"}
          {sm && (sm.reallocated != null || sm.pending != null) && (
            <span className="fx-disk-sub">
              {v(sm.reallocated)} sector đã thay · {v(sm.pending)} chờ thay · {v(sm.uncorrectable)} không sửa được
            </span>
          )}
        </dd>
      </dl>
      </div>
      {disk.partitions.length > 0 && <PartTable rows={disk.partitions} label="Phân vùng" />}
      {disk.volumes.length > 0 && (
        <>
          <p className="setting-hint">Khối lồng bên trong (RAID / LVM / mã hoá):</p>
          <PartTable rows={disk.volumes} label="Khối lồng bên trong" />
        </>
      )}
      {disk.warnings.length > 0 && (
        <ul className="setting-hint" style={{ margin: 0, paddingLeft: 18 }}>
          {disk.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
