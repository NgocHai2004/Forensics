import {hint} from '../components/Hints'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Briefcase, Database, FileText, FolderPlus, HardDrive, Image, Music, Pencil, Search, Smartphone, Trash2, Users, Video, X, MapPin, Network, Sparkles } from 'lucide-react'
import { api, ApiError, fmtSize, isAbortError } from '../api'
import type { Case, Kind, SyncState } from '../api'
import { SyncRing } from '../components/SyncRing'
import { useI18n } from '../i18n'
import { CaseShell } from '../components/CaseRail'
import { ForensicLoader } from '../components/ForensicLoader'

const ddmmyyyy = (iso: string) => (iso && iso.length >= 10 ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '')

export default function CasesListPage() {
  const navigate = useNavigate()
  const { lang, theme } = useI18n()
  const L = (vi: string, en: string) => (lang === 'vi' ? vi : en)
  const isDark = theme === 'dark'
  const isLightHud = theme === 'light'

  const cachedCases = api.peekCases()
  const [cases, setCases] = useState<Case[]>(() => cachedCases ?? [])
  const [loading, setLoading] = useState(() => !cachedCases)
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState('new')
  const [syncFilter, setSyncFilter] = useState('all')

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
    return cases.filter(c => {
      if (syncFilter === 'all') return true
      const rows = syncSt.filter(row=>row.case_name===c.name)
      const synced = rows.length > 0 && rows.every(row=>row.state==='done')
      return syncFilter === 'done' ? synced : !synced
    }).filter(c =>
      c.name.toLowerCase().includes(s) ||
      (c.code || '').toLowerCase().includes(s) ||
      (c.note || '').toLowerCase().includes(s)
    ).sort((a,b) => sort === 'name' ? a.name.localeCompare(b.name) : b.created_at.localeCompare(a.created_at))
  }, [cases, q, sort, syncFilter, syncSt])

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
        navigate(`/cases/${encodeURIComponent(name)}/overview`)
        return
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
    <CaseShell caseName="" active="cases" status={<>
      <span>{stats.cases} {L('vụ án','cases')}</span>
      <span>{stats.devices} {L('thiết bị','devices')}</span>
      <span>{stats.files.toLocaleString()} {L('tệp','files')}</span>
      <span>{fmtSize(stats.bytes)}</span>
    </>}>
      <div className="flex-1 min-w-0 min-h-0 overflow-y-auto space-y-4 df-cases">
        {/* Danh sách vụ án */}
        <div className="space-y-0">
          <div className="flex flex-wrap items-center justify-between gap-3 p-2">
            <h2 className="text-sm font-semibold opacity-85">{L('Hồ sơ vụ án', 'Case files')} ({filtered.length})</h2><div className="flex gap-1">          <button type="button" onClick={() => navigate('/search')} className="df-global-tool" {...hint(L('Tìm kiếm','Search'))}><Search size={15}/></button>          <button type="button" onClick={() => navigate('/devices?open=map')} className="df-global-tool" {...hint(L('Bản đồ','Map'))}><MapPin size={15}/></button>          <button type="button" onClick={() => navigate('/devices?open=graph')} className="df-global-tool" {...hint(L('Đồ thị','Graph'))}><Network size={15}/></button>          <button type="button" onClick={() => navigate('/assistant')} className="df-global-tool" {...hint(L('Trợ lý AI','AI Assistant'))}><Sparkles size={15}/></button></div>
            <div className="flex flex-wrap items-center gap-2.5 flex-1 justify-end">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 opacity-50" />
            <input
              type="text"
              value={q}
              onChange={e => setQ(e.target.value)}
              placeholder={L('Tìm vụ án, mã hồ sơ...', 'Search cases, code...')}
              className={`h-7 w-full rounded-lg border pl-9 pr-3 text-sm outline-none ${
                isDark
                  ? 'bg-[#071530]/90 border-white/15 text-white placeholder:text-white/40 focus:border-[#0284c7]'
                  : 'bg-white border-slate-300 text-slate-800 placeholder:text-slate-400 focus:border-[#0284c7]'
              }`}
            />
          </div>
              <select className="h-7 rounded border border-slate-300 px-2" aria-label={L('Đồng bộ','Sync')} value={syncFilter} onChange={e=>setSyncFilter(e.target.value)}>
                <option value="all">{L('Tất cả trạng thái','All sync states')}</option>
                <option value="done">{L('Đã đồng bộ','Synced')}</option>
                <option value="pending">{L('Chưa hoàn tất','Not fully synced')}</option>
              </select>
              <select className="h-7 rounded border border-slate-300 px-2" aria-label={L('Sắp xếp','Sort')} value={sort} onChange={e=>setSort(e.target.value)}>
                <option value="new">{L('Mới nhất','Newest')}</option>
                <option value="name">{L('Tên vụ án','Case name')}</option>
              </select>
              <button
                type="button"
                onClick={openCreate} {...hint(L('Tạo vụ án','New case'))}
                className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white px-3.5 text-sm font-semibold transition-colors cursor-pointer shadow-sm"
              >
                <FolderPlus size={15} />

              </button>
            </div>
          </div>

        {err && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-500">
            {err}
          </div>
        )}

        {/* Bảng Hồ sơ vụ án (kiểu app 2, nền sáng gọn nhẹ) */}
        {loading ? (
          <ForensicLoader label={L('Đang tải danh sách vụ án…', 'Loading cases…')} />
        ) : filtered.length === 0 ? (
          <div className={`rounded-xl border py-14 text-center ${statCls}`}>
            <Briefcase size={32} className="mx-auto mb-2 opacity-40" />
            <div className="text-sm font-semibold opacity-90">
              {q || syncFilter !== 'all' ? L('Không tìm thấy vụ án', 'No matching cases') : L('Chưa có vụ án nào', 'No cases yet')}
            </div>
          </div>
        ) : (
          <div className={`rounded-xl border shadow-sm overflow-x-auto ${statCls}`}>
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500 bg-slate-50/90">
                  <th className="py-2.5 px-3 font-semibold">{L('Trạng thái', 'Status')}</th>
                  <th className="py-2.5 px-3 font-semibold">{L('Mã hồ sơ', 'Code')}</th>
                  <th className="py-2.5 px-3 font-semibold">{L('Hồ sơ vụ án', 'Case')}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{L('Đối tượng', 'Subjects')}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{L('Thiết bị', 'Devices')}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{L('Tệp', 'Files')}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{L('Dung lượng', 'Size')}</th>
                  <th className="py-2.5 px-3 font-semibold">{L('Đồng bộ', 'Sync')}</th>
                  <th className="py-2.5 px-3 font-semibold">{L('Ngày tạo', 'Created')}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{L('Thao tác', 'Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filtered.map(c => {
                  const ds = syncSt.filter(x => x.case_name === c.name)
                  const cst: 'sending' | 'done' | 'none' = !ds.length ? 'none' : ds.some(x => x.state === 'sending') ? 'sending' : ds.every(x => x.state === 'done') ? 'done' : 'none'
                  const run = ds.filter(x => x.state === 'sending')
                  const cpct = cst === 'done' ? 100 : Math.min(100, Math.round((100 * run.reduce((n, x) => n + x.sent, 0)) / Math.max(1, run.reduce((n, x) => n + x.total, 0))))
                  return (
                    <tr
                      key={c.name}
                      onClick={() => navigate(`/cases/${encodeURIComponent(c.name)}/overview`)}
                      className="cursor-pointer transition-colors hover:bg-sky-50/70"
                    >
                      <td className="py-1.5 px-3 whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <span className="relative inline-flex items-center justify-center w-5 h-5">
                            <SyncRing
                              st={cst}
                              pct={cpct}
                              pending={cst === 'sending' && run.every(x => x.status === 'pending')}
                              label={cst === 'sending' ? `${L('Đồng bộ CDS', 'Syncing CDS')} ${cpct}%` : cst === 'done' ? L('Đã đồng bộ CDS', 'Synced to CDS') : L('Chưa đồng bộ CDS', 'Not synced to CDS')}
                            />
                          </span>
                          <span className="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium bg-sky-500/10 text-[#0284c7]">
                            {L('Đang mở', 'Open')}
                          </span>
                        </div>
                      </td>
                      <td className="py-1.5 px-3 whitespace-nowrap font-mono text-xs font-semibold text-[#0284c7]">
                        {c.code || '—'}
                      </td>
                      <td className="py-1.5 px-3 max-w-md">
                        <button type="button" className="block max-w-full font-semibold text-[13px] truncate hover:underline">{c.name}</button>
                        <div className="text-xs text-slate-500 truncate">
                          {[c.note, (c as any).officer, (c as any).place].filter(Boolean).join(' · ') || `${c.subject_count ?? 0} ${L('đối tượng', 'subjects')} · ${c.device_count} ${L('thiết bị', 'devices')}`}
                        </div>
                      </td>
                      <td className="py-1.5 px-3 text-right font-mono tabular-nums">{c.subject_count ?? 0}</td>
                      <td className="py-1.5 px-3 text-right font-mono tabular-nums">{c.device_count}</td>
                      <td className="py-1.5 px-3 text-right font-mono tabular-nums">{(c.count ?? 0).toLocaleString()}</td>
                      <td className="py-1.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">{fmtSize(c.total_bytes ?? 0)}</td>
                      <td className="py-1.5 px-3 whitespace-nowrap min-w-[120px]">
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 flex-1 rounded-full overflow-hidden bg-slate-200">
                            <div
                              className="h-full rounded-full transition-all"
                              style={{
                                width: `${cst === 'none' ? 0 : cpct}%`,
                                backgroundColor: cst === 'done' ? '#10b981' : '#0284c7',
                              }}
                            />
                          </div>
                          <span className="text-xs font-mono tabular-nums w-9 text-right text-slate-600">
                            {cst === 'none' ? '—' : `${cpct}%`}
                          </span>
                        </div>
                      </td>
                      <td className="py-1.5 px-3 whitespace-nowrap text-xs text-slate-500 font-mono">{ddmmyyyy(c.created_at)}</td>
                      <td className="py-1.5 px-3 text-right whitespace-nowrap" onClick={e => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEdit(c)}
                            title={L('Sửa', 'Edit')}
                            className="p-1.5 rounded-md opacity-70 hover:opacity-100 hover:bg-sky-500/10 hover:text-[#0284c7] transition-colors cursor-pointer"
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDelTarget(c)}
                            title={L('Xóa', 'Delete')}
                            className="p-1.5 rounded-md opacity-70 hover:opacity-100 hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        </div>
        {trash > 0 && (
          <div className="flex justify-end">
            <button type="button" onClick={purgeTrash} {...hint(L('Dọn thùng rác','Empty trash'))} className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-300 bg-white text-xs font-semibold hover:text-red-500 cursor-pointer">
              <Trash2 size={13} aria-hidden />
              {fmtSize(trash)}
            </button>
          </div>
        )}
      </div>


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
                  className={`h-7 w-full rounded-lg border px-3 text-sm outline-none ${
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
                  className={`h-7 w-full rounded-lg border px-3 text-sm outline-none ${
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
                    className={`h-7 w-full rounded-lg border px-3 text-sm outline-none ${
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
                    className={`h-7 w-full rounded-lg border px-3 text-sm outline-none ${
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
                    className={`h-7 w-full rounded-lg border px-3 text-sm outline-none ${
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
                  className={`w-full rounded-lg border px-3 py-2 text-sm outline-none ${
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
                  className="h-7 px-3.5 rounded-lg border border-current/15 text-sm font-semibold hover:bg-current/5 cursor-pointer"
                >
                  {L('Hủy', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="h-7 px-4 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white text-sm font-semibold disabled:opacity-50 cursor-pointer"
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
            <p className="text-sm opacity-85 mb-4">
              {L(`Xóa vụ án "${delTarget.name}" và toàn bộ dữ liệu liên quan? Dữ liệu được chuyển vào thùng rác, chỉ mất hẳn khi dọn thùng rác.`, `Delete case "${delTarget.name}" and all its data? Data moves to trash and is only gone after emptying the trash.`)}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={delBusy}
                onClick={() => setDelTarget(null)}
                className="h-7 px-3.5 rounded-lg border border-current/15 text-sm font-semibold cursor-pointer"
              >
                {L('Hủy', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={delBusy}
                onClick={confirmDelete}
                className="h-7 px-4 rounded-lg bg-red-600 hover:bg-red-500 text-white text-sm font-semibold disabled:opacity-50 cursor-pointer"
              >
                {delBusy ? L('Đang xóa...', 'Deleting...') : L('Xóa', 'Delete')}
              </button>
            </div>
          </div>
        </div>
      )}
    </CaseShell>
  )
}
