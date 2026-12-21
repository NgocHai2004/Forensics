"use client";

/**
 * Tab Nhân vật — gom khuôn mặt trong ảnh/video của hồ sơ thành từng người.
 * TỰ ĐỘNG: nhận diện bật sẵn, quét mọi ảnh mới, gom nhóm liên tục, chọn ảnh đại diện rõ nhất.
 * NGƯỜI QUYẾT: gộp 2 nhóm là cùng người (máy chỉ gợi ý — đo trên dữ liệu thật, độ tương đồng 0,5–0,6
 * vẫn ra 2 người khác nhau), đặt tên, xác minh. Hệ thống không bao giờ tự đặt tên.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BadgeCheck, CalendarRange, Check, Clock3, Eye, EyeOff, GitMerge, ImageIcon, Images, Network, PauseCircle, PlayCircle,
  RotateCcw, ScanFace, Scissors, Search, Settings2, SkipForward, Sparkles, Trash2, UserMinus, Users, UserSquare, X,
} from "lucide-react";
import { api, fmtNum, fmtTime } from "../api";
import { useFx } from "../context";
import { ErrorBox, IconBtn, InfoTip, PageHead } from "../ui";
import "./faces.css";

type Person = {
  id: string;
  seq: number;
  label: string | null;
  hidden: boolean;
  verified_at: string | null;
  face_count: number;
  image_count: number;
  first_seen: string | null;
  last_seen: string | null;
  cover_face_id: string | null;
};
type Settings = {
  face_enabled: boolean;
  face_enabled_by: string | null;
  face_enabled_at: string | null;
  face_reason: string;
  face_params: { maxDistance: number; minFaces: number; minQuality: number };
  faces: number;
  unassigned: number;
  unassigned_clear?: number;
  photos_with_faces?: number;
  scan_total?: number;
  scan_done?: number;
  pending: number;
  errors: number;
  images: number;
  myRole: string;
};
type Suggestion = { a: string; b: string; similarity: number };

export const personName = (p: { seq: number; label: string | null }) => p.label || `Chưa định danh #${p.seq}`;
export const faceImg = (id: string) => `/api/cds/forensic/faces/${id}?img=1`;
const dmy = (t: string | null) => (t ? new Date(t).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : "—");
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
const typing = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement | null;
  return !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
};

export function FacesTab() {
  const fx = useFx();
  const open = fx.param("person");
  const [settings, setSettings] = useState<Settings | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadSettings = useCallback(async () => {
    try {
      setSettings(await api<Settings>(`/cases/${fx.caseId}/faces/settings`));
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [fx.caseId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- setState chỉ chạy sau await
    void loadSettings();
    const t = setInterval(() => void loadSettings(), 6000);
    return () => clearInterval(t);
  }, [loadSettings]);

  if (err) return <ErrorBox error={err} />;
  if (!settings) return <FacesSkeleton />;
  if (open) return <PersonPage key={open} id={open} settings={settings} />;
  return <PeopleGrid settings={settings} reload={loadSettings} />;
}

function FacesSkeleton() {
  return (
    <div className="fx-page fx-fc" aria-busy="true">
      <div className="fx-fc-skel-bar" />
      <div className="fx-people">
        {Array.from({ length: 10 }, (_, i) => (
          <div key={i} className="fx-fc-skel-card">
            <i />
            <b />
            <b />
          </div>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ dải trạng thái tự động */
