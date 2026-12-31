import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { expect, test, type Page } from '@playwright/test'

const api = '/internal/v1/storefront/checkout-adapters'
const bankOrigin = 'https://checkout-bank.example.test'
const version = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const ids = {
  shipping: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', payment: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  otherShipping: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', otherPayment: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
}
const money = (minor_units: number) => ({ currency: 'RUB', minor_units, scale: 2 })
const termsVersion = 'ext029-terms'
const quotes = new Map<string, { subtotal: number; method: string; expiry: number }>()
const orders = new Map<string, { guest: string; host: string; method: string; status: 'pending' | 'succeeded'; total: number; refunds: number[] }>()
let submits: number
let starts: number
let browserVisits: number
let selectedQuotes: string[]
let reducedCart: boolean
let pendingOldPrice: boolean

const acceptedTerms = (tenant_id: string) => {
  const documents = Object.fromEntries(['offer','payment','delivery','returns'].map(name =>
    [name, 'https://docs.example.test/' + name]))
  return { tenant_id, version: termsVersion, document_url: documents.offer, sale_settings: {
    seller: { name: 'Учебный магазин', inn: '0000000000', registrationNumber: '0000000000000',
      address: 'Тестоград', email: 'shop@example.test' },
    documents, shipping: { pickup: 'Пункт магазина', delivery: { fee: '0.00', description: null } },
  } }
}

const prepaymentId = '11111111-1111-4111-8111-111111111111'
const documentId = '22222222-2222-4222-8222-222222222222'
const refundId = (index: number) => '33333333-3333-4333-8333-' + String(index + 1).padStart(12, '0')
const refundDocumentId = (index: number) => '44444444-4444-4444-8444-' + String(index + 1).padStart(12, '0')
const decimal = (n: number) => (n / 100).toFixed(2)
function discovery(primary: boolean) {
  return { contract: 'checkout-adapter/v1', choices: [
    { profile_id: primary ? ids.shipping : ids.otherShipping, kind: 'shipping',
      title: primary ? 'Маршрут' : 'Другой перевозчик',
      methods: primary ? [
        { id: 'pickup', title: 'ПВЗ · Стандарт', delivery_mode: 'pickup_point' },
        { id: 'door', title: 'До двери · Стандарт', delivery_mode: 'door' },
        { id: 'priority', title: 'До двери · Приоритет', delivery_mode: 'door' },
      ] : [{ id: 'other-door', title: 'Собственный тариф', delivery_mode: 'door' }],
    },
    { profile_id: primary ? ids.payment : ids.otherPayment, kind: 'payment', title: primary ? 'Учебный банк' : 'Другой банк',
      methods: primary ? [{ id: 'card', title: 'Карта', action: 'redirect' }, { id: 'sbp', title: 'СБП', action: 'redirect' }]
        : [{ id: 'other-card', title: 'Оплата второго магазина', action: 'redirect' }],
    },
  ].map(profile => ({ ...profile, profile_version: version, currency: 'RUB', country: 'RU', mode: 'test' })) }
}

