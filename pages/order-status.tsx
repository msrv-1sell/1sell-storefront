import type { GetServerSideProps } from 'next'
import { buyerFetch, useBuyerToken } from '../lib/buyer-session'
import { readCheckoutReceipt, saveCheckoutReceipt } from '../lib/checkout-receipt'
import { formatSaleAmount, readAcceptedSaleTermsVersion, readStoredSaleTermsReceipt, type SaleTermsReceipt } from '../lib/sale-terms'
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
    total: 'Сумма', terms: 'Принята версия условий', paid: 'Оплата подтверждена',
    cancel: 'Отменить заказ', cancelling: 'Отменяем заказ…',
    cancelClosed: 'Этот заказ уже нельзя отменить.', cancelFailed: 'Не удалось отменить заказ. Попробуйте ещё раз.',
  },
  en: {
    title: 'Order status', id: 'Order ID', check: 'Check', share: 'Copy link',
    copied: 'Link copied to clipboard', loading: 'Loading...',
    unavailable: 'Order unavailable.', failed: 'Could not load the order.',
    order: 'Order #', accepted: 'received', cancelled: 'cancelled', seller: 'Seller', status: 'Status',
    total: 'Total', terms: 'Accepted terms version', paid: 'Payment confirmed',
    cancel: 'Cancel order', cancelling: 'Cancelling order…',
    cancelClosed: 'This order can no longer be cancelled.', cancelFailed: 'Could not cancel the order. Try again.',
  },
}

type Order = { id: string; status?: string; total?: number; saleTermsVersion?: string; paymentConfirmed: boolean }
type Result = {
  order?: Order
  receipt?: Partial<SaleTermsReceipt> & { cancelled?: true; canCancel?: true }
  manualPayment?: OnPremPaymentDetails
  error?: 'unavailable' | 'failed'
}
type Lookup = { id: string; allowLocalReceipt: boolean; revision: number }
const TERMINAL_STATUSES = new Set(['paid', 'fulfilled', 'failed', 'cancelled', 'canceled', 'completed'])

