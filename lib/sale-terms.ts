export const documentLabels = {
  offer: 'Публичная оферта',
  payment: 'Условия оплаты',
  delivery: 'Условия доставки',
  returns: 'Условия возврата',
}

export const privacyPolicyLabels = {
  ru: 'Политика обработки персональных данных',
  en: 'Privacy policy',
}

export type SaleTerms = {
  tenantId: string
  version: string
  seller: { name: string; inn: string; registrationNumber: string; address: string; email: string }
  documents: Record<keyof typeof documentLabels, string>
  shipping?: {
    delivery: { fee: string; description: string | null } | null
    pickup: string | null
  }
}

export type SaleTermsState = { terms: SaleTerms | null; required: boolean }

export type PrivacyNotice = { version: string; url: string }
export type StoreLegalAdmission = { collectionAllowed: boolean; checkoutAllowed: boolean }
export type PublicSaleTermsState = SaleTermsState & {
  privacy?: PrivacyNotice
  complaints?: string
  legal?: StoreLegalAdmission
}
export type StorePolicyProps = {
  privacyNotice?: PrivacyNotice | null
  complaints?: string | null
  legal?: StoreLegalAdmission
}

export function formatSaleAmount(value: number | string, currency = 'RUB') {
  return new Intl.NumberFormat('ru-RU', { style: 'currency', currency }).format(Number(value))
}

export function readAcceptedSaleTermsVersion(headers?: Headers) {
  const value = headers?.get('X-Sale-Terms-Version')
  if (!value) return undefined
  try {
    return decodeURIComponent(value)
  } catch {
    return undefined
  }
}

export type SaleTermsReceipt = { version: string; seller: string; total?: number }

export function readStoredSaleTermsReceipt(id: string): SaleTermsReceipt | undefined {
  try {
    const saved = sessionStorage.getItem(`sale-terms:order:${id}`)
    if (!saved) return
    const receipt = JSON.parse(saved)
    if ((receipt?.id === undefined || receipt.id === id) &&
        typeof receipt?.version === 'string' && receipt.version.trim() &&
        typeof receipt.seller === 'string' && receipt.seller.trim()) {
      return {
        version: receipt.version, seller: receipt.seller,
        total: Number.isFinite(receipt.total) ? receipt.total : undefined,
      }
    }
  } catch {
    // Order status can still be fetched without browser storage.
  }
}
