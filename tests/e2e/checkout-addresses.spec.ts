import { buyerRevision, mockBuyerProfile } from './buyer-fixture'
import { expect, test } from '@playwright/test'

for (const mode of ['disabled', 'provider-error'] as const) {
  for (const choice of ['new', 'existing'] as const) {
    test(`оформление заказа с адресом ${choice}, подсказки ${mode}`, async ({ page }) => {
      const existing = { id: 21, display: 'Первый адрес', country: 'RU', is_default: true }
      const alternative = { id: 22, display: 'Другой сохранённый адрес', country: 'RU' }
      let suggestionRequests = 0

      await page.route('**/api/**', route => route.fulfill({ status: 404, json: {} }))
      await mockBuyerProfile(page, 'buyer@example.test')
      await page.route('**/checkout/session', route => route.fulfill({ status: 204 }))
      await page.route('**/api/cart', route => route.fulfill({
        json: { items: [{ offer_id: 'test-offer', title: 'Тестовый товар', price: 100, qty: 1 }] },
      }))
      await page.route('**/api/meta/address-config', route => route.fulfill({
        json: { enabled: mode !== 'disabled', provider: 'dadata', country: 'RU' },
      }))
      await page.route('**/api/utils/address/suggest?*', route => {
        suggestionRequests += 1
        return route.fulfill({ status: 503, json: { error: 'synthetic provider failure' } })
      })
      await page.route('**/api/account/addresses', route => {
        expect(route.request().headers().authorization).toBeUndefined()
        expect(route.request().headers()['x-storefront-buyer']).toBe(buyerRevision)
        if (route.request().method() === 'GET') return route.fulfill({ json: [existing, alternative] })

        const payload = route.request().postDataJSON()
        expect(payload).toMatchObject({ display: 'Тестовый, Садовая, 1', country: 'RU', city: 'Тестовый' })
        return route.fulfill({ status: 201, json: { ...payload, id: 23 } })
      })
      await page.route('**/api/orders', route => route.fulfill({
        status: 201, json: { id: 'synthetic-order' },
      }))

      await page.goto('/checkout')
      await page.getByLabel('Имя', { exact: true }).fill('Тестовый покупатель')
      if (choice === 'new' || mode === 'provider-error') {
        await page.getByRole('button', { name: 'Добавить ещё один адрес' }).click()
        if (mode === 'provider-error') {
          await page.getByRole('combobox', { name: 'Введите адрес' }).fill('Садовая')
          await expect(page.getByRole('status')).toContainText('Сервис подсказок недоступен')
          await expect(page.getByLabel('Полный адрес')).toHaveValue('Садовая')
        }
        if (choice === 'new') {
          await page.getByLabel('Полный адрес').fill('Тестовый, Садовая, 1')
          await page.getByLabel('Город', { exact: true }).fill('Тестовый')
          await page.getByRole('button', { name: 'Сохранить адрес' }).click()
          await expect(page.getByRole('radio', { name: /Тестовый, Садовая, 1/ })).toBeChecked()
        } else {
          await page.getByRole('button', { name: 'Отмена' }).click()
        }
      }

      if (choice === 'existing') {
        await page.getByRole('radio', { name: /Другой сохранённый адрес/ }).check()
      }
      const orderRequest = page.waitForRequest(request =>
        new URL(request.url()).pathname === '/api/orders' && request.method() === 'POST',
      )
      await page.getByRole('button', { name: 'Создать заказ' }).click()
      const request = await orderRequest
      expect(request.headers().authorization).toBeUndefined()
      expect(request.headers()['x-storefront-buyer']).toBe(buyerRevision)
      expect(request.postDataJSON()).toMatchObject({ shipping_address_id: choice === 'new' ? 23 : 22 })
      expect(request.postDataJSON()).not.toHaveProperty('shipping')
      expect(suggestionRequests).toBe(mode === 'provider-error' ? 1 : 0)
      await expect(page).toHaveURL(/[?&](?:id|order_id)=synthetic-order(?:&|$)/)
    })
  }
}
