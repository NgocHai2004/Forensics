import { useCallback, useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useI18n } from '../i18n'
import { CaseShell, type RailKey } from '../components/CaseRail'
import { useSessionUser } from '../hooks/use-session-user'
import { api, type CaseRow, type SourceRow } from '../features/forensic/api'
import { Ctx, type ForensicCtx, type Selection } from '../features/forensic/context'
import { DetailPanel } from '../features/forensic/DetailPanel'
import { ForensicLoader } from '../components/ForensicLoader'
import { LocalOverview } from '../components/LocalOverview'
import { OverviewTab } from '../features/forensic/tabs/OverviewTab'
import { ProjectOverview } from '../features/forensic/tabs/ProjectOverview'
import { SearchTab } from '../features/forensic/tabs/SearchTab'
import { FacesTab } from '../features/forensic/tabs/FacesTab'
import { EntitiesTab } from '../features/forensic/tabs/EntitiesTab'
import { ReportsTab } from '../features/forensic/tabs/ReportsTab'
import { AssistantTab } from '../features/forensic/tabs/AssistantTab'
import '../features/forensic/forensic.css'
import '../features/forensic/forensic-skin.css'
import '../features/forensic/forensic-mf.css'
import '../features/forensic/forensic-light.css'

export type EmbeddedForensicTab = 'overview' | 'search' | 'faces' | 'entities' | 'reports' | 'assistant'

