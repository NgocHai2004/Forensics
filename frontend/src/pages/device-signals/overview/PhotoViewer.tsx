import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { apiText } from '../apiText'
import { showTs } from '../time'
import type { LocationMedia, Tr } from '../types'
import { shapeLabel, shapeOf } from './PointPopup'
import type { MapPoint } from './types'
import './photo.css'

/** Xem ảnh hoặc video của điểm đang chọn, vừa cả màn hình. index/count là của popup; onStep = null khi chỉ có một tệp. */
export function PhotoViewer({ point, media, index, count, onStep, onClose, L }: {
  point: MapPoint; media: LocationMedia; index: number; count: number; onStep: ((by: 1 | -1) => void) | null; onClose: () => void; L: Tr
}) {
  const box = useRef<HTMLDialogElement>(null)
  const closeBtn = useRef<HTMLButtonElement>(null)
  const latest = useRef({ onStep, onClose })
  useEffect(() => { latest.current = { onStep, onClose } })
  const { view, loc } = point
  const source = apiText(loc.source, L)

  useLayoutEffect(() => {
    const d = box.current
    d?.showModal()
    closeBtn.current?.focus()
    return () => d?.close()
  }, [])

  // Bắt ở window trước mọi nơi khác: Escape chỉ đóng khung xem, popup và dải ngày bên dưới không nhận phím
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') latest.current.onClose()
      else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && latest.current.onStep && !(e.target instanceof HTMLVideoElement))
        latest.current.onStep(e.key === 'ArrowLeft' ? -1 : 1)
      else return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [])

  return createPortal(
    <dialog ref={box} className="pv" role="dialog" aria-modal="true"
      aria-label={media.kind === 'video' ? L(`Video của ${view.name}`, `Video from ${view.name}`) : L(`Ảnh của ${view.name}`, `Photo from ${view.name}`)}
      onCancel={e => { if (e.target !== e.currentTarget) return; e.preventDefault(); onClose() }}>
      <header>
        <i className="pv-mark" style={{ background: view.color }}>{view.letter}</i>
        <b>{view.name}</b>
        <button ref={closeBtn} type="button" onClick={onClose} aria-label={L('Đóng', 'Close')}><X size={20} aria-hidden="true" /></button>
      </header>
      <Stage key={media.id} media={media} onClose={onClose} L={L} />
      <footer>
        <div>
          <time>{loc.ts ? showTs(loc.ts) : L('Không rõ thời điểm', 'Unknown time')}</time>
          <span className="sensitive">{loc.lat.toFixed(6)}, {loc.lon.toFixed(6)}</span>
          <p>{shapeLabel(shapeOf(point), L)}{source && ` · ${source}`}</p>
        </div>
        {onStep && (
          <span className="pv-pager">
            <button type="button" onClick={() => onStep(-1)} aria-label={L('Điểm trước', 'Previous point')}><ChevronLeft size={20} aria-hidden="true" /></button>
            <span aria-live="polite">{index + 1}/{count}</span>
            <button type="button" onClick={() => onStep(1)} aria-label={L('Điểm sau', 'Next point')}><ChevronRight size={20} aria-hidden="true" /></button>
          </span>
        )}
      </footer>
    </dialog>, document.body)
}

/** Bản gốc trước; ảnh trình duyệt không đọc được (HEIC) thì xem bản JPEG do máy chủ chuyển, cuối cùng mới đến ảnh thu nhỏ. */
function Stage({ media, onClose, L }: { media: LocationMedia; onClose: () => void; L: Tr }) {
  const [show, setShow] = useState<'file' | 'jpeg' | 'thumb' | 'none'>('file')
  const [ready, setReady] = useState(false)
  const video = media.kind === 'video'
  const fail = () => { setReady(false); setShow(show === 'file' && !video ? 'jpeg' : show !== 'thumb' && media.thumb ? 'thumb' : 'none') }
  // Video không có hình (videoWidth = 0) là không giải mã được, dù trình duyệt không báo lỗi
  const note = show === 'none' ? L('Không mở được tệp này', 'This file could not be opened')
    : !ready ? L('Đang mở…', 'Opening…')
    : show === 'file' ? ''
    : show === 'jpeg' ? L('Bản xem chuyển sang JPEG, tệp gốc giữ nguyên.', 'Viewing copy converted to JPEG; the original file is unchanged.')
    : video ? L('Trình duyệt không phát được video này. Đây là ảnh thu nhỏ.', 'The browser cannot play this video. This is a reduced still image.')
    : L('Trình duyệt không mở được ảnh gốc. Đây là bản thu nhỏ.', 'The browser cannot open the original. This is a reduced version.')

  return (
    <div className="pv-stage" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      {show === 'file' && video && (
        <video className="sensitive" src={`/file/${media.id}`} controls preload="metadata" onError={fail}
          onLoadedMetadata={e => { if (e.currentTarget.videoWidth) setReady(true); else fail() }} />
      )}
      {show !== 'none' && !(show === 'file' && video) && (
        <img key={show} className="sensitive" src={show === 'jpeg' ? `/api/signals/preview/${media.id}` : `/${show}/${media.id}`} alt="" onLoad={() => setReady(true)} onError={fail} />
      )}
      <p role="status">{note}</p>
    </div>
  )
}
