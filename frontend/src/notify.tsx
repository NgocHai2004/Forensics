import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Bell, CheckCircle2, Trash2, Check, AlertTriangle, Loader2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { trAcqMsg, useI18n } from './i18n'
import { api } from './api'
import type { AuditEntry } from './api'
import { getUser } from './auth'

export interface NotifItem {
  id: number
  msg: string
  time: string
  read: boolean
  err?: boolean
}

interface NotifyCtx {
  items: NotifItem[]
  unread: number
  notify: (msg: string, err?: boolean) => void
  markAllRead: () => void
  clearAll: () => void
  busy: Busy
}

/** Việc đang chạy trên máy chủ: số máy đang thu/trích xuất, số máy đang đồng bộ CDS, vụ án đầu tiên có việc. */
interface Busy { acq: number; sync: number; case: string }
const IDLE: Busy = { acq: 0, sync: 0, case: '' }

const Ctx = createContext<NotifyCtx>({
  items: [],
  unread: 0,
  notify: () => {},
  markAllRead: () => {},
  clearAll: () => {},
  busy: IDLE,
})

const STORAGE_KEY = 'mf_notifs'
const SEEN_KEY = 'mf_notif_seen' // id audit_log lớn nhất đã báo (dùng chung các tab)

/** audit_log -> câu thông báo; null = sự kiện không cần báo. */
export function auditMsg(r: AuditEntry, L: (vi: string, en: string) => string): { msg: string; err: boolean } | null {
  const t = r.target ?? ''
  const dev = t.includes('/') ? t.slice(t.indexOf('/') + 1) : t
  const d = r.detail ?? ''
  switch (r.action) {
    case 'acq.done': return { msg: L(`Hoàn tất trích xuất "${dev}"`, `Extraction completed "${dev}"`), err: false }
    case 'acq.partial': return { msg: L(`Thu dở "${dev}" — đã lập chỉ mục phần đã kéo`, `Partial acquisition "${dev}" — indexed what was pulled`), err: true }
    case 'acq.error': return { msg: L(`Lỗi thu thập "${dev}": ${d}`, `Acquisition failed "${dev}": ${trAcqMsg(d, 'en')}`), err: true }
    case 'sync.error': return { msg: L(`Lỗi đồng bộ CDS "${dev}": ${d}`, `CDS sync failed "${dev}": ${trAcqMsg(d, 'en')}`), err: true }
    case 'sync.skip': return d.includes('bỏ qua đồng bộ trùng')
      ? { msg: L(`Thiết bị "${dev}" đã có trên CDS trong cùng vụ án — đã bỏ qua`, `Device "${dev}" already exists in the same CDS case — skipped`), err: false }
      : { msg: L(`"${dev}" có ${d} chưa tự đồng bộ — vào vụ án bấm Đồng bộ`, `"${dev}" has ${d} not auto-synced — open the case and press Sync`), err: false }
    case 'sync.all_done': return { msg: L(`Đã đẩy hết dữ liệu thiết bị mới thu thập sang CDS (${d || '1 thiết bị'})`, `Pushed all newly acquired device data to CDS (${(d || '1').replace('thiết bị', 'devices')})`), err: false }
    case 'sync.send': {
      const m = /(\d+)\/(\d+) tệp, lỗi (\d+)/.exec(d)
      const failed = m ? Number(m[3]) : 0
      return failed
        ? { msg: L(`Đồng bộ CDS "${dev}" xong nhưng lỗi ${failed} tệp`, `CDS sync "${dev}" finished with ${failed} failed files`), err: true }
        : { msg: L(`Đã đồng bộ CDS "${dev}"${m ? ` · ${m[1]}/${m[2]} tệp` : ''}`, `Synced to CDS "${dev}"${m ? ` · ${m[1]}/${m[2]} files` : ''}`), err: false }
    }
    default: return null
  }
}


