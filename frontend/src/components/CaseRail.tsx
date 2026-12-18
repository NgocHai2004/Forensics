import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowLeft, ChevronRight, Smartphone, Files, FileCheck, Folders, Globe,
  LayoutDashboard, LogOut, MapPin, Network, Search, Sparkles,
} from 'lucide-react'
import { api } from '../api'
import { getUser, logout } from '../auth'
import { useI18n } from '../i18n'
import { NotificationBell } from '../notify'

export type RailKey =
  | 'home'
  | 'cases'
  | 'overview'
  | 'subjects'
  | 'evidence'
  | 'search'
  | 'faces'
  | 'entities'
  | 'map'
  | 'graph'
  | 'reports'
  | 'assistant'

export function CaseRail({ caseName, active, deviceParam, className }: {
  caseName: string
  active?: RailKey
  onSubjects?: () => void
  deviceParam?: string
  className: string
}) {
  const navigate = useNavigate()
  const { lang, theme } = useI18n()
  const L = (vi: string, en: string) => (lang === 'vi' ? vi : en)
  const panelCls = theme === 'dark'
    ? 'bg-[#071530]/85 border-white/10 text-white'
    : 'bg-white/95 border-slate-200 text-slate-700'

  const hasCase = Boolean(caseName && caseName !== '__all__')
  const c = encodeURIComponent(hasCase ? caseName : '__all__')
  const dq = deviceParam ? `device=${encodeURIComponent(deviceParam)}` : ''

  const items: { key: RailKey; icon: ReactNode; label: string; go: () => void }[] = [
    {
      key: 'home',
      icon: <LayoutDashboard size={18} />,
      label: L('Tổng quan', 'Overview'),
      go: () => navigate('/overview'),
    },
    {
      key: 'cases',
      icon: <Folders size={18} />,
      label: L('Vụ án', 'Cases'),
      go: () => navigate('/cases'),
    },
    ...(hasCase ? [
      { key: 'subjects' as const, icon: <Smartphone size={16} />, label: L('Thiết bị', 'Devices'), go: () => navigate(`/cases/${c}/subjects`) },
      { key: 'evidence' as const, icon: <Files size={16} />, label: L('Chứng cứ', 'Evidence'), go: () => navigate(`/cases/${c}${dq ? '?' + dq : ''}`) },
    ] : []),
    {
      key: 'search',
      icon: <Search size={18} />,
      label: L('Tìm kiếm', 'Search'),
      go: () => navigate(hasCase ? `/cases/${c}/search` : '/search'),
    },
    {
      key: 'map',
      icon: <MapPin size={18} />,
      label: L('Bản đồ GPS', 'GPS Map'),
      go: () => navigate(`/devices?case=${c}&open=map${dq ? `&${dq}` : ''}`),
    },
    {
      key: 'graph',
      icon: <Network size={18} />,
      label: L('Đồ thị quan hệ', 'Relationship Graph'),
      go: () => navigate(`/devices?case=${c}&open=graph${dq ? `&${dq}` : ''}`),
    },
    {
      key: 'reports',
      icon: <FileCheck size={18} />,
      label: L('Báo cáo', 'Reports'),
      go: () => navigate(hasCase ? `/cases/${c}/reports` : '/reports'),
    },
    {
      key: 'assistant',
      icon: <Sparkles size={18} />,
      label: L('Trợ lý AI', 'AI Assistant'),
      go: () => navigate(hasCase ? `/cases/${c}/assistant` : '/assistant'),
    },
  ]

  return (
    <nav aria-label={L('Điều hướng', 'Navigation')} className={`df-tools ${panelCls} ${className}`}>
      {items.map(m => (
        <button key={m.key} type="button" onClick={m.go}
          aria-current={m.key === (active === 'overview' ? 'cases' : active) ? 'page' : undefined}>
          {m.icon}{m.label}
        </button>
      ))}
    </nav>
  )
}

