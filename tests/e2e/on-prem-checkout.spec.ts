import { setBuyerCookie } from './buyer-fixture'
import { expect, test } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'

const origin = 'http://127.0.0.1:3411'
const offer = { offer_id: 'sample-offer', title: 'Учебный товар', qty: 1, price: 250 }
const carts = new Map<string, { id: string; items: typeof offer[]; version: number }>()
let orderId: string | undefined
let acceptedPayload: unknown
let legacyBindingSupported = true
let legacyGuest: string | undefined
const checkoutKeys: string[] = []
let orderReads = 0
let legacyPaymentCalls = 0
let storefront: ChildProcess
const buyerPaymentOrder = 'verified-buyer-order'
const unpaidOrder = 'unpaid-buyer-order'
const legacySecret = 'synthetic-technical-marker'
const checkoutSecret = 'a'.repeat(64)
let protectedStatus = 'new'
let rejectStock = false
let rejectGuestCancel = false
let guestCancelCalls = 0
const instructions = 'Синтетическое назначение перевода'
const originalDeadline = '2026-12-24T05:10:35.451230+00:00'
let optionsVersion = 1
let optionsUnavailable = false
let allowTransfer = false
let packed = false
let confirmed = false
const protectedCalls: { key: string | undefined; session: string | undefined; buyer: string | undefined; payload: Record<string, unknown> }[] = []
const acceptedCalls = new Map<string, typeof protectedCalls[number]>()

function paymentFor(call: typeof protectedCalls[number]) {
  const transfer = call.payload.payment_method === 'bank_transfer'
  return {
    method: call.payload.payment_method, settings_version: call.payload.payment_settings_version,
    reserve_hours: transfer ? 72 : 24, reserve_until: originalDeadline,
    reservation_state: protectedStatus === 'cancelled' ? 'expired' : protectedStatus === 'released' ? 'released'
      : packed ? 'consumed' : 'active',
    status: confirmed ? 'confirmed' : 'pending', require_confirmation_before_packing: transfer,
    amount: '250.00', currency: 'RUB', confirmed_at: confirmed ? '2026-12-21T05:10:35+00:00' : null,
    instructions: transfer ? instructions : null,
  }
}

