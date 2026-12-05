import { useState, useEffect } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { BarChart3, Eye, EyeOff, Globe, HelpCircle, Lock, LogIn, Monitor, Moon, ShieldCheck, Sun, User, X, Zap } from 'lucide-react'
import { login } from '../auth'
import { api, ApiError } from '../api'
import { useI18n } from '../i18n'
import type { Theme } from '../i18n'

const REMEMBER_KEY = 'mf_remember_user'

export default function Login() {
  const navigate = useNavigate()
  const { lang, setLang, theme, setTheme } = useI18n()
  const isVi = lang === 'vi'
  const isDark = theme === 'dark'
  const isLightHud = theme === 'light'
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
    if (!name.trim()) next.name = isVi ? 'Vui lòng nhập tên đăng nhập' : 'Please enter your username'
    if (!pass) next.pass = isVi ? 'Vui lòng nhập mật khẩu' : 'Please enter your password'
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
          : (isVi ? 'Không thể kết nối đến máy chủ xác thực' : 'Cannot connect to authentication server'),
      })
    } finally {
      setBusy(false)
    }
  }

  const rootBg = isDark
    ? { background: "#0a0804 url('/bg-login.jpg') center / cover no-repeat" }
    : isLightHud
    ? { background: "#fcf8ee url('/bg-login-light.jpg') center / cover no-repeat" }
    : undefined

  return (
    <div
      className={`relative flex min-h-screen flex-col lg:flex-row font-sans overflow-hidden selection:bg-[#e0b44c]/30 ${
        isDark ? 'text-[#f5ecd8] selection:text-white' : 'bg-[#f4f7fb] text-slate-800 selection:text-[#8f6a1f]'
      }`}
      style={rootBg}
    >
      {/* Bộ chọn Giao diện (Tối/Sáng/Thường) & Ngôn ngữ góc trên phải */}
      <div className={`fixed top-4 right-5 z-50 flex flex-wrap items-center gap-4 text-[13px] ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
        <div className="flex items-center gap-2">
          <span className={`inline-flex items-center gap-1.5 ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
            {isDark ? <Moon size={15} className="text-[#e8c160]" /> : isLightHud ? <Sun size={15} className="text-[#8f6a1f]" /> : <Monitor size={15} className="text-[#8f6a1f]" />}
            <span>{isVi ? 'Giao diện' : 'Theme'}</span>
          </span>
          <select
            value={theme}
            onChange={(e) => setTheme(e.target.value as Theme)}
            aria-label={isVi ? 'Giao diện' : 'Theme'}
            className={`rounded-lg border px-3 py-1.5 text-sm transition-all cursor-pointer focus:outline-none ${
              isDark
                ? 'border-yellow-400/40 bg-[#081c3a]/80 backdrop-blur-md text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14),0_0_14px_rgba(224,180,76,0.22)] focus:border-yellow-300 hover:border-yellow-300/80 [&>option]:bg-[#081c3a] [&>option]:text-white'
                : 'border-yellow-300/70 bg-white/85 backdrop-blur-md text-slate-800 shadow-sm focus:border-[#8f6a1f] hover:border-yellow-400'
            }`}
          >
            <option value="dark">{isVi ? 'Tối' : 'Dark'}</option>
            <option value="light">{isVi ? 'Sáng' : 'Light'}</option>
            <option value="normal">{isVi ? 'Thường' : 'Normal'}</option>
          </select>
        </div>

        <div className="flex items-center gap-2">
          <span className={`inline-flex items-center gap-1.5 ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
            <Globe size={15} className={isDark ? 'text-[#e8c160]' : 'text-[#8f6a1f]'} />
            <span>{isVi ? 'Ngôn ngữ' : 'Language'}</span>
          </span>
          <select
            value={lang}
            onChange={(e) => setLang(e.target.value)}
            aria-label={isVi ? 'Ngôn ngữ' : 'Language'}
            className={`rounded-lg border px-3 py-1.5 text-sm transition-all cursor-pointer focus:outline-none ${
              isDark
                ? 'border-yellow-400/40 bg-[#081c3a]/80 backdrop-blur-md text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14),0_0_14px_rgba(224,180,76,0.22)] focus:border-yellow-300 hover:border-yellow-300/80 [&>option]:bg-[#081c3a] [&>option]:text-white'
                : 'border-yellow-300/70 bg-white/85 backdrop-blur-md text-slate-800 shadow-sm focus:border-[#8f6a1f] hover:border-yellow-400'
            }`}
          >
            <option value="en">English</option>
            <option value="vi">Tiếng Việt</option>
          </select>
        </div>
      </div>

      {/* ===================== CỘT TRÁI (50% DESKTOP) ===================== */}
      <div
        className="relative flex w-full flex-col justify-center px-8 py-14 sm:px-14 lg:w-1/2 lg:min-h-screen"
        style={!isDark && !isLightHud ? { background: 'radial-gradient(circle at 14% 16%, #3a2c12 0%, #15110a 45%, #0a0804 100%)' } : undefined}
      >
        <div className="relative z-10 max-w-lg mx-auto lg:mx-0 lg:ml-16 xl:ml-24">
          {/* Logo DFIS */}
          <div className="mb-10 flex items-center gap-3.5">
            <img src="/logo.png" alt="" aria-hidden="true" className="h-20 w-20 shrink-0 drop-shadow-[0_0_14px_rgba(212,175,55,0.45)]" />
            <div className="flex flex-col leading-tight">
              <span className={`font-display text-2xl font-bold tracking-wide ${isLightHud ? 'text-[#15110a]' : 'text-white'}`}>
                {isVi ? 'HTGĐ' : 'DFIS'}
              </span>
              <span className={`text-sm ${isLightHud ? 'text-slate-600' : 'text-slate-300/90'}`}>
                {isVi ? 'Hệ thống Giám định & Điều tra Dữ liệu số' : 'Digital Forensics Investigation System'}
              </span>
            </div>
          </div>

          {/* Tiêu đề ứng dụng */}
          <h1 className={`font-display text-5xl lg:text-[60px] font-bold tracking-tight leading-[1.12] ${isLightHud ? 'text-[#15110a]' : 'text-white'}`}>
            <span className="block">{isVi ? 'Giám định' : 'Forensic'}</span>
            <span className={`block ${isLightHud ? 'text-[#8f6a1f]' : 'text-[#f3d27a] drop-shadow-[0_0_18px_rgba(243,210,122,0.45)]'}`}>
              {isVi ? 'Điều tra số' : 'Investigation'}
            </span>
          </h1>

          {/* Subtitle */}
          <p className={`mt-4 text-lg lg:text-[21px] font-normal tracking-wide ${isLightHud ? 'text-slate-600' : 'text-slate-200/90'}`}>
            {isVi ? 'Kết nối · Phân tích · Bảo mật' : 'Connect · Analyze · Secure'}
          </p>

          {/* Thanh gạch ngang phát sáng */}
          <div className={`mt-5 mb-8 h-1 w-14 rounded-full ${isLightHud ? 'bg-[#8f6a1f] shadow-[0_0_10px_rgba(143,106,31,0.45)]' : 'bg-[#f3d27a] shadow-[0_0_14px_rgba(243,210,122,0.85)]'}`} />

          {/* 3 tính năng nổi bật */}
          <div className={`flex flex-col gap-5 text-[17px] lg:text-[19px] font-medium ${isLightHud ? 'text-[#2b2414]' : 'text-white/95'}`}>
            {[
              [ShieldCheck, isVi ? 'An toàn dữ liệu' : 'Data Security'],
              [Zap, isVi ? 'Xác thực nhanh chóng' : 'Fast Authentication'],
              [BarChart3, isVi ? 'Hỗ trợ điều tra hiệu quả' : 'Effective Investigation Support'],
            ].map(([Icon, label], idx) => {
              const Ic = Icon as typeof ShieldCheck
              return (
                <div key={idx} className="flex items-center gap-3.5">
                  <div className={`flex h-10 w-10 items-center justify-center rounded-lg border ${
                    isLightHud
                      ? 'border-yellow-400/45 bg-white/80 text-[#8f6a1f] shadow-[0_2px_10px_rgba(143,106,31,0.14)]'
                      : 'border-yellow-400/40 bg-yellow-400/10 text-[#f3d27a] shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_0_12px_rgba(224,180,76,0.25)]'
                  }`}>
                    <Ic className="h-4.5 w-4.5 stroke-[2.2]" />
                  </div>
                  <span>{label as string}</span>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* ===================== FORM PHẢI (50% DESKTOP) ===================== */}
      <div className="relative flex flex-1 items-center justify-center p-6 sm:p-10 lg:p-12">
        <div
          className={`relative z-10 w-full max-w-[500px] rounded-[26px] border p-9 sm:p-11 transition-colors ${
            isDark
              ? 'border-yellow-400/45 bg-[#0e0b06]/72 backdrop-blur-xl shadow-[inset_0_1px_0_rgba(186,245,255,0.4),inset_0_0_32px_rgba(224,180,76,0.1),0_0_42px_rgba(0,170,255,0.28)]'
              : isLightHud
              ? 'border-yellow-300/65 bg-white/75 backdrop-blur-xl shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_18px_44px_rgba(143,106,31,0.16)]'
              : 'border-slate-200 bg-white shadow-[0_24px_60px_-12px_rgba(15,42,74,0.12)]'
          }`}
        >
          {/* Header Card */}
          <div className="mb-7 flex items-center justify-center gap-3.5">
            <img src="/logo.png" alt="" aria-hidden="true" className="h-[72px] w-[72px] shrink-0 drop-shadow-[0_0_12px_rgba(212,175,55,0.45)]" />

            <div className="flex flex-col">
              <span className={`font-display text-[23px] font-extrabold tracking-wider leading-none ${isDark ? 'text-white' : 'text-[#15110a]'}`}>
                {isVi ? 'GIÁM ĐỊNH' : 'FORENSIC'}
              </span>
              <span className={`font-display text-[23px] font-extrabold tracking-wider leading-none mt-1 ${isDark ? 'text-[#f3d27a]' : 'text-[#8f6a1f]'}`}>
                {isVi ? 'ĐIỀU TRA SỐ' : 'INVESTIGATION'}
              </span>
              <span className={`mt-1 text-[13px] ${isDark ? 'text-slate-300/85' : 'text-slate-500'}`}>
                {isVi ? 'Hệ thống Giám định & Điều tra Dữ liệu số' : 'Digital Forensics Investigation System'}
              </span>
            </div>
          </div>

          {/* Form */}
          <form onSubmit={submit} noValidate className="flex flex-col gap-4">
            {/* Tên đăng nhập */}
            <div>
              <div className="relative flex items-center">
                <User size={20} className="pointer-events-none absolute left-4 text-slate-400" />
                <input
                  id="name"
                  type="text"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value)
                    if (err.name || err.general) setErr({})
                  }}
                  placeholder={isVi ? 'Tên đăng nhập' : 'Username'}
                  autoComplete="username"
                  className={`h-[56px] w-full rounded-xl border pl-12 pr-4 text-[17px] placeholder:text-slate-400 transition-all outline-none ${
                    isDark
                      ? `bg-[#061630]/80 text-white ${err.name ? 'border-rose-400/80 focus:border-rose-400' : 'border-yellow-400/35 focus:border-yellow-300 focus:shadow-[0_0_16px_rgba(0,200,255,0.42)] hover:border-yellow-400/60'}`
                      : `bg-white/90 text-slate-800 ${err.name ? 'border-red-400 focus:border-red-500' : 'border-slate-200 focus:border-[#8f6a1f] focus:ring-2 focus:ring-[#8f6a1f]/15'}`
                  }`}
                />
              </div>
              {err.name && <p className="mt-1.5 pl-1 text-[13px] text-rose-500">{err.name}</p>}
            </div>

            {/* Mật khẩu */}
            <div>
              <div className="relative flex items-center">
                <Lock size={20} className="pointer-events-none absolute left-4 text-slate-400" />
                <input
                  id="pass"
                  type={show ? 'text' : 'password'}
                  value={pass}
                  onChange={(e) => {
                    setPass(e.target.value)
                    if (err.pass || err.general) setErr({})
                  }}
                  placeholder={isVi ? 'Mật khẩu' : 'Password'}
                  autoComplete="current-password"
                  className={`h-[56px] w-full rounded-xl border pl-12 pr-12 text-[17px] placeholder:text-slate-400 transition-all outline-none ${
                    isDark
                      ? `bg-[#061630]/80 text-white ${err.pass ? 'border-rose-400/80 focus:border-rose-400' : 'border-yellow-400/35 focus:border-yellow-300 focus:shadow-[0_0_16px_rgba(0,200,255,0.42)] hover:border-yellow-400/60'}`
                      : `bg-white/90 text-slate-800 ${err.pass ? 'border-red-400 focus:border-red-500' : 'border-slate-200 focus:border-[#8f6a1f] focus:ring-2 focus:ring-[#8f6a1f]/15'}`
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShow(!show)}
                  aria-label={show ? (isVi ? 'Ẩn mật khẩu' : 'Hide password') : (isVi ? 'Hiện mật khẩu' : 'Show password')}
                  className={`absolute right-3.5 p-1 transition-colors cursor-pointer ${isDark ? 'text-slate-400 hover:text-yellow-300' : 'text-slate-400 hover:text-slate-600'}`}
                >
                  {show ? <Eye size={19} /> : <EyeOff size={19} />}
                </button>
              </div>
              {err.pass && <p className="mt-1.5 pl-1 text-[13px] text-rose-500">{err.pass}</p>}
            </div>

            {/* Lỗi chung */}
            {err.general && (
              <div className={`rounded-lg px-3.5 py-2.5 text-xs sm:text-sm border ${
                isDark ? 'bg-rose-500/15 text-rose-300 border-rose-400/40' : 'bg-red-50 text-red-600 border-red-200'
              }`}>
                {err.general}
              </div>
            )}

            {/* Ghi nhớ đăng nhập */}
            <div className="pt-0.5">
              <label className={`inline-flex items-center gap-2.5 text-[16px] cursor-pointer select-none ${isDark ? 'text-slate-200' : 'text-slate-600'}`}>
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                  className="h-4 w-4 rounded border-yellow-400/50 accent-[#e0b44c] cursor-pointer"
                />
                <span>{isVi ? 'Ghi nhớ đăng nhập' : 'Remember me'}</span>
              </label>
            </div>

            {/* Nút Đăng nhập */}
            <button
              type="submit"
              disabled={busy}
              className={`mt-1 flex h-[56px] w-full items-center justify-center gap-2.5 rounded-xl text-[17px] font-semibold transition-all active:translate-y-0 active:scale-[0.99] cursor-pointer disabled:opacity-70 disabled:cursor-not-allowed ${
                isDark
                  ? 'border border-yellow-300/75 bg-gradient-to-r from-[#00dcff] via-[#0099ee] to-[#0066cc] text-[#04142c] shadow-[inset_0_1px_0_rgba(255,255,255,0.45),0_0_22px_rgba(0,200,255,0.55)] hover:-translate-y-0.5 hover:brightness-110 hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.55),0_0_32px_rgba(0,220,255,0.8)]'
                  : isLightHud
                  ? 'border border-yellow-400/60 bg-gradient-to-r from-[#e0b44c] to-[#8f6a1f] text-white shadow-[0_6px_20px_rgba(0,140,230,0.32)] hover:-translate-y-0.5 hover:brightness-105'
                  : 'bg-[#8f6a1f] text-white shadow-md shadow-[#8f6a1f]/25 hover:bg-[#77581a]'
              }`}
            >
              <LogIn size={19} />
              <span>{busy ? (isVi ? 'Đang xác thực...' : 'Signing in...') : (isVi ? 'Đăng nhập' : 'Sign in')}</span>
            </button>

            {/* Phân cách Hoặc */}
            <div className="my-2.5 flex items-center gap-3">
              <div className={`h-px flex-1 ${isDark ? 'bg-yellow-400/25' : 'bg-slate-200'}`} />
              <span className="text-sm text-slate-400 font-normal">{isVi ? 'Hoặc' : 'Or'}</span>
              <div className={`h-px flex-1 ${isDark ? 'bg-yellow-400/25' : 'bg-slate-200'}`} />
            </div>

            {/* Nút Trợ giúp */}
            <button
              type="button"
              onClick={() => setShowHelp(true)}
              className={`mx-auto flex items-center justify-center gap-2 text-[16px] transition-colors cursor-pointer py-1 ${
                isDark ? 'text-slate-300 hover:text-[#f3d27a]' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <HelpCircle size={17} className="text-slate-400" />
              <span>{isVi ? 'Trợ giúp' : 'Help'}</span>
            </button>
          </form>
        </div>
      </div>

      {/* Modal Trợ giúp */}
      {showHelp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className={`w-full max-w-sm rounded-2xl border p-6 ${
            isDark
              ? 'border-yellow-400/45 bg-[#06142e]/95 backdrop-blur-xl shadow-[inset_0_1px_0_rgba(165,243,252,0.25),0_0_32px_rgba(224,180,76,0.38)]'
              : 'border-slate-200 bg-white shadow-xl'
          }`}>
            <div className="flex items-start justify-between">
              <div className={`flex items-center gap-2 font-semibold text-base ${isDark ? 'text-[#f3d27a]' : 'text-[#8f6a1f]'}`}>
                <HelpCircle size={20} />
                <span>{isVi ? 'Hỗ trợ đăng nhập' : 'Sign-in Support'}</span>
              </div>
              <button
                type="button"
                onClick={() => setShowHelp(false)}
                className="text-slate-400 hover:text-slate-600 transition-colors p-1 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <div className={`mt-3 text-sm space-y-2 leading-relaxed ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
              <p>
                {isVi ? (
                  <>Hệ thống <strong className={isDark ? 'text-white' : 'text-slate-900'}>Forensic Investigation</strong> dành riêng cho các điều tra viên và cán bộ được cấp quyền.</>
                ) : (
                  <>The <strong className={isDark ? 'text-white' : 'text-slate-900'}>Forensic Investigation</strong> system is restricted to authorized investigators and personnel.</>
                )}
              </p>
              <p>
                {isVi
                  ? 'Nếu bạn quên mật khẩu hoặc cần tạo tài khoản mới, vui lòng liên hệ quản trị viên hệ thống để được hỗ trợ.'
                  : 'If you forgot your password or need a new account, please contact your system administrator for assistance.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowHelp(false)}
              className="mt-5 w-full rounded-xl border border-yellow-300/70 bg-gradient-to-r from-[#e0b44c] to-[#8f6a1f] py-2.5 text-sm font-semibold text-white shadow-[0_0_18px_rgba(224,180,76,0.45)] hover:brightness-110 transition-all cursor-pointer"
            >
              {isVi ? 'Đã hiểu' : 'Got it'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}