import { setBuyerCookie } from './buyer-fixture'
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
let coreCheckoutAllowed = true
let confirmedQuote = false
let priorAgentPurchase = false
let loseOrderResponse = false
let committed: { id: string; guest: string } | undefined
let cartQuantity = 1
let cartVariantLabel: string | undefined
const resultReads: Array<{ key: string | undefined; payload: boolean }> = []

let appearanceStatus = 200
let appearanceData: unknown = { version: null, settings: null }
let catalogBreadcrumb = false
let sitemapProductsStatus = 200
let sitemapTenantOverride: 'appearance' | 'products' | undefined
let otpLoginFixture = false
const reviewApiPath = '/api/catalog/products/sample/reviews'
const reviewCursor = 'next+page/01?x=2'
const reviewCursors: Array<string | null> = []
let reviewMode: 'legacy' | 'current' | 'empty' | 'missing' | 'error' = 'legacy'

let storefront: ChildProcess | undefined

const core = createServer(async (req, res) => {
  const { pathname: path, searchParams } = new URL(req.url ?? '/', 'http://core.test')
  const json = (status: number, body: unknown) =>
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  const tenant = ['localhost', tlsHostname].includes(req.headers.host ?? '') ? 'shop-b' : 'shop-a'
  existingCalls.push(`${req.method} ${path}`)
  if (path === '/internal/v1/storefront/checkout-admission') return json(200, {
    allowed: tenant === 'shop-a' && coreCheckoutAllowed,
  })
  if (path === '/internal/v1/storefront/checkout-result' && req.method === 'GET') {
    const key = String(req.headers['idempotency-key'] ?? '') || undefined
    resultReads.push({ key, payload: Boolean(req.headers['content-length'] || req.headers['transfer-encoding']) })
    if (!committed || key !== committed.id || req.headers['x-guest-order-session'] !== committed.guest ||
        tenant !== 'shop-a') return json(404, {})
    return json(200, { id: committed.id, status: 'new', guest_email: 'synthetic@example.test' })
  }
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
  if (req.method === 'POST' && ['/internal/v1/storefront/login-code', '/internal/v1/storefront/login'].includes(path)) {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const input = JSON.parse(raw)
    if (path.endsWith('/login-code')) {
      if (Object.keys(input).join() !== 'email') return json(422, {})
      return json(202, { status: 'accepted' })
    }
    if (Object.keys(input).sort().join() !== 'email,otp_code' || input.email !== 'buyer@example.test' ||
        input.otp_code !== '2222' || tenant !== 'shop-b') return json(401, {})
    return json(200, { access_token: buyerToken, refresh_token: 'synthetic-refresh-token' })
  }
  if (path === '/api/v1/auth/me') return req.headers.authorization === `Bearer ${buyerToken}`
    ? json(200, { email: otpLoginFixture ? 'synthetic@example.test' : 'buyer@example.test' })
    : json(401, {})
  if (path === '/api/v1/account/orders') {
    if (req.headers.authorization !== `Bearer ${buyerToken}` || tenant !== 'shop-b') return json(401, {})
    return json(200, [{ id: orderId, status: 'new', total: 250, currency: 'RUB' }])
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
  if (path === '/api/v1/cart/items/sample-offer' && req.method === 'PATCH') {
    let body = ''
    for await (const chunk of req) body += chunk
    cartQuantity = JSON.parse(body).qty
    return json(200, {})
  }
  if (path === '/api/v1/cart' && req.method === 'GET') return json(200, {
    id: 'synthetic-cart', items: [{
      offer_id: 'sample-offer', qty: cartQuantity, price: 250,
      ...(cartVariantLabel && { title: 'Учебный товар', variant_label: cartVariantLabel }),
    }],
  })
  if (path === '/api/v1/catalog/products/sample') return json(200, {
    id: 'sample', title: 'Учебный товар', published_reviews: 'shop',
    ...(catalogBreadcrumb && { category_path: ['bags'], specifications: { 'Объём': '18 л', color: 'Синий' } }),
  })
  if (path === '/api/v1/catalog/categories') return json(200, [{
    id: 'synthetic-bags', code: 'bags', title: 'Сумки продавца', parent_id: null, level: 0, path: 'bags',
  }])
  if (path === '/api/v1/catalog/offers') return json(200, [{
    id: 'sample-offer', sku: 'SAMPLE', product_id: 'sample', available_quantity: 3, in_stock: true,
    price: { offer_id: 'sample-offer', price_type: 'regular', amount: 250, currency: 'RUB' },
  }])
  if (path === '/api/v1/catalog/products/sample/reviews') {
    const cursor = searchParams.get('cursor')
    reviewCursors.push(cursor)
    if (tenant !== 'shop-a' || !coreCheckoutAllowed) return json(403, { reason: 'internal fixture' })
    if (reviewMode === 'empty') return json(200, { items: [], next_cursor: null })
    if (reviewMode === 'missing') return json(404, { reason: 'internal fixture' })
    if (reviewMode === 'error') return json(503, { reason: 'internal fixture' })
    if (reviewMode === 'current') {
      if (cursor && cursor !== reviewCursor) return json(400, {})
      return json(200, {
        items: [{
          id: cursor ? 'published-2' : 'published-1', product_id: 'sample', rating: cursor ? 4 : 5,
          title: cursor ? 'Второй отзыв' : 'Первый отзыв', body: cursor ? 'Вторая страница' : 'Опубликованный текст',
          author: { display_name: cursor ? 'Другой покупатель' : 'Покупатель', email: 'internal fixture' },
          user_id: 'internal fixture', created_at: '2026-01-01T10:00:00Z',
        }],
        next_cursor: cursor ? null : reviewCursor,
      })
    }
    return json(200, {
      reviews: [{ id: 'synthetic-review', product_id: 'sample', rating: 5, content: 'Учебный отзыв', created_at: '2026-01-01' }],
      pagination: { has_more: false, total: 1 },
    })
  }
  if (req.method === 'POST' && ['/api/v1/orders', '/api/v1/agent-checkout/quotes/synthetic/confirm'].includes(path)) {
    let body = ''
    for await (const chunk of req) body += chunk
    const payload = JSON.parse(body)
    if (!hasTerms || payload.sale_terms_acceptance?.version !== termsVersion) return json(409, {})
    if (path.endsWith('/confirm')) return json(200, { status: 'confirmed' })
    if (loseOrderResponse) {
      const guest = req.headers['x-guest-order-session']
      if (typeof guest !== 'string') return json(403, {})
      committed = { id: payload.id, guest }
      res.destroy()
      return
    }
    return json(201, { id: payload.id, status: 'new', total: 250 })
  }
  if (committed && path === `/api/v1/orders/${committed.id}/checkout/payment`) {
    if (tenant !== 'shop-a' || req.headers['x-guest-order-session'] !== committed.guest) return json(404, {})
    return json(200, { order_id: committed.id, amount: '250.00', currency: 'RUB',
      payment_status: 'not_started', reservation_state: 'held', next_action: null })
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
  if (path === '/api/v1/agent-checkout/quotes/synthetic/purchase') {
    if (req.headers.authorization !== `Bearer ${buyerToken}`) return json(401, {})
    if (!priorAgentPurchase) return json(404, {})
    return json(200, { order_id: orderId, payment_status: 'succeeded', next_action: null })
  }
  if (path === '/api/v1/agent-checkout/quotes/synthetic') return json(200, {
    tenant_id: tenant, status: confirmedQuote ? 'confirmed' : 'pending', items: [], currency: 'RUB',
    subtotal: '250.00', discount: '0.00', delivery: '0.00', fees: '0.00', total: '250.00',
    expires_at: new Date(Date.now() + 300_000).toISOString(),
  })
  if (path === '/api/v1/auth/password' || path === '/api/v1/auth/reset/request') return json(200, {})
  return json(404, {})
})

async function startStorefront(
  entries: Record<string, unknown>, mode = 'required', source: string | null = '{"shops":{"shop-a":true}}',
) {
  storefront = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', '3401'], {
    env: {
      ...process.env,
      SAAS_LEGAL_MODE: mode,
      SAAS_VERIFIED_DOMAINS: JSON.stringify({ '127.0.0.1': 'shop-a', localhost: 'shop-b', [tlsHostname]: 'shop-b' }),
      CORE_API_BASE_URL: 'http://127.0.0.1:3402/api/v1/',
      STORE_PRIVACY_NOTICES: JSON.stringify(entries),
      STORE_PUBLISHED_REVIEWS: source ?? '',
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
  coreCheckoutAllowed = true
  confirmedQuote = false
  priorAgentPurchase = false
  loseOrderResponse = false
  committed = undefined
  cartQuantity = 1
  cartVariantLabel = undefined
  resultReads.length = 0
  appearanceStatus = 200
  appearanceData = { version: null, settings: null }
  catalogBreadcrumb = false
  sitemapProductsStatus = 200
  sitemapTenantOverride = undefined
  otpLoginFixture = false
  reviewMode = 'legacy'
  reviewCursors.length = 0
  await context.route('**/*', route =>
    [shopA, shopB].includes(new URL(route.request().url()).origin) ? route.continue() : route.abort(),
  )
})

for (const layout of ['standard', 'editorial']) {
  for (const width of [390, 1440]) {
    test(`подписи required переключаются RU/EN для ${layout} на ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      catalogBreadcrumb = layout === 'editorial'
      cartVariantLabel = 'Размер M · Цвет ткани «Синий · Объём» · Объём 18 л'
      appearanceData = layout === 'editorial'
        ? { version: 'test-editorial', settings: { theme: 'soft', brand: 'Название продавца' }, layout }
        : { version: null, settings: null, layout }
      const switchTo = async (target: 'ru' | 'en') => {
        await page.getByRole('button', { name: target === 'en' ? 'RU' : 'EN', exact: true }).click()
        await expect(page.locator('html')).toHaveAttribute('lang', target)
      }

      await page.goto(shopA + '/product/sample')
      await expect(page.locator(`[data-storefront-layout="${layout}"]`)).toBeVisible()
      const breadcrumbs = page.locator('nav').filter({ has: page.locator('ol') })
      const header = page.locator('header')
      await expect(breadcrumbs.getByRole('link', { name: 'Главная', exact: true })).toHaveAttribute('href', '/')
      await expect(breadcrumbs.getByRole('link', { name: 'Каталог', exact: true })).toHaveAttribute('href', '/catalog')
      await expect(header.getByRole('link', { name: privacyLabel })).toHaveAttribute('href', privacy.url)
      await switchTo('en')
      await expect(breadcrumbs.getByRole('link', { name: 'Home', exact: true })).toHaveAttribute('href', '/')
      await expect(breadcrumbs.getByRole('link', { name: 'Catalog', exact: true })).toHaveAttribute('href', '/catalog')
      await expect(breadcrumbs).toContainText('Учебный товар')
      if (catalogBreadcrumb) {
        await expect(breadcrumbs.getByRole('link', { name: 'Сумки продавца' })).toHaveAttribute('href', '/catalog/bags')
        await expect(page.getByRole('region', { name: 'Product specifications' })).toContainText('Объём')
        await expect(page.getByRole('region', { name: 'Product specifications' })).toContainText('Синий')
      }
      await expect(header.getByRole('link', { name: 'Privacy policy', exact: true })).toHaveAttribute('href', privacy.url)
      const skip = page.getByRole('link', { name: 'Skip to content', exact: true })
      await expect(skip).toHaveAttribute('href', '#main')
      await skip.focus()
      await expect(skip).toBeFocused()
      await skip.press('Enter')
      await expect(page).toHaveURL(/#main$/)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)

      await header.getByRole('link', { name: /^Cart/ }).click()
      await expect(page.getByRole('heading', { name: 'Cart', exact: true })).toBeVisible()
      await expect(page.getByText(cartVariantLabel, { exact: true })).toBeVisible()
      await expect(page.getByRole('spinbutton', { name: `Quantity for Учебный товар, ${cartVariantLabel}` })).toHaveValue('1')
      const legal = page.getByRole('contentinfo')
      await expect(legal.getByRole('heading', { name: 'Seller and terms of sale' })).toBeVisible()
      await expect(legal).toContainText('Учебный продавец А')
      await expect(legal).toContainText(`Current terms version ${termsVersion}`)
      await expect(legal).toContainText(`Policy version ${privacy.version}`)
      await expect(legal.getByRole('link', { name: 'Public offer' })).toHaveAttribute('href', 'https://docs.example.test/store-a/offer')
      await expect(legal.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', privacy.url)
      await expect(legal.getByRole('link', { name: 'Contact the seller or submit a complaint' })).toHaveAttribute('href', aContact)
      await switchTo('ru')
      await expect(legal.getByRole('heading', { name: 'Продавец и условия продажи' })).toBeVisible()
      await expect(page.getByText(cartVariantLabel, { exact: true })).toBeVisible()
      await expect(page.getByRole('spinbutton', { name: `Количество для Учебный товар, ${cartVariantLabel}` })).toHaveValue('1')
      await expect(legal.getByRole('link', { name: 'Публичная оферта' })).toHaveAttribute('href', 'https://docs.example.test/store-a/offer')
      await expect(page.getByRole('link', { name: 'Пропустить к содержимому', exact: true })).toHaveAttribute('href', '#main')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)

      await page.goto(shopA + '/account')
      await expect(page.getByRole('heading', { name: 'Вход в аккаунт' })).toBeVisible()
      await expect(page).toHaveTitle('Личный кабинет — 1sell')
      await switchTo('en')
      await expect(page).toHaveTitle('Account — 1sell')
      await page.reload()
      await expect(page.getByRole('heading', { name: 'Sign in to your account' })).toBeVisible()
      await expect(page).toHaveTitle('Account — 1sell')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)

      await page.goto(shopA + '/checkout')
      await expect(page.locator('html')).toHaveAttribute('lang', 'en')
      await expect(header.getByRole('link', { name: privacyLabel })).toHaveAttribute('href', privacy.url)
      await expect(page.getByRole('link', { name: 'Пропустить к содержимому', exact: true })).toHaveAttribute('href', '#main')
    })
  }
}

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

for (const width of [390, 1440]) {
  test(`DTO 0.1.45 показывает две страницы отзывов по исходному курсору на ${width}px`, async ({ page }) => {
    reviewMode = 'current'
    await page.setViewportSize({ width, height: 900 })
    const initial = page.waitForResponse(shopA + reviewApiPath)
    await page.goto(shopA + '/product/sample')
    const response = await initial
    expect(response.status()).toBe(200)
    expect(await response.text()).not.toContain('internal fixture')
    await page.getByRole('button', { name: 'Показать отзывы' }).click()
    await expect(page.getByText('Опубликованный текст')).toBeVisible()
    await expect(page.getByText('Покупатель', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Показать еще' })).toBeVisible()
    await page.getByRole('button', { name: 'Показать еще' }).click()
    await expect(page.getByText('Вторая страница')).toBeVisible()
    await expect(page.getByText('Опубликованный текст')).toHaveCount(1)
    await expect(page.getByRole('button', { name: 'Показать еще' })).toHaveCount(0)
    expect(reviewCursors).toContain(reviewCursor)
    expect(reviewCursors.every(cursor => cursor === null || cursor === reviewCursor)).toBe(true)
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  })
}

test('без подключения источника ни страница, ни прямой BFF не обращаются к отзывам Core', async ({ page, request }) => {
  await stopStorefront()
  await startStorefront({ 'shop-a': privacy }, 'pilot', null)
  try {
    const readRequests: string[] = []
    page.on('request', candidate => {
      if (new URL(candidate.url()).pathname === reviewApiPath) readRequests.push(candidate.method())
    })
    const boot = page.waitForResponse(shopA + '/api/meta/sale-terms')
    await page.goto(shopA + '/product/sample')
    await boot
    await expect(page.getByRole('heading', { name: 'Учебный товар' })).toBeVisible()
    await expect(page.getByRole('button', { name: /Показать отзывы/ })).toHaveCount(0)
    const blocked = await request.get(shopA + reviewApiPath)
    expect(blocked.status()).toBe(404)
    expect(blocked.headers()['cache-control']).toBe('private, no-store')
    expect(await blocked.json()).toEqual({ error: 'reviews_unavailable' })
    const mutation = await request.post(shopA + reviewApiPath, { data: { body: 'Синтетика' } })
    expect(mutation.status()).toBe(405)
    expect(mutation.headers().allow).toBe('GET')
    expect(readRequests).toEqual([])
    expect(reviewCursors).toEqual([])
  } finally {
    await stopStorefront()
    await startStorefront({ 'shop-a': privacy })
  }
})

test('пустая страница и недоступный источник не показывают кнопку и сохраняют разные статусы', async ({ page, request }) => {
  const cases = [
    ['empty', 200, { reviews: [], pagination: { has_more: false } }],
    ['missing', 404, { error: 'reviews_not_found' }],
    ['error', 503, { error: 'upstream_failed' }],
  ] as const
  for (const [mode, status, expected] of cases) {
    reviewMode = mode
    const read = page.waitForResponse(shopA + reviewApiPath)
    await page.goto(shopA + '/product/sample?case=' + mode)
    expect((await read).status()).toBe(status)
    await expect(page.getByRole('button', { name: /Показать отзывы/ })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Отзывы' })).toHaveCount(0)
    const direct = await request.get(shopA + reviewApiPath)
    expect(direct.status()).toBe(status)
    expect(await direct.json()).toEqual(expected)
  }
})

test('отзыв допуска Core скрывает уже прочитанные отзывы и блокирует повтор до обращения к источнику', async ({ page, request }) => {
  await page.goto(shopA + '/product/sample')
  await page.getByRole('button', { name: /Показать отзывы/ }).click()
  await expect(page.getByText('Учебный отзыв')).toBeVisible()
  const count = reviewCursors.length
  coreCheckoutAllowed = false
  const restricted = page.waitForResponse(shopA + '/api/meta/sale-terms')
  await page.bringToFront()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  expect(await (await restricted).json()).toMatchObject({ legal: { checkoutAllowed: false } })
  await expect(page.getByText('Учебный отзыв')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Показать отзывы/ })).toHaveCount(0)
  expect((await request.get(shopA + reviewApiPath)).status()).toBe(403)
  expect(reviewCursors).toHaveLength(count)
})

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
  await setBuyerCookie(page, new URL(page.url()).origin, buyerToken)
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

test('после закрытия магазина подтверждённый покупатель входит только для прежних заказов', async ({ page, request }) => {
  const count = existingCalls.length
  await page.goto(shopB + `/orders/${orderId}`)
  await page.getByRole('link', { name: 'Войдите', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Вход для просмотра заказов' })).toBeVisible()
  await expect(page).toHaveURL(/#tab=orders$/)
  expect(page.url()).not.toContain(orderId)
  await expect(page.getByText('Регистрация', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Забыли пароль?' })).toHaveCount(0)

  const path = shopB + '/api/auth/order-login'
  const headers = { 'x-requested-with': 'storefront' }
  const credentials = { action: 'verify', email: 'unknown@example.test', otp_code: '2222' }
  expect((await request.post(path, { data: credentials })).status()).toBe(403)
  expect((await request.post(path, { headers, data: { ...credentials, order_id: orderId } })).status()).toBe(400)
  const denied = await request.post(path, { headers, data: credentials })
  expect(denied.status()).toBe(401)
  expect(await denied.json()).toEqual({ error: 'order_login_rejected' })

  await page.locator('input[type=email]').pressSequentially('buyer@example.test')
  const sendCode = page.getByRole('button', { name: 'Отправить код' })
  await expect(sendCode).toBeEnabled()
  await sendCode.click()
  await expect(page.getByText('Если для этого аккаунта доступен вход, код придёт на почту.')).toBeVisible()
  await expect(page.getByText(/Повторная отправка через/)).toBeVisible()
  await page.getByPlaceholder('0000').fill('2222')
  await page.getByRole('button', { name: 'Подтвердить', exact: true }).click()
  await expect(page.getByRole('link', { name: '#' + orderId })).toBeVisible()
  const visited = existingCalls.slice(count)
  expect(visited).toContain('POST /internal/v1/storefront/login-code')
  expect(visited).toContain('POST /internal/v1/storefront/login')
  expect(visited).toContain('GET /api/v1/account/orders')
  expect(visited.some(call => call.startsWith('POST /api/v1/auth/'))).toBe(false)
})

test('отзыв допуска в Core убирает открытый checkout и закрывает POST до передачи данных', async ({ page, request }) => {
  const waitForPolicy = () => page.waitForResponse(shopA + '/api/meta/sale-terms')
  const initialPolicy = waitForPolicy()
  await page.goto(shopA + '/checkout')
  expect(await (await initialPolicy).json()).toMatchObject({ legal: { checkoutAllowed: true } })
  await expect(page.locator('#checkout-email')).toBeVisible()
  await page.locator('#checkout-email').fill('synthetic@example.test')
  coreCheckoutAllowed = false
  const restrictedPolicy = waitForPolicy()
  await page.bringToFront()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  expect(await (await restrictedPolicy).json()).toMatchObject({ legal: { checkoutAllowed: false } })
  await expect(page.locator('#checkout-email')).toHaveCount(0)
  const count = existingCalls.length
  for (const path of ['/api/orders', '/api/agent-checkout/quotes/synthetic/confirm',
    '/api/auth/otp/send', '/api/auth/password']) {
    const response = await request.post(shopA + path, {
      data: { action: 'register', email: 'synthetic@example.test', password: 'synthetic-password' },
    })
    expect(response.status()).toBe(403)
    expect(await response.text()).not.toContain('synthetic@example.test')
  }
  expect(existingCalls.slice(count).filter(call => call.startsWith('POST'))).toEqual([])

  confirmedQuote = true
  await setBuyerCookie(page, new URL(page.url()).origin, buyerToken)
  await page.goto(shopA + '/agent-checkout/quotes/synthetic')
  await expect(page.getByText('Покупка подтверждена.')).toBeVisible()
  await expect(page.getByText('Новые заказы по поручению сейчас недоступны.')).toBeVisible()
  await expect(page.getByText(/Агент может продолжить|Ожидаем, когда агент/)).toHaveCount(0)

  priorAgentPurchase = true
  await page.getByRole('button', { name: 'Обновить статус' }).click()
  await expect(page.getByText('Оплата подтверждена', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Открыть заказ' })).toHaveAttribute('href', '/orders/' + orderId)
  expect(existingCalls.slice(count).filter(call => call.startsWith('POST'))).toEqual([])
})

test('после потери ответа и отзыва Core открывается прежний заказ, корзина из второй вкладки сохранена', async ({ page, request, context }) => {
  loseOrderResponse = true
  await page.goto(shopA + '/checkout')
  await page.locator('#checkout-name').fill('Учебный покупатель')
  await page.locator('#checkout-email').fill('synthetic@example.test')
  await page.getByRole('checkbox', { name: /Принимаю оферту/ }).check()
  const count = existingCalls.length
  await page.getByRole('button', { name: 'Создать заказ', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Проверить отправленный заказ' })).toBeVisible()
  expect(committed?.id).toBeTruthy()
  const secondTab = await context.newPage()
  await secondTab.goto(shopA + '/cart')
  const quantity = secondTab.getByRole('spinbutton', { name: /Количество/ })
  await expect(quantity).toHaveValue('1')
  const updated = secondTab.waitForResponse(response => response.request().method() === 'PATCH' &&
    response.url().endsWith('/api/cart/items/sample-offer'))
  await quantity.fill('2')
  expect((await updated).status()).toBe(200)
  expect(cartQuantity).toBe(2)
  coreCheckoutAllowed = false
  await page.reload()
  await expect(page.locator('#checkout-email')).toHaveCount(0)
  const key = committed!.id
  for (const origin of [shopA, shopB]) {
    expect((await request.get(origin + '/api/orders/checkout/result', { headers: { 'idempotency-key': key } })).status()).toBe(404)
  }
  await page.getByRole('button', { name: 'Проверить заказ' }).click()
  await expect(page.getByRole('heading', { name: 'Заказ уже создан' })).toBeVisible()
  await expect(page.getByRole('status')).toContainText('Корзина сохранена.')
  await expect(page.getByRole('button', { name: 'Создать заказ', exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Вернуться в корзину' })).toHaveCount(0)
  expect(await page.evaluate(() => sessionStorage.getItem('storefront:pending-checkout'))).toBe(key)
  await page.getByRole('button', { name: 'Открыть заказ' }).click()
  await expect(page).toHaveURL(shopA + `/checkout/return?order_id=${key}`)
  await expect(page.getByText('Ожидает оплаты', { exact: true })).toBeVisible()
  expect(resultReads).toEqual([{ key, payload: false }])
  expect(existingCalls.slice(count).filter(call => call === 'POST /api/v1/orders')).toHaveLength(1)
  expect(existingCalls.slice(count)).not.toContain('DELETE /api/v1/cart')
  expect(cartQuantity).toBe(2)
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('storefront:pending-checkout'))).toBeNull()
})

test('старая гостевая ссылка не вызывает Core и удаляется из адреса в required', async ({ page }) => {
  const count = existingCalls.length
  await page.goto(shopA + `/guest-orders/${orderId}?token=synthetic-link`)
  await expect(page).toHaveURL(shopA + `/orders/${orderId}`)
  expect(existingCalls.slice(count).some(call => call.includes('/guest-orders/'))).toBe(false)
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
  expect(await page.evaluate(() => localStorage.getItem('sf_session_v1'))).toBeNull()
  expect(await page.evaluate(() => document.cookie)).not.toContain(buyerToken)
  expect((await page.context().cookies()).find(cookie => cookie.name === '__Host-sf_buyer'))
    .toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax' })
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
  await setBuyerCookie(page, new URL(page.url()).origin, buyerToken)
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
