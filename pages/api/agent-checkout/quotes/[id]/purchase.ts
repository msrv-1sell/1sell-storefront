import { withStore } from '../../../../../lib/server/store-api'
import { forwardBuyerRequest } from '../../../../../lib/server/buyer-proxy'
import { setQuoteAcceptanceHeader } from '../../../../../lib/server/sale-terms'

export default withStore((req, res, store) => {
  res.setHeader('Cache-Control', 'private, no-store')
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method Not Allowed' })
  }

  const { id } = req.query
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(id)) {
    return res.status(400).json({ error: 'Invalid quote ID' })
  }
  const authorization = req.headers.authorization || ''
  if (!/^Bearer\s+\S+$/i.test(authorization) || /^Bearer\s+agent_/i.test(authorization)) {
    return res.status(401).json({ error: 'Buyer session required' })
  }
  return forwardBuyerRequest(req, res, store, `agent-checkout/quotes/${id}/purchase`, 'GET', undefined, undefined, {
    saleTermsVersion: true,
    onMissingSaleTermsVersion: () => setQuoteAcceptanceHeader(res, store.tenantId, id),
  })
}, { buyerSession: true })
