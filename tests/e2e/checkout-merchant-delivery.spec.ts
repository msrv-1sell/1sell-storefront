import { createServer } from 'node:http'
import { expect, test, type BrowserContext } from '@playwright/test'

const adapterPath = '/internal/v1/storefront/checkout-adapters'
const choice = {
  profile_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  profile_version: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  method_id: 'door',
}
const email = 'merchant-buyer@example.test'
const bearer = 'Bearer synthetic-merchant-buyer'
const offer = { offer_id: 'merchant-fixture', title: 'Учебный товар', qty: 1 }
const documents = Object.fromEntries(['offer','payment','delivery','returns'].map(k => [k, 'https://docs.example.test/' + k]))
const terms = { tenant_id: 'test-shop', version: 'terms-a', document_url: documents.offer, sale_settings: {
  seller: { name: 'Учебный магазин', inn: '0000000000', registrationNumber: '0000000000000', address: 'Город',
    email: 'shop@example.test' },
  documents, shipping: { pickup: 'Пункт магазина', delivery: { fee: '0.00', description: null } },
} }

let currency: 'RUB' | 'JPY'
let subtotal: number
let scenario: 'price' | 'address' | 'access'
let addressEdited: boolean
let hasAddress: boolean
let buyerConfirmed: boolean
let orderAttempts: Record<string, unknown>[]
let quoteAttempts: Record<string, unknown>[]
let currentOrder: string
let quoteSequence: number

