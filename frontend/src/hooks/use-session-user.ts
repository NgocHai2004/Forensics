import { getUser } from '../auth'

export type SessionUser = {
  id: string
  username: string
  name: string
  displayName: string
  role: string
}

export function useSessionUser(): SessionUser | null {
  const u = getUser()
  if (!u) return null
  return { id: u, username: u, name: u, displayName: u, role: 'admin' }
}