const core = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://core.test')
  const json = (status: number, body: unknown) =>
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  const body = async () => {
    let data = ''
    for await (const chunk of req) data += chunk
    return JSON.parse(data)
  }
  switch (url.pathname) {
    case '/internal/on-prem/checkout-options':
      if (req.method !== 'GET' || req.headers['x-1sell-checkout-secret'] !== checkoutSecret) return json(404, {})
      if (optionsUnavailable) return json(503, {})
      return json(200, {
        version: optionsVersion,
        methods: [
          { method: 'on_receipt', reserve_hours: 24 },
          ...(allowTransfer ? [{ method: 'bank_transfer', reserve_hours: 72 }] : []),
        ],
      })
    case '/internal/on-prem/checkout': {
      if (req.method !== 'POST' || req.headers['x-1sell-checkout-secret'] !== checkoutSecret) return json(404, {})
      const payload = await body()
      const key = req.headers['idempotency-key']
      const session = req.headers['x-guest-order-session']
      const buyer = req.headers.authorization
      const call = { key: String(key ?? ''), session: session?.toString(), buyer, payload }
      protectedCalls.push(call)
      if (key !== payload.id || (buyer ? Boolean(session) : !/^[\w-]{43}$/.test(String(session)))) return json(422, {})
      if (buyer && buyer !== 'Bearer valid-protected-buyer') return json(401, {})
      const existing = acceptedCalls.get(call.key)
      if (existing && JSON.stringify(call) !== JSON.stringify(existing)) return json(409, { detail: { code: 'on_prem_checkout_conflict' } })
      if (!existing && optionsVersion !== payload.payment_settings_version) {
        return json(409, { detail: { code: 'manual_payment_settings_changed' } })
      }
      if (!existing && payload.payment_method === 'bank_transfer' && !allowTransfer) {
        return json(409, { detail: { code: 'manual_payment_method_unavailable' } })
      }
      if (rejectStock) return json(422, { error: { code: 'insufficient_stock' } })
      acceptedCalls.set(call.key, call)
      return json(201, { id: payload.id, status: protectedStatus, channel: 'web', total: 250, manual_payment: paymentFor(call) })
    }
    case '/api/v1/auth/me': {
      const token = req.headers.authorization?.slice(7)
      const emails: Record<string, string> = {
        'synthetic-order-owner': 'owner@example.test', 'valid-protected-buyer': 'buyer@example.test',
        'another-buyer': 'other@example.test', 'different-buyer': 'other@example.test',
      }
      return token && emails[token] ? json(200, { email: emails[token] }) : json(401, {})
    }
    case '/api/v1/meta/appearance': return json(200, { version: null, settings: null })
    case '/api/v1/meta/sale-terms': return json(200, { tenant_id: 'default', version: null, document_url: null })
    case '/api/v1/meta/address-config': return json(200, { enabled: false })
    case '/api/v1/checkout/providers': return json(200, { payment: null, shipping: [] })
    case '/api/v1/cart':
    case '/api/v1/cart/items': {
      const token = /^guest_token=([a-f0-9]{32})$/.exec(req.headers.cookie ?? '')?.[1]
      if (req.method === 'DELETE') {
        const cart = token ? carts.get(token) : undefined
        if (!cart) return json(404, { error: 'cart_not_found' })
        if (req.headers['if-match'] !== `W/"${cart.version}"`) return json(409, { error: 'etag_mismatch' })
        cart.items = []
        cart.version++
        return res.writeHead(204).end()
      }
      const legacyId = url.searchParams.get('cart_id')
      const legacy = legacyId && [...carts].find(([, cart]) => cart.id === legacyId)
      const session = legacy ? legacy[0] : token ?? randomUUID().replaceAll('-', '')
      let cart = carts.get(session)
      if (!cart) {
        cart = { id: `cart-${randomUUID()}`, version: 1, items: [] }
        carts.set(session, cart)
      }
      if (!token || legacy) res.setHeader('Set-Cookie', `guest_token=${session}; HttpOnly; Path=/; SameSite=Lax`)
      if (req.method === 'POST') {
        if ((await body()).offer_id !== offer.offer_id) return json(422, {})
        cart.items = [offer]
        cart.version++
      }
      res.setHeader('ETag', `W/"${cart.version}"`)
      return json(req.method === 'POST' ? 201 : 200, { id: cart.id, items: cart.items, total: cart.items.length * offer.price })
    }
    case '/api/v1/orders': {
      if (req.method !== 'POST') return json(405, {})
      const order = await body()
      if (order.items?.[0]?.offer_id !== offer.offer_id || order.sale_terms_acceptance) return json(422, {})
      const key = req.headers['idempotency-key']
      const receivedGuest = req.headers['x-guest-order-session']
      const bound = legacyBindingSupported && typeof receivedGuest === 'string' && !order.id
      if (typeof key !== 'string' || (!bound && key !== order.id)) return json(422, {})
      checkoutKeys.push(key)
      if (orderId && (JSON.stringify(order) !== JSON.stringify(acceptedPayload) || legacyGuest !== (bound ? receivedGuest : undefined))) return json(409, {})
      if (!orderId) {
        orderId = bound ? 'order-000000000001' : order.id
        acceptedPayload = order
        legacyGuest = bound ? receivedGuest : undefined
      }
      if (legacyGuest) res.setHeader('X-Guest-Order-Session', legacyGuest)
      return json(201, { id: orderId, status: 'new', total: offer.price, client_secret: legacySecret })
    }
    default:
      const guestRead = /^\/internal\/on-prem\/orders\/([^/]+)\/checkout-result$/.exec(url.pathname)
      if (guestRead && legacyBindingSupported) {
        const id = guestRead[1]
        const guest = req.headers['x-guest-order-session']
        const managed = acceptedCalls.get(id)
        if (!req.headers.authorization && guest && ((id === orderId && guest === legacyGuest) || guest === managed?.session)) {
          return json(200, { id, status: 'new', total: 250, currency: null, can_cancel: false })
        }
        return json(404, { error: { code: 'checkout_result_not_found' } })
      }
      if (url.pathname.startsWith('/internal/on-prem/orders/')) {
        const id = /^\/internal\/on-prem\/orders\/(web-[^/]+)\/manual-payment$/.exec(url.pathname)?.[1]
        const order = id && acceptedCalls.get(id)
        if (req.method !== 'GET' || req.headers['x-1sell-checkout-secret'] !== checkoutSecret || !order ||
            order.buyer !== req.headers.authorization || order.session !== req.headers['x-guest-order-session']) return json(404, {})
        return json(200, { order_id: id, manual_payment: paymentFor(order) })
      }
      if (url.pathname.endsWith('/cancel') && req.method === 'POST') {
        const id = /^\/api\/v1\/orders\/(web-[^/]+)\/cancel$/.exec(url.pathname)?.[1]
        const guest = protectedCalls.find(call => call.key === id && !!call.session)
        if (!guest || req.headers['x-guest-order-session'] !== guest.session || req.headers.authorization) return json(404, {})
        guestCancelCalls++
        if (rejectGuestCancel || confirmed) {
          packed = true
          return json(409, {})
        }
        protectedStatus = 'released'
        return json(200, { id, status: 'cancelled' })
      }
      if (url.pathname.startsWith('/api/v1/payments/')) {
        legacyPaymentCalls++
        return json(200, { status: 'succeeded', client_secret: legacySecret })
      }
      if (url.pathname.startsWith('/api/v1/orders/')) {
        orderReads++
        const id = url.pathname.split('/').at(-1)
        const order = id && acceptedCalls.get(id)
        if (order && order.buyer && req.headers.authorization === order.buyer) {
          return json(200, { id, status: packed ? 'packed' : 'new', total: 250 })
        }
        if (req.headers.authorization === 'Bearer synthetic-order-owner') {
          if (url.pathname === '/api/v1/orders/' + buyerPaymentOrder) {
            return json(200, { id: buyerPaymentOrder, status: 'paid', payment_status: 'succeeded', total: 250 })
          }
          if (url.pathname === '/api/v1/orders/' + unpaidOrder) {
            return json(200, { id: unpaidOrder, status: 'paid', payment_status: 'pending', total: 250 })
          }
          return json(404, { error: legacySecret })
        }
        return json(401, {})
      }
      return json(404, {})
  }
})

