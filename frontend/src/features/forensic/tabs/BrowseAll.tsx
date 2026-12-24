"use client";

/**
 * Duyệt toàn bộ tệp của hồ sơ khi chưa gõ từ khoá (tab Tìm kiếm) + lưới ảnh / trình xem dùng chung với kết quả tìm.
 *  - "Tất cả": chia MỤC riêng theo loại (Hình ảnh, Video, Tài liệu, Âm thanh…), mỗi mục xem trước + "Xem tất cả".
 *  - Hình ảnh / Video: lưới kiểu thư viện ảnh điện thoại — ô vuông khít, mới nhất trước, chia theo NGÀY CHỤP
 *    (EXIF; không có thì ngày nạp). Bấm 1 ô → trình xem toàn màn hình (← → chuyển, Esc đóng) + khung thông tin.
 *  - Loại khác: bảng tệp.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useBack } from "../../../back";
import {
  AudioLines,
  Archive,
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  FileQuestion,
  FileText,
  Film,
  Image as ImageIcon,
  Mail,
  PanelRightOpen,
  Play,
  ScanSearch,
  Type,
  X,
  type LucideIcon,
} from "lucide-react";
import { api, CATEGORY_LABEL, fmtBytes, fmtNum, fmtTime, type FileRow } from "../api";
import { useFx } from "../context";
import { CAT_COLOR, StatusBadge } from "../ui";
import { fmtClock } from "@/lib/forensic/audioutil";
import { useL } from "../../../components/chuan";

const CAT_EN: Record<string, string> = { image: "Images", video: "Video", document: "Documents", audio: "Audio", email: "Email", text: "Text", archive: "Archives", database: "Databases", other: "Other", unknown: "Unclassified" };
const useCat = () => {
  const { vi } = useL();
  return (c: string) => (vi ? CATEGORY_LABEL[c] : CAT_EN[c]) ?? c;
};

/** Một ảnh / video trong lưới + trình xem (từ bảng tệp hoặc từ kết quả tìm). */
export type MediaLite = {
  id: string;
  /** Chế độ "Tất cả dự án": vụ án chứa tệp (mở chi tiết trong đúng vụ án). */
  case_id?: string;
  name: string;
  path: string;
  category: string | null;
  source_id: string;
  mime?: string | null;
  size_bytes?: string | null;
  sha256?: string | null;
  created_at?: string | null;
  taken_at?: string | null;
  is_deleted?: boolean | null;
  /** Video: mốc giây khớp kết quả tìm → mở trình xem tua tới đó. */
  start?: number;
  /** Đoạn chữ khớp (mô tả AI, chữ trong ảnh…) hiện ở khung thông tin. */
  note?: string;
  /** Nhãn góc ô (VD: "87%" độ giống khi tìm bằng hình ảnh). */
  badge?: string;
};

/** Sự kiện toàn cục: trình xem bấm "Tìm ảnh giống" → tab Tìm kiếm chạy tìm bằng hình ảnh theo ảnh đó. */
export const SEARCH_SIMILAR_EVENT = "fx:search-similar";
export type SearchSimilarDetail = { fileId: string; name: string };

/** Thứ tự mục ở "Tất cả". */
const CAT_ORDER = ["image", "video", "document", "audio", "email", "text", "archive", "database", "other", "unknown"];
const CAT_ICON: Record<string, LucideIcon> = {
  image: ImageIcon,
  video: Film,
  document: FileText,
  audio: AudioLines,
  email: Mail,
  text: Type,
  archive: Archive,
  database: Database,
  other: FileQuestion,
  unknown: FileQuestion,
};
/** Loại có nút lọc trên thanh tìm kiếm → "Xem tất cả" bật đúng nút đó. */
const TOOLBAR_CATS = new Set(["image", "video", "document", "audio", "email"]);
const KHUNG_CHINH = new Set(["image", "video", "document", "audio", "text", "archive", "database", "other"]);
const PREVIEW_VISUAL = 60; // đủ 2 hàng đầy ở màn rộng, phần dư CSS cắt theo hàng
const PREVIEW_ROWS = 8;
const PAGE_VISUAL = 150;
const PAGE_ROWS = 120;

