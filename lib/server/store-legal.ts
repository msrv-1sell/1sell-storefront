import type { SaleTermsState, StorePolicyProps } from '../sale-terms'
import { storeComplaintsUrl, storePrivacyNotice } from './privacy-notice'
import type { Store } from './store-domain'
import { storeComplaintsLabel, storeUnavailableText, storeUnavailableTitle } from '../legal-publication'

export function legalMode() {
  const mode = process.env.SAAS_LEGAL_MODE
  if (mode === undefined || mode === 'pilot') return 'pilot'
  return mode === 'required' ? 'required' : 'invalid'
}

export function legacyPaymentMethodsAllowed() {
  return legalMode() === 'pilot' && process.env.SAAS_VERIFIED_DOMAINS === undefined && !process.env.SAAS_SELF_SERVICE_DOMAIN
}

export function canCollectStoreData(store: Store | null) {
  const mode = legalMode()
  return mode === 'pilot' || (mode === 'required' && Boolean(storePrivacyNotice(store)))
}

export function storePolicyProps(store: Store | null, terms?: SaleTermsState): StorePolicyProps {
  const privacyNotice = storePrivacyNotice(store)
  const complaints = storeComplaintsUrl(store)
  const mode = legalMode()
  const collectionAllowed = mode === 'required' && Boolean(privacyNotice)
  return {
    privacyNotice, complaints,
    ...(mode !== 'pilot' && { legal: { collectionAllowed, checkoutAllowed: collectionAllowed && Boolean(terms?.terms) } }),
  }
}

export function isExistingOrderApi(path: string, method: string) {
  if (method === 'GET') {
    return ['/api/orders', '/api/account/orders', '/api/orders/checkout/result'].includes(path) ||
      /^\/api\/orders\/[^/]+(?:\/checkout\/payment)?$/.test(path) ||
      /^\/api\/agent-checkout\/quotes\/[^/]+(?:\/purchase)?$/.test(path)
  }
  return method === 'POST' && (
    /^\/api\/orders\/[^/]+\/(?:cancel|checkout\/payment)$/.test(path) ||
    /^\/api\/agent-checkout\/grants\/[^/]+\/revoke$/.test(path)
  )
}

export function storeUnavailableHtml(store: Store) {
  const complaints = storeComplaintsUrl(store)
  const href = complaints?.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${storeUnavailableTitle}</title></head>
<body style="font:1rem/1.5 system-ui,sans-serif;color:#111827;margin:0">
<main style="max-width:42rem;margin:auto;padding:1rem;overflow-wrap:anywhere">
<h1>${storeUnavailableTitle}</h1><p>${storeUnavailableText}</p>
<p><a href="/account#tab=orders">Мои заказы</a></p>
${href ? `<p><a href="${href}" target="_blank" rel="noopener noreferrer">${storeComplaintsLabel}</a></p>` : ''}
</main></body></html>`
}
