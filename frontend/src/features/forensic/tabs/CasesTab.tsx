"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ArrowLeft, Check, ChevronRight, FolderPlus, Folders, Info, Pencil, Plus, Smartphone, Trash2, Users, X } from "lucide-react";
import { api, CASE_STATUS, fmtBytes, fmtNum, fmtTime, ROLE_LABEL, type CaseRow, type SourceRow } from "../api";
import { useFx } from "../context";
import { Empty, ErrorBox, Field, InfoTip, Meter, Panel } from "../ui";
import { OverviewTab } from "./OverviewTab";
import { vnToday } from "@/lib/forensic/policy";
import "./cases.css";

type Member = { user_id: string; role: string; source_ids: string[] | null; displayName: string; username: string };
type U = { id: string; username: string; displayName: string };

const fmtDay = (t: string) => new Date(t).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric" });
const caseState = (c: CaseRow) =>
  c.purged_at
    ? { label: "Đã xoá dữ liệu", tone: "red" }
    : c.purge_requested_at
      ? { label: "Đang xoá dữ liệu", tone: "yellow" }
      : { label: CASE_STATUS[c.status] ?? c.status, tone: c.status === "analyzing" ? "blue" : c.status === "open" ? "accent" : "gray" };

/** tools: ô lọc nguồn + ô tìm trong hồ sơ (dựng ở ForensicView, giữ phím tắt "/") — đặt chung 1 hàng với điều hướng. */
export function CasesTab({ tools }: { tools?: ReactNode }) {
  const fx = useFx();
  // Thêm hồ sơ (khôi phục form tạo hồ sơ của bản trước): tạo xong mở trang nạp dữ liệu của hồ sơ mới.
  const [creating, setCreating] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const empty = { name: "", code: "", unit: "", description: "", retentionUntil: "" };
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [manage, setManage] = useState<{ c: CaseRow; tab: "case" | "subjects" | "sources" } | null>(null);
  const quickDeleteCase = async (c: CaseRow) => {
    if (!confirm(`Xoá hồ sơ "${c.name}" (${c.code})? Dữ liệu gốc vẫn được giữ theo chính sách lưu giữ.`)) return;
    setErr(null);
    try {
      await api(`/cases/${c.id}`, { method: "DELETE" });
      await fx.reloadCases();
      if (fx.caseId === c.id) fx.go("cases", { case: null, open: null });
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };
  const create = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ case: CaseRow }>("/cases", { method: "POST", json: form });
      await fx.reloadCases();
      setCreating(false);
      setForm(empty);
      fx.go("sources", { case: r.case.id });
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  };
  // Bấm một vụ án → xem dashboard vụ án ngay trong trang này (?open=1); "Quay lại" / nút "Hồ sơ phân tích" về danh sách.
  // Dashboard vụ án là OverviewTab (bảng tình hình theo vụ) — trang Tổng quan dự án giữ nguyên.
  // ?open=1 → dashboard vụ án · ?open=info → thông tin hồ sơ (trang riêng, KHÔNG nằm trong dashboard).
  const mode = fx.param("open");
  const viewing = (mode === "1" || mode === "info") && fx.current ? fx.current : null;
  const info = Boolean(viewing) && mode === "info";
  const toList = () => fx.go("cases", { open: null });
  const back = () => fx.go("cases", { open: info ? "1" : null }); // thông tin → dashboard → danh sách
  const nav = (
    <div className="fx-cases-nav">
      {viewing && (
        <button type="button" className="setting-btn fx-cases-back" onClick={back}>
          <ArrowLeft size={15} aria-hidden /> Quay lại
        </button>
      )}
      <button type="button" className={`setting-btn fx-cases-root ${viewing ? "" : "is-on"}`} onClick={toList} aria-current={viewing ? undefined : "page"}>
        <Folders size={15} aria-hidden /> Hồ sơ phân tích
      </button>
      {viewing ? (
        <>
          <ChevronRight size={15} className="fx-muted" aria-hidden />
          <span className="fx-cases-crumb" title={viewing.name}>
            {viewing.name}
          </span>
          {info ? (
            <>
              <ChevronRight size={15} className="fx-muted" aria-hidden />
              <span className="fx-cases-crumb">Thông tin hồ sơ</span>
            </>
          ) : (
            <div className="fx-cases-tools">
              <button type="button" className="setting-btn fx-cases-info" onClick={() => fx.go("cases", { open: "info" })}>
                <Info size={15} aria-hidden /> Thêm thông tin hồ sơ
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          {fx.casesLoaded && <span className="fx-muted">{fmtNum(fx.cases.length)} hồ sơ</span>}
          <InfoTip>Các hồ sơ bạn được cấp quyền. Hồ sơ được tạo khi đồng bộ vụ án từ hệ thống trích xuất Mobile Forensic (nút Đồng bộ). Bấm một hồ sơ để xem dashboard vụ án, thông tin, thành viên và chính sách lưu giữ.</InfoTip>
          <span className="fx-cases-tools">
            <button type="button" className="setting-btn setting-btn--primary" onClick={() => setCreating((v) => !v)} aria-expanded={creating}>
              <Plus size={15} aria-hidden /> Thêm hồ sơ
            </button>
          </span>
        </>
      )}
    </div>
  );
  if (viewing)
    return (
      <div className="fx-page fx-cases fx-cases--view">
        {nav}
        {info ? <CaseDetail key={viewing.id} c={viewing} /> : <OverviewTab tools={tools} />}
      </div>
    );
  return (
    <div className="fx-page fx-cases">
      {nav}
      {creating && (
        <form className="fx-panel fx-form" onSubmit={create} aria-label="Thêm hồ sơ">
          <header className="fx-panel-head">
            <h3 className="fx-h3">
              <FolderPlus size={15} aria-hidden /> Hồ sơ mới
            </h3>
          </header>
          <div className="fx-grid2">
            <Field label="Tên hồ sơ *" htmlFor="fx-c-name">
              <input id="fx-c-name" className="setting-input" required maxLength={300} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </Field>
            <Field label="Mã hồ sơ" htmlFor="fx-c-code" hint="Bỏ trống để hệ thống tự sinh">
              <input id="fx-c-code" className="setting-input" maxLength={60} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
            </Field>
            <Field label="Đơn vị phụ trách" htmlFor="fx-c-unit">
              <input id="fx-c-unit" className="setting-input" maxLength={300} value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} />
            </Field>
            <Field label="Hạn lưu giữ dữ liệu" htmlFor="fx-c-ret" hint="Quá hạn, chủ hồ sơ mới xoá được dữ liệu">
              <input id="fx-c-ret" type="date" className="setting-input" value={form.retentionUntil} onChange={(e) => setForm({ ...form, retentionUntil: e.target.value })} />
            </Field>
          </div>
          <Field label="Nội dung mô tả" htmlFor="fx-c-desc">
            <textarea id="fx-c-desc" className="setting-input fx-textarea" maxLength={5000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>
          <ErrorBox error={err} />
          <div className="fx-actions">
            <button type="button" className="setting-btn" onClick={() => setCreating(false)}>
              Huỷ
            </button>
            <button type="submit" className="setting-btn setting-btn--primary" disabled={busy || !form.name.trim()}>
              {busy ? "Đang tạo…" : "Tạo hồ sơ và nạp dữ liệu"}
            </button>
          </div>
        </form>
      )}


      {!fx.casesLoaded ? (
        <p className="setting-hint">Đang tải…</p>
      ) : fx.cases.length === 0 ? (
        <Empty>Chưa có hồ sơ nào bạn được cấp quyền. Hồ sơ xuất hiện ở đây sau khi đồng bộ vụ án từ hệ thống trích xuất Mobile Forensic, hoặc đề nghị chủ hồ sơ cấp quyền cho bạn.</Empty>
      ) : (
        <div className="fx-table-wrap">
          <table className="fx-table">
            <thead>
              <tr>
                <th>Trạng thái</th>
                <th>Mã</th>
                <th>Hồ sơ</th>
                <th className="num fx-col-opt">Đối tượng</th>
                <th className="num fx-col-opt">Nguồn</th>
                <th className="num fx-col-opt2">Tệp</th>
                <th className="num fx-col-opt">Dung lượng</th>
                <th style={{ minWidth: 112 }}>Đã xử lý</th>
                <th className="num">Còn lại</th>
                <th className="fx-col-opt">Vai trò</th>
                <th className="fx-col-opt2">Cập nhật</th>
                <th className="fx-col-act">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {fx.cases.map((c) => {
                const st = caseState(c);
                const pct = c.file_count > 0 ? Math.min(100, Math.round((c.files_finished / c.file_count) * 100)) : 0;
                const rem = Math.max(0, c.file_count - c.files_finished);
                const meterTone = c.files_finished >= c.file_count ? "green" : "blue";
                const isOwner = c.my_role === "owner";
                return (
                  <tr
                    key={c.id}
                    className={`is-clickable ${c.id === fx.caseId ? "is-selected" : ""}`}
                    onClick={() => fx.go("overview", { case: c.id, source: null, open: null })}
                    tabIndex={0}
                    aria-current={c.id === fx.caseId ? "true" : undefined}
                    onKeyDown={(e) => e.key === "Enter" && fx.go("overview", { case: c.id, source: null, open: null })}
                  >
                    <td className="fx-nowrap">
                      <span className={`fx-badge fx-badge--${st.tone}`}>{st.label}</span>
                    </td>
                    <td className="mono">{c.code}</td>
                    <td className="fx-col-grow">
                      <div className="fx-cell-main">
                        <span title={c.name}>{c.name}</span>
                        <span className="fx-muted">
                          {[c.unit, `${fmtNum(c.subject_count ?? 0)} đối tượng · ${fmtNum(c.source_count)} nguồn · ${fmtBytes(c.size_bytes)}`, ROLE_LABEL[c.my_role] ?? c.my_role].filter(Boolean).join(" · ")}
                        </span>
                      </div>
                    </td>
                    <td className="num fx-col-opt">{fmtNum(c.subject_count ?? 0)}</td>
                    <td className="num fx-col-opt">{fmtNum(c.source_count)}</td>
                    <td className="num fx-col-opt2">{fmtNum(c.file_count)}</td>
                    <td className="num fx-col-opt">{fmtBytes(c.size_bytes)}</td>
                    <td>
                      <span className="fx-meter" role="img" aria-label={`Đã xử lý ${pct}%`}>
                        <span className="fx-meter-track">
                          <span className={`fx-meter-fill fx-bg--${meterTone}`} style={{ width: `${pct}%` }} />
                        </span>
                        <span className="fx-meter-pct fx-nowrap">{c.file_count ? `${pct}%` : "—"}</span>
                      </span>
                    </td>
                    <td className="num fx-nowrap">{c.file_count ? (rem > 0 ? fmtNum(rem) : "0") : "—"}</td>
                    <td className="fx-nowrap fx-col-opt">{ROLE_LABEL[c.my_role] ?? c.my_role}</td>
                    <td className="fx-nowrap fx-col-opt2" title={fmtTime(c.updated_at)}>
                      {fmtDay(c.updated_at)}
                    </td>
                    <td className="fx-col-act" onClick={(e) => e.stopPropagation()}>
                      <div className="fx-row-acts">
                        <button
                          type="button"
                          className="setting-btn fx-icon-btn fx-btn-sm"
                          disabled={!isOwner}
                          title={isOwner ? "Sửa tên vụ án" : "Chỉ chủ hồ sơ mới sửa được"}
                          aria-label="Sửa tên vụ án"
                          onClick={() => setManage({ c, tab: "case" })}
                        >
                          <Pencil size={14} aria-hidden />
                        </button>
                        <button
                          type="button"
                          className="setting-btn fx-icon-btn fx-btn-sm"
                          title="Quản lý đối tượng (thêm / sửa / xoá)"
                          aria-label="Quản lý đối tượng"
                          onClick={() => setManage({ c, tab: "subjects" })}
                        >
                          <Users size={14} aria-hidden />
                        </button>
                        <button
                          type="button"
                          className="setting-btn fx-icon-btn fx-btn-sm"
                          title="Quản lý thiết bị / nguồn dữ liệu (thêm / sửa / xoá)"
                          aria-label="Quản lý thiết bị"
                          onClick={() => setManage({ c, tab: "sources" })}
                        >
                          <Smartphone size={14} aria-hidden />
                        </button>
                        <button
                          type="button"
                          className="setting-btn fx-icon-btn fx-btn-sm fx-btn-danger"
                          disabled={!isOwner}
                          title={isOwner ? "Xoá vụ án" : "Chỉ chủ hồ sơ mới xoá được"}
                          aria-label="Xoá vụ án"
                          onClick={() => void quickDeleteCase(c)}
                        >
                          <Trash2 size={14} aria-hidden />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {manage && (
        <CaseManageModal
          c={manage.c}
          initialTab={manage.tab}
          onClose={() => setManage(null)}
          onChanged={async () => {
            await fx.reloadCases();
          }}
        />
      )}
    </div>
  );
}

type SubjectItem = {
  id: string;
  label: string;
  kind: "person" | "org";
  role: string | null;
  phone: string | null;
  id_no: string | null;
  note: string | null;
};

const DEVICE_TYPES: { value: string; label: string }[] = [
  { value: "android", label: "Android" },
  { value: "ios", label: "iOS" },
  { value: "windows", label: "Windows" },
  { value: "macos", label: "macOS" },
  { value: "linux", label: "Linux" },
  { value: "hdd_ssd", label: "Ổ cứng / SSD" },
  { value: "usb_sdcard", label: "USB / Thẻ nhớ" },
  { value: "other", label: "Khác" },
];

function CaseManageModal({
  c,
  initialTab,
  onClose,
  onChanged,
}: {
  c: CaseRow;
  initialTab: "case" | "subjects" | "sources";
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const [tab, setTab] = useState<"case" | "subjects" | "sources">(initialTab);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const isOwner = c.my_role === "owner";

  // Tab 1: Tên vụ án
  const [caseName, setCaseName] = useState(c.name);
  const [caseBusy, setCaseBusy] = useState(false);

  // Tab 2: Đối tượng
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [subLoaded, setSubLoaded] = useState(false);
  const [newSub, setNewSub] = useState({ label: "", kind: "person" as "person" | "org", role: "", phone: "", idNo: "", note: "" });

  // Tab 3: Thiết bị
  const [sources, setSources] = useState<SourceRow[]>([]);
  const [srcLoaded, setSrcLoaded] = useState(false);
  const [newSrc, setNewSrc] = useState({ name: "", code: "", deviceType: "android", extractionTool: "" });

  const loadSubjects = async () => {
    try {
      const r = await api<{ items: SubjectItem[] }>(`/cases/${c.id}/subjects`);
      setSubjects(r.items);
      setSubLoaded(true);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const loadSources = async () => {
    try {
      const r = await api<{ sources: SourceRow[] }>(`/cases/${c.id}/sources`);
      setSources(r.sources.filter((s) => s.status !== "removed"));
      setSrcLoaded(true);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  useEffect(() => {
    void loadSubjects();
    void loadSources();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id]);

  const saveCaseName = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    setCaseBusy(true);
    try {
      await api(`/cases/${c.id}`, { method: "PATCH", json: { name: caseName.trim() } });
      await onChanged();
      setMsg("Đã lưu tên vụ án.");
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setCaseBusy(false);
    }
  };

  const addSubject = async (e: FormEvent) => {
    e.preventDefault();
    if (!newSub.label.trim()) return;
    setErr(null);
    setMsg(null);
    try {
      await api(`/cases/${c.id}/subjects`, {
        method: "POST",
        json: {
          label: newSub.label.trim(),
          kind: newSub.kind,
          role: newSub.role.trim() || undefined,
          phone: newSub.phone.trim() || undefined,
          idNo: newSub.idNo.trim() || undefined,
          note: newSub.note.trim() || undefined,
        },
      });
      setNewSub({ label: "", kind: "person", role: "", phone: "", idNo: "", note: "" });
      await loadSubjects();
      setMsg("Đã thêm đối tượng.");
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  const saveSubject = async (s: SubjectItem) => {
    setErr(null);
    setMsg(null);
    try {
      await api(`/cases/${c.id}/subjects/${s.id}`, {
        method: "PATCH",
        json: {
          label: s.label.trim(),
          kind: s.kind,
          role: s.role ?? "",
          phone: s.phone ?? "",
          idNo: s.id_no ?? "",
          note: s.note ?? "",
        },
      });
      await loadSubjects();
      setMsg("Đã cập nhật đối tượng.");
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  const deleteSubject = async (s: SubjectItem) => {
    if (!confirm(`Xoá đối tượng "${s.label}"?`)) return;
    setErr(null);
    setMsg(null);
    try {
      await api(`/cases/${c.id}/subjects/${s.id}`, { method: "DELETE" });
      await loadSubjects();
      setMsg("Đã xoá đối tượng.");
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  const addSource = async (e: FormEvent) => {
    e.preventDefault();
    if (!newSrc.name.trim()) return;
    setErr(null);
    setMsg(null);
    try {
      await api(`/cases/${c.id}/sources`, {
        method: "POST",
        json: {
          name: newSrc.name.trim(),
          code: newSrc.code.trim() || undefined,
          deviceType: newSrc.deviceType,
          extractionTool: newSrc.extractionTool.trim() || undefined,
        },
      });
      setNewSrc({ name: "", code: "", deviceType: "android", extractionTool: "" });
      await loadSources();
      await onChanged();
      setMsg("Đã thêm thiết bị.");
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  const saveSource = async (s: SourceRow) => {
    setErr(null);
    setMsg(null);
    try {
      await api(`/sources/${s.id}`, {
        method: "PATCH",
        json: {
          name: s.name.trim(),
          extractionTool: s.extraction_tool ?? "",
        },
      });
      await loadSources();
      await onChanged();
      setMsg("Đã cập nhật thiết bị.");
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  const deleteSource = async (s: SourceRow) => {
    if (!confirm(`Gỡ thiết bị "${s.name}" (${s.code}) khỏi vụ án?`)) return;
    setErr(null);
    setMsg(null);
    try {
      await api(`/sources/${s.id}`, { method: "DELETE" });
      await loadSources();
      await onChanged();
      setMsg("Đã gỡ thiết bị.");
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  return (
    <div className="fx-modal-back" role="presentation" onClick={onClose}>
      <div className="fx-modal" role="dialog" aria-modal="true" aria-label={`Quản lý ${c.code}`} onClick={(e) => e.stopPropagation()}>
        <header className="fx-modal-head">
          <div>
            <h3 className="fx-h3">
              {c.code} · {c.name}
            </h3>
            <div className="fx-modal-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={tab === "case"} className={`setting-btn fx-btn-sm ${tab === "case" ? "is-on" : ""}`} onClick={() => setTab("case")}>
                <Pencil size={13} aria-hidden /> Tên vụ án
              </button>
              <button type="button" role="tab" aria-selected={tab === "subjects"} className={`setting-btn fx-btn-sm ${tab === "subjects" ? "is-on" : ""}`} onClick={() => setTab("subjects")}>
                <Users size={13} aria-hidden /> Đối tượng ({subjects.length})
              </button>
              <button type="button" role="tab" aria-selected={tab === "sources"} className={`setting-btn fx-btn-sm ${tab === "sources" ? "is-on" : ""}`} onClick={() => setTab("sources")}>
                <Smartphone size={13} aria-hidden /> Thiết bị ({sources.length})
              </button>
            </div>
          </div>
          <button type="button" className="setting-btn fx-icon-btn fx-btn-sm" aria-label="Đóng" onClick={onClose}>
            <X size={15} aria-hidden />
          </button>
        </header>

        <div className="fx-modal-body">
          <ErrorBox error={err} />
          {msg && <p className="fx-ok-msg">{msg}</p>}

          {tab === "case" && (
            <form className="fx-modal-form" onSubmit={saveCaseName}>
              <Field label="Tên vụ án *" htmlFor="fx-m-cname">
                <input id="fx-m-cname" className="setting-input" required maxLength={300} disabled={!isOwner} value={caseName} onChange={(e) => setCaseName(e.target.value)} />
              </Field>
              <div className="fx-actions">
                <button type="submit" className="setting-btn setting-btn--primary" disabled={!isOwner || caseBusy || !caseName.trim()}>
                  <Check size={14} aria-hidden /> {caseBusy ? "Đang lưu…" : "Lưu tên vụ án"}
                </button>
              </div>
            </form>
          )}

          {tab === "subjects" && (
            <div className="fx-modal-sec">
              <form className="fx-modal-add" onSubmit={addSubject}>
                <input className="setting-input" placeholder="Tên đối tượng *" required maxLength={200} value={newSub.label} onChange={(e) => setNewSub({ ...newSub, label: e.target.value })} />
                <select className="setting-input" value={newSub.kind} onChange={(e) => setNewSub({ ...newSub, kind: e.target.value === "org" ? "org" : "person" })}>
                  <option value="person">Cá nhân</option>
                  <option value="org">Tổ chức</option>
                </select>
                <input className="setting-input" placeholder="Vai trò" maxLength={120} value={newSub.role} onChange={(e) => setNewSub({ ...newSub, role: e.target.value })} />
                <input className="setting-input" placeholder="SĐT" maxLength={60} value={newSub.phone} onChange={(e) => setNewSub({ ...newSub, phone: e.target.value })} />
                <input className="setting-input" placeholder="CCCD" maxLength={60} value={newSub.idNo} onChange={(e) => setNewSub({ ...newSub, idNo: e.target.value })} />
                <button type="submit" className="setting-btn setting-btn--primary fx-btn-sm">
                  <Plus size={14} aria-hidden /> Thêm
                </button>
              </form>
              <div className="fx-modal-table-wrap">
                <table className="fx-table fx-modal-table">
                  <thead>
                    <tr>
                      <th>Tên đối tượng</th>
                      <th>Loại</th>
                      <th>Vai trò</th>
                      <th>SĐT</th>
                      <th>CCCD</th>
                      <th>Ghi chú</th>
                      <th className="fx-col-act">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!subLoaded ? (
                      <tr><td colSpan={7} className="fx-muted">Đang tải…</td></tr>
                    ) : subjects.length === 0 ? (
                      <tr><td colSpan={7} className="fx-muted">Chưa có đối tượng nào.</td></tr>
                    ) : (
                      subjects.map((s) => (
                        <tr key={s.id}>
                          <td><input className="setting-input fx-in-sm" value={s.label} onChange={(e) => setSubjects((xs) => xs.map((x) => (x.id === s.id ? { ...x, label: e.target.value } : x)))} /></td>
                          <td>
                            <select className="setting-input fx-in-sm" value={s.kind} onChange={(e) => setSubjects((xs) => xs.map((x) => (x.id === s.id ? { ...x, kind: e.target.value === "org" ? "org" : "person" } : x)))}>
                              <option value="person">Cá nhân</option>
                              <option value="org">Tổ chức</option>
                            </select>
                          </td>
                          <td><input className="setting-input fx-in-sm" value={s.role ?? ""} onChange={(e) => setSubjects((xs) => xs.map((x) => (x.id === s.id ? { ...x, role: e.target.value } : x)))} /></td>
                          <td><input className="setting-input fx-in-sm" value={s.phone ?? ""} onChange={(e) => setSubjects((xs) => xs.map((x) => (x.id === s.id ? { ...x, phone: e.target.value } : x)))} /></td>
                          <td><input className="setting-input fx-in-sm" value={s.id_no ?? ""} onChange={(e) => setSubjects((xs) => xs.map((x) => (x.id === s.id ? { ...x, id_no: e.target.value } : x)))} /></td>
                          <td><input className="setting-input fx-in-sm" value={s.note ?? ""} onChange={(e) => setSubjects((xs) => xs.map((x) => (x.id === s.id ? { ...x, note: e.target.value } : x)))} /></td>
                          <td className="fx-col-act">
                            <div className="fx-row-acts">
                              <button type="button" className="setting-btn fx-icon-btn fx-btn-sm" title="Lưu" aria-label="Lưu đối tượng" onClick={() => void saveSubject(s)}>
                                <Check size={14} aria-hidden />
                              </button>
                              <button type="button" className="setting-btn fx-icon-btn fx-btn-sm fx-btn-danger" title="Xoá" aria-label="Xoá đối tượng" onClick={() => void deleteSubject(s)}>
                                <Trash2 size={14} aria-hidden />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === "sources" && (
            <div className="fx-modal-sec">
              <form className="fx-modal-add" onSubmit={addSource}>
                <input className="setting-input" placeholder="Tên thiết bị / nguồn *" required maxLength={300} value={newSrc.name} onChange={(e) => setNewSrc({ ...newSrc, name: e.target.value })} />
                <input className="setting-input" placeholder="Mã (tự sinh nếu trống)" maxLength={60} value={newSrc.code} onChange={(e) => setNewSrc({ ...newSrc, code: e.target.value })} />
                <select className="setting-input" value={newSrc.deviceType} onChange={(e) => setNewSrc({ ...newSrc, deviceType: e.target.value })}>
                  {DEVICE_TYPES.map((d) => (
                    <option key={d.value} value={d.value}>{d.label}</option>
                  ))}
                </select>
                <input className="setting-input" placeholder="Công cụ trích xuất" maxLength={200} value={newSrc.extractionTool} onChange={(e) => setNewSrc({ ...newSrc, extractionTool: e.target.value })} />
                <button type="submit" className="setting-btn setting-btn--primary fx-btn-sm">
                  <Plus size={14} aria-hidden /> Thêm
                </button>
              </form>
              <div className="fx-modal-table-wrap">
                <table className="fx-table fx-modal-table">
                  <thead>
                    <tr>
                      <th>Mã</th>
                      <th>Tên thiết bị / nguồn</th>
                      <th>Loại</th>
                      <th>Công cụ trích xuất</th>
                      <th className="fx-col-act">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!srcLoaded ? (
                      <tr><td colSpan={5} className="fx-muted">Đang tải…</td></tr>
                    ) : sources.length === 0 ? (
                      <tr><td colSpan={5} className="fx-muted">Chưa có thiết bị nào.</td></tr>
                    ) : (
                      sources.map((s) => (
                        <tr key={s.id}>
                          <td className="mono fx-nowrap">{s.code}</td>
                          <td><input className="setting-input fx-in-sm" value={s.name} onChange={(e) => setSources((xs) => xs.map((x) => (x.id === s.id ? { ...x, name: e.target.value } : x)))} /></td>
                          <td className="fx-nowrap">{DEVICE_TYPES.find((d) => d.value === s.device_type)?.label ?? s.device_type}</td>
                          <td><input className="setting-input fx-in-sm" value={s.extraction_tool ?? ""} onChange={(e) => setSources((xs) => xs.map((x) => (x.id === s.id ? { ...x, extraction_tool: e.target.value } : x)))} /></td>
                          <td className="fx-col-act">
                            <div className="fx-row-acts">
                              <button type="button" className="setting-btn fx-icon-btn fx-btn-sm" title="Lưu" aria-label="Lưu thiết bị" onClick={() => void saveSource(s)}>
                                <Check size={14} aria-hidden />
                              </button>
                              <button type="button" className="setting-btn fx-icon-btn fx-btn-sm fx-btn-danger" disabled={!isOwner} title={isOwner ? "Gỡ thiết bị" : "Chỉ chủ hồ sơ mới gỡ được"} aria-label="Xoá thiết bị" onClick={() => void deleteSource(s)}>
                                <Trash2 size={14} aria-hidden />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function CaseDetail({ c }: { c: CaseRow }) {
  const fx = useFx();
  const isOwner = c.my_role === "owner";
  const [edit, setEdit] = useState({
    name: c.name,
    unit: c.unit,
    description: c.description,
    status: c.status,
    notes: c.notes,
    retentionUntil: c.retention_until?.slice(0, 10) ?? "",
    officer: c.officer ?? "",
    seizedPlace: c.seized_place ?? "",
    seizedOn: c.seized_on ?? "",
  });
  const [members, setMembers] = useState<Member[]>([]);
  const [users, setUsers] = useState<U[]>([]);
  const [add, setAdd] = useState({ userId: "", role: "analyst", limit: false, sourceIds: [] as string[] });
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const loadMembers = async () => {
    try {
      setMembers((await api<{ members: Member[] }>(`/cases/${c.id}/members`)).members);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  useEffect(() => {
    void (async () => {
      await loadMembers();
      if (isOwner) {
        try {
          setUsers((await api<{ users: U[] }>("/users")).users);
        } catch {
          /* không bắt buộc */
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tải 1 lần theo hồ sơ (component có key theo hồ sơ)
  }, [c.id]);

  const save = async () => {
    setErr(null);
    setMsg(null);
    try {
      await api(`/cases/${c.id}`, { method: "PATCH", json: edit });
      await fx.reloadCases();
      setMsg("Đã lưu.");
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const grant = async () => {
    setErr(null);
    try {
      await api(`/cases/${c.id}/members`, {
        method: "PUT",
        json: { userId: add.userId, role: add.role, sourceIds: add.limit ? add.sourceIds : null },
      });
      setAdd({ userId: "", role: "analyst", limit: false, sourceIds: [] });
      await loadMembers();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const revoke = async (userId: string) => {
    if (!confirm("Thu hồi quyền của thành viên này?")) return;
    try {
      await api(`/cases/${c.id}/members?userId=${encodeURIComponent(userId)}`, { method: "DELETE" });
      await loadMembers();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const remove = async () => {
    if (!confirm(`Ẩn hồ sơ ${c.code}? Dữ liệu gốc được giữ lại để xử lý theo chính sách lưu giữ.`)) return;
    try {
      await api(`/cases/${c.id}`, { method: "DELETE" });
      await fx.reloadCases();
      fx.go("cases", { case: null });
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const candidates = users.filter((u) => !members.some((m) => m.user_id === u.id));

  return (
    <div className="fx-split">
      <Panel
        id="fx-case-info"
        icon={<Info size={15} aria-hidden />}
        title={
          <>
            Thông tin hồ sơ <span className="mono fx-dossier-code">{c.code}</span>
          </>
        }
        actions={
          isOwner && (
            <>
              {msg && (
                <span className="setting-hint" role="status">
                  {msg}
                </span>
              )}
              <button type="button" className="setting-btn setting-btn--primary" onClick={save}>
                Lưu thay đổi
              </button>
              <button type="button" className="setting-btn vv-danger" onClick={remove}>
                <Trash2 size={14} aria-hidden /> Ẩn hồ sơ
              </button>
            </>
          )
        }
        sub={isOwner ? undefined : "Chỉ chủ hồ sơ sửa được thông tin này."}
      >
        <fieldset className="fx-fieldset" disabled={!isOwner}>
          <div className="fx-grid2 fx-cases-form">
            <Field label="Tên hồ sơ" htmlFor="fx-e-name">
              <input id="fx-e-name" className="setting-input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </Field>
            <Field label="Đơn vị phụ trách" htmlFor="fx-e-unit">
              <input id="fx-e-unit" className="setting-input" value={edit.unit} onChange={(e) => setEdit({ ...edit, unit: e.target.value })} />
            </Field>
            <Field label="Trạng thái" htmlFor="fx-e-status">
              <select id="fx-e-status" className="setting-input" value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value })}>
                {Object.entries(CASE_STATUS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Hạn lưu giữ" htmlFor="fx-e-ret">
              <input id="fx-e-ret" type="date" className="setting-input" value={edit.retentionUntil} onChange={(e) => setEdit({ ...edit, retentionUntil: e.target.value })} />
            </Field>
            <Field label="Ngày tạo">
              <div className="fx-static">{fmtTime(c.created_at)}</div>
            </Field>
            <Field label="Cán bộ thụ lý" htmlFor="fx-e-officer">
              <input id="fx-e-officer" className="setting-input" value={edit.officer} onChange={(e) => setEdit({ ...edit, officer: e.target.value })} />
            </Field>
            <Field label="Ngày thu giữ" htmlFor="fx-e-seizedon">
              <input id="fx-e-seizedon" className="setting-input" placeholder="vd: 05/12/2026" value={edit.seizedOn} onChange={(e) => setEdit({ ...edit, seizedOn: e.target.value })} />
            </Field>
            <Field label="Nơi thu giữ" htmlFor="fx-e-seizedplace">
              <input id="fx-e-seizedplace" className="setting-input" value={edit.seizedPlace} onChange={(e) => setEdit({ ...edit, seizedPlace: e.target.value })} />
            </Field>
          </div>
          <div className="fx-grid2 fx-cases-notes">
            <Field label="Nội dung mô tả" htmlFor="fx-e-desc">
              <textarea id="fx-e-desc" className="setting-input fx-textarea" value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} />
            </Field>
            <Field label="Ghi chú" htmlFor="fx-e-notes">
              <textarea id="fx-e-notes" className="setting-input fx-textarea" value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} />
            </Field>
          </div>
        </fieldset>
      </Panel>

      <Panel id="fx-members" icon={<Users size={15} aria-hidden />} title={`Người được cấp quyền (${members.length})`}>
        <ErrorBox error={err} />
        <ul className="fx-members">
          {members.map((m) => (
            <li key={m.user_id}>
              <span className="fx-initials" aria-hidden>
                {(m.displayName || m.username).trim().split(/\s+/).slice(-1)[0]?.[0]?.toUpperCase() ?? "?"}
              </span>
              <span className="fx-cell-main">
                <span>{m.displayName}</span>
                <span className="fx-muted">
                  {m.username}
                  {m.source_ids ? ` · chỉ xem ${m.source_ids.length} nguồn` : ""}
                </span>
              </span>
              <span className={`fx-badge ${m.role === "owner" ? "fx-badge--accent" : ""}`}>{ROLE_LABEL[m.role] ?? m.role}</span>
              {isOwner && m.user_id !== fx.me?.id ? (
                <button type="button" className="setting-btn fx-btn-sm" onClick={() => revoke(m.user_id)} aria-label={`Thu hồi quyền ${m.displayName}`}>
                  Thu hồi
                </button>
              ) : (
                <span />
              )}
            </li>
          ))}
        </ul>
        {isOwner && (
          <div className="fx-form fx-subsection">
            <h4 className="fx-h4">Cấp quyền cho tài khoản</h4>
            <div className="fx-grid2">
              <Field label="Tài khoản" htmlFor="fx-m-user" hint={candidates.length ? undefined : "Không còn tài khoản nào có tính năng Forensic để thêm."}>
                <select id="fx-m-user" className="setting-input" value={add.userId} onChange={(e) => setAdd({ ...add, userId: e.target.value })}>
                  <option value="">— Chọn tài khoản —</option>
                  {candidates.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.displayName} ({u.username})
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Vai trò" htmlFor="fx-m-role">
                <select id="fx-m-role" className="setting-input" value={add.role} onChange={(e) => setAdd({ ...add, role: e.target.value })}>
                  {Object.entries(ROLE_LABEL).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <label className="fx-check">
              <input type="checkbox" checked={add.limit} onChange={(e) => setAdd({ ...add, limit: e.target.checked })} /> Chỉ cho xem một số nguồn dữ liệu
            </label>
            {add.limit && (
              <div className="fx-checks">
                {fx.sources.map((s) => (
                  <label key={s.id} className="fx-check">
                    <input
                      type="checkbox"
                      checked={add.sourceIds.includes(s.id)}
                      onChange={(e) =>
                        setAdd({ ...add, sourceIds: e.target.checked ? [...add.sourceIds, s.id] : add.sourceIds.filter((x) => x !== s.id) })
                      }
                    />
                    {s.code} · {s.name}
                  </label>
                ))}
              </div>
            )}
            <div className="fx-actions">
              <button type="button" className="setting-btn setting-btn--primary" disabled={!add.userId} onClick={grant}>
                Cấp quyền
              </button>
            </div>
          </div>
        )}
        {/* Lưu giữ + mô tả ảnh AI chuyển sang cột phải để khung thông tin hồ sơ không phải cuộn */}
        <RetentionBlock c={c} isOwner={isOwner} />
        <CaptionBlock c={c} isOwner={isOwner} />
      </Panel>
    </div>
  );
}

const CAPTION_LABEL: Record<string, string> = {
  all: "Mô tả mọi ảnh",
  selective: "Chọn lọc — bỏ ảnh nhỏ, bộ nhớ đệm / biểu tượng, ảnh gần trùng",
  off: "Tắt — không gửi ảnh cho AI",
};
type CapInfo = { policy: string; hours: { from: number; to: number } | null; done: number; pending: number; skipped: number; error: number; reasons: { reason: string; n: number }[] };

/** Chính sách mô tả ảnh bằng AI của hồ sơ (GĐ5): số đã mô tả / đang chờ / bỏ qua + "mô tả bù". */
function CaptionBlock({ c, isOwner }: { c: CaseRow; isOwner: boolean }) {
  const fx = useFx();
  const [info, setInfo] = useState<CapInfo | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canWrite = !c.purge_requested_at && (isOwner || c.my_role === "analyst");
  const load = async () => {
    try {
      setInfo(await api<CapInfo>(`/cases/${c.id}/ai-caption`));
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  useEffect(() => {
    void (async () => {
      await load();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tải theo hồ sơ (component có key theo hồ sơ)
  }, [c.id]);
  const post = async (json: Record<string, unknown>) => {
    setBusy(true);
    setErr(null);
    try {
      await api(`/cases/${c.id}/ai-caption`, { method: "POST", json });
      await load();
      await fx.reloadCases();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!info) return err ? <ErrorBox error={err} /> : null;
  return (
    <div className="fx-subsection" aria-labelledby="fx-cap-h">
      <h4 id="fx-cap-h" className="fx-h4">Mô tả ảnh bằng AI</h4>
      <Field label="Chính sách (áp cho ảnh nạp sau)" htmlFor="fx-cap-pol">
        <select
          id="fx-cap-pol"
          className="setting-input"
          value={info.policy}
          disabled={!isOwner || busy || Boolean(c.purge_requested_at)}
          onChange={(e) => {
            const p = e.target.value;
            if (p === "off" && info.pending > 0 && !confirm(`Tắt mô tả AI sẽ bỏ ${fmtNum(info.pending)} ảnh/video đang chờ mô tả. Tiếp tục?`)) return;
            void post({ action: "policy", policy: p });
          }}
        >
          {Object.entries(CAPTION_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </Field>
      <p className="fx-muted">
        Đã mô tả {fmtNum(info.done)} · đang chờ {fmtNum(info.pending)} · bỏ qua {fmtNum(info.skipped)}
        {info.error ? ` · lỗi ${fmtNum(info.error)}` : ""}
        {info.hours ? ` · hàng AI chạy ${info.hours.from}h–${info.hours.to}h` : ""}
      </p>
      {info.reasons.length > 0 && (
        <ul className="fx-list fx-list--tight">
          {info.reasons.map((r) => (
            <li key={r.reason} className="fx-muted">
              {r.reason || "không rõ lý do"}: {fmtNum(r.n)}
            </li>
          ))}
        </ul>
      )}
      <ErrorBox error={err} />
      {canWrite && info.skipped > 0 && (
        <div className="fx-actions">
          <button type="button" className="setting-btn" disabled={busy} onClick={() => void post({ action: "backfill" })}>
            Mô tả bù {fmtNum(info.skipped)} ảnh/video đã bỏ qua
          </button>
        </div>
      )}
    </div>
  );
}

/** Hạn lưu giữ: quá hạn → chủ hồ sơ yêu cầu xoá dữ liệu (gõ lại mã hồ sơ). Đã xoá → tóm tắt những gì đã xoá. */
function RetentionBlock({ c, isOwner }: { c: CaseRow; isOwner: boolean }) {
  const fx = useFx();
  const [err, setErr] = useState<string | null>(null);
  const [today] = useState(() => vnToday());
  const expired = Boolean(c.retention_until && today > c.retention_until.slice(0, 10));
  const s = c.purge_summary;
  if (c.purged_at) {
    return (
      <div className="fx-banner fx-banner--bad" role="status">
        Đã xoá dữ liệu hồ sơ theo hạn lưu giữ lúc {fmtTime(c.purged_at)}: {fmtNum(s?.files ?? 0)} tệp ({fmtBytes(s?.bytes ?? 0)}), {fmtNum(s?.blobsDeleted ?? 0)} bản gốc
        {s?.blobsShared ? ` (${fmtNum(s.blobsShared)} bản dùng chung với hồ sơ khác được giữ)` : ""}. Nhật ký và mã băm danh mục tệp{" "}
        <span className="mono fx-break">{s?.manifestSha256?.slice(0, 16)}…</span> được giữ lại.
      </div>
    );
  }
  if (c.purge_requested_at) {
    return (
      <div className="fx-banner fx-banner--warn" role="status">
        Đang xoá dữ liệu hồ sơ (yêu cầu lúc {fmtTime(c.purge_requested_at)}) — hồ sơ chỉ còn xem, không ghi thêm được.
      </div>
    );
  }
  if (!expired) return null;
  const purge = async () => {
    const code = prompt(
      `Hồ sơ ${c.code} đã quá hạn lưu giữ (${c.retention_until?.slice(0, 10)}).\n\nXOÁ VĨNH VIỄN toàn bộ dữ liệu gốc, dữ liệu phân tích, báo cáo của hồ sơ — KHÔNG hoàn tác. Nhật ký và bản tóm tắt được giữ lại.\n\nGõ lại mã hồ sơ để xác nhận:`
    );
    if (code === null) return;
    setErr(null);
    try {
      await api(`/cases/${c.id}/purge`, { method: "POST", json: { confirm: code.trim() } });
      await fx.reloadCases();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <div className="fx-banner fx-banner--warn" role="status">
      Hồ sơ đã quá hạn lưu giữ ({c.retention_until?.slice(0, 10)}).{" "}
      {isOwner ? "Gia hạn ở ô “Hạn lưu giữ” phía trên, hoặc xoá dữ liệu theo quy định." : "Chủ hồ sơ quyết định gia hạn hoặc xoá dữ liệu."}
      <ErrorBox error={err} />
      {isOwner && (
        <div className="fx-actions">
          <button type="button" className="setting-btn vv-danger" onClick={() => void purge()}>
            <Trash2 size={14} aria-hidden /> Xoá dữ liệu hồ sơ…
          </button>
        </div>
      )}
    </div>
  );
}
