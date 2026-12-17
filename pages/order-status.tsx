import { buyerFetch, useBuyerToken } from '../lib/buyer-session'
import { readCheckoutReceipt } from '../lib/checkout-receipt'
import { formatSaleAmount, readAcceptedSaleTermsVersion, readStoredSaleTermsReceipt, type SaleTermsReceipt } from '../lib/sale-terms'
import { getSession } from '../lib/session'
import { useEffect, useState } from 'react'
import Header from '../components/Header'

type Order = { id: string; status?: string; total?: number; saleTermsVersion?: string }
type Result = { order?: Order; receipt?: Partial<SaleTermsReceipt>; error?: string }
type Lookup = { id: string; allowLocalReceipt: boolean; revision: number }
const TERMINAL_STATUSES = new Set(['paid', 'fulfilled', 'failed', 'cancelled', 'canceled', 'completed'])

function OrderStatusResult({ id, token, allowLocalReceipt }: {
  id: string; token: string | null; allowLocalReceipt: boolean
}) {
  const [result, setResult] = useState<Result>()

  useEffect(() => {
    const saved = readStoredSaleTermsReceipt(id)
    if (allowLocalReceipt && !token) {
      const receipt = saved ?? readCheckoutReceipt(id)
      if (receipt) {
        setResult({ receipt })
        return
      }
    }

    const controller = new AbortController()
    const { signal } = controller
    let timer: ReturnType<typeof setTimeout> | undefined
    let polling = false

    async function load() {
      try {
        const path = `/api/orders/${encodeURIComponent(id)}`
        const response = token ? await buyerFetch(path, token, { signal })
          : await fetch(path, { cache: 'no-store', signal })
        if (signal.aborted) return
        if (!response.ok) {
          if (response.status < 500) polling = false
          setResult({ error: [401, 403, 404].includes(response.status) ? 'Заказ недоступен.' : 'Не удалось загрузить заказ.' })
          return
        }
        const data = await response.json()
        if (signal.aborted) return
        if ((data?.id ?? data?.order_id) !== id) throw new Error('Unexpected order ID')
        const saleTermsVersion = readAcceptedSaleTermsVersion(response.headers)
        const receipt = token && saleTermsVersion && saleTermsVersion === saved?.version ? saved : undefined
        setResult({ order: { ...data, id, saleTermsVersion }, receipt })
        polling = typeof data.status !== 'string' || !TERMINAL_STATUSES.has(data.status.toLowerCase())
      } catch {
        if (!signal.aborted) setResult({ error: 'Не удалось загрузить заказ.' })
      } finally {
        if (!signal.aborted && polling) timer = setTimeout(() => void load(), 5000)
      }
    }
    void load()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [id, token, allowLocalReceipt])

  if (!result) return <p>Загрузка...</p>
  if (result.error) return <p role="alert" style={{ color: '#b00' }}>{result.error}</p>

  const { order, receipt } = result
  const version = order?.saleTermsVersion ?? receipt?.version
  return (
    <section style={{ padding: 12, border: '1px solid #e5e7eb', borderRadius: 8 }}>
      {receipt && <>
        <h2>Заказ №{id} принят</h2>
        {receipt.seller && <p>Продавец {receipt.seller}</p>}
      </>}
      {order && <>
        {!receipt && <div><strong>#{order.id}</strong></div>}
        <div>Статус: {order.status || '—'}</div>
        <div>Сумма: {order.total ?? '—'}</div>
      </>}
      {!order && receipt?.total !== undefined && <p>Сумма {formatSaleAmount(receipt.total)}</p>}
      {version && <p style={{ overflowWrap: 'anywhere' }}>Принята версия условий {version}</p>}
    </section>
  )
}

export default function OrderStatusPage() {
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
        <h1>Статус заказа</h1>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
          <input placeholder="ID заказа" value={id} onChange={event => {
            setId(event.target.value)
            setLookup(undefined)
          }} />
          <button onClick={() => setLookup(previous => ({
            id,
            allowLocalReceipt: Boolean(previous?.id === id && previous.allowLocalReceipt && !token && readCheckoutReceipt(id)),
            revision: (previous?.revision ?? 0) + 1,
          }))}
            disabled={!id}>Проверить</button>
          {id && (
            <button onClick={async () => {
              try {
                await navigator.clipboard.writeText(`${window.location.origin}/order-status?id=${encodeURIComponent(id)}`)
                alert('Ссылка скопирована в буфер обмена')
              } catch {}
            }}>Скопировать ссылку</button>
          )}
        </div>
        {lookup && token !== undefined &&
          <OrderStatusResult key={JSON.stringify([lookup.id, token, lookup.revision])}
            id={lookup.id} token={token} allowLocalReceipt={lookup.allowLocalReceipt} />}
      </div>
    </>
  )
}
