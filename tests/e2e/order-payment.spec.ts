import { setBuyerCookie } from './buyer-fixture'
import { expect, test, type APIRequestContext } from '@playwright/test'
import { createServer, type Server } from 'node:http'

const providerUrl = 'https://payment.example.test/synthetic-order'
const buyerOrderId = 'buyer-web-order'
const buyerToken = 'test-order-owner'
const buyerProviderUrl = 'https://payment.example.test/buyer-order'
const agentOrderId = 'agent-web-order'
const agentQuoteId = 'agent-quote'
const editionA = 'Редакция А + № 1'
const editionB = 'Редакция Б'
const editionC = 'Редакция В'
const pickupB = 'Пункт самовывоза по редакции Б'
const pickupC = 'Пункт самовывоза по редакции В'
const historicalOrders = { 'history-a': editionA, 'history-b': editionB, 'history-legacy': undefined }
const historyBuyer = 'synthetic-history-buyer'
const historyGuest = 'synthetic-history-guest'
const partialRefund = { currency: 'RUB', refunded_amount: '250.25', pending_amount: '100.10' }
const confirmedRefund = { currency: 'RUB', refunded_amount: '350.35', pending_amount: '0.00' }
const fullRefund = { currency: 'RUB', refunded_amount: '1000.00', pending_amount: '0.00' }
const otherStore = 'http://localhost:3101'
const requestMarker = { 'x-requested-with': 'storefront' }
type FixtureCheckout = {
  buyer?: string
  session?: string
  paymentId?: string
  payment: string
  reserve: string
  releases: number
  paymentPosts: number
}
const cancellableOrders = new Map<string, FixtureCheckout>()
let core: Server
let saved: { id: string; key: string; session: string } | undefined
let guestPaymentPosts = 0
let paid = false
let guestRefund: typeof partialRefund | null = null
let guestEdition: string | null = null
let deniedGuestPayment = false
let creationRequests = 0
let buyerPaymentPosts = 0
let buyerPaid = false
let publishedEdition: string | null = null
let agentQuoteState: 'confirmed' | 'pending' | 'expired' | 'past-deadline' = 'confirmed'
let agentPurchaseVersion: string | undefined
let agentPurchasePickup: string | undefined
let agentConfirmations = 0
let failedDetail = false
let historyCancelled = false
let onHistoryRead: ((id: string) => Promise<string>) | undefined

