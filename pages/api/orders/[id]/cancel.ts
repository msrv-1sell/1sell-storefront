import { buyerBearer } from '../../../../lib/server/buyer-proxy'
import { guestOrderSessionHeader, readGuestOrderSession, validOrderId } from '../../../../lib/server/guest-order-session'
import { onPremCheckoutConnection, validOnPremOrderId } from '../../../../lib/server/on-prem-checkout'
import { sendProxyResponse } from '../../../../lib/server/proxy-response'
import { withStore } from '../../../../lib/server/store-api'

/**
 * Проксирование отмены заказа в Core API.
 * Ожидает POST запрос и пересылает его в Core, возвращая статус и тело ответа.
 */
export default withStore(async (req, res, store) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method Not Allowed' })
  }

  const { id } = req.query
  if (store.hostname) {
    if (!validOrderId(id)) return res.status(400).json({ error: 'order_id_required' })
    const headers = new Headers({ accept: 'application/json' })
    if (req.headers.authorization !== undefined) {
      const bearer = buyerBearer(req)
      if (!bearer) return res.status(401).json({ error: 'order_session_required' })
      headers.set('authorization', bearer)
    } else {
      const site = req.headers['sec-fetch-site']
      if (req.headers['x-requested-with'] !== 'storefront' || (site !== undefined && site !== 'same-origin')) {
        return res.status(403).end()
      }
      const session = readGuestOrderSession(req, store, id)
      if (!session) return res.status(401).json({ error: 'order_session_required' })
      headers.set(guestOrderSessionHeader, session)
    }

    try {
      const base = store.coreBase('http://localhost:8080/api/v1/')
      const url = new URL(`orders/${encodeURIComponent(id)}/cancel`, base.endsWith('/') ? base : base + '/')
      const upstream = await store.fetchCore(url.toString(), {
        method: 'POST', headers, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12_000),
      })
      if (upstream.status >= 400) return res.status(upstream.status).json({ error: 'order_cancel_rejected' })
      const result = await upstream.json()
      if (upstream.ok && result?.id === id && result.status === 'cancelled') {
        return res.status(200).json({ id, status: 'cancelled' })
      }
    } catch {
      console.error('orders.cancel.upstream_failed')
      return res.status(502).json({ error: 'upstream_failed' })
    }
    return res.status(502).json({ error: 'order_cancel_unavailable' })
  }

  const onPremCheckout = onPremCheckoutConnection(store)
  if (onPremCheckout !== undefined) {
    if (!onPremCheckout) return res.status(503).json({ error: 'order_cancel_unavailable' })
    if (!validOnPremOrderId(id)) return res.status(400).json({ error: 'order_id_required' })
    const headers = new Headers({ accept: 'application/json' })
    if (req.headers.authorization !== undefined) {
      const bearer = buyerBearer(req)
      if (!bearer) return res.status(401).json({ error: 'order_session_required' })
      headers.set('authorization', bearer)
    } else {
      if (req.headers['x-requested-with'] !== 'storefront') return res.status(403).end()
      const session = readGuestOrderSession(req, store, id)
      if (!session) return res.status(404).json({ error: 'order_cancel_unavailable' })
      headers.set(guestOrderSessionHeader, session)
    }

    try {
      const url = new URL(`/api/v1/orders/${encodeURIComponent(id)}/cancel`, onPremCheckout.url)
      const upstream = await fetch(url, {
        method: 'POST', headers, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12_000),
      })
      if (upstream.status >= 400) return res.status(upstream.status).json({ error: 'order_cancel_rejected' })
      const result = await upstream.json()
      if (!upstream.ok || result?.id !== id || result.status !== 'cancelled') {
        return res.status(502).json({ error: 'order_cancel_unavailable' })
      }
      return res.status(200).json({ id, status: 'cancelled' })
    } catch {
      return res.status(502).json({ error: 'order_cancel_unavailable' })
    }
  }
  const orderId = Array.isArray(id) ? id[0] : id || ''

  res.setHeader('Cache-Control', 'no-store')

  if (!orderId) {
    return res.status(400).json({ error: 'order_id_required' })
  }

  const base =
    store.coreBase('http://localhost:8080/')
  const coreBase = base.endsWith('/') ? base : `${base}/`
  try {
    const url = new URL(`orders/${encodeURIComponent(orderId)}/cancel`, coreBase)
    const headers: HeadersInit = { accept: 'application/json' }

    if (req.headers.authorization) {
      headers['Authorization'] = String(req.headers.authorization)
    }

    const hasBody = req.body && Object.keys(req.body).length > 0
    if (hasBody) {
      headers['content-type'] = 'application/json'
    }

    const upstream = await store.fetchCore(url.toString(), {
      method: 'POST',
      headers,
      body: hasBody ? JSON.stringify(req.body) : undefined,
    })

    const text = await upstream.text()
    if (upstream.status >= 400) return sendProxyResponse(res, upstream.status, text)
    res.status(upstream.status)

    const contentType = upstream.headers.get('content-type') || 'application/json'
    res.setHeader('content-type', contentType)

    if (contentType.includes('application/json')) {
      try {
        const json = text ? JSON.parse(text) : null
        return res.json(json)
      } catch {
        return res.send(text)
      }
    }

    return res.send(text)
  } catch {
    console.error('orders.cancel.upstream_failed');
    return res.status(502).json({ error: 'upstream_failed' })
  }
}, { buyerSession: true })
