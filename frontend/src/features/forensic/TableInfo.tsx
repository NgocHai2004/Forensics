"use client";

import { useEffect, useState } from "react";
import { api } from "./api";
import { useFx } from "./context";
import { Box, Ledger } from "./ui";
import { PARSER_NOTE } from "./tabs/CommsTabs";

type Tbl = { name: string; type?: string; columns: string[]; count: number; rows: (string | number | null)[][]; error?: string };
type Res = {
  kind: string | null;
  tables: Tbl[];
  snapshotRows?: number;
  truncated?: boolean;
  note?: string;
  structured: { content: { format: string; adapters?: { name: string; label: string; count: number; note?: string }[]; warnings?: string[]; emails?: number; attachments?: number }; model: string } | null;
  counts: { kind: string; n: number }[];
};
const KIND_TAB: Record<string, [string, string]> = {
  message: ["messages", "tin nhắn"], call: ["calls", "cuộc gọi"], contact: ["contacts", "mục danh bạ"], web_visit: ["web-history", "lượt truy cập web"],
  web_download: ["web-history", "lượt tải xuống"], email: ["emails", "email"],
};

/** Xem dữ liệu có cấu trúc DẠNG BẢNG (chỉ đọc): SQLite (ảnh chụp do worker tạo), CSV, JSON; kèm kết quả trích bản ghi. */
export function TableInfo({ fileId }: { fileId: string }) {
  const fx = useFx();
  const [d, setD] = useState<Res | null>(null);
  const [t, setT] = useState(0);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const r = await api<Res>(`/files/${fileId}/table`);
        if (alive) setD(r);
      } catch {
        if (alive) setD(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [fileId]);
  if (!d) return null;
  const tbl = d.tables[t];
  const s = d.structured?.content;
  return (
    <div className="fx-imginfo">
      {d.counts.length > 0 && (
        <Box title="Bản ghi đã trích">
          <Ledger
            label="Bản ghi đã trích từ tệp"
            rows={d.counts.map((c) => ({
              key: c.kind,
              label: (KIND_TAB[c.kind]?.[1] ?? c.kind).replace(/^./, (m) => m.toUpperCase()),
              value: c.n,
              onOpen: KIND_TAB[c.kind] ? () => fx.go(KIND_TAB[c.kind][0], {}) : undefined,
            }))}
          />
          {s?.adapters?.length ? <p className="fx-muted">Bộ đọc: {s.adapters.map((a) => `${a.label} (${a.count}${a.note ? ` — ${a.note}` : ""})`).join("; ")}</p> : null}
          <p className="fx-muted">{s?.format === "sqlite" ? PARSER_NOTE : "Đọc bằng mailparser; nội dung thư là dữ liệu của hồ sơ."}</p>
        </Box>
      )}
      {s?.format === "sqlite" && !s.adapters?.length && (
        <p className="fx-muted">CSDL không khớp cấu trúc ứng dụng nào đã hỗ trợ — chỉ xem dạng bảng, chưa trích bản ghi.</p>
      )}
      {d.note && <p className="fx-muted">{d.note}</p>}
      {d.tables.length > 0 && (
        <>
          <div className="fx-section-head fx-sec">
            <h4 className="fx-h4">Dữ liệu dạng bảng (chỉ đọc)</h4>
            {d.tables.length > 1 && (
              <select className="setting-input" aria-label="Chọn bảng" value={t} onChange={(e) => setT(Number(e.target.value))}>
                {d.tables.map((x, i) => (
                  <option key={x.name} value={i}>
                    {x.name} ({x.count.toLocaleString("vi-VN")})
                  </option>
                ))}
              </select>
            )}
          </div>
          {tbl && (
            <>
              <p className="fx-muted">
                {tbl.name}: {tbl.count.toLocaleString("vi-VN")} dòng{tbl.count > tbl.rows.length ? ` — hiện ${tbl.rows.length} dòng đầu` : ""}
                {d.truncated ? " · tệp lớn, chỉ đọc 4MB đầu" : ""}
              </p>
              {tbl.error ? (
                <p className="fx-text-yellow">Không đọc được bảng: {tbl.error}</p>
              ) : (
                <div className="fx-table-wrap fx-grid-wrap">
                  <table className="fx-table fx-grid">
                    <thead>
                      <tr>
                        {tbl.columns.map((c) => (
                          <th key={c}>{c}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {tbl.rows.map((r, i) => (
                        <tr key={i}>
                          {r.map((v, k) => (
                            <td key={k} title={v === null ? "NULL" : String(v)}>
                              {v === null ? <span className="fx-muted">NULL</span> : String(v)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
