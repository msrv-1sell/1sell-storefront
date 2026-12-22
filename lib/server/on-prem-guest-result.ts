import { z } from 'zod'
import type { NextApiRequest, NextApiResponse } from 'next'
import { guestOrderSessionHeader, readGuestOrderSession, validOrderId } from './guest-order-session'
import type { StoreApi } from './store-api'

export const legacyBindingHeader = 'x-storefront-legacy-binding'

function readResult(store: StoreApi, id: string, session?: string) {
  const url = new URL(`/internal/on-prem/orders/${encodeURIComponent(id)}/checkout-result`,
    store.coreBase('http://localhost:8080/api/v1/', false))
  const headers = new Headers({ accept: 'application/json' })
  if (session) headers.set(guestOrderSessionHeader, session)
  return store.fetchCore(url.href, { headers, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(3_000) })
}

export async function legacyCheckoutBindingAvailable(store: StoreApi, attempt: string) {
  if (store.hostname || store.tenantId !== 'default' || !validOrderId(attempt)) return false
  try {
    const response = await readResult(store, attempt)
    if (response.status !== 404) return false
    return (await response.json())?.error?.code === 'checkout_result_not_found'
  } catch {
    return false
  }
}

const resultSchema = z.object({
  id: z.string(),
  status: z.string().regex(/^[a-z][a-z_]{0,31}$/),
  total: z.number().finite().nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/).nullable(),
  can_cancel: z.boolean(),
})

export async function serveOnPremGuestResult(req: NextApiRequest, res: NextApiResponse, store: StoreApi, id: string) {
  if (req.method !== 'GET') return res.status(405).end()
  const hidden = () => res.status(404).json({ error: 'order_not_found' })
  if (store.tenantId !== 'default' || !validOrderId(id)) return hidden()
  const session = readGuestOrderSession(req, store, id)
  if (!session) return hidden()
  try {
    const upstream = await readResult(store, id, session)
    if ([401, 403, 404].includes(upstream.status)) return hidden()
    if (!upstream.ok) return res.status(502).json({ error: 'order_result_unavailable' })
    const data = resultSchema.parse(await upstream.json())
    if (data.id !== id) return hidden()
    const version = upstream.headers.get('x-sale-terms-version')
    if (version) res.setHeader('X-Sale-Terms-Version', version)
    return res.json(data)
  } catch {
    return res.status(502).json({ error: 'order_result_unavailable' })
  }
}
