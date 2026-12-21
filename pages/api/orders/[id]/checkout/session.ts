import { prepareGuestOrderSession, validOrderId } from '../../../../../lib/server/guest-order-session'
import { withStore } from '../../../../../lib/server/store-api'
import { onPremCheckoutConnection, validOnPremOrderId } from '../../../../../lib/server/on-prem-checkout'
import { storeSaleTerms } from '../../../../../lib/server/sale-terms'
import { legalMode } from '../../../../../lib/server/store-legal'

export default withStore(async (req, res, store) => {
  const onPremCheckout = onPremCheckoutConnection(store)
  if (!store.hostname && onPremCheckout === undefined) return res.status(404).end()
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).end()
  }
  if (req.headers['x-requested-with'] !== 'storefront') return res.status(403).end()
  if (!validOrderId(req.query.id)) return res.status(400).end()
  if (onPremCheckout === null) return res.status(503).json({ error: 'order_checkout_unavailable' })
  if (onPremCheckout && !validOnPremOrderId(req.query.id)) return res.status(400).end()
  if (onPremCheckout && req.headers.authorization !== undefined) return res.status(400).end()
  if (legalMode() !== 'pilot' && !(await storeSaleTerms(store)).terms) {
    return res.status(403).json({ error: 'store_legal_unavailable' })
  }
  if (!req.headers.authorization) prepareGuestOrderSession(req, res, store, req.query.id)
  return res.status(204).end()
})
