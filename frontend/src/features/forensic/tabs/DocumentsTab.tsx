"use client";

/**
 * Tab Tài liệu — bàn đọc hồ sơ văn bản: lọc tức thì theo định dạng / loại văn bản (AI) / đặc điểm,
 * mỗi dòng cho thấy ngay tài liệu nói gì (tóm tắt AI), có ai, có SĐT/email; ↑↓ duyệt, khung phải mở bản xem.
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  AlertTriangle,
  ArrowDownWideNarrow,
  AtSign,
  Building2,
  FileText,
  Files,
  Phone,
  RotateCcw,
  Search,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { api, fmtBytes, fmtNum } from "../api";
import { useFx } from "../context";
import { ErrorBox, IconBtn, ListFoot, Marked, Scope } from "../ui";
import "./documents.css";

type Summary = { tom_tat?: string; loai_van_ban?: string; nguoi?: string[]; to_chuc?: string[]; dia_danh?: string[] };
type Item = {
  id: string;
  name: string;
  path: string;
  ext: string;
  size_bytes: string;
  status: string;
  text_info: { pages: number; chars: number; scanned: boolean; phones?: string[]; emails?: string[] } | null;
  summary: Summary | null;
};
type Totals = { total: number; pages: number; phones: number; emails: number; people: number; nosum: number; issue: number };
type Res = {
  items: Item[];
  types: { type: string; n: number }[];
  facets: { formats: { fmt: string; n: number }[]; totals: Totals };
  nextCursor: string | null;
};

const FMT: Record<string, { label: string; tag: string }> = {
  pdf: { label: "PDF", tag: "PDF" },
  word: { label: "Văn bản Word", tag: "DOC" },
  sheet: { label: "Bảng tính", tag: "XLS" },
  slide: { label: "Trình chiếu", tag: "PPT" },
  text: { label: "Văn bản thuần", tag: "TXT" },
};
const fmtOf = (ext: string) =>
  ext === "pdf"
    ? "pdf"
    : ["doc", "docx", "odt", "rtf"].includes(ext)
      ? "word"
      : ["xls", "xlsx", "xlsm", "csv", "tsv", "ods"].includes(ext)
        ? "sheet"
        : ["ppt", "pptx", "odp"].includes(ext)
          ? "slide"
          : "text";

const FLAGS = [
  { key: "phones", label: "Có SĐT", icon: Phone },
  { key: "emails", label: "Có email", icon: AtSign },
  { key: "people", label: "Có người / tổ chức", icon: Users },
  { key: "nosum", label: "Chưa tóm tắt AI", icon: Sparkles },
  { key: "issue", label: "Cần chú ý", icon: AlertTriangle },
] as const;

const SORTS = [
  { key: "path", label: "Theo đường dẫn" },
  { key: "name", label: "Theo tên A→Z" },
  { key: "pages", label: "Nhiều trang nhất" },
  { key: "chars", label: "Nhiều chữ nhất" },
  { key: "size", label: "Dung lượng lớn nhất" },
];

export function DocumentsTab() {
  const fx = useFx();
  const [items, setItems] = useState<Item[]>([]);
  const [types, setTypes] = useState<Res["types"]>([]);
  const [facets, setFacets] = useState<Res["facets"] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [kw, setKw] = useState("");
  const [docType, setDocType] = useState("");
  const [fmt, setFmt] = useState("");
  const [flag, setFlag] = useState("");
  const [sort, setSort] = useState("path");
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const listRef = useRef<HTMLDivElement>(null);

  const qs = useCallback(
    (cur?: string | null) => {
      const u = new URLSearchParams({ limit: "100", sort });
      if (fx.sourceFilter) u.set("sourceId", fx.sourceFilter);
      if (kw.trim()) u.set("q", kw.trim());
      if (docType) u.set("docType", docType);
      if (fmt) u.set("fmt", fmt);
      if (flag) u.set("flag", flag);
      if (cur) u.set("cursor", cur);
      return u.toString();
    },
    [fx.sourceFilter, kw, docType, fmt, flag, sort]
  );

  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const r = await api<Res>(`/cases/${fx.caseId}/documents?${qs()}`);
        if (!alive) return;
        setItems(r.items);
        setTypes(r.types);
        setFacets(r.facets);
        setCursor(r.nextCursor);
        setErr(null);
      } catch (e) {
        if (alive) setErr((e as Error).message);
      } finally {
        if (alive) setLoading(false);
      }
    }, 220);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [fx.caseId, qs]);

  const more = async () => {
    if (!cursor) return;
    const r = await api<Res>(`/cases/${fx.caseId}/documents?${qs(cursor)}`);
    setItems((x) => [...x, ...r.items]);
    setCursor(r.nextCursor);
  };

  const filtered = Boolean(kw.trim() || docType || fmt || flag);
  const reset = () => {
    setKw("");
    setDocType("");
    setFmt("");
    setFlag("");
  };
  const tot = facets?.totals;
  const terms = kw.trim() ? [kw.trim()] : [];

  // ↑↓ chuyển dòng và mở luôn ở khung chi tiết.
  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>(".fx-dx-row") ?? []);
    if (!rows.length) return;
    e.preventDefault();
    const i = rows.findIndex((r) => r === document.activeElement);
    const n = e.key === "ArrowDown" ? Math.min(rows.length - 1, i + 1) : Math.max(0, i - 1);
    rows[n].focus();
    rows[n].click();
  };

  return (
    <div className="fx-page fx-dx">
      <header className="fx-dx-head">
        <div className="fx-dx-title">
          <h2 className="fx-h2">Tài liệu</h2>
          <Scope summary="PDF có lớp chữ, Word / Excel / PowerPoint (đọc theo trang qua bản PDF chuyển đổi), văn bản thuần. Bản scan không lớp chữ được đánh dấu “Cần chú ý” — chưa OCR.">
            Tóm tắt, loại văn bản, người / tổ chức do AI đọc — luôn mở bản gốc để đối chiếu trước khi đưa vào báo cáo.
          </Scope>
        </div>
        <div className="fx-dx-tools">
          <label className="fx-dx-search">
            <Search size={15} aria-hidden />
            <input
              value={kw}
              onChange={(e) => setKw(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setKw("");
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  listRef.current?.querySelector<HTMLButtonElement>(".fx-dx-row")?.focus();
                }
              }}
              placeholder="Lọc theo tên, đường dẫn hoặc nội dung tóm tắt…"
              aria-label="Lọc tài liệu"
            />
            {kw && (
              <button type="button" className="fx-dx-clear" onClick={() => setKw("")} aria-label="Xoá từ khoá">
                <X size={13} aria-hidden />
              </button>
            )}
          </label>
          <label className="fx-dx-sort" title="Sắp xếp">
            <ArrowDownWideNarrow size={14} aria-hidden />
            <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sắp xếp tài liệu">
              {SORTS.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <IconBtn icon={<FileText size={15} aria-hidden />} label="Tìm trong toàn văn (tab Tìm kiếm)" onClick={() => fx.go("search")} />
        </div>
      </header>

      {/* Sổ kê: mỗi con số là một bộ lọc */}
      <div className="fx-dx-ledger" role="toolbar" aria-label="Lọc theo đặc điểm">
        <button type="button" className={`fx-dx-stat fx-dx-stat--all ${!flag ? "is-on" : ""}`} onClick={() => setFlag("")} aria-pressed={!flag}>
          <Files size={15} aria-hidden />
          <span className="fx-dx-stat-v">{tot ? fmtNum(tot.total) : "—"}</span>
          <span className="fx-dx-stat-l">tài liệu{tot && tot.pages ? ` · ${fmtNum(tot.pages)} trang` : ""}</span>
        </button>
        {FLAGS.map((f) => {
          const n = tot ? Number(tot[f.key as keyof Totals] ?? 0) : null;
          const on = flag === f.key;
          return (
            <button
              key={f.key}
              type="button"
              className={`fx-dx-stat fx-dx-stat--${f.key} ${on ? "is-on" : ""}`}
              onClick={() => setFlag(on ? "" : f.key)}
              aria-pressed={on}
              disabled={!on && n === 0}
              title={f.key === "issue" ? "Lỗi đọc, đọc có cảnh báo hoặc bản scan chưa OCR" : `Chỉ hiện tài liệu ${f.label.toLowerCase()}`}
            >
              <f.icon size={14} aria-hidden />
              <span className="fx-dx-stat-v">{n === null ? "—" : fmtNum(n)}</span>
              <span className="fx-dx-stat-l">{f.label}</span>
            </button>
          );
        })}
      </div>

      <div className="fx-dx-body">
        <aside className="fx-dx-facets" aria-label="Bộ lọc">
          <section>
            <h3 className="fx-dx-fh">Định dạng</h3>
            <ul>
              {(facets?.formats ?? []).map((f) => (
                <li key={f.fmt}>
                  <button type="button" className={`fx-dx-facet ${fmt === f.fmt ? "is-on" : ""}`} onClick={() => setFmt(fmt === f.fmt ? "" : f.fmt)} aria-pressed={fmt === f.fmt}>
                    <i className={`fx-dx-chip fx-dx-fmt--${f.fmt}`}>{FMT[f.fmt]?.tag ?? f.fmt}</i>
                    <span>{FMT[f.fmt]?.label ?? f.fmt}</span>
                    <b>{fmtNum(f.n)}</b>
                  </button>
                </li>
              ))}
              {!facets && <li className="fx-dx-fskel" aria-hidden />}
            </ul>
          </section>
          <section>
            <h3 className="fx-dx-fh">
              Loại văn bản <span className="fx-dx-ai">AI</span>
            </h3>
            <ul>
              {types.map((t) => (
                <li key={t.type}>
                  <button
                    type="button"
                    className={`fx-dx-facet fx-dx-facet--ai ${docType === t.type ? "is-on" : ""}`}
                    onClick={() => setDocType(docType === t.type ? "" : t.type)}
                    aria-pressed={docType === t.type}
                  >
                    <i className="fx-dx-dot" aria-hidden />
                    <span className="fx-dx-cap">{t.type}</span>
                    <b>{fmtNum(t.n)}</b>
                  </button>
                </li>
              ))}
              {facets && !types.length && <li className="fx-dx-fnone">Chưa có tài liệu được AI phân loại.</li>}
            </ul>
          </section>
          {filtered && (
            <button type="button" className="fx-dx-reset" onClick={reset}>
              <RotateCcw size={13} aria-hidden /> Bỏ mọi bộ lọc
            </button>
          )}
        </aside>

        <section className="fx-dx-main" aria-label="Danh sách tài liệu">
          <ErrorBox error={err} />
          <div className="fx-dx-sum">
            <span>
              {loading && !items.length ? (
                "Đang tải…"
              ) : (
                <>
                  <b>{fmtNum(items.length)}</b>
                  {cursor ? "+" : ""} tài liệu{filtered ? " khớp bộ lọc" : ""}
                </>
              )}
            </span>
            <span className="fx-dx-keys" aria-hidden>
              <kbd>↑</kbd>
              <kbd>↓</kbd> duyệt · khung phải mở bản xem
            </span>
          </div>
          <div className={`fx-dx-list ${loading && items.length ? "is-stale" : ""}`} ref={listRef} onKeyDown={onListKey}>
            {loading && !items.length
              ? Array.from({ length: 6 }, (_, i) => <span key={i} className="fx-dx-skel" aria-hidden />)
              : items.map((d) => <Row key={d.id} d={d} terms={terms} selected={fx.selection?.id === d.id} onOpen={() => fx.select({ kind: "file", id: d.id })} />)}
            {!loading && !items.length && !err && (
              <div className="fx-dx-empty">
                <FileText size={28} aria-hidden />
                <p>{filtered ? "Không có tài liệu khớp bộ lọc." : "Hồ sơ chưa có tài liệu."}</p>
                {filtered && (
                  <button type="button" className="setting-btn fx-btn-sm" onClick={reset}>
                    <RotateCcw size={13} aria-hidden /> Bỏ mọi bộ lọc
                  </button>
                )}
              </div>
            )}
          </div>
          <ListFoot shown={items.length} unit="tài liệu" onMore={cursor ? more : null} />
        </section>
      </div>
    </div>
  );
}

