import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { buyerFetch, useBuyerRevision } from '../lib/buyer-session'
import {
  adapterChoiceKey, adapterOrderSummary, adapterPayment, adapterRedirect, adapterShipments,
  type AdapterChoice, type AdapterMethod, type AdapterOrderSummary, type AdapterPayment, type AdapterShipments,
} from '../lib/checkout-adapters'
import { readAcceptedSaleTermsVersion } from '../lib/sale-terms'
import { formatShippingWindow } from '../lib/checkout-providers'
import RefundSummary from './RefundSummary'
import { formatMoney, readMoney, type ClientMoney } from '../lib/money'
import { buyerFiscalRecord, type BuyerFiscalRecord } from '../lib/order-fiscal-documents'
import OrderFiscalDocuments from './OrderFiscalDocuments'
import { useI18n } from '../lib/i18n'

const copy = {
  ru: {
    confirmation: 'Подтверждение заказа', confirmed: 'Заказ подтверждён', confirmationUnavailable: 'Сведения о подтверждении недоступны',
    payment: 'Оплата заказа', order: 'Заказ №', total: 'Сумма заказа', terms: 'Принята версия условий',
    loading: 'Проверяем оплату заказа…', cancelled: 'Заказ отменён. Резерв снят.',
    unavailable: 'Не удалось проверить оплату заказа.', signIn: 'Войти для просмотра заказов',
    unconfirmed: 'Не удалось подтвердить результат оплаты. Обновите статус заказа.',
    totalChanged: 'Сумма заказа изменилась. Обновите статус и проверьте сумму перед оплатой.',
    cancelUnconfirmed: 'Не удалось подтвердить отмену. Обновите статус заказа.',
    noMethods: 'Для этого заказа пока нет доступного способа оплаты.', method: 'Способ оплаты',
    testMode: 'тестовый режим', pay: 'Перейти к оплате', cancel: 'Отменить заказ',
    refresh: 'Обновить статус оплаты', reconcile: 'Сверить оплату', resume: 'Продолжить оплату', cancelPayment: 'Отменить платёж',
    statuses: { pending: 'Платёж обрабатывается', succeeded: 'Оплата подтверждена',
      failed: 'Платёж отклонён', cancelled: 'Платёж отменён', unknown: 'Проверяем результат оплаты' },
    receipt: { pending: 'Регистрируется', succeeded: 'Зарегистрирован', cancelled: 'Регистрация отменена', unknown: 'Статус уточняется' },
    refunds: { pending: 'В обработке', succeeded: 'Возвращён', failed: 'Отклонён', unknown: 'Статус уточняется' },
    refund: 'Возврат', fullRefund: 'Полный возврат', partialRefund: 'Частичный возврат',
    paymentReceipt: 'Чек оплаты', refundReceipt: 'Чек возврата:',
  },
  en: {
    confirmation: 'Order confirmation', confirmed: 'Order confirmed', confirmationUnavailable: 'Order confirmation is unavailable',
    payment: 'Order payment', order: 'Order #', total: 'Order total', terms: 'Accepted terms version',
    loading: 'Checking order payment…', cancelled: 'Order cancelled. Reservation released.',
    unavailable: 'Could not check the order payment.', signIn: 'Sign in to view orders',
    unconfirmed: 'The payment result could not be confirmed. Refresh the order status.',
    totalChanged: 'The order total changed. Refresh the status and check the amount before paying.',
    cancelUnconfirmed: 'Cancellation could not be confirmed. Refresh the order status.',
    noMethods: 'There are no payment methods available for this order yet.', method: 'Payment method',
    testMode: 'test mode', pay: 'Proceed to payment', cancel: 'Cancel order',
    refresh: 'Refresh payment status', reconcile: 'Check payment result', resume: 'Continue payment', cancelPayment: 'Cancel payment',
    statuses: { pending: 'Payment in progress', succeeded: 'Payment confirmed',
      failed: 'Payment declined', cancelled: 'Payment cancelled', unknown: 'Checking payment result' },
    receipt: { pending: 'Registering', succeeded: 'Registered', cancelled: 'Registration cancelled', unknown: 'Status unknown' },
    refunds: { pending: 'Pending', succeeded: 'Refunded', failed: 'Declined', unknown: 'Status unknown' },
    refund: 'Refund', fullRefund: 'Full refund', partialRefund: 'Partial refund',
    paymentReceipt: 'Payment receipt', refundReceipt: 'Refund receipt:',
  },
}
const shippingLabels = {
  pending: 'Отправление готовится', created: 'Отправление зарегистрировано', in_transit: 'В пути',
  delivered: 'Доставлено', failed: 'Ошибка отправления', cancelled: 'Отправление отменено', unknown: 'Статус уточняется',
}

