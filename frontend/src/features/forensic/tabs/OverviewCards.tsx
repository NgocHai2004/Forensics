"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Activity, Building2, HeartPulse, CalendarCheck, Files, Fingerprint, Hash, ChevronRight, Database, HardDrive, Laptop, Phone, ScanFace, ShieldAlert, ShieldCheck, ShieldQuestion, Smartphone, Trash2, Sparkles, Tags, Usb, UserRound, UsersRound, PhoneCall, Clock, NotebookPen, FileText } from "lucide-react";
import { api, deviceLabel, fmtBytes, fmtNum, fmtTime, type CaseRow } from "../api";
import { useFx } from "../context";
import { InfoTip, Panel, StatusBadge } from "../ui";
import { Avatar, personName } from "./FacesTab";
import { brandInk, detectBrand, type Brand } from "../brands";
import { ENT_TYPE } from "../entmeta";
import { KINDS } from "./TimelineTab";

/** Gọi API theo hồ sơ + lọc nguồn; mỗi thẻ tự tải để thẻ chậm không chặn cả bảng. Lỗi → thẻ hiện trống, không làm hỏng trang. */
function useCaseData<T>(path: string) {
  const fx = useFx();
  const [state, setState] = useState<{ key: string; data: T | null; err: boolean }>({ key: "", data: null, err: false });
  const src = fx.sourceFilter ? `${path.includes("?") ? "&" : "?"}sourceId=${encodeURIComponent(fx.sourceFilter)}` : "";
  const url = `/cases/${fx.caseId}/${path}${src}`;
  useEffect(() => {
    let alive = true;
    api<T>(url)
      .then((data) => alive && setState({ key: url, data, err: false }))
      .catch(() => alive && setState({ key: url, data: null, err: true }));
    return () => {
      alive = false;
    };
  }, [url]);
  return state.key === url ? state : { data: null, err: false };
}

