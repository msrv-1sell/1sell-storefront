import fetchFromNode from 'cross-fetch'
import { createMocks } from 'node-mocks-http'
import catalog from '../pages/api/catalog/products'
import session from '../pages/api/auth/password'
import cart from '../pages/api/cart'
import order from '../pages/api/orders/[id]'
import createOrder from '../pages/api/orders'
import prepareOrderSession from '../pages/api/orders/[id]/checkout/session'
import quote from '../pages/api/agent-checkout/quotes/[id]/index'
import saleTerms from '../pages/api/meta/sale-terms'

jest.mock('cross-fetch', () => jest.fn())

const upstream = jest.mocked(fetchFromNode)
const originalEnv = process.env
const coreBase = 'https://core.example.test/api/v1'
const alpha = 'alpha.example.test'
const beta = 'beta.example.test'

const routes = [
  { handler: catalog, path: 'catalog/products', request: {}, publicData: true },
  { handler: session, path: 'auth/login', request: {
    method: 'POST' as const, body: { action: 'login', email: 'buyer@example.test', password: 'synthetic' },
  } },
  { handler: cart, path: 'cart', request: {} },
  { handler: order, path: 'orders/same-id', request: { query: { id: 'same-id' } } },
  { handler: quote, path: 'agent-checkout/quotes/same-id', request: { query: { id: 'same-id' } } },
]

beforeEach(() => {
  process.env = {
    ...originalEnv,
    SAAS_VERIFIED_DOMAINS: JSON.stringify({ [alpha]: 'alpha', [beta]: 'beta' }),
    CORE_API_BASE_URL: coreBase,
    CORE_TENANT_ID: 'legacy',
  }
  upstream.mockReset()
  upstream.mockImplementation(async (_url, init) => {
    const host = new Headers(init?.headers).get('host')
    return Response.json({ host, id: 'same-id', access_token: 'core-issued-fixture' })
  })
})

afterEach(() => {
  process.env = originalEnv
})

test.each(routes)('routes $path using only a verified Host', async ({ handler, path, request, publicData }) => {
  const requests = [
    createMocks({ ...request, headers: { host: 'ALPHA.example.test.:443', 'x-tenant-id': 'beta', 'x-forwarded-host': beta, 'x-requested-with': 'storefront' } }),
    createMocks({ ...request, headers: { host: beta, 'x-tenant-id': 'alpha', 'x-forwarded-host': alpha, 'x-requested-with': 'storefront' } }),
  ]
  await Promise.all(requests.map(({ req, res }) => handler(req, res)))

  expect(upstream).toHaveBeenCalledTimes(2)
  for (const [index, hostname] of [alpha, beta].entries()) {
    const { res } = requests[index]
    const [url, init] = upstream.mock.calls.find(([, init]) => new Headers(init?.headers).get('host') === hostname)!
    expect(url).toBe(`${coreBase}/${path}`)
    expect(init?.redirect).toBe('error')
    const headers = new Headers(init?.headers)
    expect(headers.has('x-tenant-id')).toBe(false)
    expect(headers.has('x-forwarded-host')).toBe(false)
    expect(res.statusCode).toBe(200)
    if (path === 'auth/login') {
      expect(res._getJSONData()).toEqual({ session: { email: 'buyer@example.test', revision: expect.any(String) } })
      expect(res._getData()).not.toContain('core-issued-fixture')
    } else {
      expect(res._getJSONData().host).toBe(hostname)
    }
    if (publicData) {
      expect(res.getHeader('Vary')).toBe('Host')
      expect(res.getHeader('Cache-Control')).toMatch(/^public/)
    } else {
      expect(res.getHeader('Cache-Control')).toContain('no-store')
    }
  }
})

test.each([...routes.map(({ handler, path }) => ({ handler, path })), { handler: saleTerms, path: 'meta/sale-terms' }])(
  'rejects unknown storefronts on $path without contacting Core',
  async ({ handler }) => {
    const { req, res } = createMocks({ headers: { host: 'unknown.example.test', 'x-forwarded-host': alpha, 'x-tenant-id': 'alpha' } })
    await handler(req, res)
    expect(res.statusCode).toBe(404)
    expect(res.getHeader('Cache-Control')).toContain('no-store')
    expect(upstream).not.toHaveBeenCalled()
  },
)