const core = createServer(async (req, res) => {
  const respond = (status: number, data?: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(
    data === undefined ? undefined : JSON.stringify(data))
  const path = new URL(req.url!, 'http://fixture.test').pathname
  const owner = req.headers.authorization === bearer
  const money = (minor_units: number) => ({ currency, minor_units, scale: currency === 'RUB' ? 2 : 0 })
  const acceptedMoney = money(currency === 'RUB' ? 150000 : 1320)
  const accepted = { id: currentOrder, status: 'new', total: currency === 'RUB' ? 1500 : 1320,
    currency: null, money: acceptedMoney }

  if (path === '/api/v1/meta/sale-terms') return respond(200, terms)
  if (path === '/api/v1/meta/auth-config') return respond(200, { auth_mode: 'otp', oauth_providers: [] })
  if (path === '/api/v1/meta/address-config') return respond(200, { enabled: false })
  if (path === '/api/v1/auth/login') {
    return respond(200, { access_token: bearer.slice('Bearer '.length), expires_in: 900 })
  }
  if (path === '/api/v1/auth/me') return respond(owner ? 200 : 401, owner ? { email } : undefined)
  if (path === '/api/v1/account/addresses') {
    if (!owner) return respond(401)
    return respond(200, hasAddress ? [101, 102].map((id, idx) => ({
      id, country: currency === 'RUB' ? 'RU' : 'JP', city: 'Учебный город', street: 'Учебная', house: String(idx + 1),
      display: id === 102 && addressEdited ? 'Обновлённый адрес 2' : 'Сохранённый адрес ' + (idx + 1),
      updated_at: id === 102 && addressEdited ? '2026-01-02T00:00:00Z' : '2026-01-01T00:00:00Z',
    })) : [])
  }
  if (path === '/api/v1/account/orders') {
    return owner ? respond(200, currentOrder ? [accepted] : [
      { id: 'legacy-order', status: 'new', total: 199.9, currency: 'RUB' },
      { id: 'malformed-order-money', status: 'new', total: 1200, currency: 'JPY', money: { ...acceptedMoney, minor_units: -1 } },
    ]) : respond(401)
  }
  if (currentOrder && path === '/api/v1/orders/' + currentOrder && req.method === 'GET') {
    const price = subtotal / (currency === 'RUB' ? 100 : 1)
    return owner ? respond(200, { ...accepted, items: [{ ...offer, price }] }) : respond(404)
  }
  if (path === '/api/v1/orders/legacy-order') {
    return owner ? respond(200, { id: 'legacy-order', status: 'new', total: 199.9, currency: 'RUB',
      items: [{ ...offer, price: 199.9 }] }) : respond(404)
  }
  if (path === '/api/v1/cart') {
    res.setHeader('ETag', 'W/"1"')
    return req.method === 'DELETE' ? respond(204) : respond(200, {
      id: 'basket', total: subtotal, money: money(subtotal),
      items: [{ ...offer, unit_money: money(subtotal), line_money: money(subtotal) }],
    })
  }
  if (path === adapterPath) return respond(200, { contract: 'checkout-adapter/v1', choices: buyerConfirmed ? [{
    profile_id: choice.profile_id, profile_version: choice.profile_version, title: 'Магазин', mode: 'live',
    kind: 'shipping', currency, address_source: 'saved_account',
    methods: [{ id: 'door', title: 'Собственная доставка', delivery_mode: 'door' }],
  }] : [] })
  if (path.endsWith('/shipping/quotes')) {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const body = JSON.parse(raw)
    quoteAttempts.push(body)
    if (!owner || !buyerConfirmed) return respond(401)
    if (![101, 102].includes(body.destination?.address_id)) {
      return respond(404, { error: { code: 'shipping_merchant_address_not_found', message: 'private fixture diagnostic' } })
    }
    const fee = currency === 'JPY' ? 120 : subtotal >= 150000 ? 0 : 42599
    return respond(200, { ...choice, quote_id: 'v1a_merchant-fixture-' + ++quoteSequence, delivery_mode: 'door', points: [],
      money: money(fee), subtotal_money: money(subtotal), total_money: money(subtotal + fee),
      eta: { min_days: 1, max_days: 2 }, expires_at: new Date(Date.now() + 60_000).toISOString(),
    })
  }
  if (path === '/api/v1/orders' && req.method === 'POST') {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const body = JSON.parse(raw)
    orderAttempts.push(body)
    if (!owner) return respond(401)
    if (orderAttempts.length === 1) {
      if (scenario === 'price') subtotal = 150000
      if (scenario === 'address') addressEdited = true
      return respond(409, { error: { code: scenario === 'price' ? 'checkout_shipping_quote_price_changed'
        : 'checkout_shipping_quote_address_changed', message: 'private order diagnostic' } })
    }
    currentOrder = body.id
    return respond(201, { id: currentOrder, status: 'new', total: currency === 'RUB' ? 1500 : 1320, currency })
  }
  if (owner && path.endsWith('/' + currentOrder + '/payment')) {
    return respond(404, { error: { code: 'checkout_adapter_operation_not_found' } })
  }
  if (owner && currentOrder && path === adapterPath + '/orders/' + currentOrder + '/summary') {
    return respond(200, { order_id: currentOrder, status: 'new', reservation_state: 'held',
      money: acceptedMoney, can_start_payment: true })
  }
  return respond(404)
})

async function signIn(context: BrowserContext, origin: string) {
  const response = await context.request.post(origin + '/api/auth/otp/verify', {
    headers: { 'x-requested-with': 'storefront' }, data: { email, otp: '1257' },
  })
  expect(response.status()).toBe(200)
  return (await response.json()).session.revision as string
}

test.beforeAll(async () => new Promise<void>(resolve => core.listen(3202, '127.0.0.1', resolve)))
test.afterAll(async () => new Promise<void>(resolve => core.close(() => resolve())))
test.beforeEach(async ({ context, baseURL }) => {
  currency = 'RUB'
  subtotal = 149999
  scenario = 'access'
  addressEdited = false
  hasAddress = true
  buyerConfirmed = true
  orderAttempts = []
  quoteAttempts = []
  currentOrder = ''
  quoteSequence = 0
  await context.route('**/*', route =>
    new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort())
})

for (const width of [390, 1440]) {
  test(`сохранённый адрес, точный тариф и явный пересчёт при ширине ${width}`, async ({ page, context, baseURL }) => {
    scenario = width === 390 ? 'price' : 'address'
    if (scenario === 'address') {
      currency = 'JPY'
      subtotal = 1200
    }
    await signIn(context, baseURL!)
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/checkout')
    await expect(page.getByRole('radio', { name: 'Доставка по адресу' })).toBeVisible()
    await expect(page.getByRole('radio', { name: 'Самовывоз' })).toBeVisible()
    await page.getByRole('radio', { name: /Собственная доставка/ }).check()
    const address = page.getByLabel('Сохранённый адрес доставки')
    await address.selectOption('101')
    const calculate = page.getByRole('button', { name: 'Рассчитать доставку', exact: true })
    await calculate.click()
    await expect(page.getByText('Срок доставки — 1–2 дня', { exact: true })).toBeVisible()
    const fee = currency === 'RUB' ? 'Доставка 425.99 RUB' : 'Доставка 120 JPY'
    await expect(page.getByText(fee, { exact: true })).toBeVisible()
    await address.selectOption('102')
    await expect(page.getByText(fee, { exact: true })).toHaveCount(0)
    const submit = page.getByRole('button', { name: 'Создать заказ', exact: true })
    await expect(submit).toBeDisabled()
    await calculate.click()
    await expect(page.getByText(currency === 'RUB' ? 'Итого с доставкой 1925.98 RUB' : 'Итого с доставкой 1320 JPY')).toBeVisible()
    expect(quoteAttempts.map(row => row.destination)).toEqual([{ address_id: 101 }, { address_id: 102 }])
    await expect(page.getByLabel('Адрес получателя', { exact: true })).toHaveCount(0)
    await page.getByRole('checkbox', { name: /Принимаю оферту/ }).check()
    await submit.click()
    await expect(page.getByText(scenario === 'price' ? /Цены изменились/ : /Сохранённый адрес изменился/)).toBeVisible()
    await expect(submit).toBeDisabled()
    await expect(page.getByText('private order diagnostic')).toHaveCount(0)
    expect(orderAttempts).toHaveLength(1)
    if (scenario === 'address') {
      await expect(address.locator('option[value="102"]')).toHaveText('Обновлённый адрес 2')
    }
    await calculate.click()
    if (scenario === 'price') {
      await expect(page.getByText('Бесплатная доставка', { exact: true })).toBeVisible()
      await expect(page.getByText('Итого с доставкой 1500.00 RUB')).toBeVisible()
    } else await expect(page.getByText('Итого с доставкой 1320 JPY')).toBeVisible()
    await expect(page.getByText('Срок доставки — 1–2 дня', { exact: true })).toBeVisible()
    expect(orderAttempts).toHaveLength(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    await submit.click()
    await expect(page).toHaveURL(/\/checkout\/return\?order_id=/)
    expect(orderAttempts).toHaveLength(2)
    expect(orderAttempts.map(row => row.shipping_quote_id)).toEqual(['v1a_merchant-fixture-2', 'v1a_merchant-fixture-3'])
    for (const body of orderAttempts) {
      expect(body.fulfillment_method).toBe('carrier')
      for (const field of ['recipient_name', 'recipient_phone', 'recipient_address', 'shipping', 'shipping_address_id',
        'pickup_point_code', 'destination', 'fee', 'total', 'guest_email', 'guest_phone']) expect(body).not.toHaveProperty(field)
    }
    expect(currentOrder).toMatch(/^web-[0-9a-f]{32}$/)
    const total = currency === 'RUB' ? '1500.00 RUB' : '1320 JPY'
    for (const readWidth of [390, 1440]) {
      await page.setViewportSize({ width: readWidth, height: 900 })
      await page.goto('/account')
      const link = page.getByRole('link', { name: '#' + currentOrder })
      await expect(link.locator('..')).toHaveText('#' + currentOrder + ' — new — ' + total)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(readWidth)
      await link.click()
      const heading = page.getByRole('heading', { name: 'Заказ #' + currentOrder })
      await expect(heading).toBeVisible()
      await expect(page.getByText('Статус: new; Сумма: ' + total, { exact: true })).toBeVisible()
      await expect(page.getByText('Сумма заказа ' + total, { exact: true })).toBeVisible()
      await expect(page.getByText('Кол-во: 1 | Цена: ' + (currency === 'RUB' ? '1500.00 RUB' : '1200 JPY'),
        { exact: true })).toBeVisible()
      expect(await heading.evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(await heading.evaluate(element => element.clientWidth))
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(readWidth)
    }
  })
}

test('история сохраняет формат старого заказа и игнорирует некорректную точную сумму', async ({ context, page, baseURL }) => {
  await signIn(context, baseURL!)
  await page.goto('/account')
  await expect(page.getByRole('link', { name: '#legacy-order' }).locator('..')).toHaveText('#legacy-order — new — 199.9 RUB')
  await expect(page.getByRole('link', { name: '#malformed-order-money' }).locator('..')).toHaveText('#malformed-order-money — new — 1200 JPY')
  await page.getByRole('link', { name: '#legacy-order' }).click()
  await expect(page.getByText('Кол-во: 1 | Цена: 199.9', { exact: true })).toBeVisible()
})

test('гость, отсутствующая адресная книга и чужой адрес не дают собственную доставку', async ({ context, page, baseURL }) => {
  const read = () => context.request.get('/api/checkout/adapters')
  const quote = (address_id: number, headers: Record<string, string>) =>
    context.request.post('/api/checkout/adapters/quotes', { headers: { 'x-requested-with': 'storefront', ...headers },
      data: { ...choice, destination: { address_id }, items: [{ offer_id: offer.offer_id, qty: 1 }] } })
  await page.goto('/checkout')
  await expect(page.getByRole('radio', { name: /Собственная доставка/ })).toHaveCount(0)
  expect(await (await read()).json()).toEqual({ methods: [] })
  expect((await quote(101, { authorization: bearer })).status()).toBe(401)
  expect(quoteAttempts).toHaveLength(0)
  const revision = await signIn(context, baseURL!)
  buyerConfirmed = false
  expect(await (await read()).json()).toEqual({ methods: [] })
  expect((await quote(101, { 'x-storefront-buyer': revision })).status()).toBe(401)
  buyerConfirmed = true
  hasAddress = false
  await page.reload()
  await expect(page.getByRole('radio', { name: /Собственная доставка/ })).toHaveCount(0)
  expect(await (await read()).json()).toEqual({ methods: [] })
  hasAddress = true
  expect((await quote(101, { 'x-storefront-buyer': 'another-session' })).status()).toBe(409)
  const forbidden = await quote(999, { 'x-storefront-buyer': revision })
  expect(forbidden.status()).toBe(404)
  expect(await forbidden.json()).toEqual({ error: 'shipping_quote_rejected' })
  expect(quoteAttempts).toHaveLength(2)
})
