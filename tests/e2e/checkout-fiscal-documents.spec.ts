import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { expect, test, type BrowserContext } from '@playwright/test'

const adapters = '/internal/v1/storefront/checkout-adapters'
const orderId = 'order-synthetic-28'
const checkoutPath = '/checkout/return?order_id=' + orderId
const fiscalPath = `/api/orders/${orderId}/checkout/adapters/fiscal-documents`
const guestSession = 'g'.repeat(43)
const email = 'fiscal-owner@example.test'
const hidden = 'private-provider-fixture@example.test'
const ownerToken = 'synthetic-fiscal-owner'
const paymentId = '11111111-1111-4111-8111-111111111111'
const refundId = '44444444-4444-4444-8444-444444444444'
const choice = {
  profile_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  profile_version: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  method_id: 'card',
}
const money = { currency: 'RUB', minor_units: 159600, scale: 2 }
const refundMoney = { ...money, minor_units: 39900 }
const confirmation = {
  status: 'confirmed', accepted_at: '2026-12-28T02:00:00Z', sale_terms_version: 'terms-synthetic',
}
const document = (id: string, purpose: string, registration: string, delivery: string) => ({
  document_id: id, payment_operation_id: paymentId, purpose,
  refund_operation_id: purpose === 'refund' ? refundId : null,
  money: purpose === 'refund' ? refundMoney : money, registration_status: registration, delivery_status: delivery,
  provider_payload: { email: hidden },
})
let paid: boolean
let fiscalMode: 'current' | 'legacy' | 'denied' | 'wrong-order' | 'wrong-payment' | 'blocked'
let paymentStarts: number
let fiscalReads: number

