"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Mail,
  ArrowLeft,
  ChevronRight,
  X,
  AudioLines,
  Bell,
  Album,
  Clock,
  Contact,
  Database,
  FileCheck,
  FileText,
  FolderOpen,
  Folders,
  Globe,
  Images,
  LayoutDashboard,
  Loader2,
  MapPin,
  MessageSquare,
  Network,
  Fingerprint,
  Phone,
  ScanFace,
  ScrollText,
  Search,
  Sparkles,
  FlaskConical,
  Palette,
  Video,
} from "lucide-react";
import { FxSelect } from "./FxSelect";
import { useSessionUser } from "@/hooks/use-session-user";
import { api, fmtTime, type CaseRow, type SourceRow } from "./api";
import { Ctx, type ForensicCtx, type Selection } from "./context";
import { ProjectOverview } from "./tabs/ProjectOverview";
import { OverviewTab } from "./tabs/OverviewTab";
import { CasesTab } from "./tabs/CasesTab";
import { SourcesTab } from "./tabs/SourcesTab";
import { FilesTab } from "./tabs/FilesTab";
import { AuditTab } from "./tabs/AuditTab";
import { ImagesTab } from "./tabs/ImagesTab";
import { AlbumsTab } from "./tabs/AlbumsTab";
import { FacesTab } from "./tabs/FacesTab";
import { RelationsTab } from "./tabs/RelationsTab";
import { EntitiesTab } from "./tabs/EntitiesTab";
import { SearchTab } from "./tabs/SearchTab";
import { DocumentsTab } from "./tabs/DocumentsTab";
import { AudioTab } from "./tabs/AudioTab";
import { VideosTab } from "./tabs/VideosTab";
import { MessagesTab } from "./tabs/CommsTabs";
import { WebTab } from "./tabs/WebTab";
import { EmailsTab } from "./tabs/EmailsTab";
import { ContactsTab } from "./tabs/ContactsTab";
import { CallsTab } from "./tabs/CallsTab";
import { TimelineTab } from "./tabs/TimelineTab";
import { AssistantTab } from "./tabs/AssistantTab";
import { ReportsTab } from "./tabs/ReportsTab";
import { SimulationTab } from "./tabs/SimulationTab";
import dynamic from "next/dynamic";

// Bản đồ (MapLibre, WebGL) chỉ tải khi mở tab Vị trí.
const LocationsTab = dynamic(() => import("./tabs/LocationsTab").then((m) => m.LocationsTab), { ssr: false });
import { DetailPanel } from "./DetailPanel";
import "./forensic.css";
import "./forensic-skin.css";
import "./forensic-mf.css";

// Font Source Sans 3 (--fx-font-src) nạp ở app/forensic/layout.tsx (server) — next/font trong client component làm hỏng build production.

const KEEP_ALIVE = ["relationships", "search", "assistant"] as const;

type TabDef = { key: string; label: string; icon: ReactNode; group: string; phase?: string };

