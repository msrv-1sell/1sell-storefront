import { expect, test, type Page } from '@playwright/test'
import { createServer } from 'node:http'

const otherOrigin = 'http://localhost:3201'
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
let items: CartItem[]
let layoutResponse: unknown
let appearanceStatus: number
let orders: Record<string, unknown>[]
let paymentPosts: number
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
  if (path === '/api/v1/meta/sale-terms') return send(200, seller)
  if (path === '/api/v1/meta/address-config') return send(200, { enabled: false })
  if (path === '/api/v1/checkout/providers') return send(200, { payment: null, shipping: [] })
  if (path === '/api/v1/catalog/products') return send(200, { items: products })
  if (path === `/api/v1/catalog/products/${product.id}`) return send(200, product)
  if (path === '/api/v1/catalog/offers') return send(200, offers)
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
  items = []
  orders = []
  paymentPosts = 0
  layoutResponse = { version: 'published-layout', settings, layout: 'editorial' }
  appearanceStatus = 200
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== baseURL && url.origin !== otherOrigin) return route.abort()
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
    await expect(page.getByText('Цвет Синий')).toBeVisible()
    await assertWidth(page, width)
    await page.goto('/checkout')
    await page.getByLabel('Имя', { exact: true }).fill('Синтетический покупатель')
    await page.getByLabel('Email', { exact: true }).fill('buyer@example.test')
    await page.getByRole('radio', { name: 'Самовывоз' }).check()
    await page.getByRole('checkbox', { name: /Принимаю оферту/ }).check()
    await page.getByRole('button', { name: 'Создать заказ' }).click()
    await expect(page.getByText('К оплате 1250.50 RUB')).toBeVisible()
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
  await expect(other.getByRole('heading', { level: 1, name: 'Каталог' })).toBeVisible()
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
    await expect(page.getByRole('heading', { level: 2, name: legacyHeadline })).toBeVisible()
    await expect(page.locator('img[src*="invalid.example.test"], img[src="/bad.png"]')).toHaveCount(0)
    await expect(page.locator('[data-storefront-layout="standard"]')).toHaveCount(1)
  }
  appearanceStatus = 503
  const failed = page.waitForResponse(response => response.url().endsWith('/api/appearance'))
  await page.reload()
  expect((await failed).status()).toBe(503)
  await expect(page.getByRole('heading', { level: 1, name: 'Каталог' })).toBeVisible()
  await expect(page.getByRole('link', { name: product.title, exact: true })).toBeVisible()
})
