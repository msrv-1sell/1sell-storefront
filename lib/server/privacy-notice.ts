import { z } from 'zod'
import type { PrivacyNotice } from '../sale-terms'
import type { Store } from './store-domain'

const notice = z.object({
  approvedBySeller: z.literal(true),
  version: z.string().trim().min(1).max(100),
  url: z.string().max(2048).regex(/^https:\/\/[^@\\\s/?#]+(?:[/?#][^\\\s]*)?$/i).url(),
})

export function storePrivacyNotice(store: Store | null): PrivacyNotice | null {
  const config = process.env.STORE_PRIVACY_NOTICES
  if (!store?.hostname || !config) return null

  try {
    const entries = JSON.parse(config)
    if (!entries || typeof entries !== 'object' || Array.isArray(entries) ||
        !Object.prototype.hasOwnProperty.call(entries, store.tenantId)) return null
    const { version, url } = notice.parse(entries[store.tenantId])
    return { version, url }
  } catch {
    return null
  }
}
