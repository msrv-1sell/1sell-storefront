import { useEffect, useState } from 'react'
import { getSession, sessionEventName } from './session'

export function useBuyerToken() {
  const [token, setToken] = useState<string | null>()
  useEffect(() => {
    const update = () => setToken(getSession()?.token || null)
    update()
    window.addEventListener(sessionEventName, update)
    window.addEventListener('storage', update)
    return () => {
      window.removeEventListener(sessionEventName, update)
      window.removeEventListener('storage', update)
    }
  }, [])
  return token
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

export function buyerFetch(path: string, token: string, init?: RequestInit) {
  const headers = new Headers(init?.headers)
  headers.set('authorization', `Bearer ${token}`)
  return fetch(path, {
    ...init,
    cache: 'no-store',
    headers: Object.fromEntries(headers),
  })
}
