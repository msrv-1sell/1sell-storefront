import fetchFromNode from 'cross-fetch'
import { createMocks } from 'node-mocks-http'
import orders from '../pages/api/orders'
import orderDetail from '../pages/api/orders/[id]'
import cancel from '../pages/api/orders/[id]/cancel'
import accountOrders from '../pages/api/account/orders'
import payment from '../pages/api/orders/[id]/checkout/payment'
import prepare from '../pages/api/orders/[id]/checkout/session'
import result from '../pages/api/orders/checkout/result'

jest.mock('cross-fetch', () => jest.fn())

const upstream = jest.mocked(fetchFromNode)
const originalEnv = process.env
const host = 'shop.example.test'
const otherHost = 'other.example.test'
const id = 'web-test-order'
const headers = { host, 'x-requested-with': 'storefront' }
const sessionHeader = 'X-Guest-Order-Session'
const metadata = () => Response.json({ tenant_id: 'shop', version: null, document_url: null })
const paymentState = {
  order_id: id, amount: '1000.00', currency: 'RUB', payment_status: 'requires_action', reservation_state: 'held',
}

beforeEach(() => {
  upstream.mockReset()
  process.env = {
    ...originalEnv,
    SAAS_VERIFIED_DOMAINS: JSON.stringify({ [host]: 'shop', [otherHost]: 'shop' }),
    CORE_API_BASE_URL: 'https://core.example.test/api/v1/',
    STORE_SALE_TERMS: '{}',
  }
})

afterEach(() => { process.env = originalEnv })

test('SaaS cancellation sends the scoped guest cookie to the verified host and projects only the approved result', async () => {
  const prepared = createMocks({ method: 'POST', query: { id }, headers })
  await prepare(prepared.req, prepared.res)
  expect(prepared.res.statusCode).toBe(204)
  const [name, session] = String(prepared.res.getHeader('Set-Cookie')).split(';')[0].split('=')
  const cookies = { [name]: session }
  for (const [incoming, orderId, expected] of [
    [{ host }, id, 403],
    [{ ...headers, 'sec-fetch-site': 'cross-site' }, id, 403],
    [{ ...headers, 'sec-fetch-site': 'same-site' }, id, 403],
    [{ ...headers, host: otherHost }, id, 401],
    [headers, 'different-order', 401],
    [{ ...headers, authorization: 'Basic invalid' }, id, 401],
  ] as const) {
    const attempt = createMocks({ method: 'POST', query: { id: orderId }, headers: incoming })
    attempt.req.cookies = cookies
    await cancel(attempt.req, attempt.res)
    expect(attempt.res.statusCode).toBe(expected)
    expect(attempt.res.getHeader('Cache-Control')).toBe('private, no-store')
  }
  const forged = createMocks({ method: 'POST', query: { id, token: session }, headers: { ...headers, [sessionHeader]: session } })
  await cancel(forged.req, forged.res)
  expect(forged.res.statusCode).toBe(401)
  expect(upstream).not.toHaveBeenCalled()

  for (const status of [200, 409, 404]) {
    upstream.mockResolvedValueOnce(Response.json({ id, status: 'cancelled', guest_email: 'private-test-field' }, {
      status, headers: { [sessionHeader]: 'private-header' },
    }))
    const attempt = createMocks({
      method: 'POST', query: { id, token: 'ignored' }, body: { status: 'paid' },
      headers: { ...headers, 'sec-fetch-site': 'same-origin', [sessionHeader]: 'client-session' },
    })
    attempt.req.cookies = cookies
    await cancel(attempt.req, attempt.res)
    expect(attempt.res.statusCode).toBe(status)
    expect(attempt.res._getJSONData()).toEqual(status === 200 ? { id, status: 'cancelled' } : { error: 'order_cancel_rejected' })
    expect(attempt.res.getHeader(sessionHeader)).toBeUndefined()
    const [url, init] = upstream.mock.calls.slice(-1)[0]!
    expect(url).toBe(`https://core.example.test/api/v1/orders/${id}/cancel`)
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', cache: 'no-store' })
    expect(init?.body).toBeUndefined()
    const outbound = new Headers(init?.headers)
    expect(outbound.get('host')).toBe(host)
    expect(outbound.get(sessionHeader)).toBe(session)
    expect(outbound.has('authorization')).toBe(false)
  }
})

