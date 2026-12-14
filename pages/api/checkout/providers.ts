import { fetchCheckoutProviders } from '../../../lib/server/checkout-providers'
import { withStore } from '../../../lib/server/store-api'

export default withStore(async (req, res, store) => {
  if (!store.hostname) return res.status(404).end()
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).end()
  }

  const providers = await fetchCheckoutProviders(store)
  if (!providers) return res.status(503).json({ error: 'checkout_providers_unavailable' })
  return res.json(providers)
})
