import { expect, test, type Page } from '@playwright/test'
import { createServer } from 'node:http'

const quotePath = '/api/checkout/shipping/quote'
const pointAddress = 'Москва, Тестовая улица, дом 1, корпус 3, строение 8, торговый центр «Синтетический», вход через центральный холл, второй этаж, пункт выдачи рядом с информационной стойкой'
const offer = { offer_id: 'fixture-offer', title: 'Синтетический рюкзак', qty: 1, price: 1250.5 }
const documents = { offer: 'https://docs.example.test/offer', payment: 'https://docs.example.test/payment',
  delivery: 'https://docs.example.test/delivery', returns: 'https://docs.example.test/returns' }
const policy = { tenant_id: 'test-shop', version: 'test-terms', document_url: documents.offer, sale_settings: {
  seller: { name: 'Тестовый магазин', inn: '0000000000', registrationNumber: '0000000000000',
    address: 'Условный адрес', email: 'shop@example.test' },
  documents, shipping: { delivery: { fee: '50.00', description: null }, pickup: 'Тестовая точка самовывоза' },
} }

type Submitted = { key: unknown; session: unknown; body: Record<string, unknown> }
let cart = [offer]
let quoteHttp = 200
let orderHttp = 201
let holdResponse: (() => void) | undefined
let delayed = false
let loseResponse = false
let providersAvailable = true
let submissions: Submitted[] = []
let quotes: { city_code: number; items: unknown }[] = []
let paid = 0

const core = createServer(async (req, res) => {
  const json = (status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  }
  async function body() {
    let chunks = ''
    for await (const chunk of req) chunks += chunk
    return JSON.parse(chunks)
  }
  if (req.headers.host !== '127.0.0.1') return json(404, {})
  if (req.url === '/api/v1/meta/sale-terms') return json(200, policy)
  if (req.url === '/api/v1/meta/address-config') return json(200, { enabled: false })
  if (req.url === '/api/v1/checkout/providers') {
    return providersAvailable ? json(200, { payment: 'yookassa-test', shipping: [{ id: 'cdek', cities: [
      { code: 44, name: 'Москва' }, { code: 137, name: 'Санкт-Петербург' },
    ] }] }) : json(404, {})
  }
  if (req.url === '/api/v1/cart') {
    res.setHeader('ETag', 'W/"1"')
    if (req.method === 'DELETE') {
      if (req.headers['if-match'] !== 'W/"1"') return json(409, {})
      cart = []
      res.writeHead(204).end()
      return
    }
    return json(200, { id: 'cart-test', total: cart.length * offer.price, items: cart })
  }
  if (req.url === '/api/v1/checkout/shipping/quote') {
    const input = await body()
    quotes.push(input)
    if (delayed) {
      delayed = false
      await new Promise<void>(resolve => { holdResponse = resolve })
    }
    if (quoteHttp !== 200) return json(quoteHttp, { info: 'not for the storefront' })
    return json(200, { provider: 'cdek', quote_id: `test-quote-${quotes.length}`,
      expires_at: new Date(Date.now() + 60_000).toISOString(), fee: '345.50', currency: 'RUB',
      min_days: 1, max_days: 2, points: [{ code: 'MSK1', address: pointAddress }],
    })
  }
  if (req.url === '/api/v1/orders' && req.method === 'POST') {
    const data = await body()
    submissions.push({ key: req.headers['idempotency-key'], session: req.headers['x-guest-order-session'], body: data })
    if (loseResponse) {
      loseResponse = false
      req.socket.destroy()
      return
    }
    if (orderHttp !== 201) return json(orderHttp, { detail: { code: 'shipping_quote_invalid' } })
    if (req.headers['x-guest-order-session']) res.setHeader('X-Guest-Order-Session', req.headers['x-guest-order-session'])
    return json(201, { id: data.id, status: 'new', total: 1596 })
  }
  const payment = /^\/api\/v1\/orders\/([^/]+)\/checkout\/payment$/.exec(req.url ?? '')
  if (payment) {
    if (req.method === 'POST') paid++
    return json(200, { order_id: payment[1], amount: '1596.00', currency: 'RUB', payment_status: 'not_started',
      reservation_state: 'held', next_action: null })
  }
  return json(404, {})
})

test.beforeAll(async () => new Promise<void>((resolve, reject) => {
  core.once('error', reject)
  core.listen(3202, '127.0.0.1', resolve)
}))
test.afterAll(async () => new Promise<void>(resolve => core.close(() => resolve())))

test.beforeEach(async ({ context, baseURL }) => {
  cart = [offer]
  quoteHttp = 200
  orderHttp = 201
  delayed = false
  holdResponse = undefined
  loseResponse = false
  providersAvailable = true
  submissions = []
  quotes = []
  paid = 0
  await context.route('**/*', route =>
    new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort())
})