const core = createServer(async (req, res) => {
  const path = new URL(req.url!, 'http://fixture.test').pathname
  const respond = (status: number, data?: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(
    data === undefined ? undefined : JSON.stringify(data))
  const fail = (status: number, code: string) => respond(status, { error: { code, detail: hidden } })
  const signedOwner = req.headers.authorization === 'Bearer ' + ownerToken
  const ownsOrder = req.headers.host === '127.0.0.1' &&
    (signedOwner || (!req.headers.authorization && req.headers['x-guest-order-session'] === guestSession))
  if (path === '/api/v1/meta/auth-config') return respond(200, { auth_mode: 'otp', oauth_providers: [] })
  if (path === '/api/v1/auth/login') {
    let chunks = ''
    for await (const chunk of req) chunks += chunk
    const input = JSON.parse(chunks)
    return respond(200, { access_token: input.email === email ? ownerToken : 'synthetic-fiscal-other', expires_in: 900 })
  }
  if (path === '/api/v1/auth/me') return respond(200, { email: signedOwner ? email : 'other@example.test' })
  if (path === '/api/v1/cart') return respond(200, { id: 'basket', total: 0, items: [] })
  if (path === '/api/v1/orders/' + orderId) {
    return signedOwner && ownsOrder ? respond(200, {
      id: orderId, status: 'new', total: 1596, currency: 'RUB', money,
      items: [{ offer_id: 'synthetic-offer', qty: 1, price: 1596 }],
    }) : fail(404, 'order_not_found')
  }
  if (path === adapters) return respond(200, { contract: 'checkout-adapter/v1', choices: [{
    ...choice, title: 'Учебный профиль', mode: 'test', kind: 'payment', currency: 'RUB', country: 'RU',
    methods: [{ id: 'card', title: 'Карта' }],
  }] })
  const prefix = adapters + '/orders/' + orderId
  if (!path.startsWith(prefix + '/')) return respond(404)
  if (!ownsOrder) return fail(404, 'order_not_found')
  if (path === prefix + '/fiscal-documents') {
    fiscalReads++
    if (fiscalMode === 'denied') return fail(404, 'order_not_found')
    if (fiscalMode === 'legacy') return respond(404)
    const settlement = document('33333333-3333-4333-8333-333333333333', 'settlement', 'pending', 'pending')
    const documents = paid ? [
      document('22222222-2222-4222-8222-222222222222', 'prepayment', 'registered', 'unknown'),
      fiscalMode === 'blocked' ? { ...settlement, money: null, delivery_status: 'unknown',
        registration_status: 'unknown', reconciliation_required: true } : settlement,
      document('55555555-5555-4555-8555-555555555555', 'refund', 'failed', 'failed'),
    ] : []
    if (fiscalMode === 'wrong-payment' && documents.length) documents[0].payment_operation_id = refundId
    return respond(200, {
      order_id: fiscalMode === 'wrong-order' ? 'another-order' : orderId, confirmation,
      payment: paid ? { operation_id: paymentId, status: 'succeeded', money, provider_external_id: hidden } : null,
      documents, customer_email: hidden,
    })
  }
  if (path === prefix + '/shipments') return respond(200, { shipments: [] })
  if (path === prefix + '/summary') return respond(200, { order_id: orderId, status: 'new',
    reservation_state: 'held', can_start_payment: true, money })
  if (path === prefix + '/payment' && req.method === 'POST') {
    paymentStarts++
    paid = true
    return fail(502, 'synthetic_lost_payment_response')
  }
  if (path === prefix + '/payment') {
    if (!paid) return fail(404, 'checkout_adapter_operation_not_found')
    return respond(200, { ...choice, order_id: orderId, operation_id: paymentId, status: 'succeeded',
      money, receipt_status: 'succeeded',
      refund_summary: { currency: 'RUB', refunded_amount: '399.00', pending_amount: '0.00' },
      refunds: [{ refund_id: refundId, status: 'succeeded', money: refundMoney, receipt_status: 'cancelled' }],
    })
  }
  return respond(404)
})

function scopedGuestCookie(host = '127.0.0.1', shop = 'test-shop') {
  return 'sf_guest_order_' + createHash('sha256').update(JSON.stringify([host, shop, orderId])).digest('hex')
}

function useGuest(context: BrowserContext, origin: string, token = guestSession) {
  return context.addCookies([{ name: scopedGuestCookie(), value: token, domain: new URL(origin).hostname,
    path: '/api/orders', httpOnly: true, sameSite: 'Lax' }])
}

async function signIn(context: BrowserContext, buyer: string) {
  const result = await context.request.post('/api/auth/otp/verify', {
    headers: { 'x-requested-with': 'storefront' }, data: { email: buyer, otp: '1257' },
  })
  expect(result.status()).toBe(200)
}

test.beforeAll(async () => new Promise<void>(resolve => core.listen(3202, '127.0.0.1', resolve)))
test.afterAll(async () => new Promise<void>(resolve => core.close(() => resolve())))
test.beforeEach(async ({ context, baseURL }) => {
  paid = false
  fiscalMode = 'current'
  paymentStarts = 0
  fiscalReads = 0
  await context.route('**/*', route =>
    new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort())
})

for (const width of [390, 1440]) {
  test(`гость восстанавливает оплату и видит отдельные документы при ширине ${width}`, async ({ page, context, baseURL }) => {
    await useGuest(context, baseURL!)
    await page.setViewportSize({ width, height: 900 })
    await page.goto(checkoutPath)
    await expect(page.getByRole('region', { name: 'Подтверждение заказа' })).toContainText('Заказ подтверждён')
    await expect(page.getByRole('heading', { name: 'Фискальные документы' })).toHaveCount(0)
    await expect(page.getByText('Оплата подтверждена', { exact: true })).toHaveCount(0)
    await page.getByRole('radio', { name: /Карта/ }).check()
    await page.getByRole('button', { name: 'Перейти к оплате' }).click()
    const payment = page.getByRole('region', { name: 'Оплата заказа' })
    await expect(payment.getByRole('alert')).toContainText('Не удалось подтвердить результат оплаты')
    await expect(page.getByRole('button', { name: 'Перейти к оплате' })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Фискальные документы' })).toHaveCount(0)
    expect(paymentStarts).toBe(1)

    await page.getByRole('button', { name: 'Обновить статус оплаты' }).click()
    const documents = page.getByRole('region', { name: 'Фискальные документы' })
    await expect(payment.getByText('Оплата подтверждена', { exact: true })).toBeVisible()
    await expect(payment.getByText('Частичный возврат')).toBeVisible()
    await expect(payment.getByText('Возврат 399.00 RUB · Возвращён')).toBeVisible()
    await expect(documents.getByRole('listitem')).toHaveCount(3)
    const prepayment = documents.getByRole('listitem').filter({ hasText: 'Чек предоплаты' })
    await expect(prepayment).toContainText('1596.00 RUB')
    await expect(prepayment).toContainText('Зарегистрирован')
    await expect(prepayment).toContainText('Доставка не подтверждена')
    await expect(documents.getByRole('listitem').filter({ hasText: 'Чек зачёта предоплаты' })).toContainText('Ожидает регистрации')
    await expect(documents.getByRole('listitem').filter({ hasText: 'Чек возврата' })).toContainText('Не удалось зарегистрировать')
    await expect(documents.getByRole('listitem').filter({ hasText: 'Чек возврата' })).toContainText('Не удалось доставить')
    await expect(documents.getByRole('link')).toHaveCount(0)
    await expect(page.locator('body')).not.toContainText(hidden)
    await expect(payment.getByText('Чек оплаты · Зарегистрирован')).toHaveCount(0)

    const readsBeforeLanguageChange = fiscalReads
    await page.getByRole('button', { name: 'RU', exact: true }).click()
    await expect(page.getByRole('region', { name: 'Order confirmation' })).toContainText('Order confirmed')
    await expect(page.getByRole('region', { name: 'Order payment' })).toContainText('Payment confirmed')
    await expect(page.getByRole('region', { name: 'Order payment' })).toContainText('Partial refund')
    const english = page.getByRole('region', { name: 'Fiscal documents' })
    await expect(english.getByRole('listitem')).toHaveCount(3)
    await expect(english).toContainText('Delivery unconfirmed')
    await expect(english).toContainText('Registration failed')
    expect(fiscalReads).toBe(readsBeforeLanguageChange)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)

    await page.reload()
    await expect(english.getByRole('listitem')).toHaveCount(3)
    expect(paymentStarts).toBe(1)
  })
}

test('BFF проверяет магазин и владельца, фильтрует ответ и отвергает POST', async ({ context, browser, baseURL, page }) => {
  paid = true
  const nobody = await context.request.get(fiscalPath)
  expect(nobody.status()).toBe(401)
  expect(fiscalReads).toBe(0)
  await useGuest(context, baseURL!, 'u'.repeat(43))
  const otherGuest = await context.request.get(fiscalPath)
  expect(otherGuest.status()).toBe(404)
  expect(await otherGuest.text()).not.toContain(hidden)
  await useGuest(context, baseURL!)
  const owner = await context.request.get(fiscalPath)
  expect(owner.status()).toBe(200)
  expect(owner.headers()['cache-control']).toBe('private, no-store')
  const record = await owner.json()
  expect(record.order_id).toBe(orderId)
  expect(record.documents).toHaveLength(3)
  expect(JSON.stringify(record)).not.toContain(hidden)
  expect(record.payment).not.toHaveProperty('operation_id')
  expect(record.documents[0]).not.toHaveProperty('payment_operation_id')

  const otherShop = 'http://localhost:3201'
  await context.addCookies([{ name: scopedGuestCookie('localhost', 'other-shop'), value: guestSession,
    domain: 'localhost', path: '/api/orders', httpOnly: true }])
  const foreign = await context.request.get(otherShop + fiscalPath)
  expect(foreign.status()).toBe(404)
  expect(foreign.headers()['cache-control']).toBe('private, no-store')

  const method = await context.request.post(fiscalPath, { headers: { 'x-requested-with': 'storefront' } })
  expect(method.status()).toBe(405)
  expect(method.headers().allow).toBe('GET')
  expect(paymentStarts).toBe(0)
  for (const bad of ['wrong-order', 'wrong-payment'] as const) {
    fiscalMode = bad
    const rejected = await context.request.get(fiscalPath)
    expect(rejected.status()).toBe(502)
    expect(await rejected.text()).not.toContain(hidden)
  }
  fiscalMode = 'current'

  const signed = await browser.newContext({ baseURL })
  try {
    await signed.route('**/*', route =>
      new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort())
    await signIn(signed, email)
    const buyerPage = await signed.newPage()
    await buyerPage.goto('/orders/' + orderId)
    await expect(buyerPage.getByRole('region', { name: 'Фискальные документы' })).toBeVisible()
    await signIn(signed, 'other@example.test')
    expect((await signed.request.get(fiscalPath)).status()).toBe(404)
    await buyerPage.reload()
    await expect(buyerPage.getByRole('region', { name: 'Фискальные документы' })).toHaveCount(0)
  } finally {
    await signed.close()
  }

  await page.goto(checkoutPath)
  await expect(page.getByRole('region', { name: 'Фискальные документы' })).toBeVisible()
  fiscalMode = 'blocked'
  await page.getByRole('button', { name: 'Обновить статус оплаты' }).click()
  const settlement = page.getByRole('listitem').filter({ hasText: 'Чек зачёта предоплаты' })
  await expect(settlement).toContainText('Требуется сверка документа')
  await expect(settlement).not.toContainText('1596.00 RUB')
  await expect(page.getByText('Оплата подтверждена', { exact: true })).toBeVisible()
  fiscalMode = 'denied'
  await page.getByRole('button', { name: 'Обновить статус оплаты' }).click()
  await expect(page.getByRole('region', { name: 'Фискальные документы' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Подтверждение заказа' })).toHaveCount(0)
})

test('старый Core без проекции сохраняет прежнюю оплату и скалярные чеки', async ({ page, context, baseURL }) => {
  paid = true
  fiscalMode = 'legacy'
  await useGuest(context, baseURL!)
  await page.goto(checkoutPath)
  await expect(page.getByText('Оплата подтверждена', { exact: true })).toBeVisible()
  await expect(page.getByText('Чек оплаты · Зарегистрирован')).toBeVisible()
  await expect(page.getByText('Возврат 399.00 RUB · Возвращён · Чек возврата: Регистрация отменена')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Фискальные документы' })).toHaveCount(0)
})
