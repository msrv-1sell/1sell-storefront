import { NextRequest } from 'next/server'
import { proxy } from '../proxy'
import { storePolicyProps } from '../lib/server/store-legal'
import { storeSaleTerms } from '../lib/server/sale-terms'
import type { StoreApi } from '../lib/server/store-api'
import paymentMethods from '../pages/api/account/payment_methods'
import { createMocks } from 'node-mocks-http'

const originalEnv = process.env
const a = { hostname: 'a.example.test', tenantId: 'shop-a' }
const b = { hostname: 'b.example.test', tenantId: 'shop-b' }
const privacy = { approvedBySeller: true, version: 'privacy-a', url: 'https://docs.example.test/a/privacy' }
const contact = { approvedBySeller: true, url: 'https://docs.example.test/b/contact' }
const terms = {
  tenant_id: a.tenantId, version: 'offer-a', document_url: 'https://docs.example.test/a/offer',
  sale_settings: {
    seller: { name: 'Учебный продавец', inn: '0000000000', registrationNumber: '0000000000000',
      email: 'seller@example.test', address: 'Учебный адрес' },
    documents: { offer: 'https://docs.example.test/a/offer', payment: 'https://docs.example.test/a/payment',
      delivery: 'https://docs.example.test/a/delivery', returns: 'https://docs.example.test/a/returns' },
    shipping: { pickup: 'Учебный самовывоз', delivery: null },
  },
}

beforeEach(() => {
  process.env = {
    ...originalEnv,
    SAAS_LEGAL_MODE: 'required',
    SAAS_VERIFIED_DOMAINS: JSON.stringify({ [a.hostname]: a.tenantId, [b.hostname]: b.tenantId }),
    STORE_PRIVACY_NOTICES: JSON.stringify({ [a.tenantId]: privacy }),
    STORE_COMPLAINT_CONTACTS: JSON.stringify({ [b.tenantId]: contact }),
    STORE_SALE_TERMS: '{}',
  }
})

afterEach(() => { process.env = originalEnv })

function request(path: string, method: string, host = a.hostname) {
  return new NextRequest(`https://${host}${path}`, { method, headers: { host, 'x-tenant-id': a.tenantId } })
}

const newOperations = [
  ['/api/auth/password', 'POST'], ['/api/auth/reset/request', 'POST'], ['/api/auth/otp/verify', 'POST'],
  ['/api/auth/google/start', 'GET'], ['/api/checkout', 'POST'], ['/api/orders', 'POST'],
  ['/api/orders/synthetic/checkout/session', 'POST'], ['/api/checkout/shipping/quote', 'POST'],
  ['/api/agent-checkout/grants', 'POST'], ['/api/agent-checkout/quotes/synthetic/confirm', 'POST'],
  ['/api/catalog/products/synthetic/reviews', 'GET'], ['/api/utils/address/suggest?q=synthetic', 'GET'],
  ['/api/cart', 'GET'], ['/api/account/addresses', 'POST'],
]

test.each(newOperations)('BFF проверяет свой магазин до нового запроса %s %s', async (path, method) => {
  expect((await proxy(request(path, method))).status).toBe(200)
  const blocked = await proxy(request(`${path}${path.includes('?') ? '&' : '?'}tenant_id=shop-a`, method, b.hostname))
  expect(blocked.status).toBe(403)
  expect(blocked.headers.get('cache-control')).toBe('private, no-store')
})

test.each(['/api/assistant', '/api/metrics/webvitals', '/api/account/payment_methods', '/api/payments/intent'])(
  'закрывает %s даже у магазина с политикой', async path => {
    expect((await proxy(request(path, 'POST'))).status).toBe(403)
  },
)

test.each([
  ['/api/orders/synthetic', 'GET'], ['/api/account/orders', 'GET'], ['/api/orders/synthetic/cancel', 'POST'],
  ['/api/orders/checkout/result', 'GET'],
  ['/api/orders/synthetic/checkout/payment', 'GET'], ['/api/orders/synthetic/checkout/payment', 'POST'],
  ['/api/agent-checkout/quotes/synthetic/purchase', 'GET'], ['/api/agent-checkout/grants/synthetic/revoke', 'POST'],
])('оставляет %s %s на прежней авторизации', async (path, method) => {
  expect((await proxy(request(path, method, b.hostname))).status).toBe(200)
})

test.each(['', 'Required', 'typo'])('неизвестный режим %p закрывает формы и прямой API', async mode => {
  process.env.SAAS_LEGAL_MODE = mode
  expect((await proxy(request('/api/auth/password', 'POST'))).status).toBe(403)
  const page = await proxy(request('/checkout?synthetic=discard', 'GET'))
  expect(page.status).toBe(403)
  expect(page.headers.get('location')).toBeNull()
  expect(await page.text()).not.toContain('discard')
})

test('required без проверенного домена не использует запасной магазин даже для заказа', async () => {
  delete process.env.SAAS_VERIFIED_DOMAINS
  delete process.env.SAAS_SELF_SERVICE_DOMAIN
  process.env.CORE_TENANT_ID = a.tenantId
  expect((await proxy(request('/api/orders/synthetic', 'GET'))).status).toBe(403)
  expect((await proxy(request('/orders/synthetic', 'GET'))).status).toBe(403)
  expect(storePolicyProps({ hostname: null, tenantId: a.tenantId }).privacyNotice).toBeNull()
})