const I = { size: 16, "aria-hidden": true } as const;
const GROUPS = ["Quản lý dữ liệu", "Khai thác dữ liệu", "Phân tích tổng hợp"];
// Mục hiện trên menu trái. Tab khác vẫn mở được qua liên kết nội bộ (vd kết quả tìm kiếm → Tệp tin).
const NAV_KEYS = new Set(["overview", "cases", "search", "relationships", "locations", "assistant"]);
const TABS: TabDef[] = [
  { key: "overview", label: "Tổng quan", icon: <LayoutDashboard {...I} />, group: GROUPS[0] },
  { key: "cases", label: "Hồ sơ phân tích", icon: <Folders {...I} />, group: GROUPS[0] },
  { key: "sources", label: "Nguồn dữ liệu", icon: <Database {...I} />, group: GROUPS[0] },
  { key: "search", label: "Tìm kiếm", icon: <Search {...I} />, group: GROUPS[1] },
  { key: "files", label: "Tệp tin", icon: <FolderOpen {...I} />, group: GROUPS[1] },
  { key: "images", label: "Hình ảnh", icon: <Images {...I} />, group: GROUPS[1] },
  { key: "albums", label: "Album ảnh", icon: <Album {...I} />, group: GROUPS[1] },
  { key: "videos", label: "Video", icon: <Video {...I} />, group: GROUPS[1] },
  { key: "audio", label: "Âm thanh", icon: <AudioLines {...I} />, group: GROUPS[1] },
  { key: "faces", label: "Nhân vật", icon: <ScanFace {...I} />, group: GROUPS[1] },
  { key: "documents", label: "Tài liệu", icon: <FileText {...I} />, group: GROUPS[1] },
  { key: "messages", label: "Tin nhắn", icon: <MessageSquare {...I} />, group: GROUPS[1] },
  { key: "calls", label: "Cuộc gọi", icon: <Phone {...I} />, group: GROUPS[1] },
  { key: "contacts", label: "Danh bạ", icon: <Contact {...I} />, group: GROUPS[1] },
  { key: "emails", label: "Email", icon: <Mail {...I} />, group: GROUPS[1] },
  { key: "web-history", label: "Lịch sử truy cập", icon: <Globe {...I} />, group: GROUPS[1] },
  { key: "relationships", label: "Mối quan hệ", icon: <Network {...I} />, group: GROUPS[2] },
  { key: "entities", label: "Thực thể", icon: <Fingerprint {...I} />, group: GROUPS[2] },
  { key: "timeline", label: "Dòng thời gian", icon: <Clock {...I} />, group: GROUPS[2] },
  { key: "locations", label: "Vị trí địa lý", icon: <MapPin {...I} />, group: GROUPS[2] },
  { key: "assistant", label: "Trợ lý AI", icon: <Sparkles {...I} />, group: GROUPS[2] },
  { key: "simulation", label: "Mô phỏng", icon: <FlaskConical {...I} />, group: GROUPS[2] },
  { key: "reports", label: "Báo cáo", icon: <FileCheck {...I} />, group: GROUPS[2] },
  { key: "audit", label: "Nhật ký", icon: <ScrollText {...I} />, group: GROUPS[2] },
];

/* ---- Panel kéo giãn / thu gọn, lưu theo trình duyệt ---- */
function readNum(k: string, d: number): number {
  if (typeof window === "undefined") return d;
  try {
    const v = Number(localStorage.getItem(k));
    return Number.isFinite(v) && v > 0 ? v : d;
  } catch {
    return d;
  }
}
function readBool(k: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    return localStorage.getItem(k) === "1";
  } catch {
    return false;
  }
}
function save(k: string, v: string) {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* bỏ qua */
  }
}

function useResizable(side: "left" | "right", def: number, min: number, max: number) {
  const kW = `cds:fx:${side}-w`;
  const kC = `cds:fx:${side}-c`;
  const [w, setW] = useState(() => readNum(kW, def));
  const [collapsed, setCollapsed] = useState(() => readBool(kC));
  const start = useRef<{ x: number; w: number } | null>(null);
  const clamp = (v: number) => Math.max(min, Math.min(max, v));
  const handle = {
    onPointerDown: (e: React.PointerEvent) => {
      start.current = { x: e.clientX, w };
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (!start.current) return;
      const dx = e.clientX - start.current.x;
      setW(clamp(start.current.w + (side === "left" ? dx : -dx)));
    },
    onPointerUp: () => {
      if (start.current) save(kW, String(w));
      start.current = null;
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      const step = e.key === "ArrowLeft" ? -16 : e.key === "ArrowRight" ? 16 : 0;
      if (!step) return;
      const nw = clamp(w + (side === "left" ? step : -step));
      setW(nw);
      save(kW, String(nw));
    },
  };
  const toggle = () =>
    setCollapsed((c) => {
      save(kC, c ? "0" : "1");
      return !c;
    });
  return { w, collapsed, toggle, handle };
}

/** Chức năng chạy được ở "Tất cả dự án" (chưa chọn vụ án): dữ liệu gộp mọi vụ án người dùng được xem. */
const ALL_CASE_TABS = new Set(["search", "relationships", "locations", "assistant"]);

