import { useEffect, useRef, useState } from 'react'
import { Binary, Database, ChevronLeft, ChevronRight, X, ScanSearch } from 'lucide-react'
import { hint } from '../components/hint'

type Page = {
  size?: number
  sqlite?: boolean
  hex?: string
  more: boolean
  table?: string
  tables?: string[]
  columns?: string[]
  rows?: (string | number | null)[][]
  wal?: boolean
  fragments?: [string, string][]
}
type Mode = 'hex' | 'sqlite' | 'fragments'

function dump(hex: string, offset: number) {
  return (hex.match(/.{1,32}/g) || [])
    .map((line, i) => {
      const bytes = line.match(/../g) || []
      return (
        (offset + i * 16).toString(16).padStart(10, '0') +
        '  ' +
        bytes.join(' ').padEnd(47) +
        '  ' +
        bytes
          .map((v) => {
            const n = parseInt(v, 16)
            return n >= 32 && n <= 126 ? String.fromCharCode(n) : '.'
          })
          .join('')
      )
    })
    .join('\n')
}

export function EvidenceInspector({ url, name, close }: { url: string; name: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [mode, setMode] = useState<Mode>('hex'),
    [offset, setOffset] = useState(0),
    [table, setTable] = useState('')
  const [data, setData] = useState<Page>(),
    [meta, setMeta] = useState<Page>(),
    [error, setError] = useState('')
  const step = mode === 'hex' ? 512 : 25
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    fetch(url + '&' + new URLSearchParams({ mode, table, offset: String(offset) }), {
      signal: controller.signal,
    })
      .then(async (res) => {
        const result = await res.json()
        if (!res.ok) throw Error(result.detail || 'Không thể mở chứng cứ')
        if (!controller.signal.aborted) {
          setData(result)
          if (mode === 'hex') setMeta(result)
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(String(e))
      })
    return () => controller.abort()
  }, [url, mode, table, offset])
  function go(next: Mode, at = 0, t = table) {
    if (next === mode && offset === at && t === table) return
    setMode(next)
    setOffset(at)
    setTable(t)
    setData(undefined)
    setError('')
  }
  return (
    <dialog className="rv-inspect" ref={dialog} onCancel={close}>
      <header>
        <b>{name}</b>
        <button onClick={close} {...hint('Đóng')}>
          <X size={17} />
        </button>
      </header>
      <div className="rv-filter">
        <button aria-pressed={mode === 'hex'} onClick={() => go('hex')} title="Dữ liệu HEX">
          <Binary size={16} /> HEX
        </button>
        {meta?.sqlite && (
          <>
            <button aria-pressed={mode === 'sqlite'} onClick={() => go('sqlite')}>
              <Database size={16} /> SQLite
            </button>
            <button aria-pressed={mode === 'fragments'} onClick={() => go('fragments')}>
              <ScanSearch size={16} /> Chuỗi còn sót
            </button>
          </>
        )}
        {mode === 'sqlite' && data?.tables?.length ? (
          <select
            aria-label="Bảng SQLite"
            value={data.table}
            onChange={(e) => go('sqlite', 0, e.target.value)}
          >
            {data.tables.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        ) : null}
        {mode !== 'fragments' && (
          <>
            <button
              title="Trang trước"
              disabled={!offset}
              onClick={() => go(mode, Math.max(0, offset - step))}
            >
              <ChevronLeft size={16} />
            </button>
            {mode === 'hex' ? (
              <form
                key={offset}
                onSubmit={(e) => {
                  e.preventDefault()
                  go(mode, Number(new FormData(e.currentTarget).get('at')))
                }}
              >
                <input
                  name="at"
                  type="number"
                  required
                  aria-label="Vị trí byte"
                  defaultValue={offset}
                  min="0"
                  max={Math.max(0, (meta?.size || 1) - 1)}
                />{' '}
                / {meta?.size} B
              </form>
            ) : (
              <span>Dòng {offset + 1}</span>
            )}
            <button title="Trang sau" disabled={!data?.more} onClick={() => go(mode, offset + step)}>
              <ChevronRight size={16} />
            </button>
          </>
        )}
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : !data ? (
        <p>Đang đọc…</p>
      ) : mode === 'hex' ? (
        <pre>{dump(data.hex || '', offset) || 'Tệp trống'}</pre>
      ) : mode === 'sqlite' ? (
        <>
          {data.wal && <p>Có WAL. Bảng dưới đây chỉ hiển thị tệp SQLite chính.</p>}
          <div className="rv-grid">
            <table>
              <thead>
                <tr>
                  {data.columns?.map((c) => (
                    <th key={c}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows?.map((row, i) => (
                  <tr key={i}>
                    {row.map((v, j) => (
                      <td key={j}>{v === null ? <i>NULL</i> : String(v)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!data.rows?.length && <p>Không có bản ghi.</p>}
        </>
      ) : (
        <>
          <p>Chuỗi tìm thấy trong vùng trống có thể thiếu ngữ cảnh. Chưa xác minh đây là bản ghi đã xóa.</p>
          {data.fragments?.map(([loc, line], i) => (
            <article key={i}>
              <b>{loc}</b>
              <p>{line}</p>
            </article>
          ))}
          {!data.fragments?.length && <p>Không tìm thấy chuỗi trong phạm vi quét.</p>}
        </>
      )}
    </dialog>
  )
}
