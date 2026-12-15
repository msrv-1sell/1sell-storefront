import { withStore } from '../../../lib/server/store-api'
import { storeSaleTerms } from '../../../lib/server/sale-terms'
import { storePolicyProps } from '../../../lib/server/store-legal'

export default withStore(async (req, res, store) => {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).end()
  }
  const terms = await storeSaleTerms(store)
  const { privacyNotice, complaints, legal } = storePolicyProps(store, terms)
  return res.json({
    ...terms,
    ...(privacyNotice && { privacy: privacyNotice }),
    ...(complaints && { complaints }),
    ...(legal && { legal }),
  })
})
