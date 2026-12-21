import { onPremCheckoutConnection, readOnPremCheckoutOptions } from '../../../lib/server/on-prem-checkout'
import { withStore } from '../../../lib/server/store-api'

export default withStore(async (req, res, store) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).end()
  }
  const connection = onPremCheckoutConnection(store)
  if (connection === undefined) return res.status(404).end()
  const options = await readOnPremCheckoutOptions(connection)
  if (!options) return res.status(503).json({ error: 'manual_payment_settings_unavailable' })
  return res.status(200).json(options)
})
