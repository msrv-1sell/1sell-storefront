import { useCallback, useEffect, useRef, useState } from 'react'
import type { CartItem } from '../cart'
import { shippingQuoteError, shippingQuoteSchema, type CarrierDeliveryMode, type ShippingQuote } from '../checkout-providers'

type QuoteState = {
  context: string
  quote: ShippingQuote
}

export function useShippingQuote(cityCode: number | null, cartItems: CartItem[], mode: CarrierDeliveryMode) {
  const items = cartItems.map(item => ({ offer_id: item.productId, qty: item.qty }))
    .sort((a, b) => a.offer_id.localeCompare(b.offer_id))
  const context = JSON.stringify([mode, cityCode, items])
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

  async function calculate() {
    if (cityCode === null || !items.length || active.current) return
    cancel()
    const controller = new AbortController()
    active.current = controller
    setPending(context)
    try {
      const response = await fetch('/api/checkout/shipping/quote', {
        method: 'POST',
        signal: controller.signal,
        cache: 'no-store',
        headers: { 'content-type': 'application/json', 'x-requested-with': 'storefront' },
        body: JSON.stringify({ provider: 'cdek', city_code: cityCode, items }),
      })
      if (active.current !== controller) return
      if (!response.ok) {
        setNotice({ context, text: shippingQuoteError(response.status) })
        return response.status
      }
      const quote = shippingQuoteSchema.parse(await response.json())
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
      if (active.current === controller) setNotice({ context, text: shippingQuoteError(503) })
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
