import { PrivacyPolicyLink, SaleTermsConsent, SellerTerms, useStorePolicies } from '../../../components/SaleTerms'
import { formatSaleAmount, readAcceptedSaleTermsVersion, type SaleTermsState, type StorePolicyProps } from '../../../lib/sale-terms'
import { storePolicyProps } from '../../../lib/server/store-legal'
import { storeSaleTerms } from '../../../lib/server/sale-terms'
import { createStoreApi } from '../../../lib/server/store-api'
import { resolveStoreWithCore } from '../../../lib/server/store-domain'
import type { GetServerSideProps } from 'next'
import { useEffect, useState } from 'react'
import Header from '../../../components/Header'
import RefundSummary, { type RefundAmounts } from '../../../components/RefundSummary'
import { buyerFetch, buyerLoginHref, orderHistoryLoginHref, useBuyerRevision } from '../../../lib/buyer-session'

type Quote = {
  tenant_id: string
  items: Array<{ offer_id: string; sku: string; qty: string; unit_price: string; total: string }>
  currency: string
  subtotal: string
  discount: string
  delivery: string
  fees: string
  total: string
  expires_at: string
  status: 'pending' | 'confirmed'
}

function quoteError(status: number) {
  switch (status) {
    case 401: return 'Сессия истекла. Войдите, чтобы открыть расчёт.'
    case 404: return 'Расчёт недоступен для этого покупателя.'
    case 409: return 'Условия изменились. Попросите агента создать новый расчёт.'
    case 410: return 'Срок действия расчёта истёк.'
    default: return 'Не удалось обработать расчёт. Попробуйте ещё раз.'
  }
}

type Purchase = {
  order_id: string
  payment_status: string
  next_action: { type: string; redirect_url?: string | null } | null
  refund_summary?: RefundAmounts | null
  pickup_address?: string | null
}

function paymentHref(purchase?: Purchase) {
  const action = purchase?.next_action
  if (purchase?.payment_status !== 'requires_action' || action?.type !== 'redirect' ||
      typeof action.redirect_url !== 'string' || !/^https:\/\//i.test(action.redirect_url)) return
  try {
    const url = new URL(action.redirect_url)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch {
    return
  }
}

function PurchaseStatus({ endpoint, revision, login, acceptedVersion, checkoutAllowed, quoteExpired = false }: {
  endpoint: string; revision: string; login: string; acceptedVersion?: string; checkoutAllowed: boolean; quoteExpired?: boolean
}) {
  const [retryCount, setRevision] = useState(0)
  const [result, setResult] = useState<{ purchase?: Purchase; status?: number; acceptedVersion?: string }>()

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const response = await buyerFetch(endpoint, revision, { method: 'GET', signal: controller.signal })
        const version = readAcceptedSaleTermsVersion(response.headers)
        const result = response.ok
          ? { purchase: await response.json(), acceptedVersion: version }
          : { status: response.status }
        if (!controller.signal.aborted) setResult(result)
      } catch {
        if (!controller.signal.aborted) setResult({ status: 502 })
      }
    }
    void load()
    return () => controller.abort()
  }, [endpoint, revision, retryCount])

  const version = result?.acceptedVersion ?? acceptedVersion
  const purchase = result?.purchase
  const redirect = paymentHref(purchase)
  const pickup = result?.acceptedVersion && typeof purchase?.pickup_address === 'string'
    ? purchase.pickup_address.trim() : undefined
  return (
    <section>
      {version && result?.status !== 401 && result?.status !== 403 &&
        <p>Принята версия условий {version}</p>}
      {!result && <p role="status">Проверяем статус покупки…</p>}
      {result?.status === 404 && <p role="status">{quoteExpired
        ? 'Заказ по этому расчёту недоступен.'
        : checkoutAllowed ? 'Ожидаем, когда агент оформит заказ.' : 'Новые заказы по поручению сейчас недоступны.'}</p>}
      {result?.status === 401 && <p role="status"><a href={login}>Войдите</a>, чтобы проверить покупку.</p>}
      {result?.status && result.status !== 401 && result.status !== 404 &&
        <p role="status">Не удалось проверить статус покупки. Попробуйте ещё раз.</p>}
      {purchase && (
        <>
          <p role="status">{purchase.payment_status === 'succeeded' ? 'Оплата подтверждена' :
            `Статус платежа: ${purchase.payment_status}`}</p>
          <RefundSummary summary={purchase.refund_summary} />
          {redirect && <p><a href={redirect} target="_blank" rel="noopener noreferrer">Перейти к оплате</a></p>}
          <p>Заказ №{purchase.order_id}</p>
          {pickup && <dl><dt>Адрес самовывоза</dt><dd style={{ overflowWrap: 'anywhere' }}>{pickup}</dd></dl>}
          <p><a href={`/orders/${encodeURIComponent(purchase.order_id)}`}>Открыть заказ</a></p>
        </>
      )}
      <button type="button" disabled={!result} onClick={() => {
        setResult(undefined)
        setRevision(value => value + 1)
      }}>Обновить статус</button>
    </section>
  )
}

