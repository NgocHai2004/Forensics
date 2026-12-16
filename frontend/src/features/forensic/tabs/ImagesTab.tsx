"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { LayoutGrid, List, X } from "lucide-react";
import "./photo-list.css";
import { api, fmtNum, PHOTO_LABELS_CHANGED, type CollectionQuery, type MediaItem, type PhotoHit, type PhotoOverview, type PhotoSearchRes } from "../api";
import { useFx } from "../context";
import { AiTag, Box, ErrorBox, ListFoot, PageHead, Scope } from "../ui";
import { LABEL_DISCLAIMER, isKnownLabel, labelName } from "../PhotoLabels";
import { DetailPanel } from "../DetailPanel";
import { PhotoExplore, type ExploreTarget } from "../photos/PhotoExplore";
import { PhotoGrid, PhotoGridSkeleton } from "../photos/PhotoGrid";
import { PhotoSearchBar } from "../photos/PhotoSearchBar";
import { PhotoSelectBar } from "../photos/PhotoSelectBar";

export type { MediaItem };

/** Mọi tham số lọc của tab Hình ảnh (bấm "Khám phá" = xoá hết). */
const FILTER_KEYS = ["q", "like", "col", "label", "collection", "group", "groupId", "bookmarked", "person", "from", "to", "noTime", "all", "stickers", "province", "ward", "noPlace"] as const;
/** Bộ lọc API tìm ảnh không hỗ trợ → bỏ khi chuyển sang tìm bằng câu. */
const GRID_ONLY = { collection: null, group: null, groupId: null, bookmarked: null, noTime: null, province: null, ward: null, noPlace: null } as const;
const HAS_TEXT = "txt.has_text";
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f-]{36}$/i;
const NARROW = "(max-width: 1100px)";

/** Lưu kết quả tìm đang hiện thành bộ sưu tập có truy vấn đã lưu (mở lại = chạy lại đúng tìm kiếm). */
function SaveSearch({ query, onSave }: { query: CollectionQuery; onSave: (name: string, query: CollectionQuery) => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!open)
    return (
      <button type="button" className="setting-btn fx-btn-sm fx-photo-save" onClick={() => setOpen(true)}>
        Lưu tìm kiếm này
      </button>
    );
  return (
    <form
      className="fx-xp-newform fx-photo-save"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) return;
        setBusy(true);
        setErr(null);
        try {
          await onSave(name.trim(), query);
          setName("");
          setOpen(false);
        } catch (x) {
          setErr((x as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <input className="setting-input" aria-label="Tên tìm kiếm đã lưu" placeholder="Tên bộ sưu tập" maxLength={120} value={name} autoFocus onChange={(e) => setName(e.target.value)} />
      <button type="submit" className="setting-btn setting-btn--primary fx-btn-sm" disabled={busy || !name.trim()}>
        Lưu
      </button>
      <button type="button" className="setting-btn fx-btn-sm" onClick={() => (setOpen(false), setErr(null))}>
        Huỷ
      </button>
      {err && (
        <span className="fx-text-yellow fx-xp-err" role="alert">
          {err}
        </span>
      )}
    </form>
  );
}

const fmtDay = (d: string) => d.split("-").reverse().join("/");

/** ≤1100px khung chi tiết bên phải bị ẩn → mở chi tiết ảnh thành tấm toàn màn hình (phán quyết M). */
function useNarrow() {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(NARROW);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia(NARROW).matches,
    () => false
  );
}

function DetailSheet({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>(".fx-sheet-x")?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== "Tab" || !ref.current) return;
      const f = [...ref.current.querySelectorAll<HTMLElement>("button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea, [tabindex]:not([tabindex='-1'])")].filter(
        (el) => el.offsetParent !== null
      );
      if (!f.length) return;
      const [first, last] = [f[0], f[f.length - 1]];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      } else if (!ref.current.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      prev?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="fx-sheet" role="dialog" aria-modal="true" aria-label="Chi tiết ảnh" ref={ref}>
      <header className="fx-sheet-head">
        <span className="fx-strong">Chi tiết ảnh</span>
        <button type="button" className="setting-btn fx-icon-btn fx-sheet-x" aria-label="Đóng chi tiết ảnh" onClick={onClose}>
          <X size={16} aria-hidden />
        </button>
      </header>
      <div className="fx-sheet-body">
        <DetailPanel />
      </div>
    </div>
  );
}

