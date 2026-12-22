import { buyerCookie, clearBuyerSession } from '../../../lib/server/buyer-cookie'
import { withStore } from '../../../lib/server/store-api'

export default withStore(async (req, res, store) => {
  const current = buyerCookie(req)
  if (req.method === 'DELETE') {
    if (req.headers['x-requested-with'] !== 'storefront') return res.status(403).end()
    if (req.headers['x-storefront-buyer'] !== (current?.revision ?? 'guest')) return res.status(409).end()
    clearBuyerSession(res)
    return res.status(204).end()
  }
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET, DELETE')
    return res.status(405).end()
  }
  if (!current) return res.json({ session: null })
  try {
    const base = store.coreBase('http://localhost:8080/api/v1/', false)
    const url = new URL('auth/me', base.replace(/\/?$/, '/'))
    const response = await store.fetchCore(url.toString(), {
      headers: { accept: 'application/json', authorization: `Bearer ${current.token}` },
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5_000),
    })
    if (response.status === 401 || response.status === 403) return res.json({ session: null, expired: true, revision: current.revision })
    if (!response.ok) return res.status(502).end()
    const { email } = await response.json()
    if (typeof email !== 'string' || !email || email.length > 254) return res.status(502).end()
    return res.json({ session: { email, revision: current.revision } })
  } catch {
    return res.status(502).end()
  }
})
