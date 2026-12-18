import { useEffect, useState, useRef } from 'react'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowLeft, ChevronDown, ChevronRight, Smartphone, Files, FileCheck, Folders, Globe,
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

  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const base = `/cases/${c}`
  const tools = [
    {key:'map', icon:MapPin, label:L('Bản đồ GPS','GPS Map'), url:`/devices?case=${c}&open=map${dq ? '&'+dq : ''}`},
    {key:'graph', icon:Network, label:L('Đồ thị quan hệ','Relationship Graph'), url:`/devices?case=${c}&open=graph${dq ? '&'+dq : ''}`},
    {key:'assistant', icon:Sparkles, label:L('Trợ lý AI','AI Assistant'), url:base + '/assistant'},
  ]
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => {
      if (!popup.current?.contains(e.target as Node) && !trigger.current?.contains(e.target as Node)) setOpen(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); trigger.current?.focus() }
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  const link = (key: RailKey, label: string, icon: ReactNode, url: string) => (
    <button type="button" onClick={() => navigate(url)} aria-current={key === active ? 'page' : undefined}>{icon}{label}</button>
  )
  return (
    <nav aria-label={L('Điều hướng', 'Navigation')} className={`df-tools ${panelCls} ${className}`}>
      {hasCase ? <>
        {link('overview', L('Tổng quan','Overview'), <LayoutDashboard size={16}/>, base + '/overview')}
        {link('subjects', L('Thiết bị','Devices'), <Smartphone size={16}/>, base + '/subjects')}
        {link('evidence', L('Chứng cứ','Evidence'), <Files size={16}/>, base)}
        {link('search', L('Tìm kiếm','Search'), <Search size={16}/>, base + '/search')}
        <button type="button" ref={trigger} aria-expanded={open} aria-controls="analysis-tools"
          aria-current={tools.some(t => t.key === active) ? 'page' : undefined} onClick={() => setOpen(!open)}>
          <Network size={16}/>{L('Phân tích','Analysis')}<ChevronDown size={14}/>
        </button>
        {open && <div id="analysis-tools" ref={popup} className="df-popup" style={{left: Math.max(4, Math.min(window.innerWidth - 228, trigger.current?.getBoundingClientRect().left || 0))}}>
          {tools.map(({key,icon:Icon,label,url}) => <button key={key} type="button" aria-current={key === active ? 'page' : undefined}
            onClick={() => { setOpen(false); navigate(url) }}><Icon size={15}/>{label}</button>)}
        </div>}
        {link('reports', L('Báo cáo','Reports'), <FileCheck size={16}/>, base + '/reports')}
      </> : <>
        {link('cases',L('Hồ sơ vụ án','Case files'),<Folders size={16}/>,'/cases')}
        {link('home',L('Thống kê hệ thống','System overview'),<LayoutDashboard size={16}/>,'/overview')}
      </>}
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
              onClick={() => navigate('/cases')}
              title={L('Hồ sơ vụ án', 'Case files')}
              className="inline-flex items-center gap-2 font-display font-semibold leading-none text-sm whitespace-nowrap cursor-pointer shrink-0"
            >
              <img src="/logo.png" width={30} height={30} alt="" aria-hidden="true" className="shrink-0" />
              <span>DFIS</span>
              <span className="hidden sm:inline border-l border-white/30 pl-3 text-xs">{L('Hồ sơ vụ án','Case files')}</span>
            </button>
            {hasCase && <>
              <ChevronRight size={14} className="opacity-60 shrink-0"/>
              <button type="button" className="truncate font-semibold" onClick={() => navigate(`/cases/${enc}/overview`)}>{caseLabel}</button>
              {code && <span className="hidden md:block text-xs opacity-75">{code}</span>}
              {deviceParam && <>
                <ChevronRight size={14} className="opacity-60 shrink-0"/>
                <span className="truncate">{deviceLabel || deviceParam}</span>
                <button type="button" className="flex shrink-0 items-center gap-1 px-2 text-xs"
                  onClick={() => window.history.state?.usr?.fromDevices ? navigate(-1) : navigate(`/cases/${enc}/subjects`)}>
                  <ArrowLeft size={14}/>{L('Quay lại','Back')}
                </button>
              </>}
            </>}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!hasCase && <button
              type="button"
              onClick={() => navigate('/cases/__all__/subjects')}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                isAll ? 'bg-[#0284c7] hover:bg-[#0369a1] text-white' : 'bg-slate-100 hover:bg-slate-200 text-[#111827]'
              }`}
            >
              <Globe size={13} />
              <span>{L('Hệ thống', 'System')}</span>
            </button>}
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
