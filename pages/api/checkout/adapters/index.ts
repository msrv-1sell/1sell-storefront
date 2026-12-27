import { storefrontAdapterMethods } from '../../../../lib/server/checkout-adapters'
import { storeSaleTerms } from '../../../../lib/server/sale-terms'
import { legalMode } from '../../../../lib/server/store-legal'
import { withStore } from '../../../../lib/server/store-api'
import { buyerCookie } from '../../../../lib/server/buyer-cookie'

export default withStore(async (req, res, store) => {
  if (!store.hostname) return res.status(404).end()
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).end()
  }
  if (legalMode() !== 'pilot' && !(await storeSaleTerms(store)).terms) {
    return res.status(403).json({ error: 'store_legal_unavailable' })
  }
  const buyer = buyerCookie(req)
  const expected = req.headers['x-storefront-buyer']
  if (expected !== undefined && expected !== (buyer?.revision ?? 'guest')) {
    return res.status(409).json({ error: 'buyer_session_changed' })
  }
  return res.json({ methods: await storefrontAdapterMethods(store, buyer?.token) })
})
