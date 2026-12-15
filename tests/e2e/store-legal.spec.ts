import { expect, test, type Locator } from '@playwright/test'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createServer, request as httpRequest } from 'node:http'
import { createServer as createTlsServer, request as tlsRequest } from 'node:https'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const shopA = 'http://127.0.0.1:3401'
const shopB = 'http://localhost:3401'
const tlsHostname = 'second.checkout-017.test'
const privacy = { approvedBySeller: true, version: 'test-privacy-a', url: 'https://docs.example.test/store-a/privacy' }
const secondPrivacy = { approvedBySeller: true, version: 'test-privacy-b', url: 'https://docs.example.test/store-b/privacy' }
const aContact = 'https://docs.example.test/store-a/complaints'
const bContact = 'https://docs.example.test/store-b/complaints'
const privacyLabel = 'Политика обработки персональных данных'
const termsVersion = 'test-offer-v2'
const orderId = 'synthetic-order'
const buyerToken = 'synthetic-buyer'
const guestSession = 'a'.repeat(43)
const existingCalls: string[] = []
const sitemapCalls: [string, string, string | undefined][] = []
let hasTerms = true
let appearanceStatus = 200
let appearanceData: unknown = { version: null, settings: null }
let sitemapProductsStatus = 200
let sitemapTenantOverride: 'appearance' | 'products' | undefined
let otpLoginFixture = false
let storefront: ChildProcess | undefined

