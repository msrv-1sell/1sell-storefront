import { mockBuyerProfile } from './buyer-fixture'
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
type Profile = 'initial' | 'changed' | 'disabled'
type Estimate = { profile: Profile; fee: string; point: string }
const estimates = new Map<string, Estimate>()
const committed = new Map<string, { submission: Submitted; amount: string }>()
let cart = [offer]
let quoteHttp = 200
let orderHttp = 201
let rejectStock = false
let holdResponse: (() => void) | undefined
let delayed = false
let loseResponse = false
let providersAvailable = true
let providersHttp = 200
let providerReads = 0
let deliveryMode: 'pickup_point' | 'door' | undefined
let profile: Profile = 'initial'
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
    providerReads++
    if (providersHttp !== 200) return json(providersHttp, { diagnostic: 'upstream provider details' })
    if (!providersAvailable) return json(404, {})
    if (profile === 'disabled') return json(200, { payment: null, shipping: [] })
    return json(200, { payment: 'yookassa-test', shipping: [{ id: 'cdek', delivery_mode: deliveryMode, cities: [
      { code: 44, name: 'Москва' }, { code: 137, name: 'Санкт-Петербург' },
    ] }] })
  }
  if (req.url === '/api/v1/cart') {
    res.setHeader('ETag', 'W/"1"')
    if (req.method === 'DELETE') {
      if (req.headers['if-match'] !== 'W/"1"') return json(409, {})
      cart = []
      res.writeHead(204).end()
      return
    }
    return json(200, { id: 'cart-test', total: cart.reduce((total, item) => total + item.price * item.qty, 0), items: cart })
  }
  if (req.url === '/api/v1/checkout/shipping/quote') {
    const input = await body()
    quotes.push(input)
    if (delayed) {
      delayed = false
      await new Promise<void>(resolve => { holdResponse = resolve })
    }
    if (quoteHttp !== 200) return json(quoteHttp, { info: 'not for the storefront' })
    if (profile === 'disabled') return json(422, { detail: { code: 'shipping_provider_disabled' } })
    const quoteId = `test-quote-${quotes.length}`
    const estimate = { profile, fee: profile === 'changed' ? '499.50' : '345.50',
      point: profile === 'changed' ? 'MSK2' : 'MSK1' }
    estimates.set(quoteId, estimate)
    return json(200, { provider: 'cdek', quote_id: quoteId, delivery_mode: deliveryMode,
      expires_at: new Date(Date.now() + 60_000).toISOString(), fee: estimate.fee, currency: 'RUB',
      min_days: 1, max_days: 2,
      points: deliveryMode === 'door' ? [] : [{ code: estimate.point, address: pointAddress }],
    })
  }
  if (req.url === '/api/v1/orders' && req.method === 'POST') {
    const data = await body()
    const submission = { key: req.headers['idempotency-key'], session: req.headers['x-guest-order-session'], body: data }
    submissions.push(submission)
    const previous = committed.get(data.id)
    if (previous && JSON.stringify(previous.submission) !== JSON.stringify(submission)) return json(409, {})
    if (!previous) {
      if (rejectStock) return json(422, { error: { code: 'insufficient_stock',
        message: 'synthetic upstream diagnostic', details: { input: data.recipient_address } } })
      if (orderHttp !== 201) return json(orderHttp, { detail: { code: 'shipping_quote_invalid',
        input: data.recipient_address } })
      const estimate = estimates.get(data.shipping_quote_id)
      if (data.fulfillment_method === 'carrier' &&
          (profile === 'disabled' || estimate?.profile !== profile ||
            (deliveryMode === 'door' ? 'pickup_point_code' in data : estimate.point !== data.pickup_point_code))) {
        return json(409, { detail: { code: 'shipping_quote_invalid' } })
      }
      const amount = (offer.price + Number(estimate?.fee ?? 0)).toFixed(2)
      committed.set(data.id, { submission, amount })
      if (loseResponse) {
        loseResponse = false
        req.socket.destroy()
        return
      }
    }
    if (submission.session) res.setHeader('X-Guest-Order-Session', submission.session)
    return json(201, { id: data.id, status: 'new', total: Number(committed.get(data.id)!.amount) })
  }
  const payment = /^\/api\/v1\/orders\/([^/]+)\/checkout\/payment$/.exec(req.url ?? '')
  if (payment) {
    if (req.method === 'POST') paid++
    return json(200, { order_id: payment[1], amount: committed.get(payment[1])?.amount ?? '1596.00', currency: 'RUB', payment_status: 'not_started',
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
  rejectStock = false
  delayed = false
  holdResponse = undefined
  loseResponse = false
  providersAvailable = true
  providersHttp = 200
  providerReads = 0
  deliveryMode = undefined
  profile = 'initial'
  estimates.clear()
  committed.clear()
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

for (const [width, carrier] of [[390, false], [1440, true]] as const) {
  test(`SaaS показывает недостаток остатка и сохраняет корзину при ширине ${width}`, async ({ page }) => {
    rejectStock = true
    deliveryMode = carrier ? 'door' : undefined
    await page.setViewportSize({ width, height: 900 })
    await checkout(page)
    if (carrier) {
      await page.getByRole('radio', { name: /СДЭК до двери/ }).check()
      await page.getByLabel('Город доставки').selectOption('44')
      await page.getByRole('button', { name: 'Рассчитать доставку' }).click()
      await page.getByText('Доставка СДЭК 345,50 ₽').waitFor()
      await page.getByLabel('Телефон получателя', { exact: true }).fill('+79990000000')
      await page.getByLabel('Адрес получателя', { exact: true }).fill('Синтетический адрес для проверки')
    } else {
      await page.getByRole('radio', { name: 'Самовывоз' }).check()
    }

    const readsBeforeSubmit = providerReads
    const response = page.waitForResponse(item =>
      new URL(item.url()).pathname === '/api/orders' && item.request().method() === 'POST')
    await page.getByRole('button', { name: 'Создать заказ', exact: true }).click()
    const rejected = await response
    expect(rejected.status()).toBe(422)
    if (carrier) expect(await rejected.json()).toEqual({ error: 'insufficient_stock' })
    else expect(await rejected.json()).toMatchObject({ error: { code: 'insufficient_stock' } })
    await expect(page.locator('.checkout').getByRole('alert')).toHaveText(
      'Ошибка: На складе недостаточно товара. Проверьте количество в корзине.',
    )
    await expect(page.getByRole('link', { name: 'Открыть заказ' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Проверить отправку заказа' })).toHaveCount(0)
    await expect(page.locator('.checkout-item-row')).toContainText(offer.title)
    const checkCart = page.getByRole('link', { name: 'Проверить корзину', exact: true })
    await expect(checkCart).toHaveAttribute('href', '/cart')
    await checkCart.click()
    await expect(page).toHaveURL(/\/cart$/)
    await expect(page.getByText(offer.title)).toBeVisible()
    expect(cart).toEqual([offer])
    expect(submissions).toHaveLength(1)
    expect(committed.size).toBe(0)
    expect(paid).toBe(0)
    expect(providerReads).toBe(readsBeforeSubmit)
  })
}

for (const [width, longAccount] of [[320, false], [320, true], [390, false], [1440, true]] as const) {
  test(`шапка корзины и оформления с ${longAccount ? 'длинным email' : 'активной сессией'} помещается при ширине ${width}`, async ({ page }) => {
    const email = longAccount ? 'synthetic-buyer-with-a-very-long-account-name@example.test' : 'signed@example.com'
    cart = [{ ...offer, price: 235 }]
    await page.setViewportSize({ width, height: 900 })
    await mockBuyerProfile(page, email)
    await page.goto('/cart')
    for (const path of ['/cart', '/checkout']) {
      await expect(page).toHaveURL(new RegExp(`${path}$`))
      const nav = page.locator('header nav').first()
      const cartLink = nav.getByRole('link', { name: /Корзина/ })
      const profile = nav.getByRole('button', { name: email })
      await expect(cartLink).toContainText(/1\s*товар/)
      await expect(cartLink).toContainText(/235,00\s*₽/)
      await expect(profile).toBeVisible()
      const documentWidth = () => page.evaluate(() => document.documentElement.scrollWidth)
      expect(await documentWidth()).toBe(width)
      const cartBox = await cartLink.boundingBox()
      const profileBox = await profile.boundingBox()
      expect(cartBox!.x + cartBox!.width).toBeLessThanOrEqual(profileBox!.x)
      expect(profileBox!.x + profileBox!.width).toBeLessThanOrEqual(width)
      expect(await cartLink.locator('span').evaluateAll(labels => labels.map(label => {
        const range = document.createRange()
        range.selectNodeContents(label)
        const bounds = label.getBoundingClientRect()
        const lines: DOMRect[] = []
        let fits = true
        for (const rect of range.getClientRects()) {
          if (rect.width === 0 || rect.height === 0) continue
          fits &&= rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1
          const sameLine = lines.some(line => {
            const overlap = Math.min(line.bottom, rect.bottom) - Math.max(line.top, rect.top)
            return overlap > Math.min(line.height, rect.height) / 2
          })
          if (!sameLine) lines.push(rect)
        }
        return { lines: lines.length, fits }
      }))).toEqual(Array(3).fill({ lines: 1, fits: true }))

      await profile.focus()
      await page.keyboard.press('Enter')
      await expect(profile).toHaveAttribute('aria-expanded', 'true')
      const panel = nav.locator(`[id="${await profile.getAttribute('aria-controls')}"]`)
      await expect(panel.getByText(email, { exact: true })).toBeVisible()
      const panelBox = await panel.boundingBox()
      expect(panelBox!.x).toBeGreaterThanOrEqual(0)
      expect(panelBox!.x + panelBox!.width).toBeLessThanOrEqual(width)
      expect(await documentWidth()).toBe(width)
      await page.keyboard.press('Tab')
      await expect(panel.getByRole('button', { name: /Редактировать профиль/ })).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(profile).toHaveAttribute('aria-expanded', 'false')
      await expect(profile).toBeFocused()
      if (path === '/cart') await page.getByRole('link', { name: 'Перейти к оформлению' }).click()
    }
    expect(submissions).toHaveLength(0)
  })
}

test('корьер СДЭК принимает данные получателя без ПВЗ и не отражает адрес в ошибке', async ({ page, request }, testInfo) => {
  deliveryMode = 'door'
  await page.setViewportSize({ width: 390, height: 900 })
  await checkout(page)
  await page.getByRole('radio', { name: /СДЭК до двери/ }).check()
  await page.getByLabel('Город доставки').selectOption('44')
  const [quoted] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith(quotePath)),
    page.getByRole('button', { name: 'Рассчитать доставку' }).click(),
  ])
  expect(await quoted.json()).toMatchObject({ delivery_mode: 'door', points: [] })
  expect(quoted.request().postDataJSON()).toEqual({ provider: 'cdek', city_code: 44, items: [{ offer_id: offer.offer_id, qty: 1 }] })
  await expect(page.getByRole('combobox', { name: 'Пункт выдачи', exact: true })).toHaveCount(0)
  await expect(page.getByPlaceholder('Строка адреса')).toHaveCount(0)
  await expect(page.getByText(/Итого с доставкой 1\s596,00\s*₽/)).toBeVisible()
  const submit = page.getByRole('button', { name: 'Создать заказ' })
  await expect(submit).toBeEnabled()
  const alert = page.locator('.checkout').getByRole('alert')
  const recipient = page.getByLabel('ФИО получателя', { exact: true })
  await recipient.fill('')
  await submit.click()
  await expect(alert).toContainText('Укажите ФИО получателя')
  await recipient.fill('Синтетический получатель')
  await expect(alert).toHaveCount(0)
  await submit.click()
  await expect(alert).toContainText('Укажите телефон получателя')
  const phone = page.getByLabel('Телефон получателя', { exact: true })
  await phone.fill('900')
  await expect(alert).toContainText('Укажите телефон получателя')
  await phone.fill('+79990000000')
  await expect(alert).toHaveCount(0)
  await submit.click()
  await expect(alert).toContainText('Укажите адрес получателя')
  expect(submissions).toHaveLength(0)
  const address = 'Синтетический проспект, дом 5'
  await page.getByLabel('Адрес получателя', { exact: true }).fill(address)
  await expect(alert).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ fullPage: true, path: testInfo.outputPath('checkout-door-390.png') })
  await submit.click()
  await expect(page.getByText('К оплате 1596.00 RUB')).toBeVisible()
  expect(submissions).toHaveLength(1)
  expect(submissions[0].body).toMatchObject({ fulfillment_method: 'carrier', shipping_quote_id: 'test-quote-1',
    recipient_name: 'Синтетический получатель', recipient_phone: '+79990000000', recipient_address: address })
  for (const field of ['pickup_point_code', 'shipping', 'shipping_address_id']) expect(submissions[0].body).not.toHaveProperty(field)
  expect(decodeURIComponent(page.url())).not.toContain(address)
  const stored = await page.evaluate(() => JSON.stringify([Object.values(localStorage), Object.values(sessionStorage)]))
  for (const value of ['Синтетический получатель', '+79990000000', address]) expect(stored).not.toContain(value)

  orderHttp = 422
  const rejected = await request.post('/api/orders', { data: { ...submissions[0].body, id: 'rejected-fixture',
    sale_terms_acceptance: { tenantId: 'test-shop', version: 'test-terms' } } })
  expect(rejected.status()).toBe(422)
  expect(await rejected.json()).toEqual({ error: 'order_create_rejected' })
})

test('профиль ПВЗ с режимом передаёт получателя, но не домашний адрес', async ({ page }, testInfo) => {
  deliveryMode = 'pickup_point'
  await page.setViewportSize({ width: 1200, height: 900 })
  await checkout(page)
  await selectCarrier(page)
  await choosePoint(page)
  await expect(page.getByLabel('Адрес получателя', { exact: true })).toHaveCount(0)
  const submit = page.getByRole('button', { name: 'Создать заказ' })
  const alert = page.locator('.checkout').getByRole('alert')
  await submit.click()
  await expect(alert).toContainText('Укажите телефон получателя')
  await page.getByRole('radio', { name: 'Самовывоз' }).check()
  await expect(alert).toHaveCount(0)
  expect(submissions).toHaveLength(0)
  await selectCarrier(page)
  await choosePoint(page)
  await page.getByLabel('Телефон получателя', { exact: true }).fill('+79990000000')
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ fullPage: true, path: testInfo.outputPath('checkout-pickup-recipient-1200.png') })
  await submit.click()
  await expect(page.getByText('К оплате 1596.00 RUB')).toBeVisible()
  expect(submissions[0].body).toMatchObject({ fulfillment_method: 'carrier', pickup_point_code: 'MSK1',
    recipient_name: 'Синтетический покупатель', recipient_phone: '+79990000000' })
  expect(submissions[0].body).not.toHaveProperty('recipient_address')
})

