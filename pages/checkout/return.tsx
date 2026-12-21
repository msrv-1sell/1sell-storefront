import type { GetServerSideProps } from 'next'
import { storeCheckoutProviders } from '../../lib/server/checkout-providers'
import { createStoreApi } from '../../lib/server/store-api'
import { resolveStoreWithCore } from '../../lib/server/store-domain'
import OrderPayment from '../../components/OrderPayment'
import { readStoredSaleTermsReceipt, type SaleTermsReceipt } from '../../lib/sale-terms'
import { useEffect, useState } from 'react'
import Header from '../../components/Header'
import { validOrderId } from '../../lib/server/guest-order-session'
import { legalMode } from '../../lib/server/store-legal'
import { orderHistoryLoginHref } from '../../lib/buyer-session'
import { useI18n } from '../../lib/i18n'

const copy = {
  ru: { title: 'Статус заказа', missing: 'Укажите номер заказа.' },
  en: { title: 'Order status', missing: 'Enter the order ID.' },
}

type Props = { orderId: string | null; testPayment?: boolean; canSignInForOrders?: boolean }

export const getServerSideProps: GetServerSideProps<Props> = async ({ req, res, query }) => {
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  const store = await resolveStoreWithCore(req.headersDistinct?.host ?? req.headers.host)
  if (!store?.hostname) return { notFound: true }
  const orderId = validOrderId(query.order_id) ? query.order_id : null
  const providers = orderId ? await storeCheckoutProviders(createStoreApi(store)) : null
  return { props: { orderId, testPayment: providers?.payment === 'yookassa-test', canSignInForOrders: legalMode() === 'required' } }
}

export default function CheckoutReturn({ orderId, testPayment, canSignInForOrders }: Props) {
  return <StorefrontOrderStatus key={orderId} orderId={orderId} testPayment={testPayment} canSignInForOrders={canSignInForOrders} />
}

function StorefrontOrderStatus({ orderId: id, testPayment, canSignInForOrders }: Props) {
  const { lang } = useI18n()
  const labels = copy[lang]
  const [receipt, setReceipt] = useState<SaleTermsReceipt>()
  useEffect(() => {
    if (id) setReceipt(readStoredSaleTermsReceipt(id))
  }, [id])
  return (
    <>
      <Header />
      <main style={{ maxWidth: 720, margin: '0 auto', padding: 16 }}>
        <h1>{labels.title}</h1>
        {id ? <OrderPayment orderId={id} showSaleTermsVersion saleTermsReceipt={receipt} allowCancel testPayment={testPayment}
          signInHref={canSignInForOrders ? orderHistoryLoginHref() : undefined} /> : <p>{labels.missing}</p>}
      </main>
    </>
  )
}
