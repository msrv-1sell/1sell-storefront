import { sendProxyResponse } from '../../../../../lib/server/proxy-response'
import { guestOrderSessionHeader, readGuestOrderSession, validOrderId } from '../../../../../lib/server/guest-order-session'
import { withStore } from '../../../../../lib/server/store-api'

export default withStore(async (req, res, store) => {
  if (!store.hostname) return res.status(404).end()
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).end()
  }
  if (req.method === 'POST' && req.headers['x-requested-with'] !== 'storefront') return res.status(403).end()
  const { id } = req.query
  if (!validOrderId(id)) return res.status(400).end()

  const headers: Record<string, string> = { accept: 'application/json' }
  const guestSession = readGuestOrderSession(req, store, id)
  if (guestSession) headers[guestOrderSessionHeader] = guestSession
  else if (req.headers.authorization) headers.authorization = req.headers.authorization
  else return res.status(401).json({ error: 'Order session required' })

  try {
    const base = store.coreBase('http://localhost:8080/api/v1/')
    const url = new URL(`orders/${encodeURIComponent(id)}/checkout/payment`, base.endsWith('/') ? base : base + '/')
    const upstream = await store.fetchCore(url.toString(), { method: req.method, headers, cache: 'no-store' })
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json')
    const text = await upstream.text()
    if (upstream.status >= 400) return sendProxyResponse(res, upstream.status, text)
    if (req.method === 'GET' && upstream.ok && upstream.status !== 204) {
      const version = upstream.headers.get('X-Sale-Terms-Version')
      if (version) res.setHeader('X-Sale-Terms-Version', version)
    }
    return res.status(upstream.status).send(text)
  } catch {
    return res.status(502).json({ error: 'Core API unavailable' })
  }
})
