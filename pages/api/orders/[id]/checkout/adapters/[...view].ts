import { adapterChoiceKey, adapterOrderSummary, adapterPayment, adapterPaymentChoice, adapterRedirect, adapterShipments } from '../../../../../../lib/checkout-adapters'
import { buyerBearer } from '../../../../../../lib/server/buyer-proxy'
import { adapterUrl } from '../../../../../../lib/server/checkout-adapters'
import { guestOrderSessionHeader, readGuestOrderSession, validOrderId } from '../../../../../../lib/server/guest-order-session'
import { withStore } from '../../../../../../lib/server/store-api'
import { readCoreFiscalRecord } from '../../../../../../lib/order-fiscal-documents'

export const config = { api: { bodyParser: { sizeLimit: '4kb' } } }

export default withStore(async (req, res, store) => {
  const { id } = req.query
  const view = Array.isArray(req.query.view) ? req.query.view.join('/') : undefined
  if (!store.hostname || !validOrderId(id) ||
      (view !== 'payment' && view !== 'shipments' && view !== 'payment/cancel' && view !== 'fiscal-documents')) {
    return res.status(404).end()
  }
  const start = view === 'payment' && req.method === 'POST'
  const cancel = view === 'payment/cancel' && req.method === 'POST'
  if (!(req.method === 'GET' && view !== 'payment/cancel') && !start && !cancel) {
    res.setHeader('Allow', view === 'payment' ? 'GET, POST' : view === 'payment/cancel' ? 'POST' : 'GET')
    return res.status(405).end()
  }
  if ((start || cancel) && req.headers['x-requested-with'] !== 'storefront') return res.status(403).end()

  const headers: Record<string, string> = { accept: 'application/json' }
  if (req.headers.authorization !== undefined) {
    const bearer = buyerBearer(req)
    if (!bearer) return res.status(401).end()
    headers.authorization = bearer
  } else {
    const token = readGuestOrderSession(req, store, id)
    if (!token) return res.status(401).end()
    headers[guestOrderSessionHeader] = token
  }
  const input = start ? adapterPaymentChoice.safeParse(req.body) : undefined
  if (input && !input.success) return res.status(422).json({ error: 'order_payment_unavailable' })
  if (input) headers['content-type'] = 'application/json'

  try {
    const url = adapterUrl(store, `/orders/${encodeURIComponent(id)}/${view}`)
    const response = await store.fetchCore(url.href, {
      method: req.method, headers, cache: 'no-store', redirect: 'error',
      signal: AbortSignal.timeout(12000), body: input ? JSON.stringify(input.data) : undefined,
    })
    if (!response.ok) {
      const data = await response.json().catch(() => null)
      const code: unknown = data?.error?.code ?? data?.detail?.code
      if (!start && view === 'payment' && response.status === 404 && code === 'checkout_adapter_operation_not_found') {
        const summaryUrl = adapterUrl(store, `/orders/${encodeURIComponent(id)}/summary`)
        const beforePayment = await store.fetchCore(summaryUrl.href, {
          headers, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000),
        })
        if (!beforePayment.ok) {
          if (beforePayment.status === 404) {
            const failure = await beforePayment.json().catch(() => null)
            if ((failure?.error?.code ?? failure?.detail?.code) === 'checkout_adapter_historical_payment') {
              return res.status(404).json({ error: 'historical_payment' })
            }
          }
          return res.status(beforePayment.status).json({ error: 'order_details_unavailable' })
        }
        const summary = adapterOrderSummary.parse(await beforePayment.json())
        if (summary.order_id !== id) return res.status(502).end()
        const acceptedVersion = beforePayment.headers.get('X-Sale-Terms-Version')
        if (acceptedVersion) res.setHeader('X-Sale-Terms-Version', acceptedVersion)
        return res.json({ summary })
      }
      if (start && response.status === 409 && code === 'checkout_adapter_order_total_changed') {
        return res.status(409).json({ error: 'checkout_adapter_order_total_changed' })
      }
      return res.status(response.status).json({ error: 'order_details_unavailable' })
    }
    const data: unknown = await response.json()
    if (view === 'fiscal-documents') {
      const record = readCoreFiscalRecord(data)
      if (record.order_id !== id) return res.status(502).end()
      return res.json(record)
    }
    if (view === 'shipments') {
      const value = adapterShipments.parse(data)
      if (value.shipments.some(shipment => shipment.order_id !== id)) return res.status(502).end()
      return res.json(value)
    }
    const { next_action, ...value } = adapterPayment.parse(data)
    if (value.order_id !== id || (input && adapterChoiceKey(input.data) !== adapterChoiceKey(value))) {
      return res.status(502).end()
    }
    const redirect = start && value.status === 'pending' && next_action && adapterRedirect(next_action.redirect_url)
    const version = response.headers.get('X-Sale-Terms-Version')
    if (req.method === 'GET' && version) res.setHeader('X-Sale-Terms-Version', version)
    return res.json({ ...value, ...(redirect && { next_action: { type: 'redirect', redirect_url: redirect } }) })
  } catch {
    return res.status(502).json({ error: 'order_details_unavailable' })
  }
}, { buyerSession: true })
