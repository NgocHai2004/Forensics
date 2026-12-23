import { useState, useEffect } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Eye, EyeOff, Lock, User } from 'lucide-react'
import { login } from '../auth'
import { api, ApiError } from '../api'
import { useI18n } from '../i18n'
import LoginScene from './LoginScene'
import './login.css'

const REMEMBER_KEY = 'mf_remember_user'

export default function Login() {
  const navigate = useNavigate()
  const { lang, setLang, accent, setAccent } = useI18n()
  const isVi = lang === 'vi'
  const isOrange = accent === 'orange'

  const [name, setName] = useState('')
  const [pass, setPass] = useState('')
  const [show, setShow] = useState(false)
  const [remember, setRemember] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<{ name?: string; pass?: string; general?: string }>({})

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

  return (
    <div className="lg" data-accent={accent}>
      <LoginScene />
      <div className="lg-prefs">
        <div className="lg-pill" role="group" aria-label={isVi ? 'Màu giao diện' : 'Theme color'}>
          <button type="button" aria-pressed={!isOrange} aria-label={isVi ? 'Xanh dương' : 'Cyan'} onClick={() => setAccent('cyan')}><i style={{ background: '#35e0ff' }} /></button>
          <button type="button" aria-pressed={isOrange} aria-label={isVi ? 'Cam' : 'Orange'} onClick={() => setAccent('orange')}><i style={{ background: '#ffa44f' }} /></button>
        </div>
        <div className="lg-pill" role="group" aria-label={isVi ? 'Ngôn ngữ' : 'Language'}>
          <button type="button" lang="vi" aria-pressed={isVi} onClick={() => setLang('vi')}>Tiếng Việt</button>
          <button type="button" lang="en" aria-pressed={!isVi} onClick={() => setLang('en')}>English</button>
        </div>
      </div>

      <section className="lg-hero">
        <h1>{isVi ? 'Giám định' : 'Forensic'} <span>{isVi ? 'Điều tra số' : 'Investigation'}</span></h1>
        <p>
          {isVi
            ? 'Trích xuất, niêm phong và phân tích chứng cứ điện thoại theo từng hồ sơ vụ án'
            : 'Extract, seal and review phone evidence case by case'}
        </p>
      </section>

      <main className="lg-side">
        <div className="lg-card">
          <span className="lg-mark"><img src="/forensic-logo.png" alt="" /></span>
          <h2>{isVi ? 'Đăng nhập HTGĐ' : 'Sign in to DFIS'}</h2>

          {err.general && <div role="alert" className="lg-alert">{err.general}</div>}

          <form onSubmit={submit} noValidate>
            <div className="lg-field">
              <label htmlFor="lg-name">{isVi ? 'Tên đăng nhập' : 'Username'}</label>
              <div className="lg-input" data-bad={err.name ? '' : undefined}>
                <User size={22} aria-hidden="true" />
                <input
                  id="lg-name"
                  type="text"
                  autoComplete="username"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={isVi ? 'Nhập tên đăng nhập' : 'Enter username'}
                  aria-invalid={!!err.name}
                  aria-describedby={err.name ? 'lg-name-err' : undefined}
                />
              </div>
              {err.name && <p id="lg-name-err" className="lg-err">{err.name}</p>}
            </div>

            <div className="lg-field">
              <label htmlFor="lg-pass">{isVi ? 'Mật khẩu' : 'Password'}</label>
              <div className="lg-input" data-bad={err.pass ? '' : undefined}>
                <Lock size={22} aria-hidden="true" />
                <input
                  id="lg-pass"
                  type={show ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={pass}
                  onChange={(e) => setPass(e.target.value)}
                  placeholder={isVi ? 'Nhập mật khẩu' : 'Enter password'}
                  aria-invalid={!!err.pass}
                  aria-describedby={err.pass ? 'lg-pass-err' : undefined}
                />
                <button
                  type="button"
                  onClick={() => setShow((v) => !v)}
                  aria-label={show ? (isVi ? 'Ẩn mật khẩu' : 'Hide password') : (isVi ? 'Hiện mật khẩu' : 'Show password')}
                >
                  {show ? <EyeOff size={22} /> : <Eye size={22} />}
                </button>
              </div>
              {err.pass && <p id="lg-pass-err" className="lg-err">{err.pass}</p>}
            </div>

            <label className="lg-check">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              <span>{isVi ? 'Ghi nhớ tài khoản' : 'Remember me'}</span>
            </label>

            <button type="submit" disabled={busy} className="lg-submit">
              {busy ? (isVi ? 'Đang đăng nhập…' : 'Signing in…') : (isVi ? 'Đăng nhập' : 'Sign in')}
            </button>
          </form>
        </div>
      </main>
    </div>
  )
}
