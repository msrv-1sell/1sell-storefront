export const documentLabels = {
  offer: 'Публичная оферта',
  payment: 'Условия оплаты',
  delivery: 'Условия доставки',
  returns: 'Условия возврата',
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
export type PublicSaleTermsState = SaleTermsState & { privacy?: PrivacyNotice }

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
