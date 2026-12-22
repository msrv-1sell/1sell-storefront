import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import { getSession, sessionEventName } from '../lib/session'
import { buyerFetch, orderHistoryLoginHref, useBuyerRevision } from '../lib/buyer-session'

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
  const revision = useBuyerRevision()
  const active = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [recoveredId, setRecoveredId] = useState<string>()
  useEffect(() => {
    let token = getSession()?.revision
    function reset() {
      const current = getSession()?.revision
      if (current === token) return
      token = current
      active.current?.abort()
      active.current = null
      setRecoveredId(undefined)
      setBusy(false)
      setNotice('')
    }
    window.addEventListener(sessionEventName, reset)
    window.addEventListener('storage', reset)
    return () => {
      active.current?.abort()
      window.removeEventListener(sessionEventName, reset)
      window.removeEventListener('storage', reset)
    }
  }, [])

  async function check() {
    if (active.current || revision === undefined) return
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setNotice('')
    const token = getSession()?.revision
    try {
      const response = await buyerFetch('/api/orders/checkout/result', token, {
        headers: { 'Idempotency-Key': orderKey }, signal: controller.signal,
      })
      const result = response.ok ? await response.json() : null
      if (controller.signal.aborted) return
      if (getSession()?.revision !== token || response.status === 404) {
        setNotice('Результат заказа пока недоступен в этом сеансе.')
      } else if (typeof result?.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(result.id)) {
        // The authorized result identifies the order, but carries no proof of the original cart revision.
        setRecoveredId(result.id)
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

  async function openOrder() {
    if (!recoveredId || busy) return
    setBusy(true)
    setNotice('')
    try {
      if (await router.push(`/checkout/return?order_id=${encodeURIComponent(recoveredId)}`)) {
        onRecovered()
        return
      }
    } catch {
      // Keep the accepted result available if navigation fails.
    }
    setNotice('Не удалось открыть заказ. Попробуйте ещё раз.')
    setBusy(false)
  }

  return <section className="sf-container" style={{ paddingBlock: 24 }}>
    {recoveredId ? <>
      <h1>Заказ уже создан</h1>
      <p role="status">Корзина сохранена. Откройте существующий заказ, чтобы проверить статус или продолжить оплату.</p>
      <button type="button" disabled={busy} onClick={() => void openOrder()}>Открыть заказ</button>
    </> : <>
      <h1>Проверить отправленный заказ</h1>
      <p>Ответ об оформлении не получен. Проверьте результат этой отправки.</p>
      <button type="button" disabled={busy || revision === undefined} onClick={() => void check()}>Проверить заказ</button>
      <p><a href={orderHistoryLoginHref('/checkout')}>Войти в свой аккаунт</a></p>
    </>}
    {notice && <p role="status">{notice}</p>}
  </section>
}
