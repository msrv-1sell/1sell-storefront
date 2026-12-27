import type { GetServerSideProps } from 'next'
import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import OrderPayment, { isPaidOrRefunded } from '../../components/OrderPayment'
import AdapterOrderDetails from '../../components/AdapterOrderDetails'
import type { AdapterMethod } from '../../lib/checkout-adapters'
import { storefrontAdapterMethods } from '../../lib/server/checkout-adapters'
import { createStoreApi } from '../../lib/server/store-api'
import RefundSummary, { type RefundAmounts } from '../../components/RefundSummary'
import { buyerFetch, buyerLoginHref, orderHistoryLoginHref, useBuyerRevision } from '../../lib/buyer-session'
import { useCart } from '../../lib/cart_context'
import { readAcceptedSaleTermsVersion } from '../../lib/sale-terms'
import { validOrderId } from '../../lib/server/guest-order-session'
import { resolveStoreWithCore } from '../../lib/server/store-domain'
import { legalMode } from '../../lib/server/store-legal'
import { onPremCheckoutConnection } from '../../lib/server/on-prem-checkout'
import { OnPremPaymentSummary } from '../../components/OnPremPayment'
import { canCancelManualPayment, readOrderManualPayment, validOnPremOrderId, type OnPremPaymentDetails } from '../../lib/on-prem-payment'
import { useI18n } from '../../lib/i18n'
import { formatOrderTotal, readMoney } from '../../lib/money'

type Order = {
  id: string
  status?: string
  total?: number | null
  currency?: string | null
  money?: unknown
  payment_status?: string | null
  payment_url?: string | null
  refund_summary?: RefundAmounts | null
  items?: Array<{ sku?: string; offer_id?: string; qty?: number; price?: number }>
  saleTermsVersion?: string
}

type Props = { id: string; saas?: boolean; orderHistoryOnly?: boolean; onPremCheckout?: boolean; adapterMethods?: AdapterMethod[] | null }

async function readOrder(response: Response, orderId: string): Promise<Order> {
  const data = await response.json()
  const id = data?.id ?? data?.order_id
  if (id !== orderId) throw new Error('Unexpected order ID')
  return { ...data, id, saleTermsVersion: readAcceptedSaleTermsVersion(response.headers) }
}