test('SaaS cancellation never retries a refused buyer as a guest or accepts a different result ID', async () => {
  const prepared = createMocks({ method: 'POST', query: { id }, headers })
  await prepare(prepared.req, prepared.res)
  const [name, session] = String(prepared.res.getHeader('Set-Cookie')).split(';')[0].split('=')
  const buyer = { ...headers, authorization: 'Bearer buyer-token' }
  for (const [reply, expected] of [
    [Response.json({ error: 'private-test-field' }, { status: 401 }), 401],
    [Response.json({ id: 'foreign-order', status: 'cancelled' }), 502],
  ] as const) {
    upstream.mockResolvedValueOnce(reply)
    const attempt = createMocks({ method: 'POST', query: { id }, headers: buyer })
    attempt.req.cookies = { [name]: session }
    await cancel(attempt.req, attempt.res)
    expect(attempt.res.statusCode).toBe(expected)
    const outbound = new Headers(upstream.mock.calls.slice(-1)[0]?.[1]?.headers)
    expect(outbound.get('authorization')).toBe('Bearer buyer-token')
    expect(outbound.has(sessionHeader)).toBe(false)
  }
  expect(upstream).toHaveBeenCalledTimes(2)
})

test('retries creation with the same guest session and scopes that session to the order and host', async () => {
  const provision = createMocks({ method: 'POST', query: { id }, headers })
  await prepare(provision.req, provision.res)
  expect(provision.res.statusCode).toBe(204)
  const cookie = String(provision.res.getHeader('Set-Cookie'))
  expect(cookie).toContain('HttpOnly')
  const [name, session] = cookie.split(';')[0].split('=')
  expect(session).toMatch(/^[a-zA-Z0-9_-]{43}$/)
  const cookies = { [name]: session }

  upstream.mockResolvedValueOnce(metadata()).mockRejectedValueOnce(new Error('Lost response'))
    .mockResolvedValueOnce(metadata()).mockResolvedValueOnce(Response.json({ id }, {
      status: 201, headers: { [sessionHeader]: session },
    }))
  for (const status of [502, 201]) {
    const attempt = createMocks({ method: 'POST', body: { id, items: [] }, headers })
    attempt.req.cookies = cookies
    await orders(attempt.req, attempt.res)
    expect(attempt.res.statusCode).toBe(status)
    expect(attempt.res.getHeader(sessionHeader)).toBeUndefined()
    const [, init] = upstream.mock.calls.slice(-1)[0]!
    expect(new Headers(init?.headers).get('idempotency-key')).toBe(id)
    expect(new Headers(init?.headers).get(sessionHeader)).toBe(session)
  }

  for (const [hostname, orderId] of [[otherHost, id], [host, 'another-order']]) {
    const foreign = createMocks({ method: 'GET', query: { id: orderId }, headers: {
      host: hostname, [sessionHeader]: session,
    } })
    foreign.req.cookies = cookies
    await payment(foreign.req, foreign.res)
    expect(foreign.res.statusCode).toBe(401)
  }
  expect(upstream).toHaveBeenCalledTimes(4)

  const refundSummary = { currency: 'RUB', refunded_amount: '250.25', pending_amount: '100.10' }
  upstream.mockResolvedValueOnce(Response.json({ ...paymentState, refund_summary: refundSummary }))
  const start = createMocks({ method: 'POST', query: { id }, headers, body: { amount: 1 } })
  start.req.cookies = cookies
  await payment(start.req, start.res)
  expect(start.res.statusCode).toBe(200)
  expect(start.res.getHeader('Cache-Control')).toBe('private, no-store')
  expect(start.res._getJSONData().refund_summary).toEqual(refundSummary)
  const [url, init] = upstream.mock.calls.slice(-1)[0]!
  expect(url).toBe(`https://core.example.test/api/v1/orders/${id}/checkout/payment`)
  expect(init?.body).toBeUndefined()
  expect(new Headers(init?.headers).get(sessionHeader)).toBe(session)
})

test('stores a Core-issued guest session and preserves buyer authorization for other orders', async () => {
  const session = 'a'.repeat(43)
  upstream.mockResolvedValueOnce(metadata()).mockResolvedValueOnce(Response.json({ id }, {
    status: 201, headers: { [sessionHeader]: session },
  }))
  const created = createMocks({ method: 'POST', body: { id, items: [] }, headers })
  await orders(created.req, created.res)
  expect(created.res.statusCode).toBe(201)
  expect(String(created.res.getHeader('Set-Cookie'))).toContain(`=${session};`)
  expect(created.res.getHeader(sessionHeader)).toBeUndefined()

  upstream.mockResolvedValueOnce(Response.json({ ...paymentState, order_id: 'buyer-order' }))
  const buyer = createMocks({ method: 'GET', query: { id: 'buyer-order' }, headers: {
    host, authorization: 'Bearer buyer-token', [sessionHeader]: session,
  } })
  await payment(buyer.req, buyer.res)
  const sent = new Headers(upstream.mock.calls.slice(-1)[0]?.[1]?.headers)
  expect(sent.get('authorization')).toBe('Bearer buyer-token')
  expect(sent.has(sessionHeader)).toBe(false)
})