test.beforeAll(async () => {
  core = createServer(async (req, res) => {
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    const host = req.headers.host
    if (host !== '127.0.0.1' && host !== 'localhost') return json(404, {})
    if (req.url === '/api/v1/meta/sale-terms') {
      const tenant_id = host === 'localhost' ? 'other-shop' : 'test-shop'
      if (publishedEdition) {
        const document = (name: string) => `https://docs.example.test/${encodeURIComponent(publishedEdition!)}/${name}`
        return json(200, {
          tenant_id, version: publishedEdition, document_url: document('offer'),
          sale_settings: {
            seller: { name: `Магазин ${publishedEdition}`, inn: '0000000000', registrationNumber: '0000000000000',
              address: 'Учебный адрес', email: 'seller@example.test' },
            documents: { offer: document('offer'), payment: document('payment'), delivery: document('delivery'), returns: document('returns') },
            shipping: {
              pickup: publishedEdition === editionB ? pickupB : publishedEdition === editionC ? pickupC : 'Учебный самовывоз',
              delivery: { fee: '0.00', description: null },
            },
          },
        })
      }
      return json(200, { tenant_id, version: null, document_url: null })
    }
    if (req.url === '/api/v1/auth/me') {
      if (req.headers.authorization === `Bearer ${buyerToken}`) return json(200, { email: 'buyer@example.test' })
      if (req.headers.authorization === `Bearer ${historyBuyer}`) return json(200, { email: 'history-buyer@example.test' })
      return json(401, {})
    }
    if (req.url === '/api/v1/meta/auth-config') return json(200, { auth_mode: 'password', oauth_providers: [] })
    if (req.url === '/api/v1/auth/login' && req.method === 'POST') return json(200, { access_token: historyBuyer })
    if (req.url === '/api/v1/meta/address-config') return json(200, { enabled: false })
    if (req.url === '/api/v1/cart') {
      const items = req.method === 'GET' ? [{ offer_id: 'offer', qty: 1, title: 'Тестовый товар', price: 10 }] : []
      return json(200, { id: 'cart', items, total: items.length * 10 })
    }

    const url = new URL(req.url ?? '/', 'http://core.test')
    const fixturePath = /^\/api\/v1\/orders\/(web-cancel-[a-z0-9-]+)(\/checkout\/payment|\/cancel)?$/.exec(url.pathname)
    if (fixturePath) {
      const [, id, operation] = fixturePath
      const fixture = cancellableOrders.get(`${host}/${id}`)
      const actorMatches = fixture && (fixture.buyer
        ? req.headers.authorization === fixture.buyer && !req.headers['x-guest-order-session']
        : !req.headers.authorization && req.headers['x-guest-order-session'] === fixture.session)
      if (!actorMatches) return json(404, { error: 'order_not_found' })

      if (operation === '/cancel' && req.method === 'POST') {
        if (fixture.reserve !== 'released') {
          if (fixture.reserve !== 'held' || !['unavailable', 'not_started'].includes(fixture.payment)) {
            return json(409, { error: 'order_cannot_be_cancelled' })
          }
          fixture.payment = 'cancelled'
          fixture.reserve = 'released'
          fixture.releases++
        }
        return json(200, { id, status: 'cancelled' })
      }
      if (operation === '/checkout/payment') {
        if (req.method === 'POST') fixture.paymentPosts++
        return json(200, {
          order_id: id, amount: host === '127.0.0.1' ? '1150.00' : '2350.00', currency: 'RUB',
          payment_id: fixture.paymentId ?? null,
          payment_status: fixture.payment, reservation_state: fixture.reserve, next_action: null,
        })
      }
      if (req.method === 'GET' && !operation && fixture.buyer) {
        return json(200, { id, status: fixture.reserve === 'released' ? 'cancelled' : 'new', items: [] })
      }
      return json(405, {})
    }

    const historyPath = /^\/api\/v1\/(orders|guest-orders)\/(history-a|history-b|history-legacy)(\/cancel)?$/.exec(url.pathname)
    if (historyPath) {
      const [, resource, id, cancel] = historyPath
      const guest = resource === 'guest-orders'
      const authorized = guest ? url.searchParams.get('token') === historyGuest
        : req.headers.authorization === `Bearer ${historyBuyer}`
      const version = historicalOrders[id as keyof typeof historicalOrders]
      const status = req.method === 'GET' ? await onHistoryRead?.(id) : undefined
      if (!authorized || failedDetail && !cancel) {
        res.setHeader('X-Sale-Terms-Version', encodeURIComponent(editionB))
        return json(authorized ? 503 : 401, {})
      }
      if (cancel && req.method === 'POST' && !guest) {
        historyCancelled = true
        return json(200, { id, status: 'cancelled', saleTermsVersion: editionB })
      }
      if (req.method !== 'GET' || cancel) return json(405, {})
      if (version) res.setHeader('X-Sale-Terms-Version', encodeURIComponent(version))
      return json(200, {
        ...(guest ? { order_id: id } : { id }),
        status: historyCancelled ? 'cancelled' : status ?? 'new',
        saleTermsVersion: 'Недостоверное значение из тела',
      })
    }

    const quotePath = `/api/v1/agent-checkout/quotes/${agentQuoteId}`
    if ([quotePath, `${quotePath}/confirm`, `${quotePath}/purchase`, `/api/v1/orders/${agentOrderId}`].includes(req.url ?? '')) {
      if (host !== '127.0.0.1' || req.headers.authorization !== `Bearer ${buyerToken}`) {
        res.setHeader('X-Sale-Terms-Version', encodeURIComponent(editionB))
        return json(req.headers.authorization ? 404 : 401, {})
      }
      if (req.url === `${quotePath}/confirm` && req.method === 'POST') {
        agentConfirmations += 1
        return json(409, {})
      }
      if (req.method !== 'GET') return json(405, {})
      if (req.url === quotePath) {
        if (agentQuoteState === 'expired') return json(410, {})
        return json(200, {
          tenant_id: 'test-shop', status: agentQuoteState === 'confirmed' ? 'confirmed' : 'pending',
          items: [], currency: 'RUB', subtotal: '1000.00', discount: '0.00', delivery: '0.00',
          fees: '0.00', total: '1000.00',
          expires_at: new Date(Date.now() + (agentQuoteState === 'past-deadline' ? -60_000 : 60_000)).toISOString(),
        })
      }
      if (req.url === `${quotePath}/purchase`) {
        if (agentPurchaseVersion) res.setHeader('X-Sale-Terms-Version', encodeURIComponent(agentPurchaseVersion))
        return json(200, {
          order_id: agentOrderId, payment_status: 'succeeded', next_action: null, refund_summary: partialRefund,
          pickup_address: agentPurchasePickup,
        })
      }
      return json(200, {
        id: agentOrderId, status: 'completed', total: 1000, currency: 'RUB', items: [],
        payment_status: 'succeeded', refund_summary: partialRefund,
      })
    }

    const buyerOrderPath = `/api/v1/orders/${buyerOrderId}`
    if (req.url === buyerOrderPath || req.url === `${buyerOrderPath}/checkout/payment`) {
      if (req.headers.authorization !== `Bearer ${buyerToken}`) return json(401, {})
      if (req.url === buyerOrderPath) {
        res.setHeader('X-Sale-Terms-Version', encodeURIComponent(editionB))
        return json(200, {
          id: buyerOrderId, status: 'new', items: [], refund_summary: buyerPaid ? partialRefund : null,
        })
      }
      if (req.method === 'POST') {
        for await (const chunk of req) if (chunk.length) return json(400, {})
        buyerPaymentPosts += 1
      }
      if (req.method === 'GET') res.setHeader('X-Sale-Terms-Version', encodeURIComponent(editionB))
      return json(200, {
        order_id: buyerOrderId, amount: '1000.00', currency: 'RUB',
        payment_status: buyerPaid ? 'succeeded' : buyerPaymentPosts ? 'requires_action' : 'not_started',
        reservation_state: buyerPaid ? 'consumed' : 'held',
        next_action: buyerPaymentPosts && !buyerPaid ? { type: 'redirect', redirect_url: buyerProviderUrl } : null,
        refund_summary: buyerPaid ? partialRefund : null,
      })
    }

    const session = req.headers['x-guest-order-session']
    if (req.url === '/api/v1/orders' && req.method === 'POST') {
      let body = ''
      for await (const chunk of req) body += chunk
      const { id, sale_terms_acceptance } = JSON.parse(body)
      const key = req.headers['idempotency-key']
      if (typeof id === 'string' && id.startsWith('web-cancel-') && key === id) {
        const buyer = req.headers.authorization
        if (!buyer && typeof session !== 'string') return json(401, {})
        cancellableOrders.set(`${host}/${id}`, {
          buyer, session: typeof session === 'string' ? session : undefined,
          payment: 'unavailable', reserve: 'held', releases: 0, paymentPosts: 0,
        })
        return json(201, { id, status: 'new', total: 1150 })
      }
      if (typeof session !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(session) || typeof key !== 'string') {
        return json(400, {})
      }
      if (sale_terms_acceptance?.version !== editionA) return json(409, {})
      creationRequests += 1
      if (!saved) {
        saved = { id, key, session }
        req.socket.destroy()
        return
      }
      if (id !== saved.id || key !== saved.key || session !== saved.session) return json(409, {})
      guestEdition = editionA
      res.setHeader('X-Guest-Order-Session', session)
      res.setHeader('X-Sale-Terms-Version', encodeURIComponent(editionA))
      return json(201, { id, status: 'new', total: 1000 })
    }

    if (saved && req.url === `/api/v1/orders/${saved.id}/checkout/payment`) {
      if (session !== saved.session || req.headers.authorization) return json(401, {})
      if (deniedGuestPayment) {
        res.setHeader('X-Sale-Terms-Version', encodeURIComponent(editionB))
        return json(401, {})
      }
      if (req.method === 'POST') {
        for await (const chunk of req) if (chunk.length) return json(400, {})
        guestPaymentPosts += 1
      }
      if (req.method === 'GET' && guestEdition) res.setHeader('X-Sale-Terms-Version', encodeURIComponent(guestEdition))
      return json(200, {
        order_id: saved.id, payment_id: guestPaymentPosts ? 'test-payment' : null,
        amount: '1000.00', currency: 'RUB',
        payment_status: paid ? (guestRefund === fullRefund ? 'refunded' : 'succeeded') :
          guestPaymentPosts ? 'requires_action' : 'not_started',
        reservation_state: paid ? 'consumed' : 'held',
        next_action: guestPaymentPosts && !paid ? { type: 'redirect', redirect_url: providerUrl } : null,
        refund_summary: guestRefund,
      })
    }
    return json(404, {})
  })
  await new Promise<void>((resolve, reject) => {
    core.once('error', reject)
    core.listen(3102, '127.0.0.1', resolve)
  })
})

