export function isKnownLegalDraft(version: string) {
  return /^ru-2026-12-15\.[12]$/i.test(version.trim())
}

export function linksToKnownLegalDraft(url: string) {
  let decoded = url
  try { decoded = decodeURIComponent(url) } catch {}
  return /(?:^|[^a-z0-9])ru-2026-12-15\.[12](?![a-z0-9])/i.test(decoded)
}

export function isExistingOrderPage(path: string) {
  const pathname = path.replace(/\/$/, '') || '/'
  return ['/account', '/orders', '/order-status', '/checkout/return', '/order-placed'].includes(pathname) ||
    /^\/(?:agent-checkout\/quotes|orders|guest-orders)\/[^/]+$/.test(pathname)
}
export const storeUnavailableTitle = 'Витрина временно недоступна'
export const storeUnavailableText = 'Магазин пока не принимает новые данные покупателей. Ранее оформленные заказы доступны по действующей сессии.'
export const storeComplaintsLabel = 'Подать жалобу или обращение продавцу'
