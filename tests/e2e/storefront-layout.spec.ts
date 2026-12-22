import { expect, test, type Locator, type Page } from '@playwright/test'
import { createServer } from 'node:http'

const otherOrigin = 'http://localhost:3201'
const invalidPrivacyOrigin = 'http://policy-invalid.test:3201'
const seller = {
  tenant_id: 'test-shop', version: 'terms-layout', document_url: 'https://docs.example.test/offer',
  sale_settings: {
    seller: { name: 'Тестовый магазин', inn: '0000000000', registrationNumber: '0000000000000',
      address: 'Условный адрес', email: 'shop@example.test' },
    documents: { offer: 'https://docs.example.test/offer', payment: 'https://docs.example.test/payment',
      delivery: 'https://docs.example.test/delivery', returns: 'https://docs.example.test/returns' },
    shipping: { delivery: null, pickup: 'Тестовая точка самовывоза' },
  },
}
const settings = {
  theme: 'soft', accent: '#9a3412', brand: 'Atelier Paper', headline: 'Вещи на каждый день',
  description: 'Предметы для дома и поездок.', logo_url: null, cover_url: '/media/layout-cover.png',
  navigation: [{ target: 'catalog', label: 'Коллекция' }],
  storefront_id: 'atelier-paper', storefront_version: '1.0.0',
}
const products = ['Городской рюкзак', 'Сумка через плечо', 'Кожаный кошелёк', 'Дорожный органайзер'].map((title, i) => ({
  id: `product-${i}`, title, primary_image_url: `/media/product-${i}.png`,
  min_price: { amount: 1250.5 + i * 120, currency: 'RUB' },
}))
const product = products[0]
const makeOffer = (id: string, color: string) => ({
  id, sku: id, product_id: product.id, available_quantity: 4, in_stock: true,
  attributes: { color }, price: { offer_id: id, price_type: 'regular', amount: 1250.5, currency: 'RUB' },
})
const offers = [makeOffer('sand-offer', 'Песочный'), makeOffer('blue-offer', 'Синий')]
type CartItem = { offer_id: string; qty: number; price: number }
let productDetail: unknown
let productOffers: unknown
let items: CartItem[]
let layoutResponse: unknown
let appearanceStatus: number
let orders: Record<string, unknown>[]
let paymentPosts: number
let invalidOrders: unknown
let assistantEnabled: boolean
let assistantReply: { status: number; body: unknown }
let assistantPosts: number
let termsVersion: string
const privateBilling = { assistant_budget: { remaining: '12345' }, ai_pack_offers: [{ amount_kopecks: '29000' }] }
const core = createServer(async (req, res) => {
  const send = (status: number, body: unknown) =>
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  const path = new URL(req.url ?? '/', 'http://core.test').pathname
  const body = async () => {
    let chunks = ''
    for await (const chunk of req) chunks += chunk
    return JSON.parse(chunks)
  }
  if (path === '/api/v1/meta/appearance') {
    return req.headers.host === 'localhost'
      ? send(200, { version: null, settings: null, layout: 'standard' })
      : send(appearanceStatus, layoutResponse)
  }
  if (path === '/api/v1/assistant/search') {
    if (req.method === 'POST') {
      assistantPosts++
      return send(assistantReply.status, assistantReply.body)
    }
    const enabled = req.headers.host !== 'localhost' && assistantEnabled
    return send(200, { enabled, ...privateBilling })
  }
  if (path === '/api/v1/meta/sale-terms') {
    if (req.headers.host === 'localhost' || req.headers.host === 'policy-invalid.test') {
      const tenant_id = req.headers.host === 'localhost' ? 'other-shop' : 'invalid-shop'
      return send(200, { tenant_id, version: null, document_url: null })
    }
    return send(200, { ...seller, version: termsVersion })
  }
  if (path === '/api/v1/meta/auth-config') return send(200, { auth_mode: 'both', oauth_providers: [] })
  if (path === '/api/v1/auth/signup' && req.method === 'POST') return send(202, { status: 'accepted' })
  if (path === '/api/v1/auth/login' && req.method === 'POST') return send(401, { message: 'Синтетический отказ' })
  if (path === '/api/v1/meta/address-config') return send(200, { enabled: false })
  if (path === '/api/v1/agent-checkout/quotes/synthetic-quote' && req.method === 'GET') {
    return send(200, {
      tenant_id: seller.tenant_id, status: 'pending', items: [],
      subtotal: '1250.50', discount: '0.00', delivery: '0.00', fees: '0.00', total: '1250.50', currency: 'RUB',
      expires_at: new Date(Date.now() + 300_000).toISOString(),
    })
  }
  if (path === '/api/v1/checkout/providers') return send(200, { payment: null, shipping: [] })
  if (path === '/api/v1/catalog/products') return send(200, { items: products })
  if (path === `/api/v1/catalog/products/${product.id}`) return send(200, productDetail)
  if (path === '/api/v1/catalog/offers') return send(200, productOffers)
  if (path === '/api/v1/catalog/categories') return send(200, [])
  if (path === '/api/v1/catalog/facets') return send(200, {
    facets: { color: [{ value_slug: 'blue', value_label_ru: 'Синий', count: 1 }] },
  })
  if (path === '/api/v1/cart' || path === '/api/v1/cart/items') {
    res.setHeader('ETag', 'W/"1"')
    if (req.method === 'POST') {
      const item = await body()
      if (!offers.some(offer => offer.id === item.offer_id)) return send(422, {})
      items = [{ ...item, price: 1250.5, title: product.title, variant_label: 'Цвет Синий' }]
    } else if (req.method === 'DELETE') {
      if (req.headers['if-match'] !== 'W/"1"') return send(409, {})
      items = []
      res.writeHead(204).end()
      return
    }
    return send(req.method === 'POST' ? 201 : 200, { id: 'layout-cart', items, total: items.length * 1250.5 })
  }
  if (path === '/api/v1/orders' && req.method === 'GET' && invalidOrders) return send(422, invalidOrders)
  if (path === '/api/v1/orders' && req.method === 'POST') {
    const order = await body()
    orders.push(order)
    const session = req.headers['x-guest-order-session']
    if (typeof session !== 'string') return send(400, {})
    res.setHeader('X-Guest-Order-Session', session)
    return send(201, { id: order.id, status: 'new', total: 1250.5 })
  }
  const payment = /^\/api\/v1\/orders\/([^/]+)\/checkout\/payment$/.exec(path)
  if (payment) {
    if (req.method === 'POST') paymentPosts++
    return send(200, {
      order_id: payment[1], amount: '1250.50', currency: 'RUB', payment_status: 'not_started',
      reservation_state: 'held', next_action: null,
    })
  }
  return send(404, {})
})

