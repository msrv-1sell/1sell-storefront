import { withStore } from '../../../../../lib/server/store-api'
import { forwardBuyerRequest } from '../../../../../lib/server/buyer-proxy'

import { setConfirmedQuoteAcceptanceHeader } from '../../../../../lib/server/sale-terms'

export default withStore((req, res, store) => {
  const { id } = req.query
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(id)) {
    return res.status(400).json({ error: 'Invalid quote ID' })
  }
  if (req.method === 'GET' && /^Bearer\s+agent_/i.test(req.headers.authorization || '')) {
    res.setHeader('Cache-Control', 'private, no-store')
    return res.status(401).json({ error: 'Buyer session required' })
  }
  return forwardBuyerRequest(req, res, store, `agent-checkout/quotes/${id}`, 'GET', undefined, undefined, {
    saleTermsVersion: true,
    onMissingSaleTermsVersion: output => setConfirmedQuoteAcceptanceHeader(res, store.tenantId, id, output),
  })
}, { buyerSession: true })
