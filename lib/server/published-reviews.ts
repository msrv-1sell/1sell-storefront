import { z } from 'zod'
import type { Store } from './store-domain'
import { storePrivacyNotice } from './privacy-notice'
import { canCollectStoreData } from './store-legal'

const configuration = z.object({
  onPrem: z.boolean().optional(),
  shops: z.record(z.string(), z.boolean()).optional(),
}).strict()

export function publishedReviewsStatus(store: Store) {
  if (!canCollectStoreData(store)) return 'forbidden'
  const value = process.env.STORE_PUBLISHED_REVIEWS
  if (!value) return 'disabled'
  try {
    const { onPrem, shops } = configuration.parse(JSON.parse(value))
    if (!store.hostname) return onPrem === true ? 'on_prem' : 'disabled'
    if (shops?.[store.tenantId] !== true) return 'disabled'
    return storePrivacyNotice(store) ? 'shop' : 'forbidden'
  } catch {
    return 'disabled'
  }
}
