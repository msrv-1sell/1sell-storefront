import { withStore } from './store-api'
import { establishBuyerSession } from './buyer-cookie'

const providers = { google: 'https://accounts.google.com', vk: 'https://oauth.vk.com' } as const
const statePattern = /^[A-Za-z0-9._~+\/=-]{16,512}$/
const callbackPath = (provider: keyof typeof providers) => `/api/auth/${provider}/callback`
const cookieName = (provider: keyof typeof providers) =>
  `${process.env.NODE_ENV === 'production' ? '__Host-' : ''}sf_oauth_${provider}`

function callbackCookie(provider: keyof typeof providers, value: string, age: number) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  return `${cookieName(provider)}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}${secure}`
}

export function startBuyerOAuth(provider: keyof typeof providers) {
  return withStore(async (req, res, store) => {
    if (req.method !== 'GET') return res.status(405).end()
    const failed = () => res.redirect('/account?error=oauth_failed')
    try {
      const base = store.coreBase('http://localhost:8080/api/v1/', false).replace(/\/?$/, '/')
      const upstream = await store.fetchCore(new URL(`auth/${provider}/start`, base).href, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ return_url: '/account' }), cache: 'no-store', redirect: 'error',
        signal: AbortSignal.timeout(5_000),
      })
      if (!upstream.ok) return failed()
      const redirect = new URL((await upstream.json()).redirect_url)
      const state = redirect.searchParams.get('state')
      const redirectUri = new URL(redirect.searchParams.get('redirect_uri') ?? '')
      const hostname = store.hostname ?? req.headers.host?.split(':')[0]
      if (redirect.origin !== providers[provider] || redirect.username || redirect.password ||
          !state || !statePattern.test(state) || redirectUri.hostname !== hostname ||
          redirectUri.pathname !== callbackPath(provider) || redirectUri.username || redirectUri.password ||
          redirectUri.search || redirectUri.hash ||
          !(redirectUri.protocol === 'https:' || process.env.NODE_ENV !== 'production' && redirectUri.protocol === 'http:')) return failed()
      const cookie = Buffer.from(JSON.stringify({ state, redirectUri: redirectUri.href })).toString('base64url')
      res.setHeader('Set-Cookie', callbackCookie(provider, cookie, 600))
      res.setHeader('Referrer-Policy', 'no-referrer')
      return res.redirect(redirect.href)
    } catch {
      return failed()
    }
  })
}

export function finishBuyerOAuth(provider: keyof typeof providers) {
  return withStore(async (req, res, store) => {
    if (req.method !== 'GET') return res.status(405).end()
    res.setHeader('Referrer-Policy', 'no-referrer')
    const clear = callbackCookie(provider, '', 0)
    res.setHeader('Set-Cookie', clear)
    const failed = () => res.redirect('/account?error=oauth_failed')
    const { state, code, error } = req.query
    const cookie = req.cookies[cookieName(provider)]
    if (error) {
      console.error(`auth.${provider}_callback.provider_rejected`)
      return failed()
    }
    if (typeof state !== 'string' || !statePattern.test(state) ||
        typeof code !== 'string' || !code || code.length > 2048 || !cookie || cookie.length > 2048) return failed()
    try {
      const stored = JSON.parse(Buffer.from(cookie, 'base64url').toString('utf8'))
      if (stored?.state !== state || typeof stored.redirectUri !== 'string') return failed()
      const base = store.coreBase('http://localhost:8080/api/v1/', false).replace(/\/?$/, '/')
      const response = await store.fetchCore(new URL('auth/oauth/callback', base).href, {
        method: 'POST', headers: { 'content-type': 'application/json' }, cache: 'no-store', redirect: 'error',
        body: JSON.stringify({ provider, code, redirect_uri: stored.redirectUri }), signal: AbortSignal.timeout(5_000),
      })
      if (!response.ok || !establishBuyerSession(res, await response.json())) return failed()
      res.setHeader('Set-Cookie', [String(res.getHeader('Set-Cookie')), clear])
      return res.redirect('/account')
    } catch {
      return failed()
    }
  })
}
