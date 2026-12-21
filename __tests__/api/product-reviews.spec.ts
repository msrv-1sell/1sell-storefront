import fetch from 'cross-fetch'
import { createMocks, type RequestMethod } from 'node-mocks-http'
import product from '../../pages/api/catalog/products/[id]'
import reviews from '../../pages/api/catalog/products/[id]/reviews'

jest.mock('cross-fetch', () => jest.fn())
const core = jest.mocked(fetch)
const originalEnv = process.env
const base = 'https://core.example.test'
const productId = 'sample'
const host = 'one.example.test'
const privacy = { approvedBySeller: true, version: 'v1', url: 'https://docs.example.test/privacy' }
const common = { id: 'one-review', product_id: productId, rating: 5, created_at: '2026-01-01T10:00:00Z' }
const review = {
  ...common, title: 'Отзыв', body: 'Текст', author: { display_name: 'Покупатель', email: 'not-public' },
  user_id: 'not-public', internal_status: 'not-public',
}

beforeEach(() => {
  core.mockReset()
  process.env = {
    ...originalEnv,
    SAAS_LEGAL_MODE: 'pilot',
    SAAS_VERIFIED_DOMAINS: JSON.stringify({ [host]: 'one', 'other.example.test': 'other' }),
    STORE_PRIVACY_NOTICES: JSON.stringify({ one: privacy, other: privacy }),
    CORE_API_BASE_URL: base + '/api/v1/',
    STORE_PUBLISHED_REVIEWS: JSON.stringify({ shops: { one: true } }),
  }
})

afterEach(() => { process.env = originalEnv })

function request(method: RequestMethod = 'GET', query: Record<string, string> = { id: productId }, hostname = host) {
  return createMocks({
    method, query, headers: { host: hostname, authorization: 'Bearer fixture', cookie: 'fixture=1', 'x-tenant-id': 'one' },
  })
}

test('reads the Core 0.1.45 shape without forwarding credentials, caches or diagnostic fields', async () => {
  const cursor = 'a+b/x?y=z'
  core.mockResolvedValueOnce(Response.json({ items: [review], next_cursor: cursor, internal: 'not-public' }))
  const first = request()
  await reviews(first.req, first.res)
  expect(first.res.statusCode).toBe(200)
  expect(first.res.getHeader('Cache-Control')).toBe('private, no-store')
  expect(first.res._getJSONData()).toEqual({
    reviews: [{ ...common, title: 'Отзыв', content: 'Текст', user_name: 'Покупатель' }],
    pagination: { has_more: true, cursor },
  })

  core.mockResolvedValueOnce(Response.json({ items: [], next_cursor: null }))
  const next = request('GET', { id: productId, cursor, limit: '2' })
  await reviews(next.req, next.res)
  expect(next.res._getJSONData()).toEqual({ reviews: [], pagination: { has_more: false } })
  const [url, init] = core.mock.calls[1]!
  const target = new URL(String(url))
  expect(target.pathname).toBe('/api/v1/catalog/products/sample/reviews')
  expect(target.searchParams.get('cursor')).toBe(cursor)
  expect(target.searchParams.get('limit')).toBe('2')
  expect(init?.cache).toBe('no-store')
  const headers = new Headers(init?.headers)
  expect(headers.get('host')).toBe(host)
  for (const header of ['authorization', 'cookie', 'x-tenant-id']) expect(headers.has(header)).toBe(false)
})

test('normalizes the deployed legacy envelope and strips private fields', async () => {
  core.mockResolvedValueOnce(Response.json({
    reviews: [{ ...common, content: 'Старый отзыв', user_name: 'Имя', verified: true, user_id: 'not-public', updated_at: 'not-public' }],
    pagination: { cursor: 'old', has_more: true, total: 3, diagnostics: 'not-public' },
  }))
  const { req, res } = request()
  await reviews(req, res)
  expect(res._getJSONData()).toEqual({
    reviews: [{ ...common, content: 'Старый отзыв', user_name: 'Имя', verified: true }],
    pagination: { cursor: 'old', has_more: true, total: 3 },
  })
})