async function startStorefront(enableCheckout = false) {
  storefront = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', '3411'], {
    env: { ...process.env, CORE_API_BASE_URL: 'http://127.0.0.1:3412/api/v1/',
      SAAS_VERIFIED_DOMAINS: undefined, SAAS_SELF_SERVICE_DOMAIN: undefined, SAAS_LEGAL_MODE: 'pilot', STORE_SALE_TERMS: '{}',
      ON_PREM_CHECKOUT_ENABLED: enableCheckout ? '1' : undefined, ON_PREM_CHECKOUT_SECRET: enableCheckout ? checkoutSecret : undefined },
    stdio: 'ignore',
  })
  await expect.poll(async () => {
    try { return (await fetch(origin + '/favicon.svg')).status } catch { return 0 }
  }, { timeout: 15_000 }).toBe(200)
}

async function stopStorefront() {
  if (storefront?.exitCode === null && storefront.signalCode === null) {
    const exited = once(storefront, 'exit')
    storefront.kill('SIGTERM')
    await exited
  }
}

test.beforeAll(async () => {
  core.listen(3412, '127.0.0.1')
  await once(core, 'listening')
  await startStorefront()
})

test.afterAll(async () => {
  await stopStorefront()
  await new Promise<void>(resolve => core.close(() => resolve()))
})

test.beforeEach(() => {
  orderId = undefined
  legacyGuest = undefined
  legacyBindingSupported = true
  acceptedPayload = undefined
  orderReads = 0
  checkoutKeys.length = 0
  protectedCalls.length = 0
  protectedStatus = 'new'
  rejectStock = false
  rejectGuestCancel = false
  guestCancelCalls = 0
  optionsVersion = 1
  optionsUnavailable = false
  allowTransfer = false
  packed = false
  confirmed = false
  acceptedCalls.clear()
})

