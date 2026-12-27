import { merchantAddressId, readAdapterMethods } from '../checkout-adapters'
import type { StoreApi } from './store-api'

export function adapterUrl(store: StoreApi, path = '') {
  return new URL('/internal/v1/storefront/checkout-adapters' + path, store.coreBase('http://localhost:8080'))
}

export async function storefrontAdapterMethods(store: StoreApi | null, buyerToken?: string) {
  if (!store?.hostname) return null
  try {
    const request = { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000),
      ...(buyerToken && { headers: { authorization: `Bearer ${buyerToken}` } }) } as const
    const response = await store.fetchCore(adapterUrl(store).href, request)
    if (response.status === 404) return null
    if (response.ok) {
      const methods = readAdapterMethods(await response.json())
      const ordinary = methods.filter(method => method.kind !== 'shipping' || !method.addressSource)
      if (!buyerToken || ordinary.length === methods.length) return ordinary
      try {
        const base = store.coreBase('http://localhost:8080/api/v1/').replace(/\/?$/, '/')
        const addresses = await store.fetchCore(new URL('account/addresses', base).href, request)
        const saved: unknown = addresses.ok ? await addresses.json() : null
        if (Array.isArray(saved) && saved.some(value => merchantAddressId(value) !== undefined)) return methods
      } catch {
        // Other delivery options remain available if the address book cannot be read.
      }
      return ordinary
    }
  } catch {
    // A failed lookup does not advertise any optional adapter methods.
  }
  return []
}