test('requires a configured source for this particular storefront', async () => {
  const other = request('GET', { id: productId }, 'other.example.test')
  await reviews(other.req, other.res)
  expect(other.res.statusCode).toBe(404)
  expect(other.res.getHeader('Cache-Control')).toBe('private, no-store')
  expect(other.res._getJSONData()).toEqual({ error: 'reviews_unavailable' })

  delete process.env.STORE_PUBLISHED_REVIEWS
  const absent = request()
  await reviews(absent.req, absent.res)
  expect(absent.res.statusCode).toBe(404)
  expect(absent.res._getJSONData()).toEqual({ error: 'reviews_unavailable' })
  expect(core).not.toHaveBeenCalled()

  core.mockResolvedValueOnce(Response.json({ id: productId, title: 'Товар', published_reviews: 'shop' }))
  const metadata = request()
  await product(metadata.req, metadata.res)
  expect(metadata.res._getJSONData()).not.toHaveProperty('published_reviews')
})

test('denies before reading the review source if local policy or Core admission fails', async () => {
  process.env.SAAS_LEGAL_MODE = 'required'
  delete process.env.STORE_PRIVACY_NOTICES
  const missing = request()
  await reviews(missing.req, missing.res)
  expect(missing.res.statusCode).toBe(403)
  expect(core).not.toHaveBeenCalled()

  process.env.STORE_PRIVACY_NOTICES = JSON.stringify({ one: privacy })
  core.mockResolvedValueOnce(Response.json({ allowed: false })).mockResolvedValueOnce(Response.json({ allowed: true }))
    .mockResolvedValueOnce(Response.json({ items: [review] }))
  const denied = request()
  await reviews(denied.req, denied.res)
  expect(denied.res.statusCode).toBe(403)
  expect(core).toHaveBeenCalledTimes(1)
  expect(String(core.mock.calls[0]?.[0])).toBe(base + '/internal/v1/storefront/checkout-admission')

  const allowed = request()
  await reviews(allowed.req, allowed.res)
  expect(allowed.res.statusCode).toBe(200)
  expect(String(core.mock.calls[2]?.[0])).toBe(base + '/api/v1/catalog/products/sample/reviews')
})

test('treats a wrong product or unavailable source as an error rather than an empty page', async () => {
  const report = jest.spyOn(console, 'error').mockImplementation(() => {})
  try {
    core.mockResolvedValueOnce(Response.json({ items: [{ ...review, product_id: 'another' }] }))
      .mockResolvedValueOnce(Response.json({ error: 'not-public' }, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ error: 'not-public' }, { status: 404 }))
    for (const [status, code] of [[503, 'upstream_failed'], [503, 'upstream_failed'], [404, 'reviews_not_found']] as const) {
      const { req, res } = request()
      await reviews(req, res)
      expect(res.statusCode).toBe(status)
      expect(res._getJSONData()).toEqual({ error: code })
    }
    expect(report.mock.calls.every(args => args[0] === 'catalog.product_reviews.upstream_failed' && args.length === 1)).toBe(true)
  } finally {
    report.mockRestore()
  }
})

test.each(['pilot', 'required'])('does not forward any review mutation in %s', async mode => {
  process.env.SAAS_LEGAL_MODE = mode
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
    const { req, res } = request(method)
    await reviews(req, res)
    expect(res.statusCode).toBe(405)
    expect(res.getHeader('Allow')).toBe('GET')
  }
  expect(core).not.toHaveBeenCalled()
})

test('on-prem separately opts into its own configured Core', async () => {
  delete process.env.SAAS_VERIFIED_DOMAINS
  delete process.env.SAAS_SELF_SERVICE_DOMAIN
  const disabled = request()
  await reviews(disabled.req, disabled.res)
  expect(disabled.res.statusCode).toBe(404)
  process.env.STORE_PUBLISHED_REVIEWS = JSON.stringify({ onPrem: true })
  const upstream = jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ items: [] }))
  try {
    const enabled = request()
    await reviews(enabled.req, enabled.res)
    expect(enabled.res._getJSONData()).toEqual({ reviews: [], pagination: { has_more: false } })
    expect(String(upstream.mock.calls[0]?.[0])).toBe(base + '/api/v1/catalog/products/sample/reviews')
  } finally {
    upstream.mockRestore()
  }
})