test('смена режима в открытой форме требует нового расчёта без отправки заказа', async ({ page }) => {
  deliveryMode = 'pickup_point'
  await checkout(page)
  await selectCarrier(page)
  await choosePoint(page)

  deliveryMode = 'door'
  await page.getByRole('button', { name: 'Пересчитать доставку' }).click()
  await expect(page.getByText('Способ доставки СДЭК изменился. Рассчитайте доставку заново.')).toBeVisible()
  await expect(page.getByRole('radio', { name: /СДЭК до двери/ })).toBeChecked()
  await expect(page.getByRole('combobox', { name: 'Пункт выдачи', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Создать заказ' })).toBeDisabled()
  expect(submissions).toHaveLength(0)
  expect(quotes).toHaveLength(2)

  await page.getByRole('button', { name: 'Рассчитать доставку' }).click()
  await expect(page.getByRole('button', { name: 'Создать заказ' })).toBeEnabled()
  expect(quotes).toHaveLength(3)
})

test('ручной повтор после потери ответа использует исходные данные получателя', async ({ page }) => {
  deliveryMode = 'door'
  await checkout(page)
  await page.getByRole('radio', { name: /СДЭК до двери/ }).check()
  await page.getByLabel('Город доставки').selectOption('44')
  await page.getByRole('button', { name: 'Рассчитать доставку' }).click()
  await expect(page.getByText(/Итого с доставкой/)).toBeVisible()
  await page.getByLabel('ФИО получателя', { exact: true }).fill('Синтетический получатель')
  await page.getByLabel('Телефон получателя', { exact: true }).fill('+79990000000')
  await page.getByLabel('Адрес получателя', { exact: true }).fill('Условная улица, дом 1')
  loseResponse = true
  await page.getByRole('button', { name: 'Создать заказ' }).click()
  await expect(page.locator('.checkout').getByRole('alert')).toContainText('Ответ о создании заказа не получен')
  expect(submissions).toHaveLength(1)
  await page.getByLabel('Адрес получателя', { exact: true }).fill('Изменённый адрес')
  await expect(page.locator('.checkout').getByRole('alert')).toContainText('Ответ о создании заказа не получен')
  await page.getByRole('button', { name: 'Проверить отправку заказа' }).click()
  await expect(page.getByText('К оплате 1596.00 RUB')).toBeVisible()
  expect(submissions).toHaveLength(2)
  expect(submissions[1]).toEqual(submissions[0])
  expect(submissions[1].body).toHaveProperty('recipient_address', 'Условная улица, дом 1')
  expect(committed.size).toBe(1)
  const stored = await page.evaluate(() => JSON.stringify([Object.values(localStorage), Object.values(sessionStorage)]))
  for (const value of ['Синтетический получатель', '+79990000000', 'Условная улица, дом 1', 'Изменённый адрес']) {
    expect(stored + decodeURIComponent(page.url())).not.toContain(value)
  }
})
async function selectCarrier(page: Page) {
  await page.getByRole('radio', { name: /СДЭК в пункт выдачи/ }).check()
  await page.getByLabel('Город доставки').selectOption('44')
}

async function choosePoint(page: Page, code = 'MSK1') {
  await page.getByRole('button', { name: 'Рассчитать доставку' }).click()
  await page.getByRole('combobox', { name: 'Пункт выдачи', exact: true }).selectOption(code)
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
    for (const field of ['shipping', 'shipping_address_id', 'total', 'fee', 'recipient_name', 'recipient_phone', 'recipient_address'])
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
  const readsBeforeOrder = providerReads
  loseResponse = true
  await page.getByRole('button', { name: 'Создать заказ' }).click()
  await expect(page.locator('.checkout').getByRole('alert')).toContainText('Ответ о создании заказа не получен')
  const retry = page.getByRole('button', { name: 'Проверить отправку заказа' })
  await expect(page.getByRole('radio', { name: 'Самовывоз' })).toBeDisabled()
  await page.clock.fastForward(61_000)
  await expect(page.getByRole('combobox', { name: 'Пункт выдачи', exact: true })).toHaveCount(0)
  expect(providerReads).toBe(readsBeforeOrder)
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ fullPage: true, path: testInfo.outputPath('checkout-retry-after-expiry.png') })
  await retry.click()
  await expect(page).toHaveURL(/\/checkout\/return\?order_id=/)
  expect(submissions).toHaveLength(2)
  expect(submissions[0].session).toMatch(/^[a-zA-Z0-9_-]{43}$/)
  expect(submissions[0]).toEqual(submissions[1])
  expect(committed.size).toBe(1)
  expect(quotes).toHaveLength(1)
  expect(paid).toBe(0)
})

