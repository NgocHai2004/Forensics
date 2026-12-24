import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Paperclip, PhoneIncoming, PhoneMissed, PhoneOutgoing, Search, X } from 'lucide-react'
import { apiText, eventText } from '../apiText'
import { fetchRecords } from '../fetchSignals'
import { fmtDate, fmtHour, parseTs } from '../time'
import type { DayRange, DeviceRecord, RecordMetric, Tr } from '../types'
import type { DeviceView } from './types'
import './records.css'

const STEP = 200   // số bản ghi vẽ mỗi lần; bấm nút để xem thêm phần cũ hơn
const ALL = null   // không dùng chuỗi: cuộc gọi giấu số có thread là chuỗi rỗng

/** Bỏ dấu và chữ hoa, để gõ "tien" vẫn tìm ra "Tiền". */
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase()
/** "090 000" phải tìm ra "0900000001"; chỉ bỏ dấu cách khi người dùng gõ toàn số. */
const digits = (s: string) => (/^[\d\s+().-]+$/.test(s) ? s.replace(/[^\d]/g, '').replace(/^84|^0/, '') : '')

interface Thread { id: string; title: string; number: string; rows: DeviceRecord[] }

/** Đọc nội dung tin nhắn hoặc danh sách cuộc gọi của một máy, trong khoảng ngày đang xem. */
export function RecordsViewer({ caseName, view, metric, label, range, start, onClose, L, lang }: {
  start?: string   // mở sẵn cuộc trò chuyện của người này
  caseName: string; view: DeviceView; metric: RecordMetric; label: string; range: DayRange; onClose: () => void; L: Tr; lang: string
}) {
  const box = useRef<HTMLDialogElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const latest = useRef(onClose)
  useEffect(() => { latest.current = onClose })
  const [data, setData] = useState<{ total: number; records: DeviceRecord[] } | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [typed, setTyped] = useState('')
  const [picked, setPicked] = useState<string | null>(start ?? ALL)
  const [count, setCount] = useState(STEP)
  const query = useDeferredValue(typed.trim())

  useLayoutEffect(() => {
    const d = box.current
    d?.showModal()
    return () => d?.close()
  }, [])
  // Bắt ở window trước mọi nơi khác: Escape chỉ đóng khung này, biểu đồ bên dưới không nhận phím
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault(); e.stopPropagation(); latest.current()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [])
  useEffect(() => {
    const ctl = new AbortController()
    setData(null); setError('')
    fetchRecords(caseName, view.device, metric, ctl.signal).then(setData).catch(e => { if (!ctl.signal.aborted) setError((e as Error).message || 'Error') })
    return () => ctl.abort()
  }, [caseName, view.device, metric, attempt])

  const unknown = L('Không rõ số', 'Unknown number')
  const inRange = useMemo(() => (data?.records ?? []).filter(r => {
    const day = r.ts.slice(0, 10)
    return (!range.from || day >= range.from) && (!range.to || day <= range.to)
  }), [data, range])
  // Chỉ bỏ dấu một lần cho mỗi bản ghi, không làm lại ở mỗi phím gõ
  const indexed = useMemo(() => inRange.map(r => ({ r, nums: `${r.number.replace(/\D/g, '')}|${(r.sender ?? '').replace(/\D/g, '')}`, text: fold(`${r.name}\n${r.number}\n${r.sender ?? ''}\n${r.body ?? ''}`) })), [inRange])
  const found = useMemo(() => {
    const q = fold(query), d = digits(query)
    return q ? indexed.filter(x => x.text.includes(q) || (d.length > 1 && x.nums.includes(d))).map(x => x.r) : inRange
  }, [indexed, inRange, query])
  const threads = useMemo(() => {
    const m = new Map<string, Thread>()
    for (const r of found) {
      const t = m.get(r.thread) ?? { id: r.thread, title: '', number: r.number, rows: [] }
      t.title = r.name || t.title
      t.rows.push(r)
      m.set(r.thread, t)
    }
    return [...m.values()].sort((a, b) => b.rows.at(-1)!.ts.localeCompare(a.rows.at(-1)!.ts))
  }, [found])
  const nameOf = (t: { title: string; number: string }) => t.title || t.number || (metric === 'sms' && !t.number ? L('Nhóm không tên', 'Unnamed group') : unknown)

  const thread = picked === ALL ? undefined : threads.find(t => t.id === picked)
  const rows = thread ? thread.rows : found
  const shown = rows.slice(-count)
  const choose = (id: string | null) => { setPicked(id); setCount(STEP) }

  // Mở ở tin mới nhất; bấm xem phần cũ hơn thì giữ nguyên dòng đang đọc
  const before = useRef<number | null>(null)
  useLayoutEffect(() => {
    const el = list.current
    if (!el) return
    el.scrollTop = before.current === null ? el.scrollHeight : el.scrollHeight - before.current
    before.current = null
  }, [data, thread?.id, query, count, range])
  const older = () => { const el = list.current; before.current = el ? el.scrollHeight - el.scrollTop : null; setCount(count + STEP) }

  const n = (v: number) => v.toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US')
  const date = (ts: string) => { const t = parseTs(ts); return t === null ? ts : fmtDate(t) }
  const hour = (ts: string) => { const t = parseTs(ts); return t === null ? '' : fmtHour(t) }
  const things = (v: number) => (metric === 'sms' ? L(`${n(v)} tin nhắn`, `${n(v)} ${v === 1 ? 'message' : 'messages'}`) : L(`${n(v)} cuộc gọi`, `${n(v)} ${v === 1 ? 'call' : 'calls'}`))
  const length = (s: number) => {
    const m = Math.floor(s / 60), r = s % 60
    return m >= 60 ? L(`${Math.floor(m / 60)} giờ ${m % 60} phút`, `${Math.floor(m / 60)} h ${m % 60} min`) : m ? L(`${m} phút ${r} giây`, `${m} min ${r} s`) : L(`${r} giây`, `${r} s`)
  }
  const bodyOf = (r: DeviceRecord) => r.body || (r.attachment ? L('Tệp đính kèm', 'Attachment') : L('Tin không có chữ', 'Message without text'))
  const period = range.from || range.to ? `${range.from ? date(range.from) : '…'} – ${range.to ? date(range.to) : '…'}` : L('Toàn bộ thời gian', 'All dates')
  const cut = data && data.total > data.records.length

  const item = (id: string | null, title: string, sub: string, last: DeviceRecord | undefined, total: number) => (
    <li key={id === ALL ? 'all' : `t:${id}`}>
      <button type="button" aria-pressed={(thread?.id ?? ALL) === id} onClick={() => choose(id)}>
        <b className={id === ALL ? undefined : 'sensitive'} title={title}>{title}</b><span>{n(total)}</span>
        <small className={id === ALL ? undefined : 'sensitive'}>{sub}</small>{last && <time>{date(last.ts)}</time>}
      </button>
    </li>
  )

  return createPortal(
    <dialog ref={box} className="rv" aria-modal="true" aria-label={`${label}, ${view.name}`} style={{ '--c': view.color } as CSSProperties}
      onCancel={e => { if (e.target !== e.currentTarget) return; e.preventDefault(); onClose() }}>
      <header>
        <i className="rv-mark" aria-hidden="true">{view.letter}</i>
        <h2><b>{view.name}</b><span>{label}</span><small>{period}</small></h2>
        <label className="rv-find"><Search size={15} aria-hidden="true" />
          <input type="search" value={typed} autoFocus onChange={e => { setTyped(e.target.value); setCount(STEP) }}
            placeholder={metric === 'sms' ? L('Tìm nội dung, tên hoặc số', 'Search text, name or number') : L('Tìm tên hoặc số', 'Search name or number')}
            aria-label={L('Tìm kiếm', 'Search')} /></label>
        <button type="button" className="rv-close" onClick={onClose} aria-label={L('Đóng', 'Close')} title={L('Đóng (Esc)', 'Close (Esc)')}><X size={20} aria-hidden="true" /></button>
      </header>
      {!data ? (
        <div className="rv-wait" role={error ? 'alert' : 'status'}>
          <p>{error ? L('Không mở được danh sách này', 'This list could not be opened') : L('Đang mở…', 'Opening…')}</p>
          {error && <><small>{apiText(error, L)}</small><button type="button" onClick={() => setAttempt(attempt + 1)}>{L('Thử lại', 'Try again')}</button></>}
        </div>
      ) : (
        <div className="rv-main">
          <nav aria-label={L('Người liên hệ', 'Contacts')}>
            <ul>
              {item(ALL, L('Tất cả', 'All'), L(`${n(threads.length)} ${metric === 'sms' ? 'người hoặc nhóm' : 'người'}`, `${n(threads.length)} ${threads.length === 1 ? 'contact' : 'contacts'}`), undefined, found.length)}
              {threads.map(t => {
                const last = t.rows.at(-1)!
                return item(t.id, nameOf(t), metric === 'sms' ? bodyOf(last) : t.title ? t.number : eventText('call', last.kind, L), last, t.rows.length)
              })}
            </ul>
          </nav>
          <section aria-label={thread ? nameOf(thread) : L('Tất cả', 'All')}>
            <h3><b className={thread ? 'sensitive' : undefined}>{thread ? nameOf(thread) : L('Tất cả', 'All')}</b>
              {thread?.title && thread.number && <span className="sensitive">{thread.number}</span>}<span role="status">{things(rows.length)}</span>
              {cut && <span className="rv-cut">{L(`Chỉ có ${n(data.records.length)} bản ghi mới nhất trong ${n(data.total)}`, `Only the latest ${n(data.records.length)} of ${n(data.total)}`)}</span>}</h3>
            <div className="rv-list" ref={list} tabIndex={0} aria-label={label}>
              {shown.length < rows.length && <button type="button" className="rv-older" onClick={older}>{L(`Xem phần cũ hơn (còn ${n(rows.length - shown.length)})`, `Show older (${n(rows.length - shown.length)} left)`)}</button>}
              {!rows.length && <p className="rv-note">{query ? L('Không tìm thấy', 'Nothing found') : L('Không có bản ghi trong khoảng ngày này', 'No records in this date range')}</p>}
              {shown.map((r, i) => {
                const d = date(r.ts), head = i === 0 || d !== date(shown[i - 1].ts)
                const who = r.name || r.number || nameOf({ title: '', number: '' })
                const sent = r.kind === 'Gửi'
                return (
                  <div key={rows.length - shown.length + i} className="rv-row">
                    {head && <h4>{d}</h4>}
                    {metric === 'sms' ? (
                      <div className={`rv-msg${sent ? ' is-sent' : ''}`}>
                        {(!thread || r.sender) && <button type="button" className="rv-who sensitive" disabled={Boolean(thread)} onClick={() => choose(r.thread)}>{sent ? L(`Gửi tới ${who}`, `To ${who}`) : r.sender && !thread ? `${r.sender} · ${who}` : r.sender || who}</button>}
                        <p dir="auto" className={r.body ? 'sensitive' : 'rv-empty'}>{!r.body && r.attachment && <Paperclip size={13} aria-hidden="true" />}{bodyOf(r)}</p>
                        <small>{r.body && r.attachment && <Paperclip size={11} aria-label={L('Có tệp đính kèm', 'Has an attachment')} />}{eventText('sms', r.kind, L)} {hour(r.ts)}</small>
                      </div>
                    ) : (
                      <div className="rv-call">
                        <time>{hour(r.ts)}</time>
                        <span className={r.kind === 'Gọi nhỡ' ? 'is-missed' : undefined}>
                          {r.kind === 'Gọi đi' ? <PhoneOutgoing size={14} aria-hidden="true" /> : r.kind === 'Gọi nhỡ' ? <PhoneMissed size={14} aria-hidden="true" /> : r.kind === 'Gọi đến' ? <PhoneIncoming size={14} aria-hidden="true" /> : null}
                          {eventText('call', r.kind, L)}</span>
                        {!thread && <button type="button" className="rv-who sensitive" onClick={() => choose(r.thread)}>{who}</button>}
                        <em>{r.seconds === null || r.seconds === undefined ? '—' : r.seconds === 0 ? L('Không nghe máy', 'Not answered') : length(r.seconds)}</em>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </section>
        </div>
      )}
    </dialog>, document.body)
}
