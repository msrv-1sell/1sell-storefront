import { shippingQuoteRequestSchema, shippingQuoteSchema } from '../../../../lib/checkout-providers'
import { checkoutProviderUrl } from '../../../../lib/server/checkout-providers'
import { withStore } from '../../../../lib/server/store-api'
import { storeSaleTerms } from '../../../../lib/server/sale-terms'
import { legalMode } from '../../../../lib/server/store-legal'

export const config = { api: { bodyParser: { sizeLimit: '32kb' } } }

export default withStore(async (req, res, store) => {
  if (!store.hostname) return res.status(404).end()
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).end()
  }
  if (req.headers['x-requested-with'] !== 'storefront') return res.status(403).end()
  if (legalMode() !== 'pilot' && !(await storeSaleTerms(store)).terms) {
    return res.status(403).json({ error: 'store_legal_unavailable' })
  }
  const request = shippingQuoteRequestSchema.safeParse(req.body)
  if (!request.success) return res.status(422).json({ error: 'invalid_shipping_quote_request' })

  try {
    const upstream = await store.fetchCore(checkoutProviderUrl(store, 'shipping/quote'), {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify(request.data),
      cache: 'no-store',
    })
    if (upstream.ok) return res.json(shippingQuoteSchema.parse(await upstream.json()))
    if ([409, 422, 429].includes(upstream.status)) {
      const retryAfter = upstream.headers?.get('Retry-After')
      if (upstream.status === 429 && retryAfter && /^\d{1,5}$/.test(retryAfter)) res.setHeader('Retry-After', retryAfter)
      return res.status(upstream.status).json({ error: 'shipping_quote_rejected' })
    }
  } catch {
    // Do not surface internal provider or transport information.
  }
  return res.status(503).json({ error: 'shipping_quote_unavailable' })
})