function BuyerQuote({ id, revision, login, saleTerms }: { id: string; revision: string; login: string; saleTerms?: SaleTermsState }) {
  const { legal, privacy } = useStorePolicies()
  const [acceptedTerms, setAcceptedTerms] = useState<string>()
  const [acceptedVersion, setAcceptedVersion] = useState<string>()

  const [quote, setQuote] = useState<Quote>()
  const [status, setStatus] = useState<number>()
  const [expired, setExpired] = useState(false)
  const [busy, setBusy] = useState(false)
  const terms = saleTerms?.terms?.tenantId === quote?.tenant_id ? saleTerms?.terms : null
  const termsKey = terms ? JSON.stringify([terms.tenantId, terms.version]) : undefined
  const accepted = termsKey !== undefined && acceptedTerms === termsKey
  const checkoutAllowed = legal?.checkoutAllowed !== false
  const canConfirm = checkoutAllowed && (!saleTerms?.required || accepted)
  const endpoint = `/api/agent-checkout/quotes/${encodeURIComponent(id)}`

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const response = await buyerFetch(endpoint, revision, { signal: controller.signal })
        if (response.ok) {
          const data = await response.json()
          if (!controller.signal.aborted) {
            const version = readAcceptedSaleTermsVersion(response.headers)
            if (version) setAcceptedVersion(version)
            setQuote(data)
          }
        } else if (!controller.signal.aborted) {
          setStatus(response.status)
        }
      } catch {
        if (!controller.signal.aborted) setStatus(502)
      }
    }
    void load()
    return () => controller.abort()
  }, [endpoint, revision])

  const expiresAt = quote?.expires_at
  useEffect(() => {
    if (!expiresAt || quote?.status !== 'pending') return
    const timeout = setTimeout(() => setExpired(true), Math.max(0, Date.parse(expiresAt) - Date.now()))
    return () => clearTimeout(timeout)
  }, [expiresAt, quote?.status])

  async function confirm() {
    if (!quote || busy || !canConfirm) return
    if (Date.parse(quote.expires_at) <= Date.now()) {
      setExpired(true)
      return
    }
    setBusy(true)
    setStatus(undefined)
    try {
      const response = await buyerFetch(endpoint + '/confirm', revision, {
        method: 'POST',
        ...(terms && {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sale_terms_acceptance: { tenantId: terms.tenantId, version: terms.version } }),
        }),
      })
      if (response.ok) {
        const version = readAcceptedSaleTermsVersion(response.headers)
        if (version) setAcceptedVersion(version)
        setQuote(await response.json())
      } else {
        if (response.status === 409) setAcceptedTerms(undefined)
        setStatus(response.status)
      }
    } catch {
      setStatus(502)
    } finally {
      setBusy(false)
    }
  }

  const quoteExpired = status === 410 || quote?.status === 'pending' && (
    expired || !(Date.parse(quote.expires_at) > Date.now())
  )
  const denied = status === 401 || status === 403 || status === 404
  const error = denied ? status : quoteExpired ? 410 : status
  if (denied || quoteExpired || !quote) {
    return (
      <>
        <p role="status">{error ? quoteError(error) : 'Загружаем расчёт…'}</p>
        {status === 401 && <a href={login}>Войти</a>}
        {error === 410 && <PurchaseStatus endpoint={endpoint + '/purchase'} revision={revision} login={login}
          checkoutAllowed={checkoutAllowed} quoteExpired />}
      </>
    )
  }

  const amount = (value: string) => saleTerms?.required ? formatSaleAmount(value, quote.currency) : `${value} ${quote.currency}`
  return (
    <>
      <p>Магазин {quote.tenant_id}</p>
      <p>Получение самовывозом</p>
      <ul>
        {quote.items.map(item => (
          <li key={item.offer_id}>{item.sku || item.offer_id} · {item.qty} × {amount(item.unit_price)} · {amount(item.total)}</li>
        ))}
      </ul>
      <dl>
        <dt>Товары</dt><dd>{amount(quote.subtotal)}</dd>
        <dt>Скидка</dt><dd>{amount(quote.discount)}</dd>
        <dt>Доставка</dt><dd>{amount(quote.delivery)}</dd>
        {quote.status === 'pending' && terms?.shipping?.pickup &&
          <><dt>Адрес самовывоза</dt><dd>{terms.shipping.pickup}</dd></>}
        <dt>Сборы</dt><dd>{amount(quote.fees)}</dd>
        <dt>Итого</dt><dd>{amount(quote.total)}</dd>
      </dl>
      {quote.status === 'pending' && <p>Действует до {new Date(quote.expires_at).toLocaleString('ru-RU')}</p>}
      {checkoutAllowed && terms && quote.status === 'pending' && status !== 409 && <>
        <SellerTerms terms={terms} />
        {legal && privacy && <p><PrivacyPolicyLink notice={privacy} /></p>}
        <SaleTermsConsent accepted={accepted} onChange={value => setAcceptedTerms(value ? termsKey : undefined)} />
      </>}
      {(!checkoutAllowed || saleTerms?.required && !terms) && quote.status === 'pending' &&
        <p role="status">Условия продажи для этого магазина недоступны.</p>}
      {error && <p role="status">{quoteError(error)}</p>}
      {quote.status === 'confirmed' ? (
        <>
          <p>Покупка подтверждена.</p>
          <PurchaseStatus endpoint={endpoint + '/purchase'} revision={revision} login={login} acceptedVersion={acceptedVersion} checkoutAllowed={checkoutAllowed} />
        </>
      ) : checkoutAllowed && !expired && status !== 409 && (
        <button type="button" onClick={confirm} disabled={busy || !canConfirm}>Подтвердить покупку на {amount(quote.total)}</button>
      )}
    </>
  )
}