const versionHeader = 'X-Sale-Terms-Version'
const encodedVersion = encodeURIComponent('Редакция А + № 1')
const detailHeaders = {
  [versionHeader]: encodedVersion,
  'X-Internal-Trace': 'synthetic-internal',
  'Set-Cookie': 'internal=synthetic',
  'Cache-Control': 'public, max-age=60',
}

test.each([false, true])('forwards only the acceptance metadata on a successful order detail read (guest: %p)', async guest => {
  upstream.mockResolvedValueOnce(Response.json({ id }, { headers: detailHeaders }))
  const { req, res } = createMocks({
    query: { id, ...(guest && { token: 'synthetic-magic-link' }) },
    headers: { host, authorization: 'Bearer buyer-token', [sessionHeader]: 'spoofed' },
  })
  await orderDetail(req, res)

  expect(res.statusCode).toBe(200)
  expect(res._getJSONData()).toEqual({ id })
  expect(res.getHeader(versionHeader)).toBe(encodedVersion)
  expect(res.getHeader('Cache-Control')).toBe('private, no-store')
  expect(res.getHeader('X-Internal-Trace')).toBeUndefined()
  expect(res.getHeader('Set-Cookie')).toBeUndefined()
  const [url, init] = upstream.mock.calls[0]!
  const upstreamUrl = new URL(String(url))
  expect(upstreamUrl.pathname).toBe(`/api/v1/${guest ? 'guest-orders' : 'orders'}/${id}`)
  expect(upstreamUrl.searchParams.get('token')).toBe(guest ? 'synthetic-magic-link' : null)
  expect(new Headers(init?.headers).get('authorization')).toBe(guest ? null : 'Bearer buyer-token')
  expect(new Headers(init?.headers).has(sessionHeader)).toBe(false)
})

test.each([401, 403, 404, 503])('omits the acceptance header on order detail failure %i', async status => {
  upstream.mockResolvedValueOnce(Response.json({ error: 'order_unavailable' }, { status, headers: detailHeaders }))
  const { req, res } = createMocks({ query: { id }, headers: { host, authorization: 'Bearer buyer-token' } })
  await orderDetail(req, res)
  expect(res.statusCode).toBe(status)
  expect(res.getHeader(versionHeader)).toBeUndefined()
  expect(res.getHeader('Cache-Control')).toBe('private, no-store')
})

test('omits the header for old orders, unauthenticated responses, lists and broken connections', async () => {
  upstream.mockResolvedValueOnce(Response.json({ id }))
    .mockResolvedValueOnce(Response.json({ id }, { headers: detailHeaders }))
    .mockResolvedValueOnce(Response.json([{ id }], { headers: detailHeaders }))
    .mockRejectedValueOnce(new Error('synthetic transport failure'))
  for (const [handler, authorization, status] of [
    [orderDetail, 'Bearer buyer-token', 200],
    [orderDetail, undefined, 200],
    [accountOrders, 'Bearer buyer-token', 200],
    [orderDetail, 'Bearer buyer-token', 502],
  ] as const) {
    const { req, res } = createMocks({ query: { id }, headers: { host, authorization } })
    await handler(req, res)
    expect(res.statusCode).toBe(status)
    expect(res.getHeader(versionHeader)).toBeUndefined()
    expect(res.getHeader('Cache-Control')).toBe('private, no-store')
  }
})

test('checkout payment forwards acceptance on a successful guest GET and drops it on POST or refusal', async () => {
  const provision = createMocks({ method: 'POST', query: { id }, headers })
  await prepare(provision.req, provision.res)
  const [name, session] = String(provision.res.getHeader('Set-Cookie')).split(';')[0].split('=')
  for (const [method, status] of [['GET', 200], ['POST', 200], ['GET', 401]] as const) {
    upstream.mockResolvedValueOnce(Response.json(paymentState, { status, headers: detailHeaders }))
    const { req, res } = createMocks({ method, query: { id }, headers })
    req.cookies = { [name]: session }
    await payment(req, res)
    expect(res.statusCode).toBe(status)
    expect(res.getHeader(versionHeader)).toBe(method === 'GET' && status === 200 ? encodedVersion : undefined)
    expect(res.getHeader('Cache-Control')).toBe('private, no-store')
    expect(res.getHeader('Set-Cookie')).toBeUndefined()
    expect(res.getHeader('X-Internal-Trace')).toBeUndefined()
  }
})

