import { expect, test } from '@playwright/test'

const noRedirect = { maxRedirects: 0 }
const publicAssets = [
  { path: '/favicon.svg', type: /^image\/svg\+xml(?:;|$)/ },
  { path: '/manifest.json', type: /^application\/manifest\+json(?:;|$)/ },
]

test('anonymous storefront serves its favicon and manifest without redirects', async ({ page, request }) => {
  for (const { path, type } of publicAssets) {
    for (const method of ['GET', 'HEAD']) {
      const response = await request.fetch(path, { ...noRedirect, method })
      expect(response.status(), `${method} ${path}`).toBe(200)
      expect(response.headers()['content-type']).toMatch(type)
      expect(response.headers()).not.toHaveProperty('location')
    }
  }

  const manifest = await (await request.get('/manifest.json', noRedirect)).json()
  expect(manifest.icons).toEqual([{ src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml' }])
  const ico = await request.get('/favicon.ico', noRedirect)
  expect(ico.status()).toBe(404)
  expect(ico.headers()).not.toHaveProperty('location')

  await page.route('**/api/**', route => route.fulfill({ status: 404, json: {} }))
  const document = await page.goto('/')
  const html = await document!.text()
  expect(html.match(/<link[^>]+rel="manifest"/g)).toHaveLength(1)
  await expect(page.locator('head link[rel="manifest"]')).toHaveAttribute('href', '/manifest.json')
  const icon = page.locator('head link[rel~="icon"], head link[rel="apple-touch-icon"]')
  await expect(icon).toHaveCount(1)
  await expect(icon).toHaveAttribute('href', '/favicon.svg')
  await expect(icon).toHaveAttribute('type', 'image/svg+xml')
})

test('asset exceptions use exact paths and still validate the storefront hostname', async ({ request }) => {
  for (const path of [...publicAssets.map(asset => asset.path), '/favicon.ico']) {
    const response = await request.get(path, { ...noRedirect, headers: { Host: 'unregistered.example.test' } })
    expect(response.status(), path).toBe(404)
    expect(await response.text()).toBe('Unknown storefront')
    expect(response.headers()).not.toHaveProperty('location')
  }

  for (const path of [
    '/orders', '/favicon.svg.old', '/favicon.ico-extra', '/manifest.json/private',
    '/icons/icon-192.png', '/sw.js', '/offline.html',
  ]) {
    const response = await request.get(path, noRedirect)
    expect(response.status(), path).toBe(307)
    const location = response.headers().location
    expect(location, path).toBeTruthy()
    const login = new URL(location, response.url())
    expect(login.pathname).toBe('/account')
    expect(login.searchParams.get('redirect')).toBe(path)
  }
})

test('SaaS не регистрирует service worker и не запрашивает sw.js', async ({ page }) => {
  const workerRequests: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/sw.js') workerRequests.push(request.url())
  })
  await page.addInitScript(() => {
    const attempts: string[] = []
    Object.defineProperty(window, 'standalonePwaAttempts', { value: attempts })
    if (navigator.serviceWorker) {
      navigator.serviceWorker.register = async url => {
        attempts.push(String(url))
        throw new Error('registration intercepted')
      }
    }
  })
  await page.route('**/api/**', route => route.fulfill({ status: 404, json: {} }))
  await page.goto('/', { waitUntil: 'load' })
  const switcher = page.locator('.language-switcher button')
  const initialLanguage = await switcher.innerText()
  await switcher.click()
  await expect(switcher).not.toHaveText(initialLanguage)
  expect(await page.evaluate(() => Reflect.get(window, 'standalonePwaAttempts'))).toEqual([])
  expect(workerRequests).toEqual([])
})