const core = createServer(async (req, res) => {
  const { pathname: path } = new URL(req.url ?? '/', 'http://core.test')
  const json = (status: number, body: unknown) =>
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  const tenant = ['localhost', tlsHostname].includes(req.headers.host ?? '') ? 'shop-b' : 'shop-a'
  existingCalls.push(`${req.method} ${path}`)
  if (path === '/api/v1/meta/sale-terms') {
    if (!hasTerms || tenant === 'shop-b') return json(200, { tenant_id: tenant, version: null, document_url: null })
    const url = (suffix: string) => `https://docs.example.test/store-a/${suffix}`
    return json(200, {
      tenant_id: tenant, version: termsVersion, document_url: url('offer'),
      sale_settings: {
        seller: { name: 'Учебный продавец А', inn: '0000000000', registrationNumber: '0000000000000',
          address: 'Учебный адрес', email: 'seller@example.test' },
        documents: { offer: url('offer'), payment: url('payment'), delivery: url('delivery'), returns: url('returns') },
        shipping: { delivery: null, pickup: 'Учебный самовывоз' },
      },
    })
  }
  if (path === '/api/v1/meta/auth-config') return json(200, { auth_mode: otpLoginFixture ? 'otp' : 'password', oauth_providers: [] })
  if (otpLoginFixture && req.method === 'POST' && path === '/api/v1/auth/signup') return json(200, { status: 'ok' })
  if (otpLoginFixture && req.method === 'POST' && path === '/api/v1/auth/login') {
    let body = ''
    for await (const chunk of req) body += chunk
    const { email, otp_code } = JSON.parse(body)
    if (email !== 'synthetic@example.test') return json(401, {})
    if (otp_code === '1111') return json(200, { status: 'confirmed' })
    if (otp_code === '2222') return json(200, { access_token: buyerToken, token_type: 'bearer' })
    return json(401, {})
  }
  if (path === '/api/v1/meta/address-config') return json(200, { enabled: false })
  if (path === '/api/v1/meta/appearance' || path === '/api/v1/catalog/products') {
    const resource = path.endsWith('/appearance') ? 'appearance' : 'products'
    sitemapCalls.push([resource, tenant, req.headers['cache-control']])
    res.setHeader('X-Tenant-Id', resource === sitemapTenantOverride ? 'foreign-tenant' : tenant)
    if (resource === 'appearance') return json(appearanceStatus, appearanceData)
    if (sitemapProductsStatus !== 200) return json(sitemapProductsStatus, {})
    const id = tenant === 'shop-a' ? 'sample-a' : 'sample-b'
    return json(200, [{ id, title: 'Учебный товар' }])
  }
  if (path === '/api/v1/account/addresses' || path === '/api/v1/account/addresses/1') {
    if (req.headers['x-user-id'] || req.headers.authorization !== `Bearer ${buyerToken}`) return json(401, {})
    if (req.method === 'DELETE') return res.writeHead(204).end()
    if (req.method === 'POST') return json(201, { id: 1 })
    if (req.method === 'GET') return json(200, [{ id: 1, title: 'Учебный адрес' }])
    return json(200, { id: 1 })
  }
  if (path === '/api/v1/checkout/providers') return json(200, { payment: null, shipping: [] })
  if (path === '/api/v1/cart') return json(200, { id: 'synthetic-cart', items: [{ offer_id: 'sample-offer', qty: 1, price: 250 }] })
  if (path === '/api/v1/catalog/products/sample') return json(200, { id: 'sample', title: 'Учебный товар' })
  if (path === '/api/v1/catalog/offers') return json(200, [{
    id: 'sample-offer', sku: 'SAMPLE', product_id: 'sample', available_quantity: 3, in_stock: true,
    price: { offer_id: 'sample-offer', price_type: 'regular', amount: 250, currency: 'RUB' },
  }])
  if (path === '/api/v1/catalog/products/sample/reviews') return json(200, {
    reviews: [{ id: 'synthetic-review', product_id: 'sample', rating: 5, content: 'Учебный отзыв', created_at: '2026-01-01' }],
    pagination: { has_more: false, total: 1 },
  })
  if (req.method === 'POST' && ['/api/v1/orders', '/api/v1/agent-checkout/quotes/synthetic/confirm'].includes(path)) {
    let body = ''
    for await (const chunk of req) body += chunk
    const payload = JSON.parse(body)
    if (!hasTerms || payload.sale_terms_acceptance?.version !== termsVersion) return json(409, {})
    if (path.endsWith('/confirm')) return json(200, { status: 'confirmed' })
    return json(201, { id: payload.id, status: 'new', total: 250 })
  }
  if (path === `/api/v1/orders/${orderId}/checkout/payment`) {
    if (req.headers['x-guest-order-session'] !== guestSession) return json(401, {})
    return json(200, { order_id: orderId, amount: '250.00', currency: 'RUB',
      payment_status: 'succeeded', reservation_state: 'consumed', next_action: null })
  }
  if (path === `/api/v1/orders/${orderId}` || path === `/api/v1/orders/${orderId}/cancel`) {
    if (req.headers.authorization !== `Bearer ${buyerToken}`) return json(401, {})
    if (req.method === 'GET') res.setHeader('X-Sale-Terms-Version', encodeURIComponent('test-accepted-v1'))
    return json(200, { id: orderId, status: 'cancelled', items: [] })
  }
  if (path === '/api/v1/agent-checkout/quotes/synthetic') return json(200, {
    tenant_id: tenant, status: 'pending', items: [], currency: 'RUB',
    subtotal: '250.00', discount: '0.00', delivery: '0.00', fees: '0.00', total: '250.00',
    expires_at: new Date(Date.now() + 300_000).toISOString(),
  })
  if (path === '/api/v1/auth/password' || path === '/api/v1/auth/reset/request') return json(200, {})
  return json(404, {})
})

async function startStorefront(entries: Record<string, unknown>, mode = 'required') {
  storefront = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', '3401'], {
    env: {
      ...process.env,
      SAAS_LEGAL_MODE: mode,
      SAAS_VERIFIED_DOMAINS: JSON.stringify({ '127.0.0.1': 'shop-a', localhost: 'shop-b', [tlsHostname]: 'shop-b' }),
      CORE_API_BASE_URL: 'http://127.0.0.1:3402/api/v1/',
      STORE_PRIVACY_NOTICES: JSON.stringify(entries),
      STORE_COMPLAINT_CONTACTS: JSON.stringify({
        'shop-a': { approvedBySeller: true, url: aContact },
        'shop-b': { approvedBySeller: true, url: bContact },
      }),
      STORE_SALE_TERMS: '{}',
    },
    stdio: 'ignore',
  })
  await expect.poll(async () => {
    try { return (await fetch(shopA + '/favicon.svg')).status } catch { return 0 }
  }, { timeout: 15_000 }).toBe(200)
}

