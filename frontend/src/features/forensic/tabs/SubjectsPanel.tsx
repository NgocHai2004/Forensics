"use client";

import { useEffect, useState } from "react";
import { Smartphone, UsersRound } from "lucide-react";
import { api } from "../api";
import { useFx } from "../context";
import { Panel } from "../ui";
import "./subjects.css";

type Ident = { type: string; value: string; display: string | null };
type Subject = {
  id: string;
  label: string;
  kind: string;
  note: string | null;
  role: string | null;
  id_no: string | null;
  dob: string | null;
  phone: string | null;
  identifiers: Ident[];
};

/** Vai trò theo Mobile Forensic (SubjectReq.role). */
const ROLE: Record<string, { label: string; tone: string }> = {
  suspect: { label: "Bị can", tone: "red" },
  related: { label: "Liên quan", tone: "yellow" },
  victim: { label: "Nạn nhân", tone: "violet" },
  other: { label: "Khác", tone: "gray" },
};

/** Đối tượng của hồ sơ: nhân thân + thiết bị gắn với từng người (nhập trên Mobile Forensic, đồng bộ sang). */
export function SubjectsPanel() {
  const fx = useFx();
  const [items, setItems] = useState<Subject[] | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api<{ items: Subject[] }>(`/cases/${fx.caseId}/subjects`)
      .then((r) => alive && setItems(r.items))
      .catch((e: Error) => alive && setErr(e.message));
    return () => {
      alive = false;
    };
  }, [fx.caseId]);

  const v = (x: string | null) => x || "—";
  return (
    <Panel
      title="Đối tượng"
      icon={<UsersRound size={15} aria-hidden />}
      className="fx-area-subj"
      actions={<span className="fx-badge">{items ? items.length : "…"}</span>}
    >
      {err ? (
        <p className="setting-hint fx-text-red">{err}</p>
      ) : !items ? (
        <p className="setting-hint">Đang tải…</p>
      ) : items.length === 0 ? (
        <p className="setting-empty">Chưa có đối tượng. Thêm đối tượng trên Mobile Forensic rồi đồng bộ, hoặc ghép từ danh bạ/khuôn mặt.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table className="fx-table fx-table--compact fx-subj-t" aria-label="Đối tượng">
            <thead>
              <tr>
                <th>Họ tên</th>
                <th>Vai trò</th>
                <th>CCCD / hộ chiếu</th>
                <th>Ngày sinh</th>
                <th>Số điện thoại</th>
                <th>Thiết bị</th>
              </tr>
            </thead>
            <tbody>
              {items.map((s) => {
                const role = s.role ? (ROLE[s.role] ?? { label: s.role, tone: "gray" }) : null;
                const devs = s.identifiers.filter((i) => i.type === "source");
                return (
                  <tr key={s.id}>
                    <td>
                      <b>{s.label}</b>
                      {s.note && <span className="fx-disk-sub">{s.note}</span>}
                    </td>
                    <td>{role ? <span className={`fx-subj-role is-${role.tone}`}>{role.label}</span> : "—"}</td>
                    <td className="mono">{v(s.id_no)}</td>
                    <td>{v(s.dob)}</td>
                    <td className="mono">{v(s.phone)}</td>
                    <td>
                      {devs.length === 0
                        ? "—"
                        : devs.map((d) => (
                            <button key={d.value} type="button" className="fx-subj-dev" onClick={() => fx.go("sources", { open: d.value })}>
                              <Smartphone size={12} aria-hidden /> {d.display ?? d.value}
                            </button>
                          ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
