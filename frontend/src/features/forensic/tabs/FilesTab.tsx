"use client";

/**
 * Tệp tin — trình quản lý tệp kiểu Finder / Explorer cho cán bộ: cây thư mục bên trái (tải dần từng cấp), thanh địa chỉ có
 * thể bấm, lọc loại bằng biểu tượng, xem dạng bảng (sắp xếp theo cột) hoặc lưới ảnh thu nhỏ, đánh dấu nhanh bằng ngôi sao.
 * Bàn phím: ↑ ↓ chọn, Enter mở, Backspace lên thư mục trên. Lọc (tìm / loại / trạng thái / trùng) chạy trên toàn hồ sơ.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Copy,
  CopyCheck,
  Database,
  FileArchive,
  FileAudio,
  FileImage,
  FileText,
  FileType,
  FileVideo,
  Files,
  Folder,
  FolderArchive,
  FolderOpen,
  HardDrive,
  LayoutGrid,
  List,
  Mail,
  Search,
  Star,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import { api, CATEGORY_LABEL, FILE_STATUS, fmtBytes, fmtNum, type FileRow } from "../api";
import { useFx } from "../context";
import { CAT_COLOR, ErrorBox, IconBtn, ListFoot, StatusBadge } from "../ui";
import { detectBrand } from "../brands";
import { BrandMark } from "./OverviewCards";
import "./files.css";

type Dir = { name: string; count: number };
type Page = { dirs: Dir[]; files: FileRow[]; nextCursor: string | null };
type SortKey = "name" | "type" | "size" | "status";

const CATS: { k: string; icon: LucideIcon }[] = [
  { k: "image", icon: FileImage },
  { k: "video", icon: FileVideo },
  { k: "audio", icon: FileAudio },
  { k: "document", icon: FileText },
  { k: "archive", icon: FileArchive },
  { k: "database", icon: Database },
  { k: "email", icon: Mail },
  { k: "text", icon: FileType },
  { k: "other", icon: Files },
];
const CAT_ICON: Record<string, LucideIcon> = Object.fromEntries(CATS.map((c) => [c.k, c.icon]));
const catColor = (c: string | null) => CAT_COLOR[c ?? "unknown"] ?? CAT_COLOR.other;
const dirLabel = (n: string) => (n.endsWith("!") ? n.slice(0, -1) : n);
const join = (a: string, b: string) => (a ? `${a}/${b}` : b);
const VIEW_KEY = "cds:fx:files-view";

export function FilesTab() {
  const fx = useFx();
  const [dir, setDir] = useState("");
  const [q, setQ] = useState(() => fx.param("q") ?? "");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState(() => fx.param("status") ?? "");
  const [dupOnly, setDupOnly] = useState(false);
  const bookmarkedOnly = fx.param("bookmarked") === "1";
  const [page, setPage] = useState<Page>({ dirs: [], files: [], nextCursor: null });
  const [marked, setMarked] = useState<Set<string>>(new Set());
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [sort, setSort] = useState<{ k: SortKey; desc: boolean }>({ k: "name", desc: false });
  const [view, setView] = useState<"list" | "grid">(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === "grid" ? "grid" : "list";
    } catch {
      return "list";
    }
  });
  const [copied, setCopied] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  const flat = Boolean(q.trim() || category || status || dupOnly);
  const buildQs = useCallback(
    (cur?: string | null) => {
      const u = new URLSearchParams();
      if (!flat) u.set("dir", dir);
      if (q.trim()) u.set("q", q.trim());
      if (category) u.set("category", category);
      if (status) u.set("status", status);
      if (dupOnly) u.set("dupOnly", "1");
      if (fx.sourceFilter) u.set("sourceId", fx.sourceFilter);
      if (cur) u.set("cursor", cur);
      u.set("limit", "200");
      return u.toString();
    },
    [flat, dir, q, category, status, dupOnly, fx.sourceFilter]
  );

  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const [r, b] = await Promise.all([
          api<Page>(`/cases/${fx.caseId}/files?${buildQs()}`),
          api<{ bookmarks: { target_id: string }[] }>(`/cases/${fx.caseId}/bookmarks?targetKind=file`),
        ]);
        if (!alive) return;
        setPage(r);
        setMarked(new Set(b.bookmarks.map((x) => x.target_id)));
        setErr(null);
      } catch (e) {
        if (alive) setErr((e as Error).message);
      } finally {
        if (alive) setLoading(false);
      }
    }, 200); // chờ người dùng gõ xong
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [fx.caseId, buildQs]);

  const more = async () => {
    if (!page.nextCursor) return;
    const r = await api<Page>(`/cases/${fx.caseId}/files?${buildQs(page.nextCursor)}`);
    setPage((p) => ({ dirs: p.dirs, files: [...p.files, ...r.files], nextCursor: r.nextCursor }));
  };

  const flip = (id: string, on: boolean) =>
    setMarked((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  const toggleStar = async (f: FileRow) => {
    const was = marked.has(f.id);
    flip(f.id, !was);
    try {
      if (was) await api(`/cases/${fx.caseId}/bookmarks?targetKind=file&targetId=${f.id}`, { method: "DELETE" });
      else await api(`/cases/${fx.caseId}/bookmarks`, { method: "POST", json: { targetKind: "file", targetId: f.id } });
    } catch (e) {
      setErr((e as Error).message);
      flip(f.id, was);
    }
  };

  const crumbs = dir ? dir.split("/") : [];
  const files = useMemo(() => {
    const list = bookmarkedOnly ? page.files.filter((f) => marked.has(f.id)) : page.files;
    const key: Record<SortKey, (f: FileRow) => string | number> = {
      name: (f) => f.name.toLowerCase(),
      type: (f) => `${f.category ?? "~"}.${f.ext}`,
      size: (f) => Number(f.size_bytes) || 0,
      status: (f) => f.status,
    };
    const k = key[sort.k];
    return [...list].sort((a, b) => {
      const x = k(a);
      const y = k(b);
      const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "vi", { numeric: true });
      return sort.desc ? -c : c;
    });
  }, [page.files, bookmarkedOnly, marked, sort]);
  const dirs = flat ? [] : page.dirs;
  const totalBytes = files.reduce((a, f) => a + (Number(f.size_bytes) || 0), 0);
  const openDir = (path: string) => {
    setDir(path);
    bodyRef.current?.scrollTo({ top: 0 });
  };
  const up = () => openDir(crumbs.slice(0, -1).join("/"));
  const clear = () => {
    setQ("");
    setCategory("");
    setStatus("");
    setDupOnly(false);
    if (bookmarkedOnly) fx.go("files", { bookmarked: null });
  };
  const setViewKeep = (v: "list" | "grid") => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* bỏ qua */
    }
  };
  const copyPath = async () => {
    try {
      await navigator.clipboard.writeText(dir || "/");
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      /* trình duyệt chặn clipboard */
    }
  };
  const sortBy = (k: SortKey) => setSort((s) => ({ k, desc: s.k === k ? !s.desc : k === "size" }));

  // ↑ ↓ (← → ở lưới) chọn, Enter mở, Backspace lên thư mục trên.
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (t.tagName === "INPUT" || t.tagName === "SELECT") return;
    if (e.key === "Backspace" && !flat && dir) {
      e.preventDefault();
      up();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
    if (view === "list" && (e.key === "ArrowLeft" || e.key === "ArrowRight")) return;
    const all = [...(bodyRef.current?.querySelectorAll<HTMLElement>("[data-item]") ?? [])];
    if (!all.length) return;
    e.preventDefault();
    const i = all.indexOf(document.activeElement as HTMLElement);
    const fwd = e.key === "ArrowDown" || e.key === "ArrowRight";
    const n = Math.max(0, Math.min(all.length - 1, i < 0 ? 0 : i + (fwd ? 1 : -1)));
    all[n].focus();
    all[n].scrollIntoView({ block: "nearest" });
  };

  const filterCount = [q.trim(), category, status, dupOnly, bookmarkedOnly].filter(Boolean).length;
  const empty = !loading && !dirs.length && !files.length;
  const openParent = (p: string) => {
    setQ("");
    setCategory("");
    setStatus("");
    setDupOnly(false);
    openDir(p);
  };

  return (
    <div className="fx-page fx-fm-page">
      <div className="fx-fm-head">
        <h2 className="fx-h2">Tệp tin</h2>
        <label className="fx-fm-search">
          <Search size={15} aria-hidden />
          <input placeholder="Tìm tên, đường dẫn, đuôi tệp…" aria-label="Tìm tệp" value={q} onChange={(e) => setQ(e.target.value)} />
          {q && (
            <button type="button" className="fx-fm-x" aria-label="Xoá tìm" onClick={() => setQ("")}>
              <X size={13} aria-hidden />
            </button>
          )}
        </label>
      </div>

      <div className="fx-fm-bar">
        <div className="fx-fm-cats" role="group" aria-label="Lọc theo loại tệp">
          <button type="button" className={`fx-fm-cat ${!category ? "is-on" : ""}`} aria-pressed={!category} onClick={() => setCategory("")} title="Mọi loại">
            <Files size={15} aria-hidden />
            <span className="fx-fm-cat-l">Tất cả</span>
          </button>
          {CATS.map((c) => (
            <button
              key={c.k}
              type="button"
              className={`fx-fm-cat ${category === c.k ? "is-on" : ""}`}
              aria-pressed={category === c.k}
              aria-label={CATEGORY_LABEL[c.k] ?? c.k}
              title={CATEGORY_LABEL[c.k] ?? c.k}
              onClick={() => setCategory(category === c.k ? "" : c.k)}
              style={{ ["--k" as string]: catColor(c.k) }}
            >
              <c.icon size={15} aria-hidden />
              <span className="fx-fm-cat-l">{CATEGORY_LABEL[c.k] ?? c.k}</span>
            </button>
          ))}
        </div>
        <div className="fx-fm-tools">
          <select className={`fx-fm-select ${status ? "is-on" : ""}`} aria-label="Trạng thái xử lý" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Mọi trạng thái</option>
            {Object.entries(FILE_STATUS).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
          <IconBtn size="sm" icon={<CopyCheck size={14} aria-hidden />} label={dupOnly ? "Đang chỉ hiện tệp trùng (cùng SHA-256)" : "Chỉ hiện tệp trùng (cùng SHA-256)"} pressed={dupOnly} onClick={() => setDupOnly(!dupOnly)} />
          <IconBtn
            size="sm"
            icon={<Star size={14} aria-hidden fill={bookmarkedOnly ? "currentColor" : "none"} />}
            label={bookmarkedOnly ? "Đang chỉ hiện tệp đã đánh dấu" : "Chỉ hiện tệp đã đánh dấu"}
            pressed={bookmarkedOnly}
            onClick={() => fx.go("files", { bookmarked: bookmarkedOnly ? null : "1" })}
          />
          <span className="fx-fm-sep" aria-hidden />
          <span className="fx-igroup" role="group" aria-label="Kiểu xem">
            <IconBtn size="sm" icon={<List size={14} aria-hidden />} label="Xem dạng bảng" pressed={view === "list"} onClick={() => setViewKeep("list")} />
            <IconBtn size="sm" icon={<LayoutGrid size={14} aria-hidden />} label="Xem dạng lưới" pressed={view === "grid"} onClick={() => setViewKeep("grid")} />
          </span>
        </div>
      </div>

      <ErrorBox error={err} />
      <div className="fx-fm-cq">
        <div className="fx-fm">
          <FolderTree dir={dir} onOpen={openParent} disabled={flat} />

          <section className="fx-fm-main fx-files" aria-label="Danh sách tệp">
            <header className="fx-fm-addr">
              {flat ? (
                <span className="fx-fm-scope">
                  <Search size={14} aria-hidden /> Kết quả lọc trên toàn hồ sơ
                  <button type="button" className="fx-fm-clear" onClick={clear}>
                    <X size={12} aria-hidden /> Bỏ {filterCount > 1 ? `${filterCount} bộ lọc` : "lọc"}
                  </button>
                </span>
              ) : (
                <>
                  <IconBtn size="sm" icon={<ArrowUp size={14} aria-hidden />} label="Lên thư mục trên (Backspace)" disabled={!dir} onClick={up} />
                  <nav className="fx-crumbs fx-fm-crumbs" aria-label="Đường dẫn thư mục">
                    <button type="button" className="fx-crumb" onClick={() => openDir("")} aria-current={!dir ? "page" : undefined}>
                      <HardDrive size={13} aria-hidden /> Hồ sơ
                    </button>
                    {crumbs.map((c, i) => (
                      <span key={i} className="fx-crumb-seg">
                        <ChevronRight size={13} aria-hidden className="fx-crumb-sep" />
                        <button type="button" className="fx-crumb" onClick={() => openDir(crumbs.slice(0, i + 1).join("/"))} aria-current={i === crumbs.length - 1 ? "page" : undefined}>
                          {dirLabel(c)}
                        </button>
                      </span>
                    ))}
                  </nav>
                  {dir && <IconBtn size="sm" icon={copied ? <CopyCheck size={14} aria-hidden /> : <Copy size={14} aria-hidden />} label={copied ? "Đã chép đường dẫn" : "Chép đường dẫn"} onClick={copyPath} />}
                </>
              )}
            </header>

            <div className={`fx-fm-body ${loading ? "is-loading" : ""}`} ref={bodyRef} onKeyDown={onKey}>
              {view === "list" ? (
                <table className="fx-table fx-fm-table">
                  <thead>
                    <tr>
                      <SortTh k="name" label="Tên" sort={sort} onSort={sortBy} className="fx-col-grow" />
                      <SortTh k="type" label="Loại" sort={sort} onSort={sortBy} className="fx-col-opt" />
                      <SortTh k="size" label="Dung lượng" sort={sort} onSort={sortBy} className="num" />
                      <SortTh k="status" label="Trạng thái" sort={sort} onSort={sortBy} className="fx-fm-col-st" />
                      <th className="fx-fm-col-star" aria-label="Đánh dấu" />
                    </tr>
                  </thead>
                  <tbody>
                    {dirs.map((d) => (
                      <DirRow key={`d-${d.name}`} d={d} root={!dir} onOpen={() => openDir(join(dir, d.name))} />
                    ))}
                    {files.map((f) => (
                      <FileRowView key={f.id} f={f} flat={flat} star={marked.has(f.id)} onStar={() => void toggleStar(f)} onDir={openParent} />
                    ))}
                  </tbody>
                </table>
              ) : (
                <ul className="fx-fm-grid">
                  {dirs.map((d) => (
                    <li key={`d-${d.name}`}>
                      <button type="button" data-item className="fx-fm-tile is-dir" onClick={() => openDir(join(dir, d.name))} title={dirLabel(d.name)}>
                        <span className="fx-fm-tile-art">
                          <DirIcon name={d.name} root={!dir} size={34} />
                        </span>
                        <span className="fx-fm-tile-name">{dirLabel(d.name)}</span>
                        <span className="fx-fm-tile-sub">{fmtNum(d.count)} tệp</span>
                      </button>
                    </li>
                  ))}
                  {files.map((f) => (
                    <li key={f.id}>
                      <FileTile f={f} star={marked.has(f.id)} onStar={() => void toggleStar(f)} />
                    </li>
                  ))}
                </ul>
              )}
              {empty && (
                <div className="fx-fm-empty">
                  <FolderOpen size={28} aria-hidden />
                  <p>{flat ? "Không có tệp khớp bộ lọc." : "Thư mục trống."}</p>
                  {flat && (
                    <button type="button" className="setting-btn fx-btn-sm" onClick={clear}>
                      Bỏ lọc
                    </button>
                  )}
                </div>
              )}
              {loading && !files.length && !dirs.length && (
                <div className="fx-skel fx-fm-skel" aria-hidden>
                  {Array.from({ length: 6 }, (_, i) => (
                    <span key={i} />
                  ))}
                </div>
              )}
            </div>
            <footer className="fx-fm-foot">
              <span className="fx-fm-stat">
                {dirs.length > 0 && (
                  <span>
                    <Folder size={13} aria-hidden /> {fmtNum(dirs.length)} thư mục
                  </span>
                )}
                <span>
                  <Files size={13} aria-hidden /> {fmtNum(files.length)}
                  {page.nextCursor ? "+" : ""} tệp
                </span>
                {files.length > 0 && <span className="fx-muted">{fmtBytes(String(totalBytes))}</span>}
              </span>
              <span className="fx-fm-keys" aria-hidden>
                <kbd>↑</kbd>
                <kbd>↓</kbd> chọn · <kbd>Enter</kbd> mở · <kbd>⌫</kbd> lên trên
              </span>
              {page.nextCursor && <ListFoot shown={files.length} unit="tệp" onMore={more} />}
            </footer>
          </section>
        </div>
      </div>
    </div>
  );
}