async function stopStorefront() {
  const child = storefront
  storefront = undefined
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  const exit = once(child, 'exit')
  child.kill('SIGTERM')
  await exit
}

async function beforeInput(link: Locator, selector: string) {
  await expect(link).toBeVisible()
  await expect.poll(() => link.evaluate((node, target) => {
    const input = document.querySelector(target)
    return Boolean(input && (node.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING))
  }, selector)).toBe(true)
}

test.beforeAll(async () => {
  core.listen(3402, '127.0.0.1')
  await once(core, 'listening')
  await startStorefront({ 'shop-a': privacy })
})

test.afterAll(async () => {
  await stopStorefront()
  await new Promise<void>(resolve => core.close(() => resolve()))
})

test.beforeEach(async ({ context }) => {
  hasTerms = true
  appearanceStatus = 200
  appearanceData = { version: null, settings: null }
  sitemapProductsStatus = 200
  sitemapTenantOverride = undefined
  otpLoginFixture = false
  await context.route('**/*', route =>
    [shopA, shopB].includes(new URL(route.request().url()).origin) ? route.continue() : route.abort(),
  )
})

for (const width of [390, 1440]) {
  test(`магазин А показывает политику до checkout, восстановления и отзывов на ${width}px`, async ({ page }) => {
    const optional: string[] = []
    page.on('request', request => {
      const { pathname, hostname } = new URL(request.url())
      if (['/api/assistant', '/api/metrics/webvitals'].includes(pathname) || hostname === 'docs.example.test') optional.push(pathname)
    })
    await page.setViewportSize({ width, height: 900 })
    await page.goto(shopA + '/checkout')
    const area = page.locator('.checkout')
    await expect(area.getByText('Версия условий ' + termsVersion)).toBeVisible()
    await beforeInput(area.getByRole('link', { name: privacyLabel }), 'input[placeholder="Email"]')
    await expect(page.getByRole('link', { name: 'Подать жалобу или обращение продавцу' })).toHaveAttribute('href', aContact)
    await expect(area.getByRole('checkbox', { name: /Принимаю оферту/ })).not.toBeChecked()
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)

    await page.goto(shopA + '/account')
    const recovery = page.locator('#main').getByRole('link', { name: privacyLabel }).last()
    await page.getByRole('button', { name: 'Забыли пароль?' }).click()
    await beforeInput(recovery, 'input[type="email"]')
    await expect(recovery).toHaveAttribute('href', privacy.url)

    await page.goto(shopA + '/product/sample')
    const reviews = page.getByRole('button', { name: /Показать отзывы/ })
    await expect(reviews.locator('..').getByRole('link', { name: privacyLabel })).toHaveAttribute('href', privacy.url)
    await reviews.click()
    await expect(page.getByText('Учебный отзыв')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Помощник по подбору товаров' })).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    expect(optional).toEqual([])
  })
}

