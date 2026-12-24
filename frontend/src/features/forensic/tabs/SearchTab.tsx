"use client";

/**
 * Tìm kiếm toàn hồ sơ: một ô tìm lớn → kết quả gom theo loại, lọc loại tức thì (không gọi lại máy chủ), xem dạng danh sách
 * hoặc lưới ảnh. Mỗi kết quả cho biết KHỚP Ở ĐÂU (mô tả AI, chữ trong ảnh, toàn văn, phiên âm…) và KHỚP THẾ NÀO (từ khoá / ý
 * nghĩa). Phím ↑ ↓ chuyển kết quả, Enter mở. Lịch sử tìm gần đây nhớ theo hồ sơ trên trình duyệt.
 */
import { useCallback, useEffect, useMemo, useRef, useState, Fragment, type KeyboardEvent, type ReactNode } from "react";
import { useBack } from "../../../back";
import { ChonMuc, useL } from "../../../components/chuan";
import {
  AudioLines,
  Bookmark,
  Camera,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Clock,
  ScanFace,
  FileSearch,
  FileText,
  Film,
  Globe,
  History,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  List,
  Loader2,
  Mail,
  MapPin,
  MessageSquare,
  ListFilter,
  ScanText,
  Search,
  Smartphone,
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

const KINDS: { k: string; label: string; en: string; m: string; icon: LucideIcon; color: string }[] = [
  { k: "image", label: "Hình ảnh", en: "Images", m: "anh", icon: ImageIcon, color: CAT_COLOR.image },
  { k: "video", label: "Video", en: "Video", m: "video", icon: Film, color: CAT_COLOR.video },
  { k: "document", label: "Tài liệu", en: "Documents", m: "tailieu", icon: FileText, color: CAT_COLOR.document },
  { k: "audio", label: "Âm thanh", en: "Audio", m: "am", icon: AudioLines, color: CAT_COLOR.audio },
  { k: "message", label: "Tin nhắn", en: "Messages", m: "tin", icon: MessageSquare, color: "#f472b6" },
  { k: "email", label: "Email", en: "Email", m: "khac", icon: Mail, color: CAT_COLOR.email },
  { k: "web", label: "Lịch sử web", en: "Web history", m: "khac", icon: Globe, color: CAT_COLOR.database },
  { k: "location", label: "Lịch sử bản đồ", en: "Map history", m: "khac", icon: MapPin, color: "#06b6d4" },
];
const KIND = Object.fromEntries(KINDS.map((x) => [x.k, x]));
/** Loại trên thanh lọc → category của bảng tệp (chế độ xem toàn bộ). Tin nhắn / web không phải tệp. */
const BROWSE_CAT: Record<string, string> = { image: "image", video: "video", document: "document", audio: "audio", email: "email" };
const kindOf = (k: string) => KIND[k] ?? { k, label: k, en: k, m: "khac", icon: FileText, color: "var(--text3)" };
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
  const t = useL(), L = t.L;
  const [tep, setTep] = useState<Record<string, number> | null>(null);
  const [nhanTin, setNhanTin] = useState<number | null>(null);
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
      document.querySelector(".kq")?.scrollTo({ top: 0, behavior: "smooth" });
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
    const me = ++luot.current;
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
      const r = await api<Res>(fx.caseId ? `/cases/${fx.caseId}/search?${u}` : `/search?${u}`);
      if (me !== luot.current) return;
      setRes(r);
      img.clear();
      setAsked(text);
      remember(text);
    } catch (e) {
      if (me === luot.current) setErr((e as Error).message);
    } finally {
      if (me === luot.current) setBusy(false);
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
  // Số thứ tự lượt tìm: câu trả lời của lượt đã bị lùi / thay bằng lượt khác thì bỏ.
  const luot = useRef(0);
  const clearAll = () => {
    luot.current++;
    setBusy(false);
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
  // Nút quay lại trên thanh đầu: lùi các màn con của trang này trước, về đúng màn lúc mới vào.
  const entryKind = kindParam ?? "";
  useBack(
    album ? () => setAlbum(null)
      : imgOn && !sample ? () => img.clear()
      : kind !== entryKind || topic ? () => { setTopic(""); setKind(entryKind); }
      : (initial ? asked !== initial : busy || !!res) ? () => { resetToStart(); setKind(entryKind); }
      : null,
  );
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

  const so = (x: number) => t.so(x);
  const muc = (k: string, ten: string, Ic: LucideIcon, m: string, n?: number) => (
    <button type="button" className="muc" key={k} aria-current={kind === k && !topic ? "true" : undefined} disabled={Boolean(res) && Boolean(k) && !n}
      onClick={() => (img.clear(), setTopic(""), setAlbum(null), setKind(k))} style={m ? { ["--m" as string]: `var(--${m})` } : undefined}>
      <Ic size={16} aria-hidden />
      <span className="cat">{ten}</span>
      {n !== undefined && <span className="so">{so(n)}</span>}
    </button>
  );
  const chuDe = (key: string, ten: string) => (
    <button type="button" className="muc con" key={key} aria-current={kind === "image" && topic === key ? "true" : undefined} disabled={busy}
      onClick={() => {
        img.clear(); setErr(null); setAlbum(null); setKind("image"); setTopic(key);
        setRes(null); setAsked(""); setQ("");
        if (key === "weapon") pick("vũ khí, súng, dao");
      }}>{ten}</button>
  );
  const doiNguon = (src: string | null) => (fx.select(null), fx.go("search", { src, q: asked || q.trim() || null, kind: kind || null }));
  const nguon = fx.sources.find((x) => x.id === fx.sourceFilter);
  const tongTep = tep ? Object.values(tep).reduce((a, b) => a + b, 0) : 0;

  return (
    <>
    <div className="thanh"><h1>{L("Tìm kiếm", "Search")}</h1><span className="mo cat">
      {!fx.caseId ? L("Tìm trong mọi hồ sơ bạn được xem", "Searching every case you can view") : tep ? L(`${so(tongTep)} tệp ${nguon ? `trong ${nguon.name}` : "trong hồ sơ"}, tìm được cả theo ý nghĩa, không cần đúng từng chữ`, `${so(tongTep)} files ${nguon ? `on ${nguon.name}` : "in this case"}, meaning-based search works too`) : ""}</span></div>
    <div className="trang tim">
    <aside className="khung ben"><nav className="than" aria-label={L("Loại dữ liệu", "Data type")} style={{ padding: "6px 0" }}>
      {muc("", L("Tất cả dữ liệu", "All data"), Layers, "", res ? total + res.files.length : tep ? tongTep : undefined)}
      {KINDS.map((x) => (
        <Fragment key={x.k}>
          {muc(x.k, L(x.label, x.en), x.icon, x.m, res ? counts[x.k] ?? 0 : x.k === "message" ? (nhanTin ?? undefined) : BROWSE_CAT[x.k] && tep ? tep[BROWSE_CAT[x.k]] ?? 0 : undefined)}
          {x.k === "image" && fx.caseId && [{ key: "faces", label: "Người và khuôn mặt", en: "People and faces" }, ...IMAGE_LABEL_FILTERS, { key: "weapon", label: "Vũ khí (từ khóa)", en: "Weapons (keywords)" }].map((c) => chuDe(c.key, L(c.label, c.en)))}
        </Fragment>
      ))}
      {res && res.files.length > 0 && muc("files", L("Tên tệp", "File names"), FileSearch, "", res.files.length)}
      {fx.sources.length > 0 && <h3>{L("Thiết bị", "Devices")}</h3>}
      {fx.sources.map((x) => (
        <button type="button" className="muc" key={x.id} aria-pressed={x.id === fx.sourceFilter} aria-current={x.id === fx.sourceFilter ? "true" : undefined} onClick={() => doiNguon(x.id === fx.sourceFilter ? null : x.id)} data-hint={x.id === fx.sourceFilter ? L("Bấm để bỏ lọc", "Click to clear") : L(`Chỉ tìm trong ${x.name}`, `Search only ${x.name}`)}>
          <Smartphone size={16} aria-hidden /><span className="cat">{x.name}</span><span className="so">{so(x.file_count)}</span>
        </button>
      ))}
    </nav></aside>
    <div className="cot">
      <form
        className="hoi"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <div className="o">
          {fx.sources.length > 0 && <ChonMuc nhan={L("Phạm vi tìm", "Search scope")} c="pv" val={fx.sourceFilter ?? ""} onChon={(v) => doiNguon(v || null)} ds={[["", L("Toàn bộ vụ án", "Whole case")], ...fx.sources.map((x) => [x.id, x.name] as [string, string])]} />}
          {busy ? <Loader2 size={18} className="vv-spin" aria-hidden /> : <Search size={18} aria-hidden />}
          <input
            ref={inputRef}
            aria-label={L("Nội dung cần tìm", "What to find")}
            autoComplete="off"
            placeholder={L("Mô tả bằng lời, ví dụ: ảnh chụp màn hình chuyển khoản", "Describe it, e.g. bank transfer screenshot")}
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
            <button type="button" className="fx-sx-clear" aria-label={L("Xóa nội dung tìm", "Clear")} title={L("Xóa", "Clear")} onClick={clearAll}>
              <X size={15} aria-hidden />
            </button>
          )}
          <InfoTip label="Cách tìm">
            Tìm cùng lúc theo <b>từ khoá</b> (không phân biệt dấu) và theo <b>ý nghĩa</b> — viết như nói chuyện cũng được. Dấu phẩy = “hoặc”. Phạm vi: mô tả ảnh, chữ AI đọc trong
            ảnh, toàn văn tài liệu, phiên âm ghi âm / video, khung hình video, tin nhắn, email, lịch sử web.
          </InfoTip>
        </div>
          <button
            type="button"
            className="nut" aria-pressed={camOpen || imgOn}
            data-hint={L("Tải lên, kéo thả hoặc dán ảnh", "Upload, drop or paste an image")}
            aria-expanded={camOpen}
            onClick={() => setCamOpen((o) => !o)}
          >
            <Camera size={16} aria-hidden /> {L("Tìm bằng ảnh", "Image search")}
          </button>
        <button type="button" className="nut" aria-expanded={advanced} aria-pressed={advanced || filtersOn} onClick={() => (setCamOpen(false),setAdvanced(!advanced))}><ListFilter size={16} aria-hidden />{filtersOn ? L("Đang lọc", "Filtered") : L("Bộ lọc", "Filters")}</button>
        {camOpen && <ImageSearchPanel onPick={pickImage} onClose={() => setCamOpen(false)} />}
        <button type="submit" className="nut chinh" disabled={busy || !q.trim()}>
          {L("Tìm", "Search")}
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
      <div className="kq fx-sx">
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
            <BrowseAll kind={browseCat} personId={person?.id ?? null} onKind={setKind} onError={setErr} onCounts={setTep}>
              <HoiThoai onTong={setNhanTin} onMore={() => setKind("message")} />
            </BrowseAll>
          ) : kind === "message" ? (
            <HoiThoai full onTong={setNhanTin} />
          ) : (
            <p className="fx-muted fx-sx-all-note">{KIND[kind]?.label} không lưu thành tệp riêng — gõ từ khoá để tìm trong {KIND[kind]?.label.toLowerCase()}.</p>
          )}
          {recent.length > 0 && (
            <div className="fx-sx-sugg">
              <span className="fx-sx-sugg-h">
                <History size={13} aria-hidden /> {L("Gần đây", "Recent")}
                <button type="button" className="fx-sx-reset" onClick={forget}>
                  {L("Xóa", "Clear")}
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
              <Sparkles size={13} aria-hidden /> {L("Thử tìm", "Try")}
            </span>
            <div className="fx-sx-sugg-row">
              {EXAMPLES.map((x) => (
                <button key={x} type="button" className="fx-sx-pill" onClick={() => pick(x)}>
                  {x}
                </button>
              ))}
            </div>
          </div>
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
                  <h3 className="fx-sx-group-h" style={{ ["--k" as string]: `var(--${km.m})` }}>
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
    </div>
    </div>
    </>
  );
}