const isVisual = (c: string | null | undefined) => c === "image" || c === "video";
const thumbUrl = (id: string) => `/api/cds/forensic/files/${id}/media?thumb=1`;
const contentUrl = (id: string) => `/api/cds/forensic/files/${id}/content`;

type Page = { files: FileRow[]; next: string | null };

export function BrowseAll({ kind, personId, onKind, onError, onCounts, children }: { kind: string | null; personId?: string | null; onKind: (k: string) => void; onError: (e: string | null) => void; onCounts?: (c: Record<string, number>) => void; children?: ReactNode }) {
  const fx = useFx();
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  // Loại không có nút trên thanh lọc (Tệp nén, CSDL…) — mở rộng tại chỗ.
  const [only, setOnly] = useState<string | null>(null);
  const { L } = useL();
  const focus = kind ?? only;
  useBack(only ? () => setOnly(null) : null);

  useEffect(() => {
    let alive = true;
    const u = new URLSearchParams({ counts: "1" });
    if (fx.sourceFilter) u.set("sourceId", fx.sourceFilter);
    if (personId) u.set("personId", personId);
    api<{ counts: { category: string; n: number }[] }>(fx.caseId ? `/cases/${fx.caseId}/files?${u}` : `/browse?${u}`)
      .then((r) => {
        if (!alive) return;
        const c = Object.fromEntries(r.counts.map((x) => [x.category, x.n]));
        setCounts(c);
        onCounts?.(c);
      })
      .catch((e) => alive && onError((e as Error).message));
    return () => {
      alive = false;
    };
  }, [fx.caseId, fx.sourceFilter, personId, onError, onCounts]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- chọn loại trên thanh lọc thì bỏ mở rộng tại chỗ
    if (kind) setOnly(null);
  }, [kind]);

  if (!counts && personId)
    return (
      <SxLoading big text={L("Đang tải dữ liệu hồ sơ…", "Loading case data…")} />
    );
  // Trang duyệt chung: các khung chính luôn có mặt dù loại đó không có tệp, để bố cục không xô lệch theo dữ liệu.
  const co = counts ?? {};
  const cats = [...CAT_ORDER.filter((c) => co[c] || (!personId && KHUNG_CHINH.has(c))), ...Object.keys(co).filter((c) => !CAT_ORDER.includes(c) && co[c])];
  if (!cats.length) return <p className="fx-muted fx-sx-all-note">{personId ? L("Không có ảnh / video nào có khuôn mặt này.", "No photos or videos with this face.") : L("Chưa có dữ liệu nào.", "No data yet.")}</p>;

  if (focus)
    return (
      <div className="fx-ba is-mot">
        {only && (
          <button type="button" className="fx-sx-reset fx-ba-back" onClick={() => setOnly(null)}>
            <ChevronLeft size={13} aria-hidden /> {L("Tất cả loại", "All types")}
          </button>
        )}
        <CatSection key={focus} cat={focus} count={counts ? co[focus] ?? 0 : undefined} personId={personId} full onError={onError} />
      </div>
    );

  return (
    <div className="fx-ba">
      {cats.map((c) => (
        <CatSection key={c} cat={c} count={counts ? co[c] ?? 0 : undefined} personId={personId} onError={onError} onMore={() => (TOOLBAR_CATS.has(c) ? onKind(c) : setOnly(c))} />
      ))}
      {children}
    </div>
  );
}