type QuoteProps = StorePolicyProps & { id: string; saleTerms?: SaleTermsState }

export default function QuotePage({ id, saleTerms }: QuoteProps) {
  const revision = useBuyerRevision()
  const { legal, terms } = useStorePolicies()
  const login = legal?.checkoutAllowed === false ? orderHistoryLoginHref()
    : buyerLoginHref(`/agent-checkout/quotes/${encodeURIComponent(id)}`)
  return (
    <>
      <Header />
      <main style={{ maxWidth: 900, margin: '0 auto', padding: 16 }}>
        <h1>Подтверждение покупки</h1>
        {revision === undefined && <p>Загружаем расчёт…</p>}
        {revision === null && <p><a href={login}>Войдите</a>, чтобы открыть расчёт.</p>}
        {revision && <BuyerQuote key={JSON.stringify([id, revision])} id={id} revision={revision} login={login} saleTerms={legal ? terms : saleTerms} />}
      </main>
    </>
  )
}

export const getServerSideProps: GetServerSideProps<QuoteProps> = async ({ params, req, res }) => {
  const id = params?.id
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(id)) return { notFound: true }
  res.setHeader('Cache-Control', 'private, no-store')
  const store = await resolveStoreWithCore(req?.headersDistinct?.host ?? req?.headers.host)
  if (!store) return { notFound: true }
  const saleTerms = await storeSaleTerms(createStoreApi(store))
  return { props: { id, saleTerms, ...storePolicyProps(store, saleTerms) } }
}