test.afterAll(async () => {
  await new Promise<void>(resolve => core.close(() => resolve()))
})

test.beforeEach(async ({ context, baseURL }) => {
  publishedEdition = null
  agentQuoteState = 'confirmed'
  agentPurchaseVersion = undefined
  agentPurchasePickup = undefined
  agentConfirmations = 0
  failedDetail = false
  historyCancelled = false
  onHistoryRead = undefined
  deniedGuestPayment = false
  cancellableOrders.clear()
  await context.route('**/*', route =>
    [baseURL, otherStore].includes(new URL(route.request().url()).origin) ? route.continue() : route.abort(),
  )
})

async function createCancellationFixture(request: APIRequestContext, origin: string, id: string, buyer?: string) {
  const headers = buyer ? { ...requestMarker, authorization: `Bearer ${buyer}` } : requestMarker
  if (!buyer) {
    const prepared = await request.post(`${origin}/api/orders/${id}/checkout/session`, { headers })
    expect(prepared.status()).toBe(204)
  }
  const result = await request.post(`${origin}/api/orders`, {
    headers, data: { id, items: [{ offer_id: 'sample', qty: 1 }] },
  })
  expect(result.status()).toBe(201)
  return cancellableOrders.get(`${new URL(origin).hostname}/${id}`)!
}