function SortTh({ k, label, sort, onSort, className }: { k: SortKey; label: string; sort: { k: SortKey; desc: boolean }; onSort: (k: SortKey) => void; className?: string }) {
  const on = sort.k === k;
  return (
    <th className={className} aria-sort={on ? (sort.desc ? "descending" : "ascending") : "none"}>
      <button type="button" className={`fx-fm-sort ${on ? "is-on" : ""}`} onClick={() => onSort(k)}>
        {label}
        {on ? sort.desc ? <ArrowDown size={12} aria-hidden /> : <ArrowUp size={12} aria-hidden /> : null}
      </button>
    </th>
  );
}

/** Thư mục gốc = thiết bị (logo hãng nếu nhận ra), gói nén đã giải = biểu tượng nén. */
function DirIcon({ name, root, size }: { name: string; root: boolean; size: number }) {
  if (root) {
    const brand = detectBrand(name.replace(/[_-]+/g, " "), "");
    if (brand)
      return (
        <span className="fx-fm-brand">
          <BrandMark brand={brand} type="other" size={Math.round(size * 0.8)} />
        </span>
      );
    return <HardDrive size={size} className="fx-fm-ico-dir" aria-hidden />;
  }
  const Icon = name.endsWith("!") ? FolderArchive : Folder;
  return <Icon size={size} className="fx-fm-ico-dir" aria-hidden />;
}

