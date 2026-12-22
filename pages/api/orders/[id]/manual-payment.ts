import { onPremCheckoutConnection, serveOnPremOrderManualPayment, validOnPremOrderId } from '../../../../lib/server/on-prem-checkout'
import { withStore } from '../../../../lib/server/store-api'

export default withStore((req, res, store) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).end()
  }
  const connection = onPremCheckoutConnection(store)
  const { id } = req.query
  if (connection === undefined || !validOnPremOrderId(id)) return res.status(404).end()
  if (!connection) return res.status(503).json({ error: 'manual_payment_unavailable' })
  return serveOnPremOrderManualPayment(req, res, store, connection, id)
}, { buyerSession: true })