function trNotif(msg: string, lang: string): string {
  if (lang === 'vi') {
    return msg
      .replace(/^Plugged in "(.+)" — open device cards to acquire$/, 'Đã cắm "$1" — mở thẻ thiết bị để thu thập')
      .replace(/^Unplugged "(.+)"$/, 'Đã rút "$1"')
      .replace(/^Extraction completed "(.+)"$/, 'Hoàn tất trích xuất "$1"')
      .replace(/^Partial acquisition "(.+)" — indexed what was pulled$/, 'Thu dở "$1" — đã lập chỉ mục phần đã kéo')
      .replace(/^Acquisition failed "(.+)": (.+)$/, 'Lỗi thu thập "$1": $2')
      .replace(/^CDS sync failed "(.+)": (.+)$/, 'Lỗi đồng bộ CDS "$1": $2')
      .replace(/^Synced to CDS "(.+)"$/, 'Đã đồng bộ CDS "$1"')
  }
  return msg
    .replace(/^Đã cắm "(.+)" — mở thẻ thiết bị để thu thập$/, 'Plugged in "$1" — open device cards to acquire')
    .replace(/^Đã rút "(.+)"$/, 'Unplugged "$1"')
    .replace(/^Hoàn tất trích xuất "(.+)"$/, 'Extraction completed "$1"')
    .replace(/^Thu dở "(.+)" — đã lập chỉ mục phần đã kéo$/, 'Partial acquisition "$1" — indexed what was pulled')
    .replace(/^Lỗi thu thập "(.+)": (.+)$/, 'Acquisition failed "$1": $2')
    .replace(/^Lỗi đồng bộ CDS "(.+)": (.+)$/, 'CDS sync failed "$1": $2')
    .replace(/^Đã đồng bộ CDS "(.+)"$/, 'Synced to CDS "$1"')
}