function Row({ d, terms, selected, onOpen }: { d: Item; terms: string[]; selected: boolean; onOpen: () => void }) {
  const f = fmtOf(d.ext);
  const s = d.summary;
  const t = d.text_info;
  const nPeople = s?.nguoi?.length ?? 0;
  const who = [...(s?.nguoi ?? []), ...(s?.to_chuc ?? [])];
  const phones = t?.phones ?? [];
  const emails = t?.emails ?? [];
  const dir = d.path.endsWith(d.name) ? d.path.slice(0, d.path.length - d.name.length).replace(/\/$/, "") : d.path;
  const bad = d.status === "error" || d.status === "warning";
  return (
    <button type="button" className={`fx-dx-row ${selected ? "is-selected" : ""}`} onClick={onOpen} aria-current={selected || undefined}>
      <span className={`fx-dx-file fx-dx-fmt--${f}`} aria-hidden>
        <FileText size={17} />
        <i>{(/^[a-z]{2,4}$/.test(d.ext) ? d.ext : FMT[f].tag).toUpperCase()}</i>
      </span>
      <span className="fx-dx-mid">
        <span className="fx-dx-name-row">
          <span className="fx-dx-name" title={d.name}>
            <Marked text={d.name} terms={terms} />
          </span>
          {s?.loai_van_ban && <span className="fx-dx-type">{s.loai_van_ban}</span>}
        </span>
        {dir && (
          <span className="fx-dx-path" title={d.path}>
            {dir}
          </span>
        )}
        {s?.tom_tat ? (
          <span className="fx-dx-ai-sum">
            <Sparkles size={12} aria-label="Tóm tắt do AI" />
            <span>
              <Marked text={s.tom_tat} terms={terms} />
            </span>
          </span>
        ) : t?.scanned ? (
          <span className="fx-dx-warn">
            <AlertTriangle size={12} aria-hidden /> Bản scan không có lớp chữ — chưa OCR
          </span>
        ) : bad ? (
          <span className="fx-dx-warn">
            <AlertTriangle size={12} aria-hidden /> {d.status === "error" ? "Không đọc được tài liệu" : "Đọc có cảnh báo"}
          </span>
        ) : (
          <span className="fx-dx-none">{t ? "Chưa có tóm tắt AI" : "Chưa trích chữ"}</span>
        )}
        {(who.length > 0 || phones.length > 0 || emails.length > 0) && (
          <span className="fx-dx-ents">
            {who.slice(0, 4).map((x, i) => (
              <span key={i} className="fx-dx-ent" title={i < nPeople ? "Người (AI nhận ra)" : "Tổ chức (AI nhận ra)"}>
                {i < nPeople ? <Users size={11} aria-hidden /> : <Building2 size={11} aria-hidden />}
                {x}
              </span>
            ))}
            {who.length > 4 && <span className="fx-dx-ent fx-dx-ent--more">+{who.length - 4}</span>}
            {phones.length > 0 && (
              <span className="fx-dx-ent fx-dx-ent--raw" title={phones.join(", ")}>
                <Phone size={11} aria-hidden /> {phones.length} SĐT
              </span>
            )}
            {emails.length > 0 && (
              <span className="fx-dx-ent fx-dx-ent--raw" title={emails.join(", ")}>
                <AtSign size={11} aria-hidden /> {emails.length} email
              </span>
            )}
          </span>
        )}
      </span>
      <span className="fx-dx-meta">
        <span>{t ? `${fmtNum(t.pages)} trang` : "—"}</span>
        <span>{fmtBytes(d.size_bytes)}</span>
        {t && t.chars > 0 && <span className="fx-dx-meta-sub">{fmtNum(t.chars)} ký tự</span>}
      </span>
    </button>
  );
}
