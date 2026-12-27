import { adapterChoiceKey, adapterQuote, adapterQuoteInput } from '../../../../lib/checkout-adapters'
import { adapterUrl } from '../../../../lib/server/checkout-adapters'
import { storeSaleTerms } from '../../../../lib/server/sale-terms'
import { legalMode } from '../../../../lib/server/store-legal'
import { withStore } from '../../../../lib/server/store-api'
import { buyerCookie } from '../../../../lib/server/buyer-cookie'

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

  const input = adapterQuoteInput.safeParse(req.body)
  if (!input.success) return res.status(422).json({ error: 'shipping_quote_rejected' })
  const saved = 'address_id' in input.data.destination
  const headers: Record<string, string> = { accept: 'application/json', 'content-type': 'application/json' }
  if (saved) {
    const buyer = buyerCookie(req)
    if (!buyer) return res.status(401).json({ error: 'shipping_quote_rejected' })
    const site = req.headers['sec-fetch-site']
    if (site !== undefined && site !== 'same-origin') return res.status(403).end()
    if (req.headers['x-storefront-buyer'] !== buyer.revision) {
      return res.status(409).json({ error: 'buyer_session_changed' })
    }
    headers.authorization = `Bearer ${buyer.token}`
  }
  try {
    const response = await store.fetchCore(adapterUrl(store, '/shipping/quotes').href, {
      method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000),
      headers,
      body: JSON.stringify(input.data),
    })
    if (response.ok) {
      const quote = adapterQuote.parse(await response.json())
      if (adapterChoiceKey(input.data) === adapterChoiceKey(quote)) return res.json(quote)
    }
    if ([409, 422, 429].includes(response.status)) return res.status(response.status).json({ error: 'shipping_quote_rejected' })
    if (saved && [401, 403, 404].includes(response.status)) {
      return res.status(response.status).json({ error: 'shipping_quote_rejected' })
    }
  } catch {
    // Raw upstream errors can contain customer addresses.
  }
  return res.status(503).json({ error: 'shipping_quote_unavailable' })
})
