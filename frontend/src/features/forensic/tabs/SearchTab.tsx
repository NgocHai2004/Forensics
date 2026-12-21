"use client";

/**
 * Tìm kiếm toàn hồ sơ: một ô tìm lớn → kết quả gom theo loại, lọc loại tức thì (không gọi lại máy chủ), xem dạng danh sách
 * hoặc lưới ảnh. Mỗi kết quả cho biết KHỚP Ở ĐÂU (mô tả AI, chữ trong ảnh, toàn văn, phiên âm…) và KHỚP THẾ NÀO (từ khoá / ý
 * nghĩa). Phím ↑ ↓ chuyển kết quả, Enter mở. Lịch sử tìm gần đây nhớ theo hồ sơ trên trình duyệt.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  AudioLines,
  Bookmark,
  Camera,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Clock,
  ScanFace,
  CornerDownLeft,
  FileSearch,
  FileText,
  Film,
  Globe,
  History,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Loader2,
  Mail,
  MapPin,
  MessageSquare,
  ScanText,
  Search,
  Sparkles,
  Type,
  X,
  type LucideIcon,
} from "lucide-react";
import { api, CATEGORY_LABEL, fmtBytes, fmtNum, fmtTime } from "../api";
import { useFx } from "../context";
import { CAT_COLOR, ErrorBox, IconBtn, InfoTip, Marked } from "../ui";
import { fmtClock } from "@/lib/forensic/audioutil";
import { BrowseAll, Gallery, SEARCH_SIMILAR_EVENT, SxLoading, type MediaLite, type SearchSimilarDetail } from "./BrowseAll";
import { ImageResults, ImageSearchPanel, imageFrom, useImageSearch } from "./ImageSearch";
import { faceImg, personName } from "./FacesTab";
import "./search.css";

type Item = {
  ref: { page?: number; start?: number; artifact?: number; thread?: string | null; ts?: string | null };
  file_id: string;
  source_id: string;
  kind: string;
  name: string;
  path: string;
  taken_at: string | null;
  score: number;
  match: string[];
  origins: string[];
  snippets: string[];
  case_id?: string; // chỉ có ở chế độ "Tất cả dự án"
  case_code?: string;
};
type Res = {
  groups: { kind: string; items: Item[] }[];
  files: { id: string; name: string; path: string; category: string | null; size_bytes: string; case_id?: string; case_code?: string }[];
  tookMs: number;
};

const KINDS: { k: string; label: string; icon: LucideIcon; color: string }[] = [
  { k: "image", label: "Hình ảnh", icon: ImageIcon, color: CAT_COLOR.image },
  { k: "video", label: "Video", icon: Film, color: CAT_COLOR.video },
  { k: "document", label: "Tài liệu", icon: FileText, color: CAT_COLOR.document },
  { k: "audio", label: "Âm thanh", icon: AudioLines, color: CAT_COLOR.audio },
  { k: "message", label: "Tin nhắn", icon: MessageSquare, color: "#f472b6" },
  { k: "email", label: "Email", icon: Mail, color: CAT_COLOR.email },
  { k: "web", label: "Lịch sử web", icon: Globe, color: CAT_COLOR.database },
  { k: "location", label: "Lịch sử Map", icon: MapPin, color: "#06b6d4" },
];
const KIND = Object.fromEntries(KINDS.map((x) => [x.k, x]));
/** Loại trên thanh lọc → category của bảng tệp (chế độ xem toàn bộ). Tin nhắn / web không phải tệp. */
const BROWSE_CAT: Record<string, string> = { image: "image", video: "video", document: "document", audio: "audio", email: "email" };
const kindOf = (k: string) => KIND[k] ?? { k, label: k, icon: FileText, color: "var(--text3)" };
/** Khớp ở đâu. ai = chữ do máy sinh (mô tả / đọc / tóm tắt / phiên âm) → tím, cần đối chiếu bản gốc. */
const ORIGIN: Record<string, { label: string; icon: LucideIcon; ai?: boolean }> = {
  caption: { label: "Mô tả AI", icon: Sparkles, ai: true },
  ocr: { label: "Chữ trong ảnh", icon: ScanText, ai: true },
  summary: { label: "Tóm tắt AI", icon: Sparkles, ai: true },
  transcript: { label: "Phiên âm", icon: AudioLines, ai: true },
  text: { label: "Toàn văn", icon: FileText },
  message: { label: "Tin nhắn", icon: MessageSquare },
  email: { label: "Email", icon: Mail },
  web: { label: "Tiêu đề / địa chỉ web", icon: Globe },
  location: { label: "Vị trí / bản đồ", icon: MapPin },
};
const CAPS: { icon: LucideIcon; label: string }[] = [
  { icon: Sparkles, label: "Mô tả ảnh" },
  { icon: ScanText, label: "Chữ trong ảnh" },
  { icon: FileText, label: "Toàn văn tài liệu" },
  { icon: AudioLines, label: "Phiên âm ghi âm" },
  { icon: Film, label: "Khung hình video" },
  { icon: MessageSquare, label: "Tin nhắn" },
  { icon: Mail, label: "Email" },
  { icon: Globe, label: "Lịch sử web" },
  { icon: MapPin, label: "Lịch sử Map" },
];
const EXAMPLES = ["ảnh chụp màn hình chuyển khoản", "biển số xe", "hoá đơn, chứng từ", "hợp đồng vay tiền"];
const RECENT_MAX = 6;
const recentKey = (caseId: string) => `cds:fx:search-recent:${caseId}`;
const readRecent = (caseId: string): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(recentKey(caseId)) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
};
const clip = (s: string | undefined, n: number) => s?.replace(/^…|…$/g, "").slice(0, n);
/** Kết quả ảnh / video → ô của lưới ảnh (mở trình xem; video tua tới đoạn khớp). */
const toMedia = (it: Item): MediaLite => ({
  id: it.file_id,
  name: it.name,
  path: it.path,
  category: it.kind,
  source_id: it.source_id,
  taken_at: it.taken_at,
  start: it.ref?.start,
  note: clip(it.snippets[0], 300),
});
const keyOf = (it: Item) => (it.ref?.artifact ? `${it.file_id}#${it.ref.artifact}` : `${it.file_id}#${it.ref?.page ?? ""}#${it.ref?.start ?? ""}`);

