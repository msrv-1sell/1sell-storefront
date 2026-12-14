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
})