function DirRow({ d, root, onOpen }: { d: Dir; root: boolean; onOpen: () => void }) {
  return (
    <tr data-item className="is-clickable fx-fm-dir" tabIndex={0} onClick={onOpen} onKeyDown={(e) => e.key === "Enter" && onOpen()}>
      <td className="fx-col-grow">
        <div className="fx-fm-name">
          <span className="fx-fm-ico is-dir">
            <DirIcon name={d.name} root={root} size={18} />
          </span>
          <span className="fx-fm-name-t" title={dirLabel(d.name)}>
            {dirLabel(d.name)}
          </span>
        </div>
      </td>
      <td className="fx-col-opt fx-muted fx-nowrap">{d.name.endsWith("!") ? "Gói nén đã giải" : root ? "Thiết bị / nguồn" : "Thư mục"}</td>
      <td className="num fx-muted fx-nowrap">{fmtNum(d.count)} tệp</td>
      <td className="fx-fm-col-st" />
      <td className="fx-fm-col-star">
        <ChevronRight size={14} className="fx-fm-go" aria-hidden />
      </td>
    </tr>
  );
}

function FileRowView({ f, flat, star, onStar, onDir }: { f: FileRow; flat: boolean; star: boolean; onStar: () => void; onDir: (p: string) => void }) {
  const fx = useFx();
  const Icon = CAT_ICON[f.category ?? ""] ?? FileType;
  const sel = fx.selection?.id === f.id;
  const open = () => fx.select({ kind: "file", id: f.id });
  const parent = f.path.split("/").slice(0, -1).join("/");
  return (
    <tr data-item className={`is-clickable ${sel ? "is-selected" : ""}`} tabIndex={0} aria-selected={sel} onClick={open} onKeyDown={(e) => e.key === "Enter" && open()}>
      <td className="fx-col-grow">
        <div className="fx-fm-name">
          <span className="fx-fm-ico" style={{ ["--k" as string]: catColor(f.category) }}>
            <Icon size={17} aria-hidden />
          </span>
          <span className="fx-fm-name-main">
            <span className="fx-fm-name-row">
              <span className="fx-fm-name-t" title={f.path}>
                {f.name}
              </span>
              {f.is_deleted && (
                <span className="fx-fm-tag is-del" title="Tệp đã bị xoá trên thiết bị, được khôi phục">
                  <Trash2 size={10} aria-hidden /> đã xoá
                </span>
              )}
              {f.dup_count > 0 && (
                <span className="fx-fm-tag is-dup" title={`${f.dup_count + 1} bản cùng SHA-256 trong hồ sơ`}>
                  <CopyCheck size={10} aria-hidden />×{f.dup_count + 1}
                </span>
              )}
            </span>
            {flat && parent && (
              <button
                type="button"
                className="fx-fm-path"
                title={`Mở thư mục ${parent}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onDir(parent);
                }}
              >
                <Folder size={11} aria-hidden /> {parent}
              </button>
            )}
          </span>
        </div>
      </td>
      <td className="fx-col-opt fx-nowrap fx-muted">
        {CATEGORY_LABEL[f.category ?? "unknown"] ?? f.category}
        {f.ext ? <span className="fx-fm-ext">.{f.ext}</span> : null}
      </td>
      <td className="num fx-nowrap">{fmtBytes(f.size_bytes)}</td>
      <td className="fx-nowrap fx-fm-col-st">
        <StatusBadge status={f.status} />
        {f.warnings.length > 0 && (
          <span className="fx-warn-ico" title={f.warnings.join("\n")} aria-label={`${f.warnings.length} cảnh báo`}>
            <AlertTriangle size={13} aria-hidden />
          </span>
        )}
      </td>
      <td className="fx-fm-col-star">
        <StarBtn on={star} onClick={onStar} />
      </td>
    </tr>
  );
}

function StarBtn({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className={`fx-fm-star ${on ? "is-on" : ""}`}
      aria-pressed={on}
      aria-label={on ? "Bỏ đánh dấu" : "Đánh dấu quan trọng"}
      title={on ? "Bỏ đánh dấu" : "Đánh dấu quan trọng"}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <Star size={14} aria-hidden fill={on ? "currentColor" : "none"} />
    </button>
  );
}

function FileTile({ f, star, onStar }: { f: FileRow; star: boolean; onStar: () => void }) {
  const fx = useFx();
  const Icon = CAT_ICON[f.category ?? ""] ?? FileType;
  const [broken, setBroken] = useState(false);
  const thumb = (f.category === "image" || f.category === "video") && !broken;
  return (
    <div className={`fx-fm-tile ${fx.selection?.id === f.id ? "is-selected" : ""}`}>
      <button type="button" data-item className="fx-fm-tile-hit" onClick={() => fx.select({ kind: "file", id: f.id })} title={`${f.name}\n${fmtBytes(f.size_bytes)}`}>
        <span className="fx-fm-tile-art" style={{ ["--k" as string]: catColor(f.category) }}>
          {thumb ? (
            // eslint-disable-next-line @next/next/no-img-element -- ảnh thu nhỏ dẫn xuất, tải lười
            <img src={`/api/cds/forensic/files/${f.id}/media?thumb=1`} alt="" loading="lazy" onError={() => setBroken(true)} />
          ) : (
            <span className="fx-fm-tile-ico">
              <Icon size={30} aria-hidden />
              {f.ext && <span className="fx-fm-tile-ext">{f.ext.slice(0, 5)}</span>}
            </span>
          )}
          {f.category === "video" && thumb && (
            <span className="fx-fm-tile-badge">
              <FileVideo size={11} aria-hidden />
            </span>
          )}
        </span>
        <span className="fx-fm-tile-name">{f.name}</span>
        <span className="fx-fm-tile-sub">
          {fmtBytes(f.size_bytes)}
          {f.status !== "done" && <span className={`fx-fm-dot is-${FILE_STATUS[f.status]?.tone ?? "gray"}`} title={FILE_STATUS[f.status]?.label ?? f.status} />}
          {f.is_deleted && <Trash2 size={11} aria-label="Đã xoá trên thiết bị" className="fx-fm-del" />}
          {f.dup_count > 0 && <span className="fx-fm-tag is-dup">×{f.dup_count + 1}</span>}
        </span>
      </button>
      <StarBtn on={star} onClick={onStar} />
    </div>
  );
}

/** Cây thư mục: tải từng cấp khi mở; tự mở các cấp cha của thư mục đang xem. */
function FolderTree({ dir, onOpen, disabled }: { dir: string; onOpen: (p: string) => void; disabled: boolean }) {
  const fx = useFx();
  const scope = `${fx.caseId}|${fx.sourceFilter ?? ""}`;
  const [tree, setTree] = useState<{ scope: string; kids: Record<string, Dir[]> }>({ scope, kids: {} });
  const kids = tree.scope === scope ? tree.kids : {};
  const [open, setOpen] = useState<Set<string>>(new Set());
  const asked = useRef(new Set<string>());

  const load = useCallback(
    async (p: string) => {
      const key = `${scope}#${p}`;
      if (asked.current.has(key)) return;
      asked.current.add(key);
      let list: Dir[] = [];
      try {
        const u = new URLSearchParams({ dir: p, limit: "1" });
        if (fx.sourceFilter) u.set("sourceId", fx.sourceFilter);
        list = (await api<Page>(`/cases/${fx.caseId}/files?${u}`)).dirs;
      } catch {
        /* lỗi tải nhánh → coi như rỗng */
      }
      setTree((t) => (t.scope === scope ? { scope, kids: { ...t.kids, [p]: list } } : { scope, kids: { [p]: list } }));
    },
    [scope, fx.caseId, fx.sourceFilter]
  );

  // Mở sẵn các cấp cha của thư mục đang xem (và gốc).
  const parts = dir ? dir.split("/") : [];
  const chain = ["", ...parts.map((_, i) => parts.slice(0, i + 1).join("/"))];
  useEffect(() => {
    for (const p of chain) void load(p);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chain dựng từ dir
  }, [dir, load]);
  const isOpen = (p: string) => open.has(p) || chain.includes(p);

  const toggle = (p: string) => {
    setOpen((o) => {
      const n = new Set(o);
      if (n.has(p)) n.delete(p);
      else n.add(p);
      return n;
    });
    void load(p);
  };

  const render = (p: string, depth: number): ReactNode => {
    const list = kids[p];
    if (!list)
      return (
        <li className="fx-fm-tree-wait" style={{ paddingLeft: 26 + depth * 14 }}>
          …
        </li>
      );
    return list.map((d) => {
      const path = join(p, d.name);
      const opened = isOpen(path);
      const leaf = kids[path] !== undefined && kids[path].length === 0;
      const cur = !disabled && dir === path;
      return (
        <li key={path} role="treeitem" aria-expanded={leaf ? undefined : opened} aria-selected={cur}>
          <div className={`fx-fm-tree-row ${cur ? "is-on" : ""}`} style={{ paddingLeft: 4 + depth * 14 }}>
            <button type="button" className={`fx-fm-tree-tw ${opened ? "is-open" : ""} ${leaf ? "is-leaf" : ""}`} tabIndex={-1} aria-label={opened ? "Thu gọn" : "Mở rộng"} onClick={() => toggle(path)}>
              <ChevronRight size={13} aria-hidden />
            </button>
            <button type="button" className="fx-fm-tree-lbl" onClick={() => onOpen(path)} title={`${dirLabel(d.name)} · ${fmtNum(d.count)} tệp`}>
              <DirIcon name={d.name} root={depth === 0} size={14} />
              <span className="fx-fm-tree-name">{dirLabel(d.name)}</span>
              <span className="fx-fm-tree-n">{fmtNum(d.count)}</span>
            </button>
          </div>
          {opened && !leaf && <ul role="group">{render(path, depth + 1)}</ul>}
        </li>
      );
    });
  };

  return (
    <nav className={`fx-fm-tree ${disabled ? "is-off" : ""}`} aria-label="Cây thư mục">
      <button type="button" className={`fx-fm-tree-root ${!disabled && !dir ? "is-on" : ""}`} onClick={() => onOpen("")}>
        <HardDrive size={14} aria-hidden /> Toàn bộ hồ sơ
      </button>
      <ul role="tree">{render("", 0)}</ul>
    </nav>
  );
}