test('on-prem принимает заказ, очищает свою корзину и восстанавливает квитанцию только в исходном браузере', async ({ page, context, request }) => {
  const createdCart = await page.request.post(origin + '/api/cart/items', { data: offer })
  expect(createdCart.status()).toBe(201)
  expect((await context.cookies(origin)).find(cookie => cookie.name === 'guest_token')?.httpOnly).toBe(true)
  const { id: cartId } = await createdCart.json()
  const lookup = await request.get(origin + '/api/cart?' + new URLSearchParams({ cart_id: cartId }))
  expect(lookup.headers()['set-cookie'] ?? '').not.toContain('guest_token=')
  const clearHeaders = { 'x-requested-with': 'storefront', 'if-match': lookup.headers().etag }
  expect((await request.delete(origin + '/api/cart?' + new URLSearchParams({ cart_id: cartId }), { headers: clearHeaders })).status()).toBe(404)
  expect((await (await page.request.get(origin + '/api/cart')).json()).items).toEqual([offer])

  await page.goto(origin + '/checkout?paid=1&debug=1&order_id=' + buyerPaymentOrder)
  await expect(page.locator('.checkout-item-row')).toContainText(offer.title)
  await expect(page.getByText('Оплата подтверждена', { exact: false })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Создать платёж|Подтвердить оплату|Оплата через провайдера/ })).toHaveCount(0)
  await page.locator('#checkout-name').fill('Учебный Покупатель')
  await page.locator('#checkout-email').fill('buyer@example.test')
  for (const [field, value] of [['Строка адреса', 'Учебная улица, 1'], ['Город', 'Тестоград'], ['Индекс', '000000'], ['Страна', 'RU']]) {
    await page.getByPlaceholder(field, { exact: true }).fill(value)
  }
  let releaseClear!: () => void
  const canClear = new Promise<void>(resolve => { releaseClear = resolve })
  await page.route(origin + '/api/cart', async route => {
    if (route.request().method() === 'DELETE') await canClear
    await route.continue()
  })
  const clearing = page.waitForRequest(request => request.url() === origin + '/api/cart' && request.method() === 'DELETE')
  const cleared = page.waitForResponse(response => response.url() === origin + '/api/cart' && response.request().method() === 'DELETE')
  try {
    await page.getByRole('button', { name: 'Создать заказ', exact: true }).click()
    await clearing
    await expect(page.getByRole('button', { name: 'Отправка...' })).toBeDisabled()
    await expect(page.locator('pre')).toHaveCount(0)
    await expect(page.locator('body')).not.toContainText(legacySecret)
  } finally {
    releaseClear()
  }
  expect((await cleared).status()).toBe(204)
  await expect(page).toHaveURL(/\/order-status\?id=/)
  const accepted = page.getByRole('heading', { name: `Заказ №${orderId} принят`, exact: true })
  await expect(accepted).toHaveText(`Заказ №${orderId} принят`)
  await expect(page.getByText(/^Сумма: 250$/)).toBeVisible()
  await expect(page.getByText(/Ошибка при очистке корзины|Заказ недоступен|Принята версия условий|Заказ оплачен/)).toHaveCount(0)
  expect(await page.evaluate(() => sessionStorage.getItem('checkout:on-prem:receipt'))).toBeNull()
  const receiptUrl = page.url()
  await page.reload()
  await page.getByRole('button', { name: 'Проверить', exact: true }).click()
  await expect(accepted).toBeVisible()
  expect((await (await page.request.get(origin + '/api/cart')).json()).items).toEqual([])

  const otherTab = await context.newPage()
  await otherTab.goto(receiptUrl)
  await expect(otherTab.getByRole('heading', { name: /принят/ })).toBeVisible()
  expect((await request.get(origin + '/api/orders/' + orderId)).status()).toBe(404)
  expect(orderReads).toBe(0)
})

test('on-prem ignores forged payment flags, retires debug routes and trusts only a matching buyer order', async ({ page, request }) => {
  for (const [method, path] of [
    ['POST', '/api/payments/intent'], ['POST', '/api/payments/confirm'], ['GET', '/api/payments/status'],
    ['POST', '/api/payments/provider/create'], ['POST', '/api/payments/provider/confirm'],
    ['GET', '/payments/provider/' + legacySecret + '?paid=1&return_url=https://outside.example.test/'],
  ]) {
    const response = await request.fetch(origin + path, { method, maxRedirects: 0 })
    expect(response.status()).toBe(404)
    expect(response.headers()['cache-control']).toBe('private, no-store')
    expect(response.headers().location).toBeUndefined()
    expect(await response.text()).not.toContain(legacySecret)
  }
  expect(legacyPaymentCalls).toBe(0)

  const returnPage = await page.goto(origin + '/checkout/return?paid=1&order_id=' + buyerPaymentOrder)
  expect(returnPage?.status()).toBe(404)
  await expect(page.getByText('Оплата подтверждена')).toHaveCount(0)
  await page.goto(origin + '/order-status?paid=1&id=' + buyerPaymentOrder)
  await expect(page.getByText('Заказ недоступен.')).toBeVisible()
  await expect(page.getByText('Оплата подтверждена')).toHaveCount(0)

  await setBuyerCookie(page, origin, 'synthetic-order-owner')
  await page.reload()
  await expect(page.getByText('Оплата подтверждена', { exact: true })).toBeVisible()
  const lookup = page.getByRole('textbox', { name: 'ID заказа' })
  await lookup.fill(unpaidOrder)
  await expect(page.getByText('Оплата подтверждена')).toHaveCount(0)
  await page.getByRole('button', { name: 'Проверить', exact: true }).click()
  await expect(page.getByRole('heading', { name: new RegExp(unpaidOrder) })).toBeVisible()
  await expect(page.getByText('Оплата подтверждена')).toHaveCount(0)
  await lookup.fill('foreign-order')
  await page.getByRole('button', { name: 'Проверить', exact: true }).click()
  await expect(page.getByText('Заказ недоступен.')).toBeVisible()
  await expect(page.getByText('Оплата подтверждена')).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText(legacySecret)
})

