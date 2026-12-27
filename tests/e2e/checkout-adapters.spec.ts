import { expect, test } from '@playwright/test'
import { createServer } from 'node:http'

const path = '/internal/v1/storefront/checkout-adapters'
const v = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const ids = ['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee']
const options = [
  { profile_id: ids[0], kind: 'shipping', title: 'North Parcel', methods: [{ id: 'to-door', title: 'Курьер', delivery_mode: 'door' }] },
  { profile_id: ids[1], kind: 'shipping', title: 'Central Depot', methods: [{ id: 'at-point', title: 'Пункт выдачи', delivery_mode: 'pickup_point' },
    { id: 'unknown', title: 'Скрытый способ', delivery_mode: 'unsupported' }] },
  { profile_id: ids[2], kind: 'payment', title: 'Zeta', methods: [{ id: 'card', title: 'Карта' }] },
  { profile_id: ids[3], kind: 'payment', title: 'Orbit', methods: [{ id: 'transfer', title: 'Перевод' }] },
].map(method => ({ ...method, profile_version: v, mode: 'test', currency: 'EUR', country: 'DE' }))

const offer = { offer_id: 'test-variant', title: 'Учебный товар', qty: 1, price: 250 }
const docs = Object.fromEntries(['offer','payment','delivery','returns'].map(k => [k, `https://docs.example.test/${k}`]))
const terms = { tenant_id: 'test-shop', version: 'terms-a', document_url: docs.offer, sale_settings: {
  seller: { name: 'Учебный магазин', inn: '0000000000', registrationNumber: '0000000000000', address: 'Город',
    email: 'shop@example.test' },
  documents: docs, shipping: { pickup: 'Пункт магазина', delivery: { fee: '0.00', description: null } },
} }
const quoteId = 'v1a_11111111-1111-4111-8111-111111111111'
const updatedQuoteId = 'v1a_22222222-2222-4222-8222-222222222222'
const payment = { operation_id: 'payment-fixture', profile_id: ids[3], profile_version: v, method_id: 'transfer',
  status: 'succeeded', receipt_status: 'succeeded',
}
let posted: Array<{ endpoint: string; body: Record<string, unknown> }>
let orderId: string
let guest: string
let purchased: boolean
let profiles: typeof options
let currency = 'EUR'
let qty = 1
let priced = true
let cartReads = 0
let priceChanged = false
let rejectStaleQuote = false
let historical: 'pending' | 'refunded' | undefined
let failedRead: 401 | 503 | undefined
let failedSummary: 401 | 404 | 503 | undefined
let legacyReads = 0
let cancelledOrder = false
const scaleForCurrency = () => currency === 'EUR' ? 2 : 0
const rowMinor = () => currency === 'EUR' ? (priceChanged ? 2800 : 2600) : 250
const amountForCart = (minor_units: number) => ({ currency, minor_units, scale: scaleForCurrency() })

