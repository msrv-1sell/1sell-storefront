import { buyerRevision, setBuyerCookie } from './buyer-fixture'
import { expect, test } from '@playwright/test'

const email = 'buyer@example.test'
const item = { offer_id: 'backpack-blue', title: 'Городской рюкзак', variant_label: 'Цвет Синий', qty: 2, price: 2490 }
const cases = [
  { flow: 'password', cookie: 'guest_token', items: [] },
  { flow: 'password', cookie: 'guest_token', items: [item] },
  { flow: 'register', cookie: 'cart_id', items: [item] },
  { flow: 'otp', cookie: 'guest_token', items: [item] },
  { flow: 'oauth-return', cookie: 'cart_id', items: [item] },
]

for (const { flow, cookie, items } of cases) {
  test(`корзина сохраняется при входе ${flow}, ${cookie}, позиций: ${items.length}`, async ({ page, context, baseURL }) => {
    const cookieValue = '0123456789abcdef0123456789abcdef'
    await context.addCookies([{ name: cookie, value: cookieValue, url: baseURL!, httpOnly: true }])
    const cartWrites: string[] = []
    const reads: string[] = []
    page.on('request', request => {
      const { pathname } = new URL(request.url())
      if (pathname.startsWith('/api/cart') && request.method() !== 'GET') cartWrites.push(pathname)
    })
    await page.route('**/api/**', route => route.fulfill({ status: 404, json: {} }))
    const profile = { email, revision: buyerRevision }
    const token = 'synthetic-buyer-token'
    await page.route('**/api/auth/session', async route => {
      const active = (await route.request().allHeaders()).cookie?.includes('__Host-sf_buyer=' + token + '~' + buyerRevision)
      return route.fulfill({ json: { session: active ? profile : null } })
    })
    const sessionCookie = '__Host-sf_buyer=' + token + '~' + buyerRevision + '; Path=/; Secure; HttpOnly; SameSite=Lax'

    await page.route('**/api/cart', async route => {
      const headers = await route.request().allHeaders()
      expect(headers.authorization).toBeUndefined()
      const valid = headers.cookie?.split('; ').includes(`${cookie}=${cookieValue}`)
      reads.push(valid ? 'session' : 'missing')
      await route.fulfill({ json: { id: 'guest-cart', items: valid ? items : [] } })
    })
    await page.route('**/api/meta/auth-config', route => route.fulfill({
      json: { auth_mode: flow === 'otp' ? 'otp' : 'password', oauth_providers: [] },
    }))
    await page.route('**/api/auth/password', route => {
      expect(route.request().postDataJSON().action).toBe(flow === 'register' ? 'register' : 'login')
      return route.fulfill({ json: { session: profile }, headers: { 'set-cookie': sessionCookie } })
    })
    await page.route('**/api/auth/otp/send', route => route.fulfill({ json: { ok: true } }))
    await page.route('**/api/auth/otp/verify', route => route.fulfill({ json: { session: profile }, headers: { 'set-cookie': sessionCookie } }))

    const checkCart = async () => {
      if (items.length) {
        await expect(page.getByRole('spinbutton', { name: /Количество для Городской рюкзак/ })).toHaveValue('2')
        await expect(page.getByText('Цвет Синий', { exact: true })).toBeVisible()
      } else {
        await expect(page.getByText('Корзина пуста', { exact: true })).toBeVisible()
      }
    }
    await page.goto('/cart')
    await expect.poll(() => reads.length).toBeGreaterThan(0)
    await checkCart()
    if (flow === 'oauth-return') {
      await page.goto('/account?' + new URLSearchParams({ oauth_provider: 'google', oauth_email: email }))
      await expect(page.getByText(`Вы вошли как: ${email}`)).toHaveCount(0)
      await expect(page).not.toHaveURL(/oauth_email/)
      await setBuyerCookie(page, baseURL!, token)
      await page.reload()
    } else {
      await page.getByRole('link', { name: 'Войти', exact: true }).click()
      await expect(page.getByRole('link', { name: 'Политика обработки персональных данных' })).toHaveCount(0)
      await page.getByPlaceholder('example@email.com').fill(email)
      if (flow === 'otp') {
        await page.getByRole('button', { name: 'Отправить код' }).click()
        await page.getByPlaceholder('0000').fill('0123')
        await page.getByRole('button', { name: 'Подтвердить', exact: true }).click()
      } else {
        if (flow === 'register') await page.getByRole('button', { name: 'Регистрация', exact: true }).click()
        await page.getByPlaceholder('Введите пароль').fill('synthetic-password')
        await page.getByRole('button', { name: flow === 'register' ? 'Зарегистрироваться' : 'Войти', exact: true }).click()
      }
    }
    await expect(page.getByText(`Вы вошли как: ${email}`)).toBeVisible()
    const beforeReload = reads.length
    await page.goto('/cart')
    await expect.poll(() => reads.length).toBeGreaterThan(beforeReload)
    await checkCart()
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(email)
    expect(await page.evaluate(() => document.cookie)).not.toContain(token)
    expect(reads.every(result => result === 'session')).toBe(true)
    expect(cartWrites).toEqual([])
    expect((await context.cookies()).find(c => c.name === cookie)).toMatchObject({ value: cookieValue, httpOnly: true })
  })
}