test('режим по умолчанию и явный pilot совместимы с прежними маршрутами', async () => {
  for (const mode of [undefined, 'pilot']) {
    if (mode === undefined) delete process.env.SAAS_LEGAL_MODE
    else process.env.SAAS_LEGAL_MODE = mode
    for (const [path, method] of [...newOperations, ['/api/assistant', 'POST']]) {
      expect((await proxy(request(path, method, b.hostname))).status).toBe(200)
    }
    expect(storePolicyProps(b).legal).toBeUndefined()
  }
})

test('старые платёжные методы закрыты на обоих видах SaaS-пилота и совместимы с on-prem', async () => {
  delete process.env.SAAS_LEGAL_MODE
  for (const domains of [true, false]) {
    if (!domains) {
      delete process.env.SAAS_VERIFIED_DOMAINS
      process.env.SAAS_SELF_SERVICE_DOMAIN = 'example.test'
    }
    for (const method of ['GET', 'POST', 'PATCH', 'DELETE'] as const) {
      expect((await proxy(request('/api/account/payment_methods', method))).status).toBe(403)
      const { req, res } = createMocks({ method })
      paymentMethods(req, res)
      expect(res.statusCode).toBe(403)
    }
  }
  delete process.env.SAAS_SELF_SERVICE_DOMAIN
  const create = createMocks({ method: 'POST', body: { type: 'card', last4: '0000' } })
  paymentMethods(create.req, create.res)
  expect(create.res.statusCode).toBe(201)
  const read = createMocks()
  paymentMethods(read.req, read.res)
  expect(read.res._getJSONData()).toEqual([])
})

test('снятая политика блокирует даже следующий старый запрос, контакт остаётся из своего магазина', async () => {
  expect((await proxy(request('/api/auth/password', 'POST'))).status).toBe(200)
  delete process.env.STORE_PRIVACY_NOTICES
  expect((await proxy(request('/api/auth/password', 'POST'))).status).toBe(403)
  expect(storePolicyProps(a)).toMatchObject({ privacyNotice: null, complaints: null })
  expect(storePolicyProps(b)).toMatchObject({
    privacyNotice: null, complaints: contact.url, legal: { collectionAllowed: false, checkoutAllowed: false },
  })
})

test.each(['RU-2026-12-15.1', 'ru-2026-12-15.2'])('исключает черновик %s в required и pilot', async version => {
  const fetchCore = jest.fn(async (url: string) => Response.json(url.endsWith('/checkout-admission')
    ? { allowed: true } : { ...terms, version }))
  const store: StoreApi = { ...a, coreBase: () => 'https://core.example.test/api/v1/', fetchCore }
  for (const mode of ['required', 'pilot']) {
    process.env.SAAS_LEGAL_MODE = mode
    expect(await storeSaleTerms(store)).toEqual({ terms: null, required: true })
    process.env.STORE_PRIVACY_NOTICES = JSON.stringify({ [a.tenantId]: { ...privacy, version } })
    expect(storePolicyProps(a).privacyNotice).toBeNull()
    process.env.STORE_PRIVACY_NOTICES = JSON.stringify({ [a.tenantId]: privacy })
  }
})

test('проверяет все четыре адреса, реквизиты и редакцию у допущенного магазина', async () => {
  let current: unknown = terms
  const fetchCore = jest.fn(async (url: string) => Response.json(url.endsWith('/checkout-admission')
    ? { allowed: true } : current))
  const store: StoreApi = { ...a, coreBase: () => 'https://core.example.test/api/v1/', fetchCore }
  const approved = await storeSaleTerms(store)
  expect(approved.terms?.version).toBe('offer-a')
  expect(storePolicyProps(a, approved).legal).toEqual({ collectionAllowed: true, checkoutAllowed: true })

  for (const invalid of [
    { ...terms, version: null, document_url: null, sale_settings: null },
    { ...terms, tenant_id: b.tenantId }, { ...terms, version: ' ' },
    { ...terms, sale_settings: { ...terms.sale_settings, seller: { ...terms.sale_settings.seller, inn: 'invalid' } } },
    { ...terms, sale_settings: { ...terms.sale_settings, seller: { ...terms.sale_settings.seller, email: 'not-an-email' } } },
    { ...terms, sale_settings: { ...terms.sale_settings, documents: { ...terms.sale_settings.documents, returns: 'https://user:pass@docs.example.test' } } },
  ]) {
    current = invalid
    expect(await storeSaleTerms(store)).toEqual({ terms: null, required: true })
  }
})

test.each([
  () => Response.json({ allowed: false }),
  () => Response.json({ allowed: 'true' }),
  () => new Response(null, { status: 404 }),
  () => new Response(null, { status: 503 }),
  () => new Response('invalid json'),
])('без подтверждения Core не читает условия продажи', async makeResponse => {
  const fetchCore = jest.fn(async () => makeResponse())
  const store: StoreApi = { ...a, coreBase: () => 'https://core.example.test/api/v1/', fetchCore }

  expect(await storeSaleTerms(store)).toEqual({ terms: null, required: true })
  expect(fetchCore).toHaveBeenCalledTimes(1)
  expect(fetchCore).toHaveBeenCalledWith('https://core.example.test/internal/v1/storefront/checkout-admission',
    expect.objectContaining({ cache: 'no-store', redirect: 'error' }))
})