const core = createServer(async (req, res) => {
  const url = new URL(req.url!, 'http://fixture.test')
  const respond = (status: number, data?: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(
    data === undefined ? undefined : JSON.stringify(data),
  )
  if (req.headers.host !== '127.0.0.1') return respond(404)
  if (url.pathname === '/api/v1/meta/sale-terms') return respond(200, terms)
  if (url.pathname === '/api/v1/meta/address-config') return respond(200, { enabled: false })
  if (url.pathname === '/api/v1/cart') {
    res.setHeader('ETag', 'W/"1"')
    if (req.method === 'DELETE') return respond(204)
    cartReads++
    return respond(200, {
      id: 'basket', total: 250, money: priced ? amountForCart(rowMinor() * qty) : null,
      items: [{ ...offer, qty, unit_money: priced ? amountForCart(rowMinor()) : null,
        line_money: priced ? amountForCart(rowMinor() * qty) : null }],
    })
  }
  if (url.pathname === '/api/v1/cart/items/' + offer.offer_id && req.method === 'PATCH') {
    let body = ''
    for await (const chunk of req) body += chunk
    qty = JSON.parse(body).qty
    return respond(200, { id: 'basket', total: 250 * qty, items: [{ ...offer, qty }] })
  }
  if (url.pathname === path && req.method === 'GET') return respond(200, { contract: 'checkout-adapter/v1', choices: profiles })
  let data: Record<string, unknown> = {}
  if (req.method === 'POST') {
    let chunks = ''
    for await (const chunk of req) chunks += chunk
    if (chunks) data = JSON.parse(chunks)
    posted.push({ endpoint: url.pathname, body: data })
  }
  if (url.pathname === path + '/shipping/quotes') {
    const { profile_id, profile_version, method_id } = data
    const door = method_id === 'to-door'
    return respond(200, { quote_id: priceChanged ? updatedQuoteId : quoteId, profile_id, profile_version, method_id,
      delivery_mode: door ? 'door' : 'pickup_point',
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      money: { currency, minor_units: 950, scale: currency === 'EUR' ? 2 : 0 }, eta: { min_days: 2, max_days: 4 },
      subtotal_money: amountForCart(rowMinor() * qty), total_money: amountForCart(rowMinor() * qty + 950),
      points: door ? [] : [{ id: 'point-7', label: 'Depot', address: 'Тестовый склад, 7' }],
    })
  }
  if (url.pathname === '/api/v1/orders' && req.method === 'POST') {
    if (rejectStaleQuote) {
      rejectStaleQuote = false
      priceChanged = true
      return respond(409, { error: { code: 'checkout_shipping_quote_price_changed', message: 'raw fixture message' } })
    }
    orderId = String(data.id)
    guest = String(req.headers['x-guest-order-session'] || '')
    if (!/^[\w-]{43}$/.test(guest)) return respond(401)
    res.setHeader('X-Guest-Order-Session', guest)
    return respond(201, { id: orderId, status: 'new', total: (rowMinor() * qty + 950) / 10 ** scaleForCurrency(), currency })
  }
  if (orderId && url.pathname === '/api/v1/orders/' + orderId + '/checkout/payment') {
    legacyReads++
    if (req.headers['x-guest-order-session'] !== guest) return respond(404)
    if (!historical) return respond(503)
    res.setHeader('X-Sale-Terms-Version', encodeURIComponent('Редакция до миграции'))
    return respond(200, {
      order_id: orderId, payment_id: 'prior-payment', payment_status: historical,
      reservation_state: historical === 'pending' ? 'held' : 'consumed', amount: '35.50', currency: 'RUB',
      refund_summary: historical === 'refunded' ? { currency: 'RUB', refunded_amount: '35.50', pending_amount: '0.00' } : null,
    })
  }
  if (orderId && url.pathname === '/api/v1/orders/' + orderId + '/cancel' && req.method === 'POST') {
    if (req.headers['x-guest-order-session'] !== guest || purchased) return respond(404)
    cancelledOrder = true
    return respond(200, { id: orderId, status: 'cancelled' })
  }
  if (url.pathname.startsWith(path + '/orders/')) {
    if (!orderId || !url.pathname.startsWith(path + '/orders/' + orderId + '/') ||
        req.headers['x-guest-order-session'] !== guest) return respond(404, { error: { code: 'order_not_found' } })
    if (url.pathname.endsWith('/shipments')) {
      const delivery = { address: 'Принятый адрес', label: 'Тестовый склад', delivery_mode: 'pickup_point',
        money: { currency, minor_units: 950, scale: currency === 'EUR' ? 2 : 0 }, eta: { min_days: 2, max_days: 4 } }
      return respond(200, { delivery, shipments: purchased ? ['TRACK-001','TRACK-002'].map((tracking_number, index) => ({
        order_id: orderId, operation_id: 'shipment-' + index, status: index === 0 ? 'in_transit' : 'created',
        tracking_number, items: [{ offer_id: 'variant-' + index, quantity: 1 }],
      })) : [] })
    }
    if (url.pathname.endsWith('/summary')) {
      if (failedSummary) return respond(failedSummary, { error: { code: 'order_not_found' } })
      if (historical) return respond(404, { error: { code: 'checkout_adapter_historical_payment' } })
      res.setHeader('X-Sale-Terms-Version', encodeURIComponent('Редакция А'))
      return respond(200, { order_id: orderId, status: cancelledOrder ? 'cancelled' : 'new',
        reservation_state: cancelledOrder ? 'released' : 'held', can_start_payment: !cancelledOrder,
        money: amountForCart(rowMinor() * qty + 950) })
    }
    if (failedRead && req.method === 'GET') return respond(failedRead)
    if (req.method === 'POST') {
      if (JSON.stringify(data.expected_money) !== JSON.stringify(amountForCart(rowMinor() * qty + 950))) return respond(409)
      purchased = true
    }
    if (!purchased) return respond(404, { error: { code: 'checkout_adapter_operation_not_found' } })
    const scale = currency === 'EUR' ? 2 : 0
    const refunded = scale === 2 ? 950 : 1200
    res.setHeader('X-Sale-Terms-Version', encodeURIComponent('Редакция А'))
    return respond(200, { ...payment, order_id: orderId, money: { currency, minor_units: scale === 2 ? 3550 : 1200, scale },
      refund_summary: { currency, refunded_amount: scale === 2 ? '9.50' : '1200', pending_amount: '0' },
      refunds: [{ refund_id: 'refund-fixture', money: { currency, minor_units: refunded, scale },
        status: 'succeeded', receipt_status: 'cancelled' }],
    })
  }
  return respond(404)
})

test.beforeAll(async () => new Promise<void>(resolve => core.listen(3202, '127.0.0.1', resolve)))
test.afterAll(async () => new Promise<void>(resolve => core.close(() => resolve())))
test.beforeEach(async ({ context, baseURL }) => {
  posted = []
  orderId = ''
  guest = ''
  purchased = false
  qty = 1
  priced = true
  cartReads = 0
  priceChanged = false
  rejectStaleQuote = false
  historical = undefined
  failedRead = undefined
  failedSummary = undefined
  legacyReads = 0
  cancelledOrder = false
  profiles = options
  await context.route('**/*', route =>
    new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort())
})

for (const width of [390, 1440]) {
  test(`две доставки и оплаты, исходная гостевая сессия и отдельный чек при ширине ${width}`, async ({ page, browser, baseURL }) => {
    currency = width === 390 ? 'EUR' : 'JPY'
    profiles = options.map(option => ({ ...option, currency }))
    const shippingFee = currency === 'EUR' ? '9.50 EUR' : '950 JPY'
    const orderTotal = currency === 'EUR' ? '35.50 EUR' : '1200 JPY'
    const subtotal = currency === 'EUR' ? '26.00 EUR' : '250 JPY'
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/cart')
    await expect(page.locator('.cart-item-total')).toHaveText(subtotal)
    await expect(page.locator('.cart-total')).toHaveText(subtotal)
    await expect(page.locator('.storefront-header-cart-details')).toContainText(subtotal)
    await expect(page.locator('.cart-item-row')).not.toContainText('₽')
    const readsBeforeUpdate = cartReads
    const quantity = page.getByRole('spinbutton', { name: /Количество для/ })
    await quantity.fill('2')
    await expect(page.locator('.cart-total')).toHaveText(currency === 'EUR' ? '52.00 EUR' : '500 JPY')
    expect(cartReads).toBeGreaterThan(readsBeforeUpdate)
    await quantity.fill('1')
    await expect(page.locator('.cart-total')).toHaveText(subtotal)
    await page.goto('/checkout')
    await expect(page.locator('.checkout-cart-summary')).toContainText(subtotal)
    await expect(page.locator('.checkout-item-row')).toContainText(subtotal)
    await expect(page.locator('.checkout-item-row')).not.toContainText('₽')
    await page.getByRole('radio', { name: /Курьер · North Parcel/ }).check()
    await expect(page.getByText('Скрытый способ')).toHaveCount(0)
    await page.getByLabel('Город или район доставки').fill('Тестоград')
    const destination = page.getByLabel('Адрес получателя', { exact: true })
    await expect(page.getByRole('button', { name: 'Рассчитать доставку' })).toBeDisabled()
    await destination.fill('Учебная улица, 4')
    await page.getByRole('button', { name: 'Рассчитать доставку' }).click()
    await expect(page.getByText('Доставка ' + shippingFee)).toBeVisible()
    await expect(page.getByText('Итого с доставкой ' + orderTotal)).toBeVisible()
    await expect(page.getByText('Срок доставки — 2–4 дня')).toBeVisible()
    expect(posted[0].body).toMatchObject({
      profile_id: ids[0], profile_version: v, method_id: 'to-door',
      destination: { locality: 'Тестоград', address: 'Учебная улица, 4' }, items: [{ offer_id: offer.offer_id, qty: 1 }],
    })
    expect(posted[0].body).not.toHaveProperty('parcels')
    await destination.fill('Учебная улица, 5')
    await expect(page.getByText('Доставка ' + shippingFee)).toHaveCount(0)
    await expect(page.getByText('Итого с доставкой ' + orderTotal)).toHaveCount(0)
    await page.getByRole('radio', { name: /Пункт выдачи · Central Depot/ }).check()
    await page.getByRole('button', { name: 'Рассчитать доставку' }).click()
    await page.getByRole('combobox', { name: 'Пункт выдачи' }).selectOption('point-7')
    await expect(page.getByText('Итого с доставкой ' + orderTotal)).toBeVisible()
    await expect(page.getByText('Тестовый склад, 7', { exact: true }).last()).toBeVisible()
    await page.getByLabel('ФИО получателя', { exact: true }).fill('Учебный Покупатель')
    await page.getByLabel('Email', { exact: true }).fill('buyer@example.test')
    await page.getByLabel('Телефон получателя', { exact: true }).fill('+12025550180')
    await page.getByRole('checkbox', { name: /Принимаю оферту/ }).check()
    await page.getByRole('button', { name: 'Создать заказ', exact: true }).click()
    await expect(page).toHaveURL(/\/checkout\/return\?order_id=/)
    const created = posted.filter(row => row.endpoint === '/api/v1/orders')
    expect(created).toHaveLength(1)
    expect(created[0].body).toMatchObject({ shipping_quote_id: quoteId, pickup_point_code: 'point-7', fulfillment_method: 'carrier' })
    expect(created[0].body).not.toHaveProperty('recipient_address')
    await expect(page.getByRole('radio', { name: /Карта · Zeta/ })).toBeVisible()
    await expect(page.getByText('Сумма заказа ' + orderTotal, { exact: true })).toBeVisible()
    await expect(page.getByText('Принята версия условий Редакция А', { exact: true })).toBeVisible()
    await page.getByRole('radio', { name: /Перевод · Orbit/ }).check()
    await page.getByRole('button', { name: 'Перейти к оплате' }).click()
    await expect(page.getByText('Оплата подтверждена')).toBeVisible()
    expect(posted.filter(row => row.endpoint.endsWith('/payment')).map(row => row.body)).toEqual([
      { profile_id: ids[3], profile_version: v, method_id: 'transfer', expected_money: amountForCart(rowMinor() + 950) },
    ])
    profiles = []
    await page.reload()
    await expect(page.getByText('Принята версия условий Редакция А', { exact: true })).toBeVisible()
    await expect(page.getByText('Чек оплаты · Зарегистрирован')).toBeVisible()
    await expect(page.getByText(/Чек возврата: Регистрация отменена/)).toBeVisible()
    await expect(page.getByText('Возвращено: ' + (currency === 'EUR' ? shippingFee : orderTotal))).toBeVisible()
    await expect(page.getByText(currency === 'EUR' ? 'Частичный возврат' : 'Полный возврат', { exact: true })).toBeVisible()
    await expect(page.getByText('Сумма заказа ' + orderTotal)).toBeVisible()
    await expect(page.getByText('TRACK-001')).toBeVisible()
    await expect(page.getByText('TRACK-002')).toBeVisible()
    await expect(page.getByText('variant-0 · 1 шт.')).toBeVisible()
    await expect(page.getByText('Стоимость доставки ' + shippingFee)).toBeVisible()
    await expect(page.getByText('Срок доставки · 2–4 дня')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Перейти к оплате' })).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)

    const unrelated = await browser.newContext()
    try {
      const foreign = await unrelated.newPage()
      await foreign.goto(baseURL + '/checkout/return?order_id=' + orderId)
      await expect(foreign.getByText('Не удалось проверить оплату заказа.')).toBeVisible()
      await expect(foreign.getByText(/TRACK-00/)).toHaveCount(0)
    } finally { await unrelated.close() }
  })
}

test('нейтральное оформление не подставляет рубли и не оформляет заказ без цены корзины', async ({ page }) => {
  currency = 'EUR'
  priced = false
  await page.goto('/cart')
  await expect(page.locator('.cart-total')).toHaveText('—')
  await expect(page.locator('.cart-item-row')).not.toContainText('₽')
  await page.goto('/checkout')
  await expect(page.locator('.checkout-item-row')).not.toContainText('₽')
  await page.getByRole('radio', { name: /Курьер · North Parcel/ }).check()
  await page.getByLabel('Город или район доставки').fill('Тестоград')
  await page.getByLabel('Адрес получателя', { exact: true }).fill('Учебная улица, 4')
  await page.getByRole('button', { name: 'Рассчитать доставку' }).click()
  await expect(page.getByText('Не удалось сверить сумму товаров и доставки.', { exact: false })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Создать заказ', exact: true })).toBeDisabled()
  expect(posted.filter(row => row.endpoint === '/api/v1/orders')).toHaveLength(0)
})

test('после 409 сохраняет корзину и требует новый расчёт и действие покупателя', async ({ page }) => {
  currency = 'EUR'
  rejectStaleQuote = true
  await page.goto('/checkout')
  await page.getByRole('radio', { name: /Курьер · North Parcel/ }).check()
  await page.getByLabel('Город или район доставки').fill('Тестоград')
  await page.getByLabel('Адрес получателя', { exact: true }).fill('Учебная улица, 4')
  await page.getByRole('button', { name: 'Рассчитать доставку' }).click()
  await expect(page.getByText('Итого с доставкой 35.50 EUR')).toBeVisible()
  await page.getByLabel('ФИО получателя', { exact: true }).fill('Учебный Покупатель')
  await page.getByLabel('Email', { exact: true }).fill('buyer@example.test')
  await page.getByLabel('Телефон получателя', { exact: true }).fill('+12025550180')
  await page.getByRole('checkbox', { name: /Принимаю оферту/ }).check()
  const create = page.getByRole('button', { name: 'Создать заказ', exact: true })
  await create.click()
  await expect(page.getByText(/Цены изменились/)).toBeVisible()
  await expect(page.getByText('Итого с доставкой 35.50 EUR')).toHaveCount(0)
  await expect(page.locator('.checkout-cart-summary')).toContainText('28.00 EUR')
  await expect(create).toBeDisabled()
  await expect(page.getByText('raw fixture message')).toHaveCount(0)
  const orders = () => posted.filter(row => row.endpoint === '/api/v1/orders')
  expect(orders()).toHaveLength(1)
  expect(orderId).toBe('')
  await page.getByRole('button', { name: 'Рассчитать доставку' }).click()
  await expect(page.getByText('Итого с доставкой 37.50 EUR')).toBeVisible()
  expect(orders()).toHaveLength(1)
  await create.click()
  await expect(page.getByText('Сумма заказа 37.50 EUR', { exact: true })).toBeVisible()
  expect(orders()).toHaveLength(2)
  expect(orders()[0].body.id).not.toBe(orders()[1].body.id)
  expect(orders().map(order => order.body.shipping_quote_id)).toEqual([quoteId, updatedQuoteId])
  expect(purchased).toBe(false)
  for (const status of [401, 503] as const) {
    failedRead = status
    await page.reload()
    await expect(page.getByText('Не удалось проверить оплату заказа.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Перейти к оплате' })).toHaveCount(0)
  }
  failedRead = undefined
  for (const status of [401, 404, 503] as const) {
    failedSummary = status
    await page.reload()
    await expect(page.getByText('Не удалось проверить оплату заказа.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Перейти к оплате' })).toHaveCount(0)
  }
  expect(legacyReads).toBe(0)
  expect(posted.filter(row => row.endpoint.endsWith('/payment'))).toHaveLength(0)
})

for (const state of ['pending', 'refunded'] as const) {
  test(`нейтральные EUR/JPY-профили сохраняют чтение старого заказа в RUB (${state})`, async ({ page }) => {
    currency = 'EUR'
    profiles = options.map(option => ({ ...option, currency: option.profile_id === ids[3] ? 'JPY' : 'EUR' }))
    await page.goto('/checkout')
    await page.getByRole('radio', { name: 'Самовывоз', exact: true }).check()
    await page.getByLabel('Имя', { exact: true }).fill('Учебный Покупатель')
    await page.getByLabel('Email', { exact: true }).fill('buyer@example.test')
    await page.getByRole('checkbox', { name: /Принимаю оферту/ }).check()
    historical = state
    await page.getByRole('button', { name: 'Создать заказ', exact: true }).click()
    await expect(page.getByText(state === 'pending' ? 'Платёж обрабатывается' : 'Платёж возвращён', { exact: true })).toBeVisible()
    await expect(page.getByText('Принята версия условий Редакция до миграции', { exact: true })).toBeVisible()
    if (state === 'refunded') await expect(page.getByText('Возвращено: 35.50 RUB', { exact: true })).toBeVisible()
    else await expect(page.getByText('К оплате 35.50 RUB', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Перейти к оплате' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Отменить заказ' })).toHaveCount(0)
    await expect(page.getByRole('radio', { name: /Карта · Zeta/ })).toHaveCount(0)
    expect(legacyReads).toBe(1)
    expect(posted.filter(row => row.endpoint.endsWith('/payment'))).toHaveLength(0)
  })
}

test('гостевой заказ можно отменить после отзыва всех способов оплаты', async ({ page }) => {
  currency = 'EUR'
  await page.goto('/checkout')
  await page.getByRole('radio', { name: 'Самовывоз', exact: true }).check()
  await page.getByLabel('Имя', { exact: true }).fill('Учебный Покупатель')
  await page.getByLabel('Email', { exact: true }).fill('buyer@example.test')
  await page.getByRole('checkbox', { name: /Принимаю оферту/ }).check()
  await page.getByRole('button', { name: 'Создать заказ', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Перейти к оплате' })).toBeVisible()
  profiles = []
  await page.reload()
  await expect(page.getByText('Для этого заказа пока нет доступного способа оплаты.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Перейти к оплате' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Отменить заказ', exact: true }).click()
  await expect(page.getByText('Заказ отменён. Резерв снят.')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Заказ отменён. Резерв снят.')).toBeVisible()
  expect(posted.filter(row => row.endpoint.endsWith('/cancel'))).toHaveLength(1)
  expect(posted.filter(row => row.endpoint.endsWith('/payment'))).toHaveLength(0)
  expect(legacyReads).toBe(0)
})
