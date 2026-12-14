import { checkoutProvidersSchema, emptyCheckoutProviders } from '../checkout-providers'
import type { StoreApi } from './store-api'

export function checkoutProviderUrl(store: StoreApi, path: 'providers' | 'shipping/quote') {
  const base = store.coreBase('http://localhost:8080/api/v1/')
  return new URL('checkout/' + path, base.endsWith('/') ? base : base + '/').toString()
}

export async function storeCheckoutProviders(store: StoreApi | null) {
  if (!store?.hostname) return emptyCheckoutProviders
  try {
    const response = await store.fetchCore(checkoutProviderUrl(store, 'providers'), {
      headers: { accept: 'application/json' },
      cache: 'no-store',
      redirect: 'error',
    })
    if (response.ok) return checkoutProvidersSchema.parse(await response.json())
  } catch {
    // Keep the established checkout available when Core has no usable provider settings.
  }
  return emptyCheckoutProviders
}