test('смена профиля отклоняет старую котировку и принимает новый итог на desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 900 })
  await checkout(page)
  await selectCarrier(page)
  await choosePoint(page)
  await expect(page.getByText(/Итого с доставкой 1\s596,00\s*₽/)).toBeVisible()

  profile = 'changed'
  const submit = page.getByRole('button', { name: 'Создать заказ' })
  await submit.click()
  await expect(page.getByText(/Рассчитайте доставку заново/)).toBeVisible()
  await expect(submit).toBeDisabled()
  await expect(page.getByText(/Итого с доставкой/)).toHaveCount(0)
  expect(committed.size).toBe(0)
  expect(submissions).toHaveLength(1)
  await expect(page.getByRole('combobox', { name: 'Пункт выдачи', exact: true })).toHaveCount(0)

  await choosePoint(page, 'MSK2')
  await expect(page.getByText(/Итого с доставкой 1\s750,00\s*₽/)).toBeVisible()
  await submit.click()
  await expect(page.getByText('К оплате 1750.00 RUB')).toBeVisible()
  expect(submissions.map(request => request.body.pickup_point_code)).toEqual(['MSK1', 'MSK2'])
  expect(submissions.map(request => request.body.shipping_quote_id)).toEqual(['test-quote-1', 'test-quote-2'])
  expect(submissions[1].key).toBe(submissions[0].key)
  expect(submissions[1].session).toBe(submissions[0].session)
  expect(committed.size).toBe(1)
  expect(paid).toBe(0)
})

