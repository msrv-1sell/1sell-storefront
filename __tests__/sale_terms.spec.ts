import { createHash } from 'node:crypto'
import { mkdtemp, readdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fetchFromNode from 'cross-fetch'
import { createMocks } from 'node-mocks-http'
import { createOrder } from '../lib/api'
import termsHandler from '../pages/api/meta/sale-terms'
import checkoutHandler from '../pages/api/checkout'
import confirmHandler from '../pages/api/agent-checkout/quotes/[id]/confirm'
import purchaseHandler from '../pages/api/agent-checkout/quotes/[id]/purchase'
import quoteHandler from '../pages/api/agent-checkout/quotes/[id]/index'

jest.mock('cross-fetch', () => jest.fn())

function shop(name: string, version: string, host: string) {
  return {
    approvedBySeller: true,
    version,
    seller: { name, inn: '0000000000', registrationNumber: '0000000000000', address: 'Учебный адрес', email: 'seller@example.test' },
    documents: {
      offer: `https://${host}/offer`,
      payment: `https://${host}/payment`,
      delivery: `https://${host}/delivery`,
      returns: `https://${host}/returns`,
    },
  }
}

const alpha = shop('Магазин Альфа', 'альфа-1', 'alpha.example.test')
const beta = shop('Магазин Бета', 'бета-2', 'beta.example.test')

const metadata = (tenantId: string, terms: typeof alpha) => Response.json({
  tenant_id: tenantId, version: terms.version, document_url: terms.documents.offer,
})
const acceptedHeader = (version: string) => ({ 'X-Sale-Terms-Version': encodeURIComponent(version) })

describe('Условия дистанционной продажи', () => {
  const mockFetch = jest.fn()
  const originalFetch = global.fetch
  const originalEnv = process.env
  let directory: string

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'store-sale-test-'))
    process.env = {
      ...originalEnv,
      CORE_API_BASE_URL: 'https://core.example.test/api/v1/',
      CORE_TENANT_ID: 'alpha',
      STORE_SALE_TERMS: JSON.stringify({ alpha, beta }),
      STORE_SALE_ACCEPTANCE_DIR: directory,
    }
    mockFetch.mockReset()
    global.fetch = mockFetch
  })

  afterEach(async () => {
    global.fetch = originalFetch
    process.env = originalEnv
    await rm(directory, { recursive: true, force: true })
  })

  it('публикует утверждённые реквизиты и документы только текущего магазина', async () => {
    for (const [tenantId, expected] of [['alpha', alpha], ['beta', beta]] as const) {
      process.env.CORE_TENANT_ID = tenantId
      const { req, res } = createMocks()
      mockFetch.mockResolvedValueOnce(metadata(tenantId, expected))
      await termsHandler(req, res)
      const { approvedBySeller, ...terms } = expected
      expect(res._getJSONData()).toEqual({ required: true, terms: { tenantId, ...terms } })
      expect(res.getHeader('Cache-Control')).toBe('no-store')
    }
    process.env.STORE_SALE_TERMS = JSON.stringify({ beta: { ...beta, approvedBySeller: false } })
    const { req, res } = createMocks()
    mockFetch.mockResolvedValueOnce(metadata('beta', beta))
    await termsHandler(req, res)
    expect(res._getJSONData()).toEqual({ required: true, terms: null })
  })

  it('публикует отдельную политику проверенного магазина без обращения к документу', async () => {
    process.env.SAAS_VERIFIED_DOMAINS = JSON.stringify({ 'alpha.test': 'alpha', 'beta.test': 'beta' })
    const alphaPrivacy = { version: 'privacy-a', url: 'https://docs.example.test/privacy/a' }
    const betaPrivacy = { version: 'privacy-b', url: 'https://docs.example.test/privacy/b' }
    process.env.STORE_PRIVACY_NOTICES = JSON.stringify({
      alpha: { approvedBySeller: true, ...alphaPrivacy, internal: 'synthetic-only' },
      beta: { approvedBySeller: true, ...betaPrivacy },
    })
    const upstream = jest.mocked(fetchFromNode)
    upstream.mockClear()
    upstream.mockResolvedValueOnce(metadata('alpha', alpha)).mockResolvedValueOnce(new Response(null, { status: 503 }))

    const first = createMocks({ headers: { host: 'alpha.test', 'x-tenant-id': 'beta' }, query: { tenant_id: 'beta' } })
    await termsHandler(first.req, first.res)
    expect(first.res._getJSONData()).toMatchObject({ terms: { version: alpha.version }, privacy: alphaPrivacy })
    expect(first.res._getJSONData().privacy).toEqual(alphaPrivacy)
    expect(first.res.getHeader('Cache-Control')).toBe('no-store')

    const second = createMocks({ headers: { host: 'beta.test' } })
    await termsHandler(second.req, second.res)
    expect(second.res._getJSONData()).toEqual({ required: true, terms: null, privacy: betaPrivacy })

    const unknown = createMocks({ headers: { host: 'unknown.test', 'x-tenant-id': 'alpha' } })
    await termsHandler(unknown.req, unknown.res)
    expect(unknown.res.statusCode).toBe(404)
    expect(unknown.res._getJSONData()).not.toHaveProperty('privacy')
    expect(upstream.mock.calls.map(([url]) => url)).toEqual([
      'https://core.example.test/api/v1/meta/sale-terms', 'https://core.example.test/api/v1/meta/sale-terms',
    ])
  })

  it.each([
    undefined, '{', '{}',
    JSON.stringify({ alpha: { approvedBySeller: false, version: 'p1', url: 'https://docs.example.test/privacy' } }),
    ...['http://docs.example.test/privacy', 'https://user:pass@docs.example.test/privacy',
      'https://user@docs.example.test/privacy', 'https:///user:pass@docs.example.test/privacy',
      'https://\\/user:pass@docs.example.test/privacy'].map(url => JSON.stringify({
      alpha: { approvedBySeller: true, version: 'p1', url },
    })),
  ])('пропускает отсутствующую или невалидную политику %# без изменения оферты', async config => {
    process.env.SAAS_VERIFIED_DOMAINS = '{"alpha.test":"alpha"}'
    if (config === undefined) delete process.env.STORE_PRIVACY_NOTICES
    else process.env.STORE_PRIVACY_NOTICES = config
    jest.mocked(fetchFromNode).mockResolvedValueOnce(metadata('alpha', alpha))
    const { req, res } = createMocks({ headers: { host: 'alpha.test' } })
    await termsHandler(req, res)
    expect(res._getJSONData()).toMatchObject({ required: true, terms: { version: alpha.version } })
    expect(res._getJSONData()).not.toHaveProperty('privacy')
  })

  it('не публикует настройку по идентификатору без проверенного домена', async () => {
    process.env.STORE_PRIVACY_NOTICES = JSON.stringify({
      alpha: { approvedBySeller: true, version: 'p1', url: 'https://docs.example.test/privacy' },
    })
    mockFetch.mockResolvedValueOnce(metadata('alpha', alpha))
    const { req, res } = createMocks({ headers: { host: 'unverified.test' } })
    await termsHandler(req, res)
    expect(res._getJSONData()).not.toHaveProperty('privacy')
  })

  it('передаёт версию и ручной адрес в заказе без файловой копии', async () => {
    const order = {
      id: 'web-order-1', channel: 'web', total: 250,
      items: [{ offer_id: 'offer-1', qty: 1 }],
      shipping: { address: { display: 'Учебная улица, 1' }, meta: { city: 'Москва', postal_code: '123456', country: 'RU' } },
    }
    const foreign = createMocks({ method: 'POST', body: { ...order, sale_terms_acceptance: { tenantId: 'beta', version: beta.version } } })
    mockFetch.mockResolvedValueOnce(metadata('alpha', alpha))
    await checkoutHandler(foreign.req, foreign.res)
    expect(foreign.res.statusCode).toBe(409)
    expect(mockFetch).toHaveBeenCalledTimes(1)

    mockFetch.mockResolvedValueOnce(metadata('alpha', alpha))
      .mockResolvedValueOnce(Response.json({ id: order.id }, { status: 201, headers: acceptedHeader(alpha.version) }))
    const { req, res } = createMocks({
      method: 'POST',
      body: { ...order, sale_terms_acceptance: { tenantId: 'alpha', version: alpha.version } },
    })
    await checkoutHandler(req, res)
    expect(res.statusCode).toBe(201)
    expect(mockFetch).toHaveBeenCalledWith('https://core.example.test/api/v1/orders', expect.objectContaining({
      headers: expect.objectContaining({ 'x-tenant-id': 'alpha', 'idempotency-key': order.id }),
      body: JSON.stringify({ ...order, sale_terms_acceptance: { version: alpha.version } }),
    }))
    expect(res.getHeader('X-Sale-Terms-Version')).toBe(encodeURIComponent(alpha.version))
    expect(await readdir(directory)).toEqual([])
  })

  it('передаёт только версию в Core и возвращает принятую версию расчёта', async () => {
    process.env.CORE_TENANT_ID = 'beta'
    const id = 'agent-quote-1'
    const headers = { authorization: 'Bearer buyer-token' }
    const quote = { tenant_id: 'beta', status: 'pending', currency: 'RUB' }
    mockFetch.mockResolvedValueOnce(metadata('beta', beta))
    const stale = createMocks({ method: 'POST', query: { id }, headers, body: {
      sale_terms_acceptance: { tenantId: 'beta', version: 'old' },
    } })
    await confirmHandler(stale.req, stale.res)
    expect(stale.res.statusCode).toBe(409)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(await readdir(directory)).toEqual([])

    const confirmed = { ...quote, status: 'confirmed' }
    mockFetch.mockResolvedValueOnce(metadata('beta', beta)).mockResolvedValueOnce(Response.json(confirmed, { headers: acceptedHeader(beta.version) }))
    const request = createMocks({ method: 'POST', query: { id }, headers, body: {
      sale_terms_acceptance: { tenantId: 'beta', version: beta.version },
    } })
    await confirmHandler(request.req, request.res)
    expect(request.res._getJSONData()).toEqual(confirmed)
    expect(mockFetch.mock.calls[2][1]).toMatchObject({ method: 'POST', body: JSON.stringify({ sale_terms_acceptance: { version: beta.version } }) })
    expect(request.res.getHeader('X-Sale-Terms-Version')).toBe(encodeURIComponent(beta.version))

    process.env.STORE_SALE_TERMS = JSON.stringify({ beta: { ...beta, version: 'бета-3' } })
    mockFetch.mockResolvedValueOnce(Response.json(confirmed, { headers: acceptedHeader(beta.version) }))
    const reopened = createMocks({ query: { id }, headers })
    await quoteHandler(reopened.req, reopened.res)
    expect(reopened.res.getHeader('X-Sale-Terms-Version')).toBe(encodeURIComponent(beta.version))

    expect(await readdir(directory)).toEqual([])
  })

  it.each([
    { tenant_id: 'alpha', version: 'alpha-2', document_url: alpha.documents.offer },
    { tenant_id: 'alpha', version: alpha.version, document_url: 'https://example.test/other' },
    { tenant_id: 'beta', version: alpha.version, document_url: alpha.documents.offer },
  ])('блокирует отправку заказа при расхождении с Core (%j)', async current => {
    mockFetch.mockResolvedValueOnce(Response.json(current))
    const { req, res } = createMocks({ method: 'POST', body: {
      id: 'web-order', sale_terms_acceptance: { version: alpha.version },
    } })
    await checkoutHandler(req, res)
    expect(res.statusCode).toBe(409)
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('читает URL-кодированную версию заказа без изменения результата createOrder', async () => {
    const order = { id: 'web-order', total: 250 }
    jest.mocked(fetchFromNode).mockResolvedValueOnce(Response.json(order, { headers: acceptedHeader(alpha.version) }))
    const onAcceptedVersion = jest.fn()
    await expect(createOrder({ items: [] }, onAcceptedVersion)).resolves.toEqual(order)
    expect(onAcceptedVersion).toHaveBeenCalledWith(alpha.version)
  })

  it('оставляет прежний запрос оформления при отсутствии активной оферты', async () => {
    delete process.env.STORE_SALE_TERMS
    const order = { id: 'web-order', items: [{ offer_id: 'offer-1', qty: 1 }] }
    mockFetch.mockResolvedValueOnce(Response.json({ id: order.id }, { status: 201 }))
    const { req, res } = createMocks({ method: 'POST', body: order })
    await checkoutHandler(req, res)
    expect(res.statusCode).toBe(201)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(mockFetch.mock.calls[0][1].body).toBe(JSON.stringify(order))
    expect(await readdir(directory)).toEqual([])
  })

  it('оставляет существующий синтетический журнал доступным для чтения', async () => {
    const id = 'agent-quote-old'
    const key = createHash('sha256').update(JSON.stringify(['alpha', 'quote', id])).digest('hex')
    await writeFile(join(directory, key + '.json'), JSON.stringify({ terms: { version: 'старая' } }))
    const headers = { authorization: 'Bearer buyer-token' }
    const purchase = { order_id: 'beta-order-2', payment_status: 'pending', next_action: null }
    mockFetch.mockResolvedValueOnce(Response.json(purchase))
    const result = createMocks({ query: { id }, headers })
    await purchaseHandler(result.req, result.res)
    expect(result.res._getJSONData()).toEqual(purchase)
    expect(result.res.getHeader('X-Sale-Terms-Version')).toBe(encodeURIComponent('старая'))
  })
})
