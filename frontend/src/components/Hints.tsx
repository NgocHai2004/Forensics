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
      const bang = node.dataset.bang
      tip.classList.toggle('bang', !!bang)
      if (!bang) tip.textContent = node.dataset.hint
      else {
        const css = getComputedStyle(node)
        tip.replaceChildren(...(JSON.parse(bang) as string[][]).flatMap(([mau, ...o], i, ds) => [mau, ...o].map((chu, j) => {
          const e = document.createElement(j ? 'span' : 'i')
          if (j) e.textContent = chu
          else if (mau) e.style.background = css.getPropertyValue('--' + mau)
          e.className = i === ds.length - 1 ? 'tong' : mau ? 'chinh' : 'con'
          return e
        })))
      }
      tip.hidden = false
      const r = node.getBoundingClientRect()
      const w = tip.offsetWidth,
        h = tip.offsetHeight
      // Số liệu (thanh, ô bản đồ, cột, ô so sánh) luôn hiện bên phải; hết chỗ mới sang trái.
      // Chú thích tên nút ở dưới, để không che nút bên cạnh.
      const side = node.closest('.rv nav'), soLieu = node.matches('.dai-vung, .bd > button, .cot-thang > div, .ov')
      let x = side || soLieu ? r.right + 10 : r.left + (r.width - w) / 2
      let y = side || soLieu ? r.top + (r.height - h) / 2 : r.bottom + 6
      if (soLieu) {
        if (x + w > innerWidth - 6) x = r.left - w - 10
        y = Math.min(y, innerHeight - h - 6)
      } else if (y + h > innerHeight - 6) y = r.top - h - 6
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
