import { serveOnPremGuestResult } from '../../../lib/server/on-prem-guest-result'
import { withStore } from '../../../lib/server/store-api'
import { forwardBuyerRequest } from '../../../lib/server/buyer-proxy'
import { legalMode } from '../../../lib/server/store-legal'

const acceptanceHeader = { saleTermsVersion: true } as const

export default withStore((req, res, store) => {
  const { id, token } = req.query
  if (typeof id !== 'string' || !id || id === '.' || id === '..') {
    return res.status(400).json({ error: 'order_id required' })
  }
  if (token !== undefined) {
    if (legalMode() !== 'pilot') return res.status(403).json({ error: 'Guest order link unavailable' })
    if (typeof token !== 'string' || !token) {
      return res.status(400).json({ error: 'Invalid guest token' })
    }
    return forwardBuyerRequest(req, res, store, `guest-orders/${encodeURIComponent(id)}`, 'GET',
      new URLSearchParams({ token }), undefined, acceptanceHeader)
  }
  if (!store.hostname && req.headers.authorization === undefined) return serveOnPremGuestResult(req, res, store, id)
  const hasBearer = /^Bearer\s+\S+$/i.test(req.headers.authorization || '')
  return forwardBuyerRequest(req, res, store, `orders/${encodeURIComponent(id)}`, 'GET',
    undefined, undefined, hasBearer ? acceptanceHeader : undefined)
}, { buyerSession: true })
