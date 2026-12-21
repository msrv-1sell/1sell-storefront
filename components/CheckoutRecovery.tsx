import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import { getSession } from '../lib/session'
import { orderHistoryLoginHref } from '../lib/buyer-session'

const pendingCheckout = 'storefront:pending-checkout'

export function pendingCheckoutKey() {
  try {
    const key = sessionStorage.getItem(pendingCheckout)
    return key && /^web-[A-Za-z0-9-]{1,60}$/.test(key) ? key : undefined
  } catch {
    return undefined
  }
}

export function savePendingCheckoutKey(key?: string) {
  try {
    if (key) sessionStorage.setItem(pendingCheckout, key)
    else sessionStorage.removeItem(pendingCheckout)
  } catch {
    // The current page can still check the result without browser storage.
  }
}

export default function CheckoutRecovery({ orderKey, onRecovered }: {
  orderKey: string
  onRecovered: () => void
}) {
  const router = useRouter()
  const active = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  useEffect(() => () => active.current?.abort(), [])

  async function check() {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setNotice('')
    const token = getSession()?.token
    try {
      const headers = new Headers({ 'Idempotency-Key': orderKey })
      if (token) headers.set('authorization', `Bearer ${token}`)
      const response = await fetch('/api/orders/checkout/result', {
        headers, cache: 'no-store', signal: controller.signal,
      })
      const result = response.ok ? await response.json() : null
      if (controller.signal.aborted) return
      if (getSession()?.token !== token || response.status === 404) {
        setNotice('Результат заказа пока недоступен в этом сеансе.')
      } else if (typeof result?.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(result.id)) {
        const path = `/checkout/return?order_id=${encodeURIComponent(result.id)}`
        if (await router.push(path)) onRecovered()
        else setNotice('Результат найден. Попробуйте открыть его ещё раз.')
      } else {
        setNotice('Не удалось проверить результат. Попробуйте ещё раз.')
      }
    } catch {
      if (!controller.signal.aborted) setNotice('Не удалось проверить результат. Попробуйте ещё раз.')
    } finally {
      if (!controller.signal.aborted) {
        setBusy(false)
        active.current = null
      }
    }
  }

  return <section className="sf-container" style={{ paddingBlock: 24 }}>
    <h1>Проверить отправленный заказ</h1>
    <p>Ответ об оформлении не получен. Проверьте результат этой отправки.</p>
    <button type="button" disabled={busy} onClick={() => void check()}>Проверить заказ</button>
    {notice && <p role="status">{notice}</p>}
    <p><a href={orderHistoryLoginHref('/checkout')}>Войти в свой аккаунт</a></p>
    <p><a href="/cart">Вернуться в корзину</a></p>
  </section>
}