function OrderDetails({ order, revision, saas, onPremCheckout, adapterMethods }: {
  order: Order; revision: string | null; saas: boolean; onPremCheckout: boolean; adapterMethods?: AdapterMethod[] | null
}) {
  const { add } = useCart()
  const { lang } = useI18n()
  const [currentOrder, setCurrentOrder] = useState(order)
  const orderMoney = readMoney(currentOrder.money)
  const [isCancelling, setIsCancelling] = useState(false)
  const [cancelError, setCancelError] = useState<string | null>(null)
  const [cancelMessage, setCancelMessage] = useState<string | null>(null)
  const [manualPayment, setManualPayment] = useState<OnPremPaymentDetails>()
  const [manualStatus, setManualStatus] = useState<number>()
  const [accessLost, setAccessLost] = useState(false)
  const managed = onPremCheckout && !!revision && validOnPremOrderId(order.id)

  useEffect(() => {
    if (!managed || !revision || isCancelling || accessLost) return
    const controller = new AbortController()
    const { signal } = controller
    readOrderManualPayment(order.id, revision, signal).then(result => {
      if (signal.aborted) return
      setManualPayment(result.payment)
      setManualStatus(result.status)
    }).catch(() => {
      if (!signal.aborted) {
        setManualPayment(undefined)
        setManualStatus(502)
      }
    })
    return () => controller.abort()
  }, [managed, revision, order.id, isCancelling, accessLost])

  const items = currentOrder?.items || []

  const handleCancel = useCallback(async () => {
    const baseOrder = currentOrder
    if (!revision) return

    setIsCancelling(true)
    setCancelError(null)
    setCancelMessage(null)
    setManualPayment(undefined)
    setManualStatus(undefined)

    try {
      const cancelResponse = await buyerFetch(`/api/orders/${encodeURIComponent(baseOrder.id)}/cancel`, revision, { method: 'POST' })
      const cancelText = await cancelResponse.text()
      let cancelPayload: any = null

      if (cancelText) {
        try {
          cancelPayload = JSON.parse(cancelText)
        } catch {
          // Игнорируем ошибки парсинга: Core может вернуть не-JSON тело
        }
      }

      if (!cancelResponse.ok) {
        if ([401, 403, 404].includes(cancelResponse.status)) {
          setCurrentOrder({ ...baseOrder, saleTermsVersion: undefined })
          if (managed) setAccessLost(true)
        }
        const message = saas
          ? (cancelResponse.status === 409
            ? (lang === 'ru' ? 'Этот заказ уже нельзя отменить.' : 'This order can no longer be cancelled.')
            : (lang === 'ru' ? 'Не удалось отменить заказ.' : 'Could not cancel the order.'))
          : cancelPayload?.message || cancelPayload?.error || 'Не удалось отменить заказ.'
        throw new Error(String(message))
      }

      let nextOrder: Order | null = null
      try {
        const refreshResponse = await buyerFetch(`/api/orders/${encodeURIComponent(baseOrder.id)}`, revision)
        if (refreshResponse.ok) {
          nextOrder = await readOrder(refreshResponse, baseOrder.id)
        }
      } catch {
        // Если обновление не удалось, попробуем применить данные ответа отмены
      }

      setCurrentOrder(nextOrder ?? {
        ...baseOrder,
        ...(cancelPayload && typeof cancelPayload === 'object' && cancelPayload),
        id: baseOrder.id,
        refund_summary: undefined,
        saleTermsVersion: undefined,
      })
      setCancelMessage('Заказ отменён.')
    } catch (err: any) {
      const message = err?.message || 'Не удалось отменить заказ.'
      setCancelError(message)
    } finally {
      setIsCancelling(false)
    }
  }, [currentOrder, revision, managed, saas, lang])

  const markCancelled = useCallback(() => {
    setCurrentOrder(previous => ({ ...previous, status: 'cancelled', payment_status: 'cancelled', payment_url: null }))
  }, [])
  const legacyCancel = revision && (managed
    ? currentOrder.status === 'new' && (manualPayment ? canCancelManualPayment(manualPayment) : manualStatus === 404)
    : !saas || currentOrder.status === 'new') && <button onClick={handleCancel} disabled={isCancelling}>
      {isCancelling ? 'Отмена…' : 'Отменить'}
    </button>

  const paymentSummary = <>
    <p>Статус платежа: {currentOrder.payment_status ?? '—'}</p>
    <RefundSummary summary={currentOrder.refund_summary} />
    {currentOrder.payment_url && !isPaidOrRefunded(currentOrder.payment_status) &&
      (!saas || !['unavailable', 'cancelled', 'reconciliation_required'].includes(currentOrder.payment_status ?? '')) &&
      <a href={currentOrder.payment_url}>Перейти к оплате</a>}
  </>
  const storefrontPayment = <OrderPayment orderId={currentOrder.id}
    readOnly={adapterMethods != null}
    notFoundFallback={adapterMethods == null ? <>{paymentSummary}{legacyCancel}</> : undefined}
    disabled={isCancelling} allowCancel={currentOrder.status === 'new'} onOrderCancelled={markCancelled} />

  return (
    <div style={{ maxWidth: 900, margin: '0 auto', padding: 16 }}>
      <h1 style={{ overflowWrap: 'anywhere' }}>Заказ #<bdi>{currentOrder.id}</bdi></h1>
      <div style={{ marginBottom: 12, color: '#555' }}>Статус: {currentOrder.status || '—'}; Сумма: {formatOrderTotal(currentOrder)}</div>
      {currentOrder.saleTermsVersion &&
        <p style={{ overflowWrap: 'anywhere' }}>Принята версия условий {currentOrder.saleTermsVersion}</p>}
      {manualPayment ? <OnPremPaymentSummary details={manualPayment} lang={lang} /> : saas && revision
        ? adapterMethods ? <AdapterOrderDetails orderId={currentOrder.id} methods={adapterMethods}
          legacy={storefrontPayment} readOnly={isCancelling} /> : storefrontPayment
        : (!managed || manualStatus === 404) && paymentSummary}
      {managed && manualStatus === 502 && <p role="status">{lang === 'ru'
        ? 'Сведения об оплате сейчас недоступны.' : 'Payment details are currently unavailable.'}</p>}
      {cancelMessage && (
        <div style={{ marginBottom: 8, color: '#1a7f37' }}>{cancelMessage}</div>
      )}
      {cancelError && (
        <div style={{ marginBottom: 8, color: '#b42318' }}>{cancelError}</div>
      )}
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        {!saas && legacyCancel}
        <button onClick={() => {
          for (const it of items) {
            const id = (it.sku || it.offer_id || '') as string
            if (id) add({ productId: id, title: `SKU ${id}`, qty: it.qty || 1, price: it.price || 0 })
          }
          window.location.assign('/checkout')
        }}>Повторить заказ</button>
      </div>
      <h2 style={{ marginTop: 0 }}>Товары</h2>
      <ul style={{ listStyle: 'none', padding: 0 }}>
        {items.map((it, idx) => {
          const unitPrice = orderMoney && typeof it.price === 'number' && Number.isFinite(it.price)
            ? `${it.price.toFixed(orderMoney.scale)} ${orderMoney.currency}`
            : it.price ?? '—'
          return (
            <li key={idx} style={{ borderBottom: '1px solid #eee', padding: 8 }}>
              <div>SKU: {it.sku || it.offer_id || '—'}</div>
              <div>Кол-во: {it.qty ?? '—'} | Цена: {unitPrice}</div>
            </li>
          )
        })}
      </ul>
      <a href="/account#tab=orders"><button>К заказам</button></a>
    </div>
  )
}