test('seller terms use the tenant mapped to the storefront', async () => {
  const terms = {
    approvedBySeller: true,
    version: 'v1',
    seller: { name: 'Synthetic seller', inn: '1', registrationNumber: '1', address: 'Example', email: 'seller@example.test' },
    documents: { offer: 'https://example.test/offer', payment: 'https://example.test/payment', delivery: 'https://example.test/delivery', returns: 'https://example.test/returns' },
  }
  process.env.STORE_SALE_TERMS = JSON.stringify({ alpha: terms, beta: { ...terms, version: 'v2' } })

  upstream.mockImplementation(async (_url, init) => {
    const host = new Headers(init?.headers).get('host')
    return Response.json({
      tenant_id: host === alpha ? 'alpha' : 'beta',
      version: host === alpha ? 'v1' : 'v2',
      document_url: terms.documents.offer,
    })
  })

  for (const [host, tenantId, version] of [[alpha, 'alpha', 'v1'], [beta, 'beta', 'v2']]) {
    const { req, res } = createMocks({ headers: { host, 'x-tenant-id': 'legacy' } })
    await saleTerms(req, res)
    expect(res._getJSONData()).toMatchObject({ required: true, terms: { tenantId, version } })
    expect(res.getHeader('Cache-Control')).toContain('no-store')
  }
  expect(upstream).toHaveBeenCalledTimes(2)
  expect(upstream.mock.calls.map(([url, init]) => [url, new Headers(init?.headers).get('host')])).toEqual([
    [coreBase + '/meta/sale-terms', alpha],
    [coreBase + '/meta/sale-terms', beta],
  ])
})

test('SaaS requires the server Core URL even if a public URL is configured', async () => {
  delete process.env.CORE_API_BASE_URL
  process.env.NEXT_PUBLIC_CORE_API_BASE_URL = coreBase
  const { req, res } = createMocks({ headers: { host: alpha } })
  await catalog(req, res)
  expect(res.statusCode).toBe(503)
  expect(upstream).not.toHaveBeenCalled()
})

test('rejects duplicate Host headers even when the first is verified', async () => {
  const { req, res } = createMocks({ headers: { host: alpha } })
  Object.defineProperty(req, 'headersDistinct', { value: { host: [alpha, beta] } })
  await catalog(req, res)
  expect(res.statusCode).toBe(404)
  expect(upstream).not.toHaveBeenCalled()
})

test('discards a prepared guest cookie when the order is placed after signing in', async () => {
  const id = 'buyer-order'
  const prepared = createMocks({
    method: 'POST', query: { id }, headers: { host: alpha, 'x-requested-with': 'storefront' },
  })
  await prepareOrderSession(prepared.req, prepared.res)
  expect(prepared.res.statusCode).toBe(204)
  const [name, token] = String(prepared.res.getHeader('Set-Cookie')).split(';', 1)[0].split('=')
  expect(name).toMatch(/^sf_guest_order_[a-f0-9]+$/)
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)

  upstream
    .mockResolvedValueOnce(Response.json({ tenant_id: 'alpha', version: null, document_url: null }))
    .mockResolvedValueOnce(Response.json({ id }, { status: 201 }))
  const request = createMocks({
    method: 'POST',
    headers: { host: alpha, authorization: 'Bearer buyer-token' },
    cookies: { [name]: token },
    body: { id, items: [] },
  })
  await createOrder(request.req, request.res)

  expect(request.res.statusCode).toBe(201)
  expect(request.res.getHeader('Set-Cookie')).toContain(`${name}=`)
  expect(request.res.getHeader('Set-Cookie')).toContain('Max-Age=0')
  const forwarded = new Headers(upstream.mock.calls[1][1]?.headers)
  expect(forwarded.get('authorization')).toBe('Bearer buyer-token')
  expect(forwarded.has('X-Guest-Order-Session')).toBe(false)
})
