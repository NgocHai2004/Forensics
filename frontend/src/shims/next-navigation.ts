import { useCallback } from 'react'
import { useLocation, useNavigate, useSearchParams as useRRSearchParams } from 'react-router-dom'

export function usePathname(): string {
  return useLocation().pathname
}

export function useSearchParams(): URLSearchParams {
  const [sp] = useRRSearchParams()
  return sp
}

export function useRouter() {
  const navigate = useNavigate()
  const push = useCallback((href: string) => {
    navigate(href)
  }, [navigate])
  const replace = useCallback((href: string) => {
    navigate(href, { replace: true })
  }, [navigate])
  const back = useCallback(() => {
    navigate(-1)
  }, [navigate])
  const refresh = useCallback(() => {}, [])
  return { push, replace, back, refresh }
}
