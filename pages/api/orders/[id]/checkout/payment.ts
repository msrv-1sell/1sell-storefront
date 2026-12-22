import { z } from 'zod'
import { buyerBearer } from '../../../../../lib/server/buyer-proxy'
import { guestOrderSessionHeader, readGuestOrderSession, validOrderId } from '../../../../../lib/server/guest-order-session'
import { withStore } from '../../../../../lib/server/store-api'

const currency = z.string().regex(/^[A-Z]{3}$/)
const refundSummary = z.object({
  currency,
  refunded_amount: z.string().regex(/^\d+\.\d{2}$/),
  pending_amount: z.string().regex(/^\d+\.\d{2}$/),
})
const paymentResponse = z.object({
  order_id: z.string(),
  amount: z.union([z.number(), z.string().regex(/^\d+(?:\.\d+)?$/)]),
  currency,
  payment_status: z.enum(['not_started', 'unavailable', 'reconciliation_required', 'created', 'pending',
    'requires_action', 'succeeded', 'failed', 'cancelled', 'refunded']),
  reservation_state: z.enum(['held', 'expired', 'consumed', 'released']),
  refund_summary: refundSummary.nullish().catch(undefined),
})

function providerRedirect(action: unknown) {
  const parsed = z.object({ type: z.literal('redirect'), redirect_url: z.string() }).safeParse(action)
  if (!parsed.success) return null
  try {
    const url = new URL(parsed.data.redirect_url)
    if (url.protocol === 'https:' && !url.username && !url.password) return parsed.data
  } catch {
    // The verified payment state can still be displayed.
  }
  return null
}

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
  if (req.headers.authorization !== undefined) {
    const bearer = buyerBearer(req)
    if (!bearer) return res.status(401).json({ error: 'order_session_required' })
    headers.authorization = bearer
  } else {
    const guestSession = readGuestOrderSession(req, store, id)
    if (!guestSession) return res.status(401).json({ error: 'order_session_required' })
    headers[guestOrderSessionHeader] = guestSession
  }

  try {
    const base = store.coreBase('http://localhost:8080/api/v1/')
    const url = new URL(`orders/${encodeURIComponent(id)}/checkout/payment`, base.endsWith('/') ? base : base + '/')
    const upstream = await store.fetchCore(url.toString(), { method: req.method, headers, cache: 'no-store' })
    if (!upstream.ok) return res.status(upstream.status).json({ error: 'order_payment_unavailable' })
    const result = await upstream.json()
    const payment = paymentResponse.parse(result)
    if (payment.order_id !== id) return res.status(502).json({ error: 'order_payment_unavailable' })
    const orderCancelled = payment.reservation_state === 'released' &&
      payment.payment_status === 'cancelled' && result.payment_id === null
    if (req.method === 'GET') {
      const version = upstream.headers.get('X-Sale-Terms-Version')
      if (version) res.setHeader('X-Sale-Terms-Version', version)
    }
    const redirectAllowed = req.method === 'POST' && payment.reservation_state === 'held' &&
      ['created', 'pending', 'requires_action'].includes(payment.payment_status)
    return res.status(upstream.status).json({
      ...payment, ...(orderCancelled && { order_cancelled: true }),
      next_action: redirectAllowed ? providerRedirect(result.next_action) : null,
    })
  } catch {
    return res.status(502).json({ error: 'order_payment_unavailable' })
  }
}, { buyerSession: true })
