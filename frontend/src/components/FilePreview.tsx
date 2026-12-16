import { useEffect, useState } from 'react'
import { Download, ExternalLink, X } from 'lucide-react'
import { fmtSize } from '../api'
import type { FileItem } from '../api'

export type ViewerMode = 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'none'

const TEXT_EXT = new Set(['txt', 'log', 'csv', 'tsv', 'json', 'xml', 'md', 'ini', 'cfg', 'conf', 'yml', 'yaml', 'sql', 'html', 'htm', 'js', 'ts', 'py', 'sh', 'bat', 'srt', 'vcf'])
const IMG_EXT = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'heic', 'heif', 'svg', 'avif'])
const VID_EXT = new Set(['mp4', '3gp', '3g2', 'mkv', 'webm', 'mov', 'avi', 'm4v', 'ts'])
const AUD_EXT = new Set(['mp3', 'wav', 'm4a', 'aac', 'amr', 'ogg', 'opus', 'flac', '3ga'])

export const relPath = (p: string) => p.replace(/^\/data\/uploads\/[^/]+\//, '')

// Chọn cách hiển thị theo đuôi tệp; ưu tiên kind do backend phân loại
export function viewerOf(f: FileItem): ViewerMode {
  const e = (f.ext || f.name.split('.').pop() || '').replace(/^\./, '').toLowerCase()
  if (f.kind === 'image' || IMG_EXT.has(e)) return 'image'
  if (f.kind === 'video' || VID_EXT.has(e)) return 'video'
  if (f.kind === 'audio' || AUD_EXT.has(e)) return 'audio'
  if (e === 'pdf') return 'pdf'
  if (TEXT_EXT.has(e) || f.text_content) return 'text'
  return 'none'
}

// Khung xem trước 1 tệp, dùng trong cột phải của CaseDetail (không mở tab/màn riêng)
export function FilePreview({ file, lang, onClose }: { file: FileItem; lang: string; onClose?: () => void }) {
  const L = (vi: string, en: string) => (lang === 'en' ? en : vi)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const mode = viewerOf(file)

  // Nạp nội dung văn bản ngay trong khung xem trước
  useEffect(() => {
    setText('')
    setErr('')
    if (viewerOf(file) !== 'text') return
    if (file.text_content) { setText(file.text_content.slice(0, 200000)); return }
    if (file.size > 2 * 1024 * 1024) {
      setErr(lang === 'en' ? 'File is larger than 2 MB — use "Download" to view it.' : 'Tệp lớn hơn 2 MB — dùng nút "Tải về" để xem toàn bộ.')
      return
    }
    const ac = new AbortController()
    setBusy(true)
    fetch(file.file_url, { signal: ac.signal })
      .then(r => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then(t => {
        if (t.startsWith('SQLite format 3') || t.startsWith('bplist00') || /\x00/.test(t.slice(0, 512))) {
          setErr(lang === 'en' ? 'Binary / encrypted file — use "Download" to inspect.' : 'Tệp nhị phân / CSDL chưa giải mã được — dùng nút "Tải về" để mở.')
        } else {
          setText(t.slice(0, 200000))
        }
      })
      .catch(e => { if (e?.name !== 'AbortError') setErr(lang === 'en' ? 'Could not read file content.' : 'Không đọc được nội dung tệp.') })
      .finally(() => setBusy(false))
    return () => ac.abort()
  }, [file, lang])

  useEffect(() => {
    if (!onClose) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const openRaw = (
    <a href={file.file_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100">
      <ExternalLink size={12} /> {L('Mở tệp gốc', 'Open raw file')}
    </a>
  )

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 text-xs">
        <span className="truncate font-semibold text-[#111827]" title={file.name}>{file.name}</span>
        <div className="flex shrink-0 items-center gap-1">
          <a
            href={file.file_url}
            target="_blank"
            rel="noreferrer"
            title={L('Tải tệp gốc', 'Download raw file')}
            aria-label={L('Tải tệp gốc', 'Download raw file')}
            className="rounded border border-slate-300 bg-white p-1 text-slate-600 hover:bg-slate-100"
          >
            <Download size={11} />
          </a>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={L('Đóng xem trước', 'Close preview')}
              className="rounded border border-slate-300 bg-white p-1 text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              <X size={11} />
            </button>
          )}
        </div>
      </div>
      <div className="shrink-0 truncate border-b border-slate-100 bg-white px-3 py-1 text-[11px] text-slate-500" title={relPath(file.path)}>
        {fmtSize(file.size)} · {relPath(file.path)}
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-auto bg-white">
        {mode === 'image' ? (
          <div className="flex h-full items-center justify-center p-2">
            <img src={file.file_url} alt={file.name} className="max-h-full max-w-full rounded object-contain" />
          </div>
        ) : mode === 'video' ? (
          <div className="flex h-full items-center justify-center bg-black/90">
            <video src={file.file_url} controls className="max-h-full w-full" />
          </div>
        ) : mode === 'audio' ? (
          <div className="flex h-full items-center justify-center p-4">
            <audio src={file.file_url} controls className="w-full" />
          </div>
        ) : mode === 'pdf' ? (
          <iframe src={file.file_url} title={file.name} className="h-full w-full" />
        ) : mode === 'text' ? (
          busy ? (
            <div className="p-6 text-center text-xs text-slate-500">{L('Đang đọc nội dung…', 'Loading content…')}</div>
          ) : err ? (
            <div className="space-y-2 p-6 text-center text-xs text-slate-500">
              <p>{err}</p>
              {openRaw}
            </div>
          ) : (
            <pre className="whitespace-pre-wrap break-words p-3 font-mono text-[11.5px] leading-relaxed text-slate-800">{text || '-'}</pre>
          )
        ) : (
          <div className="space-y-2 p-6 text-center text-xs text-slate-500">
            <p>{L('Định dạng này chưa xem trước được.', 'This format cannot be previewed.')}</p>
            {openRaw}
          </div>
        )}
      </div>
    </div>
  )
}