/* ---------- Đối tượng trong vụ án (người / tổ chức người phân tích xác lập — nút trên đồ thị Mối quan hệ) ---------- */
type Subj = {
  id: string;
  label: string;
  kind: "person" | "org";
  role: string | null;
  phone: string | null;
  id_no: string | null;
  dob?: string | null;
  note?: string | null;
  identifiers: { type: string; value: string; display: string | null }[];
  comms: number;
};
const SUBJ_ROLE: Record<string, { label: string; tone: string }> = {
  suspect: { label: "Nghi phạm", tone: "red" },
  related: { label: "Liên quan", tone: "yellow" },
  victim: { label: "Bị hại", tone: "blue" },
  witness: { label: "Nhân chứng", tone: "green" },
};
const SUBJ_ID: Record<string, string> = { source: "Thiết bị", person: "Nhân vật (khuôn mặt)", peer: "Liên lạc" };
export function SubjectsCard() {
  const fx = useFx();
  const { data, err } = useCaseData<{ items: Subj[] }>("subjects");
  const items = data?.items ?? [];
  return (
    <Panel
      title="Đối tượng liên quan"
      icon={<UsersRound size={15} aria-hidden />}
      className="fx-area-subj"
      actions={
        <>
          {data && <span className="fx-badge">{fmtNum(items.length)}</span>}
          <More onClick={() => fx.go("relationships")} label="Mở đồ thị mối quan hệ" />
        </>
      }
    >
      {!data && !err ? (
        <Skeleton n={4} />
      ) : !items.length ? (
        <p className="setting-empty">Chưa có đối tượng — xác lập đối tượng trên đồ thị Mối quan hệ.</p>
      ) : (
        <>
        <ul className="fx-subj-list">
          {items.map((s) => {
            const r = s.role ? SUBJ_ROLE[s.role] : null;
            const devs = s.identifiers.filter((i) => i.type === "source").length;
            const meta = [s.phone, s.id_no ? `CCCD ${s.id_no}` : null, devs ? `${devs} thiết bị` : null, `${fmtNum(s.identifiers.length)} định danh`, s.comms ? `${fmtNum(s.comms)} liên lạc` : null].filter(Boolean).join(" · ");
            return (
              <li key={s.id} className="fx-subj-item">
                <button type="button" className="fx-subj" onClick={() => fx.go("relationships")} title={`${s.label}${r ? ` — ${r.label}` : ""}\n${meta}`}>
                  <span className={`fx-subj-ava fx-subj-ava--${r?.tone ?? "gray"}`} aria-hidden>
                    {s.kind === "org" ? <Building2 size={16} /> : <UserRound size={16} />}
                  </span>
                  <span className="fx-subj-main">
                    <span className="fx-subj-name">{s.label}</span>
                    <span className="fx-subj-meta">{meta}</span>
                  </span>
                  {r && <span className={`fx-badge fx-badge--${r.tone}`}>{r.label}</span>}
                </button>
                {items.length <= 2 && (
                  <dl className="fx-subj-dl">
                    <div>
                      <dt>Vai trò</dt>
                      <dd>{r?.label ?? "Chưa xác định"}</dd>
                    </div>
                    {s.phone && (
                      <div>
                        <dt>Số điện thoại</dt>
                        <dd className="mono">{s.phone}</dd>
                      </div>
                    )}
                    {s.id_no && (
                      <div>
                        <dt>CCCD/CMND</dt>
                        <dd className="mono">{s.id_no}</dd>
                      </div>
                    )}
                    {s.dob && (
                      <div>
                        <dt>Ngày sinh</dt>
                        <dd>{s.dob}</dd>
                      </div>
                    )}
                    <div>
                      <dt>Liên lạc ghi nhận</dt>
                      <dd>{fmtNum(s.comms)}</dd>
                    </div>
                    {s.note && (
                      <div className="is-wide">
                        <dt>Ghi chú</dt>
                        <dd>{s.note}</dd>
                      </div>
                    )}
                  </dl>
                )}
                {s.identifiers.length > 0 && (
                  <ul className={`fx-subj-ids ${items.length <= 2 ? "fx-subj-ids--rows" : ""}`} aria-label={`Định danh của ${s.label}`}>
                    {s.identifiers.slice(0, 12).map((i) => (
                      <li key={`${i.type}:${i.value}`} className={`fx-subj-id fx-subj-id--${i.type}`} title={`${SUBJ_ID[i.type] ?? i.type}: ${i.display ?? i.value}`}>
                        {i.type === "source" ? <Smartphone size={12} aria-hidden /> : i.type === "person" ? <ScanFace size={12} aria-hidden /> : <Phone size={12} aria-hidden />}
                        <span>{i.type === "peer" && i.display ? `${i.display} · ${i.value}` : (i.display ?? i.value)}</span>
                      </li>
                    ))}
                    {s.identifiers.length > 12 && <li className="fx-subj-id fx-subj-id--more">+{s.identifiers.length - 12}</li>}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
        <div className="fx-subj-stats">
          <span>
            <UsersRound size={16} aria-hidden />
            <b>{fmtNum(items.length)}</b> Đối tượng
          </span>
          <span>
            <Fingerprint size={16} aria-hidden />
            <b>{fmtNum(items.reduce((a, s) => a + s.identifiers.length, 0))}</b> Định danh
          </span>
          <span>
            <ShieldAlert size={16} aria-hidden />
            <b>{fmtNum(items.filter((s) => s.role === "suspect").length)}</b> Nghi phạm
          </span>
        </div>
        </>
      )}
    </Panel>
  );
}

/* ---------- Dòng thời gian sự kiện (mới nhất trước) ---------- */
type TlEv = { key: string; ts: string; kind: string; title?: string | null; contact?: string | null; peer?: string | null; direction?: string | null; detail?: string | null };
const TL_KIND = Object.fromEntries(KINDS.map((k) => [k.k, k]));
const dtShort = (t: string) =>
  new Date(t).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
export function TimelineCard({ total }: { total: number | null }) {
  const fx = useFx();
  const { data, err } = useCaseData<{ items: TlEv[] }>("timeline?limit=12");
  const items = data?.items ?? [];
  return (
    <Panel title="Dòng thời gian sự kiện" icon={<Clock size={15} aria-hidden />} className="fx-area-tl" actions={<More onClick={() => fx.go("timeline")} label="Mở dòng thời gian" />}>
      {!data && !err ? (
        <Skeleton n={5} />
      ) : !items.length ? (
        <p className="setting-empty">Chưa có sự kiện mang mốc thời gian.</p>
      ) : (
        <div className="fx-ovtl-wrap">
          <ol className="fx-ovtl">
            {items.map((e) => {
              const k = TL_KIND[e.kind];
              const who = e.contact ? `${e.contact} (${e.peer})` : e.peer || e.title || "";
              return (
                <li key={e.key}>
                  <button type="button" onClick={() => fx.go("timeline")} title={[k?.label, who, e.detail].filter(Boolean).join("\n")}>
                    <span className="fx-ovtl-dot" style={{ background: k?.color ?? "#94a3b8" }} aria-hidden />
                    <span className="mono fx-ovtl-time">{dtShort(e.ts)}</span>
                    <span className="fx-ovtl-text">
                      <b>{k?.label ?? e.kind}</b> {who}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          {total ? (
            <button type="button" className="fx-ovtl-all" onClick={() => fx.go("timeline")}>
              Xem toàn bộ ({fmtNum(total)}) <ChevronRight size={14} aria-hidden />
            </button>
          ) : null}
        </div>
      )}
    </Panel>
  );
}

/* ---------- Thực thể trích xuất theo loại (đếm số thực thể khác nhau) ---------- */
const ENT_ORDER = ["org", "place", "plate", "bank_account", "id_card", "invoice", "container"];
const ENT_SHORT: Record<string, string> = { org: "Tổ chức", place: "Địa danh", plate: "Biển số xe", bank_account: "Số tài khoản", id_card: "CCCD/CMND", invoice: "Số hoá đơn", container: "Số container" };
export function EntityTypesCard() {
  const fx = useFx();
  const { data, err } = useCaseData<{ counts: Record<string, number>; types: Record<string, string> }>("entities?counts=1");
  const counts = new Map(Object.entries(data?.counts ?? {}));
  const types = [...ENT_ORDER, ...[...counts.keys()].filter((k) => !ENT_ORDER.includes(k))];
  const total = [...counts.values()].reduce((a, n) => a + n, 0);
  return (
    <Panel
      title="Thực thể trích xuất"
      icon={<Tags size={15} aria-hidden />}
      className="fx-area-ents"
      actions={
        <>
          {data && <span className="fx-badge" title="Tổng số thực thể khác nhau">{fmtNum(total)}</span>}
          <More onClick={() => fx.go("entities")} label="Mở Thực thể" />
        </>
      }
    >
      {!data && !err ? (
        <Skeleton n={3} />
      ) : (
        <ul className="fx-ovent">
          {types.map((k) => {
            const m = ENT_TYPE[k];
            const Ico = m?.icon ?? Sparkles;
            const n = counts.get(k) ?? 0;
            return (
              <li key={k}>
                <button type="button" className={n ? "" : "is-zero"} onClick={() => fx.go("entities", { type: k })} title={`${data?.types?.[k] ?? ENT_SHORT[k] ?? k}: ${fmtNum(n)} thực thể`}>
                  <span className="fx-ovent-ico" style={{ ["--ent" as string]: m?.color ?? "#94a3b8" }} aria-hidden>
                    <Ico size={17} />
                  </span>
                  <span className="fx-ovent-main">
                    <span className="fx-ovent-name">{ENT_SHORT[k] ?? data?.types?.[k] ?? k}</span>
                    <b>{fmtNum(n)}</b>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

/* ---------- Tóm tắt vụ án (sinh từ số liệu thật; ưu tiên mô tả do người phân tích nhập) ---------- */
export function SummaryCard(o: { name: string; description: string | null; caseRow?: CaseRow; devices: number; files: number; bytes: string; events: number | null; from: string | null; to: string | null }) {
  const fx = useFx();
  const subj = useCaseData<{ items: Subj[] }>("subjects");
  const notes = useCaseData<{ notes: unknown[] }>("notes");
  const subs = subj.data?.items ?? [];
  const suspects = subs.filter((s) => s.role === "suspect").length;
  const d = (t: string | null) => (t ? new Date(t).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric" }) : "");
  // Mô tả do người phân tích viết (đủ dài) thì dùng; mô tả mặc định khi đồng bộ ("Đồng bộ từ…") thì sinh tóm tắt từ số liệu.
  const desc = o.description?.trim() ?? "";
  const text =
    (desc.length > 60 ? desc : "") ||
    `Hồ sơ ${o.name} gồm dữ liệu từ ${o.devices} thiết bị thu giữ (${fmtNum(o.files)} tệp, ${fmtBytes(o.bytes)})` +
      (o.from ? `, ghi nhận trong khoảng ${d(o.from)} – ${d(o.to)}` : "") +
      (subs.length ? `; ${subs.length} đối tượng liên quan${suspects ? `, trong đó ${suspects} nghi phạm` : ""}` : "") +
      ".";
  const cr = o.caseRow;
  const pct = cr && cr.file_count > 0 ? Math.min(100, Math.round((cr.files_finished / cr.file_count) * 100)) : 0;
  const seized = [cr?.seized_place?.trim(), cr?.seized_on?.trim()].filter(Boolean).join(" · ");
  return (
    <Panel
      title="Tóm tắt vụ án"
      icon={<FileText size={15} aria-hidden />}
      className="fx-area-sum"
      actions={
        <button type="button" className="fx-more-ico" title="Xem / sửa thông tin chi tiết hồ sơ" aria-label="Chi tiết hồ sơ" onClick={() => fx.go("cases", { open: "info" })}>
          <ChevronRight size={15} aria-hidden />
        </button>
      }
    >
      <div className="fx-ovsum">
        <p className="fx-ovsum-text">{text}</p>
        <ul className="fx-ovsum-rows">
          {cr?.code && (
            <li>
              <Hash size={15} aria-hidden /> Mã hồ sơ <b className="mono">{cr.code}</b>
            </li>
          )}
          <li>
            <Building2 size={15} aria-hidden /> Đơn vị phụ trách <b>{cr?.unit?.trim() || "Chưa cập nhật"}</b>
          </li>
          <li>
            <UserRound size={15} aria-hidden /> Cán bộ thụ lý <b>{cr?.officer?.trim() || "Chưa cập nhật"}</b>
          </li>
          <li>
            <CalendarCheck size={15} aria-hidden /> Thu giữ <b>{seized || "Chưa cập nhật"}</b>
          </li>
          <li>
            <ShieldCheck size={15} aria-hidden /> Tiến độ xử lý <b>{cr?.file_count ? `${pct}% (${fmtNum(cr.files_finished)} / ${fmtNum(cr.file_count)})` : "Chưa có tệp"}</b>
          </li>
          <li>
            <Smartphone size={15} aria-hidden /> Số thiết bị thu giữ <b>{fmtNum(o.devices)}</b>
          </li>
          <li>
            <Database size={15} aria-hidden /> Tổng dữ liệu <b>{fmtBytes(o.bytes)} ({fmtNum(o.files)} tệp)</b>
          </li>
          <li>
            <UsersRound size={15} aria-hidden /> Đối tượng liên quan <b>{subj.data ? `${fmtNum(subs.length)}${suspects ? ` (nghi phạm: ${suspects})` : ""}` : "…"}</b>
          </li>
          <li>
            <Activity size={15} aria-hidden /> Sự kiện ghi nhận <b>{o.events === null ? "…" : fmtNum(o.events)}</b>
          </li>
          <li>
            <NotebookPen size={15} aria-hidden /> Ghi chú điều tra <b>{notes.data ? fmtNum(notes.data.notes.length) : "…"}</b>
          </li>
          {cr?.updated_at && (
            <li>
              <Clock size={15} aria-hidden /> Cập nhật gần nhất <b>{fmtTime(cr.updated_at)}</b>
            </li>
          )}
        </ul>
      </div>
    </Panel>
  );
}

/* ---------- Ô chỉ số ---------- */
export type Kpi = { key: string; label: string; value: number | null; icon: ReactNode; color: string; deleted?: number; onOpen: () => void };

export function KpiGrid({ items }: { items: Kpi[] }) {
  return (
    <ul className="fx-kpis" aria-label="Kho chứng cứ">
      {items.map((k) => (
        <li key={k.key}>
          <button
            type="button"
            className={`fx-kpi ${k.value === 0 ? "is-zero" : ""}`}
            onClick={k.onOpen}
            style={{ ["--kpi" as string]: k.color }}
            aria-label={`${k.label}: ${k.value === null ? "đang tải" : fmtNum(k.value)}${k.deleted ? `, ${fmtNum(k.deleted)} đã xoá` : ""}`}
          >
            <span className="fx-kpi-ico" aria-hidden>
              {k.icon}
            </span>
            <span className="fx-kpi-val">{k.value === null ? "…" : fmtNum(k.value)}</span>
            <span className="fx-kpi-lbl">
              {k.label}
              {k.deleted ? (
                <span className="fx-kpi-del" title={`${fmtNum(k.deleted)} bản ghi đã bị xoá trên thiết bị, khôi phục được`}>
                  <Trash2 size={10} aria-hidden /> {fmtNum(k.deleted)}
                </span>
              ) : null}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/* ---------- Điểm cần chú ý ---------- */
export type Alert = { key: string; tone: "red" | "yellow" | "blue" | "accent" | "gray"; icon: ReactNode; n: number; label: string; onOpen?: () => void };

export function AlertStrip({ items, okIcon }: { items: Alert[]; okIcon: ReactNode }) {
  const shown = items.filter((a) => a.n > 0);
  return (
    <div className="fx-alerts" aria-label="Điểm cần chú ý">
      {shown.length === 0 ? (
        <span className="fx-alert fx-alert--green">{okIcon} Không có điểm bất thường</span>
      ) : (
        shown.map((a) => (
          <button key={a.key} type="button" className={`fx-alert fx-alert--${a.tone}`} onClick={a.onOpen} disabled={!a.onOpen}>
            {a.icon}
            <b>{fmtNum(a.n)}</b> {a.label}
          </button>
        ))
      )}
    </div>
  );
}

/* ---------- AI: liên lạc nhiều nhất ---------- */
type Peer = { peer: string; names: string[] | null; messages: number; calls: number; emails: number; last_ts: string | null };

export function TopPeers() {
  const fx = useFx();
  const { data, err } = useCaseData<{ items: Peer[] }>("contacts?limit=10");
  const rows = (data?.items ?? []).filter((r) => r.messages + r.calls + r.emails > 0);
  const max = Math.max(1, ...rows.map((r) => r.messages + r.calls + r.emails));
  return (
    <Panel title="Đầu mối liên lạc chính" icon={<PhoneCall size={15} aria-hidden />} className="fx-area-who" actions={<More onClick={() => fx.go("contacts")} label="Mở danh bạ" />}>
      {!data && !err ? (
        <Skeleton n={4} />
      ) : !rows.length ? (
        <p className="setting-empty">Chưa có tin nhắn / cuộc gọi.</p>
      ) : (
        <ol className="fx-rank">
          {rows.map((r) => {
            const name = r.names?.[0];
            return (
              <li key={r.peer}>
                <button type="button" className="fx-rank-row" onClick={() => fx.go("contacts", { q: r.peer })} title={`${name ? `${name} · ` : ""}${r.peer}\nLần cuối: ${fmtTime(r.last_ts)}`}>
                  <span className="fx-rank-ava" aria-hidden>
                    {name ? name.trim().charAt(0).toUpperCase() : <Phone size={13} />}
                  </span>
                  <span className="fx-rank-main">
                    <span className="fx-rank-name">{name || <span className="mono">{r.peer}</span>}</span>
                    <span className="fx-rank-bar" aria-hidden>
                      <span style={{ width: `${(r.messages / max) * 100}%`, background: "var(--fx-k-message)" }} />
                      <span style={{ width: `${(r.calls / max) * 100}%`, background: "var(--fx-k-call)" }} />
                      <span style={{ width: `${(r.emails / max) * 100}%`, background: "var(--fx-c-email)" }} />
                    </span>
                  </span>
                  <span className="fx-rank-nums" title={`Tin nhắn ${fmtNum(r.messages)} · Cuộc gọi ${fmtNum(r.calls)} · Email ${fmtNum(r.emails)}`}>
                    <b>{fmtNum(r.messages + r.calls + r.emails)}</b>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}

/* ---------- AI: nhân vật xuất hiện nhiều ---------- */
type Person = { id: string; seq: number; label: string | null; face_count: number; image_count: number; cover_face_id: string | null };

export function TopPersons({ faces }: { faces: number | null }) {
  const fx = useFx();
  const { data, err } = useCaseData<{ persons: Person[] }>("persons?limit=15");
  return (
    <Panel title="Nhận diện khuôn mặt" icon={<ScanFace size={15} aria-hidden />} className="fx-area-faces" actions={<More onClick={() => fx.go("faces")} label="Mở Nhân vật" />}>
      {faces === 0 ? (
        <p className="fx-dim-line">
          <ScanFace size={15} aria-hidden /> Chưa có khuôn mặt — nhận diện có thể đang tắt
        </p>
      ) : !data && !err ? (
        <Skeleton n={2} />
      ) : !data?.persons.length ? (
        <p className="setting-empty">Chưa có nhóm khuôn mặt.</p>
      ) : (
        <ul className="fx-faces-top">
          {data.persons.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => fx.go("faces", { person: p.id })} title={`${personName(p)} — ${fmtNum(p.face_count)} lần, ${fmtNum(p.image_count)} ảnh`}>
                <Avatar p={p} big />
                <span className="fx-faces-name">{personName(p)}</span>
                <span className="fx-faces-n">
                  <ScanFace size={11} aria-hidden /> {fmtNum(p.face_count)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/* ---------- CÁI GÌ: thực thể nổi bật ---------- */
type Ent = { type: string; value: string; display: string; items: number; recorded: number };
export const ENT_ICON: Record<string, ReactNode> = Object.fromEntries(Object.entries(ENT_TYPE).map(([k, v]) => [k, <v.icon key={k} size={14} aria-hidden />]));

export function TopEntities() {
  const fx = useFx();
  const { data, err } = useCaseData<{ items: Ent[]; types: Record<string, string> }>("entities?limit=60");
  // Người dùng muốn xếp từ ít tới nhiều (theo số mục nhắc tới); nhiều thực thể thì khung tự cuộn.
  const items = useMemo(() => [...(data?.items ?? [])].sort((a, b) => a.items - b.items || a.display.localeCompare(b.display, "vi")), [data]);
  return (
    <Panel title="Thực thể trích xuất" icon={<Tags size={15} aria-hidden />} className="fx-area-ents" actions={<More onClick={() => fx.go("entities")} label="Mở Thực thể" />}>
      {!data && !err ? (
        <Skeleton n={3} />
      ) : !items.length ? (
        <p className="setting-empty">Chưa có thực thể.</p>
      ) : (
        <ul className="fx-ent-chips fx-ent-chips--scroll" aria-label={`${items.length} thực thể, xếp từ ít tới nhiều lần nhắc`}>
          {items.map((e) => {
            const ai = e.recorded === 0;
            return (
              <li key={`${e.type}:${e.value}`}>
                <button
                  type="button"
                  className={`fx-ent-chip ${ai ? "is-ai" : ""}`}
                  onClick={() => fx.go("entities", { type: e.type, value: e.value })}
                  title={`${data?.types[e.type] ?? e.type}${ai ? " · chỉ thấy trong chữ AI đọc — cần đối chiếu" : ""} · ${fmtNum(e.items)} mục`}
                >
                  {ENT_ICON[e.type] ?? <Sparkles size={14} aria-hidden />}
                  <span className="fx-ent-v">{e.display}</span>
                  <b>{fmtNum(e.items)}</b>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

/* ---------- KHI NÀO: nhịp hoạt động thứ × giờ ---------- */
const DOW = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];

export function Rhythm() {
  const fx = useFx();
  const { data, err } = useCaseData<{ cells: { d: number; h: number; n: number }[] }>("timeline?rhythm=1");
  const r = useMemo(() => {
    const g = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
    for (const c of data?.cells ?? []) if (c.d >= 1 && c.d <= 7 && c.h >= 0 && c.h < 24) g[c.d - 1][c.h] += c.n;
    const byH = Array.from({ length: 24 }, (_, h) => g.reduce((a, row) => a + row[h], 0));
    const byD = g.map((row) => row.reduce((a, n) => a + n, 0));
    const total = byD.reduce((a, n) => a + n, 0);
    const nightN = byH.slice(0, 5).reduce((a, n) => a + n, 0) + byH[23];
    return {
      grid: g,
      max: Math.max(1, ...g.flat()),
      peakH: byH.indexOf(Math.max(...byH)),
      peakD: byD.indexOf(Math.max(...byD)),
      night: total ? Math.round((nightN / total) * 100) : 0,
      total,
    };
  }, [data]);
  return (
    <Panel
      title="Nhịp hoạt động"
      icon={<Activity size={15} aria-hidden />}
      className="fx-area-rhythm"
      actions={
        <InfoTip label="Cách đọc nhịp hoạt động">
          Mỗi ô = số sự kiện ghi nhận (ảnh, tin nhắn, cuộc gọi, web, email) theo thứ × giờ trong ngày, giờ Việt Nam. Ô càng sáng càng nhiều. “Ban đêm” = 23h–5h.
        </InfoTip>
      }
    >
      {!data && !err ? (
        <Skeleton n={3} />
      ) : !r.total ? (
        <p className="setting-empty">Chưa có sự kiện mang mốc thời gian.</p>
      ) : (
        <>
          <p className="fx-stats fx-rhythm-stats">
            <span title="Giờ hoạt động nhiều nhất">
              <b>{r.peakH}h</b> cao điểm
            </span>
            <span title="Thứ hoạt động nhiều nhất">
              <b>{DOW[r.peakD]}</b> nhiều nhất
            </span>
            <span title="Tỉ lệ sự kiện từ 23h đến 5h" className={r.night >= 20 ? "fx-text-yellow" : undefined}>
              <b>{r.night}%</b> ban đêm
            </span>
          </p>
          <div className="fx-heat" role="img" aria-label={`Nhịp hoạt động: cao điểm ${r.peakH} giờ, nhiều nhất ${DOW[r.peakD]}, ${r.night}% ban đêm`}>
            {r.grid.map((row, d) => (
              <div key={d} className="fx-heat-row">
                <span className="fx-heat-d">{DOW[d]}</span>
                {row.map((n, h) => (
                  <span
                    key={h}
                    className={`fx-heat-cell ${n ? "" : "is-empty"}`}
                    style={n ? { opacity: 0.2 + 0.8 * Math.sqrt(n / r.max) } : undefined}
                    title={`${DOW[d]} ${h}h–${h + 1}h: ${fmtNum(n)} sự kiện`}
                    onClick={() => fx.go("timeline")}
                  />
                ))}
              </div>
            ))}
            <div className="fx-heat-row fx-heat-x" aria-hidden>
              <span className="fx-heat-d" />
              {Array.from({ length: 24 }, (_, h) => (
                <span key={h}>{h % 6 === 0 ? h : ""}</span>
              ))}
            </div>
          </div>
        </>
      )}
    </Panel>
  );
}

/* ---------- Thiết bị / nguồn: logo hãng, rê chuột xem chi tiết ---------- */
const DEV_ICON: Record<string, typeof Smartphone> = { android: Smartphone, ios: Smartphone, windows: Laptop, macos: Laptop, linux: Laptop, hdd_ssd: HardDrive, usb_sdcard: Usb };
type Src = { id: string; code: string; name: string; device_type: string; status: string; received_at: string; files: number };
type Integ = { mismatched: number } | null | undefined;

/** Logo co theo khung bao thật: logo chữ (Samsung, Lenovo…) rộng tối đa size×2.2, logo biểu tượng cao = size. */
export function BrandMark({ brand, type, size }: { brand: Brand | null; type: string; size: number }) {
  if (brand) {
    const [, , w, h] = brand.box.split(" ").map(Number);
    const r = w / h;
    const H = Math.min(size, (size * 2.2) / r);
    return (
      <svg viewBox={brand.box} width={Math.round(H * r)} height={Math.round(H)} fill="currentColor" role="img" aria-label={brand.title}>
        <path d={brand.path} />
      </svg>
    );
  }
  const Icon = DEV_ICON[type] ?? Database;
  return <Icon size={size} aria-hidden />;
}

function SealIcon({ i, size = 14 }: { i: Integ; size?: number }) {
  return !i ? (
    <span className="fx-dev-seal is-none" aria-label="Chưa đối chiếu SHA-256">
      <ShieldQuestion size={size} aria-hidden />
    </span>
  ) : i.mismatched ? (
    <span className="fx-dev-seal is-bad" aria-label={`${fmtNum(i.mismatched)} tệp lệch SHA-256`}>
      <ShieldAlert size={size} aria-hidden />
    </span>
  ) : (
    <span className="fx-dev-seal is-ok" aria-label="Khớp SHA-256">
      <ShieldCheck size={size} aria-hidden />
    </span>
  );
}

export function DeviceGrid({ sources }: { sources: Src[] }) {
  const fx = useFx();
  const [hover, setHover] = useState<{ id: string; top: number; left: number; up: boolean } | null>(null);
  useEffect(() => {
    if (!hover) return;
    const hide = () => setHover(null);
    window.addEventListener("scroll", hide, true);
    return () => window.removeEventListener("scroll", hide, true);
  }, [hover]);
  const show = (id: string, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const W = 300;
    const up = r.bottom + 240 > window.innerHeight;
    setHover({ id, up, top: up ? r.top - 8 : r.bottom + 8, left: Math.max(8, Math.min(window.innerWidth - W - 8, r.left + r.width / 2 - W / 2)) });
  };
  const full = (id: string) => fx.sources.find((y) => y.id === id);
  const cur = hover ? sources.find((x) => x.id === hover.id) : null;
  const curFull = cur ? full(cur.id) : undefined;
  const curInfo = (curFull?.device_info ?? {}) as Record<string, unknown>;
  const curBrand = cur ? detectBrand(cur.name, String(curInfo.model ?? "")) : null;
  return (
    <>
      <ul className="fx-devs" aria-label="Thiết bị / nguồn dữ liệu">
        {sources.map((x) => {
          const f = full(x.id);
          const brand = detectBrand(x.name, String(f?.device_info?.model ?? ""));
          const TypeIcon = DEV_ICON[x.device_type] ?? Database;
          return (
            <li key={x.id}>
              <button
                type="button"
                className={`fx-dev ${brand ? "has-brand" : ""} ${hover?.id === x.id ? "is-hover" : ""}`}
                style={brand ? { ["--brand" as string]: brandInk(brand.hex) } : undefined}
                onClick={() => fx.go("sources", { open: x.id })}
                onMouseEnter={(e) => show(x.id, e.currentTarget)}
                onMouseLeave={() => setHover(null)}
                onFocus={(e) => show(x.id, e.currentTarget)}
                onBlur={() => setHover(null)}
                aria-label={`${x.name} — ${deviceLabel(x.device_type)}, ${fmtNum(x.files)} tệp, ${!f?.device_info?.integrity ? "chưa đối chiếu SHA-256" : f.device_info.integrity.mismatched ? "có tệp lệch SHA-256" : "khớp SHA-256"}`}
              >
                <span className="fx-dev-top">
                  {brand ? <TypeIcon size={13} aria-hidden /> : <span />}
                  <SealIcon i={f?.device_info?.integrity} />
                </span>
                <span className="fx-dev-logo">
                  <BrandMark brand={brand} type={x.device_type} size={brand ? 34 : 28} />
                </span>
                <span className="fx-dev-code mono">{x.code}</span>
                <span className="fx-dev-name" title={x.name}>
                  {x.name}
                </span>
                <span className="fx-dev-files">
                  <Files size={11} aria-hidden /> {fmtNum(x.files)}
                </span>
                {x.status !== "ready" && <span className={`fx-dev-dot fx-dev-dot--${x.status}`} aria-hidden />}
              </button>
            </li>
          );
        })}
      </ul>
      {hover && cur && (
        <div className={`fx-info-pop fx-dev-card ${hover.up ? "is-up" : ""}`} role="tooltip" style={{ top: hover.top, left: hover.left }}>
          <div className="fx-dev-card-head">
            <span className="fx-dev-card-logo" style={curBrand ? { ["--brand" as string]: brandInk(curBrand.hex) } : undefined}>
              <BrandMark brand={curBrand} type={cur.device_type} size={22} />
            </span>
            <span>
              <b>{cur.name}</b>
              <span className="fx-muted">
                {curBrand ? `${curBrand.title} · ` : ""}
                {deviceLabel(cur.device_type)}
              </span>
            </span>
          </div>
          <dl className="fx-dev-card-dl">
            {curInfo.model ? (
              <>
                <dt>
                  <Smartphone size={12} aria-hidden /> Model
                </dt>
                <dd>{String(curInfo.model)}</dd>
              </>
            ) : null}
            {curInfo.serial ? (
              <>
                <dt>
                  <Fingerprint size={12} aria-hidden /> Serial/IMEI
                </dt>
                <dd className="mono">{String(curInfo.serial)}</dd>
              </>
            ) : null}
            <dt>
              <Hash size={12} aria-hidden /> Mã nguồn
            </dt>
            <dd className="mono">{cur.code}</dd>
            <dt>
              <Files size={12} aria-hidden /> Tệp
            </dt>
            <dd>{fmtNum(cur.files)}</dd>
            <dt>
              <CalendarCheck size={12} aria-hidden /> Tiếp nhận
            </dt>
            <dd>{fmtTime(cur.received_at)}</dd>
            <dt>
              <ShieldCheck size={12} aria-hidden /> Toàn vẹn
            </dt>
            <dd>
              {(() => {
                const i = curFull?.device_info?.integrity;
                return !i ? "Chưa đối chiếu SHA-256" : i.mismatched ? `${fmtNum(i.mismatched)} tệp lệch SHA-256` : "Khớp SHA-256";
              })()}
            </dd>
          </dl>
          {cur.status !== "ready" && <StatusBadge status={cur.status} kind="source" />}
        </div>
      )}
    </>
  );
}

function More({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button type="button" className="fx-ibtn fx-ibtn--sm" onClick={onClick} aria-label={label} title={label}>
      <ChevronRight size={15} aria-hidden />
    </button>
  );
}

function Skeleton({ n }: { n: number }) {
  return (
    <div className="fx-skel" aria-hidden>
      {Array.from({ length: n }, (_, i) => (
        <span key={i} />
      ))}
    </div>
  );
}


/* ---------- Cảm biến & sức khoẻ theo thời gian (12/2026) ---------- */
type SensItem = { ts: string; label: string; value: string };
const SENS_ICON: Record<string, typeof Activity> = { "Số bước chân": Activity, "Số bước": Activity };
const sensIconFor = (label: string) => SENS_ICON[label] ?? null;
export function SensorTimelineCard() {
  const fx = useFx();
  const { data, err } = useCaseData<{ items: { device: string; items: SensItem[] }[]; devices: string[] }>("sensors");
  const devices = useMemo(() => data?.items ?? [], [data]);
  if (!data && !err) return null;
  return (
    <Panel title="Cảm biến & sức khoẻ" icon={<HeartPulse size={15} aria-hidden />} className="fx-area-ents_small" actions={data && data.items.length > 0 ? <span className="fx-badge">{fmtNum(data.items.reduce((a, d) => a + d.items.length, 0))}</span> : null}>
      {devices.length === 0 ? (
        <p className="setting-empty">Chưa có chỉ số cảm biến nào (sao chép từ file _records/suc_khoe, sensors, …).</p>
      ) : (
        <ul className="fx-sens">
          {devices.map((d) => <SensorRow key={d.device} device={d.device} items={d.items} />)}
        </ul>
      )}
    </Panel>
  );
}

function SensorRow({ device, items }: { device: string; items: SensItem[] }) {
  const [open, setOpen] = useState(false);
  const first = items[0];
  return (
    <li>
      <button type="button" className="fx-sens-sum" aria-expanded={open} onClick={() => setOpen(!open)} title={`${device}: ${items.length} chỉ số`}>
        <span>{device}</span>
        <span>{first ? `${first.label}: ${first.value}` : ""}</span>
        <b>{fmtNum(items.length)}</b>
        <Chevron aria-expanded={open} />
      </button>
      {open && (
        <ul className="fx-sens-list">
          {items.map((it, i) => (
            <li key={i}>
              <span className="fx-sens-ts">{it.ts}</span>
              <span className="fx-sens-label">{it.label}</span>
              <span className="fx-sens-val">{it.value}</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function Chevron({ "aria-expanded": open }: { "aria-expanded": boolean }) {
  return <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ transform: open ? "rotate(180deg)" : "none" }}><path d="m6 9 6 6 6-6" /></svg>;
}
