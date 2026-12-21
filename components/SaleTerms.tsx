import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { documentLabels, privacyPolicyLabels, type PrivacyNotice, type PublicSaleTermsState, type SaleTerms, type SaleTermsState, type StoreLegalAdmission } from '../lib/sale-terms'
import { storeUnavailableText, storeUnavailableTitle } from '../lib/legal-publication'

const PolicyContext = createContext<{
  terms?: SaleTermsState
  privacy?: PrivacyNotice | null
  complaints?: string | null
  legal?: StoreLegalAdmission
  pending: boolean
  optionalFeaturesAllowed: boolean
}>({ pending: false, optionalFeaturesAllowed: true })

const denied: StoreLegalAdmission = { collectionAllowed: false, checkoutAllowed: false }

export function SaleTermsProvider({ children, terms, privacy, complaints, legal, page }: {
  children: ReactNode
  terms?: SaleTermsState
  privacy?: PrivacyNotice | null
  complaints?: string | null
  legal?: StoreLegalAdmission
  page: string
}) {
  const [state, setState] = useState<{ page: string; value: PublicSaleTermsState | null }>()
  const [runtimeEnforced, setRuntimeEnforced] = useState(false)
  const live = state?.page === page ? state : undefined
  const enforced = Boolean(legal || runtimeEnforced)
  const knownPilot = privacy !== undefined && !enforced
  useEffect(() => {
    if (terms && knownPilot && !enforced) return
    let active: AbortController | undefined
    let disposed = false
    async function refresh() {
      if (active || document.visibilityState === 'hidden') return
      const request = new AbortController()
      active = request
      const timeout = setTimeout(() => request.abort(), 5000)
      try {
        const response = await fetch('/api/meta/sale-terms', { signal: request.signal, cache: 'no-store' })
        if (!response.ok) throw new Error()
        const value: PublicSaleTermsState = await response.json()
        if (!disposed) {
          setRuntimeEnforced(Boolean(value.legal))
          setState({ page, value })
        }
      } catch {
        if (!disposed) setState({ page, value: null })
      } finally {
        clearTimeout(timeout)
        active = undefined
      }
    }
    void refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('pageshow', refresh)
    document.addEventListener('visibilitychange', refresh)
    const timer = enforced ? setInterval(() => void refresh(), 15_000) : undefined
    return () => {
      disposed = true
      active?.abort()
      window.removeEventListener('focus', refresh)
      window.removeEventListener('pageshow', refresh)
      document.removeEventListener('visibilitychange', refresh)
      clearInterval(timer)
    }
  }, [enforced, knownPilot, page, terms])

  const pending = !live?.value && privacy === undefined && (!live || !enforced)
  const liveLegal = live ? (live.value ? live.value.legal : enforced ? denied : undefined)
    : legal ?? (enforced && pending ? denied : undefined)
  return <PolicyContext.Provider value={{
    terms: live?.value ?? (!live || knownPilot ? terms : undefined),
    privacy: live ? (live.value ? live.value.privacy ?? null : knownPilot ? privacy : null) : privacy,
    complaints: live ? (live.value?.complaints ?? (live.value ? null : complaints)) : complaints,
    legal: liveLegal,
    pending,
    optionalFeaturesAllowed: !pending && !liveLegal && (Boolean(live?.value) || knownPilot),
  }}>{children}</PolicyContext.Provider>
}

export function useStorePolicies() {
  return useContext(PolicyContext)
}

export function StoreUnavailable({ checkout = false }: { checkout?: boolean }) {
  return <section className="sf-container" style={{ paddingBlock: 24 }}>
    <h1>{checkout ? 'Оформление временно недоступно' : storeUnavailableTitle}</h1>
    <p>{checkout
      ? 'Не удалось подтвердить действующие условия продажи магазина.'
      : storeUnavailableText}</p>
  </section>
}

export function PrivacyPolicyLink({ notice, lang = 'ru' }: { notice: PrivacyNotice; lang?: 'ru' | 'en' }) {
  return (
    <span className="store-privacy-notice">
      <a href={notice.url} target="_blank" rel="noopener noreferrer">{privacyPolicyLabels[lang]}</a>
      {' '}<span>{lang === 'en' ? 'Policy version' : 'Редакция политики'} {notice.version}</span>
    </span>
  )
}

const englishDocumentLabels: typeof documentLabels = {
  offer: 'Public offer',
  payment: 'Payment terms',
  delivery: 'Delivery terms',
  returns: 'Return terms',
}

export function SellerTerms({ terms, current = false, lang = 'ru' }: {
  terms: SaleTerms; current?: boolean; lang?: 'ru' | 'en'
}) {
  const { seller, documents, version } = terms
  const links = lang === 'en' ? englishDocumentLabels : documentLabels
  const versionLabel = lang === 'en'
    ? (current ? 'Current terms version' : 'Terms version')
    : (current ? 'Текущая версия условий' : 'Версия условий')
  return (
    <section>
      <h2>{lang === 'en' ? 'Seller and terms of sale' : 'Продавец и условия продажи'}</h2>
      <p>{seller.name} · {lang === 'en' ? 'INN' : 'ИНН'} {seller.inn} · {lang === 'en' ? 'OGRN / OGRNIP' : 'ОГРН / ОГРНИП'} {seller.registrationNumber}</p>
      <p>{seller.address} · {seller.email}</p>
      <ul>
        {(Object.keys(documentLabels) as Array<keyof typeof documentLabels>).map(key => (
          <li key={key}><a href={documents[key]} target="_blank" rel="noopener noreferrer">{links[key]}</a></li>
        ))}
      </ul>
      <p>{versionLabel} {version}</p>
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
