import type { GetServerSideProps } from 'next'
import { validOrderId } from '../lib/server/guest-order-session'
import { resolveStoreWithCore } from '../lib/server/store-domain'

export default function OrderPlaced() { return null }

export const getServerSideProps: GetServerSideProps = async ({ query, req, res }) => {
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  const store = await resolveStoreWithCore(req.headersDistinct?.host ?? req.headers.host)
  if (!store) return { notFound: true }
  const id = validOrderId(query.id) ? encodeURIComponent(query.id) : null
  return { redirect: { permanent: false, destination: id
    ? store.hostname ? `/checkout/return?order_id=${id}` : `/order-status?id=${id}`
    : '/account#tab=orders' } }
}
