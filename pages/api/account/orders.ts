import { withStore } from '../../../lib/server/store-api'
import { forwardBuyerRequest } from '../../../lib/server/buyer-proxy'

export default withStore((req, res, store) => {
  const query = typeof req.query.limit === 'string' ? new URLSearchParams({ limit: req.query.limit }) : undefined
  return forwardBuyerRequest(req, res, store, 'account/orders', 'GET', query)
}, { buyerSession: true })