export function SearchTab({sample, thumb}: {sample?: string; thumb?: string}) {
  const [topic, setTopic] = useState("");
  const [advanced, setAdvanced] = useState(false);
  const fx = useFx();
  const initial = fx.param("q") ?? "";
  const [q, setQ] = useState(initial);
  const [asked, setAsked] = useState(initial);
  const kindParam = fx.param("kind");
  const [kind, setKind] = useState(kindParam ?? "");
  // ?kind= (vd. bấm một loại ở dashboard vụ án) → đặt bộ lọc; tab được giữ sống nên đồng bộ cả khi tham số đổi.
  const [seenKind, setSeenKind] = useState(kindParam);
  if (kindParam !== seenKind) {
    setSeenKind(kindParam);
    // Bỏ lọc cũ nếu nút "Tất cả" đang bật — loại không có trên thanh lọc (vd. Văn bản) sẽ mở sẵn clean filter.
    setKind(kindParam ?? "");
  }
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [bookmarked, setBookmarked] = useState(false);
  const [person, setPerson] = useState<FacePerson | null>(null);
  const [album, setAlbum] = useState<FacePerson | null>(null);
  const [view, setView] = useState<"list" | "grid">("grid");
  const [res, setRes] = useState<Res | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [recent, setRecent] = useState<string[]>(() => readRecent(fx.caseId ?? ""));
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // Tìm bằng hình ảnh (kiểu Google Lens): nút máy ảnh / dán ảnh vào ô tìm / "Tìm ảnh giống" ở trình xem.
  const img = useImageSearch(fx.caseId, fx.sourceFilter);
  const [camOpen, setCamOpen] = useState(false);
  const imgOn = Boolean(img.st.q || img.st.err);
  const pickImage = (f: Blob) => {
    setCamOpen(false);
    setRes(null);
    void img.byFile(f);
  };
  const { byFileId, byFile } = img;
  useEffect(() => {
    if (!sample || !fx.caseId) return;
    const ctrl = new AbortController();
    const load = async () => {
      for (const url of [sample, thumb]) {
        if (!url || !/^\/(?:api\/)?(?:file|thumb)\/[\w.-]+$/.test(url)) continue;
        try {
          const r = await fetch(url, {signal: ctrl.signal, mode:"same-origin"});
          if (!r.ok) continue;
          const blob = await r.blob();
          const bitmap = await createImageBitmap(blob);
          bitmap.close();
          if (!ctrl.signal.aborted) await byFile(blob, url === sample ? "Ảnh từ chứng cứ" : "Ảnh thu nhỏ từ chứng cứ");
          return;
        } catch { if (ctrl.signal.aborted) return; }
      }
      setErr("Không đọc được ảnh chứng cứ. Hãy chọn ảnh JPG hoặc PNG.");
    };
    void load();
    return () => ctrl.abort();
  }, [sample, thumb, fx.caseId, byFile]);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<SearchSimilarDetail>).detail;
      if (!d?.fileId) return;
      setRes(null);
      void byFileId(d.fileId, d.name);
      document.querySelector(".fx-center")?.scrollTo({ top: 0, behavior: "smooth" });
    };
    window.addEventListener(SEARCH_SIMILAR_EVENT, on);
    return () => window.removeEventListener(SEARCH_SIMILAR_EVENT, on);
  }, [byFileId]);
  // Chưa tìm gì → duyệt toàn bộ tệp (BrowseAll): "Tất cả" chia mục theo loại; ảnh / video dạng lưới, bấm mở xem chi tiết.
  const browseCat = BROWSE_CAT[kind] ?? null;
  const browseable = !kind || Boolean(browseCat);

  const remember = (query: string) => {
    const next = [query, ...recent.filter((x) => x.toLowerCase() !== query.toLowerCase())].slice(0, RECENT_MAX);
    setRecent(next);
    try {
      localStorage.setItem(recentKey(fx.caseId ?? ""), JSON.stringify(next));
    } catch {
      /* trình duyệt chặn lưu — chỉ mất lịch sử */
    }
  };
  const forget = () => {
    setRecent([]);
    try {
      localStorage.removeItem(recentKey(fx.caseId ?? ""));
    } catch {
      /* bỏ qua */
    }
  };

  const run = async (query = q, o: { from?: string; to?: string; bookmarked?: boolean; person?: FacePerson | null } = {}) => {
    const text = query.trim();
    if (!text) return;
    const f = o.from ?? from;
    const t = o.to ?? to;
    const b = o.bookmarked ?? bookmarked;
    const pr = o.person === undefined ? person : o.person;
    setBusy(true);
    setErr(null);
    try {
      const u = new URLSearchParams({ q: text });
      if (fx.sourceFilter) u.set("sourceId", fx.sourceFilter);
      if (f) u.set("from", new Date(f).toISOString());
      if (t) u.set("to", new Date(new Date(t).getTime() + 86_400_000).toISOString());
      if (b) u.set("bookmarked", "1");
      if (pr) u.set("personId", pr.id);
      // Chưa chọn vụ án (Tất cả dự án) → tìm trong mọi vụ án được xem.
      setRes(await api<Res>(fx.caseId ? `/cases/${fx.caseId}/search?${u}` : `/search?${u}`));
      img.clear();
      setAsked(text);
      remember(text);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- tìm lần đầu khi mở từ thanh công cụ
    if (initial) void run(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ chạy khi câu tìm trên URL / hồ sơ / nguồn đổi
  }, [initial, fx.caseId, fx.sourceFilter]);

  const counts = useMemo(() => Object.fromEntries((res?.groups ?? []).map((g) => [g.kind, g.items.length])), [res]);
  const total = res ? res.groups.reduce((a, g) => a + g.items.length, 0) : 0;
  const groups = (res?.groups ?? []).filter((g) => !kind || g.kind === kind);
  const shownFiles = !kind || kind === "files" ? (res?.files ?? []) : [];
  const terms = asked.split(/[,;]+|\s+/).filter(Boolean);
  const visual = groups.length > 0 && groups.every((g) => g.kind === "image" || g.kind === "video");
  const filtersOn = Boolean(from || to || bookmarked || person);

  const pick = (text: string) => {
    setQ(text);
    void run(text);
  };
  const clearAll = () => {
    setQ("");
    setRes(null);
    setAsked("");
    setKind("");
    setTopic("");
    inputRef.current?.focus();
  };
  const resetToStart = () => {
    setFrom("");
    setTo("");
    setBookmarked(false);
    setPerson(null);
    setErr(null);
    clearAll();
  };
  // ↑ ↓ giữa các kết quả, giống bảng lệnh của các công cụ quen dùng.
  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const all = [...(listRef.current?.querySelectorAll<HTMLButtonElement>("[data-hit]") ?? [])];
    if (!all.length) return;
    e.preventDefault();
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowUp" && i <= 0) {
      inputRef.current?.focus();
      return;
    }
    const n = e.key === "ArrowDown" ? Math.min(all.length - 1, i + 1) : i - 1;
    all[n]?.focus();
    all[n]?.scrollIntoView({ block: "nearest" });
  };

  return (
    <div className="df-search-layout">
    <div className="fx-page fx-sx">
      <form
        className={`fx-sx-bar ${busy ? "is-busy" : ""}`}
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <label className="fx-sx-input">
          {busy ? <Loader2 size={20} className="vv-spin" aria-hidden /> : <Search size={20} aria-hidden />}
          <input
            ref={inputRef}
            aria-label="Nội dung cần tìm"
            placeholder="Tìm mọi thứ trong hồ sơ — mô tả bằng lời, VD: ảnh chụp màn hình chuyển khoản"
            value={q}
            onChange={(e) => {
              const v = e.target.value;
              setQ(v);
              if (!v.trim()) {
                setRes(null);
                setAsked("");
                setErr(null);
              }
            }}
            onPaste={(e) => {
              const f = imageFrom(e.clipboardData.items, e.clipboardData.files);
              if (f) {
                e.preventDefault();
                pickImage(f);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                listRef.current?.querySelector<HTMLButtonElement>("[data-hit]")?.focus();
              }
            }}
          />
          {q && (
            <button type="button" className="fx-sx-clear" aria-label="Xoá nội dung tìm" title="Xoá" onClick={clearAll}>
              <X size={15} aria-hidden />
            </button>
          )}
          <InfoTip label="Cách tìm">
            Tìm cùng lúc theo <b>từ khoá</b> (không phân biệt dấu) và theo <b>ý nghĩa</b> — viết như nói chuyện cũng được. Dấu phẩy = “hoặc”. Phạm vi: mô tả ảnh, chữ AI đọc trong
            ảnh, toàn văn tài liệu, phiên âm ghi âm / video, khung hình video, tin nhắn, email, lịch sử web.
          </InfoTip>
        </label>
          <button
            type="button"
            className={`fx-isx-cam ${camOpen || imgOn ? "is-on" : ""}`}
            aria-label="Tìm bằng hình ảnh"
            title="Tìm bằng hình ảnh — tải lên, kéo thả hoặc dán ảnh"
            aria-expanded={camOpen}
            onClick={() => setCamOpen((o) => !o)}
          >
            <Camera size={17} aria-hidden /> Tìm bằng ảnh
          </button>
        <button type="button" className="fx-isx-cam df-advanced" aria-expanded={advanced} onClick={() => (setCamOpen(false),setAdvanced(!advanced))}>Bộ lọc nâng cao{filtersOn ? " •" : ""}</button>
        {camOpen && <ImageSearchPanel onPick={pickImage} onClose={() => setCamOpen(false)} />}
        <button type="submit" className="fx-sx-go" disabled={busy || !q.trim()} aria-label="Tìm">
          <span>Tìm</span>
          <CornerDownLeft size={14} aria-hidden />
        </button>
      </form>

      {(advanced) && <div className="fx-sx-filters">
        <div className="fx-sx-opts">
          <span className={`fx-sx-range ${from || to ? "is-on" : ""}`} role="group" aria-label="Khoảng thời gian ghi nhận">
            <CalendarRange size={14} aria-hidden />
            <input
              type="date"
              aria-label="Từ ngày"
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
                if (res) void run(asked, { from: e.target.value });
              }}
            />
            <span aria-hidden>→</span>
            <input
              type="date"
              aria-label="Đến ngày"
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
                if (res) void run(asked, { to: e.target.value });
              }}
            />
          </span>
          <IconBtn
            size="sm"
            icon={<Bookmark size={14} aria-hidden fill={bookmarked ? "currentColor" : "none"} />}
            label={bookmarked ? "Đang chỉ tìm dữ liệu đã đánh dấu" : "Chỉ tìm dữ liệu đã đánh dấu"}
            pressed={bookmarked}
            onClick={() => {
              setBookmarked(!bookmarked);
              if (res) void run(asked, { bookmarked: !bookmarked });
            }}
          />
          {filtersOn && (
            <button
              type="button"
              className="fx-sx-reset"
              onClick={() => {
                setFrom("");
                setTo("");
                setBookmarked(false);
                setPerson(null);
                if (res) void run(asked, { from: "", to: "", bookmarked: false, person: null });
              }}
            >
              <X size={12} aria-hidden /> Bỏ lọc
            </button>
          )}
        </div>
      </div>}
      <ErrorBox error={err} />
      {imgOn && <ImageResults st={img.st} onClear={img.clear} onRetry={() => (img.clear(), setCamOpen(true))} />}

      {!res && !busy && !imgOn && (
        <div className="fx-sx-start fx-sx-start--all">
          {!fx.caseId ? (
            browseable ? (
              <BrowseAll kind={browseCat} personId={null} onKind={setKind} onError={setErr} />
            ) : (
              <p className="fx-muted fx-sx-all-note">{KIND[kind]?.label} không lưu thành tệp riêng — gõ từ khoá để tìm trong {KIND[kind]?.label.toLowerCase()}.</p>
            )
          ) : kind === "image" && IMAGE_LABEL_FILTERS.some(f => f.key === topic) ? (
            <FilteredImages key={topic} mode="label" labelKey={topic} title={IMAGE_LABEL_FILTERS.find(f => f.key === topic)?.label} immediate />
          ) : kind === "image" && topic === "faces" ? (
            album ? (
              <>
                <FaceAlbumHead p={album} onBack={() => setAlbum(null)} />
                <BrowseAll kind="image" personId={album.id} onKind={() => undefined} onError={setErr} />
              </>
            ) : (
              <ImagesByFace onOpen={setAlbum} />
            )
          ) : browseable ? (
            <>
              <BrowseAll kind={browseCat} personId={person?.id ?? null} onKind={setKind} onError={setErr} />
            </>
          ) : (
            <p className="fx-muted fx-sx-all-note">{KIND[kind]?.label} không lưu thành tệp riêng — gõ từ khoá để tìm trong {KIND[kind]?.label.toLowerCase()}.</p>
          )}
          {recent.length > 0 && (
            <div className="fx-sx-sugg">
              <span className="fx-sx-sugg-h">
                <History size={13} aria-hidden /> Gần đây
                <button type="button" className="fx-sx-reset" onClick={forget}>
                  Xoá
                </button>
              </span>
              <div className="fx-sx-sugg-row">
                {recent.map((x) => (
                  <button key={x} type="button" className="fx-sx-pill" onClick={() => pick(x)}>
                    <Clock size={12} aria-hidden /> {x}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="fx-sx-sugg">
            <span className="fx-sx-sugg-h">
              <Sparkles size={13} aria-hidden /> Thử tìm
            </span>
            <div className="fx-sx-sugg-row">
              {EXAMPLES.map((x) => (
                <button key={x} type="button" className="fx-sx-pill" onClick={() => pick(x)}>
                  {x}
                </button>
              ))}
            </div>
          </div>
          <p className="fx-sx-keys" aria-hidden>
            <kbd>/</kbd> mở ô tìm · <kbd>↓</kbd> <kbd>↑</kbd> chọn kết quả · <kbd>Enter</kbd> mở
          </p>
        </div>
      )}

      {busy && !res && (
        <SxLoading text={`Đang tìm “${q.trim()}”…`} />
      )}

      {res && (
        <>
          <div className="fx-sx-sum">
            <span className="fx-sx-sum-main">
              <b>{fmtNum(total + res.files.length)}</b> kết quả cho “<span className="fx-sx-q">{asked}</span>”
              {busy ? <SxLoading inline text="Đang tìm lại…" /> : <span className="fx-muted"> · {res.tookMs >= 1000 ? `${(res.tookMs / 1000).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} giây` : `${fmtNum(res.tookMs)} ms`}</span>}
            </span>
            <span className="fx-sx-legend" aria-label="Chú giải">
              <span title="Khớp đúng từ khoá">
                <Type size={12} aria-hidden /> từ khoá
              </span>
              <span title="Khớp theo ý nghĩa (tìm ngữ nghĩa)">
                <Sparkles size={12} aria-hidden /> ý nghĩa
              </span>
              <span className="is-ai" title="Chữ do AI sinh ra — mở bản gốc để đối chiếu">
                <span className="fx-sx-ai-dot" aria-hidden /> chữ AI
              </span>
            </span>
            <span className="fx-igroup" role="group" aria-label="Kiểu xem">
              <IconBtn size="sm" icon={<X size={14} aria-hidden />} label="Quay lại từ đầu" onClick={resetToStart} />
              <IconBtn size="sm" icon={<List size={14} aria-hidden />} label="Xem dạng danh sách" pressed={view === "list"} onClick={() => setView("list")} />
              <IconBtn size="sm" icon={<LayoutGrid size={14} aria-hidden />} label="Xem ảnh / video dạng lưới" pressed={view === "grid"} onClick={() => setView("grid")} />
            </span>
          </div>

          <div className={`fx-sx-results ${busy ? "is-stale" : ""}`} ref={listRef} onKeyDown={onListKey}>
            {groups.map((g) => {
              const km = kindOf(g.kind);
              const grid = view === "grid" && (g.kind === "image" || g.kind === "video");
              return (
                <section key={g.kind} id={`fx-q-${g.kind}`} className="fx-sx-group" aria-label={km.label}>
                  <h3 className="fx-sx-group-h" style={{ ["--k" as string]: km.color }}>
                    <km.icon size={15} aria-hidden /> {km.label}
                    <span className="fx-sx-group-n">{fmtNum(g.items.length)}</span>
                  </h3>
                  {grid ? (
                    <Gallery items={g.items.map(toMedia)} />
                  ) : (
                    <ul className="fx-sx-list">
                      {g.items.map((it) => (
                        <li key={keyOf(it)}>
                          <Hit it={it} terms={terms} />
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}

            {shownFiles.length > 0 && (
              <section id="fx-q-files" className="fx-sx-group" aria-label="Tên tệp">
                <h3 className="fx-sx-group-h">
                  <FileSearch size={15} aria-hidden /> Khớp tên / đường dẫn tệp
                  <span className="fx-sx-group-n">{fmtNum(shownFiles.length)}</span>
                </h3>
                <ul className="fx-sx-list">
                  {shownFiles.map((f) => (
                    <li key={f.id}>
                      <button type="button" data-hit className={`fx-sx-hit fx-sx-file ${fx.selection?.id === f.id ? "is-selected" : ""}`} onClick={() => {
                          if (!fx.caseId && f.case_id) fx.go("search", { case: f.case_id });
                          fx.select({ kind: "file", id: f.id });
                        }}>
                        <span className="fx-sx-ico" style={{ ["--k" as string]: CAT_COLOR[f.category ?? "unknown"] ?? CAT_COLOR.other }} aria-hidden>
                          <FileText size={16} />
                        </span>
                        <span className="fx-sx-main">
                          <span className="fx-sx-title">
                            <Marked text={f.name} terms={terms} />
                          </span>
                          <span className="fx-sx-path" title={f.path}>
                            {f.path}
                          </span>
                        </span>
                        <span className="fx-sx-file-meta">
                          {CATEGORY_LABEL[f.category ?? "unknown"]} · {fmtBytes(f.size_bytes)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {!total && !res.files.length && (
              <div className="fx-sx-none">
                <Search size={24} aria-hidden />
                <p>
                  Không thấy dữ liệu khớp “<b>{asked}</b>”.
                </p>
                <ul>
                  <li>Bớt từ, hoặc mô tả theo cách khác</li>
                  {filtersOn && <li>Bỏ bộ lọc thời gian / đánh dấu</li>}
                  {fx.sourceFilter && <li>Bỏ lọc nguồn trên thanh công cụ</li>}
                </ul>
                <button type="button" className="setting-btn fx-icon-btn fx-sx-back" style={{ marginTop: 8 }} title="Quay lại từ đầu" aria-label="Quay lại từ đầu" onClick={resetToStart}>
                  <X size={15} aria-hidden />
                </button>
              </div>
            )}
            {visual && view === "list" && groups.some((g) => g.items.length > 6) && (
              <button type="button" className="fx-sx-pill fx-sx-gridhint" onClick={() => setView("grid")}>
                <LayoutGrid size={13} aria-hidden /> Xem dạng lưới ảnh
              </button>
            )}
          </div>
        </>
      )}
    </div>
    <aside className="df-search-side">
        <div className="fx-sx-kinds" role="group" aria-label="Lọc theo loại dữ liệu">
          <button type="button" className={`fx-sx-kind ${!kind ? "is-on" : ""}`} aria-pressed={!kind} id="fx-sx-kind-all" onClick={() => (img.clear(), setTopic(""), setKind(""))}>
            Tất cả dữ liệu{res ? <b>{fmtNum(total + res.files.length)}</b> : null}
          </button>
          {KINDS.map((x) => {
            const n = counts[x.k] ?? 0;
            return (
              <div key={x.k}>
              <button
                type="button"
                className={`fx-sx-kind ${kind === x.k ? "is-on" : ""}`}
                aria-pressed={kind === x.k}
                disabled={Boolean(res) && !n}
                onClick={() => (img.clear(), setTopic(""), setAlbum(null), setKind(x.k))}
                style={{ ["--k" as string]: x.color }}
                title={x.label}
              >
                <x.icon size={14} aria-hidden />
                <span className="fx-sx-kind-l">{x.label}</span>
                {res ? <b>{fmtNum(n)}</b> : null}
              </button>
              {x.k === "image" && fx.caseId && <div className="df-photo-topics">
                {[{key:"faces",label:"Người và khuôn mặt"}, ...IMAGE_LABEL_FILTERS, {key:"weapon",label:"Vũ khí · từ khóa"}].map(t =>
                  <button type="button" key={t.key} aria-pressed={kind==="image" && topic===t.key} disabled={busy}
                    onClick={() => {
                      img.clear(); setErr(null); setAlbum(null); setKind("image"); setTopic(t.key);
                      setRes(null); setAsked(""); setQ("");
                      if (t.key==="weapon") pick("vũ khí, súng, dao");
                    }}>{t.label}</button>)}
              </div>}
              </div>
            );
          })}
          {res && res.files.length > 0 && (
            <button type="button" className={`fx-sx-kind ${kind === "files" ? "is-on" : ""}`} aria-pressed={kind === "files"} onClick={() => setKind(kind === "files" ? "" : "files")} title="Khớp theo tên / đường dẫn tệp">
              <FileSearch size={14} aria-hidden />
              <span className="fx-sx-kind-l">Tên tệp</span>
              <b>{fmtNum(res.files.length)}</b>
            </button>
          )}
        </div>
    </aside>
    </div>
  );
}

/** Mở đúng bản gốc của một kết quả. */
function useOpen() {
  const fx = useFx();
  return (it: Item) => {
    const art = it.ref?.artifact ? String(it.ref.artifact) : null;
    // Chế độ "Tất cả dự án": mở trong vụ án chứa kết quả (chi tiết, đánh dấu, ghi chú… đều theo vụ án).
    const c: Record<string, string> = !fx.caseId && it.case_id ? { case: it.case_id } : {};
    if (art && it.kind === "message") fx.go("messages", { ...c, thread: it.ref.thread ?? null, source: it.source_id, at: art });
    else if (art && it.kind === "email") fx.go("emails", { ...c, id: art });
    else if (art && it.kind === "web") fx.go("web-history", { ...c, q: clip(it.snippets[0], 60) ?? null });
    else if (art && it.kind === "location") fx.go("locations", { ...c, art });
    else {
      if (c.case) fx.go("search", c);
      fx.select({ kind: "file", id: it.file_id, page: it.ref?.page, time: it.ref?.start, highlight: clip(it.snippets[0], 120) });
    }
  };
}

function Thumb({ it, big }: { it: Item; big?: boolean }) {
  const km = kindOf(it.kind);
  const [broken, setBroken] = useState(false);
  if ((it.kind === "image" || it.kind === "video") && !broken)
    return (
      <span className={`fx-sx-thumb ${big ? "is-big" : ""}`}>
        {/* eslint-disable-next-line @next/next/no-img-element -- ảnh thu nhỏ dẫn xuất, tải lười */}
        <img src={`/api/cds/forensic/files/${it.file_id}/media?thumb=1`} alt="" loading="lazy" onError={() => setBroken(true)} />
        {it.kind === "video" && (
          <span className="fx-sx-thumb-badge">
            <Film size={10} aria-hidden />
            {it.ref?.start !== undefined ? fmtClock(it.ref.start) : null}
          </span>
        )}
      </span>
    );
  return (
    <span className="fx-sx-ico" style={{ ["--k" as string]: km.color }} aria-hidden>
      <km.icon size={16} />
    </span>
  );
}

function Why({ it }: { it: Item }) {
  return (
    <span className="fx-sx-why">
      {it.origins.map((o) => {
        const om = ORIGIN[o] ?? { label: o, icon: FileText };
        return (
          <span key={o} className={`fx-sx-origin ${om.ai ? "is-ai" : ""}`} title={om.ai ? `${om.label} — chữ do AI sinh ra, mở bản gốc để đối chiếu` : om.label}>
            <om.icon size={11} aria-hidden /> {om.label}
          </span>
        );
      })}
      <span className="fx-sx-match">
        {it.match.includes("keyword") && (
          <span title="Khớp đúng từ khoá">
            <Type size={11} aria-hidden /> từ khoá
          </span>
        )}
        {it.match.includes("semantic") && (
          <span title="Khớp theo ý nghĩa">
            <Sparkles size={11} aria-hidden /> ý nghĩa
          </span>
        )}
      </span>
    </span>
  );
}

function Score({ v }: { v: number }) {
  const p = Math.max(0, Math.min(1, v));
  return (
    <span className="fx-sx-score" title={`Độ khớp ${Math.round(p * 100)}%`} aria-label={`Độ khớp ${Math.round(p * 100)}%`}>
      {[0.2, 0.4, 0.6, 0.8].map((t) => (
        <i key={t} className={p >= t ? "is-on" : ""} />
      ))}
    </span>
  );
}

function Meta({ it }: { it: Item }) {
  const fx = useFx();
  const src = fx.sources.find((s) => s.id === it.source_id);
  const bits: ReactNode[] = [];
  if (it.ref?.page) bits.push(<span key="p">trang {it.ref.page}</span>);
  if (it.ref?.start !== undefined && it.kind !== "video")
    bits.push(
      <span key="s" className="mono">
        {fmtClock(it.ref.start)}
      </span>
    );
  if (it.ref?.artifact && it.ref.ts) bits.push(<span key="t">{fmtTime(it.ref.ts)}</span>);
  else if (it.taken_at) bits.push(<span key="c">{fmtTime(it.taken_at)}</span>);
  if (src)
    bits.push(
      <span key="src" className="mono" title={src.name}>
        {src.code}
      </span>
    );
  if (!fx.caseId && it.case_code)
    bits.push(
      <span key="case" className="mono" title="Vụ án chứa kết quả">
        {it.case_code}
      </span>
    );
  return <span className="fx-sx-meta">{bits}</span>;
}

function Hit({ it, terms }: { it: Item; terms: string[] }) {
  const fx = useFx();
  const open = useOpen();
  const on = fx.selection?.id === it.file_id;
  return (
    <button type="button" data-hit className={`fx-result fx-sx-hit ${on ? "is-selected" : ""}`} onClick={() => open(it)} title={it.path}>
      <Thumb it={it} />
      <span className="fx-sx-main">
        <span className="fx-sx-top">
          <span className="fx-sx-title">{it.name}</span>
          <Meta it={it} />
        </span>
        {it.snippets.slice(0, 2).map((s, i) => (
          <span key={i} className="fx-result-snip fx-sx-snip">
            <Marked text={s} terms={terms} />
          </span>
        ))}
        <Why it={it} />
      </span>
      <span className="fx-sx-side">
        <Score v={it.score} />
        <ChevronRight size={15} aria-hidden className="fx-sx-go" />
      </span>
    </button>
  );
}

type FacePerson = { id: string; seq: number; label: string | null; image_count: number; cover_face_id: string };

/** Khuôn mặt dạng ALBUM: mỗi nhân vật là 1 album (ảnh bìa = khuôn mặt rõ nhất), phân nhóm.
 *  Bấm album → xem chi tiết: toàn bộ ảnh / video có khuôn mặt đó (BrowseAll lọc personId). */
type FaceRow = FacePerson & { face_count?: number; first_seen?: string | null; last_seen?: string | null; verified_at?: string | null };
const FACE_MANY = 10;
function useCasePersons() {
  const fx = useFx();
  const key = fx.caseId ?? "";
  const [st, setSt] = useState<{ key: string; list: FaceRow[] | null; err: string | null }>({ key: "", list: null, err: null });
  useEffect(() => {
    if (!key) return;
    let alive = true;
    api<{ persons: FaceRow[] }>(`/cases/${key}/persons?limit=500`)
      .then((r) => alive && setSt({ key, list: r.persons, err: null }))
      .catch((e) => alive && setSt({ key, list: null, err: (e as Error).message }));
    return () => {
      alive = false;
    };
  }, [key]);
  return st.key === key ? st : { key, list: null, err: null };
}
const FACE_ROW_N = 12;
/** Hình ảnh theo khuôn mặt: mỗi người 1 hàng — tiêu đề (ảnh mặt + tên định danh) rồi danh sách ảnh của người đó. */
const IMAGE_LABEL_FILTERS = [
  { key: "fin.qr", label: "Mã QR" },
  { key: "fin.transfer", label: "Chuyển khoản" },
  { key: "fin.receipt", label: "Biên lai" },
  { key: "fin.cash", label: "Tiền mặt" },
  { key: "doc.id_card", label: "CCCD / CMND" },
  { key: "doc.printed", label: "Văn bản" },
  { key: "scr.screenshot", label: "Chụp màn hình" },
  { key: "scr.chat", label: "Tin nhắn" },
  { key: "obj.car", label: "Ô tô" },
  { key: "obj.motorbike", label: "Xe máy" },
] as const;

function ImagesByFace({ onOpen }: { onOpen: (p: FacePerson) => void }) {
  const fx = useFx();
  const { list, err } = useCasePersons();
  const [term, setTerm] = useState("");
  const [group, setGroup] = useState("all");
  const [noFaceCount, setNoFaceCount] = useState<number | null>(null);
  useEffect(() => {
    if (!fx.caseId) return;
    let alive = true;
    const u = new URLSearchParams({ category: "image", noPerson: "1", counts: "1" });
    if (fx.sourceFilter) u.set("sourceId", fx.sourceFilter);
    api<{ counts: { category: string; n: number }[] }>(`/cases/${fx.caseId}/files?${u}`)
      .then((r) => alive && setNoFaceCount(r.counts.find((c) => c.category === "image")?.n ?? 0))
      .catch(() => alive && setNoFaceCount(null));
    return () => {
      alive = false;
    };
  }, [fx.caseId, fx.sourceFilter]);
  const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
  const groups = useMemo(() => {
    const all = (list ?? []).filter((p) => !term || fold(personName(p)).includes(fold(term)));
    const rest = all.filter((p) => !p.label?.trim());
    return [
      { k: "named", label: "Đã đặt tên", items: all.filter((p) => p.label?.trim()) },
      { k: "many", label: "Xuất hiện nhiều", items: rest.filter((p) => p.image_count >= FACE_MANY) },
      { k: "few", label: "Xuất hiện ít", items: rest.filter((p) => p.image_count < FACE_MANY) },
    ];
  }, [list, term]);
  const total = groups.reduce((a, g) => a + g.items.length, 0);
  const shown = groups.filter((g) => group === "all" || g.k === group).flatMap((g) => g.items);
  if (err) return <p className="setting-error">{err}</p>;
  const activeLabel = group.startsWith("label:") ? IMAGE_LABEL_FILTERS.find((f) => `label:${f.key}` === group) ?? null : null;
  const tabs = [
    { k: "all", label: "Tất cả", n: total, disabled: false, loading: false },
    ...groups.map((g) => ({ k: g.k, label: g.label, n: g.items.length, disabled: !g.items.length, loading: false })),
    { k: "other", label: "Khác", n: noFaceCount ?? 0, disabled: noFaceCount === 0, loading: noFaceCount === null },
  ];
  const isFaceTab = group !== "other" && !activeLabel;
  return (
    <section className="fx-sx-byface" aria-label="Hình ảnh theo khuôn mặt">
      <header className="fx-sx-ibar">
        <h3 className="fx-sx-falb-h">
          <ScanFace size={16} aria-hidden /> Khuôn mặt
          <span>{list ? fmtNum(list.length) : "…"}</span>
        </h3>
        <div className="fx-sx-falb-tabs" role="tablist" aria-label="Nhóm ảnh">
          {tabs.map((t) => (
            <button key={t.k} type="button" role="tab" aria-selected={group === t.k} className={group === t.k ? "is-on" : ""} onClick={() => setGroup(t.k)} disabled={t.disabled}>
              {t.label} <b>{t.loading ? "…" : fmtNum(t.n)}</b>
            </button>
          ))}
        </div>
        {isFaceTab && (
          <label className="fx-sx-falb-q">
            <Search size={13} aria-hidden />
            <input placeholder="Tìm tên…" value={term} onChange={(e) => setTerm(e.target.value)} aria-label="Tìm khuôn mặt theo tên" />
          </label>
        )}
      </header>
      {group === "other" ? (
        <FilteredImages key="other" mode="noface" immediate />
      ) : activeLabel ? (
        <FilteredImages key={activeLabel.key} mode="label" labelKey={activeLabel.key} title={activeLabel.label} immediate />
      ) : !list ? (
        <SxLoading row text="Đang tải khuôn mặt…" />
      ) : !list.length ? (
        <p className="fx-muted fx-sx-face-empty">Hồ sơ chưa có khuôn mặt nào được nhận diện.</p>
      ) : !shown.length ? (
        <p className="fx-muted fx-sx-face-empty">Không có khuôn mặt khớp.</p>
      ) : (
        <ul className="fx-sx-frows">
          {shown.map((p) => (
            <FaceImageRow key={p.id} p={p} onOpen={() => onOpen(p)} />
          ))}
        </ul>
      )}
      {list && group === "all" && !term && <FilteredImages key="all-tail" mode="noface" />}
    </section>
  );
}
/** Một khuôn mặt: tiêu đề (ảnh mặt + tên định danh) + danh sách ảnh. Chỉ tải ảnh khi hàng cuộn tới gần. */
function FaceImageRow({ p, onOpen }: { p: FaceRow; onOpen: () => void }) {
  const fx = useFx();
  const ref = useRef<HTMLLIElement>(null);
  const [seen, setSeen] = useState(false);
  const [files, setFiles] = useState<MediaLite[] | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver((e) => e[0]?.isIntersecting && setSeen(true), { rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  useEffect(() => {
    if (!seen || !fx.caseId) return;
    let alive = true;
    const u = new URLSearchParams({ limit: String(FACE_ROW_N), category: "image", sort: "time", personId: p.id });
    if (fx.sourceFilter) u.set("sourceId", fx.sourceFilter);
    api<{ files: MediaLite[] }>(`/cases/${fx.caseId}/files?${u}`)
      .then((r) => alive && setFiles(r.files))
      .catch(() => alive && setFiles([]));
    return () => {
      alive = false;
    };
  }, [seen, fx.caseId, fx.sourceFilter, p.id]);
  return (
    <li ref={ref} className="fx-sx-frow">
      <button type="button" className="fx-sx-frow-head" onClick={onOpen} title={`Xem tất cả ảnh của ${personName(p)}`}>
        {/* eslint-disable-next-line @next/next/no-img-element -- ảnh cắt khuôn mặt từ API */}
        <img src={faceImg(p.cover_face_id)} alt="" loading="lazy" />
        <span className="fx-sx-frow-t">
          <b>{personName(p)}</b>
          <span className="fx-muted">
            {fmtNum(p.image_count)} ảnh{p.face_count ? ` · ${fmtNum(p.face_count)} lần xuất hiện` : ""}
          </span>
        </span>
        <span className="fx-sx-frow-all">
          Xem tất cả <ChevronRight size={14} aria-hidden />
        </span>
      </button>
      <div className="fx-sx-frow-imgs">{!files ? <SxLoading inline text="Đang tải ảnh…" /> : <Gallery items={files} />}</div>
    </li>
  );
}
/** Cuối danh sách: ảnh không nhận diện được khuôn mặt của ai (không có mặt, hoặc mặt chưa gom nhóm). Tải khi cuộn tới, "Tải thêm" theo trang. */
const NOFACE_PAGE = 60;
function FilteredImages({
  mode,
  labelKey,
  title,
  immediate = false,
}: {
  mode: "noface" | "label";
  labelKey?: string;
  title?: string;
  immediate?: boolean;
}) {
  const fx = useFx();
  const ref = useRef<HTMLElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(immediate);
  const [total, setTotal] = useState<number | null>(null);
  const [page, setPage] = useState<{ files: MediaLite[]; next: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver((e) => e[0]?.isIntersecting && setSeen(true), { rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  const params = useCallback(
    (extra: Record<string, string>) => {
      const u = new URLSearchParams({ category: "image", ...extra });
      if (mode === "noface") u.set("noPerson", "1");
      if (mode === "label" && labelKey) u.set("label", labelKey);
      if (fx.sourceFilter) u.set("sourceId", fx.sourceFilter);
      return u;
    },
    [mode, labelKey, fx.sourceFilter]
  );
  const load = useCallback(
    async (cursor?: string | null) => {
      if (!fx.caseId) return;
      setBusy(true);
      try {
        const r = await api<{ files: MediaLite[]; nextCursor: string | null }>(`/cases/${fx.caseId}/files?${params({ limit: String(NOFACE_PAGE), sort: "time", ...(cursor ? { cursor } : {}) })}`);
        setPage((p) => ({ files: cursor && p ? [...p.files, ...r.files] : r.files, next: r.nextCursor }));
      } catch {
        setPage((p) => p ?? { files: [], next: null });
      } finally {
        setBusy(false);
      }
    },
    [fx.caseId, params]
  );
  useEffect(() => {
    const el = moreRef.current;
    if (!el || !page?.next || busy) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) void load(page.next);
      },
      { rootMargin: "400px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [page?.next, busy, load]);
  useEffect(() => {
    if (!seen || !fx.caseId) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- nạp trang đầu khi cuộn tới / đổi hồ sơ
    void load();
    api<{ counts: { category: string; n: number }[] }>(`/cases/${fx.caseId}/files?${params({ counts: "1" })}`)
      .then((r) => setTotal(r.counts.find((c) => c.category === "image")?.n ?? 0))
      .catch(() => setTotal(null));
  }, [seen, fx.caseId, load, params]);
  if (page && !page.files.length && !busy) return null;
  return (
    <section ref={ref} className="fx-sx-frow fx-sx-noface" aria-label="Ảnh không nhận diện được khuôn mặt">
      <div className="fx-sx-frow-head fx-sx-noface-head">
        <span className="fx-sx-noface-ico" aria-hidden>
          <ImageIcon size={20} />
        </span>
        <span className="fx-sx-frow-t">
          <b>{mode === "label" && title ? title : "Ảnh không nhận diện được khuôn mặt"}</b>
          <span className="fx-muted">
            {mode === "label"
              ? total === null
                ? "Đang đếm số ảnh…"
                : `${fmtNum(total)} ảnh khớp nhãn ${title ?? labelKey ?? ""}`
              : total === null
                ? "Không có khuôn mặt, hoặc khuôn mặt chưa được gom vào nhân vật nào"
                : `${fmtNum(total)} ảnh · không có khuôn mặt, hoặc khuôn mặt chưa được gom vào nhân vật nào`}
          </span>
        </span>
      </div>
      {!page ? <SxLoading inline text="Đang tải ảnh…" /> : <Gallery items={page.files} />}
      {page?.next && (
        <div ref={moreRef} className="fx-mgal-more" style={{ minHeight: 24 }}>
          {busy && <SxLoading inline text="Đang tải thêm…" />}
        </div>
      )}
    </section>
  );
}
/** Trang 1 khuôn mặt — thẻ tiêu đề: nút quay lại, ảnh mặt lớn, tên định danh + trạng thái, các số liệu dạng ô, thao tác bên phải. */
function FaceAlbumHead({ p, onBack }: { p: FacePerson; onBack: () => void }) {
  const fx = useFx();
  const r = p as FaceRow;
  const named = Boolean(p.label?.trim());
  const month = (t?: string | null) => {
    const d = t ? new Date(t) : null;
    return d && !Number.isNaN(d.getTime()) ? `${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}` : null;
  };
  const from = month(r.first_seen);
  const to = month(r.last_seen);
  const stats: { k: string; icon: ReactNode; v: string; l: string }[] = [
    { k: "img", icon: <ImageIcon size={15} aria-hidden />, v: fmtNum(p.image_count), l: "ảnh / video" },
    ...(r.face_count ? [{ k: "face", icon: <ScanFace size={15} aria-hidden />, v: fmtNum(r.face_count), l: "lần xuất hiện" }] : []),
    ...(from ? [{ k: "time", icon: <CalendarRange size={15} aria-hidden />, v: from === to || !to ? from : `${from} → ${to}`, l: "khoảng thời gian chụp" }] : []),
  ];
  return (
    <header className="fx-sx-fhero">
      <div className="fx-sx-fhero-card">
        <button type="button" className="fx-sx-fhero-back" onClick={onBack} aria-label="Quay lại danh sách khuôn mặt" title="Quay lại danh sách khuôn mặt">
          <ChevronLeft size={18} aria-hidden />
        </button>
        {/* eslint-disable-next-line @next/next/no-img-element -- ảnh cắt khuôn mặt từ API */}
        <img className="fx-sx-fhero-av" src={faceImg(p.cover_face_id)} alt="" />
        <div className="fx-sx-fhero-main">
          <div className="fx-sx-fhero-name">
            <h2>{personName(p)}</h2>
            <span className={`fx-sx-fhero-tag ${named ? "is-named" : ""}`}>{named ? "Đã định danh" : "Chưa định danh"}</span>
          </div>
          <ul className="fx-sx-fhero-stats">
            {stats.map((x) => (
              <li key={x.k}>
                {x.icon}
                <b>{x.v}</b>
                <span>{x.l}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="fx-sx-fhero-acts">
          <button type="button" className="setting-btn setting-btn--primary fx-btn-sm" onClick={() => fx.go("faces", { person: p.id })}>
            <ScanFace size={14} aria-hidden /> {named ? "Mở trong Nhân vật" : "Đặt tên trong Nhân vật"}
          </button>
        </div>
      </div>
    </header>
  );
}