type Props = {
  orderId: string; methods: AdapterMethod[]; legacy: ReactNode; readOnly?: boolean; signInHref?: string
  showSaleTermsVersion?: boolean
}

export default function AdapterOrderDetails(props: Props) {
  const revision = useBuyerRevision()
  if (revision === undefined) return null
  return <Details key={JSON.stringify([props.orderId, revision])} {...props} revision={revision} />
}

function Details({ orderId, methods, legacy, readOnly, signInHref, showSaleTermsVersion, revision }: Props & { revision: string | null }) {
  const { lang } = useI18n()
  const labels = copy[lang]
  const base = `/api/orders/${encodeURIComponent(orderId)}/checkout/adapters`
  const [payment, setPayment] = useState<AdapterPayment>()
  const [summary, setSummary] = useState<AdapterOrderSummary>()
  const [shipments, setShipments] = useState<AdapterShipments>()
  const [acceptedTerms, setAcceptedTerms] = useState<string>()
  const [fiscal, setFiscal] = useState<BuyerFiscalRecord>()
  const [selection, setSelection] = useState('')
  const [state, setState] = useState<'loading' | 'ready' | 'choose' | 'legacy' | 'unavailable' | 'cancelled'>('loading')
  const [busy, setBusy] = useState(false)
  const [startError, setStartError] = useState<'unconfirmed' | 'total-changed' | 'cancel-unconfirmed'>()
  const request = useRef<AbortController | null>(null)
  const fiscalRequest = useRef<AbortController | null>(null)
  const available = methods.filter(method => method.kind === 'payment' && method.currency === summary?.money.currency)

  const loadFiscal = useCallback(async () => {
    fiscalRequest.current?.abort()
    const controller = new AbortController()
    fiscalRequest.current = controller
    setFiscal(undefined)
    try {
      const response = await buyerFetch(base + '/fiscal-documents', revision, { signal: controller.signal })
      if (!response.ok) return
      const record = buyerFiscalRecord.parse(await response.json())
      if (!controller.signal.aborted && record.order_id === orderId) setFiscal(record)
    } catch {
      // Older Core deployments have no fiscal-document projection.
    } finally {
      if (fiscalRequest.current === controller) fiscalRequest.current = null
    }
  }, [base, orderId, revision])

  const load = useCallback(async () => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    const options = { signal: controller.signal }
    setPayment(undefined)
    setSummary(undefined)
    setShipments(undefined)
    setState('loading')
    setAcceptedTerms(undefined)
    setStartError(undefined)
    void loadFiscal()
    try {
      const [result, posted] = await Promise.all([
        buyerFetch(base + '/payment', revision, options),
        buyerFetch(base + '/shipments', revision, options).catch(() => undefined),
      ])
      if (controller.signal.aborted) return
      if (result.ok) {
        const data = await result.json()
        if (controller.signal.aborted) return
        if (data?.summary !== undefined) {
          const current = adapterOrderSummary.parse(data.summary)
          setSummary(current)
          const cancelled = current.status === 'cancelled' && current.reservation_state === 'released'
          setState(cancelled ? 'cancelled' : current.can_start_payment ? 'choose' : 'unavailable')
        } else {
          setPayment(adapterPayment.parse(data))
          setState('ready')
        }
        setAcceptedTerms(readAcceptedSaleTermsVersion(result.headers))
      } else {
        const error: unknown = (await result.json().catch(() => null))?.error
        if (controller.signal.aborted) return
        if (result.status === 401 || result.status === 403) {
          fiscalRequest.current?.abort()
          setFiscal(undefined)
        }
        if (result.status === 404 && error === 'historical_payment') {
          setState('legacy')
        } else {
          setState('unavailable')
        }
      }
      if (posted?.ok && result.status !== 401 && result.status !== 403) {
        const info = adapterShipments.safeParse(await posted.json())
        if (!controller.signal.aborted && info.success) setShipments(info.data)
      }
    } catch {
      if (!controller.signal.aborted) setState('unavailable')
    } finally {
      if (request.current === controller) request.current = null
    }
  }, [base, loadFiscal, revision])

  useEffect(() => {
    void load()
    return () => {
      request.current?.abort()
      request.current = null
      fiscalRequest.current?.abort()
      fiscalRequest.current = null
    }
  }, [load])

  async function pay(choice: AdapterChoice, expectedMoney?: ClientMoney | null, cancel = false) {
    if (request.current || readOnly) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setStartError(undefined)
    try {
      const { profile_id, profile_version, method_id } = choice
      const result = await buyerFetch(base + (cancel ? '/payment/cancel' : '/payment'), revision, {
        method: 'POST', signal: controller.signal,
        ...(cancel ? {} : { headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ profile_id, profile_version, method_id, expected_money: expectedMoney ?? undefined }) }),
      })
      if (result.status === 409 && (await result.clone().json().catch(() => null))?.error === 'checkout_adapter_order_total_changed') {
        if (!controller.signal.aborted) {
          setStartError('total-changed')
          setSelection('')
          setState('unavailable')
          setSummary(undefined)
        }
        return
      }
      if (!result.ok) {
        if ([401, 403, 404].includes(result.status) && !controller.signal.aborted) {
          setSummary(undefined)
          setPayment(undefined)
          setShipments(undefined)
          setAcceptedTerms(undefined)
          fiscalRequest.current?.abort()
          setFiscal(undefined)
        }
        throw new Error()
      }
      const current = adapterPayment.parse(await result.json())
      if (controller.signal.aborted) return
      setPayment(current)
      setState('ready')
      void loadFiscal()
      const url = current.next_action && adapterRedirect(current.next_action.redirect_url)
      if (!cancel && url && current.status === 'pending') window.location.assign(url)
    } catch {
      // A transport error may follow a committed attempt. Only refresh can rediscover it.
      if (!controller.signal.aborted) {
        setStartError('unconfirmed')
        setState('unavailable')
      }
    } finally {
      if (request.current === controller) {
        request.current = null
        setBusy(false)
      }
    }
  }

  async function cancelUnpaidOrder() {
    if (request.current || readOnly || !summary?.can_start_payment) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setStartError(undefined)
    try {
      const response = await buyerFetch(`/api/orders/${encodeURIComponent(orderId)}/cancel`, revision, {
        method: 'POST', signal: controller.signal,
      })
      if (controller.signal.aborted) return
      if (!response.ok) throw new Error()
      const result = await response.json()
      if (controller.signal.aborted) return
      if (result?.id !== orderId || result.status !== 'cancelled') throw new Error()
      request.current = null
      setBusy(false)
      void load()
    } catch {
      if (!controller.signal.aborted) {
        setSummary(undefined)
        setAcceptedTerms(undefined)
        setShipments(undefined)
        fiscalRequest.current?.abort()
        setFiscal(undefined)
        setState('unavailable')
        setStartError('cancel-unconfirmed')
      }
    } finally {
      if (request.current === controller) {
        request.current = null
        setBusy(false)
      }
    }
  }

  const method = available.find(item => adapterChoiceKey(item) === selection)
  const normalize = (value: string) => value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value
  const confirmedRefund = payment?.refund_summary && normalize(payment.refund_summary.refunded_amount)
  const refundState = confirmedRefund && confirmedRefund !== '0' && payment?.amount &&
    payment.currency === payment.refund_summary?.currency
    ? (confirmedRefund === normalize(payment.amount) ? labels.fullRefund : labels.partialRefund) : undefined
  const documents = fiscal?.documents ?? []
  const paymentReceipt = documents.some(document => document.refund_operation_id === null && document.purpose !== 'refund')
  const confirmation = fiscal?.confirmation
  const termsVersion = acceptedTerms ?? (confirmation?.status === 'confirmed' ? confirmation.sale_terms_version : undefined)
  const fiscalPayment = state === 'unavailable' && !payment ? fiscal?.payment : undefined
  return <>
    {confirmation && <section aria-label={labels.confirmation}>
      <h2>{labels.confirmation}</h2>
      <p>{confirmation.status === 'confirmed' ? labels.confirmed : labels.confirmationUnavailable}</p>
      {confirmation.status === 'confirmed' && confirmation.accepted_at &&
        <time dateTime={confirmation.accepted_at}>{new Intl.DateTimeFormat(lang === 'ru' ? 'ru-RU' : 'en-US', {
          dateStyle: 'medium', timeStyle: 'short',
        }).format(new Date(confirmation.accepted_at))}</time>}
    </section>}
    {state === 'legacy' ? legacy : <section aria-label={labels.payment}>
      {showSaleTermsVersion && (summary || payment || confirmation) && <h2 style={{ overflowWrap: 'anywhere' }}>{labels.order} <bdi>{orderId}</bdi></h2>}
      {showSaleTermsVersion && termsVersion && <p style={{ overflowWrap: 'anywhere' }}>{labels.terms} {termsVersion}</p>}
      {summary && <p>{labels.total} {formatMoney(summary.money)}</p>}
      {state === 'loading' && <p role="status">{labels.loading}</p>}
      {state === 'cancelled' && <p role="status">{labels.cancelled}</p>}
      {fiscalPayment && <>
        <p role="status">{labels.statuses[fiscalPayment.status]}</p>
        {!summary && <p>{labels.total} {formatMoney(fiscalPayment.money)}</p>}
      </>}
      {state === 'unavailable' && !fiscalPayment && <>
        <p role="status">{labels.unavailable}</p>
        {signInHref && <p><a href={signInHref}>{labels.signIn}</a></p>}
      </>}
      {startError === 'unconfirmed' && <p role="alert">{labels.unconfirmed}</p>}
      {startError === 'total-changed' && <p role="alert">{labels.totalChanged}</p>}
      {startError === 'cancel-unconfirmed' && <p role="alert">{labels.cancelUnconfirmed}</p>}
      {state === 'choose' && summary && available.length === 0 && <p role="status">{labels.noMethods}</p>}
      {state === 'choose' && summary && available.length > 0 && <fieldset disabled={busy || readOnly}>
        <legend>{labels.method}</legend>
        {available.map(choice => {
          const key = adapterChoiceKey(choice)
          return <div key={key}><label><input type="radio" name="adapter-payment" value={key}
            checked={selection === key} onChange={() => setSelection(key)} />
            {' '}{choice.title} · {choice.profileTitle} · {choice.currency}{choice.mode === 'test' ? ` · ${labels.testMode}` : ''}
          </label></div>
        })}
        <button type="button" disabled={!method} onClick={() => method && void pay(method, summary.money)}>{labels.pay}</button>
      </fieldset>}
      {state === 'choose' && summary?.can_start_payment && !readOnly &&
        <button type="button" disabled={busy} onClick={() => void cancelUnpaidOrder()}>{labels.cancel}</button>}
      {state === 'ready' && payment && <>
        <p role="status">{labels.statuses[payment.status]}</p>
        {!summary && payment.amount && payment.currency && <p>{labels.total} {payment.amount} {payment.currency}</p>}
        {payment.receipt_status && !paymentReceipt && <p>{labels.paymentReceipt} · {labels.receipt[payment.receipt_status]}</p>}
        {refundState && <p>{refundState}</p>}
        <RefundSummary summary={payment.refund_summary} lang={lang} />
        {payment.refunds?.map(item => <p key={item.refund_id}>
          {labels.refund}{item.amount && item.currency && <> {item.amount} {item.currency}</>} · {labels.refunds[item.status]}
          {item.receipt_status && !documents.some(document => document.refund_operation_id === item.refund_id) &&
            <> · {labels.refundReceipt} {labels.receipt[item.receipt_status]}</>}
        </p>)}
        {['pending', 'unknown'].includes(payment.status) && !readOnly && <button type="button" disabled={busy}
          onClick={() => void pay(payment, readMoney(payment.money))}>{payment.status === 'unknown' ? labels.reconcile : labels.resume}</button>}
        {payment.actions?.includes('cancel') && !readOnly && <button type="button" disabled={busy}
          onClick={() => void pay(payment, undefined, true)}>{labels.cancelPayment}</button>}
      </>}
      {state !== 'loading' && <button type="button" disabled={busy} onClick={() => void load()}>{labels.refresh}</button>}
    </section>}
    <OrderFiscalDocuments documents={documents} />
    {shipments && (shipments.delivery || shipments.shipments.length > 0) && <section>
      <h2>Доставка заказа</h2>
      {shipments.delivery?.delivery_mode && <p>{shipments.delivery.delivery_mode === 'door' ? 'Доставка до двери' : 'Пункт выдачи'}</p>}
      {shipments.delivery?.label && <p>{shipments.delivery.label}</p>}
      {shipments.delivery?.address && <p>{shipments.delivery.address}</p>}
      {shipments.delivery?.fee && shipments.delivery.currency && <p>Стоимость доставки {shipments.delivery.fee} {shipments.delivery.currency}</p>}
      {shipments.delivery?.min_days !== undefined && shipments.delivery.max_days !== undefined &&
        <p>Срок доставки · {formatShippingWindow(shipments.delivery.min_days, shipments.delivery.max_days)}</p>}
      {shipments.shipments.map((shipment, index) => <section key={shipment.operation_id}>
        <h3>Отправление {index + 1}</h3>
        <p>{shippingLabels[shipment.status]}</p>
        {shipment.tracking_number && <p>Трек-номер <bdi>{shipment.tracking_number}</bdi></p>}
        {shipment.items?.length ? <ul>{shipment.items.map(item => <li key={item.offer_id}>
          {item.offer_id} · {item.quantity} шт.
        </li>)}</ul> : null}
      </section>)}
    </section>}
  </>
}
