import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Briefcase, ChartNoAxesColumn, Globe, Database, FileText, FolderPlus, HardDrive, Image, LogOut, Music, Pencil, Search, Smartphone, Trash2, Users, Video, X } from 'lucide-react'
import { api, ApiError, fmtSize, isAbortError } from '../api'
import type { Case, Kind, SyncState } from '../api'
import { SyncRing } from '../components/SyncRing'
import { getUser, logout } from '../auth'
import { useI18n } from '../i18n'
import { NotificationBell } from '../notify'

const ddmmyyyy = (iso: string) => (iso && iso.length >= 10 ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '')

export default function CaseDashboard() {
  const navigate = useNavigate()
  const { lang, theme } = useI18n()
  const L = (vi: string, en: string) => (lang === 'vi' ? vi : en)
  const isDark = theme === 'dark'
  const isLightHud = theme === 'light'
  const user = getUser()

  const cachedCases = api.peekCases()
  const [cases, setCases] = useState<Case[]>(() => cachedCases ?? [])
  const [loading, setLoading] = useState(() => !cachedCases)
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')

  // Modal tạo / sửa vụ án
  const [modal, setModal] = useState<{ mode: 'create' | 'edit'; target?: Case } | null>(null)
  const [fName, setFName] = useState('')
  const [fCode, setFCode] = useState('')
  const [fNote, setFNote] = useState('')
  const [fOfficer, setFOfficer] = useState('')
  const [fPlace, setFPlace] = useState('')
  const [fSeized, setFSeized] = useState('')
  const [busy, setBusy] = useState(false)
  const [formErr, setFormErr] = useState('')

  // Modal xóa vụ án
  const [delTarget, setDelTarget] = useState<Case | null>(null)
  const [delBusy, setDelBusy] = useState(false)
  const [trash, setTrash] = useState(0)

  const load = async () => {
    try {
      api.trash().then(r => setTrash(r.size)).catch(() => {})
      const list = await api.cases()
      setCases(list)
      setErr('')
    } catch (e) {
      if (isAbortError(e)) return
      setErr(e instanceof ApiError ? e.message : L('Không tải được danh sách vụ án', 'Failed to load cases'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  // trạng thái đồng bộ CDS của mọi thiết bị, 3s/lần -> viền thẻ vụ án
  const [syncSt, setSyncSt] = useState<SyncState[]>([])
  useEffect(() => {
    let alive = true
    const tick = () => api.syncState().then(r => { if (alive) setSyncSt(r.items) }).catch(() => {})
    tick()
    const id = setInterval(tick, 3000)
    return () => { alive = false; clearInterval(id) }
  }, [])

  const stats = useMemo(() => {
    let subjects = 0
    let devices = 0
    let files = 0
    let bytes = 0
    const kinds: Record<Kind, number> = { image: 0, video: 0, audio: 0, document: 0, other: 0 }
    for (const c of cases) {
      subjects += c.subject_count ?? 0
      devices += c.device_count ?? 0
      files += c.count ?? 0
      bytes += c.total_bytes ?? 0
      for (const k of Object.keys(kinds) as Kind[]) kinds[k] += c.by_kind?.[k] ?? 0
    }
    const avg = cases.length ? Math.round(bytes / cases.length) : 0
    return { cases: cases.length, subjects, devices, files, bytes, kinds, avg }
  }, [cases])

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return cases
    return cases.filter(c =>
      c.name.toLowerCase().includes(s) ||
      (c.code || '').toLowerCase().includes(s) ||
      (c.note || '').toLowerCase().includes(s)
    )
  }, [cases, q])

  const openCreate = () => {
    setFName('')
    setFCode('')
    setFNote('')
    setFOfficer('')
    setFPlace('')
    setFSeized(new Date().toISOString().slice(0, 10))
    setFormErr('')
    setModal({ mode: 'create' })
  }

  const openEdit = (c: Case) => {
    setFName(c.name)
    setFCode(c.code || '')
    setFNote(c.note || '')
    setFOfficer(c.officer || '')
    setFPlace(c.place || '')
    setFSeized(c.seized_on || '')
    setFormErr('')
    setModal({ mode: 'edit', target: c })
  }

  const submitModal = async (e: React.FormEvent) => {
    e.preventDefault()
    const name = fName.trim()
    if (!name) {
      setFormErr(L('Nhập tên vụ án', 'Enter case name'))
      return
    }
    setBusy(true)
    setFormErr('')
    try {
      const extra = { officer: fOfficer, place: fPlace, seized_on: fSeized }
      if (modal?.mode === 'create') {
        await api.createCase(name, fNote.trim() || undefined, fCode.trim() || undefined, extra)
      } else if (modal?.mode === 'edit' && modal.target) {
        await api.updateCase(modal.target.name, name, fNote.trim(), fCode.trim() || undefined, extra)
      }
      setModal(null)
      await load()
    } catch (e) {
      setFormErr(e instanceof ApiError ? e.message : L('Thao tác thất bại', 'Action failed'))
    } finally {
      setBusy(false)
    }
  }

  const confirmDelete = async () => {
    if (!delTarget) return
    setDelBusy(true)
    try {
      await api.deleteCase(delTarget.name)
      setDelTarget(null)
      await load()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : L('Xóa thất bại', 'Delete failed'))
      setDelTarget(null)
    } finally {
      setDelBusy(false)
    }
  }

  const purgeTrash = async () => {
    if (!window.confirm(L(`Xóa vĩnh viễn ${fmtSize(trash)} trong thùng rác? Không thể khôi phục.`, `Permanently delete ${fmtSize(trash)} in trash? This cannot be undone.`))) return
    try {
      await api.purgeTrash()
      setTrash(0)
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : L('Dọn thùng rác thất bại', 'Empty trash failed'))
    }
  }

  const cardCls = isDark
    ? 'bg-[#071530]/90 border-white/10 text-white hover:border-[#0284c7]/50'
    : isLightHud
      ? 'bg-white/95 border-slate-200 text-slate-800 hover:border-[#0284c7]'
      : 'bg-card border-line text-ink hover:border-primary'

  const statCls = isDark
    ? 'bg-[#071530]/85 border-white/10 text-white'
    : isLightHud
      ? 'bg-white/95 border-slate-200 text-slate-800'
      : 'bg-card border-line text-ink'

  return (
    <div className={`${isDark ? 'app-bg' : isLightHud ? 'app-bg-light' : 'bg-canvas'} min-h-dvh w-full text-ink flex flex-col`}>
      {/* Header */}
      <header className="sticky top-0 z-30 shrink-0 bg-white text-[#111827] border-b border-slate-200">
        <div className="flex h-11 items-center justify-between px-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="inline-flex items-center gap-2 font-display font-semibold leading-none text-xl whitespace-nowrap">
              <img src="/logo.png" width={30} height={30} alt="" aria-hidden="true" className="shrink-0" />
              <span>
                <span className={isDark ? 'text-white' : 'text-[#111827]'}>Forensic</span>{" "}
                <span className={isDark ? 'text-[#0284c7]' : 'text-[#0284c7]'}>Investigation</span>
              </span>
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigate('/cases/__all__/subjects')}
              className="inline-flex items-center gap-1.5 rounded bg-slate-100 hover:bg-slate-200 text-[#111827] px-2.5 py-1 text-sm font-semibold transition-colors cursor-pointer"
            >
              <Globe size={13} />
              <span>{L('Hệ thống', 'System')}</span>
            </button>
            <button
              type="button"
              onClick={() => window.open('https://forensic.vibotics.vn', '_blank', 'noopener')}
              className="inline-flex items-center gap-1.5 rounded bg-slate-100 hover:bg-slate-200 text-[#111827] px-2.5 py-1 text-sm font-semibold transition-colors cursor-pointer"
            >
              <ChartNoAxesColumn size={13} />
              <span>{L('Phân tích', 'Analyze')}</span>
            </button>
            <NotificationBell />
            {user && (
              <span className={`hidden sm:inline text-sm px-1.5 font-semibold ${isDark ? 'text-white' : 'text-[#111827]'}`}>{user}</span>
            )}
            <button
              type="button"
              onClick={() => { logout(); navigate('/login') }}
              title={L('Đăng xuất', 'Sign out')}
              aria-label={L('Đăng xuất', 'Sign out')}
              className="inline-flex items-center gap-1 rounded bg-slate-100 hover:bg-red-200 text-[#111827] px-2.5 py-1 text-sm font-semibold transition-colors cursor-pointer"
            >
              <LogOut size={13} />
            </button>
          </div>
        </div>
      </header>

      <main className="w-full flex-1 px-4 sm:px-6 py-4 space-y-4">
        {/* Thống kê */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold opacity-85">{L('Thống kê', 'Statistics')}</h2>
            {trash > 0 && (
              <button type="button" onClick={purgeTrash} className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-current/15 text-sm font-semibold hover:text-red-500 cursor-pointer">
                <Trash2 size={14} aria-hidden />
                {L('Dọn thùng rác', 'Empty trash')} · {fmtSize(trash)}
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className={`rounded-xl border p-3.5 shadow-sm flex items-center gap-3 ${statCls}`}>
            <div className="h-10 w-10 rounded-lg flex items-center justify-center shrink-0" style={{ backgroundColor: 'var(--color-accent-15)', color: 'var(--color-accent-text)' }}>
              <Briefcase size={20} strokeWidth={1.5} />
            </div>
            <div className="min-w-0">
              <div className="text-[13px] opacity-85">{L('Vụ án', 'Cases')}</div>
              <div className="font-mono text-2xl font-medium tabular-nums">{stats.cases}</div>
            </div>
          </div>

          <div className={`rounded-xl border p-3.5 shadow-sm flex items-center gap-3 ${statCls}`}>
            <div className="h-10 w-10 rounded-lg flex items-center justify-center shrink-0" style={{ backgroundColor: '#fbbf241f', color: '#fbbf24' }}>
              <Users size={20} strokeWidth={1.5} />
            </div>
            <div className="min-w-0">
              <div className="text-[13px] opacity-85">{L('Đối tượng', 'Subjects')}</div>
              <div className="font-mono text-2xl font-medium tabular-nums">{stats.subjects}</div>
            </div>
          </div>

          <div className={`rounded-xl border p-3.5 shadow-sm flex items-center gap-3 ${statCls}`}>
            <div className="h-10 w-10 rounded-lg flex items-center justify-center shrink-0" style={{ backgroundColor: '#34d3991f', color: '#34d399' }}>
              <Smartphone size={20} strokeWidth={1.5} />
            </div>
            <div className="min-w-0">
              <div className="text-[13px] opacity-85">{L('Thiết bị', 'Devices')}</div>
              <div className="font-mono text-2xl font-medium tabular-nums">{stats.devices}</div>
            </div>
          </div>

          <div className={`rounded-xl border p-3.5 shadow-sm flex items-center gap-3 ${statCls}`}>
            <div className="h-10 w-10 rounded-lg flex items-center justify-center shrink-0" style={{ backgroundColor: '#a78bfa1f', color: '#a78bfa' }}>
              <Database size={20} strokeWidth={1.5} />
            </div>
            <div className="min-w-0">
              <div className="text-[13px] opacity-85">{L('Dữ liệu', 'Evidence')}</div>
              <div className="flex items-baseline gap-2">
                <span className="font-mono text-2xl font-medium tabular-nums truncate">{fmtSize(stats.bytes)}</span>
                <span className="text-sm opacity-80 tabular-nums">{stats.files.toLocaleString()} {L('tệp', 'files')}</span>
                <span className="text-sm opacity-80 tabular-nums hidden sm:inline">· {fmtSize(stats.avg)}/{L('vụ', 'case')}</span>
              </div>
            </div>
          </div>
          </div>
        </div>


        {/* Danh sách vụ án */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold opacity-85">{L('Danh sách vụ án', 'Case List')}</h2>
            <div className="flex flex-wrap items-center gap-2.5 flex-1 justify-end">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 opacity-50" />
            <input
              type="text"
              value={q}
              onChange={e => setQ(e.target.value)}
              placeholder={L('Tìm vụ án, mã hồ sơ...', 'Search cases, code...')}
              className={`h-9 w-full rounded-lg border pl-9 pr-3 text-base outline-none ${
                isDark
                  ? 'bg-[#071530]/90 border-white/15 text-white placeholder:text-white/40 focus:border-[#0284c7]'
                  : 'bg-white border-slate-300 text-slate-800 placeholder:text-slate-400 focus:border-[#0284c7]'
              }`}
            />
          </div>
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white px-3.5 text-base font-semibold transition-colors cursor-pointer shadow-sm"
              >
                <FolderPlus size={15} />
                <span>{L('Tạo vụ án', 'New Case')}</span>
              </button>
            </div>
          </div>

        {err && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-base text-red-500">
            {err}
          </div>
        )}

        {/* Danh sách Vụ án */}
        {loading ? (
          <div className="py-16 text-center text-base opacity-60">{L('Đang tải...', 'Loading...')}</div>
        ) : filtered.length === 0 ? (
          <div className={`rounded-xl border py-14 text-center ${statCls}`}>
            <Briefcase size={32} className="mx-auto mb-2 opacity-40" />
            <div className="text-base font-semibold opacity-90">
              {q ? L('Không tìm thấy vụ án', 'No matching cases') : L('Chưa có vụ án nào', 'No cases yet')}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3.5">
            {filtered.map(c => {
              const k = c.by_kind || {}
              const ds = syncSt.filter(x => x.case_name === c.name)
              const cst: 'sending' | 'done' | 'none' = !ds.length ? 'none' : ds.some(x => x.state === 'sending') ? 'sending' : ds.every(x => x.state === 'done') ? 'done' : 'none'
              const run = ds.filter(x => x.state === 'sending')
              const cpct = Math.min(100, Math.round((100 * run.reduce((n, x) => n + x.sent, 0)) / Math.max(1, run.reduce((n, x) => n + x.total, 0))))
              return (
                <div
                  key={c.name}
                  onClick={() => navigate(`/cases/${encodeURIComponent(c.name)}/subjects`)}
                  className={`group relative rounded-xl border p-4 shadow-sm transition-colors cursor-pointer flex flex-col justify-between gap-3 ${cardCls}`}
                >
                  <SyncRing
                      st={cst}
                      pct={cpct}
                      pending={cst === 'sending' && run.every(x => x.status === 'pending')}
                      label={cst === 'sending' ? `${L('Đồng bộ CDS', 'Syncing CDS')} ${cpct}%` : cst === 'done' ? L('Đã đồng bộ CDS', 'Synced to CDS') : L('Chưa đồng bộ CDS', 'Not synced to CDS')}
                    />
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="text-lg font-semibold truncate group-hover:text-[#0284c7] transition-colors">
                          {c.name}
                        </h2>
                        {c.code && (
                          <span className="rounded bg-[#0284c7]/15 text-[#0284c7] px-1.5 py-0.5 text-[13px] font-mono font-semibold">
                            {c.code}
                          </span>
                        )}
                      </div>
                      <div className="text-[13px] opacity-60 mt-0.5">
                        {L('Ngày tạo', 'Created')}: {ddmmyyyy(c.created_at)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0" onClick={e => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => openEdit(c)}
                        title={L('Sửa', 'Edit')}
                        className="p-1.5 rounded-md opacity-60 hover:opacity-100 hover:bg-white/10 transition-colors cursor-pointer"
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDelTarget(c)}
                        title={L('Xóa', 'Delete')}
                        className="p-1.5 rounded-md opacity-60 hover:opacity-100 hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  {c.note && (
                    <p className="text-sm opacity-90 line-clamp-2">{c.note}</p>
                  )}

                  {/* 3 ô số liệu chính */}
                  {/* icon và số liệu cùng 1 hàng cho dễ đọc */}
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { icon: <Users size={13} style={{ color: '#fbbf24' }} />, label: L('Đối tượng', 'Subjects'), value: String(c.subject_count ?? 0) },
                      { icon: <Smartphone size={13} style={{ color: '#34d399' }} />, label: L('Thiết bị', 'Devices'), value: String(c.device_count) },
                      { icon: <HardDrive size={13} style={{ color: '#a78bfa' }} />, label: L('Dung lượng', 'Size'), value: fmtSize(c.total_bytes ?? 0) },
                    ].map((m) => (
                      <div key={m.label} className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 border ${isDark ? 'bg-white/5 border-white/10' : 'bg-slate-50 border-slate-200'}`}>
                        {m.icon}
                        <span className="text-xs opacity-80 truncate">{m.label}</span>
                        <span className="ml-auto font-mono text-base font-medium tabular-nums truncate">{m.value}</span>
                      </div>
                    ))}
                  </div>

                  {/* Phân loại tệp */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
                    {(k.image ?? 0) > 0 && (
                      <span className="inline-flex items-center gap-1 rounded px-1 py-0.5 tabular-nums opacity-90">
                        <Image size={11} /> {(k.image ?? 0).toLocaleString()}
                      </span>
                    )}
                    {(k.video ?? 0) > 0 && (
                      <span className="inline-flex items-center gap-1 rounded px-1 py-0.5 tabular-nums opacity-90">
                        <Video size={11} /> {(k.video ?? 0).toLocaleString()}
                      </span>
                    )}
                    {(k.audio ?? 0) > 0 && (
                      <span className="inline-flex items-center gap-1 rounded px-1 py-0.5 tabular-nums opacity-90">
                        <Music size={11} /> {(k.audio ?? 0).toLocaleString()}
                      </span>
                    )}
                    {(k.document ?? 0) > 0 && (
                      <span className="inline-flex items-center gap-1 rounded px-1 py-0.5 tabular-nums opacity-90">
                        <FileText size={11} /> {(k.document ?? 0).toLocaleString()}
                      </span>
                    )}
                    <span className="ml-auto text-[13px] opacity-60 tabular-nums">
                      {c.count.toLocaleString()} {L('tệp', 'files')}
                    </span>
                  </div>

                  {/* Hành động nhanh */}
                  <div className="flex items-center gap-2 pt-2 border-t border-current/10" onClick={e => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => navigate(`/cases/${encodeURIComponent(c.name)}/subjects`)}
                      className="flex-1 h-8 rounded-lg bg-white/10 hover:bg-white/15 text-sm font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Users size={13} />
                      <span>{L('Đối tượng', 'Subjects')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate(`/cases/${encodeURIComponent(c.name)}`)}
                      className="flex-1 h-8 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <ChartNoAxesColumn size={13} />
                      <span>{L('Phân tích', 'Analyze')}</span>
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
        </div>
      </main>

      {/* Modal Tạo / Sửa Vụ án */}
      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => !busy && setModal(null)}>
          <div
            className={`w-full max-w-md rounded-xl border p-5 shadow-xl ${
              isDark ? 'bg-[#071530] border-white/15 text-white' : 'bg-white border-slate-200 text-slate-800'
            }`}
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold">
                {modal.mode === 'create' ? L('Tạo vụ án mới', 'New Case') : L('Sửa vụ án', 'Edit Case')}
              </h3>
              <button type="button" onClick={() => !busy && setModal(null)} className="p-1 opacity-60 hover:opacity-100 cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <form onSubmit={submitModal} className="space-y-3">
              <div>
                <label className="block text-sm font-semibold opacity-90 mb-1">{L('Tên vụ án', 'Case name')} *</label>
                <input
                  type="text"
                  autoFocus
                  value={fName}
                  onChange={e => setFName(e.target.value)}
                  placeholder={L('VD: Vụ án A', 'e.g. Case A')}
                  className={`h-9 w-full rounded-lg border px-3 text-base outline-none ${
                    isDark ? 'bg-[#040d21] border-white/15 text-white' : 'bg-slate-50 border-slate-300 text-slate-800'
                  }`}
                />
              </div>
              <div>
                <label className="block text-sm font-semibold opacity-90 mb-1">{L('Mã hồ sơ', 'Case code')}</label>
                <input
                  type="text"
                  value={fCode}
                  onChange={e => setFCode(e.target.value)}
                  placeholder={L('Tùy chọn', 'Optional')}
                  className={`h-9 w-full rounded-lg border px-3 text-base outline-none ${
                    isDark ? 'bg-[#040d21] border-white/15 text-white' : 'bg-slate-50 border-slate-300 text-slate-800'
                  }`}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-semibold opacity-90 mb-1">{L('Người phụ trách', 'Officer in charge')}</label>
                  <input
                    type="text"
                    value={fOfficer}
                    onChange={e => setFOfficer(e.target.value)}
                  placeholder={L('Họ tên cán bộ', 'Officer name')}
                    className={`h-9 w-full rounded-lg border px-3 text-base outline-none ${
                      isDark ? 'bg-[#040d21] border-white/15 text-white' : 'bg-slate-50 border-slate-300 text-slate-800'
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold opacity-90 mb-1">{L('Ngày thu giữ', 'Seized on')}</label>
                  <input
                    type="date"
                    value={fSeized}
                    onChange={e => setFSeized(e.target.value)}
                    className={`h-9 w-full rounded-lg border px-3 text-base outline-none ${
                      isDark ? 'bg-[#040d21] border-white/15 text-white' : 'bg-slate-50 border-slate-300 text-slate-800'
                    }`}
                  />
                </div>
              </div>
              <div>
                  <label className="block text-sm font-semibold opacity-90 mb-1">{L('Địa điểm thu giữ', 'Place of seizure')}</label>
                  <input
                    type="text"
                    value={fPlace}
                    onChange={e => setFPlace(e.target.value)}
                  placeholder={L('VD: 12 Lê Lợi, Q.1', 'e.g. 12 Main St')}
                    className={`h-9 w-full rounded-lg border px-3 text-base outline-none ${
                      isDark ? 'bg-[#040d21] border-white/15 text-white' : 'bg-slate-50 border-slate-300 text-slate-800'
                    }`}
                  />
                </div>
              <div>
                <label className="block text-sm font-semibold opacity-90 mb-1">{L('Ghi chú', 'Note')}</label>
                <textarea
                  rows={2}
                  value={fNote}
                  onChange={e => setFNote(e.target.value)}
                  placeholder={L('Tùy chọn', 'Optional')}
                  className={`w-full rounded-lg border px-3 py-2 text-base outline-none ${
                    isDark ? 'bg-[#040d21] border-white/15 text-white' : 'bg-slate-50 border-slate-300 text-slate-800'
                  }`}
                />
              </div>
              {formErr && <p className="text-sm text-red-500">{formErr}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setModal(null)}
                  className="h-9 px-3.5 rounded-lg border border-current/15 text-sm font-semibold hover:bg-current/5 cursor-pointer"
                >
                  {L('Hủy', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="h-9 px-4 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white text-sm font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {busy ? L('Đang lưu...', 'Saving...') : L('Lưu', 'Save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Xóa Vụ án */}
      {delTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => !delBusy && setDelTarget(null)}>
          <div
            className={`w-full max-w-sm rounded-xl border p-5 shadow-xl ${
              isDark ? 'bg-[#071530] border-white/15 text-white' : 'bg-white border-slate-200 text-slate-800'
            }`}
            onClick={e => e.stopPropagation()}
          >
            <h3 className="text-lg font-semibold text-red-500 mb-2">{L('Xóa vụ án', 'Delete Case')}</h3>
            <p className="text-base opacity-85 mb-4">
              {L(`Xóa vụ án "${delTarget.name}" và toàn bộ dữ liệu liên quan? Dữ liệu được chuyển vào thùng rác, chỉ mất hẳn khi dọn thùng rác.`, `Delete case "${delTarget.name}" and all its data? Data moves to trash and is only gone after emptying the trash.`)}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={delBusy}
                onClick={() => setDelTarget(null)}
                className="h-9 px-3.5 rounded-lg border border-current/15 text-sm font-semibold cursor-pointer"
              >
                {L('Hủy', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={delBusy}
                onClick={confirmDelete}
                className="h-9 px-4 rounded-lg bg-red-600 hover:bg-red-500 text-white text-sm font-semibold disabled:opacity-50 cursor-pointer"
              >
                {delBusy ? L('Đang xóa...', 'Deleting...') : L('Xóa', 'Delete')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
