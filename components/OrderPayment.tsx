import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useBuyerToken } from '../lib/buyer-session'
import { readAcceptedSaleTermsVersion, type SaleTermsReceipt } from '../lib/sale-terms'
import RefundSummary, { type RefundAmounts } from './RefundSummary'

type Payment = {
  order_id: string
  amount: string | number
  currency: string
  payment_status: string
  reservation_state: string
  next_action: { type: 'redirect'; redirect_url: string } | null
  refund_summary?: RefundAmounts | null
}

const statusLabels: Record<string, string> = {
  not_started: 'Ожидает оплаты',
  created: 'Платёж создан',
  pending: 'Платёж обрабатывается',
  requires_action: 'Ожидает подтверждения',
  succeeded: 'Оплата подтверждена',
  failed: 'Платёж отклонён',
  cancelled: 'Платёж отменён',
  refunded: 'Платёж возвращён',
  unavailable: 'Оплата сейчас недоступна',
  reconciliation_required: 'Требуется сверка платежа',
}

function redirectUrl(action: Payment['next_action']) {
  if (action?.type !== 'redirect') return
  try {
    const url = new URL(action.redirect_url)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch {
    // Core can still be queried for the current payment state.
  }
}

type Props = {
  orderId: string
  notFoundFallback?: ReactNode
  disabled?: boolean
  showSaleTermsVersion?: boolean
  saleTermsReceipt?: SaleTermsReceipt
  signInHref?: string
}

export default function OrderPayment(props: Props) {
  const token = useBuyerToken()
  if (token === undefined) return null
  return <PaymentStatus key={JSON.stringify([props.orderId, token])} {...props} token={token} />
}

function PaymentStatus({
  orderId, notFoundFallback, disabled, showSaleTermsVersion, saleTermsReceipt, signInHref, token,
}: Props & { token: string | null }) {
  const [payment, setPayment] = useState<Payment>()
  const [acceptance, setAcceptance] = useState<{ version?: string; legacyResponse: boolean }>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [notFound, setNotFound] = useState(false)
  const [signInRequired, setSignInRequired] = useState(false)
  const activeRequest = useRef<AbortController | null>(null)
  const hasNotFoundFallback = notFoundFallback !== undefined

  const request = useCallback(async (method: 'GET' | 'POST', allowNotFoundFallback = false) => {
    if (activeRequest.current) return
    const controller = new AbortController()
    activeRequest.current = controller
    const { signal } = controller
    setBusy(true)
    setError('')
    setPayment(undefined)
    setNotFound(false)
    setSignInRequired(false)
    if (method === 'GET') setAcceptance(undefined)
    try {
      const headers = new Headers({ 'x-requested-with': 'storefront' })
      if (token) headers.set('authorization', `Bearer ${token}`)
      const response = await fetch(`/api/orders/${encodeURIComponent(orderId)}/checkout/payment`, {
        method, headers, cache: 'no-store', signal,
      })
      if (signal.aborted) return
      if (response.status === 404 && allowNotFoundFallback) {
        setNotFound(true)
        return
      }
      if (!response.ok) {
        if (response.status === 401) setSignInRequired(true)
        throw new Error()
      }
      const current: Payment = await response.json()
      if (signal.aborted) return
      if (current.order_id !== orderId) throw new Error()
      setPayment(current)
      if (method === 'GET' && showSaleTermsVersion) {
        setAcceptance({
          version: readAcceptedSaleTermsVersion(response.headers),
          legacyResponse: !response.headers?.has('X-Sale-Terms-Version'),
        })
      }
      if (method === 'POST' && !isPaidOrRefunded(current.payment_status)) {
        const url = redirectUrl(current.next_action)
        if (url) window.location.assign(url)
      }
    } catch {
      if (!signal.aborted) {
        setAcceptance(undefined)
        setError(method === 'POST' ? 'Не удалось запустить оплату' : 'Не удалось проверить оплату заказа')
      }
    } finally {
      if (!signal.aborted) {
        activeRequest.current = null
        setBusy(false)
      }
    }
  }, [orderId, showSaleTermsVersion, token])

  useEffect(() => {
    // The card's fallback comes from the order read that preceded this first check.
    void request('GET', hasNotFoundFallback)
    return () => {
      activeRequest.current?.abort()
      activeRequest.current = null
    }
  }, [request, hasNotFoundFallback])

  const canPay = payment?.reservation_state === 'held' &&
    ['not_started', 'unavailable', 'created', 'pending', 'requires_action'].includes(payment.payment_status)
  const version = acceptance?.version ?? (acceptance?.legacyResponse ? saleTermsReceipt?.version : undefined)

  if (notFound) return <>{notFoundFallback}</>

  return (
    <section>
      <h2 style={{ overflowWrap: 'anywhere' }}>Оплата заказа №<bdi style={{ marginInlineStart: '0.2em' }}>{orderId}</bdi></h2>
      {payment && <>
        {version && <>
          {saleTermsReceipt?.version === version && <p>Продавец {saleTermsReceipt.seller}</p>}
          <p style={{ overflowWrap: 'anywhere' }}>Принята версия условий {version}</p>
        </>}
        {!isPaidOrRefunded(payment.payment_status) && <p>К оплате {payment.amount} {payment.currency}</p>}
        <p role="status">{statusLabels[payment.payment_status] || payment.payment_status}</p>
        <RefundSummary summary={payment.refund_summary} />
      </>}
      {error && <p role="alert">{error}</p>}
      {signInRequired && signInHref && <p><a href={signInHref}>Войти для просмотра заказов</a></p>}
      {canPay && <button disabled={busy || disabled} onClick={() => void request('POST')}>Перейти к оплате</button>}
      <button disabled={busy || disabled} onClick={() => void request('GET')}>Обновить статус оплаты</button>
    </section>
  )
}

export function isPaidOrRefunded(status?: string | null) {
  return status === 'succeeded' || status === 'refunded'
}