const core = createServer(async (req, res) => {
  const path = new URL(req.url!, 'http://fixture.test').pathname
  const host = String(req.headers.host)
  const primary = host === '127.0.0.1'
  const respond = (status: number, data?: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(
    data === undefined ? undefined : JSON.stringify(data))
  const fail = (status: number, code: string) => respond(status, { error: { code } })
  if (!primary && host !== 'localhost') return respond(404)
  if (path === '/api/v1/meta/sale-terms') return respond(200, acceptedTerms(primary ? 'test-shop' : 'other-shop'))
  if (path === '/api/v1/meta/address-config') return respond(200, { enabled: false })
  if (path === '/api/v1/auth/me') return respond(401)
  const quantity = reducedCart ? 1 : 2
  const subtotal = 40000 * quantity + 45050
  const priced = (offer_id: string, title: string, qty: number, unit: number) => ({
    offer_id, title, qty, price: unit / 100, unit_money: money(unit), line_money: money(unit * qty),
  })
  if (path === '/api/v1/cart') {
    res.setHeader('ETag', reducedCart ? 'W/"2"' : 'W/"1"')
    if (req.method === 'DELETE') return respond(204)
    return respond(200, { id: 'basket', total: subtotal / 100, money: money(subtotal),
      items: [priced('sku-400', 'Учебный товар А', quantity, 40000), priced('sku-45050', 'Учебный товар Б', 1, 45050)] })
  }
  if (path === api) return respond(200, discovery(primary))

  let data: Record<string, unknown> = {}
  if (req.method === 'POST') {
    let chunks = ''
    for await (const chunk of req) chunks += chunk
    if (chunks) data = JSON.parse(chunks)
  }
  if (path === api + '/shipping/quotes') {
    const method = String(data.method_id)
    if (!primary || !['door', 'pickup', 'priority'].includes(method) ||
        data.profile_id !== ids.shipping || data.profile_version !== version) return respond(422)
    const fee = method === 'priority' ? 50000 : 34550
    const id = 'v1a_11111111-1111-4111-8111-' + String(quotes.size + 1).padStart(12, '0')
    const expiry = Date.now() + 120_000
    quotes.set(id, { subtotal, method, expiry })
    expect(data.items).toEqual([{ offer_id: 'sku-400', qty: quantity }, { offer_id: 'sku-45050', qty: 1 }])
    expect(data).not.toHaveProperty('parcels')
    expect(data.destination).toMatchObject({ locality: 'Тестоград' })
    return respond(200, { quote_id: id, profile_id: ids.shipping, profile_version: version, method_id: method,
      delivery_mode: method === 'pickup' ? 'pickup_point' : 'door', expires_at: new Date(expiry).toISOString(),
      money: money(fee), subtotal_money: money(subtotal), total_money: money(subtotal + fee),
      eta: { min_days: 2, max_days: 4 },
      points: method === 'pickup' ? [{ id: 'point-029', label: 'Учебный ПВЗ', address: 'Тестоград, Учебная 7' }] : [],
    })
  }
  if (path === '/api/v1/orders' && req.method === 'POST') {
    submits++
    const id = String(data.id)
    const quoteId = String(data.shipping_quote_id)
    selectedQuotes.push(quoteId)
    const quote = quotes.get(quoteId)
    if (pendingOldPrice) {
      pendingOldPrice = false
      reducedCart = true
      return fail(409, 'checkout_shipping_quote_price_changed')
    }
    if (!quote || quote.subtotal !== subtotal || quote.expiry < Date.now()) return respond(409)
    const guest = String(req.headers['x-guest-order-session'] || '')
    if (!/^[\w-]{43}$/.test(guest)) return respond(401)
    const offset = quote.method === 'priority' ? 50000 : 34550
    if (quote.method === 'pickup') expect(data.pickup_point_code).toBe('point-029')
    else expect(data.pickup_point_code).toBeUndefined()
    expect(data.fulfillment_method).toBe('carrier')
    orders.set(id, { guest, host, method: '', status: 'pending', total: subtotal + offset, refunds: [] })
    res.setHeader('X-Guest-Order-Session', guest)
    return respond(201, { id, status: 'new', total: (subtotal + offset) / 100, currency: 'RUB' })
  }

  const match = path.match(/^\/internal\/v1\/storefront\/checkout-adapters\/orders\/([^/]+)\/(.+)$/)
  if (!match) return respond(404)
  const [, id, view] = match
  const accepted = orders.get(id)
  if (!accepted || host !== accepted.host || req.headers['x-guest-order-session'] !== accepted.guest) {
    return fail(404, 'order_not_found')
  }
  res.setHeader('X-Sale-Terms-Version', termsVersion)
  const recorded = !!accepted.method
  const paid = accepted.status === 'succeeded'
  const paymentMoney = money(accepted.total)
  if (view === 'summary') return respond(200, { order_id: id, status: 'new', reservation_state: 'held',
    can_start_payment: !recorded, money: paymentMoney })
  if (view === 'fiscal-documents') return respond(200, {
    order_id: id,
    confirmation: { status: 'confirmed', accepted_at: '2026-12-29T01:00:00Z', sale_terms_version: termsVersion },
    payment: recorded ? { operation_id: prepaymentId, status: accepted.status, money: paymentMoney } : null,
    documents: paid ? [
      { document_id: documentId, payment_operation_id: prepaymentId, refund_operation_id: null,
        purpose: 'sale', money: paymentMoney, registration_status: 'registered', delivery_status: 'unknown' },
      ...accepted.refunds.map((amount, index) => ({
        document_id: refundDocumentId(index), payment_operation_id: prepaymentId,
        refund_operation_id: refundId(index), purpose: 'refund', money: money(amount),
        registration_status: 'pending', delivery_status: 'unknown',
      })),
    ] : [],
  })
  if (view === 'shipments') return respond(200, { shipments: paid ? [
    { order_id: id, operation_id: 'shipment-01', status: 'in_transit', tracking_number: 'TRACK-029-A',
      items: [{ offer_id: 'sku-400', quantity: 2 }] },
    { order_id: id, operation_id: 'shipment-02', status: 'created', tracking_number: 'TRACK-029-B',
      items: [{ offer_id: 'sku-45050', quantity: 1 }] },
  ] : [] })
  if (view !== 'payment') return respond(404)
  if (req.method === 'POST') {
    starts++
    if (accepted.method || !['card','sbp'].includes(String(data.method_id)) ||
        data.profile_id !== ids.payment || data.profile_version !== version) return respond(409)
    expect(data.expected_money).toEqual(paymentMoney)
    accepted.method = String(data.method_id)
  }
  if (!accepted.method) return fail(404, 'checkout_adapter_operation_not_found')
  return respond(200, { order_id: id, profile_id: ids.payment, profile_version: version, method_id: accepted.method,
    operation_id: prepaymentId, status: accepted.status, money: paymentMoney,
    next_action: { type: 'redirect', redirect_url: bankOrigin + '/' + accepted.method + '/' + id },
    refund_summary: paid ? { currency: 'RUB', refunded_amount: decimal(accepted.refunds.reduce((sum, amount) => sum + amount, 0)),
      pending_amount: '0.00' } : null,
    refunds: accepted.refunds.map((amount, index) => ({ refund_id: refundId(index), status: 'succeeded', money: money(amount) })),
  })
})

async function quote(page: Page, method: 'door' | 'pickup' | 'priority') {
  const label = { door: 'До двери · Стандарт', pickup: 'ПВЗ · Стандарт', priority: 'До двери · Приоритет' }
  await page.getByRole('radio', { name: new RegExp(label[method]) }).check()
  await page.getByLabel('Город или район доставки').fill('Тестоград')
  if (method !== 'pickup') await page.getByLabel('Адрес получателя', { exact: true }).fill('Учебная улица, 4')
  await page.getByRole('button', { name: 'Рассчитать доставку' }).click()
  if (method === 'pickup') await page.getByRole('combobox', { name: 'Пункт выдачи' }).selectOption('point-029')
}

async function buyer(page: Page) {
  await page.getByLabel('ФИО получателя', { exact: true }).fill('Учебный Покупатель')
  await page.getByLabel('Email', { exact: true }).fill('buyer@example.test')
  await page.getByLabel('Телефон получателя', { exact: true }).fill('+79123456789')
  await page.getByRole('checkbox', { name: /Принимаю оферту/ }).check()
}

test.beforeAll(async () => new Promise<void>(resolve => core.listen(3202, '127.0.0.1', resolve)))
test.afterAll(async () => new Promise<void>(resolve => core.close(() => resolve())))
test.beforeEach(() => {
  quotes.clear()
  orders.clear()
  selectedQuotes = []
  submits = 0
  starts = 0
  browserVisits = 0
  reducedCart = false
  pendingOldPrice = false
})

for (const { width, payment, delivery } of [
  { width: 390, payment: 'card', delivery: 'pickup' }, { width: 1440, payment: 'sbp', delivery: 'door' },
] as const) {
  test(`нейтральный RUB checkout, ${payment}, ${delivery}, ${width} px`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, viewport: { width, height: 900 }, hasTouch: width === 390,
      serviceWorkers: 'block' })
    try {
      await context.route('**/*', route => {
        const url = new URL(route.request().url())
        if (url.origin === baseURL || url.origin === 'http://localhost:3201') return route.continue()
        if (url.origin !== bankOrigin) return route.abort()
        const [, method, id] = url.pathname.split('/')
        expect(method).toBe(payment)
        expect(orders.get(id)?.method).toBe(payment)
        browserVisits++
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `
          <main><h1>Песочница оплаты</h1>
          <a href="${baseURL}/checkout/return?order_id=${id}&amp;paid=1">Вернуться в магазин</a></main>` })
      })
      const page = await context.newPage()
      await page.goto('/checkout')
      await expect(page.locator('.checkout-cart-summary')).toContainText('1250.50 RUB')
      await quote(page, 'priority')
      await expect(page.getByText('Итого с доставкой 1750.50 RUB')).toBeVisible()
      await quote(page, delivery)
      await expect(page.getByText('Итого с доставкой 1750.50 RUB')).toHaveCount(0)
      await expect(page.getByText('Доставка 345.50 RUB', { exact: true })).toBeVisible()
      await expect(page.getByText('Итого с доставкой 1596.00 RUB')).toBeVisible()
      await expect(page.getByText('Срок доставки — 2–4 дня')).toBeVisible()
      await buyer(page)
      await page.getByRole('button', { name: 'Создать заказ', exact: true }).click()
      await expect(page).toHaveURL(/\/checkout\/return\?order_id=/)
      const id = new URL(page.url()).searchParams.get('order_id')!
      expect(submits).toBe(1)
      expect(quotes.get(selectedQuotes[0])?.method).toBe(delivery)
      await expect(page.getByText('Сумма заказа 1596.00 RUB', { exact: true })).toBeVisible()
      await expect(page.getByRole('radio', { name: /Карта · Учебный банк/ })).toBeVisible()
      await expect(page.getByRole('radio', { name: /СБП · Учебный банк/ })).toBeVisible()
      await page.getByRole('radio', { name: payment === 'card' ? /Карта · Учебный банк/ : /СБП · Учебный банк/ }).check()
      await page.getByRole('button', { name: 'Перейти к оплате' }).click()
      await expect(page).toHaveURL(bankOrigin + '/' + payment + '/' + id)
      await page.getByRole('link', { name: 'Вернуться в магазин' }).click()
      await expect(page.getByText('Платёж обрабатывается', { exact: true })).toBeVisible()
      await expect(page.getByText('Оплата подтверждена', { exact: true })).toHaveCount(0)
      expect(starts).toBe(1)
      expect(browserVisits).toBe(1)

      const order = orders.get(id)!
      order.status = 'succeeded'
      order.refunds = payment === 'card' ? [40000] : [159600]
      await page.reload()
      await expect(page.getByText('Оплата подтверждена', { exact: true })).toBeVisible()
      await expect(page.getByText('Сумма заказа 1596.00 RUB', { exact: true })).toBeVisible()
      await expect(page.getByText(payment === 'card' ? 'Частичный возврат' : 'Полный возврат', { exact: true })).toBeVisible()
      await expect(page.getByText('Возврат ' + decimal(order.refunds[0]) + ' RUB · Возвращён')).toBeVisible()
      const documents = page.getByRole('region', { name: 'Фискальные документы' })
      await expect(documents.getByRole('listitem').filter({ hasText: 'Чек оплаты' })).toContainText('Доставка не подтверждена')
      await expect(documents.getByRole('listitem').filter({ hasText: 'Чек возврата' })).toContainText('Ожидает регистрации')
      if (payment === 'card') {
        order.refunds.push(45050)
        await page.getByRole('button', { name: 'Обновить статус оплаты' }).click()
        await expect(page.getByText('Возвращено: 850.50 RUB', { exact: true })).toBeVisible()
        order.refunds.push(74550)
        await page.getByRole('button', { name: 'Обновить статус оплаты' }).click()
        await expect(page.getByText('Полный возврат', { exact: true })).toBeVisible()
        await expect(documents.getByRole('listitem').filter({ hasText: 'Чек возврата' })).toHaveCount(3)
        await expect(documents).toContainText('450.50 RUB')
        await expect(documents).toContainText('745.50 RUB')
      }
      await expect(page.getByText('TRACK-029-A')).toBeVisible()
      await expect(page.getByText('TRACK-029-B')).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)

      const otherCookie = 'sf_guest_order_' + createHash('sha256')
        .update(JSON.stringify(['localhost', 'other-shop', id])).digest('hex')
      await context.addCookies([{ name: otherCookie, value: order.guest, domain: 'localhost',
        path: '/api/orders', httpOnly: true, sameSite: 'Lax' }])
      const foreign = await context.request.get('http://localhost:3201/api/orders/' + id + '/checkout/adapters/fiscal-documents')
      expect(foreign.status()).toBe(404)
      await page.goto('http://localhost:3201/checkout')
      await expect(page.getByRole('radio', { name: /Собственный тариф · Другой перевозчик/ })).toBeVisible()
      await expect(page.getByRole('radio', { name: /ПВЗ · Стандарт/ })).toHaveCount(0)
      expect(starts).toBe(1)
    } finally { await context.close() }
  })
}

