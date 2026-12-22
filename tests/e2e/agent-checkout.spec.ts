import { buyerRevision, mockBuyerProfile } from './buyer-fixture'
import { expect, test } from '@playwright/test'

test('buyer confirms the quoted amount and sees the payment result', async ({ page }) => {
  const quotePath = '/agent-checkout/quotes/test-quote'
  const apiPath = '/api' + quotePath
  const paymentUrl = 'https://payment.example.test/test-payment'
  const quote = {
    tenant_id: 'test-shop',
    items: [{ offer_id: 'test-offer', sku: 'TEST', qty: '1', unit_price: '250.00', total: '250.00' }],
    currency: 'RUB',
    subtotal: '250.00',
    discount: '0.00',
    delivery: '0.00',
    fees: '0.00',
    total: '250.00',
    expires_at: new Date(Date.now() + 300_000).toISOString(),
    status: 'pending',
  }
  let paid = false

  await page.route('**/api/**', route => route.fulfill({ status: 404, json: {} }))
  await page.route('**' + apiPath + '**', async route => {
    const request = route.request()
    expect(request.headers().authorization).toBeUndefined()
    expect(request.headers()['x-storefront-buyer']).toBe(buyerRevision)
    const path = new URL(request.url()).pathname
    if (path === apiPath && request.method() === 'GET') {
      return route.fulfill({ json: quote })
    }
    if (path === apiPath + '/confirm' && request.method() === 'POST') {
      return route.fulfill({ json: { ...quote, status: 'confirmed' } })
    }
    if (path === apiPath + '/purchase' && request.method() === 'GET') {
      return route.fulfill({
        json: {
          order_id: 'test-order',
          payment_status: paid ? 'succeeded' : 'requires_action',
          next_action: paid ? null : { type: 'redirect', redirect_url: paymentUrl },
        },
      })
    }
    await route.abort()
  })
  await page.context().route(paymentUrl, async route => {
    paid = true
    await route.fulfill({ body: 'Test payment complete' })
  })

  expect((await page.goto(quotePath))?.status()).toBe(200)
  await expect(page.getByRole('link', { name: 'Войдите' })).toBeVisible()
  await mockBuyerProfile(page, 'buyer@example.test')
  await page.reload()
  const confirm = page.getByRole('button', { name: 'Подтвердить покупку на 250.00 RUB' })
  await confirm.click()
  const payment = page.getByRole('link', { name: 'Перейти к оплате' })
  await expect(payment).toHaveAttribute('href', paymentUrl)
  const [popup] = await Promise.all([page.context().waitForEvent('page'), payment.click()])
  await expect(popup.getByText('Test payment complete')).toBeVisible()
  await popup.close()
  await page.getByRole('button', { name: 'Обновить статус' }).click()
  await expect(page.getByText('Оплата подтверждена')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Открыть заказ' })).toHaveAttribute('href', '/orders/test-order')
})