test('отключение профилей в открытом чекауте сохраняет самовывоз на 390px', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 900 })
  await checkout(page)
  await selectCarrier(page)
  await choosePoint(page)
  const openedAt = await page.evaluate(() => performance.timeOrigin)
  profile = 'disabled'

  const submit = page.getByRole('button', { name: 'Создать заказ' })
  await submit.click()
  await expect(page.getByText(/СДЭК больше недоступен/)).toBeVisible()
  await expect(page.getByRole('radio', { name: /СДЭК/ })).toHaveCount(0)
  await expect(page.getByText(/ЮKassa/)).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: 'Пункт выдачи', exact: true })).toHaveCount(0)
  await expect(page.getByLabel('Имя', { exact: true })).toHaveValue('Синтетический покупатель')
  await expect(page.getByLabel('Email', { exact: true })).toHaveValue('buyer@example.test')
  await expect(page.getByRole('checkbox', { name: /Принимаю оферту/ })).toBeChecked()
  await expect(page.locator('.checkout-cart-summary')).toContainText('1\u00a0250,50')
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(openedAt)
  expect(committed.size).toBe(0)
  expect(submissions).toHaveLength(1)

  await page.getByRole('radio', { name: 'Самовывоз' }).check()
  await expect(page.getByText('Тестовая точка самовывоза')).toBeVisible()
  await expect(page.getByText(/Итого с доставкой/)).toHaveCount(0)
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ fullPage: true, path: testInfo.outputPath('checkout-carrier-disabled-390.png') })
  await submit.click()
  await expect(page.getByText('К оплате 1250.50 RUB')).toBeVisible()
  await expect(page.getByText(/В магазине включена тестовая оплата/)).toHaveCount(0)
  expect(submissions[1].body.fulfillment_method).toBe('pickup')
  for (const field of ['shipping_quote_id', 'pickup_point_code', 'shipping', 'shipping_address_id']) {
    expect(submissions[1].body).not.toHaveProperty(field)
  }
  expect(committed.size).toBe(1)
  expect(paid).toBe(0)

  await page.goto('/checkout')
  await expect(page.getByRole('radio', { name: /СДЭК/ })).toHaveCount(0)
  await expect(page.getByText(/ЮKassa/)).toHaveCount(0)
})

