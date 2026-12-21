import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useBuyerToken } from '../lib/buyer-session'
import { useI18n } from '../lib/i18n'
import { readAcceptedSaleTermsVersion, type SaleTermsReceipt } from '../lib/sale-terms'
import { getSession } from '../lib/session'
import RefundSummary, { type RefundAmounts } from './RefundSummary'

type Payment = {
  order_id: string
  amount: string | number
  currency: string
  payment_status: string
  reservation_state: string
  order_cancelled?: true
  next_action: { type: 'redirect'; redirect_url: string } | null
  refund_summary?: RefundAmounts | null
}

const copy = {
  ru: {
    heading: 'Оплата заказа №', seller: 'Продавец', terms: 'Принята версия условий',
    due: 'К оплате', total: 'Сумма заказа', pay: 'Перейти к оплате', check: 'Обновить статус оплаты',
    cancel: 'Отменить заказ', cancelled: 'Заказ отменён.', released: 'Резерв снят.',
    startError: 'Не удалось запустить оплату', readError: 'Не удалось проверить оплату заказа',
    cancelError: 'Не удалось подтвердить отмену. Обновите статус заказа.',
    cannotCancel: 'Этот заказ уже нельзя отменить. Обновите статус заказа.',
    unavailableHelp: 'Проверьте статус позже.', unavailableCanCancel: 'Проверьте статус позже или отмените заказ, чтобы снять резерв.',
    testPayment: 'В магазине включена тестовая оплата через ЮKassa.',
    signIn: 'Войти для просмотра заказов',
    statuses: {
      not_started: 'Ожидает оплаты', created: 'Платёж создан', pending: 'Платёж обрабатывается',
      requires_action: 'Ожидает подтверждения', succeeded: 'Оплата подтверждена', failed: 'Платёж отклонён',
      cancelled: 'Платёж отменён', refunded: 'Платёж возвращён', unavailable: 'Оплата сейчас недоступна',
      reconciliation_required: 'Требуется сверка платежа',
    },
  },
  en: {
    heading: 'Payment for order #', seller: 'Seller', terms: 'Accepted terms version',
    due: 'Amount due', total: 'Order total', pay: 'Proceed to payment', check: 'Refresh payment status',
    cancel: 'Cancel order', cancelled: 'Order cancelled.', released: 'Reservation released.',
    startError: 'Could not start payment', readError: 'Could not check the order payment',
    cancelError: 'Cancellation could not be confirmed. Refresh the order status.',
    cannotCancel: 'This order can no longer be cancelled. Refresh the order status.',
    unavailableHelp: 'Check the status again later.', unavailableCanCancel: 'Check again later or cancel the order to release the reservation.',
    testPayment: 'The store uses YooKassa in test mode.',
    signIn: 'Sign in to view orders',
    statuses: {
      not_started: 'Awaiting payment', created: 'Payment created', pending: 'Payment in progress',
      requires_action: 'Awaiting confirmation', succeeded: 'Payment confirmed', failed: 'Payment declined',
      cancelled: 'Payment cancelled', refunded: 'Payment refunded', unavailable: 'Payment is currently unavailable',
      reconciliation_required: 'Payment reconciliation required',
    },
  },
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
  testPayment?: boolean
  allowCancel?: boolean
  onOrderCancelled?: () => void
}

export default function OrderPayment(props: Props) {
  const token = useBuyerToken()
  if (token === undefined) return null
  return <PaymentStatus key={JSON.stringify([props.orderId, token])} {...props} token={token} />
}

