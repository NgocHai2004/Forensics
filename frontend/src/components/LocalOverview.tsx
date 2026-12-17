import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Briefcase, CalendarDays, CheckCircle2, Database, FileText, FolderOpen, HardDrive,
  Image, Layers, Music, ScanFace, Smartphone, Users, Video,
} from 'lucide-react'
import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { api as mfApi, fmtSize, type Case, type Kind, type SyncState } from '../api'
import { api as cdsApi, type CaseRow } from '../features/forensic/api'
import { getUser } from '../auth'

const ddmmyyyy = (iso?: string) => (iso && iso.length >= 10 ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—')

type CdsCaseStat = {
  files: number
  finished: number
  bytes: number
  sources: number
  faces: number
  persons: number
}

export function LocalOverview({ caseName }: { caseName?: string }) {
  const navigate = useNavigate()
  const user = getUser() || 'Quản trị viên'
  const isCase = Boolean(caseName && caseName !== '__all__')
  const scopeKey = isCase && caseName ? caseName : '__all__'

  const [cases, setCases] = useState<Case[]>(() => mfApi.peekCases() ?? [])
  const [devices, setDevices] = useState<any[]>([])
  const [subjects, setSubjects] = useState<any[]>([])
  const [syncItems, setSyncItems] = useState<SyncState[]>([])
  const [cdsCases, setCdsCases] = useState<CaseRow[]>([])
  const [cdsStats, setCdsStats] = useState<Record<string, CdsCaseStat>>({})
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const [list, syncRes, cdsRes, subRes, devRes] = await Promise.all([
          mfApi.cases(),
          mfApi.syncState().catch(() => ({ items: [] as SyncState[] })),
          cdsApi<{ cases: CaseRow[] }>('/cases').catch(() => ({ cases: [] as CaseRow[] })),
          mfApi.subjects(scopeKey).catch(() => null),
          mfApi.devices(scopeKey).catch(() => null),
        ])
        if (!alive) return
        setCases(list)
        setSyncItems(syncRes.items || [])
        const cList = cdsRes.cases || []
        setCdsCases(cList)
        setSubjects(subRes?.subjects || [])
        const devList = Array.isArray(devRes) ? devRes : (devRes as any)?.items || []
        setDevices(devList)

        const statEntries = await Promise.all(
          cList.map(async (cc) => {
            const [st, inv] = await Promise.all([
              cdsApi<any>(`/cases/${cc.id}/stats`).catch(() => null),
              cdsApi<any>(`/cases/${cc.id}/inventory`).catch(() => null),
            ])
            const totalFiles = Number(st?.totals?.files ?? (cc as any).files ?? 0)
            const doneFiles = Array.isArray(st?.byStatus)
              ? st.byStatus
                  .filter((b: any) => b.status !== 'queued' && b.status !== 'processing' && b.status !== 'pending')
                  .reduce((a: number, b: any) => a + Number(b.n || 0), 0)
              : 0
            return [
              cc.id,
              {
                files: totalFiles,
                finished: doneFiles,
                bytes: Number(st?.totals?.original_bytes ?? (cc as any).bytes ?? 0),
                sources: Number(st?.sources?.length ?? (cc as any).sources ?? 0),
                faces: Number(inv?.faces ?? 0),
                persons: Number(inv?.persons ?? 0),
              } satisfies CdsCaseStat,
            ] as const
          }),
        )
        if (alive) setCdsStats(Object.fromEntries(statEntries))
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => { alive = false }
  }, [scopeKey])

  const matchCds = (localCaseName: string, localCode?: string | null) => {
    const low = localCaseName.trim().toLowerCase()
    const codeLow = (localCode || '').trim().toLowerCase()
    return (
      cdsCases.find(cc => cc.name.trim().toLowerCase() === low) ||
      (codeLow ? cdsCases.find(cc => (cc.code || '').trim().toLowerCase() === codeLow) : undefined) ||
      null
    )
  }

  const activeCase = useMemo(
    () => (isCase ? cases.find(c => c.name === caseName) ?? null : null),
    [cases, caseName, isCase],
  )

  const stats = useMemo(() => {
    const scope = activeCase ? [activeCase] : cases
    let files = 0
    let bytes = 0
    let devs = 0
    let subjs = 0
    let cdsFiles = 0
    let cdsFinished = 0
    let cdsFaces = 0
    let cdsPersons = 0
    const kinds: Record<Kind, number> = { image: 0, video: 0, audio: 0, document: 0, other: 0 }

    for (const c of scope) {
      files += c.count ?? 0
      bytes += c.total_bytes ?? 0
      devs += c.device_count ?? 0
      subjs += c.subject_count ?? 0
      const bk = c.by_kind || {}
      kinds.image += bk.image ?? 0
      kinds.video += bk.video ?? 0
      kinds.audio += bk.audio ?? 0
      kinds.document += bk.document ?? 0
      kinds.other += bk.other ?? 0

      const cc = matchCds(c.name, c.code)
      if (cc && cdsStats[cc.id]) {
        cdsFiles += cdsStats[cc.id].files
        cdsFinished += cdsStats[cc.id].finished
        cdsFaces += cdsStats[cc.id].faces
        cdsPersons += cdsStats[cc.id].persons
      }
    }
    if (!isCase) {
      for (const cc of cdsCases) {
        const hasLocal = cases.some(lc => lc.name.trim().toLowerCase() === cc.name.trim().toLowerCase())
        if (!hasLocal && cdsStats[cc.id]) {
          cdsFiles += cdsStats[cc.id].files
          cdsFinished += cdsStats[cc.id].finished
          cdsFaces += cdsStats[cc.id].faces
          cdsPersons += cdsStats[cc.id].persons
        }
      }
    }

    if (subjects.length) subjs = subjects.length
    if (devices.length) devs = devices.length

    const totalAll = Math.max(files, cdsFiles)
    const analyzed = cdsFinished
    const unanalyzed = Math.max(0, totalAll - analyzed)
    const pctDone = totalAll > 0 ? Math.round((analyzed * 100) / totalAll) : 0

    return {
      files, bytes, devs, subjs, kinds, caseCount: cases.length,
      cdsFiles, cdsFinished, cdsFaces, cdsPersons, totalAll, analyzed, unanalyzed, pctDone,
    }
  }, [activeCase, cases, isCase, subjects.length, devices.length, cdsCases, cdsStats])

  const nowStr = useMemo(() => {
    const d = new Date()
    return d.toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' })
  }, [])

  const kpis = isCase
    ? [
        { label: 'Đối tượng / Thiết bị', value: `${stats.subjs} / ${stats.devs}`, sub: 'Trong hồ sơ vụ án', icon: <Users size={18} /> },
        { label: 'Tổng tệp dữ liệu', value: stats.totalAll.toLocaleString(), sub: `${fmtSize(stats.bytes)} dung lượng`, icon: <Layers size={18} /> },
        { label: 'Đã phân tích (CDS)', value: stats.analyzed.toLocaleString(), sub: `${stats.pctDone}% hoàn tất`, icon: <CheckCircle2 size={18} /> },
        { label: 'Chưa phân tích', value: stats.unanalyzed.toLocaleString(), sub: `${stats.cdsFaces.toLocaleString()} khuôn mặt trên CDS`, icon: <ScanFace size={18} /> },
      ]
    : [
        { label: 'Hồ sơ vụ án', value: String(stats.caseCount), sub: `${cdsCases.length} hồ sơ trên CDS`, icon: <Briefcase size={18} />, onClick: () => navigate('/cases') },
        { label: 'Đối tượng / Thiết bị', value: `${stats.subjs} / ${stats.devs}`, sub: 'Trên toàn hệ thống', icon: <Smartphone size={18} /> },
        { label: 'Tổng tệp dữ liệu', value: stats.totalAll.toLocaleString(), sub: `${fmtSize(stats.bytes)} gốc`, icon: <Database size={18} /> },
        { label: 'Đã phân tích (CDS)', value: stats.analyzed.toLocaleString(), sub: `${stats.pctDone}% · ${stats.cdsFaces.toLocaleString()} khuôn mặt`, icon: <CheckCircle2 size={18} /> },
        { label: 'Chưa phân tích', value: stats.unanalyzed.toLocaleString(), sub: 'Đang chờ / chưa đẩy CDS', icon: <Layers size={18} /> },
      ]

  const catItems: { key: Kind; label: string; color: string; icon: React.ReactNode }[] = [
    { key: 'image', label: 'Hình ảnh', color: '#0284c7', icon: <Image size={14} /> },
    { key: 'video', label: 'Video', color: '#334155', icon: <Video size={14} /> },
    { key: 'document', label: 'Tài liệu', color: '#64748b', icon: <FileText size={14} /> },
    { key: 'audio', label: 'Âm thanh', color: '#0ea5e9', icon: <Music size={14} /> },
    { key: 'other', label: 'Khác', color: '#94a3b8', icon: <HardDrive size={14} /> },
  ]

  const pieData = useMemo(
    () => catItems.map(c => ({ name: c.label, value: stats.kinds[c.key] || 0, color: c.color })).filter(d => d.value > 0),
    [stats.kinds],
  )

  const barData = useMemo(() => {
    if (isCase) {
      return devices.slice(0, 8).map((d: any) => {
        const nm = String(d.label || d.device || d.name || 'Thiết bị')
        const total = d.count ?? 0
        const sRow = syncItems.find(x => x.case_name === caseName && x.device === (d.device || d.name))
        const sent = sRow ? Math.min(total, sRow.sent || 0) : 0
        return {
          name: nm.length > 16 ? nm.slice(0, 15) + '…' : nm,
          full: nm,
          analyzed: sent,
          unanalyzed: Math.max(0, total - sent),
        }
      })
    }
    return cases.slice(0, 8).map(c => {
      const cc = matchCds(c.name, c.code)
      const st = cc ? cdsStats[cc.id] : undefined
      const total = Math.max(c.count ?? 0, st?.files ?? 0)
      const analyzed = st?.finished ?? 0
      return {
        name: c.name.length > 18 ? c.name.slice(0, 17) + '…' : c.name,
        full: c.name,
        analyzed,
        unanalyzed: Math.max(0, total - analyzed),
      }
    })
  }, [isCase, devices, cases, syncItems, caseName, cdsCases, cdsStats])

  const recentSources = useMemo(() => devices.slice(0, 5), [devices])
  const recentSubjects = useMemo(() => subjects.slice(0, 5), [subjects])

  return (
    <div className="min-h-full flex flex-col gap-4 pb-2">
      {/* Banner chào / tiêu đề gọn nhẹ */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            {isCase ? (
              <span className="inline-flex items-center gap-2">
                <FolderOpen size={18} className="text-[#0284c7]" />
                <span>Tổng quan vụ án: {caseName}</span>
              </span>
            ) : (
              <>Xin chào, <span className="text-[#0284c7]">{user}</span></>
            )}
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
            <span className="inline-flex items-center gap-1"><CalendarDays size={13} /> {nowStr}</span>
            {activeCase?.code && <span className="font-mono text-[#0284c7] font-semibold">Mã: {activeCase.code}</span>}
            <span>Tổng hợp dữ liệu local (.159) &amp; kết quả phân tích CDS (50.21)</span>
          </div>
        </div>
        {isCase && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigate(`/cases/${encodeURIComponent(caseName!)}/subjects`)}
              className="rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white px-3 py-1.5 text-xs font-semibold cursor-pointer"
            >
              Đối tượng &amp; thiết bị
            </button>
            <button
              type="button"
              onClick={() => navigate(`/cases/${encodeURIComponent(caseName!)}`)}
              className="rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 px-3 py-1.5 text-xs font-semibold cursor-pointer"
            >
              Mở Chứng cứ
            </button>
          </div>
        )}
      </div>

      {/* Hàng thẻ KPI */}
      <div className={`grid grid-cols-2 ${isCase ? 'lg:grid-cols-4' : 'lg:grid-cols-5'} gap-3 shrink-0`}>
        {kpis.map(k => (
          <div
            key={k.label}
            onClick={k.onClick}
            className={`rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm flex items-start gap-3 ${k.onClick ? 'cursor-pointer hover:border-[#0284c7]' : ''}`}
          >
            <div className="h-9 w-9 rounded-lg bg-slate-100 border border-slate-200 text-[#0284c7] flex items-center justify-center shrink-0">
              {k.icon}
            </div>
            <div className="min-w-0">
              <div className="text-xs text-slate-500">{k.label}</div>
              <div className="text-xl font-semibold text-slate-900 font-mono tabular-nums mt-0.5">
                {loading && stats.files === 0 && stats.caseCount === 0 ? '…' : k.value}
              </div>
              <div className="text-[11px] text-slate-400 truncate mt-0.5">{k.sub}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Hàng biểu đồ chính: Donut phân bố + Cột Đã phân tích (CDS) vs Chưa phân tích */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 shrink-0">
        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-4 shadow-sm flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-800">Phân bổ dữ liệu theo loại</h3>
            <span className="text-xs text-slate-500 font-mono tabular-nums">{stats.files.toLocaleString()} tệp</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 items-center gap-3">
            <div className="h-52 w-full relative">
              {pieData.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={pieData}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={48}
                      outerRadius={74}
                      paddingAngle={2}
                    >
                      {pieData.map((entry, idx) => (
                        <Cell key={idx} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(v: any) => Number(v).toLocaleString() + ' tệp'} />
                  </PieChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-full flex items-center justify-center text-xs text-slate-400">Chưa có dữ liệu</div>
              )}
            </div>
            <div className="space-y-2">
              {catItems.map(c => {
                const n = stats.kinds[c.key] || 0
                const pct = stats.files > 0 ? ((n * 100) / stats.files).toFixed(1) : '0.0'
                return (
                  <div key={c.key} className="flex items-center justify-between text-xs py-1.5 px-2.5 rounded bg-slate-50 border border-slate-100">
                    <span className="inline-flex items-center gap-1.5 text-slate-700">
                      <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: c.color }} />
                      <span>{c.label}</span>
                    </span>
                    <span className="font-mono font-semibold text-slate-900 tabular-nums">
                      {n.toLocaleString()} <span className="text-slate-400 font-normal">({pct}%)</span>
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-4 shadow-sm flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-800">
              {isCase ? 'Tiến độ dữ liệu theo thiết bị' : 'Thống kê đã phân tích (CDS) & chưa phân tích'}
            </h3>
            <span className="text-xs text-slate-400">{barData.length} {isCase ? 'thiết bị' : 'hồ sơ'}</span>
          </div>
          <div className="h-52 w-full">
            {barData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={barData} margin={{ top: 6, right: 12, left: 0, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} axisLine={{ stroke: '#cbd5e1' }} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} width={52} />
                  <Tooltip
                    formatter={(v: any, name: any) => [
                      Number(v).toLocaleString() + ' tệp',
                      name === 'analyzed' ? 'Đã phân tích (CDS)' : 'Chưa phân tích',
                    ]}
                    labelFormatter={(_l: any, payload: any) => payload?.[0]?.payload?.full || _l}
                  />
                  <Legend
                    formatter={(v) => (v === 'analyzed' ? 'Đã phân tích (CDS)' : 'Chưa phân tích')}
                    wrapperStyle={{ fontSize: 11 }}
                  />
                  <Bar dataKey="analyzed" stackId="a" fill="#0284c7" maxBarSize={44} />
                  <Bar dataKey="unanalyzed" stackId="a" fill="#cbd5e1" radius={[6, 6, 0, 0]} maxBarSize={44} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-400">Chưa có dữ liệu biểu đồ</div>
            )}
          </div>
        </div>
      </div>

      {/* Hàng dưới: 3 khối cân bằng đều trong 1 layer bao ngoài */}
      <div className="flex-1 min-h-[270px] rounded-xl border border-slate-200 bg-slate-50/70 p-3 grid grid-cols-1 lg:grid-cols-3 gap-3 items-stretch">
        {/* Khối 1: Thống kê hồ sơ */}
        <div className="h-full rounded-xl border border-slate-200 bg-white p-4 shadow-sm flex flex-col gap-3 min-w-0">
          <div className="flex items-center justify-between pb-2 border-b border-slate-100 shrink-0">
            <h3 className="text-sm font-semibold text-slate-800 truncate">
              {isCase ? 'Chi tiết thiết bị trong vụ án' : 'Thống kê hồ sơ (Local & CDS)'}
            </h3>
            {!isCase && (
              <button type="button" onClick={() => navigate('/cases')} className="text-xs font-semibold text-[#0284c7] hover:underline cursor-pointer shrink-0">
                Quản lý vụ án
              </button>
            )}
          </div>
          <div className="flex-1 overflow-x-auto overflow-y-auto">
            {isCase ? (
              devices.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400">Chưa có thiết bị nào trong vụ án này.</div>
              ) : (
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-2 font-semibold">Thiết bị</th>
                      <th className="py-2 px-2 font-semibold text-right">Tổng</th>
                      <th className="py-2 px-2 font-semibold text-right">CDS</th>
                      <th className="py-2 pl-2 font-semibold text-right">Chưa</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {devices.slice(0, 8).map((d: any) => {
                      const total = d.count ?? 0
                      const sRow = syncItems.find(x => x.case_name === caseName && x.device === (d.device || d.name))
                      const sent = sRow ? Math.min(total, sRow.sent || 0) : 0
                      return (
                        <tr
                          key={d.device || d.name}
                          onClick={() => navigate(`/cases/${encodeURIComponent(caseName!)}?device=${encodeURIComponent(d.device || d.name)}`)}
                          className="hover:bg-sky-50/60 cursor-pointer"
                        >
                          <td className="py-2 pr-2 font-semibold text-slate-800 truncate max-w-[140px]">{d.label || d.device || d.name}</td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums">{total.toLocaleString()}</td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums text-[#0284c7]">{sent.toLocaleString()}</td>
                          <td className="py-2 pl-2 text-right font-mono tabular-nums text-slate-500">{Math.max(0, total - sent).toLocaleString()}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )
            ) : cases.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">Chưa có vụ án nào.</div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-2 font-semibold">Hồ sơ</th>
                    <th className="py-2 px-1.5 font-semibold text-right">Tổng</th>
                    <th className="py-2 px-1.5 font-semibold text-right">CDS</th>
                    <th className="py-2 px-1.5 font-semibold text-right">Chưa</th>
                    <th className="py-2 px-1.5 font-semibold text-right">Mặt</th>
                    <th className="py-2 pl-1.5 font-semibold text-right">Dung lượng</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cases.slice(0, 8).map(c => {
                    const cc = matchCds(c.name, c.code)
                    const st = cc ? cdsStats[cc.id] : undefined
                    const total = Math.max(c.count ?? 0, st?.files ?? 0)
                    const analyzed = st?.finished ?? 0
                    const unanalyzed = Math.max(0, total - analyzed)
                    return (
                      <tr
                        key={c.name}
                        onClick={() => navigate(`/cases/${encodeURIComponent(c.name)}/overview`)}
                        className="hover:bg-sky-50/60 cursor-pointer"
                      >
                        <td className="py-2 pr-2 max-w-[150px]">
                          <div className="font-semibold text-slate-800 truncate">{c.name}</div>
                          <div className="text-[11px] text-slate-400 truncate">{c.subject_count ?? 0} ĐT · {c.device_count} TB</div>
                        </td>
                        <td className="py-2 px-1.5 text-right font-mono tabular-nums font-semibold">{total.toLocaleString()}</td>
                        <td className="py-2 px-1.5 text-right font-mono tabular-nums text-[#0284c7]">{analyzed.toLocaleString()}</td>
                        <td className="py-2 px-1.5 text-right font-mono tabular-nums text-slate-500">{unanalyzed.toLocaleString()}</td>
                        <td className="py-2 px-1.5 text-right font-mono tabular-nums">{st ? st.faces.toLocaleString() : '—'}</td>
                        <td className="py-2 pl-1.5 text-right font-mono tabular-nums whitespace-nowrap">{fmtSize(c.total_bytes ?? 0)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* Khối 2: 5 nguồn dữ liệu vụ án gần nhất */}
        <div className="h-full rounded-xl border border-slate-200 bg-white p-4 shadow-sm flex flex-col gap-2 min-w-0">
          <div className="flex items-center justify-between pb-2 border-b border-slate-100 shrink-0">
            <h3 className="text-sm font-semibold text-slate-800 inline-flex items-center gap-1.5">
              <Smartphone size={14} className="text-[#0284c7]" />
              <span>Nguồn dữ liệu gần nhất</span>
            </h3>
            <span className="text-[11px] text-slate-400">Top 5</span>
          </div>
          <div className="flex-1 divide-y divide-slate-100 overflow-y-auto">
            {recentSources.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">Chưa có nguồn dữ liệu</div>
            ) : (
              recentSources.map((d: any, idx: number) => {
                const devName = d.label || d.device || d.name || 'Thiết bị'
                const cName = d.case_name || caseName || ''
                return (
                  <div
                    key={`${cName}-${d.device || d.name}-${idx}`}
                    onClick={() => cName && navigate(`/cases/${encodeURIComponent(cName)}?device=${encodeURIComponent(d.device || d.name)}`)}
                    className="py-2.5 flex items-center justify-between gap-2 text-xs hover:bg-slate-50 px-2 rounded cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-800 truncate">{devName}</div>
                      <div className="text-[11px] text-slate-400 truncate">{cName || d.model || d.os || 'Thiết bị'}</div>
                    </div>
                    <div className="text-right font-mono tabular-nums shrink-0 text-slate-600">
                      {(d.count ?? 0).toLocaleString()} tệp
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </div>

        {/* Khối 3: 5 đối tượng vụ án gần nhất */}
        <div className="h-full rounded-xl border border-slate-200 bg-white p-4 shadow-sm flex flex-col gap-2 min-w-0">
          <div className="flex items-center justify-between pb-2 border-b border-slate-100 shrink-0">
            <h3 className="text-sm font-semibold text-slate-800 inline-flex items-center gap-1.5">
              <Users size={14} className="text-[#0284c7]" />
              <span>Đối tượng gần nhất</span>
            </h3>
            <span className="text-[11px] text-slate-400">Top 5</span>
          </div>
          <div className="flex-1 divide-y divide-slate-100 overflow-y-auto">
            {recentSubjects.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">Chưa có đối tượng</div>
            ) : (
              recentSubjects.map((s: any, idx: number) => {
                const cName = s.case_name || caseName || ''
                return (
                  <div
                    key={s.id ?? idx}
                    onClick={() => cName && navigate(`/cases/${encodeURIComponent(cName)}/subjects`)}
                    className="py-2.5 flex items-center justify-between gap-2 text-xs hover:bg-slate-50 px-2 rounded cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-800 truncate">{s.name || 'Đối tượng'}</div>
                      <div className="text-[11px] text-slate-400 truncate">{[s.role, cName].filter(Boolean).join(' · ') || 'Liên quan vụ án'}</div>
                    </div>
                    <div className="text-right font-mono tabular-nums shrink-0 text-slate-600">
                      {s.device_count != null ? `${s.device_count} TB` : '—'}
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
