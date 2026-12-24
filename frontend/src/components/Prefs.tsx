import { useI18n } from '../i18n'

const BOX = 'flex items-center gap-0.5 rounded-full bg-white/10 p-0.5'
const cls = (on: boolean) => `flex h-6 min-w-6 cursor-pointer items-center justify-center rounded-full px-1.5 text-xs font-semibold text-white ${on ? 'bg-white/25' : 'opacity-70 hover:opacity-100'}`

// Chọn màu + ngôn ngữ trên thanh đầu (cùng lựa chọn với trang đăng nhập)
export default function Prefs() {
  const { lang, setLang, accent, setAccent } = useI18n()
  const vi = lang === 'vi'
  return (
    <>
      <div className={BOX} role="group" aria-label={vi ? 'Màu giao diện' : 'Theme color'}>
        {([['cyan', '#35e0ff', vi ? 'Xanh dương' : 'Cyan'], ['orange', '#ff9d42', vi ? 'Cam' : 'Orange']] as const).map(([a, hex, label]) => (
          <button key={a} type="button" className={cls(accent === a)} aria-pressed={accent === a} aria-label={label} title={label} onClick={() => setAccent(a)}>
            <i className="h-2.5 w-2.5 rounded-full" style={{ background: hex }} />
          </button>
        ))}
      </div>
      <div className={BOX} role="group" aria-label={vi ? 'Ngôn ngữ' : 'Language'}>
        {([['vi', 'VI', 'Tiếng Việt'], ['en', 'EN', 'English']] as const).map(([l, short, label]) => (
          <button key={l} type="button" className={cls(lang === l)} aria-pressed={lang === l} aria-label={label} title={label} onClick={() => setLang(l)}>{short}</button>
        ))}
      </div>
    </>
  )
}
