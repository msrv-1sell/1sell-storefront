import { withStore } from '../../../lib/server/store-api'
import { forwardBuyerRequest } from '../../../lib/server/buyer-proxy'
import { storeSaleTerms } from '../../../lib/server/sale-terms'
import { legalMode } from '../../../lib/server/store-legal'

export default withStore(async (req, res, store) => {
  if (req.method === 'POST' && legalMode() !== 'pilot' && !(await storeSaleTerms(store)).terms) {
    return res.status(403).json({ error: 'store_legal_unavailable' })
  }
  const body = req.body === '' ? undefined : req.body
  return forwardBuyerRequest(req, res, store, 'agent-checkout/grants', 'POST', undefined, body)
}, { buyerSession: true })