function OrderStatusResult({ id, token, allowLocalReceipt, onPremCheckout }: {
  id: string; token: string | null; allowLocalReceipt: boolean; onPremCheckout: boolean
}) {
  const { lang } = useI18n()
  const labels = copy[lang]
  const [result, setResult] = useState<Result>()
  const activeCancel = useRef<AbortController | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [cancelError, setCancelError] = useState<'unavailable' | 'cancelClosed' | 'cancelFailed'>()
  const [revision, setRevision] = useState(0)
  const [accessLost, setAccessLost] = useState(false)
  useEffect(() => () => activeCancel.current?.abort(), [])

  async function cancelOrder() {
    const managed = result?.manualPayment
    const local = managed ? null : readCheckoutReceipt(id)
    if (activeCancel.current || (getSession()?.token ?? null) !== token ||
        (managed ? !canCancelManualPayment(managed) : token !== null || !local?.canCancel)) return
    const controller = new AbortController()
    activeCancel.current = controller
    setCancelling(true)
    setCancelError(undefined)
    try {
      const path = `/api/orders/${encodeURIComponent(id)}/cancel`
      const options = {
        method: 'POST', headers: { 'x-requested-with': 'storefront' }, cache: 'no-store', signal: controller.signal,
      } as const
      const response = await (token ? buyerFetch(path, token, options) : fetch(path, options))
      if (controller.signal.aborted) return
      if (response.ok) {
        const order = await response.json()
        if (controller.signal.aborted) return
        if (order?.id !== id || order.status !== 'cancelled') throw new Error('Unexpected cancellation result')
        if (managed) {
          setResult(undefined)
          setRevision(previous => previous + 1)
        } else if (local) {
          saveCheckoutReceipt(id, local.total, 'cancelled')
          setResult(previous => previous?.receipt && { receipt: { ...previous.receipt, cancelled: true, canCancel: undefined } })
        }
      } else if ([401, 403, 404, 409].includes(response.status)) {
        if (managed) {
          setResult(response.status === 409 ? undefined : { error: 'unavailable' })
          if (response.status === 409) setRevision(previous => previous + 1)
          else setAccessLost(true)
        } else if (local) {
          saveCheckoutReceipt(id, local.total)
          setResult(previous => previous?.receipt && { receipt: { ...previous.receipt, canCancel: undefined } })
        }
        setCancelError(response.status === 409 ? 'cancelClosed' : 'unavailable')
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
    const saved = readStoredSaleTermsReceipt(id)
    const controller = new AbortController()
    const { signal } = controller
    let timer: ReturnType<typeof setTimeout> | undefined
    let polling = false

    async function load() {
      try {
        const managed = onPremCheckout && validOnPremOrderId(id)
        if (managed) {
          const result = await readOrderManualPayment(id, token, signal)
          if (signal.aborted) return
          if (result.payment) {
            const manualPayment = result.payment
            setResult({ manualPayment })
            polling = manualPayment.status === 'pending' &&
              ['active', 'consumed'].includes(manualPayment.reservation_state)
            return
          }
          if (polling || result.status !== 404) {
            polling = false
            setResult({ error: 'unavailable' })
            return
          }
        }
        if (allowLocalReceipt && !token) {
          const local = readCheckoutReceipt(id)
          // A 049 guest receipt was saved on this browser before manual-payment snapshots existed.
          const receipt = saved && (!managed || local)
            ? { ...saved, canCancel: local?.canCancel, cancelled: local?.cancelled } : local
          if (receipt) {
            setResult({ receipt })
            return
          }
        }
        if (!token) {
          setResult({ error: 'unavailable' })
          return
        }
        const path = `/api/orders/${encodeURIComponent(id)}`
        const response = await buyerFetch(path, token, { signal })
        if (signal.aborted) return
        if (!response.ok) {
          if (response.status < 500) polling = false
          setResult({ error: [401, 403, 404].includes(response.status) ? 'unavailable' : 'failed' })
          return
        }
        const data = await response.json()
        if (signal.aborted) return
        if ((data?.id ?? data?.order_id) !== id) throw new Error('Unexpected order ID')
        const saleTermsVersion = readAcceptedSaleTermsVersion(response.headers)
        const receipt = saleTermsVersion && saleTermsVersion === saved?.version ? saved : undefined
        const status = typeof data.status === 'string' && /^[a-z][a-z_]{0,31}$/.test(data.status)
          ? data.status : undefined
        const total = typeof data.total === 'number' && Number.isFinite(data.total) ? data.total : undefined
        setResult({ order: { id, status, total, saleTermsVersion, paymentConfirmed: data.payment_status === 'succeeded' }, receipt })
        polling = !status || !TERMINAL_STATUSES.has(status.toLowerCase())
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
  }, [id, token, allowLocalReceipt, onPremCheckout, revision, accessLost, cancelling])

  if (!result) return <p>{labels.loading}</p>
  if (accessLost || result.error) return <p role="alert" style={{ color: '#b00' }}>
    {labels[accessLost ? 'unavailable' : result.error!]}
  </p>

  const { order, receipt, manualPayment } = result
  const version = order?.saleTermsVersion ?? receipt?.version
  return (
    <section style={{ overflowWrap: 'anywhere', padding: 12, border: '1px solid #e5e7eb', borderRadius: 8 }}>
      {receipt && <>
        <h2>{labels.order}<bdi style={{ marginInlineStart: '0.2em' }}>{id}</bdi> {receipt.cancelled ? labels.cancelled : labels.accepted}</h2>
        {receipt.seller && <p>{labels.seller} {receipt.seller}</p>}
      </>}
      {order && <>
        {!receipt && <div><strong>#{order.id}</strong></div>}
        <div>{labels.status}: {order.status || '—'}</div>
        <div>{labels.total}: {order.total ?? '—'}</div>
        {order.paymentConfirmed && <p role="status">{labels.paid}</p>}
      </>}
      {manualPayment && <>
        <h2>{labels.order}<bdi style={{ marginInlineStart: '0.2em' }}>{id}</bdi>{manualPayment.reservation_state !== 'expired' &&
          (' ' + (manualPayment.reservation_state === 'released' ? labels.cancelled : labels.accepted))}</h2>
        <p>{labels.total} {manualPayment.amount} {manualPayment.currency}</p>
        <OnPremPaymentSummary details={manualPayment} lang={lang} />
      </>}
      {!order && receipt?.total !== undefined && <p>{labels.total} {lang === 'ru'
        ? formatSaleAmount(receipt.total)
        : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'RUB' }).format(receipt.total)}</p>}
      {version && <p>{labels.terms} {version}</p>}
      {(manualPayment ? canCancelManualPayment(manualPayment) : !token && receipt?.canCancel && !receipt.cancelled) &&
        <button type="button" disabled={cancelling} onClick={() => void cancelOrder()}>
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
  const token = useBuyerToken()

  useEffect(() => {
    const orderId = new URLSearchParams(window.location.search).get('id')
    if (orderId) {
      setId(orderId)
      setLookup({ id: orderId, allowLocalReceipt: !getSession()?.token, revision: 0 })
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
              allowLocalReceipt: Boolean(previous?.id === id && previous.allowLocalReceipt && !token && readCheckoutReceipt(id)),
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
        {lookup && token !== undefined &&
          <OrderStatusResult key={JSON.stringify([lookup.id, token, lookup.revision])}
            id={lookup.id} token={token} allowLocalReceipt={lookup.allowLocalReceipt} onPremCheckout={onPremCheckout} />}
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
