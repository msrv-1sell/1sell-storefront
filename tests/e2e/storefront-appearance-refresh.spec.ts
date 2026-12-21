import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test'

const primary = 'http://127.0.0.1:3201'
const secondary = 'http://localhost:3201'
const layoutSelector = '[data-storefront-layout]'
const brand = 'Учебный Север'
const otherBrand = 'Учебный Юг'
const title = 'Учебный товар'
const settings = {
  theme: 'classic', accent: '#4338ca', brand, headline: 'Учебная коллекция',
  cover_url: '/media/fixture-cover.svg', navigation: [{ target: 'catalog', label: 'Коллекция' }],
  storefront_id: 'studio-pro', storefront_version: '1.0.0',
}
const paid = { version: 'fixture-publication', layout: 'editorial', settings }
const revoked = { ...paid, layout: 'standard' }
const other = { ...revoked, settings: { ...settings, brand: otherBrand, storefront_id: 'starter-basic' } }
const item = { offer_id: 'fixture-offer', title, qty: 2, price: 30 }

async function mockStore(context: BrowserContext, appearance: (route: Route, count: number) => Promise<void>) {
  let count = 0
  const outside: string[] = []
  await context.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== primary && url.origin !== secondary) {
      outside.push(url.hostname)
      return route.abort()
    }
    if (url.pathname === '/api/appearance') {
      if (url.origin === secondary) return route.fulfill({ json: other })
      return appearance(route, ++count)
    }
    if (url.pathname === '/api/cart') {
      return route.fulfill({ json: { id: 'fixture-cart', items: [item], total: 60 }, headers: { etag: 'W/"1"' } })
    }
    if (url.pathname === '/api/catalog/products') {
      return route.fulfill({ json: { items: [{ id: 'fixture-product', title }] } })
    }
    if (url.pathname.startsWith('/media/')) {
      return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"/>' })
    }
    if (url.pathname === '/api/meta/sale-terms') return route.fulfill({ json: { terms: null } })
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 404 })
    return route.continue()
  })
  return { count: () => count, outside }
}

function focus(page: Page) {
  return page.evaluate(() => window.dispatchEvent(new Event('focus')))
}

async function setVisibility(page: Page, state: 'hidden' | 'visible') {
  await page.evaluate(value => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value })
    document.dispatchEvent(new Event('visibilitychange'))
  }, state)
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

for (const width of [390, 1440]) {
  test(`focus drops the unavailable paid layout in place at ${width}px`, async ({ page, context }) => {
    let response: typeof paid | undefined = paid
    const first = deferred()
    const requested = deferred()
    const fixture = await mockStore(context, async (route, count) => {
      if (count === 1) {
        requested.resolve()
        await first.promise
      }
      await route.fulfill(response ? { json: response } : { status: 503 })
    })
    await page.setViewportSize({ width, height: 900 })
    try {
      await page.goto('/', { waitUntil: 'domcontentloaded' })
      await requested.promise
      await expect(page.locator(layoutSelector)).toHaveAttribute('data-storefront-layout', 'standard')
      await expect(page.locator('.editorial-hero')).toHaveCount(0)
    } finally {
      first.resolve()
    }
    await expect(page.locator('.editorial-hero-media img')).toHaveAttribute('src', settings.cover_url)
    const input = page.getByPlaceholder('Поиск по сайту')
    await input.fill('Неотправленный запрос')
    response = undefined
    await focus(page)
    await expect(page.locator(layoutSelector)).toHaveAttribute('data-storefront-layout', 'standard')
    await expect(page.locator('.editorial-hero, .editorial-catalog')).toHaveCount(0)
    await expect(input).toHaveValue('Неотправленный запрос')
    await expect(page.getByText(brand, { exact: true }).first()).toBeVisible()
    await expect(page.getByRole('link', { name: /Корзина/ })).toContainText('60,00')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    expect(fixture.count()).toBe(2)
    expect(fixture.outside).toEqual([])
  })
}