function AutoBar({ s, persons, reload }: { s: Settings; persons: number; reload: () => Promise<void> }) {
  const fx = useFx();
  const isOwner = s.myRole === "owner";
  const [params, setParams] = useState(s.face_params);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      await reload();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const total = s.scan_total ?? 0;
  const done = s.scan_done ?? 0;
  const scanning = s.face_enabled && (s.pending > 0 || (total > 0 && done < total));
  const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 100;

  if (!s.face_enabled)
    return (
      <section className="fx-fc-auto is-off" aria-label="Nhận diện khuôn mặt">
        <span className="fx-fc-auto-ico">
          <PauseCircle size={20} aria-hidden />
        </span>
        <div className="fx-fc-auto-main">
          <b>Nhận diện khuôn mặt đang tạm tắt</b>
          <span>Bật lại để hệ thống tự quét {fmtNum(s.images)} ảnh và gom thành nhân vật.</span>
        </div>
        <ErrorBox error={err} />
        {isOwner ? (
          <button
            type="button"
            className="setting-btn setting-btn--primary"
            disabled={busy}
            onClick={() => run(() => api(`/cases/${fx.caseId}/faces/settings`, { method: "POST", json: { enabled: true, reason: "Bật lại nhận diện tự động từ tab Nhân vật" } }))}
          >
            <PlayCircle size={14} aria-hidden /> Bật lại
          </button>
        ) : (
          <span className="fx-muted">Chủ hồ sơ có thể bật lại.</span>
        )}
      </section>
    );

  return (
    <section className={`fx-fc-auto ${scanning ? "is-run" : ""}`} aria-label="Nhận diện khuôn mặt tự động">
      <span className="fx-fc-auto-ico">
        {scanning ? <ScanFace size={20} aria-hidden /> : <Sparkles size={20} aria-hidden />}
      </span>
      <div className="fx-fc-auto-main">
        <b>
          {scanning ? `Đang tự quét ảnh · ${pct}%` : "Tự động nhận diện"}
          <span className="fx-fc-live" aria-hidden />
        </b>
        <span>
          {scanning
            ? `${fmtNum(done)}/${fmtNum(total)} ảnh — nhân vật xuất hiện dần, không cần thao tác.`
            : `Đã quét ${fmtNum(s.images)} ảnh. Ảnh mới nạp vào hồ sơ được tự quét và gom ngay.`}
        </span>
        {scanning && (
          <span className="fx-fc-prog" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <i style={{ width: `${pct}%` }} />
          </span>
        )}
      </div>
      <dl className="fx-fc-kpi">
        <div>
          <dt>Nhân vật</dt>
          <dd>{fmtNum(persons)}</dd>
        </div>
        <div>
          <dt>Khuôn mặt</dt>
          <dd>{fmtNum(s.faces)}</dd>
        </div>
        <div>
          <dt>Ảnh có mặt</dt>
          <dd>{fmtNum(s.photos_with_faces ?? 0)}</dd>
        </div>
        {s.errors > 0 && (
          <div className="is-bad">
            <dt>Ảnh lỗi</dt>
            <dd>{fmtNum(s.errors)}</dd>
          </div>
        )}
      </dl>
      <details className="fx-fc-gear">
        <summary aria-label="Tuỳ chỉnh nhận diện" title="Tuỳ chỉnh nhận diện">
          <Settings2 size={16} aria-hidden />
        </summary>
        <div className="fx-fc-gear-pop">
          <p className="fx-fc-gear-h">Độ khắt khe khi gom nhóm</p>
          <label>
            <span>Khoảng cách tối đa <InfoTip>Nhỏ hơn = khắt khe hơn, ít gộp nhầm người khác nhau vào một nhóm.</InfoTip></span>
            <input type="number" step="0.01" min={0.2} max={0.8} className="setting-input" disabled={!isOwner} value={params.maxDistance} onChange={(e) => setParams({ ...params, maxDistance: Number(e.target.value) })} />
          </label>
          <label>
            <span>Số mặt tối thiểu để thành nhóm</span>
            <input type="number" min={1} max={20} className="setting-input" disabled={!isOwner} value={params.minFaces} onChange={(e) => setParams({ ...params, minFaces: Number(e.target.value) })} />
          </label>
          <label>
            <span>Chất lượng mặt tối thiểu <InfoTip>Mặt quá nhỏ, mờ hoặc nghiêng dưới ngưỡng này không được gom.</InfoTip></span>
            <input type="number" step="0.05" min={0} max={1} className="setting-input" disabled={!isOwner} value={params.minQuality} onChange={(e) => setParams({ ...params, minQuality: Number(e.target.value) })} />
          </label>
          <p className="setting-hint">Ngưỡng mặc định, chưa hiệu chỉnh trên ảnh thật — kết quả chỉ mang tính hỗ trợ. Bật lúc {fmtTime(s.face_enabled_at)}.</p>
          <ErrorBox error={err} />
          {isOwner && (
            <div className="fx-fc-gear-act">
              <button
                type="button"
                className="setting-btn setting-btn--primary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await api(`/cases/${fx.caseId}/faces/settings`, { method: "POST", json: { params } });
                    await api(`/cases/${fx.caseId}/faces/action`, { method: "POST", json: { action: "recluster", full: true } });
                  })
                }
              >
                Áp dụng và gom lại
              </button>
              <button type="button" className="setting-btn" disabled={busy} onClick={() => run(() => api(`/cases/${fx.caseId}/faces/settings`, { method: "POST", json: { enabled: false } }))}>
                <PauseCircle size={14} aria-hidden /> Tạm tắt
              </button>
              <button
                type="button"
                className="setting-btn vv-danger"
                disabled={busy}
                onClick={() =>
                  confirm("XOÁ TOÀN BỘ vector khuôn mặt, ảnh cắt và nhân vật của hồ sơ? Dữ liệu gốc không bị ảnh hưởng. Không hoàn tác được.") &&
                  run(() => api(`/cases/${fx.caseId}/faces/settings`, { method: "DELETE" }))
                }
              >
                <Trash2 size={14} aria-hidden /> Xoá dữ liệu khuôn mặt
              </button>
            </div>
          )}
        </div>
      </details>
    </section>
  );
}

