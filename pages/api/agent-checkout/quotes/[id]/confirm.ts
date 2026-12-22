import { withStore } from '../../../../../lib/server/store-api'
import { forwardBuyerRequest } from '../../../../../lib/server/buyer-proxy'
import { acceptsTerms, storeSaleTerms } from '../../../../../lib/server/sale-terms'
import { legalMode } from '../../../../../lib/server/store-legal'

export default withStore(async (req, res, store) => {
  const { id } = req.query
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(id)) {
    return res.status(400).json({ error: 'Invalid quote ID' })
  }
  const path = `agent-checkout/quotes/${id}`
  if (req.method !== 'POST') {
    return forwardBuyerRequest(req, res, store, path + '/confirm', 'POST')
  }

  const policy = await storeSaleTerms(store)
  if (legalMode() !== 'pilot' && !policy.terms) {
    return res.status(403).json({ error: 'store_legal_unavailable' })
  }
  if (!policy.required) {
    return forwardBuyerRequest(req, res, store, path + '/confirm', 'POST', undefined, undefined, { saleTermsVersion: true })
  }

  const authorization = req.headers.authorization || ''
  if (!/^Bearer\s+\S+$/i.test(authorization) || /^Bearer\s+agent_/i.test(authorization)) {
    return res.status(401).json({ error: 'Требуется сессия покупателя' })
  }
  if (!acceptsTerms(policy.terms, req.body?.sale_terms_acceptance)) {
    return res.status(409).json({ error: 'Подтвердите действующую версию условий продажи' })
  }
  return forwardBuyerRequest(req, res, store, path + '/confirm', 'POST', undefined, {
    sale_terms_acceptance: { version: policy.terms.version },
  }, { saleTermsVersion: true })
}, { buyerSession: true })
