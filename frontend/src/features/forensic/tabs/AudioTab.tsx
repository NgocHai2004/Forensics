"use client";

import { useCallback, useEffect, useState } from "react";
import { AudioLines, Search, Sparkles } from "lucide-react";
import { api, fmtBytes } from "../api";
import { useFx } from "../context";
import { CAT_COLOR, ErrorBox, IconBtn, ListFoot, PageHead, Scope, StatusBadge } from "../ui";
import { LANG_LABEL } from "../MediaInfo";
import { fmtClock } from "@/lib/forensic/audioutil";

type Item = {
  id: string;
  name: string;
  path: string;
  size_bytes: string;
  status: string;
  transcript: { duration: number; language: string | null; segments: number } | null;
  summary: string | null;
};
type Res = { items: Item[]; langs: { lang: string; n: number }[]; nextCursor: string | null };

export function AudioTab() {
  const fx = useFx();
  const [items, setItems] = useState<Item[]>([]);
  const [langs, setLangs] = useState<{ lang: string; n: number }[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [lang, setLang] = useState("");
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const qs = useCallback(
    (cur?: string | null) => {
      const u = new URLSearchParams({ limit: "100" });
      if (fx.sourceFilter) u.set("sourceId", fx.sourceFilter);
      if (lang) u.set("lang", lang);
      if (name.trim()) u.set("q", name.trim());
      if (cur) u.set("cursor", cur);
      return u.toString();
    },
    [fx.sourceFilter, lang, name]
  );
  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const r = await api<Res>(`/cases/${fx.caseId}/audio?${qs()}`);
        if (!alive) return;
        setItems(r.items);
        setLangs(r.langs);
        setCursor(r.nextCursor);
        setErr(null);
      } catch (e) {
        if (alive) setErr((e as Error).message);
      } finally {
        if (alive) setLoading(false);
      }
    }, 200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [fx.caseId, qs]);

  const more = async () => {
    if (!cursor) return;
    const r = await api<Res>(`/cases/${fx.caseId}/audio?${qs(cursor)}`);
    setItems((x) => [...x, ...r.items]);
    setCursor(r.nextCursor);
  };

  return (
    <div className="fx-page">
      <PageHead info={<Scope summary="Phiên âm tự động theo đoạn có mốc thời gian + AI tóm tắt · chưa phân biệt người nói — cần nghe lại để xác minh" />}
        title="Âm thanh"
        count={loading ? null : items.length}
        unit="tệp"
        more={Boolean(cursor)}
        actions={
          <IconBtn icon={<Search size={15} aria-hidden />} label="Tìm trong lời nói" onClick={() => fx.go("search")} />
        }
      />
      <div className="fx-filters">
        <input className="setting-input" placeholder="Lọc theo tên / đường dẫn…" aria-label="Lọc âm thanh theo tên" value={name} onChange={(e) => setName(e.target.value)} />
        <select className="setting-input" aria-label="Ngôn ngữ" value={lang} onChange={(e) => setLang(e.target.value)}>
          <option value="">Mọi ngôn ngữ</option>
          {langs.map((l) => (
            <option key={l.lang} value={l.lang}>
              {LANG_LABEL[l.lang] ?? l.lang} ({l.n})
            </option>
          ))}
        </select>
      </div>
      <ErrorBox error={err} />
      <section className="fx-panel fx-panel--flush fx-panel--bare" aria-label="Danh sách âm thanh">
        <div className="fx-table-wrap">
          <table className="fx-table">
            <thead>
              <tr>
                <th>Tệp · tóm tắt (AI)</th>
                <th className="num">Thời lượng</th>
                <th>Ngôn ngữ</th>
                <th className="num fx-col-opt">Dung lượng</th>
                <th className="fx-col-opt">Trạng thái</th>
              </tr>
            </thead>
            <tbody>
              {items.map((d) => {
                const sum = d.summary ?? (d.transcript && !d.transcript.segments ? null : undefined);
                return (
                  <tr
                    key={d.id}
                    className={`is-clickable ${fx.selection?.id === d.id ? "is-selected" : ""}`}
                    tabIndex={0}
                    onClick={() => fx.select({ kind: "file", id: d.id })}
                    onKeyDown={(e) => e.key === "Enter" && fx.select({ kind: "file", id: d.id })}
                  >
                    <td className="fx-col-grow">
                      <div className="fx-file-name">
                        <AudioLines size={15} className="fx-file-ico" style={{ color: CAT_COLOR.audio }} aria-hidden />
                        <div className="fx-cell-main">
                          <span title={d.path}>{d.name}</span>
                          {sum ? (
                            <span className="fx-muted fx-ai-line" title={sum}>
                              <Sparkles size={11} className="fx-ai-ico" aria-label="Tóm tắt do AI" /> {sum}
                            </span>
                          ) : (
                            <span className="fx-muted">
                              {sum === null ? "Không nhận ra lời nói" : d.transcript ? "Đang chờ AI tóm tắt" : "Chưa phiên âm"}
                            </span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="num mono">{d.transcript ? fmtClock(d.transcript.duration) : "—"}</td>
                    <td className="fx-nowrap">{d.transcript?.language ? LANG_LABEL[d.transcript.language] ?? d.transcript.language : "—"}</td>
                    <td className="num fx-col-opt">{fmtBytes(d.size_bytes)}</td>
                    <td className="fx-col-opt">
                      <StatusBadge status={d.status} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {loading && <p className="setting-hint fx-pad-x">Đang tải…</p>}
          {!loading && !items.length && <p className="setting-empty fx-pad-x">Hồ sơ chưa có tệp âm thanh phù hợp.</p>}
        </div>
        <ListFoot shown={items.length} unit="tệp" onMore={cursor ? more : null} />
      </section>
    </div>
  );
}