/* ------------------------------------------------------------------ duyệt nhanh "có phải cùng người?" */
function ReviewCard({ sugg, byId, onDecide }: { sugg: Suggestion[]; byId: Map<string, Person>; onDecide: (s: Suggestion, same: boolean) => Promise<void> }) {
  const fx = useFx();
  const [skip, setSkip] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const list = sugg.filter((s) => byId.has(s.a) && byId.has(s.b) && !skip.includes(s.a + s.b));
  const cur = list[0];
  const decide = useCallback(
    async (same: boolean | null) => {
      if (!cur || busy) return;
      if (same === null) return setSkip((x) => [...x, cur.a + cur.b]);
      setBusy(true);
      try {
        await onDecide(cur, same);
      } finally {
        setBusy(false);
      }
    },
    [cur, busy, onDecide]
  );
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "y") void decide(true);
      else if (k === "n") void decide(false);
      else if (k === "s") void decide(null);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [decide]);
  if (!cur) return null;
  const a = byId.get(cur.a)!;
  const b = byId.get(cur.b)!;
  const pct = Math.round(cur.similarity * 100);
  const side = (p: Person) => (
    <button type="button" className="fx-fc-rv-side" onClick={() => fx.go("faces", { person: p.id })} title="Mở nhân vật">
      <Avatar p={p} big />
      <span className="fx-fc-rv-name">{personName(p)}</span>
      <span className="fx-fc-rv-meta">
        {fmtNum(p.face_count)} lần · {fmtNum(p.image_count)} ảnh
      </span>
    </button>
  );
  return (
    <section className="fx-fc-rv" aria-label="Có thể là cùng một người?" id="fx-face-sugg">
      <header className="fx-fc-rv-head">
        <h3 className="fx-h3">
          <Users size={15} aria-hidden /> Có phải cùng một người?
          <InfoTip>Máy chỉ đề xuất theo độ giống khuôn mặt. Gộp chỉ khi anh/chị đã so ảnh và chắc là một người — đo trên dữ liệu thật, hai người khác nhau vẫn có thể giống 50–60%.</InfoTip>
        </h3>
        <span className="fx-fc-rv-count">{fmtNum(list.length)} cặp cần xem</span>
      </header>
      <div className="fx-fc-rv-body">
        {side(a)}
        <div className="fx-fc-rv-mid" title="Độ giống giữa 2 nhóm — không phải xác suất cùng người">
          <span className="fx-fc-ring" style={{ ["--p" as string]: pct }}>
            <b>{pct}%</b>
          </span>
          <span className="fx-muted">giống nhau</span>
        </div>
        {side(b)}
      </div>
      <div className="fx-fc-rv-act">
        <button type="button" className="setting-btn setting-btn--primary" disabled={busy} onClick={() => decide(true)}>
          <Check size={14} aria-hidden /> Cùng người · gộp <kbd>Y</kbd>
        </button>
        <button type="button" className="setting-btn" disabled={busy} onClick={() => decide(false)}>
          <X size={14} aria-hidden /> Khác người <kbd>N</kbd>
        </button>
        <button type="button" className="setting-btn fx-fc-ghost" disabled={busy} onClick={() => decide(null)}>
          <SkipForward size={14} aria-hidden /> Để sau <kbd>S</kbd>
        </button>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ lưới nhân vật */
type Filter = "all" | "named" | "unnamed" | "verified" | "hidden";
type Sort = "count" | "recent" | "first" | "seq";
const FILTERS: [Filter, string][] = [["all", "Tất cả"], ["named", "Đã đặt tên"], ["unnamed", "Chưa định danh"], ["verified", "Đã xác minh"], ["hidden", "Đã ẩn"]];

function PeopleGrid({ settings, reload }: { settings: Settings; reload: () => Promise<void> }) {
  const fx = useFx();
  const canEdit = settings.myRole !== "viewer";
  const [persons, setPersons] = useState<Person[] | null>(null);
  const [unassigned, setUnassigned] = useState(0);
  const [sugg, setSugg] = useState<Suggestion[]>([]);
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("count");
  const [minFaces, setMinFaces] = useState(1);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const showHidden = filter === "hidden";

  const load = useCallback(async () => {
    try {
      const r = await api<{ persons: Person[]; unassigned: number; suggestions: Suggestion[] }>(
        `/cases/${fx.caseId}/persons?suggest=1&minFaces=${minFaces}${showHidden ? "&hidden=1" : ""}`
      );
      setPersons(r.persons);
      setUnassigned(r.unassigned);
      setSugg(r.suggestions);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [fx.caseId, minFaces, showHidden]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- setState chỉ chạy sau await
    void load();
  }, [load, settings.faces]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  const act = async (json: Record<string, unknown>, msg?: string) => {
    setErr(null);
    try {
      await api(`/cases/${fx.caseId}/faces/action`, { method: "POST", json });
      setPicked([]);
      if (msg) setToast(msg);
      await Promise.all([load(), reload()]);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const byId = useMemo(() => new Map((persons ?? []).map((p) => [p.id, p])), [persons]);
  const shown = useMemo(() => {
    const t = fold(q.trim());
    const xs = (persons ?? []).filter((p) => {
      if (filter === "named" && !p.label) return false;
      if (filter === "unnamed" && p.label) return false;
      if (filter === "verified" && !p.verified_at) return false;
      if (filter === "hidden" && !p.hidden) return false;
      if (/^#\d+$/.test(t)) return `#${p.seq}` === t; // gõ #số = đúng nhân vật đó
      return !t || fold(personName(p)).includes(t);
    });
    const ts = (v: string | null) => (v ? Date.parse(v) : 0);
    const cmp: Record<Sort, (a: Person, b: Person) => number> = {
      count: (a, b) => b.face_count - a.face_count || a.seq - b.seq,
      recent: (a, b) => ts(b.last_seen) - ts(a.last_seen),
      first: (a, b) => (ts(a.first_seen) || Infinity) - (ts(b.first_seen) || Infinity),
      seq: (a, b) => a.seq - b.seq,
    };
    return xs.sort(cmp[sort]);
  }, [persons, filter, q, sort]);
  const counts = useMemo(() => {
    const xs = persons ?? [];
    return {
      all: xs.length,
      named: xs.filter((p) => p.label).length,
      unnamed: xs.filter((p) => !p.label).length,
      verified: xs.filter((p) => p.verified_at).length,
      hidden: showHidden ? xs.filter((p) => p.hidden).length : null,
    };
  }, [persons, showHidden]);
  const toggle = (id: string) => setPicked((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));
  const clearUn = settings.unassigned_clear ?? unassigned;
  const visible = persons ? persons.filter((p) => !p.hidden).length : 0;
  const first = byId.get(picked[0]);

  return (
    <div className="fx-page fx-fc">
      <PageHead
        title="Nhân vật"
        count={settings.face_enabled && persons ? visible : null}
        unit="người"
        actions={
          canEdit && settings.face_enabled ? (
            <button type="button" className="setting-btn" onClick={() => act({ action: "undo" }, "Đã hoàn tác thao tác gần nhất")} title="Hoàn tác thao tác sửa gần nhất">
              <RotateCcw size={14} aria-hidden /> Hoàn tác
            </button>
          ) : undefined
        }
      />
      <AutoBar s={settings} persons={visible} reload={reload} />
      <ErrorBox error={err} />

      {canEdit && settings.face_enabled && sugg.length > 0 && (
        <ReviewCard
          sugg={sugg}
          byId={byId}
          onDecide={async (s, same) =>
            act(same ? { action: "merge", target: s.a, sources: [s.b] } : { action: "reject", a: s.a, b: s.b }, same ? "Đã gộp 2 nhóm — bấm Hoàn tác nếu nhầm" : "Đã ghi nhận: khác người")
          }
        />
      )}

      {settings.face_enabled && (
        <div className="fx-fc-bar">
          <label className="fx-fc-search">
            <Search size={15} aria-hidden />
            <input placeholder="Tìm theo tên hoặc #số" aria-label="Tìm nhân vật" value={q} onChange={(e) => setQ(e.target.value)} />
            {q && (
              <button type="button" onClick={() => setQ("")} aria-label="Xoá tìm kiếm">
                <X size={13} />
              </button>
            )}
          </label>
          <div className="fx-fc-chips" role="group" aria-label="Lọc nhân vật">
            {FILTERS.map(([k, l]) => (
              <button type="button" key={k} className={`fx-fc-chip ${filter === k ? "is-on" : ""}`} aria-pressed={filter === k} onClick={() => setFilter(k)}>
                {l}
                {counts[k] !== null && <span>{fmtNum(counts[k] as number)}</span>}
              </button>
            ))}
          </div>
          <div className="fx-fc-sorts">
            <select className="fx-fc-select" aria-label="Sắp xếp" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="count">Xuất hiện nhiều nhất</option>
              <option value="recent">Thấy gần đây nhất</option>
              <option value="first">Thấy sớm nhất</option>
              <option value="seq">Theo số thứ tự</option>
            </select>
            <select className="fx-fc-select" aria-label="Số lần xuất hiện tối thiểu" value={minFaces} onChange={(e) => setMinFaces(Number(e.target.value))}>
              {[1, 3, 5, 10, 20].map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? "Mọi số lần" : `≥ ${n} lần`}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {settings.face_enabled && persons && !shown.length && (
        <div className="fx-fc-empty">
          <ScanFace size={26} aria-hidden />
          <b>{persons.length ? "Không có nhân vật khớp bộ lọc" : settings.pending ? "Đang tự quét và gom khuôn mặt…" : "Chưa có nhân vật nào"}</b>
          <span>{persons.length ? "Đổi bộ lọc hoặc từ khoá." : `Một người cần xuất hiện ít nhất ${settings.face_params.minFaces} lần với khuôn mặt đủ rõ mới thành nhân vật.`}</span>
        </div>
      )}
      {!persons && settings.face_enabled && <FacesSkeleton />}

      <div className="fx-people">
        {shown.map((p, i) => (
          <div key={p.id} className={`fx-person ${picked.includes(p.id) ? "is-picked" : ""} ${p.hidden ? "is-hidden" : ""}`} style={{ ["--i" as string]: Math.min(i, 24) }}>
            {canEdit && <input type="checkbox" className="fx-person-check" aria-label={`Chọn ${personName(p)} để gộp`} checked={picked.includes(p.id)} onChange={() => toggle(p.id)} />}
            <button type="button" className="fx-person-open" onClick={() => fx.go("faces", { person: p.id })}>
              <span className="fx-fc-av-wrap">
                <Avatar p={p} big />
                {p.verified_at && (
                  <span className="fx-fc-verified" title="Đã xác minh">
                    <BadgeCheck size={16} aria-label="Đã xác minh" />
                  </span>
                )}
              </span>
              <span className={`fx-person-name ${p.label ? "" : "is-anon"}`}>{personName(p)}</span>
              <span className="fx-person-stats">
                <span title="Số lần xuất hiện (khuôn mặt)">
                  <ScanFace size={12} aria-hidden /> {fmtNum(p.face_count)}
                </span>
                <span title="Số ảnh">
                  <Images size={12} aria-hidden /> {fmtNum(p.image_count)}
                </span>
              </span>
              <span className="fx-person-dates" title="Lần thấy đầu – cuối (thời gian chụp)">
                {p.first_seen ? (
                  <>
                    <CalendarRange size={11} aria-hidden /> {dmy(p.first_seen)}
                    {p.last_seen && dmy(p.last_seen) !== dmy(p.first_seen) ? ` – ${dmy(p.last_seen)}` : ""}
                  </>
                ) : (
                  "Không rõ thời gian chụp"
                )}
              </span>
            </button>
          </div>
        ))}
        {settings.face_enabled && clearUn > 0 && filter === "all" && !q && (
          <button type="button" className="fx-fc-pending" onClick={() => fx.go("faces", { person: "unassigned" })}>
            <span className="fx-fc-pending-ico">
              <Clock3 size={22} aria-hidden />
            </span>
            <b>{fmtNum(clearUn)} khuôn mặt</b>
            <span>chờ thêm ảnh để thành nhân vật</span>
          </button>
        )}
      </div>

      {canEdit && picked.length > 0 && (
        <div className="fx-fc-dock" role="toolbar" aria-label="Thao tác với nhân vật đã chọn">
          <span className="fx-fc-dock-avs">{picked.slice(0, 4).map((id) => byId.get(id) && <Avatar key={id} p={byId.get(id)!} />)}</span>
          <span className="fx-strong">Đã chọn {picked.length}</span>
          <button
            type="button"
            className="setting-btn setting-btn--primary"
            disabled={picked.length < 2}
            onClick={() => act({ action: "merge", target: picked[0], sources: picked.slice(1) }, `Đã gộp ${picked.length} nhóm — bấm Hoàn tác nếu nhầm`)}
          >
            <GitMerge size={14} aria-hidden /> {picked.length < 2 ? "Chọn thêm để gộp" : `Gộp vào ${first ? personName(first) : "nhân vật đầu"}`}
          </button>
          <IconBtn icon={<X size={15} aria-hidden />} label="Bỏ chọn" onClick={() => setPicked([])} />
        </div>
      )}
      {toast && (
        <div className="fx-fc-toast" role="status">
          <Check size={14} aria-hidden /> {toast}
        </div>
      )}
    </div>
  );
}

export function Avatar({ p, big }: { p: { cover_face_id: string | null; seq: number; label: string | null }; big?: boolean }) {
  return p.cover_face_id ? (
    // eslint-disable-next-line @next/next/no-img-element -- ảnh cắt khuôn mặt dẫn xuất
    <img className={`fx-avatar ${big ? "fx-avatar--big" : ""}`} src={faceImg(p.cover_face_id)} alt={personName(p)} loading="lazy" />
  ) : (
    <span className={`fx-avatar fx-avatar--empty ${big ? "fx-avatar--big" : ""}`} aria-hidden>
      ?
    </span>
  );
}

/* ------------------------------------------------------------------ trang một nhân vật */
type PFace = { id: string; file_id: string; quality: number; assigned_by: string; name: string; path: string; taken_at: string | null; taken_at_source: string | null };
type PDetail = {
  person: { id: string; seq: number; label: string | null; notes: string; hidden: boolean; verified_at: string | null; cover_face_id: string | null };
  faces: PFace[];
  timeline: { month: string; images: number }[];
  bySource: { id: string; code: string; name: string; images: number }[];
  together: { id: string; seq: number; label: string | null; shared_images: number }[];
  myRole: string;
};
type Similar = { id: string; file_id: string; person_id: string | null; seq: number | null; label: string | null; name: string; similarity: number };

function PersonPage({ id, settings }: { id: string; settings: Settings }) {
  const fx = useFx();
  const un = id === "unassigned";
  const [d, setD] = useState<PDetail | null>(null);
  const [all, setAll] = useState<Person[]>([]);
  const [sel, setSel] = useState<string[]>([]);
  const [label, setLabel] = useState("");
  const [notes, setNotes] = useState("");
  const [saved, setSaved] = useState(false);
  const [moveTo, setMoveTo] = useState("");
  const [similar, setSimilar] = useState<{ face: string; rows: Similar[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const simRef = useRef<HTMLElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const canEdit = settings.myRole !== "viewer";

  const loaded = d !== null;
  useEffect(() => {
    if (loaded) top.current?.closest(".fx-center")?.scrollTo({ top: 0 });
  }, [loaded]);
  const load = useCallback(async () => {
    try {
      const [r, p] = await Promise.all([api<PDetail>(`/cases/${fx.caseId}/persons/${id}`), api<{ persons: Person[] }>(`/cases/${fx.caseId}/persons?hidden=1`)]);
      setD(r);
      setAll(p.persons);
      setLabel(r.person.label ?? "");
      setNotes(r.person.notes ?? "");
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [fx.caseId, id]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- setState chỉ chạy sau await
    void load();
  }, [load]);
  useEffect(() => {
    if (similar) simRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [similar]);

  const act = async (json: Record<string, unknown>, after?: (r: { personId?: string }) => void) => {
    setErr(null);
    try {
      const r = await api<{ personId?: string }>(`/cases/${fx.caseId}/faces/action`, { method: "POST", json });
      setSel([]);
      if (after) after(r);
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const patch = async (json: Record<string, unknown>) => {
    setErr(null);
    try {
      await api(`/cases/${fx.caseId}/persons/${id}`, { method: "PATCH", json });
      await load();
      return true;
    } catch (e) {
      setErr((e as Error).message);
      return false;
    }
  };
  const saveName = async () => {
    if (!d || (label === (d.person.label ?? "") && notes === (d.person.notes ?? ""))) return;
    if (await patch({ label, notes })) {
      setSaved(true);
      setTimeout(() => setSaved(false), 1800);
    }
  };
  const showSimilar = async (faceId: string) => {
    try {
      setSimilar({ face: faceId, rows: (await api<{ similar: Similar[] }>(`/faces/${faceId}?limit=30`)).similar });
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const allById = useMemo(() => new Map(all.map((x) => [x.id, x])), [all]);

  if (err && !d) return <ErrorBox error={err} />;
  if (!d) return <FacesSkeleton />;
  // Ảnh đại diện tự động = mặt rõ nhất (như danh sách), trừ khi người dùng đã chọn.
  const best = d.faces.reduce<PFace | null>((m, f) => (!m || f.quality > m.quality ? f : m), null);
  const p = { ...d.person, cover_face_id: d.person.cover_face_id ?? best?.id ?? null };
  const maxM = Math.max(1, ...d.timeline.map((t) => t.images));
  const known = d.timeline.filter((t) => t.month !== "unknown");
  const unknownN = d.timeline.find((t) => t.month === "unknown")?.images ?? 0;
  const others = all.filter((x) => x.id !== id);
  const nImages = new Set(d.faces.map((f) => f.file_id)).size;
  const dated = d.faces
    .map((f) => f.taken_at)
    .filter((x): x is string => !!x)
    .sort();

  return (
    <div className="fx-page fx-fc" ref={top}>
      <header className={`fx-fc-hero ${un ? "is-un" : ""}`}>
        {un ? (
          <span className="fx-fc-hero-ico">
            <Clock3 size={34} aria-hidden />
          </span>
        ) : (
          <span className="fx-fc-av-wrap fx-fc-hero-av">
            <Avatar p={p} big />
            {p.verified_at && (
              <span className="fx-fc-verified" title="Đã xác minh">
                <BadgeCheck size={20} aria-label="Đã xác minh" />
              </span>
            )}
          </span>
        )}
        <div className="fx-fc-hero-main">
          {un ? (
            <h2 className="fx-h2">Khuôn mặt chưa vào nhóm</h2>
          ) : canEdit ? (
            <>
              <input
                className="fx-fc-name"
                value={label}
                maxLength={200}
                placeholder={`Chưa định danh #${p.seq}`}
                title="Bấm để đặt tên — hệ thống không tự đặt tên"
                aria-label="Tên nhân vật (đặt tay)"
                onChange={(e) => setLabel(e.target.value)}
                onBlur={saveName}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              />
              <input
                className="fx-fc-notes"
                value={notes}
                placeholder="Thêm ghi chú…"
                aria-label="Ghi chú"
                onChange={(e) => setNotes(e.target.value)}
                onBlur={saveName}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              />
            </>
          ) : (
            <h2 className="fx-h2">{personName(p)}</h2>
          )}
          <div className="fx-fc-hero-stats">
            <span title="Số lần xuất hiện">
              <ScanFace size={13} aria-hidden /> {fmtNum(d.faces.length)} lần
            </span>
            <span title="Số ảnh">
              <ImageIcon size={13} aria-hidden /> {fmtNum(nImages)} ảnh
            </span>
            {!un && d.bySource.length > 0 && (
              <span title="Số nguồn dữ liệu">
                <Images size={13} aria-hidden /> {fmtNum(d.bySource.length)} nguồn
              </span>
            )}
            {dated.length > 0 && (
              <span title="Lần thấy đầu – cuối">
                <CalendarRange size={13} aria-hidden /> {dmy(dated[0])} – {dmy(dated[dated.length - 1])}
              </span>
            )}
            {saved && (
              <span className="fx-fc-saved">
                <Check size={13} aria-hidden /> Đã lưu
              </span>
            )}
            {p.hidden && <span className="fx-badge">Đã ẩn</span>}
          </div>
          {un && <p className="fx-fc-hero-note">Khuôn mặt đủ rõ nhưng mới xuất hiện ít lần — có thêm ảnh của cùng người là tự vào nhóm. Có thể chọn rồi tách thành nhân vật ngay.</p>}
        </div>
        {!un && (
          <div className="fx-fc-hero-act">
            {canEdit && (
              <button type="button" className={`setting-btn ${p.verified_at ? "fx-fc-on" : ""}`} aria-pressed={Boolean(p.verified_at)} onClick={() => patch({ verified: !p.verified_at })}>
                <BadgeCheck size={14} aria-hidden /> {p.verified_at ? "Đã xác minh" : "Xác minh"}
              </button>
            )}
            <IconBtn icon={<Network size={15} aria-hidden />} label="Xem trên sơ đồ quan hệ" onClick={() => fx.go("relationships", { focus: id })} />
            {canEdit && <IconBtn icon={p.hidden ? <Eye size={15} aria-hidden /> : <EyeOff size={15} aria-hidden />} label={p.hidden ? "Hiện lại nhân vật" : "Ẩn nhân vật"} onClick={() => patch({ hidden: !p.hidden })} />}
          </div>
        )}
      </header>
      <ErrorBox error={err} />

      <div className={`fx-fc-layout ${un ? "is-un" : ""}`}>
        <section className="fx-fc-gallery" aria-label="Kho ảnh của nhân vật">
          <header className="fx-fc-sec-head">
            <h3 className="fx-h3">{un ? "Khuôn mặt" : "Kho ảnh của nhân vật"}</h3>
            <span className="fx-muted">Bấm ảnh để xem tệp gốc · tích chọn để tách/chuyển</span>
          </header>
          <div className="fx-faces">
            {d.faces.map((f) => (
              <div key={f.id} className={`fx-face ${sel.includes(f.id) ? "is-picked" : ""} ${similar?.face === f.id ? "is-sim" : ""}`}>
                {canEdit && (
                  <input
                    type="checkbox"
                    className="fx-person-check"
                    aria-label={`Chọn khuôn mặt trong ${f.name}`}
                    checked={sel.includes(f.id)}
                    onChange={(e) => setSel(e.target.checked ? [...sel, f.id] : sel.filter((x) => x !== f.id))}
                  />
                )}
                <button type="button" className="fx-face-img" onClick={() => fx.select({ kind: "file", id: f.file_id })} title={`${f.path}\nĐộ rõ ${f.quality}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- ảnh cắt khuôn mặt dẫn xuất */}
                  <img src={faceImg(f.id)} alt={`Khuôn mặt trong ${f.name}`} loading="lazy" />
                </button>
                <span className="fx-face-meta">
                  {f.taken_at ? dmy(f.taken_at) : "—"}
                  {f.assigned_by === "user" && (
                    <span className="fx-edited" title="Đã sửa tay">
                      <Scissors size={10} aria-label="Đã sửa tay" />
                    </span>
                  )}
                </span>
                <button type="button" className="fx-link fx-face-sim" onClick={() => showSimilar(f.id)}>
                  Mặt giống
                </button>
              </div>
            ))}
          </div>
        </section>

        {!un && (
          <aside className="fx-fc-aside">
            <section className="fx-fc-card" aria-labelledby="fx-p-tl">
              <h3 className="fx-h3" id="fx-p-tl">
                <CalendarRange size={15} aria-hidden /> Xuất hiện theo tháng
              </h3>
              {known.length ? (
                <div className="fx-months" role="img" aria-label="Số ảnh theo tháng">
                  {known.map((t) => (
                    <span key={t.month} className="fx-month" title={`Tháng ${t.month.slice(5)}/${t.month.slice(0, 4)}: ${t.images} ảnh`}>
                      <span className="fx-month-bar" style={{ height: `${Math.max(6, (t.images / maxM) * 100)}%` }} />
                      <span className="fx-month-lbl">
                        {t.month.slice(5)}/{t.month.slice(2, 4)}
                      </span>
                    </span>
                  ))}
                </div>
              ) : (
                <p className="setting-empty">Không ảnh nào có thời gian chụp.</p>
              )}
              {unknownN > 0 && <p className="setting-hint">+ {fmtNum(unknownN)} ảnh không có thời gian chụp — không suy đoán.</p>}
            </section>
            {d.together.length > 0 && (
              <section className="fx-fc-card" aria-label="Thường xuất hiện cùng">
                <h3 className="fx-h3">
                  <Users size={15} aria-hidden /> Thường xuất hiện cùng
                </h3>
                <ul className="fx-fc-with">
                  {d.together.slice(0, 8).map((t) => (
                    <li key={t.id}>
                      <button type="button" onClick={() => fx.go("faces", { person: t.id })}>
                        <Avatar p={{ cover_face_id: allById.get(t.id)?.cover_face_id ?? null, seq: t.seq, label: t.label }} />
                        <span className="fx-ellipsis">{personName(t)}</span>
                        <span className="fx-muted">{fmtNum(t.shared_images)} ảnh chung</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section className="fx-fc-card" aria-label="Theo nguồn dữ liệu">
              <h3 className="fx-h3">
                <Images size={15} aria-hidden /> Theo nguồn dữ liệu
              </h3>
              <ul className="fx-fc-src">
                {d.bySource.map((s) => (
                  <li key={s.id}>
                    <span className="fx-ellipsis">
                      <span className="mono fx-muted">{s.code}</span> {s.name}
                    </span>
                    <b>{fmtNum(s.images)}</b>
                    <i style={{ width: `${(s.images / Math.max(1, nImages)) * 100}%` }} aria-hidden />
                  </li>
                ))}
              </ul>
            </section>
          </aside>
        )}
      </div>

      {similar && (
        <section className="fx-panel fx-fc-sim" aria-label="Khuôn mặt giống nhất" ref={simRef}>
          <header className="fx-fc-sec-head">
            <h3 className="fx-h3">
              Khuôn mặt giống nhất trong hồ sơ <InfoTip>Gợi ý theo độ giống — không phải kết luận cùng người.</InfoTip>
            </h3>
            <IconBtn icon={<X size={14} aria-hidden />} label="Đóng" onClick={() => setSimilar(null)} />
          </header>
          <div className="fx-faces">
            {similar.rows.map((r) => (
              <div key={r.id} className="fx-face">
                <button type="button" className="fx-face-img" onClick={() => fx.select({ kind: "file", id: r.file_id })} title={r.name}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- ảnh cắt khuôn mặt dẫn xuất */}
                  <img src={faceImg(r.id)} alt={`Khuôn mặt trong ${r.name}`} loading="lazy" />
                  <span className="fx-fc-pct">{Math.round(r.similarity * 100)}%</span>
                </button>
                {r.person_id ? (
                  <button type="button" className="fx-link fx-face-meta" onClick={() => fx.go("faces", { person: r.person_id })}>
                    {r.label || `#${r.seq}`}
                  </button>
                ) : (
                  <span className="fx-face-meta fx-muted">chưa nhóm</span>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {canEdit && sel.length > 0 && (
        <div className="fx-selbar fx-fc-dock" role="toolbar" aria-label="Thao tác với khuôn mặt đã chọn">
          <span className="fx-strong">Đã chọn {sel.length}</span>
          <IconBtn icon={<Scissors size={15} aria-hidden />} label="Tách ra nhân vật mới" onClick={() => act({ action: "move", faceIds: sel, to: "new" }, (r) => r.personId && fx.go("faces", { person: r.personId }))} />
          {!un && <IconBtn icon={<UserMinus size={15} aria-hidden />} label="Không phải người này" onClick={() => act({ action: "move", faceIds: sel, to: null })} />}
          <select className="fx-fc-select fx-move" aria-label="Chuyển sang nhân vật" value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
            <option value="">Chuyển sang nhân vật…</option>
            {others.map((o) => (
              <option key={o.id} value={o.id}>
                {personName(o)} ({o.face_count})
              </option>
            ))}
          </select>
          <button type="button" className="setting-btn" disabled={!moveTo} onClick={() => act({ action: "move", faceIds: sel, to: moveTo })}>
            Chuyển
          </button>
          {!un && <IconBtn icon={<UserSquare size={15} aria-hidden />} label="Đặt làm ảnh đại diện (chọn đúng 1 mặt)" disabled={sel.length !== 1} onClick={() => patch({ coverFaceId: sel[0] })} />}
          <IconBtn icon={<X size={15} aria-hidden />} label="Bỏ chọn" onClick={() => setSel([])} />
        </div>
      )}
    </div>
  );
}
