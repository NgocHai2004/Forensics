"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Ban, ChevronRight, Cpu, Download, Files, FolderOpen, Folders, HardDrive, History, LayoutGrid, List, ListChecks, Pause, Play, Plus, RefreshCw, ServerCog, ShieldAlert, ShieldCheck, ShieldQuestion, SkipForward, Trash2, TriangleAlert, Upload, User, X } from "lucide-react";
import { api, ACTION_LABEL, DEVICE_TYPES, deviceLabel, fmtBytes, fmtNum, fmtTime, SOURCE_STATUS, type SourceRow } from "../api";
import { DEV_COLOR, DEV_LABEL, DeviceArt, devKind, devTitle } from "../deviceArt";
import { BrandArt } from "../brandArt";
import { DiskInfo } from "./DiskInfo";
import { useFx } from "../context";
import { Empty, ErrorBox, Field, fileStatusParts, IconBtn, InfoTip, Meter, PageHead, Panel, Seal, StackBar, StatusBadge } from "../ui";
import { filesFromDrop, filesFromInput, getPending, setPending, uploadAll, type PickedFile, type UpItem } from "../uploader";
import "./sources.css";

export const STEP_LABEL: Record<string, string> = { import: "Nạp máy chủ", identify: "Nhận dạng", extract: "Giải nén", media: "Ảnh: EXIF, thu nhỏ", faces: "Khuôn mặt", caption: "AI mô tả ảnh", doctext: "Trích chữ tài liệu", docsum: "AI tóm tắt", audio: "Phiên âm", video: "Video", vcaption: "AI mô tả video", vfaces: "Mặt trong video", sqlite: "Đọc CSDL", email: "Đọc email" };

const VIEW_KEY = "cds:fx:sources-view";
const fmtDay = (t: string) => new Date(t).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric" });
function readView(): "grid" | "table" {
  if (typeof window === "undefined") return "grid";
  try {
    return localStorage.getItem(VIEW_KEY) === "table" ? "table" : "grid";
  } catch {
    return "grid";
  }
}

/** Tên hiển thị + dòng phụ (chủ máy / serial / model) cho một nguồn. */
function srcIdentity(s: SourceRow) {
  const info = s.device_info ?? {};
  const model = typeof info.model === "string" ? info.model : "";
  const t = devTitle(s.name);
  const owner = (typeof info.owner === "string" && info.owner) || t.owner;
  const serial = (typeof info.serial === "string" && info.serial) || t.serial;
  const cleanModel = model.replace(/\s*\((demo|thử)\)\s*$/i, "");
  return {
    kind: devKind(s.device_type, `${s.name} ${model}`),
    brandText: [s.name, model, info.manufacturer, info.brand].filter((x) => typeof x === "string").join(" "),
    title: t.title,
    owner,
    serial,
    model: cleanModel && !t.title.toLowerCase().includes(cleanModel.toLowerCase()) ? cleanModel : "",
    tool: [s.extraction_tool, s.extraction_tool_version].filter(Boolean).join(" ").replace(/\s*\((demo|thử)\)\s*$/i, ""),
  };
}

/** Thông số máy (Mobile Forensic đồng bộ sang device_info): HĐH, IMEI, SĐT, SIM, bộ nhớ. */
function deviceFacts(s: SourceRow) {
  const i = s.device_info ?? {};
  const t = (k: string) => (typeof i[k] === "string" ? (i[k] as string) : "");
  const n = (k: string) => (typeof i[k] === "number" ? (i[k] as number) : null);
  const total = n("storage_total");
  const free = n("storage_free");
  return [
    t("os") && { key: "os", title: t("build") ? `Hệ điều hành · build ${t("build")}` : "Hệ điều hành", text: [t("os"), t("patch") && `bản vá ${t("patch")}`].filter(Boolean).join(" · "), mono: false },
    t("imei") && { key: "imei", title: "IMEI", text: `IMEI ${t("imei")}`, mono: true },
    t("phone") && { key: "phone", title: "Số điện thoại của máy", text: t("phone"), mono: true },
    t("sim") && { key: "sim", title: "Nhà mạng SIM", text: `SIM ${t("sim")}`, mono: false },
    total && { key: "storage", title: "Bộ nhớ máy: đã dùng / tổng", text: `${fmtBytes(total - (free ?? 0))} / ${fmtBytes(total)}`, mono: false },
  ].filter((x): x is { key: string; title: string; text: string; mono: boolean } => Boolean(x));
}

/** Đếm tiến độ xử lý tệp của một nguồn. */
function srcProgress(s: SourceRow) {
  const fs = s.file_status ?? {};
  const errors = fs.error ?? 0;
  const finished = (fs.done ?? 0) + (fs.warning ?? 0) + errors + (fs.skipped ?? 0) + (fs.unsupported ?? 0);
  const pct = s.file_count > 0 ? Math.min(100, Math.round((finished / s.file_count) * 100)) : 0;
  return { errors, warnings: fs.warning ?? 0, finished, pct };
}

function SealIcon({ s }: { s: SourceRow }) {
  const i = s.device_info?.integrity;
  if (!i)
    return (
      <span className="fx-sc-seal is-none" title="Chưa đối chiếu SHA-256 lại với bản gốc">
        <ShieldQuestion size={14} aria-label="Chưa đối chiếu" />
      </span>
    );
  return i.mismatched ? (
    <span className="fx-sc-seal is-bad" title={`${fmtNum(i.mismatched)} tệp lệch SHA-256 — đối chiếu lúc ${fmtTime(i.checked_at)}`}>
      <ShieldAlert size={14} aria-label="Lệch SHA-256" />
    </span>
  ) : (
    <span className="fx-sc-seal is-ok" title={`SHA-256 khớp ${fmtNum(i.files)} tệp — đối chiếu lúc ${fmtTime(i.checked_at)}`}>
      <ShieldCheck size={14} aria-label="SHA-256 khớp" />
    </span>
  );
}

