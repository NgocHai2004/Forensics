import { useEffect, useState } from 'react'
import { api, fmtSize } from '../api'
import type { FileItem } from '../api'
import { relPath } from './FilePreview'

// Danh sách tệp của 1 icon ứng dụng trên thẻ thiết bị (cùng quy tắc đếm với backend APP_SQL)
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
  return (
    <div className="flex h-full flex-col bg-white">
      <div className="border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-[#111827]">
        {label} ({total.toLocaleString('vi')})
      </div>
      {!busy && total === 0 ? (
        <div className="p-8 text-center text-xs text-slate-500">{L('Không có tệp', 'No files')}</div>
      ) : (
        <ul className="divide-y divide-slate-100">
          {items.map(f => (
            <li key={f.id}>
              <a
                href={f.file_url}
                target="_blank"
                rel="noreferrer"
                aria-current={selectedId === f.id ? 'true' : undefined}
                onClick={(e) => {
                  // Ctrl/Cmd/Shift-click vẫn mở tab mới như cũ; click thường xem ngay ở cột phải
                  if (e.metaKey || e.ctrlKey || e.shiftKey || !onSelect) return
                  e.preventDefault()
                  onSelect(f)
                }}
                className={`flex items-center gap-3 px-4 py-2 hover:bg-slate-50 cursor-pointer ${selectedId === f.id ? 'bg-sky-50' : ''}`}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-semibold text-slate-800">{f.name}</div>
                  <div className="truncate text-xs text-slate-500" title={relPath(f.path)}>{relPath(f.path)}</div>
                </div>
                <span className="shrink-0 text-xs tabular-nums text-slate-500">{fmtSize(f.size)}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {items.length < total && (
        <button type="button" disabled={busy} onClick={() => setPage(p => p + 1)} className="m-3 h-8 rounded border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer">
          {busy ? L('Đang tải…', 'Loading…') : L('Tải thêm', 'Load more')}
        </button>
      )}
    </div>
  )
}