test.beforeAll(async () => new Promise<void>((resolve, reject) => {
  core.once('error', reject)
  core.listen(3202, '127.0.0.1', resolve)
}))
test.afterAll(async () => new Promise<void>(resolve => core.close(() => resolve())))

test.beforeEach(async ({ context, baseURL }) => {
  productDetail = product
  productOffers = offers
  items = []
  orders = []
  paymentPosts = 0
  invalidOrders = undefined
  assistantEnabled = false
  assistantReply = { status: 200, body: { shopping: true, items: [] } }
  assistantPosts = 0
  termsVersion = seller.version
  layoutResponse = { version: 'published-layout', settings, layout: 'editorial' }
  appearanceStatus = 200
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== baseURL && url.origin !== otherOrigin && url.origin !== invalidPrivacyOrigin) return route.abort()
    if (!url.pathname.startsWith('/media/')) return route.continue()
    return route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="660" viewBox="0 0 900 660"><rect width="900" height="660" fill="#dfc7aa"/><circle cx="640" cy="210" r="151" fill="#efddc0"/><path d="M0 550 Q190 220 450 472 T900 380 V660 H0 Z" fill="#a86747"/><path d="M290 410 Q230 360 295 220 H440 Q510 360 450 410Z" fill="#6d7565"/></svg>',
    })
  })
})

async function assertWidth(page: Page, width: number) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
}

async function assertDisabledContrast(button: Locator) {
  await expect(button).toBeDisabled()
  await button.hover()
  await expect(button).toHaveCSS('opacity', '1')
  await expect(button).toHaveCSS('filter', 'none')
  const contrast = () => button.evaluate(node => {
    function luminance(rgb: string) {
      const channels = rgb.match(/\d+/g)!.slice(0, 3).map(value => Number(value) / 255)
      const [red, green, blue] = channels.map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
      return .2126 * red + .7152 * green + .0722 * blue
    }
    const style = getComputedStyle(node)
    const levels = [luminance(style.color), luminance(style.backgroundColor)]
    return (Math.max(...levels) + .05) / (Math.min(...levels) + .05)
  })
  await expect.poll(contrast).toBeGreaterThanOrEqual(4.5)
}

