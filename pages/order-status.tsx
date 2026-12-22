import type { GetServerSideProps } from 'next'
import { buyerFetch, useBuyerRevision } from '../lib/buyer-session'
import { readCheckoutReceipt } from '../lib/checkout-receipt'
import { readAcceptedSaleTermsVersion } from '../lib/sale-terms'
import { getSession } from '../lib/session'
import { useEffect, useRef, useState } from 'react'
import Header from '../components/Header'
import { useI18n } from '../lib/i18n'
import { OnPremPaymentSummary } from '../components/OnPremPayment'
import { canCancelManualPayment, readOrderManualPayment, validOnPremOrderId, type OnPremPaymentDetails } from '../lib/on-prem-payment'
import { onPremCheckoutConnection } from '../lib/server/on-prem-checkout'
import { resolveStoreWithCore } from '../lib/server/store-domain'

const copy = {
  ru: {
    title: 'Статус заказа', id: 'ID заказа', check: 'Проверить', share: 'Скопировать ссылку',
    copied: 'Ссылка скопирована в буфер обмена', loading: 'Загрузка...',
    unavailable: 'Заказ недоступен.', failed: 'Не удалось загрузить заказ.',
    order: 'Заказ №', accepted: 'принят', cancelled: 'отменён', seller: 'Продавец', status: 'Статус',
    guestHelp: 'Для гостевого заказа используйте исходный браузер. Если статус недоступен, уточните его у продавца.',
    total: 'Сумма', terms: 'Принята версия условий', paid: 'Оплата подтверждена',
    cancel: 'Отменить заказ', cancelling: 'Отменяем заказ…',
    cancelClosed: 'Этот заказ уже нельзя отменить.', cancelFailed: 'Не удалось отменить заказ. Попробуйте ещё раз.',
  },
  en: {
    title: 'Order status', id: 'Order ID', check: 'Check', share: 'Copy link',
    copied: 'Link copied to clipboard', loading: 'Loading...',
    unavailable: 'Order unavailable.', failed: 'Could not load the order.',
    order: 'Order #', accepted: 'received', cancelled: 'cancelled', seller: 'Seller', status: 'Status',
    guestHelp: 'Use the original browser for a guest order. If the status is unavailable, contact the seller.',
    total: 'Total', terms: 'Accepted terms version', paid: 'Payment confirmed',
    cancel: 'Cancel order', cancelling: 'Cancelling order…',
    cancelClosed: 'This order can no longer be cancelled.', cancelFailed: 'Could not cancel the order. Try again.',
  },
}

type Order = {
  id: string; status?: string; total?: number; currency?: string; saleTermsVersion?: string
  paymentConfirmed?: boolean; canCancel?: boolean; receipt?: boolean
}
type Result = { order?: Order; manualPayment?: OnPremPaymentDetails; error?: 'unavailable' | 'failed' }
type Lookup = { id: string; revision: number }
const TERMINAL_STATUSES = new Set(['paid', 'fulfilled', 'failed', 'cancelled', 'canceled', 'completed'])