test('истёкший расчёт и изменившаяся корзина требуют нового подтверждения', async ({ context, page, baseURL }) => {
  await context.route('**/*', route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort())
  await page.goto('/checkout')
  await quote(page, 'door')
  await expect(page.getByText('Итого с доставкой 1596.00 RUB')).toBeVisible()
  await buyer(page)
  const create = page.getByRole('button', { name: 'Создать заказ', exact: true })
  await page.clock.setFixedTime(new Date(Date.now() + 180_000))
  await create.click()
  await expect(page.getByText('Ошибка: Рассчитайте доставку', { exact: true })).toBeVisible()
  expect(submits).toBe(0)
  await page.clock.setFixedTime(new Date())
  await quote(page, 'door')
  await expect(page.getByText('Итого с доставкой 1596.00 RUB')).toBeVisible()
  pendingOldPrice = true
  await create.click()
  await expect(page.getByText(/Цены изменились/)).toBeVisible()
  await expect(page.getByText('Итого с доставкой 1596.00 RUB')).toHaveCount(0)
  await expect(create).toBeDisabled()
  expect(orders.size).toBe(0)
  await expect(page.locator('.checkout-cart-summary')).toContainText('850.50 RUB')
  await quote(page, 'door')
  await expect(page.getByText('Итого с доставкой 1196.00 RUB')).toBeVisible()
  expect(submits).toBe(1)
  await create.click()
  await expect(page.getByText('Сумма заказа 1196.00 RUB', { exact: true })).toBeVisible()
  expect(submits).toBe(2)
  expect(orders.size).toBe(1)
  expect(starts).toBe(0)
  expect(new Set(selectedQuotes).size).toBe(2)
})
