import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, ChevronRight, Files, ChartNoAxesColumn, Globe, LogOut, MapPin, Network, Users } from 'lucide-react'
import { api } from '../api'
import { getUser, logout } from '../auth'
import { useI18n } from '../i18n'
import { NotificationBell } from '../notify'

type RailKey = 'subjects' | 'evidence' | 'map' | 'graph'

// Thanh chức năng vụ án, giữ nguyên khi chuyển giữa Đối tượng / Chứng cứ / Bản đồ / Đồ thị
export function CaseRail({ caseName, active, onSubjects, deviceParam, className }: {
  caseName: string
  active?: RailKey
  onSubjects?: () => void
  deviceParam?: string
  className: string
}) {
  const navigate = useNavigate()
  const { lang, theme } = useI18n()
  const L = (vi: string, en: string) => (lang === 'vi' ? vi : en)
  const panelCls = theme === 'dark' ? 'bg-[#071530]/85 border-white/10 text-white'
    : theme === 'light' ? 'bg-white/95 border-slate-200 text-slate-800' : 'bg-card border-line text-ink'
  const c = encodeURIComponent(caseName)
  const dq = deviceParam ? `device=${encodeURIComponent(deviceParam)}` : ''
  const items: { key: RailKey; icon: ReactNode; label: string; go: () => void }[] = [
    { key: 'subjects', icon: <Users size={18} />, label: L('Đối tượng & thiết bị', 'Subjects & devices'), go: onSubjects ?? (() => navigate(`/cases/${c}/subjects`)) },
    { key: 'evidence', icon: <Files size={18} />, label: L('Chứng cứ', 'Evidence'), go: () => navigate(dq ? `/cases/${c}?${dq}` : `/cases/${c}`) },
    { key: 'map', icon: <MapPin size={18} />, label: L('Bản đồ GPS', 'GPS Map'), go: () => navigate(`/devices?case=${c}&open=map${dq ? `&${dq}` : ''}`) },
    { key: 'graph', icon: <Network size={18} />, label: L('Đồ thị quan hệ', 'Relationship Graph'), go: () => navigate(`/devices?case=${c}&open=graph${dq ? `&${dq}` : ''}`) },
  ]
  return (
    <nav aria-label={L('Chức năng vụ án', 'Case menu')} className={`shrink-0 flex items-center gap-1 rounded-xl border p-1.5 ${panelCls} ${className}`}>
      {items.map(m => (
        <button
          key={m.key}
          type="button"
          onClick={m.go}
          aria-label={m.label}
          aria-current={m.key === active ? 'page' : undefined}
          className={`group/rail relative flex h-10 w-10 items-center justify-center rounded-lg transition-colors cursor-pointer ${
            m.key === active ? 'bg-[#0284c7] text-white' : 'opacity-70 hover:opacity-100 hover:bg-current/10'
          }`}
        >
          {m.icon}
          <span className="pointer-events-none absolute z-50 whitespace-nowrap rounded-md bg-black/90 px-2 py-1 text-xs font-medium text-white opacity-0 shadow-lg transition-opacity group-hover/rail:opacity-100 top-full mt-1.5 left-1/2 -translate-x-1/2 lg:top-1/2 lg:left-full lg:mt-0 lg:ml-2 lg:translate-x-0 lg:-translate-y-1/2">
            {m.label}
          </span>
        </button>
      ))}
    </nav>
  )
}

// Khung chung của vụ án: header + rail đứng yên, chỉ phần children (khung nội dung) đổi theo nút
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
  const caseLabel = isAll ? L('Toàn hệ thống', 'All system') : caseName
  useEffect(() => {
    if (!caseName || caseName === '__all__') { setCode(''); return }
    api.subjects(caseName).then(r => setCode(r.case?.code || '')).catch(() => setCode(''))
  }, [caseName])

  return (
    <div className={`${theme === 'dark' ? 'app-bg' : theme === 'light' ? 'app-bg-light' : 'bg-canvas'} h-dvh w-full overflow-hidden text-ink flex flex-col`}>
      <header className="relative z-30 shrink-0 text-[#111827] border-b border-slate-200">
        <div className="flex h-11 items-center justify-between px-4">
          <div className="flex items-center gap-3 min-w-0">
            {/* giống hệt header trang chủ để chuyển trang không nhảy; bấm logo về trang chủ */}
            <button
              type="button"
              onClick={() => navigate('/')}
              title={L('Trang chủ', 'Home')}
              className="inline-flex items-center gap-2 font-display font-semibold leading-none text-lg whitespace-nowrap cursor-pointer shrink-0"
            >
              <img src="/logo.png" width={30} height={30} alt="" aria-hidden="true" className="shrink-0" />
              <span><span className={theme === 'dark' ? 'text-white' : 'text-[#111827]'}>Forensic</span>{' '}<span className={theme === 'dark' ? 'text-[#0284c7]' : 'text-[#0284c7]'}>Investigation</span></span>
            </button>
            <ChevronRight size={14} className="opacity-45 shrink-0" />
            {deviceParam ? (
              <>
                <button
                  type="button"
                  onClick={() => navigate(`/cases/${encodeURIComponent(caseName)}/subjects`)}
                  title={L('Quay lại vụ án', 'Back to case')}
                  className="font-semibold text-sm text-[#0284c7] hover:underline truncate cursor-pointer"
                >
                  {caseLabel}
                </button>
                <ChevronRight size={14} className="opacity-45 shrink-0" />
                <span className={`font-semibold text-sm truncate ${theme === 'dark' ? 'text-white' : 'text-[#111827]'}`} title={deviceLabel || deviceParam}>
                  {deviceLabel || deviceParam}
                </span>
                <button
                  type="button"
                  onClick={() => navigate(`/cases/${encodeURIComponent(caseName)}/subjects`)}
                  title={L('Quay lại danh sách thiết bị', 'Back to devices')}
                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium transition-colors cursor-pointer shrink-0 ${theme === 'dark' ? 'bg-white/10 hover:bg-white/20 text-white' : 'bg-slate-100 hover:bg-slate-200 text-[#111827]'}`}
                >
                  <ArrowLeft size={12} />
                  <span>{L('Quay lại', 'Back')}</span>
                </button>
              </>
            ) : (
              <>
                <span className="font-semibold text-sm text-[#0284c7] truncate">{caseLabel}</span>
                {code && (
                  <span className={`hidden sm:inline rounded px-1.5 py-0.5 text-xs font-mono shrink-0 ${theme === 'dark' ? 'bg-sky-500/15 text-sky-300 border border-sky-400/25' : 'bg-slate-100 text-[#111827]'}`}>
                    {code}
                  </span>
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
            <button
              type="button"
              onClick={() => window.open('https://forensic.vibotics.vn', '_blank', 'noopener')}
              className="inline-flex items-center gap-1.5 rounded bg-slate-100 hover:bg-slate-200 text-[#111827] px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer"
            >
              <ChartNoAxesColumn size={13} />
              <span>{L('Phân tích', 'Analyze')}</span>
            </button>
            <NotificationBell />
            {user && <span className={`hidden sm:inline text-xs px-1.5 font-medium ${theme === 'dark' ? 'text-white' : 'text-[#111827]'}`}>{user}</span>}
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
        {children}
      </main>
    </div>
  )
}