function fmtNow() {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} ${p(d.getDate())}/${p(d.getMonth() + 1)}`
}

export function NotificationProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<NotifItem[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      return raw ? JSON.parse(raw) : []
    } catch {
      return []
    }
  })
  const [toast, setToast] = useState<{ msg: string; err: boolean } | null>(null)
  const [busy, setBusy] = useState<Busy>(IDLE)
  const { lang } = useI18n()
  const langRef = useRef(lang)
  langRef.current = lang
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, 50)))
    } catch {
      // ignore storage quota
    }
  }, [items])

  const notify = useCallback((msg: string, err = false) => {
    if (!msg) return
    setItems(prev => [{ id: Date.now() + Math.random(), msg, time: fmtNow(), read: false, err }, ...prev].slice(0, 50))
    setToast({ msg, err })
    if (timerRef.current) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => setToast(null), 4000)
  }, [])

  const markAllRead = useCallback(() => {
    setItems(prev => prev.map(x => (x.read ? x : { ...x, read: true })))
  }, [])

  const clearAll = useCallback(() => {
    setItems([])
  }, [])

  // Hỏi máy chủ mỗi 5 s (ở mọi trang): sự kiện mới trong audit_log -> chuông; việc đang chạy -> chip cạnh chuông
  useEffect(() => {
    let busyTick = false
    let plugged: Map<string, string> | null = null // serial -> tên; null = lượt đầu (chỉ ghi nhận, không báo)
    const tick = async () => {
      if (busyTick || document.hidden || !getUser()) return
      busyTick = true
      try {
        const [au, ds, ss, us] = await Promise.all([api.audit(30), api.deviceStatus(), api.syncState(), api.usb()])
        const maxId = au[0]?.id ?? 0
        let seen = NaN
        try { seen = Number(localStorage.getItem(SEEN_KEY) ?? NaN) } catch { /* bộ nhớ trình duyệt bị chặn */ }
        if (!Number.isFinite(seen)) seen = maxId // lần đầu mở: không dội lại lịch sử cũ
        const L = (vi: string, en: string) => (langRef.current === 'vi' ? vi : en)
        for (const r of au.filter(x => x.id > seen).reverse()) {
          const m = auditMsg(r, L)
          if (m) notify(m.msg, m.err)
        }
        if (maxId !== seen) try { localStorage.setItem(SEEN_KEY, String(maxId)) } catch { /* bỏ qua */ }
        // cắm / rút điện thoại, ổ, thẻ nhớ
        const now = new Map(us.items.filter(u => u.type === 'phone' || u.type === 'hdd').map(u => [u.serial ?? u.name, u.name]))
        if (plugged) {
          for (const [k, n] of now) if (!plugged.has(k)) notify(L(`Đã cắm "${n}" — mở thẻ thiết bị để thu thập`, `Plugged in "${n}" — open device cards to acquire`))
          for (const [k, n] of plugged) if (!now.has(k)) notify(L(`Đã rút "${n}"`, `Unplugged "${n}"`))
        }
        plugged = now
        const run = ds.items.filter(s => s.running)
        const snd = ss.items.filter(s => s.state === 'sending')
        setBusy({ acq: run.length, sync: snd.length, case: run[0]?.case ?? snd[0]?.case_name ?? '' })
      } catch {
        // máy chủ khởi động lại / chuyển trang huỷ request: lượt sau thử lại
      } finally {
        busyTick = false
      }
    }
    tick()
    const t = window.setInterval(tick, 5000)
    return () => window.clearInterval(t)
  }, [notify])

  const unread = items.filter(x => !x.read).length

  return (
    <Ctx.Provider value={{ items, unread, notify, markAllRead, clearAll, busy }}>
      {children}
      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-[80] flex max-w-md items-center gap-2 rounded-xl border border-[#0284c7]/50 bg-[#040d21]/95 px-4 py-2.5 text-sm font-medium text-white backdrop-blur-md"
        >
          {toast.err
            ? <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
            : <CheckCircle2 className="h-4 w-4 shrink-0 text-[#0284c7]" aria-hidden="true" />}
          <span className="truncate">{trNotif(toast.msg, lang)}</span>
        </div>
      )}
    </Ctx.Provider>
  )
}

export function useNotify() {
  return useContext(Ctx)
}

export function NotificationBell() {
  const { items, unread, markAllRead, clearAll, busy } = useNotify()
  const { lang } = useI18n()
  const isVi = lang === 'vi'
  const L = (vi: string, en: string) => (isVi ? vi : en)
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDoc = (e: globalThis.MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [open])

  return (
    <div ref={wrapRef} className="relative shrink-0 flex items-center gap-1.5">
      {busy.acq + busy.sync > 0 && (
        <Link
          to={busy.case ? `/cases/${encodeURIComponent(busy.case)}/subjects` : '/'}
          role="status"
          title={L('Việc đang chạy trên máy chủ — bấm để xem thẻ thiết bị', 'Jobs running on the server — click to open device cards')}
          className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-2 py-1 text-xs font-semibold text-amber-500 hover:bg-amber-500/25"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          {[busy.acq ? L(`Đang trích xuất ${busy.acq}`, `Extracting ${busy.acq}`) : '', busy.sync ? L(`Đang đồng bộ ${busy.sync}`, `Syncing ${busy.sync}`) : ''].filter(Boolean).join(' · ')}
        </Link>
      )}
      <button
        type="button"
        onClick={() => {
          const next = !open
          setOpen(next)
          if (next && unread > 0) markAllRead()
        }}
        title={L('Thông báo hệ thống', 'System Notifications')}
        aria-label={L('Thông báo hệ thống', 'System Notifications')}
        className="relative inline-flex items-center justify-center rounded bg-slate-100 hover:bg-slate-200 text-[#111827] px-2 py-1.5 text-xs transition-colors cursor-pointer"
      >
        <Bell className="h-3.5 w-3.5" aria-hidden="true" />
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#0284c7] px-1 text-xs font-semibold leading-none text-white shadow">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 top-full z-[90] mt-2 w-80 overflow-hidden rounded-xl border border-[#0284c7]/35 bg-[#071a3b] text-white shadow-[0_12px_36px_rgba(0,0,0,0.55)] backdrop-blur-md">
          <div className="flex items-center justify-between border-b border-white/10 px-3.5 py-2.5">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-[#0284c7]">
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
              {L('Thông báo', 'Notifications')} ({items.length})
            </span>
            <div className="flex items-center gap-1.5">
              {items.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={markAllRead}
                    title={L('Đánh dấu đã đọc', 'Mark all read')}
                    className="rounded p-1 text-white/70 hover:bg-white/10 hover:text-white cursor-pointer"
                  >
                    <Check className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={clearAll}
                    title={L('Xoá tất cả', 'Clear all')}
                    className="rounded p-1 text-white/70 hover:bg-white/10 hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
            </div>
          </div>
          <div className="max-h-72 overflow-y-auto divide-y divide-white/10">
            {!items.length ? (
              <p className="px-4 py-6 text-center text-xs text-white/60">
                {L('Chưa có thông báo nào.', 'No notifications yet.')}
              </p>
            ) : (
              items.map(it => (
                <div key={it.id} className="flex items-start gap-2.5 px-3.5 py-2.5 text-xs hover:bg-white/5">
                  {it.err
                    ? <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" aria-hidden="true" />
                    : <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0284c7]" aria-hidden="true" />}
                  <div className="min-w-0 flex-1">
                    <p className="text-white/95 leading-snug break-words">{trNotif(it.msg, lang)}</p>
                    <p className="mt-0.5 font-mono text-xs text-white/50">{it.time}</p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}