test('projects only payment display fields and sends an HTTPS redirect only on authorized POST', async () => {
  const redirect = { type: 'redirect', redirect_url: 'https://provider.example.test/checkout' }
  const raw = {
    ...paymentState, payment_id: 'synthetic-internal', client_secret: 'synthetic-secret',
    next_action: { ...redirect, client_secret: 'synthetic-secret' },
  }
  const expected: { method: 'GET' | 'POST'; body: object; upstreamStatus?: number; status: number; action: typeof redirect | null }[] = [
    { method: 'GET', body: raw, status: 200, action: null },
    { method: 'POST', body: raw, status: 200, action: redirect },
    { method: 'POST', body: { ...raw, next_action: { ...redirect, redirect_url: 'http://provider.example.test' } }, status: 200, action: null },
    { method: 'GET', body: { ...raw, order_id: 'another-order', payment_status: 'succeeded' }, status: 502, action: null },
    { method: 'GET', body: { ...raw, error: 'synthetic-secret' }, upstreamStatus: 403, status: 403, action: null },
  ]
  for (const { method, body, upstreamStatus, status, action } of expected) {
    upstream.mockResolvedValueOnce(Response.json(body, { status: upstreamStatus }))
    const { req, res } = createMocks({ method, query: { id }, headers: { ...headers, authorization: 'Bearer buyer-token' } })
    await payment(req, res)
    expect(res.statusCode).toBe(status)
    expect(res._getJSONData()).toEqual(status === 200
      ? { ...paymentState, next_action: action } : { error: 'order_payment_unavailable' })
  }
})

test.each([
  ['released', 'cancelled', null, true],
  ['released', 'cancelled', 'synthetic-internal', undefined],
  ['released', 'cancelled', undefined, undefined],
  ['expired', 'cancelled', null, undefined],
  ['released', 'failed', null, undefined],
])('identifies order cancellation from Core without forwarding the payment ID (%s, %s, %s)', async (
  reservation_state, payment_status, payment_id, orderCancelled,
) => {
  upstream.mockResolvedValueOnce(Response.json({ ...paymentState, reservation_state, payment_status, payment_id }))
  const { req, res } = createMocks({ method: 'GET', query: { id }, headers: { ...headers, authorization: 'Bearer buyer-token' } })
  await payment(req, res)
  expect(res.statusCode).toBe(200)
  expect(res.getHeader('Cache-Control')).toBe('private, no-store')
  expect(res._getJSONData()).toEqual({
    ...paymentState, reservation_state, payment_status, ...(orderCancelled && { order_cancelled: true }), next_action: null,
  })
})

test('retrieves a committed order with the original session and forwards only the safe result', async () => {
  const provision = createMocks({ method: 'POST', query: { id }, headers })
  await prepare(provision.req, provision.res)
  const [name, session] = String(provision.res.getHeader('Set-Cookie')).split(';')[0].split('=')
  process.env.SAAS_LEGAL_MODE = 'required'
  delete process.env.STORE_PRIVACY_NOTICES
  upstream.mockResolvedValueOnce(Response.json({
    id, guest_email: 'synthetic@example.test', guest_phone: 'synthetic-phone',
  }))

  const original = createMocks({ method: 'GET', headers: { ...headers, 'idempotency-key': id } })
  original.req.cookies = { [name]: session }
  await result(original.req, original.res)
  expect(original.res.statusCode).toBe(200)
  expect(original.res._getJSONData()).toEqual({ id })
  expect(original.res.getHeader('Cache-Control')).toBe('private, no-store')
  const [url, init] = upstream.mock.calls[0]!
  expect(url).toBe('https://core.example.test/internal/v1/storefront/checkout-result')
  expect(init?.body).toBeUndefined()
  expect(new Headers(init?.headers).get('idempotency-key')).toBe(id)
  expect(new Headers(init?.headers).get(sessionHeader)).toBe(session)

  for (const [hostname, orderId] of [[otherHost, id], [host, 'another-order'], [host, id]]) {
    const other = createMocks({ method: 'GET', headers: {
      host: hostname, 'idempotency-key': orderId, [sessionHeader]: session,
    } })
    if (hostname !== host || orderId !== id) other.req.cookies = { [name]: session }
    await result(other.req, other.res)
    expect(other.res.statusCode).toBe(404)
    expect(other.res._getJSONData()).toEqual({ error: 'order_result_not_found' })
  }
  expect(upstream).toHaveBeenCalledTimes(1)

  upstream.mockResolvedValueOnce(Response.json({ reason: 'sensitive-fixture' }, { status: 401 }))
  const otherBuyer = createMocks({ method: 'GET', headers: { host, 'idempotency-key': id, authorization: 'Bearer fixture' } })
  await result(otherBuyer.req, otherBuyer.res)
  expect(otherBuyer.res.statusCode).toBe(404)
  expect(otherBuyer.res._getJSONData()).toEqual({ error: 'order_result_not_found' })
  const [, buyerInit] = upstream.mock.calls[1]!
  expect(new Headers(buyerInit?.headers).get('authorization')).toBe('Bearer fixture')
})