function OrderStatusResult({ id, buyerRevision, onPremCheckout }: {
  id: string; buyerRevision: string | null; onPremCheckout: boolean
}) {
  const { lang } = useI18n()
  const labels = copy[lang]
  const [result, setResult] = useState<Result>()
  const activeCancel = useRef<AbortController | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [cancelError, setCancelError] = useState<'unavailable' | 'cancelClosed' | 'cancelFailed'>()
  const [revision, setRevision] = useState(0)
  const [accessLost, setAccessLost] = useState(false)
  const canCancel = result?.manualPayment ? canCancelManualPayment(result.manualPayment) : Boolean(result?.order?.canCancel)
  useEffect(() => () => activeCancel.current?.abort(), [])

  async function cancelOrder() {
    if (activeCancel.current || !canCancel || (getSession()?.revision ?? null) !== buyerRevision) return
    const controller = new AbortController()
    activeCancel.current = controller
    setCancelling(true)
    setCancelError(undefined)
    try {
      const response = await buyerFetch(`/api/orders/${encodeURIComponent(id)}/cancel`, buyerRevision, {
        method: 'POST', signal: controller.signal,
      })
      if (controller.signal.aborted) return
      if (response.ok) {
        const order = await response.json()
        if (controller.signal.aborted) return
        if (order?.id !== id || order.status !== 'cancelled') throw new Error('Unexpected cancellation result')
        setResult(undefined)
        setRevision(previous => previous + 1)
      } else if ([401, 403, 404].includes(response.status)) {
        setAccessLost(true)
      } else if (response.status === 409) {
        setRevision(previous => previous + 1)
        setCancelError('cancelClosed')
      } else {
        setCancelError('cancelFailed')
      }
    } catch {
      if (!controller.signal.aborted) setCancelError('cancelFailed')
    } finally {
      if (!controller.signal.aborted) {
        activeCancel.current = null
        setCancelling(false)
      }
    }
  }

  useEffect(() => {
    if (accessLost || cancelling) return
    const controller = new AbortController()
    const { signal } = controller
    let timer: ReturnType<typeof setTimeout> | undefined
    let polling = false

    async function load() {
      try {
        if (onPremCheckout && validOnPremOrderId(id)) {
          const data = await readOrderManualPayment(id, buyerRevision, signal)
          if (signal.aborted) return
          if (data.payment) {
            setResult({ manualPayment: data.payment })
            polling = data.payment.status === 'pending' &&
              ['active', 'consumed'].includes(data.payment.reservation_state)
            return
          }
          if (data.status !== 404) {
            polling = false
            setResult({ error: 'unavailable' })
            return
          }
        }
        const path = `/api/orders/${encodeURIComponent(id)}`
        const response = await buyerFetch(path, buyerRevision, { signal })
        if (signal.aborted) return
        if (!response.ok) {
          const local = !buyerRevision && revision === 0 && response.status === 404 ? readCheckoutReceipt(id) : undefined
          if (response.status < 500) polling = false
          if (local) setResult({ order: { ...local, status: local.cancelled ? 'cancelled' : undefined, receipt: true } })
          else setResult({ error: [401, 403, 404].includes(response.status) ? 'unavailable' : 'failed' })
          return
        }
        const data = await response.json()
        if (signal.aborted) return
        if ((data?.id ?? data?.order_id) !== id) throw new Error('Unexpected order ID')
        const status = typeof data.status === 'string' && /^[a-z][a-z_]{0,31}$/.test(data.status)
          ? data.status : undefined
        const total = typeof data.total === 'number' && Number.isFinite(data.total) ? data.total : undefined
        const currency = typeof data.currency === 'string' && /^[A-Z]{3}$/.test(data.currency) ? data.currency : undefined
        setResult({ order: { id, status, total, currency, saleTermsVersion: readAcceptedSaleTermsVersion(response.headers),
          paymentConfirmed: Boolean(buyerRevision) && data.payment_status === 'succeeded', canCancel: data.can_cancel === true } })
        polling = !status || !TERMINAL_STATUSES.has(status)
      } catch {
        if (!signal.aborted) setResult({ error: 'failed' })
      } finally {
        if (!signal.aborted && polling) timer = setTimeout(() => void load(), 5000)
      }
    }
    void load()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [id, buyerRevision, onPremCheckout, revision, accessLost, cancelling])

  if (!result) return <p>{labels.loading}</p>
  if (accessLost || result.error) return <><p role="alert" style={{ color: '#b00' }}>
    {labels[accessLost ? 'unavailable' : result.error!]}
  </p>{!buyerRevision && <p>{labels.guestHelp}</p>}</>

  const { order, manualPayment } = result
  const orderCancelled = order?.status === 'cancelled' || order?.status === 'canceled'
  return (
    <section style={{ overflowWrap: 'anywhere', padding: 12, border: '1px solid #e5e7eb', borderRadius: 8 }}>
      {order && <>
        <h2>{labels.order}<bdi style={{ marginInlineStart: '0.2em' }}>{id}</bdi>{' '}
          {orderCancelled ? labels.cancelled : (order.receipt || order.status === 'new') && labels.accepted}</h2>
        {order.status && <div>{labels.status}: {order.status}</div>}
        {order.total !== undefined && <div>{labels.total}: {order.currency
          ? new Intl.NumberFormat(lang === 'ru' ? 'ru-RU' : 'en-US', { style: 'currency', currency: order.currency }).format(order.total)
          : new Intl.NumberFormat(lang === 'ru' ? 'ru-RU' : 'en-US').format(order.total)}</div>}
        {order.saleTermsVersion && <p>{labels.terms} {order.saleTermsVersion}</p>}
        {order.paymentConfirmed && <p role="status">{labels.paid}</p>}
      </>}
      {manualPayment && <>
        <h2>{labels.order}<bdi style={{ marginInlineStart: '0.2em' }}>{id}</bdi>{manualPayment.reservation_state !== 'expired' &&
          (' ' + (manualPayment.reservation_state === 'released' ? labels.cancelled : labels.accepted))}</h2>
        <p>{labels.total} {manualPayment.amount} {manualPayment.currency}</p>
        <OnPremPaymentSummary details={manualPayment} lang={lang} />
      </>}
      {canCancel && <button type="button" disabled={cancelling} onClick={() => void cancelOrder()}>
        {cancelling ? labels.cancelling : labels.cancel}
      </button>}
      {cancelError && <p role="alert" style={{ color: '#b00' }}>{labels[cancelError]}</p>}
    </section>
  )
}

export default function OrderStatusPage({ onPremCheckout = false }: { onPremCheckout?: boolean }) {
  const { lang } = useI18n()
  const labels = copy[lang]
  const [id, setId] = useState('')
  const [lookup, setLookup] = useState<Lookup>()
  const buyerRevision = useBuyerRevision()

  useEffect(() => {
    const orderId = new URLSearchParams(window.location.search).get('id')
    if (orderId) {
      setId(orderId)
      setLookup({ id: orderId, revision: 0 })
    }
  }, [])

  return (
    <>
      <Header />
      <div style={{ maxWidth: 720, margin: '0 auto', padding: 16 }}>
        <h1>{labels.title}</h1>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 12 }}>
          <input style={{ flex: '1 1 17rem', minWidth: 0 }} aria-label={labels.id} placeholder={labels.id}
            value={id} onChange={event => {
              setId(event.target.value)
              setLookup(undefined)
            }} />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button onClick={() => setLookup(previous => ({
              id,
              revision: (previous?.revision ?? 0) + 1,
            }))}
              disabled={!id}>{labels.check}</button>
            {id && (
              <button onClick={async () => {
                try {
                  await navigator.clipboard.writeText(`${window.location.origin}/order-status?id=${encodeURIComponent(id)}`)
                  alert(labels.copied)
                } catch {}
              }}>{labels.share}</button>
            )}
          </div>
        </div>
        {lookup && buyerRevision !== undefined &&
          <OrderStatusResult key={JSON.stringify([lookup.id, buyerRevision, lookup.revision])}
            id={lookup.id} buyerRevision={buyerRevision} onPremCheckout={onPremCheckout} />}
      </div>
    </>
  )
}

export const getServerSideProps: GetServerSideProps<{ onPremCheckout: boolean }> = async ({ req, res }) => {
  res.setHeader('Cache-Control', 'private, no-store')
  const store = await resolveStoreWithCore(req.headersDistinct?.host ?? req.headers.host)
  if (!store) return { notFound: true }
  return { props: { onPremCheckout: onPremCheckoutConnection(store) !== undefined } }
}