export default function CaseForensicTab({
  tab,
  overrideCaseName,
  activeKey,
}: {
  tab: EmbeddedForensicTab
  overrideCaseName?: string
  activeKey?: RailKey
}) {
  const { name = '' } = useParams()
  const caseName = overrideCaseName !== undefined ? overrideCaseName : name
  const navigate = useNavigate()
  const { state, key } = useLocation()
  const {lang} = useI18n()
  const [sp, setSp] = useSearchParams()
  const user = useSessionUser()
  const me = user?.id ? { id: user.id, role: user.role ?? '' } : null

  const [cases, setCases] = useState<CaseRow[]>([])
  const [casesLoaded, setCasesLoaded] = useState(false)
  const [sources, setSources] = useState<SourceRow[]>([])
  const [selection, setSelection] = useState<Selection>(null)

  const reloadCases = useCallback(async () => {
    try {
      const r = await api<{ cases: CaseRow[] }>('/cases')
      setCases(r.cases || [])
    } catch {
      setCases([])
    } finally {
      setCasesLoaded(true)
    }
  }, [])

  useEffect(() => {
    reloadCases()
  }, [reloadCases])

  const isAll = !caseName || caseName === '__all__'
  const current = useMemo(() => {
    if (isAll) return null
    const low = caseName.trim().toLowerCase()
    return (
      cases.find(c => c.name.trim().toLowerCase() === low) ||
      cases.find(c => (c.code || '').trim().toLowerCase() === low) ||
      cases.find(c => c.id === caseName) ||
      null
    )
  }, [cases, caseName, isAll])

  const caseId = current?.id ?? null

  const reloadSources = useCallback(async () => {
    if (!caseId) {
      setSources([])
      return
    }
    try {
      const r = await api<{ sources: SourceRow[] }>(`/cases/${caseId}/sources`)
      setSources(r.sources || [])
    } catch {
      setSources([])
    }
  }, [caseId])

  useEffect(() => {
    reloadSources()
  }, [reloadSources])

  const busyJobs = useMemo(
    () => sources.reduce((n, s) => n + ((s as any).jobs_pending || 0) + ((s as any).jobs_running || 0), 0),
    [sources],
  )

  const go = useCallback((nextTab: string, params?: Record<string, string | null>) => {
    const targetCaseId = params?.case
    let targetName = isAll ? '__all__' : caseName
    if (targetCaseId) {
      const matched = cases.find(c => c.id === targetCaseId)
      if (matched) targetName = matched.name
    }
    const enc = encodeURIComponent(targetName)
    const qs = new URLSearchParams()
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (k === 'case') continue
        if (v !== null && v !== undefined && v !== '') qs.set(k, v)
      }
    }
    const qstr = qs.toString() ? `?${qs.toString()}` : ''

    if (nextTab === 'cases') {
      navigate('/cases')
    } else if (nextTab === 'subjects' || nextTab === 'sources') {
      navigate(`/cases/${enc}/subjects`)
    } else if (nextTab === 'files') {
      navigate(`/cases/${enc}${qstr}`)
    } else if (nextTab === 'locations') {
      navigate(`/devices?case=${enc}&open=map`)
    } else if (nextTab === 'relations') {
      navigate(`/devices?case=${enc}&open=graph`)
    } else if (['overview', 'search', 'faces', 'entities', 'reports', 'assistant'].includes(nextTab)) {
      if (targetName === '__all__') {
        navigate(nextTab === 'overview' ? '/' : `/${nextTab}${qstr}`)
      } else {
        navigate(`/cases/${enc}/${nextTab}${qstr}`)
      }
    } else {
      navigate('/')
    }
  }, [caseName, cases, isAll, navigate])

  const param = useCallback((k: string) => sp.get(k), [sp])

  const ctx = useMemo<ForensicCtx>(() => ({
    me,
    cases,
    casesLoaded,
    reloadCases,
    caseId,
    current,
    sources,
    reloadSources,
    sourceFilter: sp.get('src') || null,
    go,
    param,
    selection,
    select: setSelection,
    busyJobs,
  }), [me, cases, casesLoaded, reloadCases, caseId, current, sources, reloadSources, sp, go, param, selection, busyJobs])

  const shellCaseName = overrideCaseName === '__all__' ? '' : caseName

  return (
    <CaseShell caseName={shellCaseName} active={activeKey ?? tab}>
      {tab === 'search' && current && (
        <label className="df-scope">
          <b>{lang === 'vi' ? 'Tìm kiếm' : 'Search'}</b> {lang === 'vi' ? 'Phạm vi' : 'Scope'}
          <select aria-label={lang === 'vi' ? 'Nguồn dữ liệu' : 'Data source'} value={sp.get('src') || ''} onChange={e => {
            const next = new URLSearchParams(sp)
            if (e.target.value) next.set('src',e.target.value)
            else next.delete('src')
            setSelection(null)
            setSp(next)
          }}>
            <option value="">{lang === 'vi' ? 'Toàn bộ vụ án' : 'Whole case'}</option>
            {sources.map(source => <option key={source.id} value={source.id}>{source.code} · {source.name}</option>)}
          </select>
        </label>
      )}
      <Ctx.Provider value={ctx}>
        <div className="veronica-os in-console mf-light flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
          <section
            className="cview fx flex-1 min-h-0 flex"
            data-accent="blue"
            style={{ position: 'relative', height: '100%', width: '100%', overflow: 'hidden' }}
          >
            <main
              className="fx-center"
              style={{ flex: 1, minWidth: 0, minHeight: 0, overflowY: 'auto' }}
            >
              {tab === 'overview' ? (
                <LocalOverview caseName={isAll ? undefined : caseName} />
              ) : !casesLoaded && !isAll ? (
                <div className="flex h-full items-center justify-center"><ForensicLoader label="Đang tải dữ liệu vụ án…" /></div>
              ) : !isAll && !current ? (
                <div className="rounded-xl border border-slate-200 bg-white p-6 text-center space-y-3 shadow-sm">
                  <div className="text-sm text-slate-700">
                    Hồ sơ <b>{caseName}</b> chưa có trên máy chủ phân tích hoặc đang chờ đồng bộ.
                  </div>
                  <div className="flex items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => navigate(`/cases/${encodeURIComponent(caseName)}/subjects`)}
                      className="rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white px-3 py-1.5 text-xs font-semibold cursor-pointer"
                    >
                      Mở Đối tượng &amp; thiết bị
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate(`/cases/${encodeURIComponent(caseName)}`)}
                      className="rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 px-3 py-1.5 text-xs font-semibold cursor-pointer"
                    >
                      Mở Chứng cứ
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {tab === 'search' && <SearchTab key={caseName + key} sample={current && state?.evidenceCase === caseName ? state.sample : undefined} thumb={state?.thumb} />}
                  {tab === 'faces' && <FacesTab />}
                  {tab === 'entities' && <EntitiesTab />}
                  {tab === 'reports' && <ReportsTab />}
                  {tab === 'assistant' && <AssistantTab />}
                </>
              )}
            </main>
            {selection && <DetailPanel />}
          </section>
        </div>
      </Ctx.Provider>
    </CaseShell>
  )
}