test('on-prem replays the original order key and payload after a committed response is lost', async ({ page }) => {
  expect((await page.request.post(origin + '/api/cart/items', { data: offer })).status()).toBe(201)
  await page.goto(origin + '/checkout')
  await page.locator('#checkout-name').fill('Учебный Покупатель')
  await page.locator('#checkout-email').fill('buyer@example.test')
  for (const [field, value] of [['Строка адреса', 'Учебная улица, 1'], ['Город', 'Тестоград'], ['Индекс', '000000'], ['Страна', 'RU']]) {
    await page.getByPlaceholder(field, { exact: true }).fill(value)
  }
  await page.route(origin + '/api/orders', async route => {
    const accepted = await route.fetch()
    expect(accepted.status()).toBe(201)
    await route.abort()
  }, { times: 1 })
  await page.getByRole('button', { name: 'Создать заказ', exact: true }).click()
  await expect(page.locator('.checkout').getByRole('alert')).toContainText('Не оформляйте новый заказ до проверки.')
  await expect(page.getByRole('button', { name: 'Создать заказ', exact: true })).toHaveCount(0)
  const firstKey = checkoutKeys[0]
  expect(checkoutKeys).toEqual([firstKey])

  await page.getByRole('button', { name: 'Проверить отправку заказа' }).click()
  await expect(page.getByRole('heading', { name: 'Заказ уже создан' })).toBeVisible()
  await expect(page.getByText(/^Корзина сохранена/)).toBeVisible()
  expect(checkoutKeys).toEqual([firstKey, firstKey])
  expect((await (await page.request.get(origin + '/api/cart')).json()).items).toEqual([offer])
  await page.getByRole('link', { name: 'Открыть заказ' }).click()
  await expect(page.getByRole('heading', { name: `Заказ №${orderId} принят` })).toBeVisible()
  await expect(page.getByText('Оплата подтверждена')).toHaveCount(0)
})

test('order lookup and a long receipt fit narrow and wide screens in both languages', async ({ page }) => {
  const id = 'a'.repeat(64)
  await page.route(origin + '/api/orders/' + id, route => route.fulfill({
    json: { id, status: 'new', total: 250, currency: 'RUB', can_cancel: false },
  }))
  await page.goto(origin + '/order-status?id=' + id)

  for (const lang of ['ru', 'en']) {
    if (lang === 'en') await page.locator('.language-switcher button').click()
    const ru = lang === 'ru'
    const input = page.getByRole('textbox', { name: ru ? 'ID заказа' : 'Order ID', exact: true })
    const check = page.getByRole('button', { name: ru ? 'Проверить' : 'Check', exact: true })
    const share = page.getByRole('button', { name: ru ? 'Скопировать ссылку' : 'Copy link', exact: true })
    const receipt = page.getByRole('heading', { level: 2, name: new RegExp(id) })
    await expect(input).toHaveValue(id)
    await expect(receipt).toContainText(ru ? 'принят' : 'received')

    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      for (const control of [input, check, share, receipt]) {
        await expect(control).toBeInViewport({ ratio: 1 })
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }
    await check.click()
    await expect(receipt).toBeVisible()
  }
})

