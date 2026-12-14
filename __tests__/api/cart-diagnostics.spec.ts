import { createMocks, type RequestMethod } from 'node-mocks-http'
import type { NextApiRequest, NextApiResponse } from 'next'
import fetch from 'cross-fetch'
import cart from '../../pages/api/cart'
import cartItems from '../../pages/api/cart/items'
import cartItem from '../../pages/api/cart/items/[offer_id]'
import cartPromo from '../../pages/api/cart/promo'

jest.mock('cross-fetch', () => jest.fn())

const core = jest.mocked(fetch)
const marker = 'synthetic-cart-diagnostic-value'
const domains = process.env.SAAS_VERIFIED_DOMAINS
const coreBase = process.env.CORE_API_BASE_URL
let report: jest.SpyInstance

beforeEach(() => {
  core.mockReset()
  report = jest.spyOn(console, 'error').mockImplementation(() => {})
  process.env.SAAS_VERIFIED_DOMAINS = '{"one.example.test":"one"}'
  process.env.CORE_API_BASE_URL = 'http://core-api.test/api/v1'
})

afterEach(() => {
  report.mockRestore()
  if (domains === undefined) delete process.env.SAAS_VERIFIED_DOMAINS
  else process.env.SAAS_VERIFIED_DOMAINS = domains
  if (coreBase === undefined) delete process.env.CORE_API_BASE_URL
  else process.env.CORE_API_BASE_URL = coreBase
})

function request(method: RequestMethod) {
  return createMocks<NextApiRequest, NextApiResponse>({
    method, headers: { host: 'one.example.test' }, query: { offer_id: 'fixture-offer', cart_id: marker },
  })
}

it('logs only a reason for malformed request JSON and returns 400 locally', async () => {
  const { req, res } = request('POST')
  Object.assign(req, {
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(`{"input":"${marker}"`)
    },
  })

  await cartItems(req, res)

  expect(res._getStatusCode()).toBe(400)
  expect(res._getData()).toBe('Invalid JSON')
  expect(report.mock.calls).toEqual([['cart.items.invalid_json']])
  expect(core).not.toHaveBeenCalled()
})

it.each([
  ['cart', cart, 'GET'],
  ['cart.items', cartItems, 'POST'],
  ['cart.item', cartItem, 'PATCH'],
  ['cart.promo', cartPromo, 'POST'],
] as const)('reports a static reason for an exception from %s', async (route, handler, method) => {
  const { req, res } = request(method)
  core.mockRejectedValue(new Error(`Core transport failed at /cart?ref=${marker}`))

  await handler(req, res)

  expect(res._getStatusCode()).toBe(502)
  expect(res._getJSONData()).toEqual({ error: 'upstream_failed' })
  expect(report.mock.calls).toEqual([[`${route}.upstream_failed`]])
})

it.each([
  ['cart', cart, 'GET', 409, marker],
  ['cart.items', cartItems, 'POST', 422, marker],
  ['cart.item', cartItem, 'PATCH', 503, JSON.stringify({ message: marker })],
  ['cart.promo', cartPromo, 'POST', 400, marker],
] as const)('keeps the upstream status from %s without forwarding diagnostics', async (_route, handler, method, status, body) => {
  const { req, res } = request(method)
  core.mockResolvedValue(new Response(body, { status }))

  await handler(req, res)

  expect(res._getStatusCode()).toBe(status)
  expect(res._getJSONData()).toEqual({ error: `http_${status}` })
  expect(report).not.toHaveBeenCalled()
})
