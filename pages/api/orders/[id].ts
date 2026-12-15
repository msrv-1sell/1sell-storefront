import { withStore } from '../../../lib/server/store-api'
import { forwardBuyerRequest } from '../../../lib/server/buyer-proxy'

const acceptanceHeader = { saleTermsVersion: true } as const

export default withStore((req, res, store) => {
  const { id, token } = req.query
  if (typeof id !== 'string' || !id || id === '.' || id === '..') {
    return res.status(400).json({ error: 'order_id required' })
  }
  if (token !== undefined) {
    if (typeof token !== 'string' || !token) {
      return res.status(400).json({ error: 'Invalid guest token' })
    }
    return forwardBuyerRequest(req, res, store, `guest-orders/${encodeURIComponent(id)}`, 'GET',
      new URLSearchParams({ token }), undefined, acceptanceHeader)
  }
  const hasBearer = /^Bearer\s+\S+$/i.test(req.headers.authorization || '')
  return forwardBuyerRequest(req, res, store, `orders/${encodeURIComponent(id)}`, 'GET',
    undefined, undefined, hasBearer ? acceptanceHeader : undefined)
})