/** Một mục loại: tải trang đầu (xem trước hoặc đầy đủ), lưới cho ảnh / video, bảng cho loại khác. */
function CatSection({ cat, count, personId, full, onMore, onError }: { cat: string; count?: number; personId?: string | null; full?: boolean; onMore?: () => void; onError: (e: string | null) => void }) {
  const fx = useFx();
  const [page, setPage] = useState<Page | null>(null);
  const [busy, setBusy] = useState(false);
  const { L, so } = useL();
  const ten = useCat()(cat);
  const visual = isVisual(cat);
  const limit = full ? (visual ? PAGE_VISUAL : PAGE_ROWS) : visual ? PREVIEW_VISUAL : PREVIEW_ROWS;

  // Chống tải chồng: gen = lượt nạp trang đầu hiện hành (phản hồi của lượt cũ bị bỏ); inflight = con trỏ đang tải dở.
  const gen = useRef(0);
  const inflight = useRef<string | null>(null);
  const load = useCallback(
    async (cursor?: string | null) => {
      if (cursor && inflight.current === cursor) return;
      const my = cursor ? gen.current : ++gen.current;
      inflight.current = cursor ?? null;
      const u = new URLSearchParams({ limit: String(limit) });
      if (fx.sourceFilter) u.set("sourceId", fx.sourceFilter);
      if (personId) u.set("personId", personId);
      if (cat !== "unknown") u.set("category", cat);
      if (visual) u.set("sort", "time");
      if (cursor) u.set("cursor", cursor);
      setBusy(true);
      try {
        const r = await api<{ files: FileRow[]; nextCursor: string | null }>(fx.caseId ? `/cases/${fx.caseId}/files?${u}` : `/browse?${u}`);
        if (my !== gen.current) return;
        // "unknown" = category NULL: API không lọc được theo NULL → lọc phía trình duyệt.
        const files = cat === "unknown" ? r.files.filter((f) => !f.category) : r.files;
        setPage((p) => {
          if (!cursor || !p) return { files, next: r.nextCursor };
          const seen = new Set(p.files.map((f) => f.id));
          return { files: [...p.files, ...files.filter((f) => !seen.has(f.id))], next: r.nextCursor };
        });
      } catch (e) {
        if (my === gen.current) onError((e as Error).message);
      } finally {
        if (my === gen.current) {
          if (inflight.current === (cursor ?? null)) inflight.current = null;
          setBusy(false);
        }
      }
    },
    [fx.caseId, fx.sourceFilter, personId, cat, visual, limit, onError]
  );
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- nạp trang đầu khi đổi hồ sơ / nguồn / loại
    void load();
  }, [load]);

  // Xem đầy đủ ảnh / video: cuộn tới cuối tự tải thêm (như thư viện ảnh điện thoại).
  const sentinel = useRef<HTMLDivElement>(null);
  const next = page?.next ?? null;
  useEffect(() => {
    const el = sentinel.current;
    if (!full || !visual || !next || busy || !el) return;
    const io = new IntersectionObserver((e) => e[0]?.isIntersecting && void load(next), { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [full, visual, next, busy, load]);

  const Ico = CAT_ICON[cat] ?? FileQuestion;
  const files = useMemo(() => page?.files ?? [], [page]);
  const media = useMemo<MediaLite[]>(() => (visual ? files : []), [visual, files]);

  return (
    <section id={`fx-ba-${cat}`} className={`fx-panel fx-panel--flush fx-sx-all fx-ba-sec ${visual && !full ? "xem-truoc" : ""}`} aria-label={ten}>
      <div className="fx-panel-head">
        <h3 className={`fx-h3 fx-ba-h loai-${cat}`} style={{ ["--k" as string]: CAT_COLOR[cat] ?? CAT_COLOR.other }}>
          <Ico size={15} aria-hidden /> {ten}
          <span className="fx-sx-group-n">{count !== undefined && so(count)}</span>
        </h3>
        {!full && count !== undefined && count > files.length && onMore && (
          <button type="button" className="setting-btn fx-btn-sm" onClick={onMore}>
            {L("Xem tất cả", "View all")} {so(count)} <ChevronRight size={13} aria-hidden />
          </button>
        )}
      </div>
      {!page && busy ? (
        <SxLoading row text={visual ? L("Đang tải ảnh / video…", "Loading media…") : L("Đang tải tệp…", "Loading files…")} />
      ) : visual ? (
        <Gallery items={media} />
      ) : (
        <FileTable files={files} />
      )}
      {full && visual && next && (
        <div ref={sentinel} className="fx-panel-foot fx-mgal-more">
          {busy ? (
            <SxLoading inline text={L("Đang tải thêm…", "Loading more…")} />
          ) : (
            <button type="button" className="setting-btn fx-btn-sm" onClick={() => void load(next)}>
              {L("Tải thêm", "Load more")}
            </button>
          )}
        </div>
      )}
      {full && !visual && next && (
        <div className="fx-panel-foot">
          <span>
            {L("Đang hiện", "Showing")} {so(files.length)} / {so(count ?? 0)} {L("tệp", "files")}
          </span>
          <button type="button" className="setting-btn fx-btn-sm" disabled={busy} onClick={() => void load(next)}>
            {busy ? L("Đang tải…", "Loading…") : L("Tải thêm", "Load more")}
          </button>
        </div>
      )}
    </section>
  );
}

/** Trạng thái đang tải của trang Tìm kiếm: vòng xoay cyan + chữ. `big` = chiếm cả vùng (lần đầu), `row` = một hàng căn trái (từng mục trong "Tất cả"), `inline` = gọn trong dòng chữ. */
export function SxLoading({ text, big, row, inline }: { text: string; big?: boolean; row?: boolean; inline?: boolean }) {
  return (
    <div className={`fx-sxl${big ? " is-big" : ""}${row ? " is-row" : ""}${inline ? " is-inline" : ""}`} role="status" aria-live="polite">
      <span className="fx-sxl-ring" aria-hidden />
      <span className="fx-sxl-t">{text}</span>
    </div>
  );
}

/** Lưới ảnh / video kiểu thư viện ảnh điện thoại: ô vuông khít, liền một mạch (không chia theo ngày), chỉ hiện ảnh; bấm mở trình xem. */
export function Gallery({ items }: { items: MediaLite[] }) {
  const fx = useFx();
  const [open, setOpen] = useState<number | null>(null);
  if (!items.length) return <p className="fx-muted fx-sx-all-note">Không có ảnh / video.</p>;
  return (
    <div className="fx-mgal">
      <ul className="fx-mgal-grid">
        {items.map((it, i) => (
          <li key={`${it.id}:${it.start ?? ""}`}>
            <GalleryTile it={it} selected={fx.selection?.id === it.id} onOpen={() => setOpen(i)} />
          </li>
        ))}
      </ul>
      {open !== null && items[open] && <Lightbox items={items} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </div>
  );
}

function GalleryTile({ it, selected, onOpen }: { it: MediaLite; selected: boolean; onOpen: () => void }) {
  const [broken, setBroken] = useState(false);
  const video = it.category === "video";
  const when = it.taken_at ?? it.created_at;
  return (
    <button type="button" data-hit className={`fx-mgal-tile ${selected ? "is-selected" : ""}`} onClick={onOpen} title={[it.name, when ? fmtTime(when) : "", it.note ?? ""].filter(Boolean).join("\n")}>
      {!broken ? (
        // eslint-disable-next-line @next/next/no-img-element -- ảnh thu nhỏ dẫn xuất, tải lười
        <img src={thumbUrl(it.id)} alt={it.name} loading="lazy" decoding="async" onError={() => setBroken(true)} />
      ) : (
        <span className="fx-mgal-ph" aria-hidden>
          {video ? <Film size={22} /> : <ImageIcon size={22} />}
          <small>{it.name}</small>
        </span>
      )}
      {video && (
        <span className="fx-mgal-vid" aria-hidden>
          <Play size={10} fill="currentColor" />
          {it.start !== undefined ? fmtClock(it.start) : null}
        </span>
      )}
      {it.is_deleted && <span className="fx-mgal-del">đã xoá</span>}
      {it.badge && <span className="fx-mgal-badge">{it.badge}</span>}
    </button>
  );
}

function FileTable({ files }: { files: FileRow[] }) {
  const { L } = useL();
  const fx = useFx();
  // Chế độ "Tất cả dự án": chi tiết tệp (đánh dấu, ghi chú…) theo vụ án → vào đúng vụ án của tệp rồi mở.
  const openFile = (f: FileRow & { case_id?: string }) => {
    if (!fx.caseId && f.case_id) fx.go("search", { case: f.case_id });
    fx.select({ kind: "file", id: f.id });
  };
  const src = useMemo(() => Object.fromEntries(fx.sources.map((x) => [x.id, x])), [fx.sources]);
  if (!files.length) return <p className="fx-muted fx-sx-all-note">{L("Không có tệp.", "No files.")}</p>;
  return (
    <div className="fx-table-wrap fx-sx-all-table">
      <table className="fx-table">
        <thead>
          <tr>
            <th>{L("Tên tệp", "File name")}</th>
            <th className="num">{L("Kích thước", "Size")}</th>
            <th>{L("Nguồn", "Source")}</th>
            <th>{L("Trạng thái", "Status")}</th>
            <th>SHA-256</th>
            <th>{L("Ngày nạp", "Added")}</th>
          </tr>
        </thead>
        <tbody>
          {files.map((f) => (
            <tr
              key={f.id}
              tabIndex={0}
              className={`is-clickable ${fx.selection?.id === f.id ? "is-selected" : ""}`}
              onClick={() => openFile(f)}
              onKeyDown={(e) => e.key === "Enter" && openFile(f)}
            >
              <td className="fx-col-grow">
                <div className="fx-cell-main">
                  <span className="fx-ellipsis" title={f.name}>
                    {f.is_deleted ? <span className="fx-text-red">[đã xoá] </span> : null}
                    {f.name}
                  </span>
                  <span className="fx-muted fx-ellipsis" title={f.path}>
                    {f.path}
                  </span>
                </div>
              </td>
              <td className="num">{fmtBytes(Number(f.size_bytes))}</td>
              <td title={src[f.source_id]?.code}>{src[f.source_id]?.name ?? "—"}</td>
              <td>
                <StatusBadge status={f.status} />
              </td>
              <td className="mono" title={f.sha256}>
                {f.sha256?.slice(0, 8)}
                {f.dup_count > 0 ? <span className="fx-muted"> ×{f.dup_count + 1}</span> : null}
              </td>
              <td className="fx-nowrap">{fmtTime(f.created_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Trình xem ảnh / video toàn màn hình + khung thông tin bên phải. */
export function Lightbox({ items, index, onIndex, onClose }: { items: MediaLite[]; index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const fx = useFx();
  const f = items[index];
  const n = items.length;
  const step = useCallback((d: number) => onIndex((index + d + n) % n), [index, n, onIndex]);
  // Bản gốc không hiển thị được (VD: HEIC) → lùi về ảnh thu nhỏ; ghi theo id nên đổi ảnh là tự thử lại bản gốc.
  const [failed, setFailed] = useState<string | null>(null);
  const fallback = failed === f.id;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", key);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose, step]);
  const src = fx.sources.find((s) => s.id === f.source_id);
  const video = f.category === "video";
  const rows: [string, string | null | undefined][] = [
    ["Khớp tìm kiếm", f.note],
    ["Thời điểm chụp", f.taken_at ? fmtTime(f.taken_at) : null],
    ["Đường dẫn", f.path],
    ["Loại", `${CATEGORY_LABEL[f.category ?? "unknown"] ?? f.category}${f.mime ? ` · ${f.mime}` : ""}`],
    ["Kích thước", f.size_bytes ? fmtBytes(Number(f.size_bytes)) : null],
    ["Nguồn", src ? `${src.code} — ${src.name}` : null],
    ["SHA-256", f.sha256],
    ["Ngày nạp", f.created_at ? fmtTime(f.created_at) : null],
    ["Trạng thái xoá", f.is_deleted ? "Tệp đã xoá (khôi phục)" : null],
  ];
  return (
    <div className="fx-lb" role="dialog" aria-modal="true" aria-label={`Xem ${f.name}`} onClick={onClose}>
      <div className="fx-lb-stage">
        {video ? (
          <video
            key={`${f.id}:${f.start ?? ""}`}
            src={contentUrl(f.id)}
            poster={thumbUrl(f.id)}
            controls
            autoPlay
            className="fx-lb-media"
            onClick={(e) => e.stopPropagation()}
            onLoadedMetadata={(e) => {
              if (f.start) e.currentTarget.currentTime = f.start;
            }}
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- xem bản gốc chỉ đọc
          <img key={f.id} src={fallback ? thumbUrl(f.id) : contentUrl(f.id)} alt={f.name} className="fx-lb-media" onClick={(e) => e.stopPropagation()} onError={() => setFailed(f.id)} />
        )}
        <span className="fx-lb-count mono">
          {index + 1} / {n}
        </span>
        <button type="button" className="fx-lb-btn fx-lb-x" aria-label="Đóng (Esc)" title="Đóng (Esc)" onClick={onClose}>
          <X size={20} aria-hidden />
        </button>
        {n > 1 && (
          <>
            <button type="button" className="fx-lb-btn fx-lb-prev" aria-label="Trước (←)" title="Trước (←)" onClick={(e) => (e.stopPropagation(), step(-1))}>
              <ChevronLeft size={22} aria-hidden />
            </button>
            <button type="button" className="fx-lb-btn fx-lb-next" aria-label="Sau (→)" title="Sau (→)" onClick={(e) => (e.stopPropagation(), step(1))}>
              <ChevronRight size={22} aria-hidden />
            </button>
          </>
        )}
      </div>
      <aside className="fx-lb-side" onClick={(e) => e.stopPropagation()}>
        <p className="fx-lb-name">{f.name}</p>
        <dl className="fx-lb-dl">
          {rows.map(([k, v]) =>
            v ? (
              <div key={k}>
                <dt>{k}</dt>
                <dd className={k === "SHA-256" || k === "Đường dẫn" ? "mono" : ""}>{v}</dd>
              </div>
            ) : null
          )}
          {fallback && !video && (
            <div>
              <dt>Lưu ý</dt>
              <dd>Trình duyệt không hiển thị được bản gốc (VD: HEIC) — đang xem ảnh thu nhỏ.</dd>
            </div>
          )}
        </dl>
        <div className="fx-lb-actions">
          <button
            type="button"
            className="setting-btn setting-btn--primary fx-btn-sm"
            onClick={() => {
              if (!fx.caseId && f.case_id) fx.go("search", { case: f.case_id });
              fx.select({ kind: "file", id: f.id, time: f.start });
              onClose();
            }}
          >
            <PanelRightOpen size={13} aria-hidden /> Chi tiết đầy đủ
          </button>
          {!video && (
            <button
              type="button"
              className="setting-btn fx-btn-sm"
              title="Tìm các ảnh trong hồ sơ trông giống ảnh này"
              onClick={() => {
                window.dispatchEvent(new CustomEvent<SearchSimilarDetail>(SEARCH_SIMILAR_EVENT, { detail: { fileId: f.id, name: f.name } }));
                onClose();
              }}
            >
              <ScanSearch size={13} aria-hidden /> Tìm ảnh giống
            </button>
          )}
          <a className="setting-btn fx-btn-sm" href={`${contentUrl(f.id)}?download=1`}>
            <Download size={13} aria-hidden /> Tải gốc
          </a>
        </div>
      </aside>
    </div>
  );
}
