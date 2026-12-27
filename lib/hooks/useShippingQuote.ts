import { useCallback, useEffect, useRef, useState } from 'react'
import type { CartItem } from '../cart'
import { shippingQuoteError, shippingQuoteSchema, type CarrierDeliveryMode, type ShippingQuote } from '../checkout-providers'
import { adapterChoiceKey, adapterQuote, type AdapterMethod } from '../checkout-adapters'
import { readMoney, sameMoney, type ClientMoney } from '../money'
import { buyerFetch } from '../buyer-session'

type Quote = Omit<ShippingQuote, 'provider' | 'currency'> & {
  currency: string; money?: ClientMoney | null; subtotal_money?: ClientMoney; total_money?: ClientMoney
}

type QuoteState = {
  context: string
  quote: Quote
}

type AdapterDestination = { locality: string; address: string } |
  { addressId?: number; buyerRevision?: string | null; addressStamp?: string }

export function useShippingQuote(cityCode: number | null, cartItems: CartItem[], mode: CarrierDeliveryMode,
                                 adapter?: AdapterMethod, destination?: AdapterDestination) {
  const items = cartItems.map(item => ({ offer_id: item.productId, qty: item.qty }))
    .sort((a, b) => a.offer_id.localeCompare(b.offer_id))
  const context = JSON.stringify([mode, adapter ? adapterChoiceKey(adapter) : cityCode, destination, items])
  const active = useRef<AbortController | null>(null)
  const [calculation, setCalculation] = useState<QuoteState>()
  const [pickupCode, setPickupCode] = useState('')
  const [pending, setPending] = useState<string>()
  const [notice, setNotice] = useState<{ context: string; text: string }>()

  const cancel = useCallback(() => {
    active.current?.abort()
    active.current = null
    setCalculation(undefined)
    setPickupCode('')
    setPending(undefined)
    setNotice(undefined)
  }, [])

  useEffect(() => {
    cancel()
    return () => active.current?.abort()
  }, [context, cancel])

  const invalidate = useCallback((message: string) => {
    cancel()
    setNotice({ context, text: message })
  }, [cancel, context])

  const current = calculation?.context === context ? calculation.quote : undefined
  useEffect(() => {
    if (!current) return
    const expires = Date.parse(current.expires_at)
    let timer: ReturnType<typeof setTimeout>
    const check = () => {
      const remaining = expires - Date.now()
      if (remaining <= 0) invalidate('Срок расчёта истёк. Рассчитайте доставку заново.')
      else timer = setTimeout(check, Math.min(remaining, 2_147_483_647))
    }
    check()
    return () => clearTimeout(timer)
  }, [current, invalidate])

  function failure(status: number) {
    if (destination && !('locality' in destination)) {
      if (status === 401 || status === 403) return 'Войдите в аккаунт, чтобы рассчитать доставку на сохранённый адрес.'
      if (status === 404) return 'Сохранённый адрес недоступен. Выберите адрес и рассчитайте доставку заново.'
    }
    if (!adapter || status === 409 || status === 429) return shippingQuoteError(status)
    return status === 422 ? 'Доставка по этому адресу недоступна для выбранных товаров.'
      : 'Не удалось рассчитать доставку. Повторите расчёт или выберите другой способ.'
  }

  async function calculate(pricing?: { current?: ClientMoney | null; refresh: () => Promise<void> }) {
    const saved = destination && !('locality' in destination) ? destination : undefined
    const quoteDestination = saved
      ? saved.addressId && saved.buyerRevision ? { address_id: saved.addressId } : undefined
      : destination && 'locality' in destination && destination.locality.trim() && destination.address.trim()
        ? { locality: destination.locality.trim(), address: destination.address.trim() }
        : undefined
    if ((adapter ? !quoteDestination : cityCode === null) || !items.length || active.current) return
    cancel()
    const controller = new AbortController()
    active.current = controller
    setPending(context)
    try {
      const body = adapter ? { profile_id: adapter.profile_id, profile_version: adapter.profile_version,
        method_id: adapter.method_id, destination: quoteDestination, items }
        : { provider: 'cdek', city_code: cityCode, items }
      const request: RequestInit = {
        method: 'POST',
        signal: controller.signal,
        cache: 'no-store',
        headers: { 'content-type': 'application/json', 'x-requested-with': 'storefront' },
        body: JSON.stringify(body),
      }
      const response = saved ? await buyerFetch('/api/checkout/adapters/quotes', saved.buyerRevision, request)
        : await fetch(adapter ? '/api/checkout/adapters/quotes' : '/api/checkout/shipping/quote', request)
      if (active.current !== controller) return
      if (!response.ok) {
        setNotice({ context, text: failure(response.status) })
        return response.status
      }
      const result: unknown = await response.json()
      let quote: Quote
      if (adapter) {
        const parsed = adapterQuote.parse(result)
        if (adapterChoiceKey(parsed) !== adapterChoiceKey(adapter) || parsed.currency !== adapter.currency) {
          setNotice({ context, text: failure(409) })
          return 409
        }
        quote = { ...parsed, fee: parsed.amount, money: readMoney(parsed.money),
          points: parsed.points.map(point => ({ code: point.id, address: point.address })) }
        if (pricing && parsed.subtotal_money && !sameMoney(parsed.subtotal_money, pricing.current)) {
          await pricing.refresh()
        }
      } else {
        quote = shippingQuoteSchema.parse(result)
      }
      if (active.current !== controller) return
      if ((quote.delivery_mode ?? 'pickup_point') !== mode) {
        setNotice({ context, text: shippingQuoteError(409) })
        return 409
      }
      if (Date.parse(quote.expires_at) <= Date.now()) {
        setNotice({ context, text: 'Срок расчёта истёк. Рассчитайте доставку заново.' })
      } else {
        setCalculation({ context, quote })
      }
    } catch {
      if (active.current === controller) setNotice({ context, text: failure(503) })
    } finally {
      if (active.current === controller) {
        active.current = null
        setPending(undefined)
      }
    }
  }

  const quote = current && Date.parse(current.expires_at) > Date.now() ? current : undefined
  const point = quote?.points.find(item => item.code === pickupCode)
  return { quote, point, setPickupCode, busy: pending === context,
    notice: notice?.context === context ? notice.text : undefined, calculate, cancel, invalidate }
}