test('navigation replaces a pending paid response and keeps the shop and cart scoped by host', async ({ context, page }) => {
  const started = deferred()
  const release = deferred()
  const finished = deferred()
  const fixture = await mockStore(context, async (route, count) => {
    if (count === 1) return route.fulfill({ json: paid })
    if (count === 2) {
      started.resolve()
      await release.promise
      try {
        await route.fulfill({ json: { ...paid, settings: { ...settings, brand: 'Запоздалый ответ' } } })
      } catch {
        // The browser can close the superseded request before an upstream reply reaches it.
      } finally {
        finished.resolve()
      }
      return
    }
    return route.fulfill({ json: revoked })
  })
  await page.goto('/')
  await expect(page.locator(layoutSelector)).toHaveAttribute('data-storefront-layout', 'editorial')
  try {
    await focus(page)
    await started.promise
    await page.evaluate(() => { document.documentElement.dataset.fixtureDocument = 'original' })
    await page.getByRole('link', { name: /Корзина/ }).click()
    await expect(page).toHaveURL(/\/cart$/)
    await expect(page.locator(layoutSelector)).toHaveAttribute('data-storefront-layout', 'standard')
  } finally {
    release.resolve()
  }
  await finished.promise
  await expect(page.locator(layoutSelector)).toHaveAttribute('data-storefront-layout', 'standard')
  await expect(page.locator('html')).toHaveAttribute('data-fixture-document', 'original')
  await expect(page.getByRole('spinbutton', { name: /Количество для/ })).toHaveValue('2')
  await expect(page.getByText(brand, { exact: true }).first()).toBeVisible()
  await expect(page.getByText(/Запоздалый ответ|Учебный Юг/)).toHaveCount(0)
  expect(fixture.count()).toBe(3)
  const sibling = await context.newPage()
  await sibling.goto(secondary)
  await expect(sibling.getByText(otherBrand, { exact: true }).first()).toBeVisible()
  await expect(sibling.locator(layoutSelector)).toHaveAttribute('data-storefront-layout', 'standard')
  await expect(sibling.getByText(brand, { exact: true })).toHaveCount(0)
  expect(fixture.outside).toEqual([])
})

test('a visible paid tab rechecks, times out to the base layout, and stops polling after the reset', async ({ page, context }) => {
  const release = deferred()
  const fixture = await mockStore(context, async (route, count) => {
    if (count < 3) return route.fulfill({ json: paid })
    await release.promise
    await route.abort().catch(() => {})
  })
  await page.clock.install()
  await page.goto('/cart')
  await expect(page.locator(layoutSelector)).toHaveAttribute('data-storefront-layout', 'editorial')
  const promo = page.getByRole('textbox', { name: 'Промокод' })
  await promo.fill('UNSENT')
  try {
    await setVisibility(page, 'hidden')
    await page.clock.fastForward(60_000)
    expect(fixture.count()).toBe(1)
    await setVisibility(page, 'visible')
    await expect.poll(fixture.count).toBe(2)
    await page.waitForLoadState('networkidle')
    await page.clock.fastForward(30_000)
    await expect.poll(fixture.count).toBe(3)
    await page.clock.fastForward(5_001)
    await expect(page.locator(layoutSelector)).toHaveAttribute('data-storefront-layout', 'standard')
    await expect(page.getByText(brand, { exact: true }).first()).toBeVisible()
    await expect(promo).toHaveValue('UNSENT')
    await expect(page.getByRole('spinbutton')).toHaveValue('2')
    await page.clock.fastForward(180_000)
    await focus(page)
    expect(fixture.count()).toBe(3)
  } finally {
    release.resolve()
  }
  expect(fixture.outside).toEqual([])
})

for (const [label, appearance] of [
  ['base', revoked],
  ['community editorial', { ...paid, settings: { ...settings, storefront_id: 'atelier-paper' } }],
] as const) {
  test(`loads the ${label} layout once without active polling`, async ({ context, page }) => {
    const fixture = await mockStore(context, route => route.fulfill({ json: appearance }))
    await page.clock.install()
    await page.goto('/')
    await expect(page.locator(layoutSelector)).toHaveAttribute('data-storefront-layout', appearance.layout)
    await expect(page.getByText(brand, { exact: true }).first()).toBeVisible()
    await focus(page)
    await setVisibility(page, 'hidden')
    await setVisibility(page, 'visible')
    await page.getByRole('link', { name: /Корзина/ }).click()
    await expect(page).toHaveURL(/\/cart$/)
    await page.clock.fastForward(90_000)
    expect(fixture.count()).toBe(1)
    expect(fixture.outside).toEqual([])
  })
}
