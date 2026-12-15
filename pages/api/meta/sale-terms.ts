import { withStore } from '../../../lib/server/store-api'
import { storeSaleTerms } from '../../../lib/server/sale-terms'
import { storePrivacyNotice } from '../../../lib/server/privacy-notice'

export default withStore(async (req, res, store) => {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).end()
  }
  const terms = await storeSaleTerms(store)
  const privacy = storePrivacyNotice(store)
  return res.json(privacy ? { ...terms, privacy } : terms)
})