test('магазин Б закрывает новые операции, сохраняет собственный контакт и доступ к ранее созданному заказу', async ({ page, request, context }) => {
  await page.goto(shopB)
  await expect(page.getByRole('heading', { name: 'Витрина временно недоступна' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Подать жалобу или обращение продавцу' })).toHaveAttribute('href', bContact)
  await expect(page.getByRole('link', { name: privacyLabel })).toHaveCount(0)
  await expect(page.locator('input')).toHaveCount(0)
  await page.goto(shopB + '/account')
  await expect(page.locator('input[type=email]')).toHaveCount(0)
  const count = existingCalls.length
  for (const [method, path] of [
    ['POST', '/api/auth/password'], ['POST', '/api/auth/reset/request'], ['POST', '/api/orders'],
    ['POST', '/api/agent-checkout/quotes/synthetic/confirm'], ['GET', '/api/catalog/products/sample/reviews'],
    ['GET', '/api/assistant'], ['POST', '/api/metrics/webvitals'], ['GET', '/api/utils/address/suggest?q=sample'],
  ]) {
    const response = await request.fetch(shopB + path, { method, headers: { 'x-tenant-id': 'shop-a' } })
    expect(response.status()).toBe(403)
    expect(response.headers()['cache-control']).toBe('private, no-store')
  }
  expect(existingCalls.slice(count).filter(call => !call.endsWith('/meta/sale-terms'))).toEqual([])
  const policy = await request.get(shopB + '/api/meta/sale-terms?tenant_id=shop-a')
  expect(await policy.json()).toMatchObject({ complaints: bContact, legal: { collectionAllowed: false, checkoutAllowed: false } })
  expect(await policy.json()).not.toHaveProperty('privacy')

  const details = shopB + '/api/orders/' + orderId
  const owner = { headers: { authorization: `Bearer ${buyerToken}` } }
  expect((await request.get(details)).status()).toBe(401)
  expect((await request.get(details + '?token=synthetic-link')).status()).toBe(403)
  expect((await request.get(details, owner)).headers()['x-sale-terms-version']).toBe('test-accepted-v1')
  expect((await request.post(details + '/cancel', owner)).status()).toBe(200)
  const scope = JSON.stringify(['localhost', 'shop-b', orderId])
  await context.addCookies([{ name: 'sf_guest_order_' + createHash('sha256').update(scope).digest('hex'),
    value: guestSession, domain: 'localhost', path: '/api/orders', httpOnly: true, sameSite: 'Lax' }])
  await page.goto(shopB + '/checkout/return?order_id=' + orderId)
  await expect(page.getByText('Оплата подтверждена')).toBeVisible()
})

test('за TLS-прокси закрытая витрина переходит на свою заглушку, ранее созданные заказы доступны', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'store-legal-tls-'))
  const keyPath = join(directory, 'key.pem')
  const certPath = join(directory, 'cert.pem')
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', `/CN=${tlsHostname}`, '-addext', `subjectAltName=DNS:${tlsHostname}`,
    '-keyout', keyPath, '-out', certPath], { stdio: 'ignore' })
  const [key, cert] = await Promise.all([readFile(keyPath), readFile(certPath)])
  const terminator = createTlsServer({ key, cert }, (incoming, outgoing) => {
    const upstream = httpRequest({
      hostname: '127.0.0.1', port: 3401, method: incoming.method, path: incoming.url,
      headers: { ...incoming.headers, 'x-forwarded-proto': 'https', 'x-forwarded-port': '443' },
    }, response => {
      outgoing.writeHead(response.statusCode!, response.headers)
      response.pipe(outgoing)
    })
    upstream.on('error', () => outgoing.writeHead(502).end())
    incoming.pipe(upstream)
  })

  try {
    terminator.listen(0, '127.0.0.1')
    await once(terminator, 'listening')
    const { port } = terminator.address() as { port: number }
    const get = (path: string, extraHeaders: Record<string, string> = {}) =>
      new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }>((resolve, reject) => {
        const request = tlsRequest({
          hostname: '127.0.0.1', port, servername: tlsHostname, ca: cert, path,
          headers: { host: tlsHostname, ...extraHeaders },
        }, async response => {
          let body = ''
          for await (const chunk of response) body += chunk
          resolve({ status: response.statusCode!, headers: response.headers, body })
        })
        request.once('error', reject).end()
      })

    const closed = await get('/checkout?synthetic=discard')
    expect(closed.status).toBe(403)
    expect(closed.headers.location).toBeUndefined()
    expect(closed.headers['cache-control']).toBe('private, no-store')
    expect(closed.headers['referrer-policy']).toBe('no-referrer')
    expect(closed.body).toContain('Витрина временно недоступна')
    expect(closed.body).toContain(bContact)
    expect(closed.body).not.toContain('discard')
    expect(closed.body).not.toContain(aContact)
    expect((await get('/checkout', { host: 'unknown.checkout-017.test' })).status).toBe(404)
    expect((await get('/api/orders/' + orderId, { authorization: `Bearer ${buyerToken}` })).status).toBe(200)
    const scope = JSON.stringify([tlsHostname, 'shop-b', orderId])
    const cookie = 'sf_guest_order_' + createHash('sha256').update(scope).digest('hex') + '=' + guestSession
    expect((await get('/checkout/return?order_id=' + orderId)).status).toBe(200)
    expect((await get(`/api/orders/${orderId}/checkout/payment`, { cookie })).status).toBe(200)
  } finally {
    await new Promise<void>(resolve => terminator.close(() => resolve()))
    await rm(directory, { recursive: true, force: true })
  }
})

