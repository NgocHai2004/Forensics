import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

export function Hints() {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const tip = ref.current!
    let owner: HTMLElement | null = null
    function hide() {
      tip.hidden = true
      owner = null
    }
    function show(event: Event) {
      const node = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-hint]') : null
      if (!node || !node.dataset.hint) {
        hide()
        return
      }
      if (owner === node) return
      owner = node
      tip.textContent = node.dataset.hint
      tip.hidden = false
      const r = node.getBoundingClientRect()
      const w = tip.offsetWidth,
        h = tip.offsetHeight
      const side = node.closest('.rv nav')
      let x = side ? r.right + 8 : r.left + (r.width - w) / 2
      let y = side ? r.top + (r.height - h) / 2 : r.bottom + 6
      if (y + h > innerHeight - 6) y = r.top - h - 6
      tip.style.left = Math.max(6, Math.min(x, innerWidth - w - 6)) + 'px'
      tip.style.top = Math.max(6, y) + 'px'
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hide()
    }
    const leave = (e: Event) => {
      if (
        owner &&
        !(e instanceof MouseEvent && e.relatedTarget instanceof Node && owner.contains(e.relatedTarget))
      )
        hide()
    }
    document.addEventListener('pointerover', show)
    document.addEventListener('pointerout', leave)
    document.addEventListener('focusin', show)
    document.addEventListener('focusout', hide)
    document.addEventListener('keydown', escape)
    document.addEventListener('click', hide, true)
    document.addEventListener('scroll', hide, true)
    window.addEventListener('resize', hide)
    return () => {
      document.removeEventListener('pointerover', show)
      document.removeEventListener('pointerout', leave)
      document.removeEventListener('focusin', show)
      document.removeEventListener('focusout', hide)
      document.removeEventListener('keydown', escape)
      document.removeEventListener('click', hide, true)
      document.removeEventListener('scroll', hide, true)
      window.removeEventListener('resize', hide)
    }
  }, [])
  return createPortal(<div ref={ref} hidden className="df-hint" role="tooltip" />, document.body)
}
