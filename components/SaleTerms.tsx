import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { documentLabels, type PrivacyNotice, type PublicSaleTermsState, type SaleTerms, type SaleTermsState } from '../lib/sale-terms'

const PolicyContext = createContext<{
  terms?: SaleTermsState
  privacy?: PrivacyNotice | null
}>({})

export function SaleTermsProvider({ children, terms, privacy }: {
  children: ReactNode
  terms?: SaleTermsState
  privacy?: PrivacyNotice | null
}) {
  const [state, setState] = useState<PublicSaleTermsState>()
  useEffect(() => {
    if (terms && privacy !== undefined) return
    const controller = new AbortController()
    const unavailable = { required: true, terms: null }
    const timeout = setTimeout(() => {
      controller.abort()
      setState(unavailable)
    }, 5000)
    fetch('/api/meta/sale-terms', { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error()
        return response.json()
      })
      .then((value: PublicSaleTermsState) => {
        if (!controller.signal.aborted) setState(value)
      })
      .catch(() => {
        if (!controller.signal.aborted) setState(unavailable)
      })
      .finally(() => clearTimeout(timeout))
    return () => {
      clearTimeout(timeout)
      controller.abort()
    }
  }, [terms, privacy])

  return <PolicyContext.Provider value={{
    terms: terms ?? state,
    privacy: privacy !== undefined ? privacy : state && (state.privacy ?? null),
  }}>{children}</PolicyContext.Provider>
}

export function useStorePolicies() {
  return useContext(PolicyContext)
}

export function PrivacyPolicyLink({ notice }: { notice: PrivacyNotice }) {
  return (
    <span className="store-privacy-notice">
      <a href={notice.url} target="_blank" rel="noopener noreferrer">Политика обработки персональных данных</a>
      {' '}<span>Редакция политики {notice.version}</span>
    </span>
  )
}

export function SellerTerms({ terms, current = false }: { terms: SaleTerms; current?: boolean }) {
  const { seller, documents, version } = terms
  return (
    <section>
      <h2>Продавец и условия продажи</h2>
      <p>{seller.name} · ИНН {seller.inn} · ОГРН / ОГРНИП {seller.registrationNumber}</p>
      <p>{seller.address} · {seller.email}</p>
      <ul>
        {(Object.keys(documentLabels) as Array<keyof typeof documentLabels>).map(key => (
          <li key={key}><a href={documents[key]} target="_blank" rel="noopener noreferrer">{documentLabels[key]}</a></li>
        ))}
      </ul>
      <p>{current ? 'Текущая версия условий' : 'Версия условий'} {version}</p>
    </section>
  )
}

export function SaleTermsConsent({ accepted, onChange }: { accepted: boolean; onChange: (value: boolean) => void }) {
  return (
    <label>
      <input type="checkbox" checked={accepted} onChange={event => onChange(event.target.checked)} />
      Принимаю оферту и условия оплаты, доставки и возврата
    </label>
  )
}