test('обычный и агентский checkout требуют действующую редакцию продажи', async ({ page, request }) => {
  hasTerms = false
  await page.goto(shopA + '/checkout')
  await expect(page.getByRole('heading', { name: 'Оформление временно недоступно' })).toBeVisible()
  await expect(page.locator('input[type=email]')).toHaveCount(0)
  await page.goto(shopA + '/account')
  await expect(page.locator('input[type=email]')).toBeVisible()
  for (const path of ['/api/orders', '/api/checkout', '/api/agent-checkout/quotes/synthetic/confirm',
    '/api/orders/synthetic/checkout/session', '/api/checkout/shipping/quote']) {
    expect((await request.post(shopA + path, { headers: { 'x-requested-with': 'storefront', authorization: `Bearer ${buyerToken}` }, data: {} })).status()).toBe(403)
  }
  await page.evaluate(token => localStorage.setItem('sf_session_v1', JSON.stringify({ token, email: 'buyer@example.test' })), buyerToken)
  await page.goto(shopA + '/agent-checkout/quotes/synthetic')
  await expect(page.getByText('Условия продажи для этого магазина недоступны.')).toBeVisible()
  await expect(page.getByRole('button', { name: /Подтвердить покупку/ })).toHaveCount(0)

  hasTerms = true
  await page.reload()
  await expect(page.locator('#main').getByRole('link', { name: privacyLabel }).last()).toHaveAttribute('href', privacy.url)
  await expect(page.getByRole('button', { name: /Подтвердить покупку/ })).toBeDisabled()
  const headers = { 'x-requested-with': 'storefront', authorization: `Bearer ${buyerToken}` }
  const sale_terms_acceptance = { version: termsVersion }
  expect((await request.post(shopA + '/api/orders', {
    headers, data: { id: 'synthetic-new-order', items: [{ offer_id: 'sample-offer', qty: 1 }], sale_terms_acceptance },
  })).status()).toBe(201)
  expect((await request.post(shopA + '/api/agent-checkout/quotes/synthetic/confirm', {
    headers, data: { sale_terms_acceptance },
  })).status()).toBe(200)
})

