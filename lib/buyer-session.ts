import { useEffect, useState } from 'react'
import { getSession, refreshSession, sessionEventName, type Session } from './session'

export function useBuyerSession() {
  const [session, setSession] = useState<Session>()
  useEffect(() => {
    let mounted = true
    const update = () => { if (mounted) setSession(getSession()) }
    const refresh = () => { void refreshSession().then(update) }
    const checkVisibility = () => { if (!document.hidden) refresh() }
    window.addEventListener(sessionEventName, update)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', checkVisibility)
    refresh()
    return () => {
      mounted = false
      window.removeEventListener(sessionEventName, update)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', checkVisibility)
    }
  }, [])
  return session
}

export function useBuyerRevision() {
  const session = useBuyerSession()
  return session === undefined ? undefined : session?.revision ?? null
}

export function localReturnPath(value: string | null) {
  if (!value || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u0020\u007f]/.test(value)) {
    return null
  }
  const url = new URL(value, 'https://storefront.invalid')
  return url.origin === 'https://storefront.invalid' && !url.pathname.startsWith('//')
    ? url.pathname + url.search + url.hash
    : null
}

export function buyerLoginHref(path: string) {
  return '/account?' + new URLSearchParams({ redirect: path, reauth: '1' })
}

export function orderHistoryLoginHref(redirect: '/account' | '/checkout' = '/account') {
  return '/account?' + new URLSearchParams({ 'order-login': '1', reauth: '1', redirect })
}

export function buyerHeaders(revision: string | null | undefined, initial?: HeadersInit) {
  const headers = new Headers(initial)
  headers.set('x-requested-with', 'storefront')
  headers.set('x-storefront-buyer', revision ?? 'guest')
  return headers
}

export function buyerFetch(path: string, revision: string | null | undefined, init?: RequestInit) {
  if (!/^\/api\//.test(path)) throw new Error('Expected a local buyer API route')
  return fetch(path, {
    ...init,
    credentials: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
    headers: Object.fromEntries(buyerHeaders(revision, init?.headers)),
  })
}
