import { withStore } from '../../../../../lib/server/store-api'
import { forwardBuyerRequest } from '../../../../../lib/server/buyer-proxy'

export default withStore((req, res, store) => {
  const { id } = req.query
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(id)) {
    return res.status(400).json({ error: 'Invalid grant ID' })
  }
  return forwardBuyerRequest(req, res, store, `agent-checkout/grants/${id}/revoke`, 'POST')
}, { buyerSession: true })
