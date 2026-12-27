import type { GetServerSideProps } from 'next'
import { storeCheckoutProviders } from '../../lib/server/checkout-providers'
import { storefrontAdapterMethods } from '../../lib/server/checkout-adapters'
import type { AdapterMethod } from '../../lib/checkout-adapters'
import { createStoreApi } from '../../lib/server/store-api'
import { resolveStoreWithCore } from '../../lib/server/store-domain'
import OrderPayment from '../../components/OrderPayment'
import AdapterOrderDetails from '../../components/AdapterOrderDetails'
import Header from '../../components/Header'
import { validOrderId } from '../../lib/server/guest-order-session'
import { legalMode } from '../../lib/server/store-legal'
import { orderHistoryLoginHref } from '../../lib/buyer-session'
import { useI18n } from '../../lib/i18n'

const copy = {
  ru: { title: 'Статус заказа', missing: 'Укажите номер заказа.' },
  en: { title: 'Order status', missing: 'Enter the order ID.' },
}

type Props = { orderId: string | null; testPayment?: boolean; canSignInForOrders?: boolean; adapterMethods?: AdapterMethod[] | null }

export const getServerSideProps: GetServerSideProps<Props> = async ({ req, res, query }) => {
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  const store = await resolveStoreWithCore(req.headersDistinct?.host ?? req.headers.host)
  if (!store?.hostname) return { notFound: true }
  const orderId = validOrderId(query.order_id) ? query.order_id : null
  const api = createStoreApi(store)
  const adapterMethods = orderId ? await storefrontAdapterMethods(api) : null
  const providers = orderId && adapterMethods === null ? await storeCheckoutProviders(api) : null
  return { props: { orderId, adapterMethods, testPayment: providers?.payment === 'yookassa-test', canSignInForOrders: legalMode() === 'required' } }
}

export default function CheckoutReturn(props: Props) {
  return <StorefrontOrderStatus key={props.orderId} {...props} />
}

function StorefrontOrderStatus({ orderId: id, testPayment, canSignInForOrders, adapterMethods = null }: Props) {
  const { lang } = useI18n()
  const labels = copy[lang]
  const signInHref = canSignInForOrders ? orderHistoryLoginHref() : undefined
  const payment = id ? <OrderPayment orderId={id} showSaleTermsVersion allowCancel testPayment={testPayment}
    signInHref={signInHref} readOnly={adapterMethods !== null} /> : null
  return (
    <>
      <Header />
      <main style={{ maxWidth: 720, margin: '0 auto', padding: 16 }}>
        <h1>{labels.title}</h1>
        {id && adapterMethods ? <AdapterOrderDetails orderId={id} methods={adapterMethods} legacy={payment}
          signInHref={signInHref} showSaleTermsVersion />
          : payment ?? <p>{labels.missing}</p>}
      </main>
    </>
  )
}
