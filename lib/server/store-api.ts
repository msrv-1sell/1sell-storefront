import { Agent as HttpsAgent } from 'node:https'
import { isIP } from 'node:net'
import fetchFromNode from 'cross-fetch'
import type { NextApiRequest, NextApiResponse } from 'next'
import { resolveStoreWithCore, type Store } from './store-domain'
import { buyerCookie } from './buyer-cookie'

type CoreFetch = (url: string, init?: RequestInit) => Promise<Response>

function cartGuestToken(req: NextApiRequest) {
  const token = req.cookies.guest_token
  return token && /^[a-f0-9]{32}$/.test(token) ? token : undefined
}

export function setLegacyCartCookie(req: NextApiRequest, res: NextApiResponse, id: unknown) {
  if (typeof id !== 'string' || !id || cartGuestToken(req) ||
      String(res.getHeader('Set-Cookie') ?? '').startsWith('guest_token=')) return
  res.setHeader('Set-Cookie', `cart_id=${encodeURIComponent(id)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000`)
}

export type StoreApi = Store & {
  coreBase: (fallback: string, useLegacyPublicBase?: boolean) => string
  fetchCore: CoreFetch
}

export function createStoreApi(store: Store, legacyFetch: CoreFetch = fetch): StoreApi | null {
  const configuredBase = process.env.CORE_API_BASE_URL
  if (store.hostname && !configuredBase) return null

  const fetchCore: CoreFetch = async (url, init) => {
    if (!store.hostname) return legacyFetch(url, init)

    const core = new URL(configuredBase!)
    if (new URL(url).origin !== core.origin) throw new Error('Invalid Core API origin')

    const headers = new Headers(init?.headers)
    headers.delete('x-tenant-id')
    headers.set('host', store.hostname)

    // Route HTTP by storefront Host while using the configured Core name for TLS.
    const coreName = core.hostname.replace(/^\[|\]$/g, '')
    const agent = core.protocol === 'https:'
      ? new HttpsAgent({ keepAlive: false, servername: isIP(coreName) ? '' : coreName })
      : undefined
    const request: RequestInit & { agent?: HttpsAgent } = { ...init, headers, redirect: 'error', agent }
    return fetchFromNode(url, request)
  }

  return {
    ...store,
    coreBase: (fallback, useLegacyPublicBase = true) => {
      if (store.hostname) return configuredBase!
      return configuredBase || (useLegacyPublicBase && process.env.NEXT_PUBLIC_CORE_API_BASE_URL) || fallback
    },
    fetchCore,
  }
}

export function withStore(
  handler: (req: NextApiRequest, res: NextApiResponse, store: StoreApi) => unknown,
  options: { publicData?: boolean; legacyFetch?: CoreFetch; guestCart?: boolean; buyerSession?: boolean } = {},
) {
  return async (req: NextApiRequest, res: NextApiResponse) => {
    const store = await resolveStoreWithCore(req.headersDistinct?.host ?? req.headers?.host)
    if (!store) {
      res.setHeader('Cache-Control', 'private, no-store')
      return res.status(404).json({ error: 'Unknown storefront' })
    }

    if (!options.publicData || store.hostname) res.setHeader('Cache-Control', 'private, no-store')
    if (options.publicData && store.hostname) res.setHeader('Vary', 'Host')

    const api = createStoreApi(store, options.legacyFetch)
    if (!api) {
      return res.status(503).json({ error: 'CORE_API_BASE_URL not configured' })
    }
    if (options.buyerSession) {
      const current = buyerCookie(req)
      const expected = req.headers['x-storefront-buyer']
      if (expected !== undefined && expected !== (current?.revision ?? 'guest')) {
        return res.status(409).json({ error: 'buyer_session_changed' })
      }
      if (current && req.headers.authorization === undefined) {
        if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers['x-requested-with'] !== 'storefront') {
          return res.status(403).json({ error: 'buyer_request_forbidden' })
        }
        req.headers.authorization = `Bearer ${current.token}`
      }
    }
    if (options.guestCart) {
      const { fetchCore } = api
      const guest = cartGuestToken(req)
      api.fetchCore = async (url, init) => {
        const target = new URL(url)
        const legacyLookup = !store.hostname && target.searchParams.has('cart_id')
        let upstream: Response
        if (guest) {
          if (legacyLookup) target.searchParams.delete('cart_id')
          const headers = new Headers(init?.headers)
          headers.set('Cookie', `guest_token=${guest}`)
          upstream = await fetchCore(target.toString(), { ...init, headers, redirect: 'error' })
        } else {
          upstream = await fetchCore(url, init)
        }
        const cookie = upstream.headers.get('set-cookie')
        // Core's legacy lookup can return the token of the supplied cart ID.
        // An ID alone does not establish a browser session.
        if (!guest && !legacyLookup && upstream.ok && cookie && /^guest_token=[a-f0-9]{32}(?:;|$)/.test(cookie)) {
          res.setHeader('Set-Cookie', cookie)
        }
        return upstream
      }
    }
    return handler(req, res, api)
  }
}
