import type { NextApiRequest, NextApiResponse } from 'next'
import { z } from 'zod'
import { buyerBearer } from './buyer-proxy'
import { guestOrderSessionHeader, readGuestOrderSession } from './guest-order-session'
import type { Store } from './store-domain'

type CheckoutConnection = { url: string; secret: string }

export function validOnPremOrderId(id: unknown): id is string {
  return typeof id === 'string' && /^web-[A-Za-z0-9_-]{1,60}$/.test(id)
}

// undefined means disabled. A configured but invalid installation must fail closed.
export function onPremCheckoutConnection(store: Store): CheckoutConnection | null | undefined {
  const enabled = process.env.ON_PREM_CHECKOUT_ENABLED
  if (store.hostname || enabled === undefined || enabled === '0') return undefined
  const secret = process.env.ON_PREM_CHECKOUT_SECRET
  const base = process.env.CORE_API_BASE_URL
  if (enabled !== '1' || store.tenantId !== 'default' || !base || !secret || !/^[0-9a-f]{64}$/.test(secret)) return null
  try {
    const url = new URL(base)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null
    return { url: new URL('/internal/on-prem/checkout', url).href, secret }
  } catch {
    return null
  }
}

const line = z.object({
  offer_id: z.string(),
  qty: z.number(),
  price: z.number().nullish(),
  total: z.number().nullish(),
})
const acceptedOrder = z.object({
  id: z.string(),
  status: z.string().regex(/^[a-z][a-z_]{0,31}$/),
  channel: z.literal('web').optional(),
  total: z.number(),
  currency: z.string().regex(/^[A-Z]{3}$/).nullish(),
  items: z.array(line).optional(),
  created_at: z.string().optional(),
  shipping_address_id: z.number().nullish(),
})

export async function submitOnPremCheckout(
  req: NextApiRequest, res: NextApiResponse, store: Store, connection: CheckoutConnection,
  order: Record<string, unknown>,
) {
  const { id } = order
  if (!validOnPremOrderId(id)) return res.status(400).json({ error: 'order_id_required' })

  const headers = new Headers({
    accept: 'application/json',
    'content-type': 'application/json',
    'Idempotency-Key': id,
    'X-1sell-Checkout-Secret': connection.secret,
  })
  if (req.headers.authorization !== undefined) {
    const bearer = buyerBearer(req)
    if (!bearer) return res.status(401).json({ error: 'order_session_required' })
    headers.set('authorization', bearer)
  } else {
    const session = readGuestOrderSession(req, store, id)
    if (!session) return res.status(403).json({ error: 'order_guest_session_required' })
    headers.set(guestOrderSessionHeader, session)
  }

  const { items, total, fulfillment_method, shipping, shipping_address_id,
    guest_email, guest_phone, sale_terms_acceptance } = order
  const body = {
    id, status: 'new', channel: 'web', items, total, fulfillment_method, shipping, shipping_address_id,
    guest_email, guest_phone, sale_terms_acceptance,
  }
  try {
    const response = await fetch(connection.url, {
      method: 'POST', headers, body: JSON.stringify(body), redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(12_000),
    })
    if (response.status < 400 && !response.ok) return res.status(502).json({ error: 'order_checkout_unavailable' })
    if (!response.ok) {
      if ([409, 422].includes(response.status)) {
        const failure = await response.json().catch(() => null)
        if (failure?.error?.code === 'insufficient_stock' || failure?.detail?.code === 'insufficient_stock') {
          return res.status(response.status).json({ error: 'insufficient_stock' })
        }
      }
      return res.status(response.status).json({ error: 'order_checkout_rejected' })
    }
    const created = acceptedOrder.parse(await response.json())
    if (created.id !== id) return res.status(502).json({ error: 'order_checkout_unavailable' })
    const version = response.headers.get('X-Sale-Terms-Version')
    if (version) res.setHeader('X-Sale-Terms-Version', version)
    return res.status(response.status).json(created)
  } catch {
    return res.status(502).json({ error: 'order_checkout_unavailable' })
  }
}