for (const width of [390, 1440]) {
  test(`unavailable guest payment offers only safe cancellation for that store at ${width}px`, async ({
    page, baseURL, context, browser,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    const id = `web-cancel-guest-${width}`
    const order = await createCancellationFixture(page.request, baseURL!, id)
    const otherOrder = await createCancellationFixture(page.request, otherStore, id)
    const returnPath = `/checkout/return?order_id=${id}&paid=1`
    const cancelPath = `/api/orders/${id}/cancel`
    await page.goto(returnPath)
    const cancelButton = page.getByRole('button', { name: 'Отменить заказ', exact: true })
    await expect(page.getByText('Оплата сейчас недоступна', { exact: true })).toBeVisible()
    await expect(page.getByText('Сумма заказа 1150.00 RUB')).toBeVisible()
    await expect(page.getByText('К оплате', { exact: false })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Перейти к оплате' })).toHaveCount(0)
    await expect(cancelButton).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)

    const stranger = await browser.newContext()
    try {
      const publicPage = await stranger.newPage()
      await publicPage.goto(baseURL + returnPath)
      await expect(publicPage.getByText('Не удалось проверить оплату заказа')).toBeVisible()
      await expect(publicPage.getByText('1150.00 RUB', { exact: false })).toHaveCount(0)
      await expect(publicPage.getByRole('button', { name: 'Отменить заказ' })).toHaveCount(0)
      expect((await stranger.request.post(baseURL + cancelPath, { headers: requestMarker })).status()).toBe(401)
      const cookie = (await context.cookies(baseURL + '/api/orders'))
        .find(candidate => candidate.name.startsWith('sf_guest_order_'))!
      expect((await stranger.request.post(otherStore + cancelPath, { headers: {
        ...requestMarker, cookie: `${cookie.name}=${cookie.value}`,
      } })).status()).toBe(401)
    } finally {
      await stranger.close()
    }

    expect((await page.request.post(cancelPath)).status()).toBe(403)
    expect((await page.request.post(cancelPath, { headers: { ...requestMarker, 'sec-fetch-site': 'same-site' } })).status()).toBe(403)
    const cancellation = page.waitForResponse(response => response.url().endsWith(cancelPath) && response.request().method() === 'POST')
    await cancelButton.click()
    expect((await cancellation).status()).toBe(200)
    await expect(page.getByText('Заказ отменён. Резерв снят.', { exact: true })).toBeVisible()
    await expect(cancelButton).toHaveCount(0)
    await expect(page.getByText('Оплата подтверждена', { exact: true })).toHaveCount(0)

    await page.reload()
    await expect(page.getByRole('status').filter({ hasText: /^Заказ отменён\. Резерв снят\.$/ })).toBeVisible()
    await expect(page.getByText('Платёж отменён', { exact: true })).toHaveCount(0)
    await expect(cancelButton).toHaveCount(0)

    const replays = await Promise.all([1, 2].map(() => page.request.post(cancelPath, { headers: requestMarker })))
    expect(replays.map(response => response.status())).toEqual([200, 200])
    expect(order).toMatchObject({ releases: 1, reserve: 'released', paymentPosts: 0 })
    const second = await context.newPage()
    await second.goto(otherStore + returnPath)
    await expect(second.getByText('Сумма заказа 2350.00 RUB')).toBeVisible()
    await expect(second.getByRole('button', { name: 'Отменить заказ', exact: true })).toBeVisible()
    expect(otherOrder).toMatchObject({ releases: 0, reserve: 'held', paymentPosts: 0 })
  })
}

test('a guest cancellation conflict hides the stale action and requires a fresh read', async ({ page, baseURL }) => {
  const id = 'web-cancel-race'
  const order = await createCancellationFixture(page.request, baseURL!, id)
  await page.goto(`/checkout/return?order_id=${id}`)
  const cancel = page.getByRole('button', { name: 'Отменить заказ', exact: true })
  await expect(cancel).toBeVisible()
  order.payment = 'reconciliation_required'
  await cancel.click()
  await expect(page.getByRole('alert').filter({ hasText: 'Этот заказ уже нельзя отменить. Обновите статус заказа.' })).toBeVisible()
  await expect(cancel).toHaveCount(0)
  await page.getByRole('button', { name: 'Обновить статус оплаты' }).click()
  await expect(page.getByText('Требуется сверка платежа', { exact: true })).toBeVisible()
  await expect(cancel).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Перейти к оплате' })).toHaveCount(0)
  expect(order).toMatchObject({ releases: 0, reserve: 'held', paymentPosts: 0 })
})

test('a signed-in buyer sees current cancellation availability in the order card in English', async ({ page, baseURL }) => {
  const id = 'web-cancel-signed'
  const order = await createCancellationFixture(page.request, baseURL!, id, buyerToken)
  await page.addInitScript(() => localStorage.setItem('lang', 'en'))
  await setBuyerCookie(page, baseURL!, buyerToken)
  order.payment = 'pending'
  await page.goto(`/orders/${id}`)
  await expect(page.getByText('Payment in progress', { exact: true })).toBeVisible()
  const cancel = page.getByRole('button', { name: 'Cancel order', exact: true })
  await expect(cancel).toHaveCount(0)
  order.payment = 'succeeded'
  order.reserve = 'consumed'
  await page.getByRole('button', { name: 'Refresh payment status' }).click()
  await expect(page.getByText('Payment confirmed', { exact: true })).toBeVisible()
  await expect(cancel).toHaveCount(0)
  expect(order.releases).toBe(0)

  const freshId = 'web-cancel-signed-unavailable'
  const unpaid = await createCancellationFixture(page.request, baseURL!, freshId, buyerToken)
  await page.goto(`/orders/${freshId}`)
  await expect(page.getByText('Payment is currently unavailable', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Proceed to payment' })).toHaveCount(0)
  await cancel.click()
  await expect(page.getByText('Order cancelled. Reservation released.', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('status').filter({ hasText: /^Order cancelled\. Reservation released\.$/ })).toBeVisible()
  await expect(page.getByText('Payment cancelled', { exact: true })).toHaveCount(0)
  await expect(cancel).toHaveCount(0)
  expect(unpaid).toMatchObject({ releases: 1, reserve: 'released', paymentPosts: 0 })
})

test('checkout still displays the cancellation of an existing payment', async ({ page, baseURL }) => {
  const id = 'web-cancel-provider-payment'
  const order = await createCancellationFixture(page.request, baseURL!, id)
  Object.assign(order, { payment: 'cancelled', paymentId: 'synthetic-provider-payment', reserve: 'released' })
  await page.goto(`/checkout/return?order_id=${id}`)
  await expect(page.getByRole('status').filter({ hasText: /^Платёж отменён$/ })).toBeVisible()
  await expect(page.getByText('Заказ отменён. Резерв снят.', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Отменить заказ', exact: true })).toHaveCount(0)
  expect(order.paymentPosts).toBe(0)
})

test('guest retries order creation and reconciles payment after returning from the provider', async ({ page }) => {
  publishedEdition = editionA
  await page.context().route(providerUrl, route => {
    paid = true
    guestRefund = partialRefund
    return route.fulfill({
      status: 303,
      headers: { location: `http://127.0.0.1:3101/checkout/return?src=checkout&order_id=${saved!.id}&refunded_amount=999.99` },
    })
  })

  await page.goto('/checkout')
  await expect(page.getByText('Тестовый товар')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Создать платёж' })).toHaveCount(0)
  await page.getByLabel('Имя', { exact: true }).fill('Тестовый покупатель')
  await page.getByLabel('Email', { exact: true }).fill('guest@example.test')
  await page.getByPlaceholder('Строка адреса').fill('Тестовая улица, 1')
  await page.getByPlaceholder('Город').fill('Тестовый город')
  await page.getByPlaceholder('Индекс').fill('123456')
  await page.getByPlaceholder('Страна').fill('Россия')
  await page.getByRole('checkbox', { name: /Принимаю оферту/ }).check()

  const create = page.getByRole('button', { name: 'Создать заказ' })
  await create.click()
  await expect(page.getByText('Request failed 502')).toBeVisible()
  const cookies = await page.context().cookies('http://127.0.0.1:3101/api/orders')
  expect(cookies.find(cookie => cookie.value === saved!.session)).toMatchObject({
    httpOnly: true, secure: true, sameSite: 'Lax', path: '/api/orders',
  })
  await create.click()
  await expect(page.getByText('К оплате 1000.00 RUB')).toBeVisible()
  expect(creationRequests).toBe(2)
  expect(page.url()).not.toContain(saved!.session)
  const foreign = await page.request.get('/api/orders/another-order/checkout/payment', {
    headers: { 'X-Guest-Order-Session': saved!.session },
  })
  expect(foreign.status()).toBe(401)

  const foreignTab = await page.context().newPage()
  await foreignTab.goto('/checkout/return?order_id=another-order&paid=1')
  await expect(foreignTab.getByText('Не удалось проверить оплату заказа')).toBeVisible()
  await expect(foreignTab.getByText('Оплата подтверждена')).toHaveCount(0)
  await expect(foreignTab.getByRole('button', { name: 'Перейти к оплате' })).toHaveCount(0)
  await foreignTab.close()
  await page.goto(`/checkout/return?order_id=${saved!.id}&paid=1`)
  await expect(page.getByText('Ожидает оплаты', { exact: true })).toBeVisible()
  await expect(page.getByText('Оплата подтверждена')).toHaveCount(0)
  expect(guestPaymentPosts).toBe(0)

  await page.getByRole('button', { name: 'Перейти к оплате' }).click()
  await expect(page).toHaveURL(/\/checkout\/return\?src=checkout&order_id=web-/)
  await expect(page.getByText('Оплата подтверждена')).toBeVisible()
  await expect(page.getByText('Возвращено: 250.25 RUB')).toBeVisible()
  await expect(page.getByText('Возврат в обработке: 100.10 RUB')).toBeVisible()
  await expect(page.getByText('999.99')).toHaveCount(0)
  await expect(page.getByText('К оплате')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Перейти к оплате' })).toHaveCount(0)

  const refresh = page.getByRole('button', { name: 'Обновить статус оплаты' })
  guestRefund = confirmedRefund
  await refresh.click()
  await expect(page.getByText('Возвращено: 350.35 RUB')).toBeVisible()
  await expect(page.getByText('Возврат в обработке')).toHaveCount(0)
  guestRefund = fullRefund
  await refresh.click()
  await expect(page.getByText('Платёж возвращён')).toBeVisible()
  await expect(page.getByText('Возвращено: 1000.00 RUB')).toBeVisible()
  await expect(page.getByText('К оплате')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Перейти к оплате' })).toHaveCount(0)
  expect(guestPaymentPosts).toBe(1)

  publishedEdition = editionB
  const secondTab = await page.context().newPage()
  await secondTab.goto(`/checkout/return?order_id=${saved!.id}`)
  expect(await secondTab.evaluate(id => sessionStorage.getItem(`sale-terms:order:${id}`), saved!.id)).toBeNull()
  await expect(secondTab.getByText(`Принята версия условий ${editionA}`, { exact: true })).toBeVisible()
  await expect(secondTab.getByText(`Текущая версия условий ${editionB}`, { exact: true })).toBeVisible()
  await expect(secondTab.getByText('Платёж возвращён')).toBeVisible()

  await secondTab.evaluate(({ id, version }) => {
    sessionStorage.setItem(`sale-terms:order:${id}`, JSON.stringify({ version, seller: 'Чужой снимок вкладки' }))
  }, { id: saved!.id, version: editionB })
  await secondTab.reload()
  await expect(secondTab.getByText(`Принята версия условий ${editionA}`, { exact: true })).toBeVisible()
  await expect(secondTab.getByText('Чужой снимок вкладки')).toHaveCount(0)
  await secondTab.evaluate(id => sessionStorage.removeItem(`sale-terms:order:${id}`), saved!.id)

  guestEdition = null
  await secondTab.reload()
  await expect(secondTab.getByText('Платёж возвращён')).toBeVisible()
  await expect(secondTab.getByText(/Принята версия условий/)).toHaveCount(0)
  await refresh.click()
  await expect(page.getByText('Платёж возвращён')).toBeVisible()
  await expect(page.getByText(/Принята версия условий/)).toHaveCount(0)

  deniedGuestPayment = true
  await refresh.click()
  await expect(page.getByText('Не удалось проверить оплату заказа')).toBeVisible()
  await expect(page.getByText(/Принята версия условий|Продавец Магазин/)).toHaveCount(0)

  await page.goto('/checkout/return?order_id=another-order&refunded_amount=1000.00')
  await expect(page.getByText('Не удалось проверить оплату заказа')).toBeVisible()
  await expect(page.getByText('Возвращено')).toHaveCount(0)
})

test('buyer resumes payment from the order details page', async ({ page }) => {
  await setBuyerCookie(page, 'http://127.0.0.1:3101', buyerToken)
  await page.context().route(buyerProviderUrl, route => {
    buyerPaid = true
    return route.fulfill({
      status: 303,
      headers: { location: `http://127.0.0.1:3101/checkout/return?order_id=${buyerOrderId}` },
    })
  })

  await page.goto(`/orders/${buyerOrderId}`)
  await expect(page.getByRole('heading', { name: `Заказ #${buyerOrderId}` })).toBeVisible()
  await expect(page.getByText('К оплате 1000.00 RUB')).toBeVisible()
  await expect(page.getByText(`Принята версия условий ${editionB}`, { exact: true })).toHaveCount(1)
  await page.getByRole('button', { name: 'Перейти к оплате' }).click()
  await expect(page).toHaveURL(`/checkout/return?order_id=${buyerOrderId}`)
  await expect(page.getByText('Оплата подтверждена')).toBeVisible()
  await expect(page.getByText(`Принята версия условий ${editionB}`, { exact: true })).toHaveCount(1)
  await expect(page.getByText('Возвращено: 250.25 RUB')).toBeVisible()

  await page.goto(`/orders/${buyerOrderId}`)
  await expect(page.getByText('Возвращено: 250.25 RUB')).toHaveCount(1)
  await expect(page.getByText('Возврат в обработке: 100.10 RUB')).toHaveCount(1)
  await expect(page.getByText('К оплате')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Перейти к оплате' })).toHaveCount(0)
  expect(buyerPaymentPosts).toBe(1)
})

test('agent purchase and its order card show the Core refund when storefront payment returns 404', async ({ page }) => {
  await setBuyerCookie(page, 'http://127.0.0.1:3101', buyerToken)

  await page.goto(`/agent-checkout/quotes/${agentQuoteId}?refunded_amount=999.99`)
  await expect(page.getByText('Возвращено: 250.25 RUB')).toBeVisible()
  await expect(page.getByText('Возврат в обработке: 100.10 RUB')).toBeVisible()
  const paymentCheck = page.waitForResponse(response =>
    response.url().endsWith(`/api/orders/${agentOrderId}/checkout/payment`) && response.status() === 404,
  )
  await page.getByRole('link', { name: 'Открыть заказ' }).click()
  await paymentCheck
  await expect(page.getByText('Возвращено: 250.25 RUB')).toHaveCount(1)
  await expect(page.getByText('Возврат в обработке: 100.10 RUB')).toHaveCount(1)
  await expect(page.getByText('Перейти к оплате')).toHaveCount(0)
})

for (const width of [390, 1440]) {
  test(`agent checkout never applies a new pickup address to an existing order at ${width}px`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 900 })
    await setBuyerCookie(page, baseURL!, buyerToken)
    const path = `/agent-checkout/quotes/${agentQuoteId}`
    const checkout = page.locator('main').last()
    const consent = checkout.getByRole('checkbox')
    const confirm = checkout.getByRole('button', { name: /Подтвердить покупку на/ })
    const order = checkout.getByRole('link', { name: 'Открыть заказ' })
    agentQuoteState = 'pending'
    publishedEdition = editionB
    await page.goto(path)
    await expect(checkout.getByText(pickupB)).toBeVisible()
    await expect(confirm).toBeDisabled()
    await consent.check()
    await expect(confirm).toBeEnabled()

    publishedEdition = editionC
    const rejected = page.waitForResponse(response => response.url().endsWith(path + '/confirm'))
    await confirm.click()
    expect((await rejected).status()).toBe(409)
    await expect(checkout.getByText(/Условия изменились/)).toBeVisible()
    expect(agentConfirmations).toBe(0)

    await page.reload()
    await expect(checkout.getByText(pickupC)).toBeVisible()
    await expect(checkout.getByText(pickupB)).toHaveCount(0)
    await expect(consent).not.toBeChecked()
    await expect(confirm).toBeDisabled()

    agentPurchaseVersion = editionB
    for (const state of ['confirmed', 'expired', 'past-deadline'] as const) {
      agentQuoteState = state
      await page.reload()
      await expect(order).toHaveAttribute('href', `/orders/${agentOrderId}`)
      await expect(checkout.getByText('Оплата подтверждена')).toBeVisible()
      await expect(checkout.getByText(`Принята версия условий ${editionB}`, { exact: true })).toHaveCount(1)
      await expect(checkout.getByText(pickupC)).toHaveCount(0)
      await expect(checkout.getByText(pickupB)).toHaveCount(0)
      await expect(consent).toHaveCount(0)
      await expect(confirm).toHaveCount(0)
      if (state !== 'confirmed') await expect(checkout.getByText('Срок действия расчёта истёк.')).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }

    agentPurchasePickup = pickupB
    for (const state of ['confirmed', 'expired'] as const) {
      agentQuoteState = state
      await page.reload()
      await expect(order).toHaveAttribute('href', `/orders/${agentOrderId}`)
      await expect(checkout.getByText(pickupB)).toBeVisible()
      await expect(checkout.getByText(pickupC)).toHaveCount(0)
    }

    agentQuoteState = 'confirmed'
    agentPurchaseVersion = undefined
    await page.reload()
    await expect(order).toHaveAttribute('href', `/orders/${agentOrderId}`)
    await expect(checkout.getByText(/Принята версия условий/)).toHaveCount(0)
    await expect(checkout.getByText(pickupB)).toHaveCount(0)
    await expect(checkout.getByText(pickupC)).toHaveCount(0)
    expect(agentConfirmations).toBe(0)
  })
}

test('agent purchase keeps its recorded terms and order private across the buyer and store boundary', async ({ page, baseURL, request }) => {
  const path = `/agent-checkout/quotes/${agentQuoteId}`
  const purchasePath = '/api' + path + '/purchase'
  agentPurchaseVersion = editionB
  publishedEdition = editionC
  const guest = await request.get(baseURL! + purchasePath)
  expect(guest.status()).toBe(401)
  expect(guest.headers()['x-sale-terms-version']).toBeUndefined()
  await page.goto(path)
  await expect(page.locator('main').last().getByRole('link', { name: 'Войдите' })).toBeVisible()

  await setBuyerCookie(page, baseURL!, historyBuyer)
  await page.reload()
  const checkout = page.locator('main').last()
  await expect(checkout.getByText('Расчёт недоступен для этого покупателя.')).toBeVisible()
  for (const address of [pickupB, pickupC]) await expect(checkout.getByText(address)).toHaveCount(0)
  await expect(checkout.getByRole('link', { name: 'Открыть заказ' })).toHaveCount(0)
  const wrongBuyer = await page.context().request.get(baseURL! + purchasePath)
  expect(wrongBuyer.status()).toBe(404)
  expect(wrongBuyer.headers()['x-sale-terms-version']).toBeUndefined()
  const wrongStore = await request.get(otherStore + purchasePath, { headers: { authorization: `Bearer ${buyerToken}` } })
  expect(wrongStore.status()).toBe(404)
  expect(wrongStore.headers()['x-sale-terms-version']).toBeUndefined()
})

test('buyer sees the accepted edition after signing in and refreshing the order', async ({ page, context }) => {
  publishedEdition = editionA
  await page.goto('/orders/history-a')
  await expect(page.getByText(`Текущая версия условий ${editionA}`, { exact: true })).toBeVisible()
  await expect(page.getByText(/Принята версия условий/)).toHaveCount(0)

  publishedEdition = editionB
  await page.getByRole('link', { name: 'Войдите', exact: true }).click()
  await expect(page.getByPlaceholder('Введите пароль')).toBeVisible()
  await page.getByPlaceholder('example@email.com').fill('history-buyer@example.test')
  await page.getByPlaceholder('Введите пароль').fill('synthetic-password')
  const signIn = page.getByRole('button', { name: 'Войти', exact: true })
  await expect(signIn).toBeEnabled()
  await signIn.click()
  await expect(page).toHaveURL('/orders/history-a')
  await expect(page.getByText(`Принята версия условий ${editionA}`, { exact: true })).toBeVisible()
  await expect(page.getByText(`Текущая версия условий ${editionB}`, { exact: true })).toBeVisible()

  const secondTab = await context.newPage()
  await secondTab.addInitScript(version => {
    sessionStorage.setItem('sale-terms:order:history-a', JSON.stringify({ version, seller: 'Чужой снимок вкладки', total: 999 }))
  }, editionB)
  await secondTab.goto('/orders/history-a')
  await expect(secondTab.getByText(`Принята версия условий ${editionA}`, { exact: true })).toBeVisible()
  await expect(secondTab.getByText('Чужой снимок вкладки')).toHaveCount(0)

  await secondTab.goto('/orders/history-b')
  await expect(secondTab.getByText(`Принята версия условий ${editionB}`, { exact: true })).toBeVisible()
  await secondTab.goto('/orders/history-legacy')
  await expect(secondTab.getByRole('heading', { name: 'Заказ #history-legacy' })).toBeVisible()
  await expect(secondTab.getByText(/Принята версия условий/)).toHaveCount(0)

  await page.getByRole('button', { name: 'Отменить', exact: true }).click()
  await expect(page.getByText('Заказ отменён.')).toBeVisible()
  await expect(page.getByText(`Принята версия условий ${editionA}`, { exact: true })).toBeVisible()
  await expect(page.getByText(`Принята версия условий ${editionB}`, { exact: true })).toHaveCount(0)

  historyCancelled = false
  await page.reload()
  await expect(page.getByText(`Принята версия условий ${editionA}`, { exact: true })).toBeVisible()
  failedDetail = true
  await page.getByRole('button', { name: 'Отменить', exact: true }).click()
  await expect(page.getByText('Заказ отменён.')).toBeVisible()
  await expect(page.getByText(/Принята версия условий/)).toHaveCount(0)
})

test('guest details use the existing access link and omit the edition on denial or failure', async ({ page, context }) => {
  const guestPath = (orderId: string, token: string) => `/guest-orders/${orderId}?${new URLSearchParams({ token })}`
  publishedEdition = editionA
  await page.goto(guestPath('history-a', historyGuest))
  await expect(page.getByText(`Принята версия условий ${editionA}`, { exact: true })).toBeVisible()
  publishedEdition = editionB

  const secondTab = await context.newPage()
  await secondTab.goto(guestPath('history-a', historyGuest))
  await expect(secondTab.getByText(`Принята версия условий ${editionA}`, { exact: true })).toBeVisible()
  await expect(secondTab.getByText(`Текущая версия условий ${editionB}`, { exact: true })).toBeVisible()
  await secondTab.goto(guestPath('history-b', historyGuest))
  await expect(secondTab.getByText(`Принята версия условий ${editionB}`, { exact: true })).toBeVisible()
  await secondTab.goto(guestPath('history-legacy', historyGuest))
  await expect(secondTab.getByRole('heading', { name: 'Заказ #history-legacy' })).toBeVisible()
  await expect(secondTab.getByText(/Принята версия условий/)).toHaveCount(0)

  const denied = secondTab.waitForResponse(response => response.url().includes('/api/orders/history-a?'))
  await secondTab.goto(guestPath('history-a', 'invalid-token'))
  expect((await denied).status()).toBe(401)
  expect((await denied).headers()['x-sale-terms-version']).toBeUndefined()
  await expect(secondTab.getByText('Заказ недоступен.')).toBeVisible()
  await expect(secondTab.getByText(/Принята версия условий/)).toHaveCount(0)
  expect(await secondTab.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(historyGuest)

  failedDetail = true
  await page.reload()
  await expect(page.getByText('Не удалось загрузить заказ.')).toBeVisible()
  await expect(page.getByText(/Принята версия условий/)).toHaveCount(0)
})

test('order status ignores obsolete local receipts and a late result for a previous ID', async ({ page }) => {
  await setBuyerCookie(page, 'http://127.0.0.1:3101', historyBuyer)
  await page.addInitScript(versionA => {
    const receipt = { version: versionA, seller: 'Исторический продавец', total: 999 }
    sessionStorage.setItem('sale-terms:order:history-a', JSON.stringify(receipt))
    sessionStorage.setItem('sale-terms:order:history-b', JSON.stringify(receipt))
  }, editionA)
  await page.clock.install()
  let oldReads = 0
  let currentReads = 0
  let releasePrevious!: () => void
  const previousRead = new Promise<void>(resolve => { releasePrevious = resolve })
  onHistoryRead = async id => {
    if (id === 'history-a' && ++oldReads === 2) await previousRead
    return id === 'history-b' && ++currentReads > 1 ? 'processing' : 'new'
  }
  try {
    await page.goto('/order-status?id=history-a')
    await expect(page.getByRole('heading', { name: 'Заказ №history-a принят' })).toBeVisible()
    await expect(page.getByText('Продавец Исторический продавец')).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('sale-terms:order:history-a'))).toBeNull()
    await expect(page.getByText(/Принята версия условий/)).toHaveCount(1)
    await expect(page.getByText(`Принята версия условий ${editionA}`, { exact: true })).toBeVisible()

    await page.clock.fastForward(5500)
    await expect.poll(() => oldReads).toBe(2)
    await page.getByPlaceholder('ID заказа').fill('history-b')
    await expect(page.getByText(/Принята версия условий/)).toHaveCount(0)
    await page.getByRole('button', { name: 'Проверить', exact: true }).click()
    await expect(page.getByText(`Принята версия условий ${editionB}`, { exact: true })).toBeVisible()
    await expect(page.getByText('Продавец Исторический продавец')).toHaveCount(0)
    releasePrevious()
    await page.clock.fastForward(11_000)
    // The next poll is scheduled only after the current response has been processed.
    await expect(page.getByText('Статус: processing', { exact: true })).toBeVisible()
    expect(oldReads).toBe(2)
    await expect(page.getByText(`Принята версия условий ${editionA}`, { exact: true })).toHaveCount(0)

    failedDetail = true
    await page.clock.fastForward(5500)
    await expect(page.getByText('Не удалось загрузить заказ.')).toBeVisible()
    await expect(page.getByText(/Принята версия условий/)).toHaveCount(0)
    failedDetail = false
    await page.clock.fastForward(5500)
    await expect(page.getByText(`Принята версия условий ${editionB}`, { exact: true })).toBeVisible()

    failedDetail = true
    await page.goto('/order-status?id=history-a')
    await expect(page.getByText('Не удалось загрузить заказ.')).toBeVisible()
    await expect(page.getByText(/Принята версия условий|Исторический продавец/)).toHaveCount(0)
  } finally {
    releasePrevious()
  }
})

test('the payment return heading wraps an unbroken order ID on mobile', async ({ page }) => {
  const id = 'a'.repeat(64)
  await page.goto('/checkout/return?order_id=' + id)
  const heading = page.getByRole('heading', { level: 2, name: new RegExp(id) })
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(heading).toBeInViewport({ ratio: 1 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }
})

test('browser login is host-only, ignores old stored credentials and signs out across tabs', async ({ page, context, baseURL }) => {
  await page.addInitScript(() => {
    localStorage.setItem('sf_session_v1', JSON.stringify({ email: 'legacy@example.test', token: 'old-token' }))
    sessionStorage.setItem('checkout:on-prem:receipt', JSON.stringify({ id: 'foreign', total: 999 }))
  })
  await page.goto('/account')
  await page.getByPlaceholder('example@email.com').fill('history-buyer@example.test')
  await page.getByPlaceholder('Введите пароль').fill('synthetic-password')
  const response = page.waitForResponse(res => res.url().endsWith('/api/auth/password'))
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  expect(await (await response).json()).toEqual({ session: { email: 'history-buyer@example.test', revision: expect.any(String) } })
  await expect(page.getByText('Вы вошли как: history-buyer@example.test')).toBeVisible()
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, document.cookie])))
    .not.toMatch(/history-buyer|old-token|legacy@example|checkout:on-prem:receipt/)
  const cookie = (await context.cookies(baseURL!)).find(item => item.name === '__Host-sf_buyer')
  expect(cookie).toMatchObject({ httpOnly: true, secure: true, domain: '127.0.0.1' })
  expect((await context.cookies(otherStore)).some(item => item.name === '__Host-sf_buyer')).toBe(false)
  const otherTab = await context.newPage()
  await otherTab.goto('/orders/history-a')
  await expect(otherTab.getByRole('heading', { name: 'Заказ #history-a' })).toBeVisible()
  await page.getByRole('button', { name: /history-buyer@example.test/ }).click()
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: /Выйти/ }).click()
  await expect(page).toHaveURL('/')
  await expect(otherTab.getByRole('link', { name: 'Войдите' })).toBeVisible()
  expect((await context.cookies(baseURL!)).some(item => item.name === '__Host-sf_buyer')).toBe(false)
})