async function checkout(page: Page) {
  await page.goto('/checkout')
  await expect(page.getByText(offer.title)).toBeVisible()
  await page.getByLabel('Имя', { exact: true }).fill('Синтетический покупатель')
  await page.getByLabel('Email', { exact: true }).fill('buyer@example.test')
  await page.getByRole('checkbox', { name: /Принимаю оферту/ }).check()
}

async function selectCarrier(page: Page) {
  await page.getByRole('radio', { name: /СДЭК в пункт выдачи/ }).check()
  await page.getByLabel('Город доставки').selectOption('44')
}

async function choosePoint(page: Page) {
  await page.getByRole('button', { name: 'Рассчитать доставку' }).click()
  await page.getByRole('combobox', { name: 'Пункт выдачи', exact: true }).selectOption('MSK1')
}

for (const width of [320, 390, 1200]) {
  test(`пункт выдачи и создание гостевого заказа при ширине ${width}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 })
    await checkout(page)
    await page.getByPlaceholder('Строка адреса').fill('Домашний адрес, не для СДЭК')
    await selectCarrier(page)
    await expect(page.getByPlaceholder('Строка адреса')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Создать заказ' })).toBeDisabled()
    await choosePoint(page)
    await expect(page.getByText(/Доставка СДЭК 345,50\s*₽/)).toBeVisible()
    await expect(page.getByText('Срок доставки — 1–2 дня')).toBeVisible()
    await expect(page.locator('.checkout-cart-summary')).toContainText(/сумма: 1\s250,50\s*₽/)
    await expect(page.getByText(/Итого с доставкой 1\s596,00\s*₽/)).toBeVisible()
    await expect(page.getByText('Оплата через ЮKassa в тестовом режиме.')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    const address = page.locator('.checkout-pickup-address')
    await expect(address).toHaveText(pointAddress)
    await expect(page.getByRole('combobox', { name: 'Пункт выдачи', exact: true }).locator('option:checked')).toHaveText('ПВЗ MSK1')
    const addressLines = await address.evaluate(element => {
      const range = document.createRange()
      range.selectNodeContents(element)
      const content = element.getBoundingClientRect()
      const lines = [...range.getClientRects()]
      if (lines.some(line => line.left < content.left - 1 || line.right > content.right + 1)) return 0
      return lines.length
    })
    expect(addressLines).toBeGreaterThanOrEqual(width <= 390 ? 2 : 1)
    const submit = page.getByRole('button', { name: 'Создать заказ' })
    await submit.scrollIntoViewIfNeeded()
    expect(await submit.evaluate(element => {
      const { x, y, width, height } = element.getBoundingClientRect()
      return element.contains(document.elementFromPoint(x + width / 2, y + height / 2))
    })).toBe(true)
    await page.evaluate(() => window.scrollTo(0, 0))
    expect(await page.evaluate(() => {
      const header = document.querySelector('header')!.getBoundingClientRect()
      const title = document.querySelector('.checkout h1')!.getBoundingClientRect()
      return scrollY === 0 && header.top >= 0 && header.bottom <= title.top
    })).toBe(true)
    await page.screenshot({ fullPage: true, path: testInfo.outputPath(`checkout-${width}.png`) })
    await submit.click()
    await expect(page).toHaveURL(/\/checkout\/return\?order_id=/)
    await expect(page.getByText('В магазине включена тестовая оплата через ЮKassa.')).toBeVisible()
    await expect(page.getByText('К оплате 1596.00 RUB')).toBeVisible()
    expect(submissions).toHaveLength(1)
    expect(submissions[0].body).toMatchObject({
      fulfillment_method: 'carrier', shipping_quote_id: 'test-quote-1', pickup_point_code: 'MSK1',
      items: [{ offer_id: offer.offer_id, qty: 1 }], sale_terms_acceptance: { version: 'test-terms' },
    })
    for (const field of ['shipping', 'shipping_address_id', 'total', 'fee'])
      expect(submissions[0].body).not.toHaveProperty(field)
    expect(quotes).toEqual([{ provider: 'cdek', city_code: 44, items: [{ offer_id: offer.offer_id, qty: 1 }] }])
    expect(paid).toBe(0)
  })
}

test('отмена, смена города, способа, корзины, 422, 429, 503 и 409', async ({ page }) => {
  await checkout(page)
  await selectCarrier(page)
  delayed = true
  await page.getByRole('button', { name: 'Рассчитать доставку' }).click()
  await expect.poll(() => Boolean(holdResponse)).toBe(true)
  await page.getByLabel('Город доставки').selectOption('137')
  holdResponse?.()
  await expect(page.getByRole('combobox', { name: 'Пункт выдачи', exact: true })).toHaveCount(0)
  await page.getByLabel('Город доставки').selectOption('44')
  for (const [status, message] of [
    [422, /недоступна для выбранных товаров/], [429, /Слишком много расчётов/], [503, /сейчас недоступен/],
  ] as const) {
    quoteHttp = status
    await page.getByRole('button', { name: 'Рассчитать доставку' }).click()
    await expect(page.getByText(message)).toBeVisible()
    await expect(page.getByRole('radio', { name: 'Самовывоз' })).toBeEnabled()
  }
  quoteHttp = 200
  await choosePoint(page)
  await page.getByRole('button', { name: 'Отменить расчёт' }).click()
  await expect(page.getByRole('combobox', { name: 'Пункт выдачи', exact: true })).toHaveCount(0)
  await choosePoint(page)
  await page.getByRole('radio', { name: 'Самовывоз' }).check()
  await expect(page.getByText('Тестовая точка самовывоза')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Создать заказ' })).toBeEnabled()
  await page.getByRole('radio', { name: /Доставка по адресу/ }).check()
  await expect(page.getByPlaceholder('Строка адреса')).toBeVisible()
  await selectCarrier(page)
  await expect(page.getByRole('combobox', { name: 'Пункт выдачи', exact: true })).toHaveCount(0)
  await choosePoint(page)
  orderHttp = 409
  await page.getByRole('button', { name: 'Создать заказ' }).click()
  await expect(page.getByText(/пункт выдачи больше не действуют/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Создать заказ' })).toBeDisabled()
  await choosePoint(page)
  cart = [{ ...offer, qty: 2 }]
  await page.getByRole('button', { name: 'Очистить корзину' }).click()
  await expect(page.getByText('Корзина изменилась и сохранена')).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Пункт выдачи', exact: true })).toHaveCount(0)
  await choosePoint(page)
  expect(quotes.at(-1)?.items).toEqual([{ offer_id: offer.offer_id, qty: 2 }])
  await page.getByRole('button', { name: 'Очистить корзину' }).click()
  await expect(page.getByRole('combobox', { name: 'Пункт выдачи', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Рассчитать доставку' })).toBeDisabled()
})

test('потерянный ответ повторяется с прежними данными даже после срока расчёта', async ({ page }, testInfo) => {
  await page.clock.install()
  await checkout(page)
  await selectCarrier(page)
  await choosePoint(page)
  loseResponse = true
  await page.getByRole('button', { name: 'Создать заказ' }).click()
  await expect(page.locator('.checkout').getByRole('alert')).toContainText('Ответ о создании заказа не получен')
  const retry = page.getByRole('button', { name: 'Проверить отправку заказа' })
  await expect(page.getByRole('radio', { name: 'Самовывоз' })).toBeDisabled()
  await page.clock.fastForward(61_000)
  await expect(page.getByRole('combobox', { name: 'Пункт выдачи', exact: true })).toHaveCount(0)
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ fullPage: true, path: testInfo.outputPath('checkout-retry-after-expiry.png') })
  await retry.click()
  await expect(page).toHaveURL(/\/checkout\/return\?order_id=/)
  expect(submissions).toHaveLength(2)
  expect(submissions[0].session).toMatch(/^[a-zA-Z0-9_-]{43}$/)
  expect(submissions[0]).toEqual(submissions[1])
  expect(quotes).toHaveLength(1)
  expect(paid).toBe(0)
})

test('с Core 0.1.38 остаётся штатный самовывоз', async ({ page }) => {
  providersAvailable = false
  await checkout(page)
  await expect(page.getByRole('radio', { name: /СДЭК/ })).toHaveCount(0)
  await expect(page.getByText(/ЮKassa/)).toHaveCount(0)
  await page.getByRole('radio', { name: 'Самовывоз' }).check()
  await page.getByRole('button', { name: 'Создать заказ' }).click()
  await expect(page).toHaveURL(/\/checkout\/return\?order_id=/)
  expect(submissions).toHaveLength(1)
  expect(submissions[0].body).toHaveProperty('fulfillment_method', 'pickup')
  expect(submissions[0].body).not.toHaveProperty('shipping_quote_id')
  expect(quotes).toHaveLength(0)
})

test('BFF проверяет метод, заголовок и размеры и помечает ошибки no-store', async ({ request }) => {
  const responses = [
    [await request.get(quotePath), 405],
    [await request.post(quotePath, { data: {} }), 403],
    [await request.post(quotePath, { headers: { 'x-requested-with': 'storefront' }, data: {} }), 422],
    [await request.post(quotePath, { headers: { 'content-type': 'application/json', 'x-requested-with': 'storefront' }, data: Buffer.from('{') }), 400],
    [await request.post(quotePath, { headers: { 'x-requested-with': 'storefront' }, data: { oversize: 'a'.repeat(35_000) } }), 413],
  ] as const
  for (const [response, status] of responses) {
    expect(response.status()).toBe(status)
    expect(response.headers()['cache-control']).toContain('no-store')
  }
  expect(quotes).toHaveLength(0)
})
