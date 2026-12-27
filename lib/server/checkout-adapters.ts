import { readAdapterMethods } from '../checkout-adapters'
import type { StoreApi } from './store-api'

export function adapterUrl(store: StoreApi, path = '') {
  return new URL('/internal/v1/storefront/checkout-adapters' + path, store.coreBase('http://localhost:8080'))
}

export async function storefrontAdapterMethods(store: StoreApi | null) {
  if (!store?.hostname) return null
  try {
    const response = await store.fetchCore(adapterUrl(store).href, {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000),
    })
    if (response.status === 404) return null
    if (response.ok) return readAdapterMethods(await response.json())
  } catch {
    // A failed lookup does not advertise any optional adapter methods.
  }
  return []
}