test('422 расчёта обновляет доступные способы, а при сбое скрывает старый профиль', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 900 })
  await checkout(page)
  await selectCarrier(page)
  await choosePoint(page)
  quoteHttp = 422
  providersHttp = 503

  await page.getByRole('button', { name: 'Пересчитать доставку' }).click()
  await expect(page.getByText('Не удалось обновить способы доставки и оплаты магазина.')).toBeVisible()
  await expect(page.getByRole('radio', { name: /СДЭК/ })).toHaveCount(0)
  await expect(page.getByText(/ЮKassa/)).toHaveCount(0)
  await expect(page.getByRole('radio', { name: 'Самовывоз' })).toBeEnabled()
  expect(submissions).toHaveLength(0)

  providersHttp = 200
  await page.getByRole('button', { name: 'Обновить способы доставки и оплаты' }).click()
  await expect(page.getByRole('radio', { name: /СДЭК/ })).toBeEnabled()
  await expect(page.getByText(/Оплата через ЮKassa/)).toBeVisible()
  await selectCarrier(page)
  profile = 'disabled'
  quoteHttp = 200
  await page.getByRole('button', { name: 'Рассчитать доставку' }).click()
  await expect(page.getByText(/СДЭК больше недоступен/)).toBeVisible()
  await expect(page.getByRole('radio', { name: /СДЭК/ })).toHaveCount(0)
  await expect(page.getByText(/Оплата через ЮKassa/)).toHaveCount(0)
  expect(submissions).toHaveLength(0)
})

test('BFF настроек использует GET без кеша и не возвращает диагноз Core', async ({ request }) => {
  const path = '/api/checkout/providers'
  const accepted = await request.get(path)
  expect(accepted.status()).toBe(200)
  expect(accepted.headers()['cache-control']).toContain('no-store')
  expect(await accepted.json()).toMatchObject({ payment: 'yookassa-test', shipping: [{ id: 'cdek' }] })
  const method = await request.post(path)
  expect(method.status()).toBe(405)
  expect(method.headers().allow).toBe('GET')
  const unknown = await request.get(path, { headers: { host: 'unverified.example.test' } })
  expect(unknown.status()).toBe(404)
  providersHttp = 503
  const failure = await request.get(path)
  expect(failure.status()).toBe(503)
  expect(failure.headers()['cache-control']).toContain('no-store')
  expect(await failure.json()).toEqual({ error: 'checkout_providers_unavailable' })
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