function ForensicInner() {
  const router = useRouter();
  const pathname = usePathname() || "/forensic";
  const sp = useSearchParams();
  const user = useSessionUser();
  const me = user?.id ? { id: user.id, role: user.role ?? "" } : null;

  const seg = pathname.split("/")[2] || "";
  const tab = TABS.some((t) => t.key === seg) ? seg : "";
  const caseId = sp.get("case");
  const rawSource = sp.get("source");

  const [cases, setCases] = useState<CaseRow[]>([]);
  const [casesLoaded, setCasesLoaded] = useState(false);
  const [sources, setSources] = useState<SourceRow[]>([]);
  const [selection, setSelection] = useState<Selection>(null);
  const [busyJobs, setBusyJobs] = useState(0);
  type NotifItem = { id: string; kind: "extract_done" | "source" | "case" | "subject"; title: string; caseId: string | null; caseCode: string | null; caseName: string | null; tab: string; at: string };
  const [notifs, setNotifs] = useState<NotifItem[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifSeenAt, setNotifSeenAt] = useState<string>("");
  const notifRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    try {
      setNotifSeenAt(localStorage.getItem("cds:fx:notif:seen") || "");
    } catch {
      /* ignore */
    }
  }, []);
  useEffect(() => {
    let alive = true;
    const loadNotifs = async () => {
      try {
        const r = await api<{ items: NotifItem[] }>("/notifications");
        if (alive) setNotifs(r.items);
      } catch {
        /* ignore */
      }
    };
    void loadNotifs();
    const t = setInterval(loadNotifs, 15000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  useEffect(() => {
    if (!notifOpen) return;
    const onDown = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [notifOpen]);
  const unreadNotifs = useMemo(
    () => (notifSeenAt ? notifs.filter((n) => n.at > notifSeenAt).length : notifs.length),
    [notifs, notifSeenAt]
  );
  const toggleNotifs = () => {
    const next = !notifOpen;
    setNotifOpen(next);
    if (next) {
      const latest = notifs[0]?.at || new Date().toISOString();
      setNotifSeenAt(latest);
      try {
        localStorage.setItem("cds:fx:notif:seen", latest);
      } catch {
        /* ignore */
      }
    }
  };
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [accent, setAccent] = useState<"cyan" | "orange">("cyan");
  useEffect(() => {
    try {
      const v = localStorage.getItem("cds:fx:accent");
      if (v === "orange" || v === "cyan") setAccent(v);
    } catch {
      /* ignore */
    }
  }, []);
  const changeAccent = (next: "cyan" | "orange") => {
    setAccent(next);
    try {
      localStorage.setItem("cds:fx:accent", next);
    } catch {
      /* ignore */
    }
  };
  const searchRef = useRef<HTMLInputElement>(null);

  // Phím "/" (ngoài ô nhập) → nhảy vào ô tìm kiếm toàn hồ sơ, như các công cụ giám định quen dùng.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (!searchRef.current || searchRef.current.disabled) return;
      e.preventDefault();
      searchRef.current.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const reloadCases = useCallback(async () => {
    try {
      const r = await api<{ cases: CaseRow[] }>("/cases");
      setCases(r.cases);
      setLoadErr(null);
    } catch (e) {
      setLoadErr((e as Error).message);
    } finally {
      setCasesLoaded(true);
    }
  }, []);

  const reloadSources = useCallback(async () => {
    if (!caseId) {
      setSources([]);
      return;
    }
    try {
      const r = await api<{ sources: SourceRow[] }>(`/cases/${caseId}/sources`);
      setSources(r.sources);
    } catch {
      setSources([]);
    }
  }, [caseId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- setState chỉ chạy sau await
    void reloadCases();
  }, [reloadCases]);

  useEffect(() => {
    if (!caseId) {
      setSources([]);
      setBusyJobs(0);
      return;
    }
    let alive = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- setState chỉ chạy sau await
    void reloadSources();
    // Thanh trạng thái xử lý: hỏi định kỳ số tác vụ còn chạy.
    const tick = async () => {
      try {
        const s = await api<{ jobs: { status: string; n: number }[] }>(`/cases/${caseId}/stats`);
        if (alive) setBusyJobs(s.jobs.filter((j) => j.status === "queued" || j.status === "running").reduce((a, j) => a + j.n, 0));
      } catch {
        /* bỏ qua */
      }
    };
    void tick();
    const t = setInterval(tick, 5000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [caseId, reloadSources]);

  const current = useMemo(() => cases.find((c) => c.id === caseId) ?? null, [cases, caseId]);
  // Luôn có một vụ án đang xem (đã bỏ "Tất cả vụ án" — 14/12/2026). Mặc định: vụ án người dùng chọn lần trước
  // (nhớ theo tài khoản, trong trình duyệt) nếu còn xem được, không thì vụ án ĐẦU TIÊN trong ô chọn.
  const autoCaseRef = useRef(false); // router.replace gắn vụ án mặc định — không tính vào lịch sử "Quay lại"
  const caseKey = `cds:fx:case:${user?.id ?? user?.username ?? ""}`;
  const fallbackCaseId = useMemo(() => {
    const open = cases.filter((c) => !c.purged_at);
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(caseKey);
    } catch {
      /* trình duyệt chặn lưu — dùng vụ án đầu tiên */
    }
    return open.find((c) => c.id === saved)?.id ?? open[0]?.id ?? null;
  }, [cases, caseKey]);
  const rememberCase = useCallback(
    (id: string) => {
      try {
        localStorage.setItem(caseKey, id);
      } catch {
        /* bỏ qua */
      }
    },
    [caseKey]
  );
  // Link cũ/dán tay có thể mang nguồn của hồ sơ khác → bỏ qua thay vì lọc ra rỗng.
  const sourceFilter = rawSource && (!sources.length || sources.some((s) => s.id === rawSource)) ? rawSource : null; // chưa tải nguồn → giữ, tránh tải 2 lần

  const go = useCallback(
    (t: string, params?: Record<string, string | null>) => {
      // Đổi HỒ SƠ thì bỏ hết tham số cũ (nguồn/luồng/thực thể… thuộc hồ sơ kia → lọc ra rỗng).
      const switching = params && "case" in params && (params.case || null) !== sp.get("case");
      const u = new URLSearchParams(switching ? "" : sp.toString());
      // Đổi tab thì bỏ tham số riêng của tab cũ, giữ hồ sơ + nguồn.
      for (const k of ["open", "q", "like", "label", "stickers", "status", "bookmarked", "person", "focus", "ingest", "col", "group", "groupId", "collection", "from", "to", "noTime", "all", "province", "ward", "noPlace", "peer", "cat", "app", "day", "kind"]) if (t !== seg) u.delete(k);
      for (const [k, v] of Object.entries(params ?? {})) {
        if (v === null || v === "") u.delete(k);
        else u.set(k, v);
      }
      const qs = u.toString();
      router.push(`/forensic/${t}${qs ? `?${qs}` : ""}`);
    },
    [router, sp, seg]
  );

  const goCase = useCallback(
    (t: string, params?: Record<string, string | null>) => go(t, caseId || !fallbackCaseId ? params : { ...params, case: fallbackCaseId }),
    [go, caseId, fallbackCaseId]
  );
  // Mặc định là "Tất cả vụ án" (caseId = null); người dùng tự chọn vụ án & thiết bị trên Header.
  const select = useCallback((s: Selection) => setSelection(s), []);
  const [kept, setKept] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!selection) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setSelection(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selection]);
  const left = { ...useResizable("left", 188, 156, 260), collapsed: true }; // menu trái chỉ icon
  const right = useResizable("right", 380, 300, 640);

  const ctx: ForensicCtx = {
    me,
    cases,
    casesLoaded,
    reloadCases,
    caseId,
    current,
    sources,
    reloadSources,
    sourceFilter,
    go,
    param: (k) => sp.get(k),
    selection,
    select,
    busyJobs,
  };

  // Chưa chọn hồ sơ → Tổng quan TOÀN DỰ ÁN (mặc định) hoặc tab Hồ sơ; các tab khác cần hồ sơ.
  // Tìm kiếm / Mối quan hệ / Vị trí chạy được ở "Tất cả dự án" (gộp mọi vụ án được xem).
  const effectiveTab = !caseId ? (tab === "cases" ? "cases" : ALL_CASE_TABS.has(tab) ? tab : "overview") : tab || "overview";
  const def = TABS.find((t) => t.key === effectiveTab);
  // "Quay lại" chung cho mọi trang con: về trang vừa xem trong Forensic (vd từ Tìm kiếm mở Tin nhắn → quay lại Tìm kiếm);
  // mở thẳng bằng đường dẫn thì về dashboard vụ án. Hồ sơ phân tích / Nguồn dữ liệu có thanh điều hướng riêng.
  const locKey = `${pathname}?${sp.toString()}`;
  const trail = useRef<string[]>([]);
  const backingRef = useRef(false);
  useEffect(() => {
    const tr = trail.current;
    if (backingRef.current) {
      backingRef.current = false;
      return;
    }
    if (tr[tr.length - 1] === locKey) return;
    if (autoCaseRef.current && tr.length) {
      autoCaseRef.current = false;
      tr[tr.length - 1] = locKey;
      return;
    }
    autoCaseRef.current = false;
    tr.push(locKey);
    if (tr.length > 50) tr.shift();
  }, [locKey]);
  const goBack = () => {
    const tr = trail.current;
    if (tr.length > 1) {
      tr.pop();
      backingRef.current = true;
      router.push(tr[tr.length - 1]);
    } else go("cases", { open: "1" });
  };
  // Chỉ trang con (mở từ dashboard / kết quả) — trang có trên menu trái và Nguồn dữ liệu (có thanh riêng) không hiện.
  const showBack = Boolean(caseId) && !NAV_KEYS.has(effectiveTab) && effectiveTab !== "sources";
  const alertSources = sources.filter((s) => s.status === "error" || s.status === "warning").length;

  // Tab nặng (đồ thị, tìm kiếm, trợ lý) được GIỮ NGUYÊN khi chuyển qua tab khác trong cùng hồ sơ: quay lại không tải / sắp xếp lại.
  // Khoá theo hồ sơ → đổi hồ sơ là dựng mới hoàn toàn (bộ lọc khuôn mặt, kết quả… không lẫn hồ sơ cũ).
  const urlQ = sp.get("q") ?? "";
  const keepActive = caseId && current && (KEEP_ALIVE as readonly string[]).includes(effectiveTab) ? effectiveTab : null;
  const keepKey = (t: string) =>
    t === "search" ? (urlQ ? `${caseId}|${urlQ}` : kept.search?.startsWith(`${caseId}|`) ? kept.search : `${caseId}|`) : `${caseId}`;
  useEffect(() => {
    if (!keepActive) return;
    const k = keepKey(keepActive);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- ghi nhận tab đã mở để giữ lại
    setKept((m) => (m[keepActive] === k ? m : { ...m, [keepActive]: k }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keepKey đọc kept/caseId/urlQ
  }, [keepActive, caseId, urlQ]);
  const keepEls = KEEP_ALIVE.map((t) => {
    const k = t === keepActive ? keepKey(t) : kept[t];
    if (!k || !caseId || !current || !(k === caseId || k.startsWith(`${caseId}|`))) return null;
    const el = t === "relationships" ? <RelationsTab /> : t === "search" ? <SearchTab /> : <AssistantTab />;
    return (
      <div key={`${t}:${k}`} className="fx-keep" hidden={t !== keepActive}>
        {el}
      </div>
    );
  });

  // Tìm nhanh trong hồ sơ (bộ chọn Vụ án & Thiết bị đã chuyển lên thanh Header).
  const caseBar = (
    <div className="fx-toolbar fx-casebar" role="toolbar" aria-label="Tìm nhanh trong hồ sơ">
          <form
            className="vv-search fx-search"
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              if (caseId) go("search", { q: q.trim() || null });
            }}
          >
            <Search size={14} aria-hidden />
            <input
              ref={searchRef}
              className="vv-search-input"
              placeholder="Tìm trong toàn hồ sơ (nội dung ảnh, chữ, tên tệp)…"
              aria-label="Tìm trong hồ sơ"
              aria-keyshortcuts="/"
              value={q}
              disabled={!caseId}
              onChange={(e) => setQ(e.target.value)}
            />
            <kbd aria-hidden title="Nhấn / để tìm">/</kbd>
          </form>
    </div>
  );

  let body: ReactNode;
  if (effectiveTab === "cases")
    body = (
      <>
        <CasesTab tools={caseId ? caseBar : null} />
      </>
    );
  else if (!casesLoaded) body = <p className="setting-hint">Đang tải…</p>;
  else if (effectiveTab === "overview") body = caseId && current ? <OverviewTab tools={caseBar} /> : <ProjectOverview />;
  else if (!caseId)
    body = effectiveTab === "search" ? <SearchTab /> : effectiveTab === "relationships" ? <RelationsTab /> : effectiveTab === "locations" ? <LocationsTab /> : effectiveTab === "assistant" ? <AssistantTab /> : <ProjectOverview />;
  else if (!current) body = <p className="setting-error">Không tìm thấy hồ sơ hoặc bạn không có quyền truy cập.</p>;
  else if (effectiveTab === "sources") body = <SourcesTab />;
  else if (effectiveTab === "files") body = <FilesTab />;
  else if (effectiveTab === "audit") body = <AuditTab />;
  else if (effectiveTab === "images") body = <ImagesTab />;
  else if (effectiveTab === "albums") body = <AlbumsTab />;
  else if (effectiveTab === "faces") body = <FacesTab />;
  else if (effectiveTab === "relationships") body = null; // giữ trạng thái — xem KEEP_ALIVE
  else if (effectiveTab === "entities") body = <EntitiesTab />;
  else if (effectiveTab === "documents") body = <DocumentsTab />;
  else if (effectiveTab === "audio") body = <AudioTab />;
  else if (effectiveTab === "videos") body = <VideosTab />;
  else if (effectiveTab === "messages") body = <MessagesTab />;
  else if (effectiveTab === "calls") body = <CallsTab />;
  else if (effectiveTab === "contacts") body = <ContactsTab />;
  else if (effectiveTab === "web-history") body = <WebTab />;
  else if (effectiveTab === "emails") body = <EmailsTab />;
  else if (effectiveTab === "timeline") body = <TimelineTab />;
  else if (effectiveTab === "locations") body = <LocationsTab />;
  else if (effectiveTab === "assistant") body = null;
  else if (effectiveTab === "reports") body = <ReportsTab />;
  else if (effectiveTab === "simulation") body = <SimulationTab />;
  else if (effectiveTab === "search") body = null;
  else
    body = (
      <div className="fx-soon">
        <h2 className="fx-h2">{def?.label}</h2>
        <p className="setting-hint">
          Chức năng này thuộc {def?.phase} của module Forensic, chưa có bộ phân tích. Hệ thống không hiển thị kết quả giả lập.
        </p>
      </div>
    );

  return (
    <Ctx.Provider value={ctx}>
      <section className="cview fx" data-accent={accent} style={{ ["--fx-font" as string]: "var(--fx-font-src)" }} aria-label="Forensic — Phân tích và khai thác dữ liệu số">
        <header className="cview-head fx-head">
          {/* Bấm tên FORENSIC (logo + chữ) để quay về trang Veronica. */}
          <button type="button" className="cview-title fx-title-home" onClick={() => { router.push("/"); }} title="Quay về Mobile Forensic" aria-label="Forensic — quay về Mobile Forensic">
            {/* eslint-disable-next-line @next/next/no-img-element -- logo tĩnh nhỏ, không cần next/image */}
            <img className="fx-logo" src="/forensic-logo.png" alt="" width={32} height={32} />
            FORENSIC
            <span className="fx-title-sub">Phân tích và khai thác dữ liệu số</span>
          </button>
          {casesLoaded && (
            <>
              <FxSelect
                id="fx-head-case"
                className="fx-head-case"
                label="Vụ án đang xem"
                title="Chọn phạm vi: Tất cả vụ án hoặc một vụ án cụ thể"
                icon={<Folders size={15} aria-hidden />}
                value={caseId ?? ""}
                options={[
                  { value: "", label: "Tất cả vụ án", sub: `${cases.filter((c) => !c.purged_at).length} vụ án` },
                  ...cases.filter((c) => !c.purged_at || c.id === caseId).map((c) => ({ value: c.id, label: c.name, sub: c.code })),
                ]}
                onChange={(v) => {
                  setSelection(null);
                  if (v) rememberCase(v);
                  const nextTab = !v && tab !== "cases" && !ALL_CASE_TABS.has(tab) ? "overview" : effectiveTab;
                  go(nextTab, { case: v || null, source: null, open: null });
                }}
              />
              <FxSelect
                id="fx-head-source"
                className="fx-head-source"
                label="Thiết bị / nguồn dữ liệu"
                title={caseId ? "Chọn thiết bị / nguồn dữ liệu trong vụ án" : "Chọn một vụ án trước để lọc theo thiết bị"}
                icon={<Database size={15} aria-hidden />}
                value={sourceFilter ?? ""}
                disabled={!caseId}
                options={
                  caseId
                    ? [
                        { value: "", label: "Tất cả thiết bị", sub: `${sources.length} nguồn` },
                        ...sources.map((s) => ({ value: s.id, label: s.name, sub: s.code })),
                      ]
                    : [{ value: "", label: "Tất cả thiết bị", sub: "Chọn vụ án trước" }]
                }
                onChange={(v) => go(effectiveTab, { source: v || null })}
              />
            </>
          )}
          <div className="fx-toolbar" role="toolbar" aria-label="Thanh công cụ Forensic">
            <span className={`fx-ai ${busyJobs ? "is-busy" : ""}`} title="Trạng thái xử lý nền">
              {busyJobs ? <Loader2 size={14} className="vv-spin" aria-hidden /> : <span className="fx-dot fx-dot--green" />}
              {caseId ? (busyJobs ? `Đang xử lý ${busyJobs.toLocaleString("vi-VN")} tác vụ` : "Rảnh") : `${cases.filter((c) => !c.purged_at).length} vụ án`}
            </span>
            <div className="fx-notif-wrap" ref={notifRef}>
              <button
                type="button"
                className={`setting-btn fx-icon-btn ${notifOpen ? "is-on" : ""}`}
                onClick={toggleNotifs}
                title={unreadNotifs ? `${unreadNotifs} thông báo mới (trích xuất xong / thiết bị / vụ án / đối tượng)` : "Thông báo trích xuất & cập nhật mới"}
                aria-label={unreadNotifs ? `${unreadNotifs} thông báo mới` : "Thông báo"}
                aria-expanded={notifOpen}
              >
                <Bell size={15} aria-hidden />
                {unreadNotifs > 0 && <span className="fx-count">{unreadNotifs > 99 ? "99+" : unreadNotifs}</span>}
              </button>
              {notifOpen && (
                <div className="fx-notif-pop" role="region" aria-label="Thông báo">
                  <div className="fx-notif-head">
                    <b>Thông báo</b>
                    <span className="fx-muted">{notifs.length} sự kiện gần đây</span>
                  </div>
                  {notifs.length === 0 ? (
                    <p className="fx-notif-empty">Chưa có thông báo mới.</p>
                  ) : (
                    <ul className="fx-notif-list">
                      {notifs.map((n) => (
                        <li key={n.id}>
                          <button
                            type="button"
                            className="fx-notif-item"
                            onClick={() => {
                              setNotifOpen(false);
                              if (n.caseId) go(n.tab || "overview", { case: n.caseId, source: null });
                            }}
                          >
                            <span className={`fx-notif-tag fx-notif-tag--${n.kind}`}>
                              {n.kind === "extract_done" ? "Trích xuất xong" : n.kind === "source" ? "Thiết bị" : n.kind === "subject" ? "Đối tượng" : "Vụ án"}
                            </span>
                            <span className="fx-notif-title">{n.title}</span>
                            <span className="fx-notif-meta">
                              {[n.caseCode, n.caseName].filter(Boolean).join(" · ")} · {fmtTime(n.at)}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
            <label className="fx-accent-pick" title="Màu giao diện">
              <Palette size={15} aria-hidden />
              <span className="sr-only">Màu giao diện</span>
              <select
                className="setting-input fx-accent-select"
                aria-label="Màu giao diện"
                value={accent}
                onChange={(e) => changeAccent(e.target.value === "orange" ? "orange" : "cyan")}
              >
                <option value="cyan">Xanh dương</option>
                <option value="orange">Cam</option>
              </select>
            </label>
            <button
              type="button"
              className="setting-btn"
              disabled={!caseId}
              onClick={() => go("reports")}
              title={!caseId ? "Chọn một vụ án để mở Báo cáo" : "Báo cáo tổng hợp: soạn, gửi duyệt, xuất Word/PDF/Excel, đưa vào VAULT"}
            >
              <FileCheck size={15} aria-hidden /> Báo cáo
            </button>
          </div>
        </header>

        <div
          className="cview-body fx-body"
          style={{ gridTemplateColumns: `${left.collapsed ? 44 : (effectiveTab === "locations" || effectiveTab === "relationships" ? Math.min(left.w, 180) : left.w)}px 6px minmax(0,1fr)` }}
        >
          <nav className={`fx-left ${left.collapsed ? "is-collapsed" : ""}`} aria-label="Chức năng Forensic">
            {GROUPS.map((g) => (
              <div key={g} className="fx-nav-group">
                {!left.collapsed && <div className="fx-nav-head">{g}</div>}
                {TABS.filter((t) => t.group === g && NAV_KEYS.has(t.key)).map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    className={`fx-nav ${effectiveTab === t.key ? "is-active" : ""}`}
                    aria-current={effectiveTab === t.key ? "page" : undefined}
                    disabled={Boolean(t.phase) || (!caseId && t.key !== "cases" && t.key !== "overview" && !ALL_CASE_TABS.has(t.key))}
                    aria-label={t.phase ? `${t.label} — ${t.phase}` : t.label}
                    data-tip={t.phase ? `${t.label} — ${t.phase}` : !caseId && t.key !== "cases" && t.key !== "overview" && !ALL_CASE_TABS.has(t.key) ? `${t.label} (chọn 1 vụ án trước)` : t.label}
                    onClick={() => go(t.key)}
                  >
                    {t.icon}
                    {!left.collapsed && <span className="fx-nav-label">{t.label}</span>}
                    {!left.collapsed && t.phase && <span className="fx-phase">{t.phase}</span>}
                  </button>
                ))}
              </div>
            ))}
          </nav>
          <div className="fx-handle" role="separator" aria-orientation="vertical" aria-label="Kéo để đổi độ rộng menu" tabIndex={0} {...left.handle} />
          <main className="fx-center">
            {showBack && (
              <div className="fx-cases-nav fx-backbar">
                <button type="button" className="setting-btn fx-cases-back" onClick={goBack}>
                  <ArrowLeft size={15} aria-hidden /> Quay lại
                </button>
                <button type="button" className="setting-btn fx-cases-root" onClick={() => go("cases", { open: null })}>
                  <Folders size={15} aria-hidden /> Hồ sơ phân tích
                </button>
                {current && (
                  <>
                    <ChevronRight size={15} className="fx-muted" aria-hidden />
                    <button type="button" className="fx-cases-crumb fx-cases-crumb-link" onClick={() => go("overview", { open: null })} title={`Tổng quan ${current.name}`}>
                      {current.name}
                    </button>
                  </>
                )}
                <ChevronRight size={15} className="fx-muted" aria-hidden />
                <span className="fx-cases-crumb">{def?.label}</span>
              </div>
            )}
            {loadErr ? <p className="setting-error">{loadErr}</p> : body}
            {!loadErr && keepEls}
          </main>
          {/* Khung chi tiết bên phải đã bỏ khỏi bố cục (09/12/2026). Chi tiết tệp/kết quả chỉ mở dạng ngăn trượt khi bấm chọn. */}
          {caseId && selection && (
            <aside className="fx-drawer" role="dialog" aria-label="Chi tiết" style={{ width: right.w }}>
              <button type="button" className="fx-drawer-x setting-btn fx-icon-btn" onClick={() => select(null)} aria-label="Đóng chi tiết" title="Đóng (Esc)">
                <X size={16} aria-hidden />
              </button>
              <DetailPanel />
            </aside>
          )}
        </div>
      </section>
    </Ctx.Provider>
  );
}

export function ForensicView() {
  return (
    <Suspense fallback={<p className="setting-hint">Đang tải…</p>}>
      <ForensicInner />
    </Suspense>
  );
}
