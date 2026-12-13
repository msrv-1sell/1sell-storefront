import fetchFromNode from 'cross-fetch'
import { createMocks } from 'node-mocks-http'
import orders from '../pages/api/orders'
import payment from '../pages/api/orders/[id]/checkout/payment'
import prepare from '../pages/api/orders/[id]/checkout/session'

jest.mock('cross-fetch', () => jest.fn())

const upstream = jest.mocked(fetchFromNode)
const originalEnv = process.env
const host = 'shop.example.test'
const otherHost = 'other.example.test'
const id = 'web-test-order'
const headers = { host, 'x-requested-with': 'storefront' }
const sessionHeader = 'X-Guest-Order-Session'
const metadata = () => Response.json({ tenant_id: 'shop', version: null, document_url: null })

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
  upstream.mockResolvedValueOnce(Response.json({ order_id: id, amount: '1000.00', currency: 'RUB', refund_summary: refundSummary }))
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

  upstream.mockResolvedValueOnce(Response.json({ order_id: 'buyer-order' }))
  const buyer = createMocks({ method: 'GET', query: { id: 'buyer-order' }, headers: {
    host, authorization: 'Bearer buyer-token', [sessionHeader]: session,
  } })
  await payment(buyer.req, buyer.res)
  const sent = new Headers(upstream.mock.calls.slice(-1)[0]?.[1]?.headers)
  expect(sent.get('authorization')).toBe('Bearer buyer-token')
  expect(sent.has(sessionHeader)).toBe(false)
})