test('older Core cannot resubmit a lost response without a proven replay contract', async ({ page }) => {
  legacyBindingSupported = false
  expect((await page.request.post(origin + '/api/cart/items', { data: offer })).status()).toBe(201)
  await page.goto(origin + '/checkout')
  await page.getByLabel('Имя', { exact: true }).fill('Синтетический покупатель')
  await page.getByLabel('Email', { exact: true }).fill('buyer@example.test')
  for (const [field, value] of [['Строка адреса', 'Учебная улица, 1'], ['Город', 'Тестоград'], ['Индекс', '000000'], ['Страна', 'RU']]) {
    await page.getByPlaceholder(field, { exact: true }).fill(value)
  }
  await page.route(origin + '/api/orders', async route => {
    const accepted = await route.fetch()
    expect(accepted.status()).toBe(201)
    expect(await accepted.text()).not.toContain(legacySecret)
    await route.abort()
  }, { times: 1 })
  await page.getByRole('button', { name: 'Создать заказ', exact: true }).click()
  await expect(page.getByText(/Не оформляйте новый заказ до проверки/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Проверить отправку заказа' })).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Проверьте отправленный заказ' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Создать заказ' })).toHaveCount(0)
  expect(checkoutKeys).toHaveLength(1)
  expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toMatch(/buyer@example|Учебная|order_id|price|total/)
})

test.describe('protected on-prem checkout', () => {
  test.beforeAll(async () => {
    await stopStorefront()
    await startStorefront(true)
  })

  test('a guest replay after cancellation keeps the cart and opens the cancelled receipt', async ({ page, context }) => {
    expect((await page.request.post(origin + '/api/cart/items', { data: offer })).status()).toBe(201)
    await page.goto(origin + '/checkout')
    await page.locator('#checkout-name').fill('Учебный гость')
    await page.locator('#checkout-email').fill('guest@example.test')
    for (const [field, value] of [['Строка адреса', 'Учебная улица, 1'], ['Город', 'Тестоград'], ['Индекс', '000000'], ['Страна', 'RU']]) {
      await page.getByPlaceholder(field, { exact: true }).fill(value)
    }

    await page.route(origin + '/api/orders', async route => {
      const accepted = await route.fetch()
      expect(accepted.status()).toBe(201)
      expect(accepted.headers()['x-guest-order-session']).toBeUndefined()
      expect(await accepted.text()).not.toContain(checkoutSecret)
      await route.fulfill({ status: 502, body: '' })
    }, { times: 1 })
    const prepared = page.waitForResponse(response => response.url().endsWith('/checkout/session'))
    await page.getByRole('button', { name: 'Создать заказ', exact: true }).click()
    expect((await prepared).status()).toBe(204)
    await expect(page.locator('.checkout').getByRole('alert')).toContainText('Ответ о создании заказа не получен')
    expect(protectedCalls).toHaveLength(1)
    const first = protectedCalls[0]
    expect(first.payload).toMatchObject({ fulfillment_method: 'delivery', shipping: { address: { display: 'Учебная улица, 1' } } })
    expect(first.session).toMatch(/^[a-zA-Z0-9_-]{43}$/)
    expect((await context.cookies(origin + '/api/orders')).some(cookie =>
      cookie.httpOnly && cookie.path === '/api/orders' && cookie.value === first.session)).toBe(true)
    expect(await page.content()).not.toContain(checkoutSecret)

    protectedStatus = 'cancelled'
    optionsVersion = 2
    await page.getByRole('button', { name: 'Проверить отправку заказа' }).click()
    await expect(page.getByRole('heading', { name: 'Заказ отменён', exact: true })).toBeVisible()
    await expect(page.getByText(/^Корзина сохранена/)).toBeVisible()
    await expect(page.getByRole('button', { name: /Проверить отправку|Создать заказ/ })).toHaveCount(0)
    expect(protectedCalls).toEqual([first, first])
    expect((await (await page.request.get(origin + '/api/cart')).json()).items).toEqual([offer])
    await page.getByRole('link', { name: 'Открыть заказ' }).click()
    await expect(page.getByRole('heading', { name: `Заказ №${first.key}` })).toBeVisible()
    await expect(page.getByText('Срок резерва истёк', { exact: true })).toBeVisible()
    await expect(page.getByText('Оплата подтверждена')).toHaveCount(0)
  })

  for (const width of [390, 1440]) test(`manual address, stock rejection and pickup use the same buyer at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    expect((await page.request.post(origin + '/api/cart/items', { data: offer })).status()).toBe(201)
    await setBuyerCookie(page, origin, 'valid-protected-buyer')
    await page.goto(origin + '/checkout')
    await page.locator('#checkout-name').fill('Учебный Покупатель')
    for (const [field, value] of [['Строка адреса', 'Учебная улица, 2'], ['Город', 'Тестоград'], ['Индекс', '000000'], ['Страна', 'RU']]) {
      await page.getByPlaceholder(field, { exact: true }).fill(value)
    }

    await setBuyerCookie(page, origin, 'another-buyer', 's'.repeat(22))
    await page.getByRole('button', { name: 'Создать заказ', exact: true }).click()
    await expect(page.locator('.checkout').getByRole('alert')).toContainText('Сессия изменилась')
    expect(protectedCalls).toHaveLength(0)
    await setBuyerCookie(page, origin, 'valid-protected-buyer')

    rejectStock = true
    await page.getByRole('button', { name: 'Создать заказ', exact: true }).click()
    await expect(page.locator('.checkout').getByRole('alert')).toContainText('На складе недостаточно товара')
    await expect(page.getByRole('link', { name: 'Проверить корзину' })).toHaveAttribute('href', '/cart')
    await expect(page.getByRole('link', { name: 'Открыть заказ' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Проверить отправку заказа' })).toHaveCount(0)
    expect(protectedCalls).toHaveLength(1)
    expect(protectedCalls[0]).toMatchObject({
      buyer: 'Bearer valid-protected-buyer',
      payload: { fulfillment_method: 'delivery', shipping: { address: { display: 'Учебная улица, 2' } } },
    })
    expect(protectedCalls[0].payload).not.toHaveProperty('shipping_address_id')
    expect((await (await page.request.get(origin + '/api/cart')).json()).items).toEqual([offer])

    rejectStock = false
    await page.getByRole('radio', { name: 'Самовывоз' }).check()
    await expect(page.getByPlaceholder('Строка адреса')).toHaveCount(0)
    const response = await createProtectedOrder(page)
    expect(response.status()).toBe(201)
    await expect(page).toHaveURL(/\/order-status\?id=web-/)
    expect(protectedCalls).toHaveLength(2)
    expect(protectedCalls[1]).toMatchObject({
      buyer: 'Bearer valid-protected-buyer', payload: { fulfillment_method: 'pickup' },
    })
    expect(protectedCalls[1].key).not.toBe(protectedCalls[0].key)
    expect(protectedCalls[1].payload).not.toHaveProperty('shipping')
    expect(protectedCalls[1].session).toBeUndefined()
    expect((await (await page.request.get(origin + '/api/cart')).json()).items).toEqual([])
  })

  for (const width of [390, 1440]) {
    test(`reviews changed methods and protects the transfer receipt at ${width}px`, async ({ page, context, browser }) => {
      await page.setViewportSize({ width, height: 900 })
      expect((await page.request.post(origin + '/api/cart/items', { data: offer })).status()).toBe(201)
      await page.goto(origin + '/checkout?paid=1')
      await page.getByRole('radio', { name: /При получении/ }).isChecked().then(value => expect(value).toBe(true))
      await expect(page.getByText('Срок резерва — 24 ч', { exact: true })).toBeVisible()
      await expect(page.getByRole('radio', { name: /Перевод по реквизитам/ })).toHaveCount(0)
      await page.getByRole('radio', { name: 'Самовывоз' }).check()
      await page.locator('#checkout-name').fill('Учебный гость')
      await page.locator('#checkout-email').fill('guest@example.test')
      const create = page.getByRole('button', { name: 'Создать заказ', exact: true })
      optionsVersion = 2
      allowTransfer = true
      optionsUnavailable = true
      expect((await createProtectedOrder(page)).status()).toBe(409)
      await expect(page.getByText('Способы оплаты сейчас недоступны.')).toBeVisible()
      await expect(create).toBeDisabled()
      expect(acceptedCalls.size).toBe(0)
      expect(protectedCalls).toHaveLength(1)

      optionsUnavailable = false
      await page.getByRole('button', { name: 'Проверить способы оплаты' }).click()
      await expect(page.getByText('Проверьте способы оплаты и срок резерва', { exact: false })).toBeVisible()
      await expect(create).toBeDisabled()
      await expect(page.locator('#checkout-name')).toHaveValue('Учебный гость')
      await expect(page.locator('#checkout-email')).toHaveValue('guest@example.test')
      await expect(page.locator('.checkout-item-row')).toContainText(offer.title)
      await expect(page.locator('body')).not.toContainText(instructions)
      await page.getByRole('radio', { name: /Перевод по реквизитам/ }).check()
      await expect(page.getByText('Срок резерва — 72 ч', { exact: true })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)

      const response = await createProtectedOrder(page)
      expect(response.status()).toBe(201)
      expect(protectedCalls).toHaveLength(2)
      expect(protectedCalls[1].key).not.toBe(protectedCalls[0].key)
      expect(protectedCalls[1].payload).toMatchObject({ payment_method: 'bank_transfer', payment_settings_version: 2 })
      const { id } = await response.json()
      await expect(page).toHaveURL(/\/order-status\?id=/)
      const deadline = page.locator('time')
      await expect(deadline).toHaveAttribute('datetime', originalDeadline)
      await expect(page.getByText(instructions)).toBeVisible()
      await expect(page.getByText('Оплата не подтверждена')).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
      expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(instructions)
      expect(page.url()).not.toContain(instructions)

      const sameBrowser = await context.newPage()
      await sameBrowser.goto(page.url())
      await expect(sameBrowser.getByText(instructions)).toBeVisible()
      const outsider = await browser.newPage()
      await outsider.goto(page.url() + '&paid=1')
      await expect(outsider.getByText('Заказ недоступен.')).toBeVisible()
      await expect(outsider.getByText(instructions)).toHaveCount(0)
      await expect(outsider.getByText('Оплата подтверждена продавцом')).toHaveCount(0)
      await outsider.close()

      confirmed = true
      await page.getByRole('button', { name: 'Проверить', exact: true }).click()
      await expect(page.getByText('Оплата подтверждена продавцом')).toBeVisible()
      await expect(page.getByText(instructions)).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Отменить заказ' })).toHaveCount(0)
      expect(acceptedCalls.size).toBe(1)
    })
  }

  test('an authenticated order card shows its current payment details and drops them after a buyer change', async ({ page }) => {
    await setBuyerCookie(page, origin, 'valid-protected-buyer')
    allowTransfer = true
    expect((await page.request.post(origin + '/api/cart/items', { data: offer })).status()).toBe(201)
    await page.goto(origin + '/checkout')
    await page.getByRole('radio', { name: 'Самовывоз' }).check()
    await page.locator('#checkout-name').fill('Учебный покупатель')
    await page.getByRole('radio', { name: /Перевод по реквизитам/ }).check()
    const response = await createProtectedOrder(page)
    expect(response.status()).toBe(201)
    const { id } = await response.json()
    await page.goto(origin + '/orders/' + id)
    await expect(page.getByText(instructions)).toBeVisible()
    await setBuyerCookie(page, origin, 'different-buyer', 's'.repeat(22))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(page.getByText(instructions)).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Заказ #' + id })).toHaveCount(0)
  })

  for (const packed of [false, true]) {
    test(`a guest can request cancellation from the receipt, packed=${packed}`, async ({ page, browser }) => {
      expect((await page.request.post(origin + '/api/cart/items', { data: offer })).status()).toBe(201)
      await page.goto(origin + '/checkout')
      await page.getByRole('radio', { name: 'Самовывоз' }).check()
      await page.locator('#checkout-name').fill('Учебный гость')
      await page.locator('#checkout-email').fill('guest@example.test')
      const created = await createProtectedOrder(page)
      expect(created.status()).toBe(201)
      const { id } = await created.json()
      await expect(page.getByRole('heading', { name: `Заказ №${id} принят` })).toBeVisible()

      const outsider = await browser.newContext()
      const foreign = await outsider.newPage()
      await foreign.goto(origin + '/order-status?id=' + id + '&status=new')
      await expect(foreign.getByText('Заказ недоступен.')).toBeVisible()
      await expect(foreign.getByRole('button', { name: 'Отменить заказ' })).toHaveCount(0)
      const cancelPath = origin + '/api/orders/' + id + '/cancel'
      const cancelHeaders = { 'x-requested-with': 'storefront' }
      expect((await outsider.request.post(cancelPath, { headers: cancelHeaders })).status()).toBe(404)
      await outsider.close()
      expect((await page.request.post(cancelPath)).status()).toBe(403)
      expect(guestCancelCalls).toBe(0)

      rejectGuestCancel = packed
      await page.getByRole('button', { name: 'Отменить заказ' }).click()
      if (packed) {
        await expect(page.getByText('Этот заказ уже нельзя отменить.')).toBeVisible()
        await expect(page.getByRole('heading', { name: `Заказ №${id} принят` })).toBeVisible()
      } else {
        await expect(page.getByRole('heading', { name: `Заказ №${id} отменён` })).toBeVisible()
      }
      await expect(page.getByRole('button', { name: 'Отменить заказ' })).toHaveCount(0)
      await page.reload()
      await expect(page.getByRole('heading', { name: `Заказ №${id} ${packed ? 'принят' : 'отменён'}` })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Отменить заказ' })).toHaveCount(0)
      expect((await page.request.post(cancelPath, { headers: cancelHeaders })).status()).toBe(packed ? 409 : 200)
      expect(guestCancelCalls).toBe(2)
    })
  }
})

async function createProtectedOrder(page: import('@playwright/test').Page) {
  const response = page.waitForResponse(result => result.url() === origin + '/api/orders' && result.request().method() === 'POST')
  await page.getByRole('button', { name: 'Создать заказ', exact: true }).click()
  return response
}