type Doan = { source_id: string; thread: string; n: number; last_ts: string | null; peers: string[]; peer_names?: string[] | null; last_body: string | null };
type Tin = { id: string; ts: string | null; direction: string | null; body: string | null; peer: string | null; peer_name?: string | null };
/** Hội thoại trong hồ sơ: danh sách, bấm một hội thoại thì đọc tin ngay tại chỗ. */
function HoiThoai({ full, onTong, onMore }: { full?: boolean; onTong: (n: number) => void; onMore?: () => void }) {
  const fx = useFx();
  const { L, so } = useL();
  const [ds, setDs] = useState<Doan[] | null>(null);
  const [mo, setMo] = useState<Doan | null>(null);
  const [tin, setTin] = useState<Tin[] | null>(null);
  const [loi, setLoi] = useState<string | null>(null);
  useBack(mo ? () => setMo(null) : null);
  useEffect(() => {
    let alive = true;
    api<{ items: Doan[] }>(`/cases/${fx.caseId}/threads?limit=1000${fx.sourceFilter ? `&sourceId=${fx.sourceFilter}` : ""}`)
      .then((r) => { if (alive) { setDs(r.items); onTong(r.items.reduce((a, x) => a + x.n, 0)); } })
      .catch((e) => alive && setLoi((e as Error).message));
    return () => { alive = false; };
  }, [fx.caseId, fx.sourceFilter, onTong]);
  useEffect(() => {
    if (!mo) return;
    let alive = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- đổi hội thoại thì bỏ tin cũ
    setTin(null);
    const u = new URLSearchParams({ kind: "message", thread: mo.thread, sourceId: mo.source_id, order: "desc", limit: "200" });
    api<{ items: Tin[] }>(`/cases/${fx.caseId}/artifacts?${u}`).then((r) => alive && setTin(r.items)).catch((e) => alive && setLoi((e as Error).message));
    return () => { alive = false; };
  }, [mo, fx.caseId]);
  const ten = (x: Doan) => x.peer_names?.find(Boolean) || x.peers.join(", ") || x.thread;
  const tong = (ds ?? []).reduce((a, x) => a + x.n, 0);
  return (
    <section className="khung" aria-label={L("Tin nhắn", "Messages")}>
      <header className="dau-khung"><MessageSquare size={15} style={{ color: "var(--tin)" }} aria-hidden /><h2 className="cat">{mo ? ten(mo) : L("Tin nhắn", "Messages")}</h2><span className="mo so">{mo ? so(mo.n) : ds && so(tong)}</span><span className="day" />
        {mo ? <button type="button" className="lk" onClick={() => setMo(null)}><ChevronLeft size={14} aria-hidden />{L("Mọi hội thoại", "All threads")}</button>
          : onMore && ds && ds.length > 0 && <button type="button" className="lk" onClick={onMore}>{L("Xem tất cả", "View all")} {so(ds.length)} {L("hội thoại", "threads")}<ChevronRight size={14} aria-hidden /></button>}</header>
      {loi ? <div className="trong"><p>{loi}</p></div> : !ds || (mo && !tin) ? <SxLoading row text={L("Đang tải tin nhắn…", "Loading messages…")} /> : (
        <div className="than ds-tin">
          {mo ? tin!.map((x) => <div className="tn" key={x.id}><div><b>{x.direction === "out" ? L("Máy này gửi", "Sent") : x.peer_name || x.peer || ten(mo)}</b><span className="so">{x.ts ? fmtTime(x.ts) : L("Không rõ giờ", "Unknown time")}</span></div><p className="het-tin">{x.body || L("(không có chữ)", "(no text)")}</p></div>)
            : ds.slice(0, full ? undefined : 30).map((x) => <button type="button" className="tn" key={`${x.source_id}:${x.thread}`} onClick={() => setMo(x)}><div><b className="cat">{ten(x)}</b><span className="so">{x.last_ts ? fmtTime(x.last_ts) : ""}</span></div><p className="cat">{x.last_body}</p></button>)}
          {mo && tin && tin.length < mo.n && <p className="ghi" style={{ paddingTop: 10 }}>{L(`Đang hiện ${so(tin.length)} tin mới nhất trong ${so(mo.n)} tin.`, `Showing the latest ${so(tin.length)} of ${so(mo.n)} messages.`)}</p>}
          {!ds.length && <div className="trong"><p>{L("Không có tin nhắn.", "No messages.")}</p></div>}
        </div>
      )}
    </section>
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
    <span className="fx-sx-ico" style={{ ["--k" as string]: `var(--${km.m})` }} aria-hidden>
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
  { key: "fin.qr", label: "Mã QR", en: "QR codes" },
  { key: "fin.transfer", label: "Chuyển khoản", en: "Bank transfers" },
  { key: "fin.receipt", label: "Biên lai", en: "Receipts" },
  { key: "fin.cash", label: "Tiền mặt", en: "Cash" },
  { key: "doc.id_card", label: "CCCD / CMND", en: "ID cards" },
  { key: "doc.printed", label: "Văn bản", en: "Printed text" },
  { key: "scr.screenshot", label: "Chụp màn hình", en: "Screenshots" },
  { key: "scr.chat", label: "Ảnh tin nhắn", en: "Chat screenshots" },
  { key: "obj.car", label: "Ô tô", en: "Cars" },
  { key: "obj.motorbike", label: "Xe máy", en: "Motorbikes" },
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
