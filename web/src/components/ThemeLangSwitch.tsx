import { Globe, Monitor, Moon, Sun } from 'lucide-react'
import { useI18n } from '../i18n'
import type { Theme } from '../i18n'

// Bộ chọn Giao diện + Ngôn ngữ cho header nền navy (Devices, CaseDetail). Login có bản riêng.
const SEL = 'rounded bg-white/10 hover:bg-white/20 text-white pl-6 pr-1.5 py-1 text-xs font-medium transition-colors cursor-pointer outline-none appearance-none [&>option]:bg-[#0a1f44] [&>option]:text-white'

export default function ThemeLangSwitch() {
  const { lang, setLang, theme, setTheme } = useI18n()
  const vi = lang === 'vi'
  const ThemeIcon = theme === 'dark' ? Moon : theme === 'light' ? Sun : Monitor
  return (
    <>
      <label className="relative inline-flex items-center">
        <ThemeIcon size={13} className="pointer-events-none absolute left-1.5 text-[#00b8ff]" aria-hidden="true" />
        <select value={theme} onChange={e => setTheme(e.target.value as Theme)} aria-label={vi ? 'Giao diện' : 'Theme'} title={vi ? 'Giao diện' : 'Theme'} className={SEL}>
          <option value="dark">{vi ? 'Tối' : 'Dark'}</option>
          <option value="light">{vi ? 'Sáng' : 'Light'}</option>
          <option value="normal">{vi ? 'Thường' : 'Normal'}</option>
        </select>
      </label>
      <label className="relative inline-flex items-center">
        <Globe size={13} className="pointer-events-none absolute left-1.5 text-[#00b8ff]" aria-hidden="true" />
        <select value={lang} onChange={e => setLang(e.target.value)} aria-label={vi ? 'Ngôn ngữ' : 'Language'} title={vi ? 'Ngôn ngữ' : 'Language'} className={SEL}>
          <option value="en">EN</option>
          <option value="vi">VI</option>
        </select>
      </label>
    </>
  )
}