function LoadOrder({ id, revision, guestToken, login, saas, onPremCheckout = false, adapterMethods }: {
  id: string; revision: string | null; guestToken?: string; login: string; saas: boolean; onPremCheckout?: boolean
  adapterMethods?: AdapterMethod[] | null
}) {
  const [order, setOrder] = useState<Order>()
  const [status, setStatus] = useState<number>()

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      const path = `/api/orders/${encodeURIComponent(id)}`
      const signal = controller.signal
      try {
        const response = guestToken
          ? await fetch(path + '?' + new URLSearchParams({ token: guestToken }), { cache: 'no-store', signal })
          : await buyerFetch(path, revision!, { signal })
        if (!response.ok) {
          if (!signal.aborted) setStatus(response.status)
          return
        }
        const data = await readOrder(response, id)
        if (!signal.aborted) setOrder(data)
      } catch {
        if (!signal.aborted) setStatus(502)
      }
    }
    void load()
    return () => controller.abort()
  }, [id, revision, guestToken])

  if (order) return <OrderDetails order={order} revision={revision} saas={saas} onPremCheckout={onPremCheckout}
    adapterMethods={adapterMethods} />
  if (status === 401 && !guestToken) return <p>Сессия истекла. <a href={login}>Войдите снова</a>.</p>
  if (status === 401 || status === 403 || status === 404) return <p>Заказ недоступен.</p>
  if (status) return <p>Не удалось загрузить заказ.</p>
  return <p>Загружаем заказ…</p>
}

export default function OrderDetailsPage({ id, saas = false, orderHistoryOnly = false, onPremCheckout = false, adapterMethods }: Props) {
  const router = useRouter()
  const revision = useBuyerRevision()
  const guestToken = router.query.token
  const login = orderHistoryOnly ? orderHistoryLoginHref() : buyerLoginHref(`/orders/${encodeURIComponent(id)}`)
  if (!router.isReady) return <p>Загружаем заказ…</p>
  if (guestToken !== undefined) {
    if (typeof guestToken !== 'string' || !guestToken) return <p>Ссылка на заказ недействительна.</p>
    return <LoadOrder key={JSON.stringify([id, guestToken])} id={id} guestToken={guestToken} revision={null} login={login} saas={saas} />
  }
  if (revision === undefined) return <p>Загружаем заказ…</p>
  if (revision === null) return <p><a href={login}>Войдите</a>, чтобы открыть заказ.</p>
  return <LoadOrder key={JSON.stringify([id, revision])} id={id} revision={revision} login={login}
    saas={saas} onPremCheckout={onPremCheckout} adapterMethods={adapterMethods} />
}

export const getServerSideProps: GetServerSideProps<Props> = async ({ params, query, req, res }) => {
  const id = params?.id
  if (typeof id !== 'string' || !id) return { notFound: true }
  const store = await resolveStoreWithCore(req.headersDistinct?.host ?? req.headers.host)
  if (!store) return { notFound: true }
  res.setHeader('Cache-Control', 'private, no-store')
  if (query.token !== undefined && legalMode() !== 'pilot') {
    res.setHeader('Referrer-Policy', 'no-referrer')
    return { redirect: { destination: validOrderId(id) ? `/orders/${id}` : '/account', permanent: false } }
  }
  return { props: { id, saas: Boolean(store.hostname) && validOrderId(id),
    onPremCheckout: onPremCheckoutConnection(store) !== undefined,
    adapterMethods: validOrderId(id) && query.token === undefined ? await storefrontAdapterMethods(createStoreApi(store)) : null,
    orderHistoryOnly: legalMode() === 'required' && Boolean(store.hostname) } }
}
