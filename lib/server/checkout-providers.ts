import { checkoutProvidersSchema, emptyCheckoutProviders } from '../checkout-providers'
import type { StoreApi } from './store-api'

export function checkoutProviderUrl(store: StoreApi, path: 'providers' | 'shipping/quote') {
  const base = store.coreBase('http://localhost:8080/api/v1/')
  return new URL('checkout/' + path, base.endsWith('/') ? base : base + '/').toString()
}

export async function fetchCheckoutProviders(store: StoreApi) {
  try {
    const response = await store.fetchCore(checkoutProviderUrl(store, 'providers'), {
      headers: { accept: 'application/json' },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    })
    if (response.ok) return checkoutProvidersSchema.parse(await response.json())
  } catch {
    // The caller can keep using the built-in fulfillment methods.
  }
  return null
}

export async function storeCheckoutProviders(store: StoreApi | null) {
  if (!store?.hostname) return emptyCheckoutProviders
  return await fetchCheckoutProviders(store) ?? emptyCheckoutProviders
}