test('снятие политики закрывает прямую отправку и убирает уже открытые формы', async ({ page, request, context }) => {
  await page.goto(shopA + '/account')
  await expect(page.locator('input[type=email]')).toBeVisible()
  await page.locator('input[type=email]').fill('synthetic@example.test')
  const checkout = await context.newPage()
  await checkout.goto(shopA + '/checkout')
  await expect(checkout.locator('#checkout-email')).toBeVisible()
  const reviews = await context.newPage()
  await reviews.goto(shopA + '/product/sample')
  await reviews.getByRole('button', { name: /Показать отзывы/ }).click()
  await expect(reviews.getByText('Учебный отзыв')).toBeVisible()

  await stopStorefront()
  await startStorefront({})
  const count = existingCalls.length
  for (const [method, path] of [
    ['POST', '/api/auth/password'], ['POST', '/api/orders'], ['POST', '/api/assistant'],
    ['GET', '/api/catalog/products/sample/reviews'],
  ]) {
    const response = await request.fetch(shopA + path, {
      method, ...(method === 'POST' && { data: { email: 'synthetic@example.test', query: 'Учебный запрос' } }),
    })
    expect(response.status()).toBe(403)
  }
  for (const tab of [page, checkout, reviews]) {
    await tab.bringToFront()
    await tab.evaluate(() => window.dispatchEvent(new Event('focus')))
  }
  await expect(page.getByRole('heading', { name: 'Витрина временно недоступна' })).toBeVisible()
  await expect(page.locator('input[type=email]')).toHaveCount(0)
  await expect(checkout.locator('#checkout-email')).toHaveCount(0)
  await expect(reviews.getByText('Учебный отзыв')).toHaveCount(0)
  expect(existingCalls.slice(count).some(call => /auth\/(?:login|register)|POST .*orders|assistant|\/reviews/.test(call))).toBe(false)
})

test('карта сайта в required проверяет свой допуск до каталога и исключает публичный кэш', async ({ request }) => {
  await stopStorefront()
  await startStorefront({ 'shop-a': privacy })

  const check = async (base: string, status: number, product?: string) => {
    const response = await request.get(base + '/sitemap.xml', { headers: { 'x-tenant-id': 'shop-a' } })
    expect(response.status()).toBe(status)
    expect(response.headers()['cache-control']).toBe('private, no-store')
    if (product) {
      expect(response.headers().vary).toContain('Host')
      expect(response.headers()['content-type']).toContain('application/xml')
      const body = await response.text()
      expect(body).toContain(`https://${new URL(base).hostname}/product/${product}`)
      expect(body).not.toContain(product === 'sample-a' ? 'sample-b' : 'sample-a')
    } else {
      expect(await response.text()).toBe('')
    }
  }

  const initial = sitemapCalls.length
  await check(shopB, 403)
  expect(sitemapCalls.slice(initial)).toEqual([])

  await check(shopA, 200, 'sample-a')
  const fresh = 'no-cache, no-store'
  expect(sitemapCalls.slice(initial)).toEqual([['appearance', 'shop-a', fresh], ['products', 'shop-a', fresh]])

  const blocked = sitemapCalls.length
  for (const [upstream, status] of [[403, 403], [404, 404], [503, 503]] as const) {
    appearanceStatus = upstream
    await check(shopA, status)
  }
  appearanceStatus = 200
  appearanceData = { unexpected: true }
  await check(shopA, 503)
  appearanceData = { version: null, settings: null }
  sitemapTenantOverride = 'appearance'
  await check(shopA, 503)
  expect(sitemapCalls.slice(blocked)).toEqual(Array.from({ length: 5 }, () => ['appearance', 'shop-a', fresh]))

  sitemapTenantOverride = 'products'
  await check(shopA, 503)
  sitemapTenantOverride = undefined
  sitemapProductsStatus = 403
  await check(shopA, 403)
  sitemapProductsStatus = 200
  await check(shopA, 200, 'sample-a')

  await stopStorefront()
  await startStorefront({ 'shop-b': secondPrivacy })
  const swapped = sitemapCalls.length
  await check(shopA, 403)
  expect(sitemapCalls.slice(swapped)).toEqual([])
  await check(shopB, 200, 'sample-b')
  expect(sitemapCalls.slice(swapped)).toEqual([['appearance', 'shop-b', fresh], ['products', 'shop-b', fresh]])

  const unknown = await request.get(shopA + '/sitemap.xml', { headers: { host: 'unknown.checkout-017.test' } })
  expect(unknown.status()).toBe(404)
  expect(unknown.headers()['cache-control']).toBe('private, no-store')
  expect(sitemapCalls.slice(swapped)).toHaveLength(2)
})