for (const width of [390, 1440]) {
  test(`editorial сохраняет каталог и покупку на ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1, name: settings.headline })).toBeVisible()
    await expect.poll(() => page.locator('.editorial-hero-media img').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
    const browse = page.getByRole('link', { name: 'Смотреть каталог' })
    await expect(browse).toHaveAttribute('href', '#catalog')
    await assertWidth(page, width)
    await page.screenshot({ fullPage: true, path: info.outputPath(`editorial-home-${width}.png`) })
    await page.getByRole('combobox').filter({ has: page.getByRole('option', { name: 'На странице: 24' }) }).selectOption('24')
    await expect.poll(() => new URL(page.url()).searchParams.get('pageSize')).toBe('24')
    await browse.press('Enter')
    await expect.poll(() => [new URL(page.url()).searchParams.get('pageSize'), new URL(page.url()).hash]).toEqual(['24', '#catalog'])

    await page.goto('/catalog')
    const card = page.getByRole('link', { name: product.title, exact: true })
    await expect(card).toBeVisible()
    await expect(page.locator('.editorial-filters summary')).toContainText('Фильтры и категории')
    await page.locator('.editorial-filters summary').press('Enter')
    await expect(page.getByRole('checkbox', { name: /Синий/ })).toBeVisible()
    await page.locator('.editorial-filters summary').press('Enter')
    await assertWidth(page, width)
    const grid = await page.locator('.catalog-products').evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length)
    expect(grid).toBe(width === 390 ? 1 : 4)
    if (width === 1440) {
      await page.getByRole('button', { name: 'RU', exact: true }).click()
      await expect(page.locator('html')).toHaveAttribute('lang', 'en')
      await expect(page.getByRole('heading', { name: 'Catalog', exact: true })).toBeVisible()
      await expect(page.getByLabel('Sort by:')).toBeVisible()
      await expect(page.locator('.editorial-filters summary')).toHaveText('Filters and categories')
      await expect(page.getByRole('button', { name: /^Add to cart/ }).first()).toBeVisible()
    }
    await page.screenshot({ fullPage: true, path: info.outputPath(`editorial-catalog-${width}.png`) })

    await card.focus()
    await expect(card).toBeFocused()
    await card.press('Enter')
    await expect(page).toHaveURL(new RegExp(`/product/${product.id}$`))
    const variant = page.getByRole('button', { name: /Синий/ })
    await variant.press('Enter')
    await expect(variant).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: /^(В корзину|Add to cart)$/ }).click()
    await expect.poll(() => items).toMatchObject([{ offer_id: 'blue-offer', qty: 1 }])

    await page.goto('/cart')
    await expect(page.locator('html')).toHaveAttribute('lang', width === 1440 ? 'en' : 'ru')
    await expect(page.getByText('Цвет Синий')).toBeVisible()
    await assertWidth(page, width)
    await page.goto('/checkout')
    await expect(page.locator('html')).toHaveAttribute('lang', width === 1440 ? 'en' : 'ru')
    await page.getByLabel('Имя', { exact: true }).fill('Синтетический покупатель')
    await page.getByLabel('Email', { exact: true }).fill('buyer@example.test')
    await page.getByRole('radio', { name: 'Самовывоз' }).check()
    await page.getByRole('checkbox', { name: /Принимаю оферту/ }).check()
    const paymentCheck = page.waitForResponse(response => response.request().method() === 'GET' &&
      new URL(response.url()).pathname.endsWith('/checkout/payment'))
    await page.getByRole('button', { name: 'Создать заказ' }).click()
    const payment = await paymentCheck
    expect(payment.status()).toBe(200)
    expect(await payment.json()).toMatchObject({ payment_status: 'not_started', reservation_state: 'held' })
    const language = width === 1440 ? 'en' : 'ru'
    await expect(page.locator('html')).toHaveAttribute('lang', language)
    const amountDue = language === 'en' ? 'Amount due 1250.50 RUB' : 'К оплате 1250.50 RUB'
    await expect(page.getByText(amountDue, { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: language === 'en' ? 'Proceed to payment' : 'Перейти к оплате' })).toBeEnabled()
    expect(orders).toHaveLength(1)
    expect(orders[0]).toMatchObject({ fulfillment_method: 'pickup', items: [{ offer_id: 'blue-offer', qty: 1 }] })
    expect(paymentPosts).toBe(0)
  })
}

test('standard остаётся доступен при откате, старом ответе, неизвестном layout и сбое', async ({ context, page }) => {
  await page.goto('/')
  await expect(page.locator('[data-storefront-layout="editorial"]')).toHaveCount(1)
  const other = await context.newPage()
  const otherAppearance = other.waitForResponse(response => response.url().endsWith('/api/appearance'))
  await other.goto(otherOrigin)
  expect(await (await otherAppearance).json()).toMatchObject({ settings: null, layout: 'standard' })
  await expect(other.locator('[data-storefront-layout="standard"]')).toHaveCount(1)
  await expect(other.getByRole('heading', { level: 1, name: 'Найдите своё.' })).toBeVisible()
  await expect(other.getByText(settings.headline)).toHaveCount(0)

  const legacyHeadline = '<img src="https://invalid.example.test/injected.png" onerror="alert(1)">'
  for (const layout of [undefined, 'unknown-layout', 'standard']) {
    layoutResponse = { version: 'legacy', layout, settings: {
      ...settings, headline: legacyHeadline, logo_url: '//invalid.example.test/logo.png', cover_url: '/media/../bad.png',
      html: '<script>launch()</script>', storefront_id: undefined, storefront_version: undefined,
    } }
    const refreshed = page.waitForResponse(response => response.url().endsWith('/api/appearance'))
    await page.reload()
    expect((await (await refreshed).json()).settings).not.toHaveProperty('html')
    await expect(page.getByRole('heading', { level: 1, name: legacyHeadline })).toBeVisible()
    await expect(page.locator('img[src*="invalid.example.test"], img[src="/bad.png"]')).toHaveCount(0)
    await expect(page.locator('[data-storefront-layout="standard"]')).toHaveCount(1)
  }
  appearanceStatus = 503
  const failed = page.waitForResponse(response => response.url().endsWith('/api/appearance'))
  await page.reload()
  expect((await failed).status()).toBe(503)
  await expect(page.getByRole('heading', { level: 1, name: 'Найдите своё.' })).toBeVisible()
  await expect(page.getByRole('link', { name: product.title, exact: true })).toBeVisible()
})

test('основная витрина загружает слои, учитывает отключение анимации и оставляет каталог доступным', async ({ page }) => {
  layoutResponse = { version: null, settings: null, layout: 'standard' }
  await page.setViewportSize({ width: 1440, height: 850 })
  await page.goto('/')
  const backdrop = page.locator('.home-hero-backdrop')
  const sculpture = page.locator('.home-hero-sculpture')
  for (const layer of [backdrop, sculpture]) {
    await expect.poll(() => layer.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  }
  await expect(page.getByRole('heading', { level: 1, name: 'Найдите своё.' })).toBeVisible()
  await expect(page.getByRole('link', { name: product.title, exact: true })).toBeVisible()
  await assertWidth(page, 1440)
  const grid = await page.locator('.home-catalog .catalog-products').boundingBox()
  const language = await page.getByRole('button', { name: 'RU', exact: true }).boundingBox()
  expect(language!.x).toBeGreaterThanOrEqual(grid!.x + grid!.width)

  const position = (layer: Locator) => layer.evaluate(node => new DOMMatrix(getComputedStyle(node).transform).m42)
  await page.evaluate(() => window.scrollTo(0, 360))
  await expect.poll(() => position(backdrop)).toBeGreaterThan(0)
  await expect.poll(() => position(sculpture)).toBeLessThan(0)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect.poll(() => sculpture.evaluate(node => getComputedStyle(node).transform)).toBe('none')

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 850 })
    await assertWidth(page, width)
    const image = page.locator('.home-catalog .catalog-product-media img').first()
    await expect.poll(() => image.evaluate(node => {
      const bounds = node.getBoundingClientRect()
      const frame = node.closest('.catalog-product-media')!.getBoundingClientRect()
      return bounds.width <= frame.width && bounds.height <= frame.height
    })).toBe(true)
  }
  await page.getByRole('link', { name: 'Смотреть каталог' }).press('Enter')
  await expect.poll(() => new URL(page.url()).hash).toBe('#catalog')
  const filters = page.locator('.home-catalog summary')
  await filters.press('Enter')
  await expect(page.getByRole('checkbox', { name: /Синий/ })).toBeVisible()
  await assertWidth(page, 320)

  await page.getByRole('button', { name: 'RU', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Find your thing.' })).toBeVisible()
  const search = page.getByRole('textbox', { name: 'Search the store' })
  await search.fill('рюкзак')
  const results = page.waitForRequest(request => {
    const url = new URL(request.url())
    return url.pathname === '/api/catalog/products' && url.searchParams.get('q') === 'рюкзак'
  })
  await search.press('Enter')
  await results
  await expect(page.getByRole('heading', { level: 1, name: 'Catalog' })).toBeVisible()
  await expect(sculpture).toHaveCount(0)
})

test('основная витрина показывает собственную обложку магазина', async ({ page }) => {
  layoutResponse = { version: 'custom-cover', settings, layout: 'standard' }
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: settings.headline })).toBeVisible()
  await expect(page.getByText(settings.description)).toBeVisible()
  await expect.poll(() => page.locator('.home-hero-cover').evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  await expect(page.locator('.home-hero-sculpture')).toHaveCount(0)
})

test('после исчерпания ИИ каталог, выбранный SKU и гостевой заказ доступны на 390 px', async ({ page, context }, info) => {
  assistantEnabled = true
  assistantReply = { status: 429, body: { error: { code: 'ai_token_limit_reached', details: privateBilling } } }
  await page.setViewportSize({ width: 390, height: 900 })
  await page.goto('/catalog')
  const assistant = page.getByRole('region', { name: 'Помощник по подбору товаров' })
  const query = assistant.getByRole('textbox', { name: 'Что ищете?' })
  const submit = assistant.getByRole('button', { name: 'Подобрать товары' })
  await query.fill('Синий рюкзак')
  const rejected = page.waitForResponse(response => response.url().endsWith('/api/assistant') && response.request().method() === 'POST')
  await submit.click()
  const response = await rejected
  expect(response.status()).toBe(429)
  expect(await response.json()).toEqual({ error: { code: 'ai_token_limit_reached' } })
  await expect(assistant).toContainText('Лимит ИИ-помощника исчерпан')
  await expect(assistant).not.toContainText(/токен|купить|пакет|12345|29000/i)
  await assertDisabledContrast(submit)
  await expect(query).toBeDisabled()
  await assertWidth(page, 390)
  await page.screenshot({ fullPage: true, path: info.outputPath('assistant-exhausted-390.png') })
  await assistant.getByRole('link', { name: 'Перейти к товарам каталога' }).press('Enter')
  await expect(page).toHaveURL(/#catalog-results$/)
  await expect(page.locator('#catalog-results')).toBeFocused()
  await page.getByRole('link', { name: product.title, exact: true }).click()
  await page.getByRole('button', { name: /Синий/ }).click()
  await page.getByRole('button', { name: 'В корзину', exact: true }).click()
  await expect.poll(() => items).toMatchObject([{ offer_id: 'blue-offer', qty: 1 }])
  await page.goto('/checkout')
  await page.getByLabel('Имя', { exact: true }).fill('Синтетический покупатель')
  await page.getByLabel('Email', { exact: true }).fill('buyer@example.test')
  await page.getByRole('radio', { name: 'Самовывоз' }).check()
  await page.getByRole('checkbox', { name: /Принимаю оферту/ }).check()
  await page.getByRole('button', { name: 'Создать заказ' }).click()
  await expect(page.getByText('К оплате 1250.50 RUB')).toBeVisible()
  expect(orders).toHaveLength(1)
  expect(orders[0]).toMatchObject({ items: [{ offer_id: 'blue-offer', qty: 1 }] })
  expect(paymentPosts).toBe(0)
  expect(assistantPosts).toBe(1)

  const other = await context.newPage()
  const assistantStatus = other.waitForResponse(reply => reply.url().endsWith('/api/assistant'))
  await other.goto(otherOrigin)
  expect(await (await assistantStatus).json()).toEqual({ enabled: false })
  await expect(other.getByRole('region', { name: 'Помощник по подбору товаров' })).toHaveCount(0)
  await expect(other.getByRole('link', { name: product.title, exact: true })).toBeVisible()
})

test('текст отключённой кнопки после 429 различим на 1440 px', async ({ page }, info) => {
  assistantEnabled = true
  assistantReply = { status: 429, body: { error: { code: 'ai_token_limit_reached' } } }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/catalog')
  const assistant = page.getByRole('region', { name: 'Помощник по подбору товаров' })
  await assistant.getByRole('textbox').fill('Синий рюкзак')
  const submit = assistant.getByRole('button', { name: 'Подобрать товары' })
  await submit.click()
  await expect(assistant).toContainText('Лимит ИИ-помощника исчерпан')
  await assertDisabledContrast(submit)
  await expect(assistant.getByRole('link', { name: 'Перейти к товарам каталога' })).toBeVisible()
  await page.screenshot({ fullPage: true, path: info.outputPath('assistant-exhausted-1440.png') })
})

test('временные отказы ИИ допускают ручной повтор, а отключение оставляет каталог', async ({ page }) => {
  assistantEnabled = true
  await page.goto('/catalog')
  const assistant = page.getByRole('region', { name: 'Помощник по подбору товаров' })
  const query = assistant.getByRole('textbox', { name: 'Что ищете?' })
  const submit = assistant.getByRole('button', { name: 'Подобрать товары' })
  await query.fill('Синий рюкзак')
  for (const [status, code, message] of [
    [429, 'rate_limited', 'Слишком много запросов'],
    [502, 'assistant_model_unavailable', 'Помощник временно недоступен'],
  ] as const) {
    assistantReply = { status, body: { error: { code, details: privateBilling } } }
    await submit.click()
    await expect(assistant).toContainText(message)
    await expect(submit).toBeEnabled()
    await expect(query).toHaveValue('Синий рюкзак')
    await expect(assistant.getByRole('link', { name: 'Перейти к товарам каталога' })).toBeVisible()
  }
  assistantReply = { status: 200, body: { shopping: true, items: [
    { product_id: product.id, offer_id: 'blue-offer', title: product.title, amount_kopecks: 125050, available_quantity: 4 },
  ] } }
  await submit.click()
  await expect(assistant.getByRole('link', { name: product.title })).toHaveAttribute('href', '/product/product-0?offer=blue-offer')
  assistantReply = { status: 403, body: { error: { code: 'ai_budget_unavailable', details: privateBilling } } }
  await submit.click()
  await expect(assistant).toContainText('Помощник недоступен')
  await expect(submit).toBeDisabled()
  await expect(assistant.getByRole('link', { name: product.title })).toHaveCount(0)
  await expect(page.locator('#catalog-results').getByRole('link', { name: product.title, exact: true })).toBeVisible()
  expect(assistantPosts).toBe(4)
})

for (const width of [390, 1440]) {
  test(`опубликованная галерея, характеристики и SKU на ${width}px`, async ({ page }, info) => {
    const coverAlt = 'Городской рюкзак спереди'
    const addedAlt = 'Внутренние отделения рюкзака с отделением для документов, карманом на молнии и держателем для ключей. ' + 'водонепроницаемость'.repeat(8)
    const blueAlt = 'Рюкзак синего цвета сбоку'
    const privateText = 'Синтетический закрытый черновик'
    productDetail = { ...product,
      gallery: [
        { kind: 'image', url: product.primary_image_url, alt: coverAlt },
        { kind: 'image', url: '/media/added.webp', alt: addedAlt, instruction: privateText },
      ],
      description_html: '<p>Опубликованное <strong>описание рюкзака</strong>.</p><iframe src="/private-fixture"></iframe>',
      specifications: { Материал: 'Лён', Объём: '18 л' }, draft_id: privateText,
    }
    productOffers = [offers[0], { ...offers[1], attributes: { ...offers[1].attributes, Объём: '18 л' },
      gallery: [{ kind: 'image', url: '/media/blue.webp', alt: blueAlt }],
      specifications: { color: 'Синий', size: 'M', 'Цвет фурнитуры': 'Никель' }, instruction: privateText },
    { ...makeOffer('legacy-offer', 'Чёрный'), images: ['/media/legacy-variant.webp'] }]

    await page.setViewportSize({ width, height: 900 })
    await page.goto('/catalog')
    await page.getByRole('link', { name: product.title, exact: true }).click()
    const image = (name: string) => page.getByRole('img', { name, exact: true })
    const cover = image(coverAlt)
    await expect(cover).toBeVisible()
    await cover.evaluate((node: HTMLImageElement) => node.decode())
    await expect(page.locator('.gallery-caption')).toHaveText(coverAlt)
    await expect(page.locator('.gallery-caption')).toHaveAttribute('aria-hidden', 'true')
    await expect(page.getByRole('heading', { name: 'Описание', exact: true })).toBeVisible()
    await expect(page.locator('strong').filter({ hasText: 'описание рюкзака' })).toBeVisible()
    const attributes = page.getByRole('region', { name: 'Характеристики товара' })
    await expect(attributes).toContainText('Лён')
    await expect(attributes).toContainText('18 л')
    await expect(page.locator('iframe[src="/private-fixture"]')).toHaveCount(0)
    await expect(page.locator('body')).not.toContainText(privateText)
    await assertWidth(page, width)
    await page.screenshot({ fullPage: true, path: info.outputPath(`published-product-${width}.png`) })

    await page.getByRole('button', { name: /Внутренние отделения рюкзака/ }).press('Enter')
    const added = image(addedAlt)
    await expect(added).toBeVisible()
    await added.evaluate((node: HTMLImageElement) => node.decode())
    const caption = page.locator('.gallery-caption')
    await expect(caption).toHaveText(addedAlt)
    await expect(caption).toBeVisible()
    const fits = await caption.evaluate(node => {
      const range = document.createRange()
      range.selectNodeContents(node)
      return { overflow: node.scrollWidth > node.clientWidth, lines: range.getClientRects().length }
    })
    expect(fits.overflow).toBe(false)
    expect(fits.lines).toBeGreaterThan(1)
    await assertWidth(page, width)
    await page.screenshot({ fullPage: true, path: info.outputPath(`published-caption-${width}.png`) })
    await added.click()
    await expect(page.getByAltText(addedAlt, { exact: true })).toHaveCount(2)
    await expect(added).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(page.getByAltText(addedAlt, { exact: true })).toHaveCount(1)

    await page.getByRole('button', { name: /Чёрный/ }).press('Enter')
    await expect(image(`${product.title} - изображение 1`)).toBeVisible()
    await expect(caption).toHaveCount(0)
    const blue = page.getByRole('button', { name: /Синий/ })
    await blue.press('Enter')
    await expect(blue).toHaveAttribute('aria-pressed', 'true')
    await expect(blue.getByText('Цвет', { exact: true })).toBeVisible()
    await expect(blue).toContainText('18 л')
    await expect(image(blueAlt)).toBeVisible()
    await expect(added).toHaveCount(0)
    await expect(caption).toHaveText(blueAlt)
    const variantSpecs = page.getByRole('region', { name: 'Характеристики варианта' })
    await expect(variantSpecs.getByText('Цвет', { exact: true })).toBeVisible()
    await expect(variantSpecs.getByText('Синий', { exact: true })).toBeVisible()
    await expect(variantSpecs.getByText('Color', { exact: true })).toHaveCount(0)
    await expect(variantSpecs).toContainText('Цвет фурнитуры')
    await expect(variantSpecs).toContainText('Никель')
    await expect(attributes).toContainText('Лён')
    await page.getByRole('button', { name: 'В корзину', exact: true }).click()
    await expect.poll(() => items).toMatchObject([{ offer_id: 'blue-offer', qty: 1 }])
    await page.goto('/cart')
    await expect(page.getByText('Цвет Синий')).toBeVisible()
  })
}

test('старое описание и изображения без alt остаются доступны', async ({ page }) => {
  productDetail = { ...product, description: 'Текст старого формата', gallery: [],
    images: ['/media/old-product.webp'], attributes: { Материал: 'Хлопок' } }
  productOffers = [{ ...offers[0], gallery: [{ kind: 'image', url: '/media/old-variant.webp', alt: null }] }]
  await page.goto(`/product/${product.id}`)
  await expect(page.getByText('Текст старого формата')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Характеристики товара' })).toContainText('Хлопок')
  await expect(page.getByRole('img', { name: `${product.title} - изображение 1`, exact: true })).toBeVisible()
  await expect(page.locator('.gallery-caption')).toHaveCount(0)
  await page.getByRole('button', { name: `${product.title} - миниатюра 2`, exact: true }).click()
  const legacyImage = page.getByRole('img', { name: `${product.title} - изображение 2`, exact: true })
  await expect(legacyImage).toHaveAttribute('src', /\/media\/old-product\.webp$/)
  await legacyImage.evaluate((node: HTMLImageElement) => node.decode())
  await expect(page.getByRole('button', { name: 'В корзину', exact: true })).toBeEnabled()
})

test('production BFF preserves the 422 code and field path without echoing input or telemetry context', async ({ request }) => {
  const marker = 'synthetic-private-fixture'
  const detail = [{ type: 'int_parsing', loc: ['query', 'limit'], msg: marker, input: marker, ctx: { token: marker } }]
  invalidOrders = { detail, error: { code: 'validation_error', message: marker, details: { errors: detail } } }
  const orders = await request.get('/api/orders?limit=invalid')
  expect(orders.status()).toBe(422)
  const response = await orders.json()
  expect(response).toMatchObject({ error: { code: 'validation_error' }, detail: [{ type: 'int_parsing', loc: ['query', 'limit'] }] })
  expect(JSON.stringify(response)).not.toContain(marker)

  const metric = await request.post('/api/metrics/webvitals', {
    data: { name: 'LCP', id: 'v5-1797148800000-1585766689417', label: 'web-vital', value: 120, input: marker, ctx: { token: marker } },
  })
  expect(metric.status()).toBe(202)
  expect(await metric.json()).toEqual({ status: 'accepted' })
})

const privacyLabel = 'Политика обработки персональных данных'
const privacyUrl = 'https://docs.example.test/privacy/layout'

async function assertBefore(first: Locator, secondSelector: string) {
  await expect(first).toBeVisible()
  await expect.poll(() => first.evaluate((node, selector) => {
    const second = document.querySelector(selector)
    return Boolean(second && (node.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING))
  }, secondSelector)).toBe(true)
}

for (const width of [390, 1440]) {
  test(`политика и оферта доступны до полей покупателя на ${width}px`, async ({ page }) => {
    assistantEnabled = true
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/checkout')
    const checkout = page.locator('.checkout')
    await assertBefore(checkout.getByRole('heading', { name: 'Продавец и условия продажи' }), 'input[placeholder="Email"]')
    const checkoutPrivacy = checkout.getByRole('link', { name: privacyLabel })
    await expect(checkoutPrivacy).toHaveAttribute('href', privacyUrl)
    await expect(checkoutPrivacy).toHaveAttribute('rel', 'noopener noreferrer')
    await assertBefore(checkoutPrivacy, 'input[placeholder="Email"]')
    await expect(checkout.getByText(/^Редакция политики privacy-layout-v{80}$/)).toBeVisible()
    await expect(checkout.getByText('Версия условий terms-layout')).toBeVisible()
    await expect(checkout.getByRole('checkbox', { name: /Принимаю оферту/ })).not.toBeChecked()
    await assertWidth(page, width)

    await page.goto('/account')
    const loginPrivacy = page.locator('#main').getByRole('link', { name: privacyLabel })
    await expect(loginPrivacy).toHaveAttribute('href', privacyUrl)
    await assertBefore(loginPrivacy, 'input[type="email"]')
    await page.getByRole('button', { name: 'Пароль', exact: true }).click()
    await page.getByRole('button', { name: 'Регистрация', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Зарегистрироваться', exact: true })).toBeVisible()
    await assertBefore(loginPrivacy, 'input[type="email"]')

    await page.goto('/catalog')
    const assistant = page.getByRole('region', { name: 'Помощник по подбору товаров' })
    await expect(assistant.getByRole('link', { name: privacyLabel })).toHaveAttribute('href', privacyUrl)
    await expect(assistant.getByRole('textbox', { name: 'Что ищете?' })).toHaveAccessibleDescription(/не вводите в запрос личные данные/i)
    await assertWidth(page, width)
    expect(assistantPosts).toBe(0)

    await page.goto('/agent-checkout/quotes/synthetic-quote')
    await expect(page.getByRole('link', { name: 'Войдите', exact: true })).toBeVisible()
    await expect(page.getByRole('contentinfo').getByRole('link', { name: privacyLabel })).toHaveAttribute('href', privacyUrl)
    expect(orders).toHaveLength(0)
  })
}

test('витрина не показывает политику другого магазина при отсутствии или ошибке конфигурации', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('contentinfo').getByRole('link', { name: privacyLabel })).toHaveAttribute('href', privacyUrl)

  for (const origin of [otherOrigin, invalidPrivacyOrigin]) {
    await page.goto(`${origin}/account`)
    await expect(page.getByRole('heading', { name: 'Вход в аккаунт' })).toBeVisible()
    await expect(page.locator('input[type="email"]')).toBeEditable()
    const data = await page.evaluate(async () => {
      const response = await fetch('/api/meta/sale-terms?tenant_id=test-shop', { headers: { 'x-tenant-id': 'test-shop' } })
      return response.json()
    })
    expect(data).toEqual({ required: false, terms: null })
    await expect(page.getByRole('link', { name: privacyLabel })).toHaveCount(0)
    await expect(page.locator(`[href="${privacyUrl}"]`)).toHaveCount(0)
  }
})

test('при переходе к агентскому расчёту и обновлении SSR действуют свежие условия', async ({ page }) => {
  const quotePath = '/agent-checkout/quotes/synthetic-quote'
  await page.goto('/catalog')
  await expect(page.getByRole('contentinfo').getByRole('link', { name: privacyLabel })).toBeVisible()
  const revision = 'r'.repeat(22)
  await page.context().addCookies([{ url: new URL(page.url()).origin.replace(/^http:/, 'https:'), name: '__Host-sf_buyer',
    value: 'synthetic-buyer-token~' + revision, httpOnly: true, secure: true, sameSite: 'Lax' }])
  await page.route('**/api/auth/session', route => route.fulfill({ json: { session: { email: 'buyer@example.test', revision } } }))
  await page.evaluate(() => { document.body.dataset.testNavigation = 'client' })

  const navigate = (path: string) => page.evaluate(value => {
    const app = window as Window & { next: { router: { push: (url: string) => Promise<boolean> } } }
    return app.next.router.push(value)
  }, path)
  const consent = page.getByRole('checkbox', { name: /Принимаю оферту/ })
  const confirm = page.getByRole('button', { name: /Подтвердить покупку на/ })
  termsVersion = 'agent-terms-current'
  await navigate(quotePath)
  await expect(page.locator('body')).toHaveAttribute('data-test-navigation', 'client')
  await expect(page.getByText('Версия условий agent-terms-current')).toBeVisible()
  await expect(page.getByText(/^Редакция политики privacy-layout-v{80}$/)).toBeVisible()
  await expect(confirm).toBeDisabled()
  await consent.check()
  await expect(confirm).toBeEnabled()

  termsVersion = 'agent-terms-updated'
  await navigate(quotePath + '?refresh=2')
  await expect(page.locator('body')).toHaveAttribute('data-test-navigation', 'client')
  await expect(page.getByText('Версия условий agent-terms-updated')).toBeVisible()
  await expect(page.getByText('Версия условий agent-terms-current')).toHaveCount(0)
  await expect(consent).not.toBeChecked()
  await expect(confirm).toBeDisabled()
})

for (const width of [320, 390, 1440]) {
  test(`RU/EN обновляет помощника, варианты, корзину и форму входа при ширине ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const switchTo = async (target: 'ru' | 'en') => {
      await page.getByRole('button', { name: target === 'en' ? 'RU' : 'EN', exact: true }).click()
      await expect(page.locator('html')).toHaveAttribute('lang', target)
    }

    await page.goto('/cart')
    await expect(page.getByRole('heading', { name: 'Корзина', exact: true })).toBeVisible()
    await expect(page.getByText('Корзина пуста', { exact: true })).toBeVisible()
    await switchTo('en')
    await expect(page.getByRole('heading', { name: 'Cart', exact: true })).toBeVisible()
    await expect(page.getByText('Your cart is empty', { exact: true })).toBeVisible()
    await assertWidth(page, width)
    await switchTo('ru')

    assistantEnabled = true
    assistantReply = { status: 200, body: { shopping: true, items: [{
      product_id: product.id, offer_id: 'blue-offer', title: product.title,
      size: '18 л', color: 'Синий', amount_kopecks: 125050, available_quantity: 4,
      ...privateBilling,
    }] } }
    productOffers = offers.map(offer => ({ ...offer, attributes: { ...offer.attributes, size: '18 л', material: 'Нейлон' } }))
    let statusReads = 0
    let releaseResponse!: () => void
    const pause = new Promise<void>(resolve => { releaseResponse = resolve })
    await page.route('**/api/assistant', async route => {
      if (route.request().method() === 'GET') {
        statusReads++
        return route.continue()
      }
      const response = await route.fetch()
      await pause
      await route.fulfill({ response })
    })
    await page.goto('/catalog')
    const assistant = page.getByRole('region', { name: /^(Помощник по подбору товаров|Shopping assistant)$/ })
    const query = assistant.getByRole('textbox')
    await expect(assistant.getByText(/Не вводите в запрос личные данные/)).toBeVisible()
    await expect(assistant.getByRole('link', { name: privacyLabel })).toHaveAttribute('href', privacyUrl)
    await query.fill('Рюкзак для поездки')
    try {
      await assistant.getByRole('button', { name: 'Подобрать товары' }).click()
      await expect(assistant.getByRole('button', { name: 'Подбираем…' })).toBeDisabled()
      await switchTo('en')
      await expect(assistant.getByRole('heading', { name: 'Shopping assistant' })).toBeVisible()
      await expect(assistant.getByText(/Keep personal details/)).toBeVisible()
      await expect(assistant.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', privacyUrl)
      await expect(assistant.getByRole('textbox', { name: 'What are you looking for?' })).toHaveValue('Рюкзак для поездки')
      await expect(assistant.getByRole('button', { name: 'Finding products…' })).toBeDisabled()
      await expect.poll(() => assistantPosts).toBe(1)
    } finally { releaseResponse() }
    const results = assistant.getByRole('list', { name: 'Suggested products' })
    await expect(results.getByRole('link', { name: product.title })).toBeVisible()
    await expect(results).toContainText('Color Синий')
    await expect(results).toContainText('Size 18 л')
    await expect(results).toContainText(/1\s250,50\s*₽/)
    await expect(results).not.toContainText(/12345|29000/)
    await switchTo('ru')
    await expect(assistant.getByRole('list', { name: 'Результаты подбора' })).toContainText('Цвет Синий')
    expect(assistantPosts).toBe(1)

    assistantReply = { status: 503, body: {} }
    await assistant.getByRole('button', { name: 'Подобрать товары' }).click()
    await expect(assistant).toContainText('Помощник временно недоступен')
    await switchTo('en')
    await expect(assistant).toContainText('The shopping assistant is temporarily unavailable.')
    await expect(assistant.getByRole('link', { name: 'Browse the catalog' })).toBeVisible()
    assistantReply = { status: 429, body: { error: { code: 'ai_token_limit_reached', details: privateBilling } } }
    await assistant.getByRole('button', { name: 'Find products' }).click()
    await expect(assistant).toContainText('The shopping assistant has reached its limit.')
    await expect(assistant.getByRole('button', { name: 'Find products' })).toBeDisabled()
    await expect(assistant).not.toContainText(/12345|29000|buy tokens/i)
    await assertWidth(page, width)
    expect(assistantPosts).toBe(3)
    expect(statusReads).toBe(1)

    await page.getByRole('link', { name: product.title, exact: true }).click()
    await expect(page.getByRole('heading', { name: product.title, exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Product variants' })).toBeVisible()
    const blue = page.getByRole('button', { name: /Color\s*Синий/ })
    await blue.click()
    await expect(blue).toHaveAttribute('aria-pressed', 'true')
    await expect(blue).toContainText(/Size\s*18 л/)
    await expect(blue).toContainText(/Material:\s*Нейлон/)
    await expect(blue).toContainText('RUB')
    await switchTo('ru')
    await expect(page.getByRole('button', { name: /Цвет\s*Синий/ })).toHaveAttribute('aria-pressed', 'true')
    await switchTo('en')
    await page.getByRole('button', { name: 'Add to cart', exact: true }).click()
    await expect.poll(() => items).toMatchObject([{ offer_id: 'blue-offer', qty: 1 }])
    await assertWidth(page, width)
    await page.locator('header').getByRole('link', { name: /^Cart/ }).click()
    await expect(page.getByRole('heading', { name: 'Cart', exact: true })).toBeVisible()
    await expect(page.getByRole('spinbutton', { name: `Quantity for ${product.title}, Цвет Синий` })).toHaveValue('1')
    await expect(page.getByText('Цвет Синий', { exact: true })).toBeVisible()
    await expect(page.getByText('1250.50 ₽').last()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Remove', exact: true })).toBeVisible()
    await expect(page.getByRole('textbox', { name: 'Promo code' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Proceed to checkout' })).toBeVisible()
    await switchTo('ru')
    await expect(page.getByRole('heading', { name: 'Корзина', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Удалить', exact: true })).toBeVisible()
    await assertWidth(page, width)

    await page.locator('header').getByRole('link', { name: 'Войти', exact: true }).click()
    const form = page.locator('#main')
    await expect(form.getByRole('heading', { name: 'Вход в аккаунт' })).toBeVisible()
    const email = 'buyer@example.test'
    await form.getByLabel('Email', { exact: true }).fill(email)
    await switchTo('en')
    await expect(form.getByRole('heading', { name: 'Sign in to your account' })).toBeVisible()
    await expect(form.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', privacyUrl)
    await expect(form.getByLabel('Email', { exact: true })).toHaveValue(email)
    await form.getByRole('button', { name: 'Password', exact: true }).click()
    await form.getByLabel('Password', { exact: true }).fill('synthetic-password')
    await form.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Could not sign in' })).toBeVisible()
    await form.getByRole('button', { name: 'Forgot your password?' }).click()
    await expect(form.getByRole('button', { name: 'Get a code' })).toBeVisible()
    await form.getByRole('button', { name: 'Cancel', exact: true }).click()
    await form.getByRole('button', { name: 'Code', exact: true }).click()
    await form.getByRole('button', { name: 'Send code', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: 'We sent a code to your email address.' })).toBeVisible()
    await form.getByLabel('Verification code').fill('0123')
    await switchTo('ru')
    await expect(form.getByLabel('Код подтверждения')).toHaveValue('0123')
    await form.getByRole('button', { name: 'Подтвердить', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Неверный или просроченный код' })).toBeVisible()
    await assertWidth(page, width)
    expect(orders).toHaveLength(0)
    expect(paymentPosts).toBe(0)
  })
}
