import { AlertTriangle, X } from 'lucide-react'

/** Lỗi cấp trang: nổi trên giao diện (fixed), không chèn vào luồng bố cục -> không đẩy/nhảy layout. */
export function ErrorToast({ msg, onClose }: { msg: string; onClose?: () => void }) {
  if (!msg) return null
  return (
    <div role="alert" className="fixed right-5 top-16 z-[85] flex max-w-md items-start gap-2 rounded-xl border border-rose-300 bg-rose-50/95 px-3 py-2.5 text-sm text-rose-700 shadow-lg backdrop-blur">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="line-clamp-4 break-words">{msg}</span>
      {onClose && (
        <button type="button" onClick={onClose} aria-label="Close" className="shrink-0 rounded p-0.5 hover:bg-rose-100">
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
