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

const paymentLabels = {
  pending: 'Платёж обрабатывается', succeeded: 'Оплата подтверждена',
  failed: 'Платёж отклонён', cancelled: 'Платёж отменён', unknown: 'Проверяем результат оплаты',
}
const shippingLabels = {
  pending: 'Отправление готовится', created: 'Отправление зарегистрировано', in_transit: 'В пути',
  delivered: 'Доставлено', failed: 'Ошибка отправления', cancelled: 'Отправление отменено', unknown: 'Статус уточняется',
}
const receiptLabels = { pending: 'Регистрируется', succeeded: 'Зарегистрирован', cancelled: 'Регистрация отменена', unknown: 'Статус уточняется' }
const refundLabels = { pending: 'В обработке', succeeded: 'Возвращён', failed: 'Отклонён', unknown: 'Статус уточняется' }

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
  const base = `/api/orders/${encodeURIComponent(orderId)}/checkout/adapters`
  const [payment, setPayment] = useState<AdapterPayment>()
  const [summary, setSummary] = useState<AdapterOrderSummary>()
  const [shipments, setShipments] = useState<AdapterShipments>()
  const [acceptedTerms, setAcceptedTerms] = useState<string>()
  const [selection, setSelection] = useState('')
  const [state, setState] = useState<'loading' | 'ready' | 'choose' | 'legacy' | 'unavailable' | 'cancelled'>('loading')
  const [busy, setBusy] = useState(false)
  const [startError, setStartError] = useState<'unconfirmed' | 'total-changed' | 'cancel-unconfirmed'>()
  const request = useRef<AbortController | null>(null)
  const available = methods.filter(method => method.kind === 'payment' && method.currency === summary?.money.currency)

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
  }, [base, revision])

  useEffect(() => {
    void load()
    return () => { request.current?.abort(); request.current = null }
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
        }
        throw new Error()
      }
      const current = adapterPayment.parse(await result.json())
      if (controller.signal.aborted) return
      setPayment(current)
      setState('ready')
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
    ? (confirmedRefund === normalize(payment.amount) ? 'Полный возврат' : 'Частичный возврат') : undefined
  return <>
    {state === 'legacy' ? legacy : <section aria-label="Оплата заказа">
      {showSaleTermsVersion && (summary || payment) && <h2 style={{ overflowWrap: 'anywhere' }}>Заказ № <bdi>{orderId}</bdi></h2>}
      {showSaleTermsVersion && acceptedTerms && <p style={{ overflowWrap: 'anywhere' }}>Принята версия условий {acceptedTerms}</p>}
      {summary && <p>Сумма заказа {formatMoney(summary.money)}</p>}
      {state === 'loading' && <p role="status">Проверяем оплату заказа…</p>}
      {state === 'cancelled' && <p role="status">Заказ отменён. Резерв снят.</p>}
      {state === 'unavailable' && <>
        <p role="status">Не удалось проверить оплату заказа.</p>
        {signInHref && <p><a href={signInHref}>Войти для просмотра заказов</a></p>}
      </>}
      {startError === 'unconfirmed' && <p role="alert">Не удалось подтвердить результат оплаты. Обновите статус заказа.</p>}
      {startError === 'total-changed' && <p role="alert">Сумма заказа изменилась. Обновите статус и проверьте сумму перед оплатой.</p>}
      {startError === 'cancel-unconfirmed' && <p role="alert">Не удалось подтвердить отмену. Обновите статус заказа.</p>}
      {state === 'choose' && summary && available.length === 0 && <p role="status">Для этого заказа пока нет доступного способа оплаты.</p>}
      {state === 'choose' && summary && available.length > 0 && <fieldset disabled={busy || readOnly}>
        <legend>Способ оплаты</legend>
        {available.map(choice => {
          const key = adapterChoiceKey(choice)
          return <div key={key}><label><input type="radio" name="adapter-payment" value={key}
            checked={selection === key} onChange={() => setSelection(key)} />
            {' '}{choice.title} · {choice.profileTitle} · {choice.currency}{choice.mode === 'test' ? ' · тестовый режим' : ''}
          </label></div>
        })}
        <button type="button" disabled={!method} onClick={() => method && void pay(method, summary.money)}>Перейти к оплате</button>
      </fieldset>}
      {state === 'choose' && summary?.can_start_payment && !readOnly &&
        <button type="button" disabled={busy} onClick={() => void cancelUnpaidOrder()}>Отменить заказ</button>}
      {state === 'ready' && payment && <>
        <p role="status">{paymentLabels[payment.status]}</p>
        {!summary && payment.amount && payment.currency && <p>Сумма заказа {payment.amount} {payment.currency}</p>}
        {payment.receipt_status && <p>Чек оплаты · {receiptLabels[payment.receipt_status]}</p>}
        {refundState && <p>{refundState}</p>}
        <RefundSummary summary={payment.refund_summary} />
        {payment.refunds?.map(item => <p key={item.refund_id}>
          Возврат{item.amount && item.currency && <> {item.amount} {item.currency}</>} · {refundLabels[item.status]}
          {item.receipt_status && <> · Чек возврата: {receiptLabels[item.receipt_status]}</>}
        </p>)}
        {['pending', 'unknown'].includes(payment.status) && !readOnly && <button type="button" disabled={busy}
          onClick={() => void pay(payment, readMoney(payment.money))}>{payment.status === 'unknown' ? 'Сверить оплату' : 'Продолжить оплату'}</button>}
        {payment.actions?.includes('cancel') && !readOnly && <button type="button" disabled={busy}
          onClick={() => void pay(payment, undefined, true)}>Отменить платёж</button>}
      </>}
      {state !== 'loading' && <button type="button" disabled={busy} onClick={() => void load()}>Обновить статус оплаты</button>}
    </section>}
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