function PaymentStatus({
  orderId, notFoundFallback, disabled, showSaleTermsVersion, saleTermsReceipt, signInHref,
  testPayment, allowCancel, onOrderCancelled, token,
}: Props & { token: string | null }) {
  const { lang } = useI18n()
  const labels = copy[lang]
  const [payment, setPayment] = useState<Payment>()
  const [acceptance, setAcceptance] = useState<{ version?: string; legacyResponse: boolean }>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<'readError' | 'startError' | 'cancelError' | 'cannotCancel'>()
  const [cancelled, setCancelled] = useState(false)
  const [notFound, setNotFound] = useState(false)
  const [signInRequired, setSignInRequired] = useState(false)
  const activeRequest = useRef<AbortController | null>(null)
  const hasNotFoundFallback = notFoundFallback !== undefined

  const request = useCallback(async (action: 'check' | 'pay' | 'cancel', allowNotFoundFallback = false) => {
    if (activeRequest.current || (action === 'cancel' && (getSession()?.token ?? null) !== token)) return
    const controller = new AbortController()
    activeRequest.current = controller
    const { signal } = controller
    setBusy(true)
    setError(undefined)
    setCancelled(false)
    setPayment(undefined)
    setNotFound(false)
    setSignInRequired(false)
    if (action === 'check') setAcceptance(undefined)
    try {
      const headers = new Headers({ 'x-requested-with': 'storefront' })
      if (token) headers.set('authorization', `Bearer ${token}`)
      const path = action === 'cancel' ? 'cancel' : 'checkout/payment'
      const response = await fetch(`/api/orders/${encodeURIComponent(orderId)}/${path}`, {
        method: action === 'check' ? 'GET' : 'POST', headers, cache: 'no-store', signal,
      })
      if (signal.aborted) return
      if (response.status === 404 && allowNotFoundFallback) {
        setNotFound(true)
        return
      }
      if (!response.ok) {
        if (response.status === 401) setSignInRequired(true)
        if (action === 'cancel' && response.status === 409) {
          setAcceptance(undefined)
          setError('cannotCancel')
          return
        }
        throw new Error()
      }
      if (action === 'cancel') {
        const result = await response.json()
        if (signal.aborted || (getSession()?.token ?? null) !== token) return
        if (result?.id !== orderId || result.status !== 'cancelled') throw new Error()
        setCancelled(true)
        onOrderCancelled?.()
        return
      }
      const current: Payment = await response.json()
      if (signal.aborted) return
      if (current.order_id !== orderId) throw new Error()
      setPayment(current)
      if (action === 'check' && showSaleTermsVersion) {
        setAcceptance({
          version: readAcceptedSaleTermsVersion(response.headers),
          legacyResponse: !response.headers?.has('X-Sale-Terms-Version'),
        })
      }
      if (action === 'pay' && current.reservation_state === 'held' &&
          ['created', 'pending', 'requires_action'].includes(current.payment_status)) {
        const url = redirectUrl(current.next_action)
        if (url) window.location.assign(url)
      }
    } catch {
      if (!signal.aborted) {
        setAcceptance(undefined)
        setError(action === 'check' ? 'readError' : action === 'pay' ? 'startError' : 'cancelError')
      }
    } finally {
      if (!signal.aborted) {
        activeRequest.current = null
        setBusy(false)
      }
    }
  }, [onOrderCancelled, orderId, showSaleTermsVersion, token])

  useEffect(() => {
    // The card's fallback comes from the order read that preceded this first check.
    void request('check', hasNotFoundFallback)
    return () => {
      activeRequest.current?.abort()
      activeRequest.current = null
    }
  }, [request, hasNotFoundFallback])

  const canPay = payment?.reservation_state === 'held' &&
    ['not_started', 'created', 'pending', 'requires_action'].includes(payment.payment_status)
  const canCancel = allowCancel && payment?.reservation_state === 'held' &&
    ['not_started', 'unavailable'].includes(payment.payment_status)
  const orderCancelled = cancelled || payment?.order_cancelled === true
  const version = acceptance?.version ?? (acceptance?.legacyResponse ? saleTermsReceipt?.version : undefined)
  const statuses: Record<string, string> = labels.statuses

  if (notFound) return <>{notFoundFallback}</>

  return (
    <section>
      <h2 style={{ overflowWrap: 'anywhere' }}>{labels.heading}<bdi style={{ marginInlineStart: '0.2em' }}>{orderId}</bdi></h2>
      {(payment || cancelled) && version && <>
        {saleTermsReceipt?.version === version && <p>{labels.seller} {saleTermsReceipt.seller}</p>}
        <p style={{ overflowWrap: 'anywhere' }}>{labels.terms} {version}</p>
      </>}
      {payment && <>
        {!isPaidOrRefunded(payment.payment_status) && <p>{canPay ? labels.due : labels.total} {payment.amount} {payment.currency}</p>}
        {!orderCancelled && <p role="status">{statuses[payment.payment_status] || payment.payment_status}</p>}
        {canPay && testPayment && <p>{labels.testPayment}</p>}
        {payment.payment_status === 'unavailable' && <p>{canCancel ? labels.unavailableCanCancel : labels.unavailableHelp}</p>}
        <RefundSummary summary={payment.refund_summary} />
      </>}
      {orderCancelled && <p role="status">{labels.cancelled} {labels.released}</p>}
      {error && <p role="alert">{labels[error]}</p>}
      {signInRequired && signInHref && <p><a href={signInHref}>{labels.signIn}</a></p>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {canPay && <button disabled={busy || disabled} onClick={() => void request('pay')}>{labels.pay}</button>}
        {canCancel && <button disabled={busy || disabled} onClick={() => void request('cancel')}>{labels.cancel}</button>}
        <button disabled={busy || disabled} onClick={() => void request('check')}>{labels.check}</button>
      </div>
    </section>
  )
}

export function isPaidOrRefunded(status?: string | null) {
  return status === 'succeeded' || status === 'refunded'
}
