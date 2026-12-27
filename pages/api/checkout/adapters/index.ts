import { storefrontAdapterMethods } from '../../../../lib/server/checkout-adapters'
import { storeSaleTerms } from '../../../../lib/server/sale-terms'
import { legalMode } from '../../../../lib/server/store-legal'
import { withStore } from '../../../../lib/server/store-api'

export default withStore(async (req, res, store) => {
  if (!store.hostname) return res.status(404).end()
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).end()
  }
  if (legalMode() !== 'pilot' && !(await storeSaleTerms(store)).terms) {
    return res.status(403).json({ error: 'store_legal_unavailable' })
  }
  return res.json({ methods: await storefrontAdapterMethods(store) })
})