/**
 * Tab Hình ảnh — điều phối theo URL:
 *  - không tham số lọc → Khám phá (12 nhóm, `photos/overview`);
 *  - `q` / `like` → kết quả tìm bằng câu / ảnh giống (`photos/search`), chồng được nhãn, thời gian, nhân vật, GPS;
 *  - `col` / `label` / `collection` / `group` / `bookmarked` / `person` / `from`-`to` / `noTime` / `all` → lưới theo tháng (`media`).
 */
export function ImagesTab() {
  const fx = useFx();
  const P = (k: string) => fx.param(k) ?? "";
  const q = P("q").trim();
  const like = UUID.test(P("like")) ? P("like") : null;
  const col = isKnownLabel(P("col")) ? P("col") : "";
  const labelSel = [...new Set(P("label").split(",").filter((l) => l && l !== col && isKnownLabel(l)))].slice(0, 19);
  const labels = [...(col ? [col] : []), ...labelSel];
  const labelCsv = labels.join(",");
  const collection = UUID.test(P("collection")) ? P("collection") : null;
  // group=dup|similar (không groupId) = mọi ảnh thuộc một cụm trùng/tương tự; có groupId = đúng một cụm.
  const groupKind = ["dup", "similar"].includes(P("group")) ? P("group") : null;
  const group = groupKind && /^\d+$/.test(P("groupId")) ? { kind: groupKind, id: P("groupId") } : null;
  const groupAll = groupKind && !group ? groupKind : null;
  const bookmarked = P("bookmarked") === "1";
  const person = UUID.test(P("person")) ? P("person") : null;
  const from = DAY.test(P("from")) ? P("from") : null;
  const to = DAY.test(P("to")) ? P("to") : null;
  const noTime = P("noTime") === "1";
  // Địa điểm: tên xã/tỉnh đã biết; ?noPlace=1 = ảnh có GPS chưa rõ địa điểm (API: province= rỗng; go() bỏ giá trị rỗng nên dùng cờ riêng).
  const province = P("province") || null;
  const ward = P("ward") || null;
  const noPlace = P("noPlace") === "1";
  const stickers = P("stickers") === "1";
  const canWrite = fx.current?.my_role === "owner" || fx.current?.my_role === "analyst";
  const narrow = useNarrow();
  // Dạng hiển thị (?view=list): giữ khi đổi bộ lọc — không nằm trong FILTER_KEYS.
  const listView = P("view") === "list";

  const [ov, setOv] = useState<{ key: string; ov: PhotoOverview | null; err: string | null } | null>(null);
  const [ovRev, setOvRev] = useState(0);
  const bumpOv = useCallback(() => setOvRev((n) => n + 1), []);

  // Khám phá + chip + tên trên breadcrumb: một API overview (đã giới hạn theo nguồn người xem được phép).
  const src = fx.sourceFilter;
  const ovKey = `${fx.caseId}|${src ?? ""}`;
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const r = await api<PhotoOverview>(`/cases/${fx.caseId}/photos/overview${src ? `?sourceId=${src}` : ""}`);
        if (alive) setOv({ key: ovKey, ov: r, err: null });
      } catch (e) {
        if (alive) setOv({ key: ovKey, ov: null, err: (e as Error).message });
      }
    })();
    return () => {
      alive = false;
    };
  }, [fx.caseId, src, ovKey, ovRev]);
  // Phán quyết P: xác nhận / bác / gắn nhãn ở khung chi tiết → đếm lại.
  useEffect(() => {
    window.addEventListener(PHOTO_LABELS_CHANGED, bumpOv);
    return () => window.removeEventListener(PHOTO_LABELS_CHANGED, bumpOv);
  }, [bumpOv]);
  const ovCur = ov?.key === ovKey ? ov : null;
  const overview = ovCur?.ov ?? null;
  // Bộ sưu tập có truy vấn đã lưu: mở = chạy lại đúng tìm kiếm đó (photos/search), không đọc danh sách cố định.
  const runSaved: CollectionQuery | null = collection ? (overview?.collections.find((x) => x.id === collection)?.query ?? null) : null;
  const searching = Boolean(q || like || runSaved);
  const gridMode = !searching && Boolean(labels.length || collection || group || bookmarked || person || from || to || groupAll || noTime || province || ward || noPlace || P("all") === "1");


  /* ---------- Lưới (media) ---------- */
  const mediaQs = (() => {
    const u = new URLSearchParams({ limit: "150" });
    if (fx.sourceFilter) u.set("sourceId", fx.sourceFilter);
    if (labelCsv) u.set("label", labelCsv);
    if (collection) u.set("collection", collection);
    if (group) {
      u.set("group", group.kind);
      u.set("groupId", group.id);
    } else if (groupAll) u.set("group", groupAll);
    if (bookmarked) u.set("bookmarked", "1");
    if (person) u.set("personId", person);
    if (from) u.set("from", from);
    if (to) u.set("to", to);
    if (noTime) u.set("noTime", "1");
    if (province) u.set("province", province);
    if (ward) u.set("ward", ward);
    if (noPlace) u.set("province", "");
    return u.toString();
  })();
  const gridKey = gridMode ? `${fx.caseId}|${mediaQs}` : "";
  const [grid, setGrid] = useState<{ key: string; items: MediaItem[]; cursor: string | null; err: string | null } | null>(null);
  useEffect(() => {
    if (!gridKey) return;
    let alive = true;
    void (async () => {
      try {
        const r = await api<{ items: MediaItem[]; nextCursor: string | null }>(`/cases/${fx.caseId}/media?${mediaQs}`);
        if (alive) setGrid({ key: gridKey, items: r.items, cursor: r.nextCursor, err: null });
      } catch (e) {
        if (alive) setGrid({ key: gridKey, items: [], cursor: null, err: (e as Error).message });
      }
    })();
    return () => {
      alive = false;
    };
  }, [gridKey, fx.caseId, mediaQs]);
  const g = grid?.key === gridKey ? grid : null;
  const more = async () => {
    const c = g?.cursor;
    if (!c) return;
    const r = await api<{ items: MediaItem[]; nextCursor: string | null }>(`/cases/${fx.caseId}/media?${mediaQs}&cursor=${encodeURIComponent(c)}`);
    // Chỉ nối khi trang kế đúng con trỏ đang có (tránh nối 2 lần khi cuộn và bấm "Tải thêm" cùng lúc).
    setGrid((x) => (x?.key === gridKey && x.cursor === c ? { ...x, items: [...x.items, ...r.items], cursor: r.nextCursor } : x));
  };

  /* ---------- Tìm (photos/search) ---------- */
  const searchQs = (() => {
    const u = new URLSearchParams({ limit: "120" });
    if (runSaved) {
      if (runSaved.q) u.set("q", runSaved.q);
      if (runSaved.labels?.length) u.set("labels", runSaved.labels.join(","));
      if (runSaved.from) u.set("from", runSaved.from);
      if (runSaved.to) u.set("to", runSaved.to);
      if (runSaved.sourceId) u.set("sourceId", runSaved.sourceId);
      if (runSaved.personId) u.set("personId", runSaved.personId);
      return u.toString();
    }
    if (q) u.set("q", q);
    if (like) u.set("like", like);
    if (fx.sourceFilter) u.set("sourceId", fx.sourceFilter);
    if (labelCsv) u.set("labels", labelCsv);
    if (person) u.set("personId", person);
    if (from) u.set("from", from);
    if (to) u.set("to", to);
    if (stickers) u.set("stickers", "1");
    return u.toString();
  })();
  const searchKey = searching ? `${fx.caseId}|${searchQs}` : "";
  const [found, setFound] = useState<{ key: string; res: PhotoSearchRes | null; err: string | null } | null>(null);
  useEffect(() => {
    if (!searchKey) return;
    let alive = true;
    void (async () => {
      try {
        const res = await api<PhotoSearchRes>(`/cases/${fx.caseId}/photos/search?${searchQs}`);
        if (alive) setFound({ key: searchKey, res, err: null });
      } catch (e) {
        if (alive) setFound({ key: searchKey, res: null, err: (e as Error).message });
      }
    })();
    return () => {
      alive = false;
    };
  }, [searchKey, fx.caseId, searchQs]);
  const cur = searching && found?.key === searchKey ? found : null;
  const hits = cur?.res?.items ?? [];

  const [likeName, setLikeName] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => {
    if (!like) return;
    let alive = true;
    void (async () => {
      try {
        const r = await api<{ file: { name: string } }>(`/files/${like}`);
        if (alive) setLikeName({ id: like, name: r.file.name });
      } catch {
        /* tên chỉ để hiển thị */
      }
    })();
    return () => {
      alive = false;
    };
  }, [like]);

  /* ---------- Chọn nhiều ---------- */
  const viewKey = searchKey || gridKey;
  const [sel, setSel] = useState<{ key: string; ids: Set<string> }>({ key: "", ids: new Set() });
  const picked = sel.key === viewKey ? sel.ids : new Set<string>();
  const setPicked = useCallback((ids: Set<string>) => setSel({ key: viewKey, ids }), [viewKey]);
  const sheetOpen = narrow && fx.selection?.kind === "file";
  useEffect(() => {
    if (!picked.size || sheetOpen) return;
    const esc = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key === "Escape" && !(t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) setSel({ key: "", ids: new Set() });
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [picked.size, sheetOpen]);
  const { select } = fx;
  const closeSheet = useCallback(() => select(null), [select]);

  /* ---------- Điều hướng ---------- */
  const open = (t: ExploreTarget) => fx.go("images", t);
  const home = () => fx.go("images", Object.fromEntries(FILTER_KEYS.map((k) => [k, null])));
  const createCollection = async (name: string) => {
    await api(`/cases/${fx.caseId}/photos/collections`, { method: "POST", json: { name } });
    bumpOv();
  };
  // Lưu tìm kiếm đang hiện (câu + nhãn + thời gian + nhân vật + nguồn) thành bộ sưu tập có truy vấn; mở lại = chạy lại.
  const savedQuery = searching && !like
    ? { ...(q ? { q } : {}), ...(labels.length ? { labels: labels.filter((l) => l !== HAS_TEXT) } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}), ...(fx.sourceFilter ? { sourceId: fx.sourceFilter } : {}), ...(person ? { personId: person } : {}) }
    : null;
  const saveSearch = async (name: string, query: CollectionQuery) => {
    await api(`/cases/${fx.caseId}/photos/collections`, { method: "POST", json: { name, query } });
    bumpOv();
  };

  const itemName = (l: string) => overview?.groups.flatMap((x) => x.items).find((it) => it.label === l)?.vi ?? labelName(l);
  const crumbs: { key: string; text: ReactNode; clear: Record<string, string | null> }[] = [];
  if (col) crumbs.push({ key: "col", text: itemName(col), clear: { col: null } });
  for (const l of labelSel) crumbs.push({ key: `l:${l}`, text: itemName(l), clear: { label: labelSel.filter((x) => x !== l).join(",") || null } });
  if (collection) crumbs.push({ key: "collection", text: `Bộ sưu tập: ${overview?.collections.find((c) => c.id === collection)?.name ?? "…"}`, clear: { collection: null } });
  if (group) crumbs.push({ key: "group", text: `${group.kind === "dup" ? "Nhóm trùng" : "Nhóm tương tự"} #${group.id}`, clear: { group: null, groupId: null } });
  if (groupAll) crumbs.push({ key: "groupAll", text: groupAll === "dup" ? "Ảnh trùng lặp" : "Ảnh tương tự", clear: { group: null, groupId: null } });
  if (bookmarked) crumbs.push({ key: "bookmarked", text: "Đã đánh dấu", clear: { bookmarked: null } });
  if (person) {
    const p = overview?.persons.find((x) => x.id === person);
    crumbs.push({ key: "person", text: p ? p.label || `Nhân vật #${p.seq}` : "Nhân vật", clear: { person: null } });
  }
  if (from || to) crumbs.push({ key: "time", text: from && to ? (from.slice(0, 7) === to.slice(0, 7) && from.endsWith("-01") ? `Tháng ${fmtDay(from).slice(3)}` : `${fmtDay(from)} – ${fmtDay(to)}`) : from ? `Từ ${fmtDay(from)}` : `Đến ${fmtDay(to!)}`, clear: { from: null, to: null } });
  if (noTime) crumbs.push({ key: "noTime", text: "Không rõ thời gian chụp", clear: { noTime: null } });
  if (province || ward) crumbs.push({ key: "place", text: [ward, province].filter(Boolean).join(", "), clear: { province: null, ward: null } });
  if (noPlace) crumbs.push({ key: "noPlace", text: "Chưa rõ địa điểm", clear: { noPlace: null } });
  if (q) crumbs.push({ key: "q", text: `Tìm «${q}»`, clear: { q: null } });
  if (like) crumbs.push({ key: "like", text: `Giống ${likeName?.id === like ? likeName.name : "ảnh đã chọn"}`, clear: { like: null } });
  if (!crumbs.length && gridMode) crumbs.push({ key: "all", text: "Tất cả ảnh", clear: { all: null } });

  const mode = searching ? "search" : gridMode ? "grid" : "explore";
  const count = mode === "explore" ? (overview ? overview.total : null) : mode === "grid" ? (g ? g.items.length : null) : cur?.res ? hits.length : null;
  const reasonNote = (it: MediaItem) => {
    const rs = (it as PhotoHit).reasons ?? [];
    if (!rs.length) return null;
    return (
      <span className="fx-hit-why" title={rs.map((r) => r.detail).join(" · ")}>
        {rs[0].kind === "visual" && <AiTag>AI</AiTag>}
        <span className="fx-hit-txt">{rs[0].detail}</span>
      </span>
    );
  };

  return (
    <div className={`fx-page fx-photos${listView ? " is-bare" : ""}`}>
      <PageHead
        info={<Scope summary="Khám phá ảnh theo 12 nhóm nhãn · lưới xếp theo thời gian chụp trong EXIF (giờ Việt Nam) · tìm ảnh bằng câu mô tả. Nhãn tím do AI gán, cần đối chiếu." />}
        title="Hình ảnh"
        count={count}
        unit={mode === "search" ? "ảnh khớp" : "ảnh"}
        more={mode === "grid" && Boolean(g?.cursor)}
        actions={
          mode === "explore" && overview && overview.total > 0 ? (
            <button type="button" className="setting-btn fx-btn-sm" onClick={() => open({ all: "1" })}>
              Xem tất cả {fmtNum(overview.total)} ảnh
            </button>
          ) : undefined
        }
      />
      <PhotoSearchBar key={q} q={q} searching={searching} onSubmit={(v) => fx.go("images", { q: v || null, like: null, ...GRID_ONLY })} onClear={() => fx.go("images", { q: null, like: null, stickers: null })} />

      {mode !== "explore" && (
        <>
          <nav className="fx-xp-crumbs" aria-label="Bộ lọc đang áp dụng">
            <button type="button" className="fx-link fx-xp-home" onClick={home}>
              Khám phá
            </button>
            {crumbs.map((c) => (
              <span key={c.key} className="fx-chip is-on fx-xp-crumb">
                <span className="fx-ellipsis">{c.text}</span>
                <button type="button" className="fx-chip-x" aria-label={`Bỏ lọc ${typeof c.text === "string" ? c.text : ""}`} onClick={() => fx.go("images", c.clear)}>
                  ×
                </button>
              </span>
            ))}
            <div className="fx-pl-switch" role="group" aria-label="Dạng hiển thị">
              <button type="button" className={listView ? "" : "is-on"} aria-pressed={!listView} title="Dạng lưới" onClick={() => fx.go("images", { view: null })}>
                <LayoutGrid size={14} aria-hidden /> Lưới
              </button>
              <button type="button" className={listView ? "is-on" : ""} aria-pressed={listView} title="Dạng danh sách (không chia theo tháng)" onClick={() => fx.go("images", { view: "list" })}>
                <List size={14} aria-hidden /> Danh sách
              </button>
            </div>
          </nav>
        </>
      )}

      {mode === "explore" && (
        <>
          <ErrorBox error={ovCur?.err ? `Không tải được trang Khám phá: ${ovCur.err}` : null} />
          {overview && overview.total === 0 && <p className="setting-empty">Chưa có ảnh trong hồ sơ (hoặc trong các nguồn anh/chị được xem).</p>}
          {!ovCur?.err && <PhotoExplore ov={overview} canWrite={canWrite} onOpen={open} onCreateCollection={createCollection} onPersons={() => fx.go("faces")} />}
        </>
      )}

      {mode === "grid" && (
        <>
          <ErrorBox error={g?.err ?? null} />
          {!g && <PhotoGridSkeleton />}
          {g && !g.err && !g.items.length && <p className="setting-empty">Chưa có ảnh phù hợp bộ lọc.</p>}
          {g && g.items.length > 0 && (
            <PhotoGrid items={g.items} flat={listView} current={fx.selection?.id} picked={picked} onPicked={setPicked} onOpen={(it) => fx.select({ kind: "file", id: it.file_id })} onMore={g.cursor ? more : null} />
          )}
          {g && <ListFoot shown={g.items.length} unit="ảnh" onMore={g.cursor ? more : null} />}
        </>
      )}

      {mode === "search" && (
        <>
          <ErrorBox error={cur?.err ?? null} />
          {!cur && <PhotoGridSkeleton n={8} />}
          {cur?.res?.degraded && (
            <Box tone="warn" title="Tìm theo hình ảnh tạm không khả dụng">
              <p>Tìm theo hình ảnh tạm không khả dụng — đang tìm theo chữ trong ảnh và mô tả.</p>
            </Box>
          )}
          {cur?.res && (
            <p className="fx-photo-sum">
              <b>{fmtNum(hits.length)}</b> ảnh khớp {like ? `ảnh giống ${likeName?.id === like ? likeName.name : "ảnh đã chọn"}` : `«${q}»`}
              {canWrite && savedQuery && hits.length > 0 && <SaveSearch query={savedQuery} onSave={saveSearch} />}
            </p>
          )}
          {cur?.res && (stickers || (cur.res.hiddenStickers ?? 0) > 0) && (
            <p className="fx-muted fx-photo-stk">
              {stickers ? "Đang gồm cả nhãn dán (sticker)" : `Đã ẩn ${fmtNum(cur.res.hiddenStickers)} sticker`} ·{" "}
              <button type="button" className="fx-link" onClick={() => fx.go("images", { stickers: stickers ? null : "1" })}>
                {stickers ? "Ẩn" : "Hiện"}
              </button>
            </p>
          )}
          {cur?.res && !hits.length && <p className="setting-empty">Không có ảnh nào khớp.</p>}
          {hits.length > 0 && (
            <PhotoGrid flat items={hits} note={listView ? undefined : reasonNote} current={fx.selection?.id} picked={picked} onPicked={setPicked} onOpen={(it) => fx.select({ kind: "file", id: it.file_id })} />
          )}
        </>
      )}

      {mode !== "explore" && (
        <PhotoSelectBar ids={[...picked]} collections={overview?.collections ?? []} canWrite={canWrite} onClear={() => setPicked(new Set())} onChanged={bumpOv} />
      )}
      <p className="fx-muted fx-photo-note">{LABEL_DISCLAIMER}</p>
      {sheetOpen && <DetailSheet onClose={closeSheet} />}
    </div>
  );
}
