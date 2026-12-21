import { useState, useEffect } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowRight, Eye, EyeOff, Globe, HelpCircle, Lock,
  MessagesSquare, Palette, ShieldCheck, Smartphone, User, X,
} from 'lucide-react'
import { login } from '../auth'
import { api, ApiError } from '../api'
import { useI18n } from '../i18n'

const REMEMBER_KEY = 'mf_remember_user'

export default function Login() {
  const navigate = useNavigate()
  const { lang, setLang, accent, setAccent } = useI18n()
  const isVi = lang === 'vi'
  const isOrange = accent === 'orange'
  const cyanHex = isOrange ? '#fb923c' : '#22d3ee'

  const [name, setName] = useState('')
  const [pass, setPass] = useState('')
  const [show, setShow] = useState(false)
  const [remember, setRemember] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<{ name?: string; pass?: string; general?: string }>({})
  const [showHelp, setShowHelp] = useState(false)

  useEffect(() => {
    const saved = localStorage.getItem(REMEMBER_KEY)
    if (saved) {
      setName(saved)
      setRemember(true)
    }
  }, [])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const next: typeof err = {}
    if (!name.trim()) next.name = isVi ? 'Nhập tên đăng nhập' : 'Enter your username'
    if (!pass) next.pass = isVi ? 'Nhập mật khẩu' : 'Enter your password'
    setErr(next)
    if (next.name || next.pass) return

    setBusy(true)
    try {
      const res = await api.login(name.trim(), pass)
      if (remember) {
        localStorage.setItem(REMEMBER_KEY, name.trim())
      } else {
        localStorage.removeItem(REMEMBER_KEY)
      }
      login(res.username)
      navigate('/')
    } catch (x) {
      setErr({
        general: x instanceof ApiError
          ? x.message
          : (isVi ? 'Không kết nối được máy chủ xác thực' : 'Cannot connect to the authentication server'),
      })
    } finally {
      setBusy(false)
    }
  }

  const facts: [typeof Smartphone, string][] = [
    [Smartphone, isVi ? 'Android, iPhone, thẻ nhớ và USB' : 'Android, iPhone, memory cards and USB'],
    [ShieldCheck, isVi ? 'Mỗi tệp được niêm phong bằng SHA-256' : 'Every file sealed with SHA-256'],
    [MessagesSquare, isVi ? 'Tin nhắn, cuộc gọi, vị trí trong một hồ sơ' : 'Messages, calls and locations in one case file'],
  ]

  const fieldCls = (bad?: string) =>
    `h-11 w-full rounded-lg border bg-white pl-10 pr-10 text-sm text-[#0f172a] placeholder:text-slate-400 outline-none transition-all ${
      bad
        ? 'border-red-500 focus:ring-2 focus:ring-red-500/20'
        : 'border-slate-300 focus:border-[#0284c7] focus:ring-2 focus:ring-[#0284c7]/15'
    }`

  return (
    <div className="relative flex min-h-dvh w-full flex-col font-sans lg:flex-row overflow-hidden">
      {/* CỘT TRÁI: Nền tối navy + DFIS + Forensic Investigation + điện thoại 3D */}
      <section
        className="relative flex w-full flex-col justify-between overflow-hidden px-8 py-9 text-white sm:px-12 lg:w-[54%] lg:min-h-dvh lg:px-14 lg:py-12"
        style={{
          background: 'radial-gradient(circle at 75% 45%, #0a3668 0%, #051c3d 48%, #020d1f 100%)',
        }}
      >
        {/* Sóng hạt ánh sáng nền dưới */}
        <svg
          aria-hidden="true"
          viewBox="0 0 800 220"
          className="pointer-events-none absolute inset-x-0 bottom-0 w-full opacity-35"
          preserveAspectRatio="none"
        >
          <defs>
            <radialGradient id="mfWaveDot" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor={cyanHex} stopOpacity="0.9" />
              <stop offset="100%" stopColor={cyanHex} stopOpacity="0" />
            </radialGradient>
          </defs>
          {Array.from({ length: 28 }).map((_, i) => {
            const x = i * 30 + 10
            const y = 140 + Math.sin(i * 0.42) * 32
            return <circle key={`a-${i}`} cx={x} cy={y} r={1.6} fill={cyanHex} opacity={0.45} />
          })}
          {Array.from({ length: 28 }).map((_, i) => {
            const x = i * 30 + 22
            const y = 165 + Math.cos(i * 0.38) * 26
            return <circle key={`b-${i}`} cx={x} cy={y} r={1.2} fill="#38bdf8" opacity={0.3} />
          })}
          {Array.from({ length: 28 }).map((_, i) => {
            const x = i * 30 + 5
            const y = 190 + Math.sin(i * 0.55 + 1) * 18
            return <circle key={`c-${i}`} cx={x} cy={y} r={1.1} fill={cyanHex} opacity={0.25} />
          })}
        </svg>

        {/* Thương hiệu góc trên trái */}
        <div className="relative z-10">
          <div className="text-lg font-bold tracking-wide text-white">
            {isVi ? 'HTGĐ' : 'DFIS'}
          </div>
          <div className="text-xs text-slate-300/85">
            {isVi ? 'Hệ thống Giám định & Điều tra Dữ liệu số' : 'Digital Forensics Investigation System'}
          </div>
        </div>

        {/* Nội dung chính + hình điện thoại 3D */}
        <div className="relative z-10 my-auto flex flex-col items-start justify-between gap-10 py-10 xl:flex-row xl:items-center">
          <div className="max-w-md space-y-5">
            <h1 className="font-display text-5xl font-bold leading-[1.06] tracking-tight sm:text-6xl">
              <span className="block text-white">{isVi ? 'Giám định' : 'Forensic'}</span>
              <span className="block" style={{ color: cyanHex }}>
                {isVi ? 'Điều tra số' : 'Investigation'}
              </span>
            </h1>

            <p className="text-base leading-relaxed text-slate-200/90">
              {isVi
                ? 'Trích xuất, niêm phong và phân tích chứng cứ điện thoại theo từng hồ sơ vụ án'
                : 'Extract, seal and review phone evidence case by case'}
            </p>

            <ul className="space-y-3.5 pt-2">
              {facts.map(([Icon, text]) => (
                <li key={text} className="flex items-center gap-3 text-sm text-slate-200">
                  <span
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-cyan-400/30 bg-cyan-400/10"
                    style={{ color: cyanHex }}
                  >
                    <Icon size={15} strokeWidth={1.8} />
                  </span>
                  <span>{text}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Mô hình điện thoại 3D nghiêng nhẹ với vòng quét cyan */}
          <div className="relative mx-auto hidden sm:flex items-center justify-center pr-2 lg:pr-4 select-none" aria-hidden="true">
            <div
              className="pointer-events-none absolute h-72 w-72 rounded-full blur-3xl opacity-25"
              style={{ background: cyanHex }}
            />
            <div
              className="relative flex h-[310px] w-[166px] flex-col items-center justify-center rounded-[28px] border-2 border-cyan-300/40 bg-gradient-to-b from-[#0a274c] via-[#061833] to-[#030e21] p-2.5 shadow-[0_25px_60px_rgba(0,0,0,0.65),0_0_28px_rgba(34,211,238,0.18)]"
              style={{ transform: 'perspective(850px) rotateY(-18deg) rotateX(6deg) rotateZ(4deg)' }}
            >
              {/* Tai thỏ / camera */}
              <div className="absolute top-2.5 h-2.5 w-12 rounded-full bg-black/70 border border-white/10" />

              {/* Màn hình kính quét */}
              <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-[20px] border border-cyan-400/20 bg-[#04142b]">
                <svg viewBox="0 0 140 240" className="h-full w-full" fill="none">
                  <circle cx="70" cy="120" r="56" stroke={cyanHex} strokeOpacity="0.18" strokeWidth="1" />
                  <circle cx="70" cy="120" r="42" stroke={cyanHex} strokeOpacity="0.32" strokeWidth="1" strokeDasharray="6 6" />
                  <circle cx="70" cy="120" r="28" stroke={cyanHex} strokeOpacity="0.45" strokeWidth="1.2" />
                  {/* 4 góc khung quét */}
                  <path d="M44 96V88H52" stroke={cyanHex} strokeWidth="2" strokeLinecap="round" />
                  <path d="M96 96V88H88" stroke={cyanHex} strokeWidth="2" strokeLinecap="round" />
                  <path d="M44 144V152H52" stroke={cyanHex} strokeWidth="2" strokeLinecap="round" />
                  <path d="M96 144V152H88" stroke={cyanHex} strokeWidth="2" strokeLinecap="round" />
                  {/* Trục chữ thập */}
                  <line x1="20" y1="120" x2="36" y2="120" stroke={cyanHex} strokeOpacity="0.35" />
                  <line x1="104" y1="120" x2="120" y2="120" stroke={cyanHex} strokeOpacity="0.35" />
                  <line x1="70" y1="68" x2="70" y2="82" stroke={cyanHex} strokeOpacity="0.35" />
                  <line x1="70" y1="158" x2="70" y2="172" stroke={cyanHex} strokeOpacity="0.35" />
                  {/* Icon điện thoại ở tâm */}
                  <rect x="61" y="106" width="18" height="28" rx="3" stroke={cyanHex} strokeWidth="1.8" />
                  <line x1="68" y1="130" x2="72" y2="130" stroke={cyanHex} strokeWidth="1.8" strokeLinecap="round" />
                  {/* Các chấm vệ tinh */}
                  <circle cx="70" cy="64" r="2.2" fill={cyanHex} />
                  <circle cx="106" cy="142" r="2" fill={cyanHex} fillOpacity="0.8" />
                  <circle cx="34" cy="96" r="1.8" fill={cyanHex} fillOpacity="0.7" />
                </svg>
              </div>
            </div>
          </div>
        </div>

        <div className="relative z-10 text-[11px] text-slate-400/70">
          {isVi ? 'Phiên bản nội bộ · Niêm phong toàn vẹn dữ liệu' : 'Enterprise Edition · Forensic Integrity Verified'}
        </div>
      </section>

      {/* CỘT PHẢI: Nền sáng + chọn màu/ngôn ngữ góc trên + Card Sign in trắng */}
      <section className="relative flex w-full flex-1 items-center justify-center bg-gradient-to-br from-[#f2f6fa] to-[#e4ecf4] px-6 py-16 lg:w-[46%] lg:min-h-dvh">
        {/* Chọn màu & ngôn ngữ góc trên phải */}
        <div className="absolute right-6 top-5 z-20 flex items-center gap-2.5 text-xs text-slate-600">
          <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300/90 bg-white/90 px-2.5 py-1.5 shadow-xs">
            <Palette size={14} className="text-slate-500" />
            <span className="sr-only">{isVi ? 'Màu giao diện' : 'Theme color'}</span>
            <select
              value={accent}
              onChange={(e) => setAccent(e.target.value === 'orange' ? 'orange' : 'cyan')}
              className="cursor-pointer bg-transparent font-medium text-slate-700 outline-none"
            >
              <option value="cyan">{isVi ? 'Xanh dương' : 'Cyan'}</option>
              <option value="orange">{isVi ? 'Cam' : 'Orange'}</option>
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300/90 bg-white/90 px-2.5 py-1.5 shadow-xs">
            <Globe size={14} className="text-slate-500" />
            <span className="sr-only">{isVi ? 'Ngôn ngữ' : 'Language'}</span>
            <select
              value={lang}
              onChange={(e) => setLang(e.target.value)}
              className="cursor-pointer bg-transparent font-medium text-slate-700 outline-none"
            >
              <option value="en">English</option>
              <option value="vi">Tiếng Việt</option>
            </select>
          </label>
        </div>

        {/* Card đăng nhập trắng */}
        <div className="w-full max-w-[390px] rounded-2xl border border-slate-200/80 bg-white p-8 shadow-[0_20px_50px_rgba(15,23,42,0.08)] sm:p-9">
          <h2 className="text-center text-4xl font-bold tracking-tight text-[#0f172a]">
            {isVi ? 'Đăng nhập' : 'Sign in'}
          </h2>

          {err.general && (
            <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-600">
              {err.general}
            </div>
          )}

          <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-800">
                {isVi ? 'Tên đăng nhập' : 'Username'}
              </label>
              <div className="relative">
                <User size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  autoComplete="username"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={isVi ? 'Nhập tên đăng nhập' : 'Enter username'}
                  className={fieldCls(err.name)}
                />
              </div>
              {err.name && <p className="mt-1 text-xs text-red-600">{err.name}</p>}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-800">
                {isVi ? 'Mật khẩu' : 'Password'}
              </label>
              <div className="relative">
                <Lock size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type={show ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={pass}
                  onChange={(e) => setPass(e.target.value)}
                  placeholder={isVi ? 'Nhập mật khẩu' : 'Enter password'}
                  className={fieldCls(err.pass)}
                />
                <button
                  type="button"
                  onClick={() => setShow((v) => !v)}
                  aria-label={show ? (isVi ? 'Ẩn mật khẩu' : 'Hide password') : (isVi ? 'Hiện mật khẩu' : 'Show password')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  {show ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              {err.pass && <p className="mt-1 text-xs text-red-600">{err.pass}</p>}
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 accent-[#0284c7] cursor-pointer"
              />
              <span>{isVi ? 'Ghi nhớ tài khoản' : 'Remember me'}</span>
            </label>

            <button
              type="submit"
              disabled={busy}
              className="mt-2 inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#041b33] hover:bg-[#072a4d] disabled:opacity-60 text-sm font-semibold text-white transition-colors cursor-pointer"
              style={{ boxShadow: `0 2px 0 ${cyanHex}` }}
            >
              <ArrowRight size={16} />
              <span>{busy ? (isVi ? 'Đang đăng nhập…' : 'Signing in…') : (isVi ? 'Đăng nhập' : 'Sign in')}</span>
            </button>
          </form>

          <div className="mt-5 flex justify-center">
            <button
              type="button"
              onClick={() => setShowHelp((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              <HelpCircle size={14} />
              <span>{isVi ? 'Trợ giúp' : 'Help'}</span>
            </button>
          </div>

          {showHelp && (
            <div className="mt-3 flex items-start justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
              <span>
                {isVi
                  ? 'Sử dụng tài khoản quản trị hoặc điều tra viên được cấp để truy cập hệ thống.'
                  : 'Use your authorized investigator credentials to access the system.'}
              </span>
              <button type="button" onClick={() => setShowHelp(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X size={14} />
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  )
}
