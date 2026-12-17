import { expect, test } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'

const origin = 'http://127.0.0.1:3411'
const offer = { offer_id: 'sample-offer', title: 'Учебный товар', qty: 1, price: 250 }
const carts = new Map<string, { id: string; items: typeof offer[]; version: number }>()
let orderId: string | undefined
let orderReads = 0
let storefront: ChildProcess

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
      if (req.method !== 'POST' || orderId) return json(409, {})
      const order = await body()
      if (order.items?.[0]?.offer_id !== offer.offer_id || order.sale_terms_acceptance) return json(422, {})
      orderId = order.id
      return json(201, { id: orderId, status: 'new', total: offer.price })
    }
    default:
      if (url.pathname.startsWith('/api/v1/orders/')) {
        orderReads++
        return json(401, {})
      }
      return json(404, {})
  }
})

test.beforeAll(async () => {
  core.listen(3412, '127.0.0.1')
  await once(core, 'listening')
  storefront = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', '3411'], {
    env: { ...process.env, CORE_API_BASE_URL: 'http://127.0.0.1:3412/api/v1/',
      SAAS_VERIFIED_DOMAINS: undefined, SAAS_SELF_SERVICE_DOMAIN: undefined, SAAS_LEGAL_MODE: 'pilot', STORE_SALE_TERMS: '{}' },
    stdio: 'ignore',
  })
  await expect.poll(async () => {
    try { return (await fetch(origin + '/favicon.svg')).status } catch { return 0 }
  }, { timeout: 15_000 }).toBe(200)
})

test.afterAll(async () => {
  if (storefront?.exitCode === null && storefront.signalCode === null) {
    const exited = once(storefront, 'exit')
    storefront.kill('SIGTERM')
    await exited
  }
  await new Promise<void>(resolve => core.close(() => resolve()))
})

test('on-prem принимает заказ, очищает свою корзину и показывает квитанцию только в исходной вкладке', async ({ page, context, request }) => {
  const createdCart = await page.request.post(origin + '/api/cart/items', { data: offer })
  expect(createdCart.status()).toBe(201)
  expect((await context.cookies(origin)).find(cookie => cookie.name === 'guest_token')?.httpOnly).toBe(true)
  const { id: cartId } = await createdCart.json()
  const lookup = await request.get(origin + '/api/cart?' + new URLSearchParams({ cart_id: cartId }))
  expect(lookup.headers()['set-cookie'] ?? '').not.toContain('guest_token=')
  const clearHeaders = { 'x-requested-with': 'storefront', 'if-match': lookup.headers().etag }
  expect((await request.delete(origin + '/api/cart?' + new URLSearchParams({ cart_id: cartId }), { headers: clearHeaders })).status()).toBe(404)
  expect((await (await page.request.get(origin + '/api/cart')).json()).items).toEqual([offer])

  await page.goto(origin + '/checkout')
  await expect(page.locator('.checkout-item-row')).toContainText(offer.title)
  await page.locator('#checkout-name').fill('Учебный Покупатель')
  await page.locator('#checkout-email').fill('buyer@example.test')
  for (const [field, value] of [['Строка адреса', 'Учебная улица, 1'], ['Город', 'Тестоград'], ['Индекс', '000000'], ['Страна', 'RU']]) {
    await page.getByPlaceholder(field, { exact: true }).fill(value)
  }
  const cleared = page.waitForResponse(response => response.url() === origin + '/api/cart' && response.request().method() === 'DELETE')
  await page.getByRole('button', { name: 'Создать заказ', exact: true }).click()
  expect((await cleared).status()).toBe(204)
  await expect(page).toHaveURL(/\/order-status\?id=/)
  const accepted = page.getByRole('heading', { name: `Заказ №${orderId} принят`, exact: true })
  await expect(accepted).toHaveText(`Заказ №${orderId} принят`)
  await expect(page.getByText(/^Сумма 250,00\s₽$/)).toBeVisible()
  await expect(page.getByText(/Ошибка при очистке корзины|Заказ недоступен|Принята версия условий|Заказ оплачен/)).toHaveCount(0)
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('checkout:on-prem:receipt')!))).toEqual({ id: orderId, total: 250 })
  const receiptUrl = page.url()
  await page.reload()
  await page.getByRole('button', { name: 'Проверить', exact: true }).click()
  await expect(accepted).toBeVisible()
  expect(orderReads).toBe(0)
  expect((await (await page.request.get(origin + '/api/cart')).json()).items).toEqual([])

  const otherTab = await context.newPage()
  await otherTab.goto(receiptUrl)
  await expect(otherTab.getByText('Заказ недоступен.')).toBeVisible()
  await expect(otherTab.getByRole('heading', { name: /принят/ })).toHaveCount(0)
  expect((await request.get(origin + '/api/orders/' + orderId)).status()).toBe(401)
})

test('order lookup and a long receipt fit narrow and wide screens in both languages', async ({ page }) => {
  const id = 'a'.repeat(64)
  await page.addInitScript(order => {
    sessionStorage.setItem('checkout:on-prem:receipt', JSON.stringify(order))
  }, { id, total: 250 })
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
