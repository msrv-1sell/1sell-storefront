import { buyerBearer } from '../../../../lib/server/buyer-proxy'
import { guestOrderSessionHeader, readGuestOrderSession, validOrderId } from '../../../../lib/server/guest-order-session'
import { withStore } from '../../../../lib/server/store-api'

export default withStore(async (req, res, store) => {
  const hidden = () => res.status(404).json({ error: 'order_result_not_found' })
  if (!store.hostname) return hidden()
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).end()
  }

  const keys = req.headersDistinct?.['idempotency-key'] ?? [req.headers['idempotency-key']]
  const id = keys.length === 1 ? keys[0] : undefined
  if (!validOrderId(id)) return hidden()

  const headers = new Headers({ accept: 'application/json', 'Idempotency-Key': id })
  if (req.headers.authorization !== undefined) {
    const bearer = buyerBearer(req)
    if (!bearer) return hidden()
    headers.set('authorization', bearer)
  } else {
    const guest = readGuestOrderSession(req, store, id)
    if (!guest) return hidden()
    headers.set(guestOrderSessionHeader, guest)
  }

  try {
    const base = store.coreBase('http://localhost:8080/api/v1/')
    const url = new URL('/internal/v1/storefront/checkout-result', base)
    const upstream = await store.fetchCore(url.toString(), {
      headers, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5_000),
    })
    if ([401, 403, 404].includes(upstream.status)) return hidden()
    if (upstream.status !== 200) return res.status(502).json({ error: 'order_result_unavailable' })
    const result = await upstream.json()
    if (!validOrderId(result?.id)) return res.status(502).json({ error: 'order_result_unavailable' })
    return res.json({ id: result.id })
  } catch {
    return res.status(502).json({ error: 'order_result_unavailable' })
  }
}, { buyerSession: true })
