import type { GetServerSideProps } from 'next'
import { resolveStoreWithCore } from '../../lib/server/store-domain'
import OrderPayment from '../../components/OrderPayment'
import { useEffect, useState } from 'react'
import Header from '../../components/Header'
import { validOrderId } from '../../lib/server/guest-order-session'

type Props = { orderId: string | null }

export const getServerSideProps: GetServerSideProps<Props> = async ({ req, res, query }) => {
  const store = await resolveStoreWithCore(req.headersDistinct?.host ?? req.headers.host)
  if (!store?.hostname) return { notFound: true }
  res.setHeader('Cache-Control', 'private, no-store')
  return { props: { orderId: validOrderId(query.order_id) ? query.order_id : null } }
}

export default function CheckoutReturn({ orderId }: Props) {
  return <StorefrontOrderStatus key={orderId} id={orderId} />
}

function StorefrontOrderStatus({ id }: { id: string | null }) {
  const [receipt, setReceipt] = useState<{ seller: string; version: string }>()
  useEffect(() => {
    if (!id) return
    try {
      const saved = sessionStorage.getItem(`sale-terms:order:${id}`)
      if (saved) setReceipt(JSON.parse(saved))
    } catch {
      // Payment is available independently of the locally displayed acceptance.
    }
  }, [id])
  return (
    <>
      <Header />
      <main style={{ maxWidth: 720, margin: '0 auto', padding: 16 }}>
        <h1>Статус заказа</h1>
        {receipt && <section>
          <p>Продавец {receipt.seller}</p>
          <p>Принята версия условий {receipt.version}</p>
        </section>}
        {id ? <OrderPayment orderId={id} /> : <p>Укажите номер заказа.</p>}
      </main>
    </>
  )
}
