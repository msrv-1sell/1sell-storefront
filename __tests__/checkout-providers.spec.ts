import { createMocks } from 'node-mocks-http'
import handler from '../pages/api/checkout/shipping/quote'
import { checkoutProvidersSchema, formatShippingWindow, shippingQuoteRequestSchema, shippingQuoteSchema } from '../lib/checkout-providers'
import { storeCheckoutProviders } from '../lib/server/checkout-providers'
import type { NextApiRequest, NextApiResponse } from 'next'

const requestBody = { provider: 'cdek', city_code: 44, items: [{ offer_id: 'test-offer', qty: 1 }] }
const checkoutQuote = {
  provider: 'cdek', quote_id: 'opaque-test-quote', expires_at: '2026-12-30T09:00:00+00:00',
  fee: '345.50', currency: 'RUB', min_days: 1, max_days: 2,
  points: [{ code: 'MSK1', address: 'Тестовый адрес пункта' }],
}
const core = jest.fn()
jest.mock('cross-fetch', () => (...args: unknown[]) => core(...args))

const saved = { hosts: process.env.SAAS_VERIFIED_DOMAINS, base: process.env.CORE_API_BASE_URL }
beforeEach(() => {
  core.mockReset()
  process.env.SAAS_VERIFIED_DOMAINS = '{"one.example.test":"one"}'
  process.env.CORE_API_BASE_URL = 'http://127.0.0.1:8080/api/v1/'
})
afterEach(() => {
  if (saved.hosts === undefined) delete process.env.SAAS_VERIFIED_DOMAINS
  else process.env.SAAS_VERIFIED_DOMAINS = saved.hosts
  if (saved.base === undefined) delete process.env.CORE_API_BASE_URL
  else process.env.CORE_API_BASE_URL = saved.base
})

function mockRequest(method: 'POST' | 'GET', body: Record<string, unknown>, headers: Record<string, string | undefined> = {}) {
  const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
    method, body,
    headers: { host: 'one.example.test', 'x-requested-with': 'storefront', ...headers },
  })
  return { req, res }
}

it.each([0, 0.5, 1.5, 101])('refuses invalid package quantity %s', qty => {
  expect(shippingQuoteRequestSchema.safeParse({ ...requestBody, items: [{ offer_id: 'a', qty }] }).success).toBe(false)
})

it('validates total package count, point size and UTC time', () => {
  const quote = (items: { offer_id: string; qty: number }[]) => shippingQuoteRequestSchema.safeParse({ ...requestBody, items }).success
  expect(quote([{ offer_id: 'a', qty: 40 }, { offer_id: 'b', qty: 60 }])).toBe(true)
  expect(quote([{ offer_id: 'a', qty: 40 }, { offer_id: 'a', qty: 61 }])).toBe(false)
  expect(shippingQuoteSchema.safeParse(checkoutQuote).success).toBe(true)
  expect(shippingQuoteSchema.safeParse({ ...checkoutQuote, expires_at: '2026-12-30T09:00:00+03:00' }).success).toBe(false)
  expect(shippingQuoteSchema.safeParse({ ...checkoutQuote, points: [{ code: 'P'.repeat(65), address: 'Address' }] }).success).toBe(false)
  expect(shippingQuoteSchema.safeParse({ ...checkoutQuote, points: [{ code: 'P', address: 'A'.repeat(513) }] }).success).toBe(false)
})

it('reads the host profile and projects public fields', async () => {
  const upstream = { payment: 'yookassa-test', shipping: [{ id: 'cdek', cities: [{ code: 44, name: 'Москва', internal: 'x' }] }],
    secret: 'private' }
  const store = { hostname: 'one.example.test', tenantId: 'one', coreBase: () => 'http://core.test/api/v1/',
    fetchCore: jest.fn().mockResolvedValue({ ok: true, json: async () => upstream }) }
  const publiclyVisible = { payment: 'yookassa-test', shipping: [{ id: 'cdek', cities: [{ code: 44, name: 'Москва' }] }] }
  expect(checkoutProvidersSchema.parse(upstream)).toEqual(publiclyVisible)
  expect(await storeCheckoutProviders(store)).toEqual(publiclyVisible)
  expect(store.fetchCore).toHaveBeenCalledWith('http://core.test/api/v1/checkout/providers', {
    headers: { accept: 'application/json' }, cache: 'no-store', redirect: 'error', signal: expect.any(AbortSignal),
  })
  store.fetchCore.mockResolvedValue({ ok: false, status: 404 })
  expect(await storeCheckoutProviders(store)).toEqual({ payment: null, shipping: [] })
  store.fetchCore.mockClear()
  expect(await storeCheckoutProviders({ ...store, hostname: null })).toEqual({ payment: null, shipping: [] })
  expect(store.fetchCore).not.toHaveBeenCalled()
})

it('sends only allowed data to the resolved store and keeps the response private', async () => {
  const { req, res } = mockRequest('POST', requestBody, { 'x-tenant-id': 'foreign', authorization: 'Bearer fixture' })
  core.mockResolvedValue({ ok: true, json: async () => ({ ...checkoutQuote, raw_provider: 'private' }) })
  await handler(req, res)
  expect(res._getStatusCode()).toBe(200)
  expect(res.getHeader('Cache-Control')).toBe('private, no-store')
  expect(res._getJSONData()).toEqual(checkoutQuote)
  const [url, forwarded] = core.mock.calls[0]
  expect(url).toBe('http://127.0.0.1:8080/api/v1/checkout/shipping/quote')
  expect(forwarded.headers.get('host')).toBe('one.example.test')
  expect(forwarded.headers.has('authorization')).toBe(false)
  expect(forwarded.headers.has('x-tenant-id')).toBe(false)
  expect(JSON.parse(forwarded.body)).toEqual(requestBody)
})

it.each([
  { method: 'GET', additional: {}, headers: {}, status: 405 },
  { method: 'POST', additional: {}, headers: { 'x-requested-with': '' }, status: 403 },
  { method: 'POST', additional: { address: 'address' }, headers: {}, status: 422 },
  { method: 'POST', additional: {}, headers: { host: 'unknown.example.test' }, status: 404 },
] as const)('rejects $status without Core request', async ({ method, additional, headers, status }) => {
  const { req, res } = mockRequest(method, { ...requestBody, ...additional }, headers)
  await handler(req, res)
  expect(res._getStatusCode()).toBe(status)
  expect(res.getHeader('Cache-Control')).toBe('private, no-store')
  expect(core).not.toHaveBeenCalled()
})

it.each([409, 422, 429, 503])('handles HTTP %s without provider details', async status => {
  const { req, res } = mockRequest('POST', requestBody)
  core.mockResolvedValue({ ok: false, status, headers: new Headers({ 'Retry-After': '60' }), json: async () => ({ internal: 'private' }) })
  await handler(req, res)
  expect(res._getStatusCode()).toBe(status)
  expect(res.getHeader('Cache-Control')).toBe('private, no-store')
  expect(res._getData()).not.toContain('private')
  if (status === 429) expect(res.getHeader('Retry-After')).toBe('60')
})

it.each([
  [1, 1, '1 день'],
  [1, 2, '1–2 дня'],
  [2, 5, '2–5 дней'],
  [10, 11, '10–11 дней'],
  [19, 21, '19–21 день'],
])('formats the shipping window %i–%i', (min, max, expected) => {
  expect(formatShippingWindow(min, max)).toBe(expected)
})