test('адресная книга требует действующую сессию даже в допущенном магазине', async ({ request }) => {
  await stopStorefront()
  await startStorefront({ 'shop-a': privacy })
  const path = '/api/account/addresses'
  const buyer = { authorization: `Bearer ${buyerToken}` }
  for (const [method, status] of [['GET', 200], ['POST', 201], ['PATCH', 200], ['DELETE', 204]] as const) {
    const url = path + (method === 'PATCH' || method === 'DELETE' ? '/1' : '')
    const initial = existingCalls.length
    expect((await request.fetch(shopA + url, { method, headers: { 'x-user-id': '1' } })).status()).toBe(401)
    expect(existingCalls.slice(initial)).toEqual([])
    expect((await request.fetch(shopA + url, { method, headers: { authorization: 'Bearer expired-fixture' } })).status()).toBe(401)
    expect((await request.fetch(shopA + url, { method, headers: { ...buyer, 'x-user-id': '999' } })).status()).toBe(status)
    const count = existingCalls.length
    expect((await request.fetch(shopB + url, { method, headers: buyer })).status()).toBe(403)
    expect(existingCalls.slice(count)).toEqual([])
  }
})

test('форма OTP открывает адресную книгу только после выдачи Core-сессии', async ({ page }) => {
  await stopStorefront()
  await startStorefront({ 'shop-a': privacy })
  otpLoginFixture = true
  const calls = existingCalls.length
  await page.goto(shopA + '/account')
  await page.locator('input[type=email]').fill('synthetic@example.test')
  await page.getByRole('button', { name: 'Отправить код' }).click()
  const code = page.getByPlaceholder('0000')
  const confirm = page.getByRole('button', { name: 'Подтвердить', exact: true })
  await code.fill('1111')
  await confirm.click()
  await expect(page.getByText('Не удалось войти по коду')).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('sf_session_v1'))).toBeNull()
  expect(existingCalls.slice(calls).filter(call => call.includes('/auth/') || call.includes('/account/addresses')))
    .toEqual(['POST /api/v1/auth/signup', 'POST /api/v1/auth/login'])

  await code.fill('2222')
  const booked = page.waitForResponse(response => response.url() === shopA + '/api/account/addresses')
  await confirm.click()
  expect((await booked).status()).toBe(200)
  await page.getByRole('button', { name: 'Адреса', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Адреса доставки' })).toBeVisible()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('sf_session_v1') ?? '{}').token)).toBe(buyerToken)
  expect(existingCalls.slice(calls).filter(call => call === 'POST /api/v1/auth/login')).toHaveLength(2)
})

test('SaaS-пилот сохраняет вход и checkout, закрывая форму старых платёжных методов', async ({ page, request }) => {
  await stopStorefront()
  await startStorefront({}, 'pilot')
  const sitemap = await request.get(shopA + '/sitemap.xml')
  expect(sitemap.status()).toBe(200)
  expect(sitemap.headers()['cache-control']).toBe('public, max-age=600, s-maxage=1800')
  expect(await sitemap.text()).toContain('/product/sample-a')
  await page.goto(shopA + '/checkout')
  await expect(page.locator('#checkout-email')).toBeVisible()
  const calls: string[] = []
  page.on('request', sent => {
    const path = new URL(sent.url()).pathname
    if (path === '/api/account/payment_methods') calls.push(path)
  })
  await page.goto(shopA + '/account')
  await expect(page.locator('input[type=email]')).toBeVisible()
  await page.evaluate(token => localStorage.setItem('sf_session_v1', JSON.stringify({ token, email: 'buyer@example.test' })), buyerToken)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Личный кабинет' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Платёжные методы' })).toHaveCount(0)
  await expect(page.getByPlaceholder('Последние 4 цифры')).toHaveCount(0)
  expect(calls).toEqual([])
  for (const host of [shopA, shopB]) {
    expect((await request.get(host + '/api/account/payment_methods')).status()).toBe(403)
    expect((await request.post(host + '/api/account/payment_methods', { data: { last4: '0000' } })).status()).toBe(403)
  }
})
