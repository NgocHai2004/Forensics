import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Briefcase, Database, FileText, FolderPlus, FolderSearch, HardDrive, Image, LogOut, Music, Pencil, Search, Smartphone, Trash2, Users, Video, X } from 'lucide-react'
import { api, ApiError, fmtSize } from '../api'
import type { Case } from '../api'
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

  const [cases, setCases] = useState<Case[]>([])
  const [loading, setLoading] = useState(true)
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

  const load = async () => {
    try {
      const list = await api.cases()
      setCases(list)
      setErr('')
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : L('Không tải được danh sách vụ án', 'Failed to load cases'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const stats = useMemo(() => {
    let subjects = 0
    let devices = 0
    let files = 0
    let bytes = 0
    for (const c of cases) {
      subjects += c.subject_count ?? 0
      devices += c.device_count ?? 0
      files += c.count ?? 0
      bytes += c.total_bytes ?? 0
    }
    return { cases: cases.length, subjects, devices, files, bytes }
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

  const cardCls = isDark
    ? 'bg-[#15110a]/90 border-white/10 text-white hover:border-[#e0b44c]/50'
    : isLightHud
      ? 'bg-white/95 border-slate-200 text-slate-800 hover:border-[#8f6a1f]'
      : 'bg-card border-line text-ink hover:border-primary'

  const statCls = isDark
    ? 'bg-[#15110a]/85 border-white/10 text-white'
    : isLightHud
      ? 'bg-white/95 border-slate-200 text-slate-800'
      : 'bg-card border-line text-ink'

  return (
    <div className={`${isDark ? 'app-bg' : isLightHud ? 'app-bg-light' : 'bg-canvas'} min-h-dvh w-full text-ink flex flex-col`}>
      {/* Header */}
      <header className="sticky top-0 z-30 shrink-0 bg-[#15110a] text-white border-b border-[#0d0b06]">
        <div className="flex h-11 items-center justify-between px-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="case-highlight-box">
              <span className="case-highlight-inner px-3 py-0.5 text-[14px] font-extrabold uppercase tracking-wider text-[#e0b44c] whitespace-nowrap">
                {L('TRANG CHỦ', 'HOME')}
              </span>
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigate('/devices')}
              className="inline-flex items-center gap-1.5 rounded bg-white/10 hover:bg-[#8f6a1f] text-white px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer"
            >
              <Smartphone size={13} />
              <span>{L('Thiết bị USB', 'USB Devices')}</span>
            </button>
            <NotificationBell />
            {user && (
              <span className="hidden sm:inline text-xs text-white/75 px-1.5">{user}</span>
            )}
            <button
              type="button"
              onClick={() => { logout(); navigate('/login') }}
              title={L('Đăng xuất', 'Sign out')}
              aria-label={L('Đăng xuất', 'Sign out')}
              className="inline-flex items-center gap-1 rounded bg-white/10 hover:bg-red-500/25 text-white px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer"
            >
              <LogOut size={13} />
            </button>
          </div>
        </div>
      </header>

      <main className="w-full flex-1 px-4 sm:px-6 py-4 space-y-4">
        {/* Thống kê */}
        <div className="space-y-2">
          <h2 className="text-xs font-bold uppercase tracking-wider opacity-70">{L('Thống kê', 'Statistics')}</h2>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className={`rounded-xl border p-3.5 shadow-sm flex items-center gap-3 ${statCls}`}>
            <div className="h-10 w-10 rounded-lg bg-[#8f6a1f]/15 text-[#e0b44c] flex items-center justify-center shrink-0">
              <Briefcase size={20} />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] uppercase tracking-wide opacity-70">{L('Vụ án', 'Cases')}</div>
              <div className="text-xl font-bold tabular-nums">{stats.cases}</div>
            </div>
          </div>

          <div className={`rounded-xl border p-3.5 shadow-sm flex items-center gap-3 ${statCls}`}>
            <div className="h-10 w-10 rounded-lg bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0">
              <Users size={20} />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] uppercase tracking-wide opacity-70">{L('Đối tượng', 'Subjects')}</div>
              <div className="text-xl font-bold tabular-nums">{stats.subjects}</div>
            </div>
          </div>

          <div className={`rounded-xl border p-3.5 shadow-sm flex items-center gap-3 ${statCls}`}>
            <div className="h-10 w-10 rounded-lg bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
              <Smartphone size={20} />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] uppercase tracking-wide opacity-70">{L('Thiết bị', 'Devices')}</div>
              <div className="text-xl font-bold tabular-nums">{stats.devices}</div>
            </div>
          </div>

          <div className={`rounded-xl border p-3.5 shadow-sm flex items-center gap-3 ${statCls}`}>
            <div className="h-10 w-10 rounded-lg bg-violet-500/15 text-violet-400 flex items-center justify-center shrink-0">
              <Database size={20} />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] uppercase tracking-wide opacity-70">{L('Dữ liệu', 'Evidence')}</div>
              <div className="flex items-baseline gap-2">
                <span className="text-xl font-bold tabular-nums truncate">{fmtSize(stats.bytes)}</span>
                <span className="text-xs opacity-65 tabular-nums">{stats.files.toLocaleString()} {L('tệp', 'files')}</span>
              </div>
            </div>
            </div>
          </div>
        </div>

        {/* Danh sách vụ án */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xs font-bold uppercase tracking-wider opacity-70">{L('Danh sách vụ án', 'Case List')}</h2>
            <div className="flex flex-wrap items-center gap-2.5 flex-1 justify-end">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 opacity-50" />
            <input
              type="text"
              value={q}
              onChange={e => setQ(e.target.value)}
              placeholder={L('Tìm vụ án, mã hồ sơ...', 'Search cases, code...')}
              className={`h-9 w-full rounded-lg border pl-9 pr-3 text-sm outline-none ${
                isDark
                  ? 'bg-[#15110a]/90 border-white/15 text-white placeholder:text-white/40 focus:border-[#e0b44c]'
                  : 'bg-white border-slate-300 text-slate-800 placeholder:text-slate-400 focus:border-[#8f6a1f]'
              }`}
            />
          </div>
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#8f6a1f] hover:bg-[#77581a] text-white px-3.5 text-sm font-medium transition-colors cursor-pointer shadow-sm"
              >
                <FolderPlus size={15} />
                <span>{L('Tạo vụ án', 'New Case')}</span>
              </button>
            </div>
          </div>

        {err && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-500">
            {err}
          </div>
        )}

        {/* Danh sách Vụ án */}
        {loading ? (
          <div className="py-16 text-center text-sm opacity-60">{L('Đang tải...', 'Loading...')}</div>
        ) : filtered.length === 0 ? (
          <div className={`rounded-xl border py-14 text-center ${statCls}`}>
            <Briefcase size={32} className="mx-auto mb-2 opacity-40" />
            <div className="text-sm font-medium opacity-75">
              {q ? L('Không tìm thấy vụ án', 'No matching cases') : L('Chưa có vụ án nào', 'No cases yet')}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3.5">
            {filtered.map(c => {
              const k = c.by_kind || {}
              return (
                <div
                  key={c.name}
                  onClick={() => navigate(`/cases/${encodeURIComponent(c.name)}/subjects`)}
                  className={`group rounded-xl border p-4 shadow-sm transition-all cursor-pointer flex flex-col justify-between gap-3 ${cardCls}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="text-base font-bold truncate group-hover:text-[#e0b44c] transition-colors">
                          {c.name}
                        </h2>
                        {c.code && (
                          <span className="rounded bg-[#8f6a1f]/15 text-[#e0b44c] px-1.5 py-0.5 text-[11px] font-mono font-semibold">
                            {c.code}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] opacity-60 mt-0.5">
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
                    <p className="text-xs opacity-75 line-clamp-2">{c.note}</p>
                  )}

                  {/* 3 ô số liệu chính */}
                  <div className="grid grid-cols-3 gap-2">
                    <div className={`rounded-lg px-2.5 py-1.5 border ${isDark ? 'bg-white/5 border-white/10' : 'bg-slate-50 border-slate-200'}`}>
                      <div className="flex items-center gap-1 text-[10px] opacity-65">
                        <Users size={11} className="text-amber-500" />
                        <span>{L('Đối tượng', 'Subjects')}</span>
                      </div>
                      <div className="text-sm font-bold tabular-nums mt-0.5">{c.subject_count ?? 0}</div>
                    </div>
                    <div className={`rounded-lg px-2.5 py-1.5 border ${isDark ? 'bg-white/5 border-white/10' : 'bg-slate-50 border-slate-200'}`}>
                      <div className="flex items-center gap-1 text-[10px] opacity-65">
                        <Smartphone size={11} className="text-emerald-500" />
                        <span>{L('Thiết bị', 'Devices')}</span>
                      </div>
                      <div className="text-sm font-bold tabular-nums mt-0.5">{c.device_count}</div>
                    </div>
                    <div className={`rounded-lg px-2.5 py-1.5 border ${isDark ? 'bg-white/5 border-white/10' : 'bg-slate-50 border-slate-200'}`}>
                      <div className="flex items-center gap-1 text-[10px] opacity-65">
                        <HardDrive size={11} className="text-[#e0b44c]" />
                        <span>{L('Dung lượng', 'Size')}</span>
                      </div>
                      <div className="text-sm font-bold tabular-nums mt-0.5 truncate">{fmtSize(c.total_bytes ?? 0)}</div>
                    </div>
                  </div>

                  {/* Phân loại tệp */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    {(k.image ?? 0) > 0 && (
                      <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 bg-yellow-500/10 text-yellow-400 tabular-nums">
                        <Image size={11} /> {(k.image ?? 0).toLocaleString()}
                      </span>
                    )}
                    {(k.video ?? 0) > 0 && (
                      <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 bg-orange-500/10 text-orange-400 tabular-nums">
                        <Video size={11} /> {(k.video ?? 0).toLocaleString()}
                      </span>
                    )}
                    {(k.audio ?? 0) > 0 && (
                      <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 bg-emerald-500/10 text-emerald-400 tabular-nums">
                        <Music size={11} /> {(k.audio ?? 0).toLocaleString()}
                      </span>
                    )}
                    {(k.document ?? 0) > 0 && (
                      <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 bg-amber-500/10 text-amber-400 tabular-nums">
                        <FileText size={11} /> {(k.document ?? 0).toLocaleString()}
                      </span>
                    )}
                    <span className="ml-auto text-[11px] opacity-60 tabular-nums">
                      {c.count.toLocaleString()} {L('tệp', 'files')}
                    </span>
                  </div>

                  {/* Hành động nhanh */}
                  <div className="flex items-center gap-2 pt-2 border-t border-current/10" onClick={e => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => navigate(`/cases/${encodeURIComponent(c.name)}/subjects`)}
                      className="flex-1 h-8 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Users size={13} />
                      <span>{L('Đối tượng', 'Subjects')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate(`/cases/${encodeURIComponent(c.name)}`)}
                      className="flex-1 h-8 rounded-lg bg-[#8f6a1f] hover:bg-[#77581a] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <FolderSearch size={13} />
                      <span>{L('Điều tra', 'Investigate')}</span>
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
              isDark ? 'bg-[#15110a] border-white/15 text-white' : 'bg-white border-slate-200 text-slate-800'
            }`}
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold">
                {modal.mode === 'create' ? L('Tạo vụ án mới', 'New Case') : L('Sửa vụ án', 'Edit Case')}
              </h3>
              <button type="button" onClick={() => !busy && setModal(null)} className="p-1 opacity-60 hover:opacity-100 cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <form onSubmit={submitModal} className="space-y-3">
              <div>
                <label className="block text-xs font-medium opacity-75 mb-1">{L('Tên vụ án', 'Case name')} *</label>
                <input
                  type="text"
                  autoFocus
                  value={fName}
                  onChange={e => setFName(e.target.value)}
                  placeholder={L('VD: Vụ án A', 'e.g. Case A')}
                  className={`h-9 w-full rounded-lg border px-3 text-sm outline-none ${
                    isDark ? 'bg-[#120f08] border-white/15 text-white' : 'bg-slate-50 border-slate-300 text-slate-800'
                  }`}
                />
              </div>
              <div>
                <label className="block text-xs font-medium opacity-75 mb-1">{L('Mã hồ sơ', 'Case code')}</label>
                <input
                  type="text"
                  value={fCode}
                  onChange={e => setFCode(e.target.value)}
                  placeholder={L('Tùy chọn', 'Optional')}
                  className={`h-9 w-full rounded-lg border px-3 text-sm outline-none ${
                    isDark ? 'bg-[#120f08] border-white/15 text-white' : 'bg-slate-50 border-slate-300 text-slate-800'
                  }`}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium opacity-75 mb-1">{L('Người phụ trách', 'Officer in charge')}</label>
                  <input
                    type="text"
                    value={fOfficer}
                    onChange={e => setFOfficer(e.target.value)}
                  placeholder={L('Họ tên cán bộ', 'Officer name')}
                    className={`h-9 w-full rounded-lg border px-3 text-sm outline-none ${
                      isDark ? 'bg-[#120f08] border-white/15 text-white' : 'bg-slate-50 border-slate-300 text-slate-800'
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium opacity-75 mb-1">{L('Ngày thu giữ', 'Seized on')}</label>
                  <input
                    type="date"
                    value={fSeized}
                    onChange={e => setFSeized(e.target.value)}
                    className={`h-9 w-full rounded-lg border px-3 text-sm outline-none ${
                      isDark ? 'bg-[#120f08] border-white/15 text-white' : 'bg-slate-50 border-slate-300 text-slate-800'
                    }`}
                  />
                </div>
              </div>
              <div>
                  <label className="block text-xs font-medium opacity-75 mb-1">{L('Địa điểm thu giữ', 'Place of seizure')}</label>
                  <input
                    type="text"
                    value={fPlace}
                    onChange={e => setFPlace(e.target.value)}
                  placeholder={L('VD: 12 Lê Lợi, Q.1', 'e.g. 12 Main St')}
                    className={`h-9 w-full rounded-lg border px-3 text-sm outline-none ${
                      isDark ? 'bg-[#120f08] border-white/15 text-white' : 'bg-slate-50 border-slate-300 text-slate-800'
                    }`}
                  />
                </div>
              <div>
                <label className="block text-xs font-medium opacity-75 mb-1">{L('Ghi chú', 'Note')}</label>
                <textarea
                  rows={2}
                  value={fNote}
                  onChange={e => setFNote(e.target.value)}
                  placeholder={L('Tùy chọn', 'Optional')}
                  className={`w-full rounded-lg border px-3 py-2 text-sm outline-none ${
                    isDark ? 'bg-[#120f08] border-white/15 text-white' : 'bg-slate-50 border-slate-300 text-slate-800'
                  }`}
                />
              </div>
              {formErr && <p className="text-xs text-red-500">{formErr}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setModal(null)}
                  className="h-9 px-3.5 rounded-lg border border-current/15 text-xs font-medium hover:bg-current/5 cursor-pointer"
                >
                  {L('Hủy', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="h-9 px-4 rounded-lg bg-[#8f6a1f] hover:bg-[#77581a] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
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
              isDark ? 'bg-[#15110a] border-white/15 text-white' : 'bg-white border-slate-200 text-slate-800'
            }`}
            onClick={e => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-red-500 mb-2">{L('Xóa vụ án', 'Delete Case')}</h3>
            <p className="text-sm opacity-85 mb-4">
              {L(`Xóa vụ án "${delTarget.name}" và toàn bộ dữ liệu liên quan?`, `Delete case "${delTarget.name}" and all its data?`)}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={delBusy}
                onClick={() => setDelTarget(null)}
                className="h-9 px-3.5 rounded-lg border border-current/15 text-xs font-medium cursor-pointer"
              >
                {L('Hủy', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={delBusy}
                onClick={confirmDelete}
                className="h-9 px-4 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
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
