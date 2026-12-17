import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowLeft, ChevronRight, ChevronsLeft, ChevronsRight, FileCheck, Files, Folders, Globe,
  LayoutDashboard, LogOut, MapPin, Network, ScanFace, Search, Sparkles, Users,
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

// Thanh 8 icon cố định bên trái — không bao giờ dịch chuyển kể cả khi vào chi tiết vụ án
export function CaseRail({ caseName, active, deviceParam, className }: {
  caseName: string
  active?: RailKey
  onSubjects?: () => void
  deviceParam?: string
  className: string
}) {
  const navigate = useNavigate()
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem('mf_nav_collapsed') === '1' } catch { return false } })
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
      go: () => navigate('/'),
    },
    {
      key: 'cases',
      icon: <Folders size={18} />,
      label: L('Vụ án', 'Cases'),
      go: () => navigate('/cases'),
    },
    {
      key: 'search',
      icon: <Search size={18} />,
      label: L('Tìm kiếm', 'Search'),
      go: () => navigate(hasCase ? `/cases/${c}/search` : '/search'),
    },
    {
      key: 'faces',
      icon: <ScanFace size={18} />,
      label: L('Khuôn mặt', 'Faces'),
      go: () => navigate(hasCase ? `/cases/${c}/faces` : '/faces'),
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

  // Khi đang ở 1 trong 3 tab chi tiết vụ án (overview/subjects/evidence), highlight mục Vụ án trên rail
  const activeRail: RailKey | undefined =
    active === 'overview' || active === 'subjects' || active === 'evidence' ? 'cases' : active

  return (
    <nav aria-label={L('Điều hướng', 'Navigation')} className={`shrink-0 flex items-stretch gap-1 overflow-x-auto rounded-xl border p-1.5 shadow-sm lg:overflow-visible ${panelCls} ${className}`}>
      {items.map(m => {
        const isOn = m.key === activeRail
        return (
          <button
            key={m.key}
            type="button"
            onClick={m.go}
            aria-label={m.label}
            aria-current={isOn ? 'page' : undefined}
            className={`group/rail relative flex h-10 shrink-0 items-center gap-3 rounded-lg px-3 text-left text-sm font-medium transition-colors cursor-pointer ${collapsed ? 'lg:w-10 lg:justify-center lg:px-0' : 'lg:w-48'} ${
              isOn ? 'bg-[#0284c7] text-white shadow-sm' : 'opacity-75 hover:opacity-100 hover:bg-slate-100 hover:text-[#0284c7]'
            }`}
          >
            {m.icon}
            <span className={`whitespace-nowrap ${collapsed ? 'lg:hidden' : ''}`}>{m.label}</span>
            <span className={`hidden ${collapsed ? 'lg:block' : ''} pointer-events-none absolute z-50 whitespace-nowrap rounded-md bg-slate-900 px-2.5 py-1 text-xs font-medium text-white opacity-0 shadow-lg transition-opacity group-hover/rail:opacity-100 top-full mt-1.5 left-1/2 -translate-x-1/2 lg:top-1/2 lg:left-full lg:mt-0 lg:ml-2 lg:translate-x-0 lg:-translate-y-1/2`}>
              {m.label}
            </span>
          </button>
        )
      })}
      <button type="button" onClick={() => { const next = !collapsed; setCollapsed(next); try { localStorage.setItem('mf_nav_collapsed', next ? '1' : '0') } catch {} }} aria-label={collapsed ? L('Mở rộng menu', 'Expand menu') : L('Thu gọn menu', 'Collapse menu')} className="hidden lg:flex h-10 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer">
        {collapsed ? <ChevronsRight size={17} /> : <ChevronsLeft size={17} />}
      </button>
    </nav>
  )
}

// Khung chung của app: header xanh-trắng + rail 8 icon cố định + tab ngang khi vào chi tiết vụ án
export function CaseShell({ caseName, active, onSubjects, deviceParam, deviceLabel, children }: {
  caseName: string
  active?: RailKey
  onSubjects?: () => void
  deviceParam?: string
  deviceLabel?: string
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
  const dq = deviceParam ? `?device=${encodeURIComponent(deviceParam)}` : ''

  useEffect(() => {
    if (!caseName || caseName === '__all__') { setCode(''); return }
    api.subjects(caseName).then(r => setCode(r.case?.code || '')).catch(() => setCode(''))
  }, [caseName])

  const showCaseTabs = hasCase && !isAll

  return (
    <div className={`${theme === 'dark' ? 'app-bg' : theme === 'light' ? 'app-bg-light' : 'bg-canvas'} h-dvh w-full overflow-hidden text-ink flex flex-col`}>
      <header className="relative z-30 shrink-0 bg-white text-[#111827] border-b border-slate-200">
        <div className="flex h-11 items-center justify-between px-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => navigate('/')}
              title={L('Tổng quan', 'Overview')}
              className="inline-flex items-center gap-2 font-display font-semibold leading-none text-lg whitespace-nowrap cursor-pointer shrink-0"
            >
              <img src="/logo.png" width={30} height={30} alt="" aria-hidden="true" className="shrink-0" />
              <span>
                <span className="text-[#111827]">Forensic</span>{' '}
                <span className="text-[#0284c7]">Investigation</span>
              </span>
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
                      className="font-semibold text-sm text-[#0284c7] hover:underline truncate cursor-pointer"
                    >
                      {caseLabel}
                    </button>
                    <ChevronRight size={14} className="opacity-45 shrink-0" />
                    <span className="font-semibold text-sm truncate text-[#111827]" title={deviceLabel || deviceParam}>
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
                    <span className="font-semibold text-sm text-[#0284c7] truncate">{caseLabel}</span>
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
            {user && <span className="hidden sm:inline text-xs px-1.5 font-medium text-[#111827]">{user}</span>}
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

      <main className="flex-1 min-h-0 w-full p-3 sm:p-4 flex flex-col lg:flex-row gap-3">
        <CaseRail caseName={caseName} active={active} onSubjects={onSubjects} deviceParam={deviceParam} className="lg:flex-col" />
        <div className="flex-1 min-w-0 min-h-0 flex flex-col gap-2.5">
          {showCaseTabs && (
            <div className="shrink-0 flex items-center gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white/95 p-1 shadow-sm max-w-full w-fit">
              <button
                type="button"
                onClick={() => navigate(`/cases/${enc}/overview`)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  active === 'overview' ? 'bg-[#0284c7] text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <LayoutDashboard size={14} />
                <span>{L('Tổng quan vụ án', 'Case Overview')}</span>
              </button>
              <button
                type="button"
                onClick={onSubjects ?? (() => navigate(`/cases/${enc}/subjects`))}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  active === 'subjects' ? 'bg-[#0284c7] text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Users size={14} />
                <span>{L('Đối tượng & thiết bị', 'Subjects & Devices')}</span>
              </button>
              <button
                type="button"
                onClick={() => navigate(`/cases/${enc}${dq}`)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  active === 'evidence' ? 'bg-[#0284c7] text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Files size={14} />
                <span>{L('Chứng cứ', 'Evidence')}</span>
              </button>
            </div>
          )}
          <div className="flex-1 min-w-0 min-h-0 flex flex-col">
            {children}
          </div>
        </div>
      </main>
    </div>
  )
}
