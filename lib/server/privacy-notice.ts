import { z } from 'zod'
import type { PrivacyNotice } from '../sale-terms'
import type { Store } from './store-domain'
import { isKnownLegalDraft, linksToKnownLegalDraft } from '../legal-publication'

export const safePublicHttpsUrl = z.string().max(2048).regex(/^https:\/\/[^@\\\s/?#]+(?:[/?#][^\\\s]*)?$/i)
  .url().refine(url => !linksToKnownLegalDraft(url))

const notice = z.object({
  approvedBySeller: z.literal(true),
  version: z.string().trim().min(1).max(100).refine(version => !isKnownLegalDraft(version)),
  url: safePublicHttpsUrl,
})
const complaints = z.object({ approvedBySeller: z.literal(true), url: safePublicHttpsUrl })

function approvedEntry<T>(store: Store | null, config: string | undefined, schema: z.ZodType<T>): T | null {
  if (!store?.hostname || !config) return null

  try {
    const entries = JSON.parse(config)
    if (!entries || typeof entries !== 'object' || Array.isArray(entries) ||
        !Object.prototype.hasOwnProperty.call(entries, store.tenantId)) return null
    return schema.parse(entries[store.tenantId])
  } catch {
    return null
  }
}

export function storePrivacyNotice(store: Store | null): PrivacyNotice | null {
  const entry = approvedEntry(store, process.env.STORE_PRIVACY_NOTICES, notice)
  return entry && { version: entry.version, url: entry.url }
}

export function storeComplaintsUrl(store: Store | null): string | null {
  const entry = approvedEntry(store, process.env.STORE_COMPLAINT_CONTACTS, complaints)
  return entry?.url ?? null
}
