export const quotePriceChanged = 'checkout_shipping_quote_price_changed'
export const quoteAddressChanged = 'checkout_shipping_quote_address_changed'

function hasApiError(payload: unknown, code: string): boolean {
  if (!payload || typeof payload !== 'object') return false
  const { error, detail } = payload as { error?: unknown; detail?: unknown }
  return [error, detail].some(value =>
    value === code ||
    (value !== null && typeof value === 'object' && 'code' in value && value.code === code),
  )
}

export function isInsufficientStockResponse(payload: unknown): boolean {
  return hasApiError(payload, 'insufficient_stock')
}

export function isQuotePriceChangedResponse(payload: unknown): boolean {
  return hasApiError(payload, quotePriceChanged)
}

export function isQuoteAddressChangedResponse(payload: unknown): boolean {
  return hasApiError(payload, quoteAddressChanged)
}