export function CaseShell({ caseName, active, onSubjects, deviceParam, deviceLabel, status, children }: {
  caseName: string
  active?: RailKey
  onSubjects?: () => void
  deviceParam?: string
  deviceLabel?: string
  status?: ReactNode
  children: ReactNode
}) {
  const navigate = useNavigate()
  const { lang, theme } = useI18n()
  const L = (vi: string, en: string) => (lang === 'vi' ? vi : en)
  const user = getUser()
  const [code, setCode] = useState('')
  const isAll = caseName === '__all__'
  const hasCase = Boolean(caseName)
  const caseLabel = isAll ? L('Toàn hệ thống', 'All system') : caseName
  const enc = encodeURIComponent(caseName || '__all__')

  useEffect(() => {
    if (!caseName || caseName === '__all__') { setCode(''); return }
    api.subjects(caseName).then(r => setCode(r.case?.code || '')).catch(() => setCode(''))
  }, [caseName])


  return (
    <div className={`df-work ${theme === 'dark' ? 'app-bg' : theme === 'light' ? 'app-bg-light' : 'bg-canvas'} h-dvh w-full overflow-hidden text-ink flex flex-col`}>
      <header className="relative z-30 shrink-0 bg-white text-[#111827] border-b border-slate-200">
        <div className="flex h-10 items-center justify-between px-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => navigate('/overview')}
              title={L('Tổng quan', 'Overview')}
              className="inline-flex items-center gap-2 font-display font-semibold leading-none text-sm whitespace-nowrap cursor-pointer shrink-0"
            >
              <img src="/logo.png" width={30} height={30} alt="" aria-hidden="true" className="shrink-0" />
              <span>DFIS</span>
              <span className="hidden xl:inline border-l border-white/30 pl-3 text-xs font-normal">Digital Forensic Investigation System</span>
            </button>

            {hasCase && (
              <>
                <ChevronRight size={14} className="opacity-45 shrink-0" />
                {deviceParam ? (
                  <>
                    <button
                      type="button"
                      onClick={() => navigate(`/cases/${enc}/subjects`)}
                      title={L('Quay lại vụ án', 'Back to case')}
                      className="font-semibold text-sm text-white hover:underline truncate cursor-pointer"
                    >
                      {caseLabel}
                    </button>
                    <ChevronRight size={14} className="opacity-45 shrink-0" />
                    <span className="font-semibold text-sm truncate text-white" title={deviceLabel || deviceParam}>
                      {deviceLabel || deviceParam}
                    </span>
                    <button
                      type="button"
                      onClick={() => navigate(`/cases/${enc}/subjects`)}
                      title={L('Quay lại danh sách thiết bị', 'Back to devices')}
                      className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium transition-colors cursor-pointer shrink-0 bg-slate-100 hover:bg-slate-200 text-[#111827]"
                    >
                      <ArrowLeft size={12} />
                      <span>{L('Quay lại', 'Back')}</span>
                    </button>
                  </>
                ) : (
                  <>
                    <span className="font-semibold text-sm text-white truncate">{caseLabel}</span>
                    {code && (
                      <span className="hidden sm:inline rounded px-1.5 py-0.5 text-xs font-mono shrink-0 bg-slate-100 text-[#111827]">
                        {code}
                      </span>
                    )}
                  </>
                )}
              </>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/cases/__all__/subjects')}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                isAll ? 'bg-[#0284c7] hover:bg-[#0369a1] text-white' : 'bg-slate-100 hover:bg-slate-200 text-[#111827]'
              }`}
            >
              <Globe size={13} />
              <span>{L('Hệ thống', 'System')}</span>
            </button>
            <NotificationBell />

            <button
              type="button"
              onClick={() => { logout(); navigate('/login') }}
              title={L('Đăng xuất', 'Sign out')}
              aria-label={L('Đăng xuất', 'Sign out')}
              className="inline-flex items-center gap-1 rounded bg-slate-100 hover:bg-red-200 text-[#111827] px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer"
            >
              <LogOut size={13} />
            </button>
          </div>
        </div>
      </header>

      <CaseRail caseName={caseName} active={active} onSubjects={onSubjects} deviceParam={deviceParam} className="" />
      <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="flex-1 min-w-0 min-h-0 flex flex-col">
            {children}
          </div>
      </main>
      <footer className="df-status">
        {status ?? <span>{!hasCase || isAll ? L('Toàn hệ thống', 'System-wide') : caseLabel}</span>}
        {deviceLabel && <span>{deviceLabel}</span>}
        <span className="ml-auto">{user}</span>
      </footer>
    </div>
  )
}
