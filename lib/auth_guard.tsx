import { useEffect } from 'react'
import { useRouter } from 'next/router'
import { useBuyerSession } from './buyer-session'

export function useAuthGuard({ requireAuth = true, redirectTo = '/account' } = {}) {
  const router = useRouter()
  const session = useBuyerSession()
  useEffect(() => {
    if (requireAuth && session === null) void router.push(redirectTo)
  }, [router, requireAuth, session, redirectTo])
  return { session, loading: session === undefined, isAuthenticated: Boolean(session) }
}

export function AuthLoadingSpinner() {
  return <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: 200, fontSize: 16, color: '#6b7280' }}>
    Проверка авторизации...
  </div>
}
