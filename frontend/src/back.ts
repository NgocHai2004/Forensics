// Nút quay lại trên thanh đầu. Màn con đổi tại chỗ (không đổi địa chỉ) đăng ký cách lùi của nó ở đây.
import { useEffect, useRef } from 'react'

const stack: (() => void)[] = []

export function useBack(step: (() => void) | null) {
  const ref = useRef(step)
  ref.current = step
  const on = step !== null
  useEffect(() => {
    if (!on) return
    const run = () => ref.current?.()
    stack.push(run)
    return () => { stack.splice(stack.indexOf(run), 1) }
  }, [on])
}

// Lùi một bước trong trang; false = trang không còn màn con nào.
export function stepBack() {
  const run = stack[stack.length - 1]
  run?.()
  return !!run
}