/** Tổng quan nguồn của hồ sơ: tiến độ xử lý gộp · theo loại thiết bị · tiếp nhận gần đây (tính từ danh sách nguồn, không gọi thêm API). */
function SourceOverview({ sources }: { sources: SourceRow[] }) {
  const fx = useFx();
  const fs: Record<string, number> = {};
  for (const s of sources) for (const [k, n] of Object.entries(s.file_status ?? {})) fs[k] = (fs[k] ?? 0) + n;
  const total = Object.values(fs).reduce((a, n) => a + n, 0);
  const parts = fileStatusParts(fs);
  const finished = (fs.done ?? 0) + (fs.warning ?? 0) + (fs.error ?? 0) + (fs.skipped ?? 0) + (fs.unsupported ?? 0);
  const pct = total ? Math.round((finished / total) * 100) : 0;
  const kinds = new Map<ReturnType<typeof devKind>, { n: number; files: number; bytes: number }>();
  for (const s of sources) {
    const k = srcIdentity(s).kind;
    const v = kinds.get(k) ?? { n: 0, files: 0, bytes: 0 };
    v.n++;
    v.files += s.file_count;
    v.bytes += Number(s.size_bytes || 0);
    kinds.set(k, v);
  }
  const byKind = [...kinds].sort((a, b) => b[1].files - a[1].files);
  const maxFiles = Math.max(1, ...byKind.map(([, v]) => v.files));
  const recent = [...sources].sort((a, b) => String(b.received_at).localeCompare(String(a.received_at))).slice(0, 3);
  const bytes = sources.reduce((a, s) => a + Number(s.size_bytes || 0), 0);
  const verified = sources.filter((s) => s.device_info?.integrity && !s.device_info.integrity.mismatched).length;
  return (
    <div className="fx-sov">
      <Panel
        title="Tiến độ xử lý"
        icon={<ListChecks size={15} aria-hidden />}
        sub={`${fmtNum(total)} tệp · ${fmtBytes(bytes)} · ${verified}/${sources.length} nguồn đã đối chiếu SHA-256`}
      >
        <div className="fx-sov-pct">
          <b>{pct}%</b>
          <StackBar total={total} parts={parts} />
        </div>
        <ul className="fx-sov-legend">
          {parts
            .filter((x) => x.n > 0)
            .map((x) => (
              <li key={x.label}>
                <span className={`fx-sov-dot fx-bg--${x.tone}`} aria-hidden />
                {x.label}
                <b>{fmtNum(x.n)}</b>
              </li>
            ))}
        </ul>
      </Panel>
      <Panel title="Theo loại thiết bị" icon={<HardDrive size={15} aria-hidden />}>
        <ul className="fx-sov-kinds">
          {byKind.map(([k, v]) => (
            <li key={k}>
              <DeviceArt kind={k} size={26} />
              <span className="fx-sov-k-main">
                <span className="fx-sov-k-name">{DEV_LABEL[k]}</span>
                <span className="fx-sov-bar" aria-hidden>
                  <span style={{ width: `${Math.round((v.files / maxFiles) * 100)}%`, background: DEV_COLOR[k] }} />
                </span>
              </span>
              <span className="fx-sov-k-num">
                <b>{v.n}</b> nguồn · {fmtNum(v.files)} tệp · {fmtBytes(v.bytes)}
              </span>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title="Tiếp nhận gần đây" icon={<History size={15} aria-hidden />}>
        <ul className="fx-sov-recent">
          {recent.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => fx.go("sources", { open: s.id })}
                title={[`${s.code} ${s.name}`, `Tiếp nhận ${fmtTime(s.received_at)}`, [s.extraction_tool, s.extraction_tool_version].filter(Boolean).join(" ")].filter(Boolean).join("\n")}
              >
                <span className="mono fx-sov-code">{s.code}</span>
                <span className="fx-sov-name">{s.name}</span>
                <span className="fx-sov-meta">{fmtTime(s.received_at)}</span>
              </button>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}

function SourceCard({ s, onOpen }: { s: SourceRow; onOpen: () => void }) {
  const id = srcIdentity(s);
  const p = srcProgress(s);
  const st = SOURCE_STATUS[s.status] ?? { label: s.status, tone: "gray" };
  const running = s.status === "ingesting" || s.status === "processing";
  const tone = p.errors ? "red" : running ? "blue" : p.pct >= 100 ? "green" : "blue";
  return (
    <button type="button" className="fx-sc" style={{ ["--dv" as string]: DEV_COLOR[id.kind] }} onClick={onOpen} aria-label={`${s.code} ${id.title} — ${st.label}`}>
      <span className="fx-sc-top">
        <span className="mono fx-sc-code">{s.code}</span>
        <span className={`fx-sc-st fx-sc-st--${st.tone}`}>
          <i aria-hidden />
          {p.errors && !running ? `${fmtNum(p.errors)} lỗi` : st.label}
        </span>
      </span>
      <span className="fx-sc-art" aria-hidden>
        <BrandArt kind={id.kind} text={id.brandText} size={60} />
      </span>
      <span className="fx-sc-name" title={s.name}>
        {id.title}
      </span>
      <span className="fx-sc-sub">
        {id.owner ? (
          <>
            <User size={11} aria-hidden /> {id.owner}
          </>
        ) : id.serial ? (
          <span className="mono">SN {id.serial}</span>
        ) : (
          id.model || deviceLabel(s.device_type)
        )}
      </span>
      {/* luôn render — lưới con (subgrid) cần đủ 6 vùng để mọi thẻ thẳng hàng ngang */}
      <span className={`fx-sc-tool ${id.tool ? "" : "is-empty"}`} title={id.tool ? "Phần mềm trích xuất — ghi nhận tự động từ thiết bị trích xuất chuyên dụng" : undefined} aria-hidden={!id.tool || undefined}>
        {id.tool && (
          <>
            <Cpu size={12} aria-hidden /> {id.tool}
          </>
        )}
      </span>
      <span className="fx-sc-foot">
        <span title="Số tệp">
          <Files size={12} aria-hidden /> {fmtNum(s.file_count)}
        </span>
        <span title="Dung lượng">
          <HardDrive size={12} aria-hidden /> {fmtBytes(s.size_bytes)}
        </span>
        <SealIcon s={s} />
      </span>
      <span
        className={`fx-sc-bar fx-sc-bar--${tone} ${running ? "is-running" : ""}`}
        role="img"
        aria-label={`Đã xử lý ${fmtNum(p.finished)}/${fmtNum(s.file_count)} tệp (${p.pct}%)`}
        title={`Đã xử lý ${p.pct}%`}
      >
        <span style={{ width: `${p.pct}%` }} />
      </span>
    </button>
  );
}

export function SourcesTab() {
  const fx = useFx();
  const open = fx.param("open");
  const [adding, setAdding] = useState(false);
  const [view, setView] = useState<"grid" | "table">(readView);
  const pickView = (v: "grid" | "table") => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* bỏ qua */
    }
  };
  const canEdit = fx.current?.my_role === "owner" || fx.current?.my_role === "analyst";
  const { reloadSources } = fx;

  // Làm mới khi còn nguồn đang nạp/xử lý.
  const busy = fx.sources.some((s) => s.status === "ingesting" || s.status === "processing");
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => void reloadSources(), 3000);
    return () => clearInterval(t);
  }, [busy, reloadSources]);

  if (open) {
    const s = fx.sources.find((x) => x.id === open);
    if (!s) return <p className="setting-hint">Đang tải nguồn…</p>;
    return <SourceDetail key={s.id} s={s} canEdit={canEdit} />;
  }

  return (
    <div className={`fx-page fx-srcs ${adding ? "is-adding" : ""}`}>
      {/* Đầu trang 1 hàng: điều hướng về vụ án (Quay lại → dashboard vụ án) + công cụ của trang */}
      {fx.current ? (
        <div className="fx-cases-nav">
          <button type="button" className="setting-btn fx-cases-back" onClick={() => fx.go("cases", { open: "1" })}>
            <ArrowLeft size={15} aria-hidden /> Quay lại
          </button>
          <button type="button" className="setting-btn fx-cases-root" onClick={() => fx.go("cases")}>
            <Folders size={15} aria-hidden /> Hồ sơ phân tích
          </button>
          <ChevronRight size={15} className="fx-muted" aria-hidden />
          <button type="button" className="fx-cases-crumb fx-cases-crumb-link" onClick={() => fx.go("cases", { open: "1" })} title={`Dashboard ${fx.current.name}`}>
            {fx.current.name}
          </button>
          <ChevronRight size={15} className="fx-muted" aria-hidden />
          <span className="fx-cases-crumb">Nguồn dữ liệu</span>
          <span className="fx-muted">{fmtNum(fx.sources.length)} nguồn</span>
          <InfoTip>Chỉ tiếp nhận dữ liệu ĐÃ được trích xuất hợp pháp bằng phần mềm bên thứ ba. Dữ liệu gốc được tính SHA-256 khi nhận và lưu chỉ đọc.</InfoTip>
          <div className="fx-cases-tools">
              {fx.sources.length > 0 && (
                <span className="fx-igroup fx-src-view" role="group" aria-label="Kiểu hiển thị">
                  <IconBtn icon={<LayoutGrid size={15} aria-hidden />} label="Dạng thẻ" pressed={view === "grid"} onClick={() => pickView("grid")} />
                  <IconBtn icon={<List size={15} aria-hidden />} label="Dạng bảng" pressed={view === "table"} onClick={() => pickView("table")} />
                </span>
              )}
              {canEdit && (
                <button type="button" className="setting-btn setting-btn--primary" onClick={() => setAdding((v) => !v)} aria-expanded={adding}>
                  <Plus size={15} aria-hidden /> Thêm nguồn dữ liệu
                </button>
              )}
          </div>
        </div>
      ) : (
        <PageHead title="Nguồn dữ liệu" count={fx.sources.length} unit="nguồn" />
      )}
      {adding && (
        <NewSource
          onDone={(id) => {
            setAdding(false);
            void reloadSources();
            fx.go("sources", { open: id, ingest: "1" });
          }}
          onCancel={() => setAdding(false)}
        />
      )}
      {fx.sources.length === 0 ? (
        <Empty
          action={
            canEdit && !adding ? (
              <button type="button" className="setting-btn setting-btn--primary" onClick={() => setAdding(true)}>
                <Plus size={15} aria-hidden /> Khai báo nguồn đầu tiên
              </button>
            ) : undefined
          }
        >
          Hồ sơ chưa có nguồn dữ liệu. Mỗi nguồn là một thiết bị / bản trích xuất (điện thoại, máy tính, ổ cứng…) kèm biên bản bàn giao.
        </Empty>
      ) : (
        <div className="fx-srcs-body">
          <div className="fx-srcs-list">
      {view === "grid" ? (
        <>
          <ul className="fx-scg" aria-label="Danh sách nguồn dữ liệu">
            {fx.sources.map((s) => (
              <li key={s.id}>
                <SourceCard s={s} onOpen={() => fx.go("sources", { open: s.id })} />
              </li>
            ))}
            {canEdit && !adding && (
              <li>
                <button type="button" className="fx-sc fx-sc--add" onClick={() => setAdding(true)}>
                  <Plus size={22} aria-hidden />
                  <span>Thêm nguồn</span>
                </button>
              </li>
            )}
          </ul>
        </>
      ) : (
        <div className="fx-table-wrap">
          <table className="fx-table">
            <thead>
              <tr>
                <th>Mã</th>
                <th>Nguồn</th>
                <th className="fx-col-opt">Phần mềm trích xuất</th>
                <th className="fx-col-opt">Tiếp nhận</th>
                <th className="num fx-col-opt2">Tệp</th>
                <th className="num fx-col-opt">Dung lượng</th>
                <th>Toàn vẹn</th>
                <th className="fx-col-opt2" style={{ minWidth: 130 }}>Đã xử lý</th>
                <th>Trạng thái</th>
              </tr>
            </thead>
            <tbody>
              {fx.sources.map((s) => {
                const fs = s.file_status ?? {};
                const finished = (fs.done ?? 0) + (fs.warning ?? 0) + (fs.error ?? 0) + (fs.skipped ?? 0) + (fs.unsupported ?? 0);
                const model = typeof s.device_info?.model === "string" ? s.device_info.model : "";
                return (
                  <tr
                    key={s.id}
                    className="is-clickable"
                    tabIndex={0}
                    onClick={() => fx.go("sources", { open: s.id })}
                    onKeyDown={(e) => e.key === "Enter" && fx.go("sources", { open: s.id })}
                  >
                    <td className="mono">{s.code}</td>
                    <td className="fx-col-grow">
                      <div className="fx-cell-dev">
                        <span className="fx-cell-dev-art" aria-hidden>
                          <BrandArt kind={devKind(s.device_type, `${s.name} ${model}`)} text={`${s.name} ${model}`} size={26} />
                        </span>
                        <div className="fx-cell-main">
                          <span title={s.name}>{s.name}</span>
                          <span className="fx-muted">
                            {[deviceLabel(s.device_type), model, [s.extraction_tool, s.extraction_tool_version].filter(Boolean).join(" "), fmtBytes(s.size_bytes)].filter(Boolean).join(" · ")}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="fx-col-opt">{[s.extraction_tool, s.extraction_tool_version].filter(Boolean).join(" ") || <span className="fx-muted">—</span>}</td>
                    <td className="fx-nowrap fx-col-opt" title={fmtTime(s.received_at)}>
                      {new Date(s.received_at).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}
                    </td>
                    <td className="num fx-col-opt2">{fmtNum(s.file_count)}</td>
                    <td className="num fx-col-opt">{fmtBytes(s.size_bytes)}</td>
                    <td>
                      <Integrity s={s} />
                    </td>
                    <td className="fx-col-opt2">
                      <Meter value={finished} total={s.file_count} tone={fs.error ? "red" : finished >= s.file_count ? "green" : "blue"} label="Tệp đã xử lý" />
                    </td>
                    <td>
                      <StatusBadge status={s.status} kind="source" />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
          </div>
          <SourceOverview sources={fx.sources} />
        </div>
      )}
    </div>
  );
}

function Integrity({ s }: { s: SourceRow }) {
  const i = s.device_info?.integrity;
  if (!i) return <Seal state="none" label="Chưa đối chiếu" title="Chưa chạy đối chiếu SHA-256 lại với bản gốc. Mở nguồn → “Đối chiếu SHA-256”." />;
  return i.mismatched ? (
    <Seal state="bad" label={`${fmtNum(i.mismatched)} tệp lệch`} title={`Đối chiếu lúc ${fmtTime(i.checked_at)}`} />
  ) : (
    <Seal state="ok" label={`Khớp · ${fmtNum(i.files)} tệp`} title={`Đối chiếu lúc ${fmtTime(i.checked_at)}`} />
  );
}

function NewSource({ onDone, onCancel }: { onDone: (id: string) => void; onCancel: () => void }) {
  const fx = useFx();
  const [f, setF] = useState({
    name: "",
    deviceType: "android",
    model: "",
    serial: "",
    owner: "",
    extractionTool: "",
    extractionToolVersion: "",
    extractedAt: "",
    handoverRef: "",
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ source: { id: string } }>(`/cases/${fx.caseId}/sources`, {
        method: "POST",
        json: {
          name: f.name,
          deviceType: f.deviceType,
          deviceInfo: { model: f.model || undefined, serial: f.serial || undefined, owner: f.owner || undefined },
          extractionTool: f.extractionTool,
          extractionToolVersion: f.extractionToolVersion,
          extractedAt: f.extractedAt ? new Date(f.extractedAt).toISOString() : "",
          handoverRef: f.handoverRef,
        },
      });
      onDone(r.source.id);
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <form className="fx-panel fx-form" onSubmit={submit} aria-label="Bước 1: khai báo nguồn dữ liệu">
      <header className="fx-panel-head">
        <h3 className="fx-h3">
          <span className="fx-step">1</span> Khai báo nguồn dữ liệu
        </h3>
        <span className="fx-muted">Bước tiếp theo: chọn dữ liệu cần nạp</span>
      </header>
      <fieldset className="fx-dpick">
        <legend>Loại thiết bị *</legend>
        <div className="fx-dpick-grid" role="radiogroup">
          {DEVICE_TYPES.map((d) => {
            const k = devKind(d.key, "");
            return (
              <label key={d.key} className={`fx-dpick-opt ${f.deviceType === d.key ? "is-on" : ""}`} style={{ ["--dv" as string]: DEV_COLOR[k] }}>
                <input type="radio" name="fx-s-type" value={d.key} checked={f.deviceType === d.key} onChange={set("deviceType")} />
                <DeviceArt kind={d.key === "macos" ? "laptop" : k} size={34} />
                <span>{d.label}</span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <div className="fx-grid3">
        <Field label="Tên nguồn *" htmlFor="fx-s-name" hint="VD: iPhone 13 của đối tượng A">
          <input id="fx-s-name" className="setting-input" required value={f.name} onChange={set("name")} />
        </Field>
        <Field label="Số biên bản bàn giao" htmlFor="fx-s-hand">
          <input id="fx-s-hand" className="setting-input" value={f.handoverRef} onChange={set("handoverRef")} />
        </Field>
        <Field label="Tên / model thiết bị" htmlFor="fx-s-model">
          <input id="fx-s-model" className="setting-input" value={f.model} onChange={set("model")} />
        </Field>
        <Field label="Số serial / IMEI" htmlFor="fx-s-serial">
          <input id="fx-s-serial" className="setting-input" value={f.serial} onChange={set("serial")} />
        </Field>
        <Field label="Chủ sở hữu (ghi nhận)" htmlFor="fx-s-owner">
          <input id="fx-s-owner" className="setting-input" value={f.owner} onChange={set("owner")} />
        </Field>
      </div>
      <details className="fx-dpick-more">
        <summary>
          <Cpu size={13} aria-hidden /> Thông tin trích xuất <span className="fx-muted">— thiết bị trích xuất chuyên dụng tự ghi, chỉ nhập khi sao chép tay</span>
        </summary>
        <div className="fx-grid3">
          <Field label="Phần mềm đã trích xuất" htmlFor="fx-s-tool">
            <input id="fx-s-tool" className="setting-input" value={f.extractionTool} onChange={set("extractionTool")} />
          </Field>
          <Field label="Phiên bản phần mềm" htmlFor="fx-s-ver">
            <input id="fx-s-ver" className="setting-input" value={f.extractionToolVersion} onChange={set("extractionToolVersion")} />
          </Field>
          <Field label="Thời gian trích xuất" htmlFor="fx-s-at" hint="Theo giờ máy của bạn">
            <input id="fx-s-at" type="datetime-local" className="setting-input" value={f.extractedAt} onChange={set("extractedAt")} />
          </Field>
        </div>
      </details>
      <ErrorBox error={err} />
      <div className="fx-actions">
        <button type="button" className="setting-btn" onClick={onCancel}>
          Huỷ
        </button>
        <button type="submit" className="setting-btn setting-btn--primary" disabled={busy || !f.name.trim()}>
          Tiếp tục: nạp dữ liệu
        </button>
      </div>
    </form>
  );
}

type Detail = {
  source: SourceRow;
  myRole: string;
  ingests: {
    id: string;
    method: string;
    started_at: string;
    finished_at: string | null;
    file_count: number;
    size_bytes: string;
    expected_sha256: string | null;
    status: string;
    rejected_count: number;
  }[];
  uploads: { id: string; rel_path: string; size_bytes: string; received: string }[];
  fileStatus: { status: string; n: number }[];
  jobErrors: { id: number; step: string; file_id: string | null; attempts: number; last_error: string; path: string | null }[];
};
type AuditEntry = { seq: number; at: string; userName: string; action: string; target: Record<string, unknown> };

function SourceDetail({ s, canEdit }: { s: SourceRow; canEdit: boolean }) {
  const fx = useFx();
  const [d, setD] = useState<Detail | null>(null);
  const [custody, setCustody] = useState<AuditEntry[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [showIngest, setShowIngest] = useState(() => fx.param("ingest") === "1");
  const [pending] = useState(() => getPending(s.id));
  const isOwner = fx.current?.my_role === "owner";
  const { reloadSources } = fx;

  const load = useCallback(async () => {
    try {
      const r = await api<Detail>(`/sources/${s.id}`);
      setD(r);
      if (canEdit) {
        const a = await api<{ entries: AuditEntry[] }>(`/cases/${s.case_id}/audit?sourceId=${s.id}`);
        setCustody(a.entries);
      }
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [s.id, s.case_id, canEdit]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- setState chỉ chạy sau await
    void load();
    if (s.status !== "ingesting" && s.status !== "processing") return;
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [load, s.status]);

  const act = async (action: string, fileIds?: string[]) => {
    setErr(null);
    try {
      await api(`/sources/${s.id}/action`, { method: "POST", json: { action, fileIds } });
      setPicked([]);
      await Promise.all([load(), reloadSources()]);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const remove = async () => {
    if (!confirm(`Gỡ nguồn ${s.code} khỏi phân tích? Dữ liệu gốc KHÔNG bị xoá ngay, chờ xử lý theo chính sách lưu giữ.`)) return;
    try {
      await api(`/sources/${s.id}`, { method: "DELETE" });
      await reloadSources();
      fx.go("sources", { open: null });
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const total = d?.fileStatus.reduce((a, x) => a + x.n, 0) ?? 0;
  const fsMap = Object.fromEntries((d?.fileStatus ?? []).map((x) => [x.status, x.n]));
  const jobFor = (step: string) => s.job_status?.[step] ?? {};
  const errIds = (d?.jobErrors ?? []).filter((j) => picked.includes(j.id) && j.file_id).map((j) => j.file_id as string);
  const ident = srcIdentity(s);
  const prog = srcProgress(s);

  return (
    <div className="fx-page">
      <header className="fx-dossier fx-shero" style={{ ["--dv" as string]: DEV_COLOR[ident.kind] }}>
        <button type="button" className="fx-back" onClick={() => fx.go("sources", { open: null, ingest: null })}>
          <ArrowLeft size={13} aria-hidden /> Nguồn dữ liệu
        </button>
        <div className="fx-shero-main">
          <span className="fx-shero-art" aria-hidden>
            <BrandArt kind={ident.kind} text={ident.brandText} size={84} />
          </span>
          <div className="fx-shero-id">
            <div className="fx-dossier-top">
              <span className="mono fx-dossier-code">{s.code}</span>
              <StatusBadge status={s.status} kind="source" />
              <span className="fx-muted">{deviceLabel(s.device_type)}</span>
            </div>
            <h2 className="fx-h2 fx-shero-title" title={s.name}>
              {ident.title}
            </h2>
            <p className="fx-shero-tags">
              {ident.owner && (
                <span title="Chủ sở hữu (ghi nhận)">
                  <User size={13} aria-hidden /> {ident.owner}
                </span>
              )}
              {ident.model && <span title="Tên / model thiết bị">{ident.model}</span>}
              {ident.serial && (
                <span title="Số serial / IMEI" className="mono">
                  SN {ident.serial}
                </span>
              )}
              {deviceFacts(s).map((f) => (
                <span key={f.key} title={f.title} className={f.mono ? "mono" : undefined}>
                  {f.text}
                </span>
              ))}
              {ident.tool && (
                <span title="Phần mềm trích xuất — ghi nhận tự động từ thiết bị trích xuất chuyên dụng">
                  <Cpu size={13} aria-hidden /> {ident.tool}
                </span>
              )}
            </p>
          </div>
          <span className="fx-dossier-seal">
            <Integrity s={s} />
          </span>
        </div>
        <dl className="fx-shero-stats">
          <div>
            <dt>Tệp</dt>
            <dd>{fmtNum(s.file_count)}</dd>
          </div>
          <div>
            <dt>Dung lượng</dt>
            <dd>{fmtBytes(s.size_bytes)}</dd>
          </div>
          <div>
            <dt>Đã xử lý</dt>
            <dd className={prog.errors ? "is-bad" : prog.pct >= 100 ? "is-ok" : ""}>
              {prog.pct}%{prog.errors ? <small> · {fmtNum(prog.errors)} lỗi</small> : null}
            </dd>
          </div>
          <div>
            <dt>Trích xuất</dt>
            <dd title={s.extracted_at ? fmtTime(s.extracted_at) : undefined}>{s.extracted_at ? fmtDay(s.extracted_at) : "—"}</dd>
          </div>
          <div>
            <dt>Tiếp nhận</dt>
            <dd title={fmtTime(s.received_at)}>{fmtDay(s.received_at)}</dd>
          </div>
          {s.handover_ref ? (
            <div>
              <dt>Biên bản</dt>
              <dd>{s.handover_ref}</dd>
            </div>
          ) : null}
        </dl>
      </header>

      {canEdit && (
        <div className="fx-toolrow" role="toolbar" aria-label="Thao tác với nguồn">
          <button type="button" className="setting-btn setting-btn--primary" onClick={() => setShowIngest((v) => !v)} aria-expanded={showIngest}>
            <Upload size={14} aria-hidden /> Nạp thêm dữ liệu
          </button>
          <button type="button" className="setting-btn" onClick={() => act("verify")}>
            <ShieldCheck size={14} aria-hidden /> Đối chiếu SHA-256
          </button>
          <button type="button" className="setting-btn" onClick={() => fx.go("files", { source: s.id })}>
            <FolderOpen size={14} aria-hidden /> Xem tệp
          </button>
          <span className="fx-toolsep" aria-hidden />
          <span className="fx-igroup" role="group" aria-label="Điều khiển xử lý">
            <IconBtn icon={<Pause size={15} aria-hidden />} label="Tạm dừng xử lý" onClick={() => act("pause")} />
            <IconBtn icon={<Play size={15} aria-hidden />} label="Tiếp tục xử lý" onClick={() => act("resume")} />
            <IconBtn icon={<RefreshCw size={15} aria-hidden />} label="Chạy lại bước lỗi" onClick={() => act("retry")} />
            <IconBtn icon={<Ban size={15} aria-hidden />} label="Huỷ tác vụ đang chờ" onClick={() => confirm("Huỷ toàn bộ tác vụ đang chờ của nguồn này?") && act("cancel")} />
          </span>
          {isOwner && <IconBtn icon={<Trash2 size={15} aria-hidden />} label="Gỡ nguồn" tone="danger" className="fx-push-right" onClick={remove} />}
        </div>
      )}
      <ErrorBox error={err} />
      {showIngest && canEdit && (
        <IngestPanel
          s={s}
          onDone={() => {
            setShowIngest(false);
            void load();
            void reloadSources();
          }}
        />
      )}
      {!showIngest && canEdit && pending && (
        <div className="fx-banner" role="status">
          Có lượt nạp chưa xong ({fmtNum(pending.count)} tệp, {fmtBytes(pending.bytes)}). Bấm “Nạp thêm dữ liệu” và chọn lại ĐÚNG các tệp/thư mục để gửi tiếp phần
          còn thiếu.
        </div>
      )}

      {(s.device_info?.disk || !["android", "ios"].includes(s.device_type)) && <DiskInfo s={s} canEdit={canEdit} onSaved={reloadSources} />}

      <div className="fx-split fx-split--wide">
        <Panel title="Tiến độ xử lý" icon={<ListChecks size={15} aria-hidden />} id="fx-src-progress" sub={`${fmtNum(total)} tệp — bấm một trạng thái để lọc danh sách tệp.`}>
          <StackBar total={total} parts={fileStatusParts(fsMap)} />
          <ul className="fx-chips">
            {fileStatusParts(fsMap).map((p) => (
              <li key={p.label}>
                <button
                  type="button"
                  className="fx-chip"
                  onClick={() => fx.go("files", { source: s.id, status: p.tone === "red" ? "error" : p.tone === "yellow" ? "warning" : null })}
                >
                  <span className={`fx-dot fx-dot--${p.tone}`} /> {p.label}: {fmtNum(p.n)}
                </button>
              </li>
            ))}
          </ul>
          <table className="fx-table fx-table--compact">
            <thead>
              <tr>
                <th>Bước phân tích</th>
                <th style={{ minWidth: 120 }}>Hoàn thành</th>
                <th className="num">Chờ / chạy</th>
                <th className="num">Lỗi</th>
              </tr>
            </thead>
            <tbody>
              {["import", "identify", "extract", "media", "faces", "caption", "doctext", "docsum", "audio", "video", "vcaption", "vfaces", "sqlite", "email"].map((st) => {
                const j = jobFor(st);
                if (!Object.keys(j).length) return null;
                const all = Object.values(j).reduce((a, n) => a + n, 0);
                const doneN = (j.done ?? 0) + (j.skipped ?? 0);
                return (
                  <tr key={st}>
                    <td>{STEP_LABEL[st]}</td>
                    <td>
                      <Meter value={doneN} total={all} tone={j.error ? "red" : doneN >= all ? "green" : "blue"} label={STEP_LABEL[st]} />
                    </td>
                    <td className="num">{fmtNum((j.queued ?? 0) + (j.running ?? 0) + (j.paused ?? 0))}</td>
                    <td className={`num ${j.error ? "fx-text-red" : "fx-muted"}`}>{fmtNum(j.error ?? 0)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Panel>

        <Panel title="Lượt nạp" icon={<Upload size={15} aria-hidden />} id="fx-src-ingests" sub="Mỗi lượt có báo cáo tiếp nhận (CSV): danh mục tệp, SHA-256, tệp bị từ chối.">
          {!d ? (
            <p className="setting-hint">Đang tải…</p>
          ) : d.ingests.length === 0 ? (
            <p className="setting-empty">Chưa có lượt nạp.</p>
          ) : (
            <table className="fx-table fx-table--compact">
              <thead>
                <tr>
                  <th>Bắt đầu</th>
                  <th>Cách nạp</th>
                  <th className="num">Tệp</th>
                  <th className="num">Dung lượng</th>
                  <th>Kết quả</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {d.ingests.map((i) => (
                  <tr key={i.id}>
                    <td className="fx-nowrap">{fmtTime(i.started_at)}</td>
                    <td>{i.method === "upload" ? "Tải lên" : "Thư mục máy chủ"}</td>
                    <td className="num">{fmtNum(i.file_count)}</td>
                    <td className="num">{fmtBytes(i.size_bytes)}</td>
                    <td>
                      {i.status === "running" ? (
                        <span className="fx-badge fx-badge--blue">Đang nạp</span>
                      ) : i.status === "done" ? (
                        <span className="fx-badge fx-badge--green">Hoàn tất</span>
                      ) : i.status === "warning" ? (
                        <span className="fx-badge fx-badge--yellow">{fmtNum(i.rejected_count)} mục bị từ chối / dở</span>
                      ) : (
                        <span className="fx-badge">{i.status}</span>
                      )}
                    </td>
                    <td>
                      <a className="fx-link fx-nowrap" href={`/api/cds/forensic/ingests/${i.id}?format=csv`} download>
                        <Download size={13} aria-hidden /> Báo cáo tiếp nhận
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {d && d.uploads.length > 0 && (
            <div className="fx-subsection">
              <h4 className="fx-h4">Tệp tải lên dở</h4>
              <ul className="fx-list">
                {d.uploads.map((u) => (
                  <li key={u.id} className="fx-list-row">
                    <span className="fx-ellipsis mono" title={u.rel_path}>
                      {u.rel_path}
                    </span>
                    <span className="fx-muted fx-nowrap">
                      {fmtBytes(u.received)} / {fmtBytes(u.size_bytes)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Panel>
      </div>

      {d && d.jobErrors.length > 0 && (
        <Panel
          title={`Tệp lỗi (${fmtNum(d.jobErrors.length)})`}
          icon={<TriangleAlert size={15} aria-hidden className="fx-text-red" />}
          id="fx-src-errors"
          className="fx-panel--flush"
          actions={
            canEdit && (
              <>
                <span className="fx-muted">{picked.length ? `Đã chọn ${picked.length}` : "Chọn tệp để xử lý"}</span>
                <button type="button" className="setting-btn" disabled={!errIds.length} onClick={() => act("retry", errIds)}>
                  <RefreshCw size={14} aria-hidden /> Chạy lại mục chọn
                </button>
                <button type="button" className="setting-btn" disabled={!errIds.length} onClick={() => act("skip", errIds)}>
                  <SkipForward size={14} aria-hidden /> Bỏ qua mục chọn
                </button>
              </>
            )
          }
        >
          <div className="fx-table-wrap">
            <table className="fx-table fx-table--compact">
              <thead>
                <tr>
                  <th className="fx-col-check">
                    <input
                      type="checkbox"
                      aria-label="Chọn tất cả tệp lỗi"
                      checked={picked.length > 0 && picked.length === d.jobErrors.length}
                      onChange={(e) => setPicked(e.target.checked ? d.jobErrors.map((j) => j.id) : [])}
                    />
                  </th>
                  <th>Tệp</th>
                  <th>Bước</th>
                  <th className="num">Số lần thử</th>
                  <th>Lỗi</th>
                </tr>
              </thead>
              <tbody>
                {d.jobErrors.map((j) => (
                  <tr key={j.id} className={picked.includes(j.id) ? "is-selected" : ""}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Chọn ${j.path ?? j.id}`}
                        checked={picked.includes(j.id)}
                        onChange={(e) => setPicked(e.target.checked ? [...picked, j.id] : picked.filter((x) => x !== j.id))}
                      />
                    </td>
                    <td className="fx-ellipsis mono" title={j.path ?? ""}>
                      {j.file_id ? (
                        <button type="button" className="fx-link" onClick={() => fx.select({ kind: "file", id: j.file_id as string })}>
                          {j.path ?? "—"}
                        </button>
                      ) : (
                        j.path ?? "—"
                      )}
                    </td>
                    <td className="fx-nowrap">{STEP_LABEL[j.step] ?? j.step}</td>
                    <td className="num">{j.attempts}</td>
                    <td className="fx-text-red fx-ellipsis" title={j.last_error}>
                      {j.last_error}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {canEdit && (
        <Panel
          title="Chuỗi lưu giữ (chain of custody)"
          icon={<History size={15} aria-hidden />}
          id="fx-src-custody"
          sub="Trích từ nhật ký chống sửa của hồ sơ — mọi thao tác tiếp nhận, kiểm tra, xử lý đối với nguồn này."
          actions={
            <button type="button" className="fx-link" onClick={() => fx.go("audit")}>
              Mở nhật ký đầy đủ
            </button>
          }
        >
          {custody.length === 0 ? (
            <p className="setting-empty">Chưa có.</p>
          ) : (
            <ol className="fx-timeline">
              {custody.map((e) => (
                <li key={e.seq}>
                  <span className="fx-muted mono">{fmtTime(e.at)}</span>
                  <span>
                    <span className="fx-strong">{ACTION_LABEL[e.action] ?? e.action}</span> <span className="fx-muted">· {e.userName}</span>
                  </span>
                  {typeof e.target.path === "string" && <span className="fx-muted fx-ellipsis mono">{e.target.path}</span>}
                </li>
              ))}
            </ol>
          )}
        </Panel>
      )}
    </div>
  );
}

/* ---------- Bước 2–3: chọn dữ liệu, xem trước, nạp ---------- */
type Inbox = { dir: string; packages: { name: string; files: number; bytes: number; truncated: boolean }[] };

function IngestPanel({ s, onDone }: { s: SourceRow; onDone: () => void }) {
  const fx = useFx();
  const isAdmin = fx.me?.role === "admin";
  const [method, setMethod] = useState<"upload" | "server_inbox">("upload");
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [expected, setExpected] = useState("");
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [pkg, setPkg] = useState("");
  const [disk, setDisk] = useState<{ free: number; total: number } | null>(null);
  const [items, setItems] = useState<UpItem[] | null>(null);
  const [, force] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const [running, setRunning] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const dirInput = useRef<HTMLInputElement>(null);
  const [pending] = useState(() => getPending(s.id));

  useEffect(() => {
    void (async () => {
      try {
        const st = await api<{ disk: { free: number; total: number } }>(`/cases/${s.case_id}/stats`);
        setDisk(st.disk);
      } catch {
        /* không bắt buộc */
      }
    })();
  }, [s.case_id]);
  useEffect(() => {
    if (method !== "server_inbox" || inbox) return;
    void (async () => {
      try {
        setInbox(await api<Inbox>(`/inbox`));
      } catch (e) {
        setErr((e as Error).message);
      }
    })();
  }, [method, inbox]);
  useEffect(() => {
    // Thuộc tính chọn thư mục không có trong kiểu React → gắn thẳng vào DOM.
    dirInput.current?.setAttribute("webkitdirectory", "");
  }, []);

  const summary = useMemo(() => {
    const bytes = files.reduce((a, f) => a + f.file.size, 0);
    const byExt = new Map<string, number>();
    for (const f of files) {
      const name = f.relPath.split("/").pop() ?? "";
      const e = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "(không đuôi)";
      byExt.set(e, (byExt.get(e) ?? 0) + 1);
    }
    return { bytes, byExt: [...byExt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10) };
  }, [files]);
  const tooBig = disk ? summary.bytes > disk.free - Math.max(20 * 1024 ** 3, disk.total * 0.05) : false;

  const start = async () => {
    setErr(null);
    setRunning(true);
    try {
      if (method === "server_inbox") {
        await api(`/sources/${s.id}/ingests`, { method: "POST", json: { method, package: pkg, expectedSha256: expected.trim() } });
        onDone();
        return;
      }
      let ingestId = pending?.ingestId ?? getPending(s.id)?.ingestId;
      if (!ingestId) {
        const r = await api<{ ingest: { id: string } }>(`/sources/${s.id}/ingests`, {
          method: "POST",
          json: { method, expectedSha256: expected.trim() },
        });
        ingestId = r.ingest.id;
      }
      setPending(s.id, { ingestId, count: files.length, bytes: summary.bytes, at: new Date().toISOString() });
      const its: UpItem[] = files.map((f) => ({ ...f, sent: 0, state: "wait" }));
      setItems(its);
      abort.current = new AbortController();
      await uploadAll(ingestId, its, () => force((n) => n + 1), abort.current.signal);
      if (its.every((i) => i.state === "done")) {
        await api(`/ingests/${ingestId}`, { method: "POST" });
        setPending(s.id, null);
        onDone();
      } else {
        setErr("Một số tệp chưa gửi xong. Bấm “Bắt đầu nạp” lại để gửi tiếp phần còn thiếu.");
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setRunning(false);
    }
  };
  const finishPending = async () => {
    if (!pending) return;
    if (!confirm("Kết thúc lượt nạp dở? Các tệp chưa gửi xong sẽ được ghi vào báo cáo tiếp nhận là “upload dở”.")) return;
    try {
      await api(`/ingests/${pending.ingestId}`, { method: "POST" });
      setPending(s.id, null);
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const sentTotal = items?.reduce((a, i) => a + i.sent, 0) ?? 0;
  const doneN = items?.filter((i) => i.state === "done").length ?? 0;

  return (
    <section className="fx-panel fx-form" aria-label="Nạp dữ liệu">
      <div className="fx-section-head">
        <h3 className="fx-h3">
          <span className="fx-step">2</span> Chọn dữ liệu cần nạp
        </h3>
        {pending && (
          <button type="button" className="setting-btn" onClick={finishPending}>
            Kết thúc lượt nạp dở
          </button>
        )}
      </div>
      <div className="fx-seg" role="radiogroup" aria-label="Cách nạp">
        <label className={`fx-seg-btn ${method === "upload" ? "is-on" : ""}`}>
          <input type="radio" name="fx-method" checked={method === "upload"} onChange={() => setMethod("upload")} />
          <Upload size={14} aria-hidden /> Tải lên từ máy này
        </label>
        <label className={`fx-seg-btn ${method === "server_inbox" ? "is-on" : ""} ${isAdmin ? "" : "is-disabled"}`} title={isAdmin ? "" : "Chỉ Admin"}>
          <input type="radio" name="fx-method" disabled={!isAdmin} checked={method === "server_inbox"} onChange={() => setMethod("server_inbox")} />
          <ServerCog size={14} aria-hidden /> Thư mục trên máy chủ (dữ liệu lớn)
        </label>
      </div>

      {method === "upload" ? (
        <>
          <div
            className={`fx-drop ${drag ? "is-drag" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={async (e) => {
              e.preventDefault();
              setDrag(false);
              setFiles(await filesFromDrop(e.dataTransfer));
            }}
          >
            <Upload size={24} aria-hidden />
            <p>Kéo thả nhiều tệp hoặc cả thư mục vào đây (giữ nguyên cấu trúc thư mục).</p>
            <div className="fx-toolrow">
              <label className="setting-btn">
                Chọn tệp
                <input type="file" multiple className="sr-only" onChange={(e) => setFiles(filesFromInput(e.target.files))} />
              </label>
              <label className="setting-btn">
                Chọn thư mục
                <input ref={dirInput} type="file" multiple className="sr-only" onChange={(e) => setFiles(filesFromInput(e.target.files))} />
              </label>
            </div>
            {pending && <p className="setting-hint">Đang có lượt nạp dở — chọn lại đúng các tệp đã chọn lần trước để gửi tiếp.</p>}
          </div>
          {files.length > 0 && (
            <div className="fx-preview">
              <h3 className="fx-h3">
                <span className="fx-step">3</span> Xem trước và xác nhận
              </h3>
              <p>
                <b>{fmtNum(files.length)}</b> tệp · <b>{fmtBytes(summary.bytes)}</b>
                {disk && (
                  <span className={tooBig ? "fx-text-red" : "fx-muted"}>
                    {" "}
                    · ổ còn trống {fmtBytes(disk.free)}
                    {tooBig ? " — KHÔNG đủ chỗ" : ""}
                  </span>
                )}
              </p>
              <ul className="fx-chips">
                {summary.byExt.map(([e, n]) => (
                  <li key={e} className="fx-chip">
                    .{e}: {fmtNum(n)}
                  </li>
                ))}
              </ul>
              <p className="setting-hint">
                Mọi tệp đều được tiếp nhận, tính SHA-256 và lưu chỉ đọc. Định dạng chưa có bộ đọc được đánh dấu “chưa hỗ trợ phân tích”, không bị bỏ.
              </p>
            </div>
          )}
        </>
      ) : (
        <div className="fx-preview">
          {!inbox ? (
            <p className="setting-hint">Đang đọc thư mục máy chủ…</p>
          ) : inbox.packages.length === 0 ? (
            <p className="setting-empty">
              Chưa có gói nào trong <span className="mono">{inbox.dir}</span>. Chép gói trích xuất vào một thư mục con trong đó rồi mở lại.
            </p>
          ) : (
            <ul className="fx-list">
              {inbox.packages.map((p) => (
                <li key={p.name}>
                  <label className="fx-list-row fx-check">
                    <input type="radio" name="fx-pkg" checked={pkg === p.name} onChange={() => setPkg(p.name)} />
                    <span className="fx-strong">{p.name}</span>
                    <span className="fx-muted">
                      {fmtNum(p.files)}
                      {p.truncated ? "+" : ""} tệp · {fmtBytes(p.bytes)}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <p className="setting-hint">Thư mục gốc trên máy chủ không bị sửa hay xoá. Symlink và tệp đặc biệt bị từ chối và ghi lý do.</p>
        </div>
      )}

      <Field label="SHA-256 do phần mềm trích xuất cung cấp (nếu có, để đối chiếu)" htmlFor="fx-exp">
        <input id="fx-exp" className="setting-input mono" maxLength={64} value={expected} onChange={(e) => setExpected(e.target.value)} placeholder="64 ký tự hex" />
      </Field>

      {items && (
        <div className="fx-upload-progress" aria-live="polite">
          <span className="vv-bar">
            <span style={{ width: `${summary.bytes ? (sentTotal / summary.bytes) * 100 : 100}%` }} />
          </span>
          <p className="setting-hint">
            Đã gửi {fmtBytes(sentTotal)} / {fmtBytes(summary.bytes)} · {fmtNum(doneN)}/{fmtNum(items.length)} tệp
          </p>
          <ul className="fx-list fx-list--tight">
            {items
              .filter((i) => i.state !== "done")
              .slice(0, 8)
              .map((i) => (
                <li key={i.relPath} className="fx-list-row">
                  <span className="fx-ellipsis">{i.relPath}</span>
                  <span className={i.state === "err" ? "fx-text-red" : "fx-muted"}>
                    {i.state === "err" ? i.error : `${fmtBytes(i.sent)} / ${fmtBytes(i.file.size)}`}
                  </span>
                </li>
              ))}
          </ul>
        </div>
      )}
      <ErrorBox error={err} />
      <div className="fx-actions">
        {running && (
          <button type="button" className="setting-btn" onClick={() => abort.current?.abort()}>
            <X size={14} aria-hidden /> Dừng gửi
          </button>
        )}
        <button
          type="button"
          className="setting-btn setting-btn--primary"
          disabled={running || (method === "upload" ? !files.length || tooBig : !pkg)}
          onClick={start}
        >
          {running ? "Đang nạp…" : "Bắt đầu nạp"}
        </button>
      </div>
    </section>
  );
}
