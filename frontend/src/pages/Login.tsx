import { useState, useEffect } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Eye, EyeOff, Globe, HelpCircle, Lock, LogIn, MessagesSquare, Palette, ShieldCheck, Smartphone, User, X } from 'lucide-react'
import { login } from '../auth'
import { api, ApiError } from '../api'
import { useI18n } from '../i18n'

const REMEMBER_KEY = 'mf_remember_user'

export default function Login() {
  const navigate = useNavigate()
  const { lang, setLang, accent, setAccent } = useI18n()
  const isVi = lang === 'vi'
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

  // màu mang nghĩa giống các trang trong: thiết bị lục, niêm phong cyan, hồ sơ hổ phách
  const facts: [typeof Smartphone, string, string][] = [
    [Smartphone, '#34d399', isVi ? 'Android, iPhone, thẻ nhớ và USB' : 'Android, iPhone, memory cards and USB'],
    [ShieldCheck, accent === 'orange' ? '#ff6b2b' : '#22d3ee', isVi ? 'Mỗi tệp được niêm phong bằng SHA-256' : 'Every file sealed with SHA-256'],
    [MessagesSquare, '#fbbf24', isVi ? 'Tin nhắn, cuộc gọi, vị trí trong một hồ sơ' : 'Messages, calls and locations in one case file'],
  ]
  const field = (bad?: string) =>
    `h-[58px] w-full rounded-xl border bg-[#fefefe] pl-13 text-xl text-[#0f172a] placeholder:text-[#94a3b8] outline-none transition-[border-color,box-shadow] duration-150 ${
      bad ? 'border-[#dc2626] focus:shadow-[0_0_0_3px_rgb(220_38_38/0.12)]' : 'border-[#cbd5e1] focus:border-accent-text focus:shadow-[0_0_0_3px_var(--color-accent-15)]'
    }`

  return (
    <div className="app-bg-light relative flex min-h-dvh flex-col font-sans text-ink lg:flex-row">
      {/* Màu giao diện & Ngôn ngữ, góc trên phải */}
      <div className="absolute right-6 top-5 z-50 flex items-center gap-3 text-sm text-[#475569]">
        <label className="flex items-center gap-1.5">
          <Palette size={16} className="text-accent-text" />
          <span className="sr-only">{isVi ? 'Màu giao diện' : 'Theme color'}</span>
          <select
            value={accent}
            onChange={(e) => setAccent(e.target.value === 'orange' ? 'orange' : 'cyan')}
            className="h-9 cursor-pointer rounded-lg border border-white/12 bg-card px-2.5 text-sm text-ink outline-none focus:border-accent-text"
          >
            <option value="cyan">{isVi ? 'Xanh dương' : 'Cyan'}</option>
            <option value="orange">{isVi ? 'Cam' : 'Orange'}</option>
          </select>
        </label>
        <label className="flex items-center gap-1.5">
          <Globe size={16} className="text-muted" />
          <span className="sr-only">{isVi ? 'Ngôn ngữ' : 'Language'}</span>
          <select
            value={lang}
            onChange={(e) => setLang(e.target.value)}
            className="h-9 cursor-pointer rounded-lg border border-white/12 bg-card px-2.5 text-sm text-ink outline-none focus:border-accent-text"
          >
            <option value="en">English</option>
            <option value="vi">Tiếng Việt</option>
          </select>
        </label>
      </div>

      {/* Hai cột cùng căn giữa, cùng bề rộng nội dung, ngăn bởi một đường mảnh */}
      <section className="flex w-full items-center justify-center px-6 pb-4 pt-20 sm:px-12 lg:min-h-dvh lg:w-1/2 lg:border-r lg:border-line lg:py-16">
        <div className="w-full max-w-[620px]">
          <div className="flex items-center gap-3">
            <img src="/logo.png" alt="" aria-hidden="true" className="h-16 w-16 shrink-0" />
            <div className="flex flex-col leading-tight">
              <span className="font-display text-2xl font-semibold text-ink">{isVi ? 'HTGĐ' : 'DFIS'}</span>
              <span className="text-lg text-ink-2">
                {isVi ? 'Hệ thống Giám định & Điều tra Dữ liệu số' : 'Digital Forensics Investigation System'}
              </span>
            </div>
          </div>

          <h1 className="mt-10 font-display text-6xl lg:text-7xl font-medium leading-[1.06] tracking-[-0.02em] text-ink">
            <span className="block">{isVi ? 'Giám định' : 'Forensic'}</span>
            <span className="block text-accent-text">{isVi ? 'Điều tra số' : 'Investigation'}</span>
          </h1>

          <p className="mt-6 text-2xl leading-9 text-ink-2">
            {isVi
              ? 'Trích xuất, niêm phong và đọc chứng cứ từ điện thoại theo từng vụ án'
              : 'Extract, seal and review phone evidence case by case'}
          </p>

          <ul className="mt-10 flex flex-col gap-5">
            {facts.map(([Ic, hue, label]) => (
              <li key={label} className="flex items-center gap-4 text-xl text-ink">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl" style={{ backgroundColor: hue + '1f', color: hue }}>
                  <Ic size={24} strokeWidth={1.75} />
                </span>
                <span>{label}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="login-light flex flex-1 items-center justify-center px-6 pb-16 pt-8 sm:px-12 lg:py-16">
        <div className="w-full max-w-[560px] rounded-2xl border border-[#e2e8f0] bg-[#fefefe] p-10 shadow-[0_8px_24px_rgb(15_23_42/0.08)] sm:p-14">
          <h2 className="font-display text-4xl font-medium text-[#0f172a]">{isVi ? 'Đăng nhập' : 'Sign in'}</h2>
          <p className="mt-2 text-lg text-[#475569]">
            {isVi ? 'Dành cho điều tra viên được cấp quyền' : 'For authorized investigators'}
          </p>

          <form onSubmit={submit} noValidate className="mt-8 flex flex-col gap-5">
            <div>
              <label htmlFor="name" className="mb-2 block text-lg font-medium text-[#0f172a]">{isVi ? 'Tên đăng nhập' : 'Username'}</label>
              <div className="relative flex items-center">
                <User size={22} strokeWidth={1.5} className="pointer-events-none absolute left-4 text-[#64748b]" />
                <input
                  id="name"
                  type="text"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value)
                    if (err.name || err.general) setErr({})
                  }}
                  autoComplete="username"
                  className={`${field(err.name)} pr-4`}
                />
              </div>
              {err.name && <p className="mt-1.5 text-sm text-[#dc2626]">{err.name}</p>}
            </div>

            <div>
              <label htmlFor="pass" className="mb-2 block text-lg font-medium text-[#0f172a]">{isVi ? 'Mật khẩu' : 'Password'}</label>
              <div className="relative flex items-center">
                <Lock size={22} strokeWidth={1.5} className="pointer-events-none absolute left-4 text-[#64748b]" />
                <input
                  id="pass"
                  type={show ? 'text' : 'password'}
                  value={pass}
                  onChange={(e) => {
                    setPass(e.target.value)
                    if (err.pass || err.general) setErr({})
                  }}
                  autoComplete="current-password"
                  className={`${field(err.pass)} pr-12`}
                />
                <button
                  type="button"
                  onClick={() => setShow(!show)}
                  aria-label={show ? (isVi ? 'Ẩn mật khẩu' : 'Hide password') : (isVi ? 'Hiện mật khẩu' : 'Show password')}
                  className="absolute right-3 cursor-pointer rounded p-1 text-[#64748b] transition-colors hover:text-[#0f172a]"
                >
                  {show ? <Eye size={18} strokeWidth={1.5} /> : <EyeOff size={18} strokeWidth={1.5} />}
                </button>
              </div>
              {err.pass && <p className="mt-1.5 text-sm text-[#dc2626]">{err.pass}</p>}
            </div>

            {err.general && (
              <div className="rounded-lg border border-[#dc2626]/25 bg-[#dc2626]/5 px-4 py-3 text-sm text-[#dc2626]">{err.general}</div>
            )}

            <label className="inline-flex cursor-pointer select-none items-center gap-2.5 text-lg text-[#475569]">
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
                className="h-4 w-4 cursor-pointer rounded accent-primary"
              />
              <span>{isVi ? 'Ghi nhớ đăng nhập' : 'Remember me'}</span>
            </label>

            <button
              type="submit"
              disabled={busy}
              className="mt-2 flex h-[58px] w-full cursor-pointer items-center justify-center gap-2.5 rounded-xl bg-primary text-xl font-medium text-white transition-[background-color,transform] duration-150 hover:bg-primary-hover active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-70"
            >
              <LogIn size={22} strokeWidth={1.5} />
              <span>{busy ? (isVi ? 'Đang xác thực' : 'Signing in') : (isVi ? 'Đăng nhập' : 'Sign in')}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowHelp(true)}
              className="mx-auto mt-2 flex cursor-pointer items-center gap-2 py-1 text-lg text-[#475569] transition-colors hover:text-[#0f172a]"
            >
              <HelpCircle size={16} strokeWidth={1.5} />
              <span>{isVi ? 'Trợ giúp' : 'Help'}</span>
            </button>
          </form>
        </div>
      </section>

      {showHelp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-line bg-card p-6 text-ink shadow-[0_8px_24px_rgb(0_0_0/0.35)]">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-2 text-base font-medium">
                <HelpCircle size={18} strokeWidth={1.5} className="text-muted" />
                <span>{isVi ? 'Hỗ trợ đăng nhập' : 'Sign-in support'}</span>
              </div>
              <button
                type="button"
                onClick={() => setShowHelp(false)}
                aria-label={isVi ? 'Đóng' : 'Close'}
                className="cursor-pointer rounded p-1 text-muted transition-colors hover:text-ink"
              >
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>
            <div className="mt-3 space-y-2 text-sm leading-relaxed text-ink-2">
              <p>
                {isVi
                  ? 'Hệ thống Forensic Investigation chỉ dành cho điều tra viên và cán bộ được cấp quyền.'
                  : 'Forensic Investigation is restricted to authorized investigators and personnel.'}
              </p>
              <p>
                {isVi
                  ? 'Quên mật khẩu hoặc cần tài khoản mới, liên hệ quản trị viên hệ thống.'
                  : 'For a forgotten password or a new account, contact your system administrator.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowHelp(false)}
              className="mt-5 h-10 w-full cursor-pointer rounded-lg bg-primary text-sm font-medium text-white transition-colors hover:bg-primary-hover"
            >
              {isVi ? 'Đã hiểu' : 'Got it'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
