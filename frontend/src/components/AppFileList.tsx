import { useEffect, useMemo, useState } from 'react'
import { api, fmtSize } from '../api'
import type { FileItem } from '../api'

type ParsedTable = {
  headers: string[]
  rows: { cols: string[]; file: FileItem }[]
}

function parsePipeFiles(files: FileItem[], contents: Map<number, string>): ParsedTable | null {
  let headers: string[] | null = null
  const rows: { cols: string[]; file: FileItem }[] = []

  for (const f of files) {
    const raw = contents.get(f.id)
    if (!raw) continue
    const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
    if (lines.length < 2) continue
    const first = lines[0]
    if (!first.includes('|')) continue
    const hdrs = first.split('|').map(s => s.trim())
    if (hdrs.length < 2) continue
    if (!headers) headers = hdrs
    for (let i = 1; i < lines.length; i++) {
      const parts = lines[i].split('|').map(s => s.trim())
      if (parts.length >= 2) rows.push({ cols: parts, file: f })
    }
  }
  if (!headers || rows.length === 0) return null
  return { headers, rows }
}

export function AppFileList({ collection, device, app, label, lang, selectedId, onSelect }: {
  collection: string
  device: string
  app: string
  label: string
  lang: string
  selectedId?: number | null
  onSelect?: (f: FileItem) => void
}) {
  const L = (vi: string, en: string) => (lang === 'en' ? en : vi)
  const [items, setItems] = useState<FileItem[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [busy, setBusy] = useState(true)
  const [txtContents, setTxtContents] = useState<Map<number, string>>(new Map())
  const [viewMode, setViewMode] = useState<'table' | 'files'>('table')
  const [q, setQ] = useState('')

  useEffect(() => {
    let alive = true
    setBusy(true)
    api.files({ collection, device: device || undefined, app, page, limit: 200 })
      .then(r => {
        if (!alive) return
        setItems(prev => (page === 1 ? r.items : [...prev, ...r.items]))
        setTotal(r.total)
      })
      .catch(() => {})
      .finally(() => { if (alive) setBusy(false) })
    return () => { alive = false }
  }, [collection, device, app, page])

  // Nếu là file .txt trích xuất trong _records/, tự tải nội dung để tách thành bảng từng dòng
  useEffect(() => {
    const recTxts = items.filter(
      f => f.ext.toLowerCase().replace(/^\./, '') === 'txt' && (f.path.includes('_records/') || f.size <= 512 * 1024),
    ).slice(0, 8)
    if (recTxts.length === 0) {
      setTxtContents(new Map())
      return
    }
    let alive = true
    Promise.all(
      recTxts.map(async f => {
        try {
          const res = await fetch(f.file_url, { credentials: 'include' })
          if (!res.ok) return [f.id, ''] as const
          return [f.id, await res.text()] as const
        } catch {
          return [f.id, ''] as const
        }
      }),
    ).then(entries => {
      if (!alive) return
      const m = new Map<number, string>()
      for (const [id, txt] of entries) if (txt) m.set(id, txt)
      setTxtContents(m)
    })
    return () => { alive = false }
  }, [items])

  const parsed = useMemo(() => parsePipeFiles(items, txtContents), [items, txtContents])

  const filteredRows = useMemo(() => {
    if (!parsed) return []
    const needle = q.trim().toLowerCase()
    if (!needle) return parsed.rows
    return parsed.rows.filter(r => r.cols.some(c => c.toLowerCase().includes(needle)))
  }, [parsed, q])

  const showTable = !!parsed && viewMode === 'table'

  return (
    <div className="flex h-full flex-col bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs">
        <span className="font-semibold text-[#111827]">
          {label} ({showTable ? filteredRows.length.toLocaleString('vi') : total.toLocaleString('vi')})
        </span>
        <div className="flex items-center gap-2">
          {showTable && (
            <input
              type="text"
              value={q}
              onChange={e => setQ(e.target.value)}
              placeholder={L('Lọc nhanh…', 'Filter…')}
              className="h-6 rounded border border-slate-300 bg-white px-2 text-xs text-slate-800 outline-none focus:border-[#0284c7]"
            />
          )}
          {parsed && (
            <div className="inline-flex rounded border border-slate-300 bg-white p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`rounded px-2 py-0.5 cursor-pointer ${viewMode === 'table' ? 'bg-[#0284c7] text-white font-semibold' : 'text-slate-600'}`}
              >
                {L('Bảng', 'Table')} ({parsed.rows.length})
              </button>
              <button
                type="button"
                onClick={() => setViewMode('files')}
                className={`rounded px-2 py-0.5 cursor-pointer ${viewMode === 'files' ? 'bg-[#0284c7] text-white font-semibold' : 'text-slate-600'}`}
              >
                {L('Tệp', 'Files')} ({total})
              </button>
            </div>
          )}
        </div>
      </div>

      {!busy && total === 0 ? (
        <div className="p-8 text-center text-xs text-slate-500">{L('Không có tệp', 'No files')}</div>
      ) : showTable && parsed ? (
        <div className="flex-1 overflow-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2 px-3 font-semibold w-10 text-right">#</th>
                {parsed.headers.map((h, i) => (
                  <th key={i} className="py-2 px-3 font-semibold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRows.map((r, idx) => (
                <tr
                  key={idx}
                  onClick={() => onSelect?.(r.file)}
                  className="hover:bg-sky-50/70 cursor-pointer"
                >
                  <td className="py-2 px-3 text-right font-mono text-slate-400 tabular-nums">{idx + 1}</td>
                  {parsed.headers.map((_h, ci) => {
                    const val = r.cols[ci] ?? ''
                    const isUrl = /^https?:\/\//i.test(val)
                    return (
                      <td key={ci} className="py-2 px-3 text-slate-800 max-w-md break-all">
                        {isUrl ? (
                          <a
                            href={val}
                            target="_blank"
                            rel="noreferrer"
                            onClick={e => e.stopPropagation()}
                            className="text-[#0284c7] hover:underline"
                          >
                            {val}
                          </a>
                        ) : (
                          val || '—'
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="divide-y divide-slate-100 flex-1 overflow-auto">
          {items.map(f => (
            <li key={f.id}>
              <a
                href={f.file_url}
                target="_blank"
                rel="noreferrer"
                aria-current={selectedId === f.id ? 'true' : undefined}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || !onSelect) return
                  e.preventDefault()
                  onSelect(f)
                }}
                className={`flex items-center gap-3 px-4 py-2 text-xs hover:bg-slate-50 ${selectedId === f.id ? 'bg-sky-50' : ''}`}
              >
                <span className="truncate font-medium text-[#111827] flex-1">{f.name}</span>
                <span className="text-[11px] text-slate-400 truncate max-w-[40%]">{f.path}</span>
                <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">{fmtSize(f.size)}</span>
              </a>
            </li>
          ))}
          {items.length < total && (
            <li className="p-3 text-center">
              <button
                type="button"
                disabled={busy}
                onClick={() => setPage(p => p + 1)}
                className="rounded border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                {busy ? L('Đang tải…', 'Loading…') : L('Tải thêm', 'Load more')}
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  )
}
