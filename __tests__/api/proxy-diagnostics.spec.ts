import { createMocks, type RequestMethod } from 'node-mocks-http'
import type { NextApiRequest, NextApiResponse } from 'next'
import fetch from 'cross-fetch'
import product from '../../pages/api/catalog/products/[id]'
import reviews from '../../pages/api/catalog/products/[id]/reviews'
import facets from '../../pages/api/catalog/facets'
import address from '../../pages/api/account/addresses/[id]'
import orders from '../../pages/api/orders'
import cancel from '../../pages/api/orders/[id]/cancel'
import google from '../../pages/api/auth/google/callback'
import vk from '../../pages/api/auth/vk/callback'

jest.mock('cross-fetch', () => jest.fn())

const core = jest.mocked(fetch)
const origin = 'http://fixture-core.example.test'
const marker = 'synthetic-proxy-diagnostic-value'
const domains = process.env.SAAS_VERIFIED_DOMAINS
const coreBase = process.env.CORE_API_BASE_URL
const publishedReviews = process.env.STORE_PUBLISHED_REVIEWS
const privacyNotices = process.env.STORE_PRIVACY_NOTICES
let report: jest.SpyInstance

beforeEach(() => {
  core.mockReset()
  report = jest.spyOn(console, 'error').mockImplementation(() => {})
  process.env.SAAS_VERIFIED_DOMAINS = '{"one.example.test":"one"}'
  process.env.CORE_API_BASE_URL = origin + '/api/v1/'
})

afterEach(() => {
  report.mockRestore()
  if (domains === undefined) delete process.env.SAAS_VERIFIED_DOMAINS
  else process.env.SAAS_VERIFIED_DOMAINS = domains
  if (coreBase === undefined) delete process.env.CORE_API_BASE_URL
  else process.env.CORE_API_BASE_URL = coreBase
  if (publishedReviews === undefined) delete process.env.STORE_PUBLISHED_REVIEWS
  else process.env.STORE_PUBLISHED_REVIEWS = publishedReviews
  if (privacyNotices === undefined) delete process.env.STORE_PRIVACY_NOTICES
  else process.env.STORE_PRIVACY_NOTICES = privacyNotices
})

function request(method: RequestMethod, query: Record<string, string> = { id: marker, q: marker }) {
  return createMocks<NextApiRequest, NextApiResponse>({
    method, query, headers: { host: 'one.example.test', authorization: 'Bearer fixture-buyer' }, body: { value: marker },
  })
}

it.each([
  ['catalog.product', product, 'GET', 503, 'upstream_failed'],
  ['catalog.facets', facets, 'GET', 503, 'upstream_failed'],
  ['account.address', address, 'PATCH', 502, 'Core API unavailable'],
  ['orders', orders, 'GET', 502, 'upstream_failed'],
  ['orders.cancel', cancel, 'POST', 502, 'upstream_failed'],
] as const)('does not forward diagnostic data from an exception in %s', async (route, handler, method, status, error) => {
  const { req, res } = request(method)
  core.mockRejectedValue(new Error(`Fixture failed at ${origin}/${marker}?q=${marker}`))

  await handler(req, res)

  expect(res._getStatusCode()).toBe(status)
  expect(res._getJSONData()).toEqual({ error })
  expect(report.mock.calls).toEqual([[`${route}.upstream_failed`]])
})

it('keeps reviews 503 without leaking the product path or provider response', async () => {
  process.env.STORE_PUBLISHED_REVIEWS = JSON.stringify({ shops: { one: true } })
  process.env.STORE_PRIVACY_NOTICES = JSON.stringify({
    one: { approvedBySeller: true, version: 'test-v1', url: 'https://docs.example.test/privacy' },
  })
  const { req, res } = request('GET')
  core.mockResolvedValue(new Response(marker, { status: 503 }))

  await reviews(req, res)

  expect(res._getStatusCode()).toBe(503)
  expect(res._getJSONData()).toEqual({ error: 'upstream_failed' })
  expect(report.mock.calls).toEqual([['catalog.product_reviews.upstream_failed']])
})

it('keeps the validation code and field path while removing request data from HTTP 422', async () => {
  const { req, res } = request('GET')
  const issues = [
    { type: 'int_parsing', loc: ['body', 'items', 0, 'qty'], msg: marker, input: marker, ctx: { token: marker } },
    { type: 'extra_forbidden', loc: ['body', marker], msg: marker, input: marker },
  ]
  core.mockResolvedValue(Response.json({ detail: issues, error: { code: 'validation_error', message: marker,
    trace_id: marker, details: { errors: issues } } }, { status: 422 }))

  await orders(req, res)

  expect(res._getStatusCode()).toBe(422)
  const detail = [
    { type: 'int_parsing', loc: ['body', 'items', 0, 'qty'], msg: 'Request validation failed' },
    { type: 'extra_forbidden', loc: ['body'], msg: 'Request validation failed' },
  ]
  expect(res._getJSONData()).toEqual({ detail, error: { code: 'validation_error', message: 'Request validation failed', details: { errors: detail } } })
  expect(report).not.toHaveBeenCalled()
})

it.each([
  ['google', google],
  ['vk', vk],
] as const)('uses a fixed redirect and diagnostic for rejected %s OAuth', async (provider, handler) => {
  const { req, res } = request('GET', { error: marker })
  const redirect = jest.fn()
  Object.assign(res, { redirect })

  await handler(req, res)

  expect(redirect).toHaveBeenCalledWith('/account?error=oauth_failed')
  expect(report.mock.calls).toEqual([[`auth.${provider}_callback.provider_rejected`]])
  expect(core).not.toHaveBeenCalled()
})
