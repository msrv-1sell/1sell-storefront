/** @jest-environment jsdom */
import { act } from 'react'
import { createRoot, Root } from 'react-dom/client'
import AgentGrant from '../components/AgentGrant'
import QuotePage from '../pages/agent-checkout/quotes/[id]'
import OrderDetailsPage from '../pages/orders/[id]'
import CheckoutReturn from '../pages/checkout/return'
import { localReturnPath } from '../lib/buyer-session'
import { setSession } from '../lib/session'

jest.mock('../lib/session', () => {
  const session = jest.requireActual('../lib/session')
  return { ...session, refreshSession: async () => session.getSession() }
})
import { I18nProvider } from '../lib/i18n'

jest.mock('../components/Header', () => () => null)
jest.mock('../lib/cart_context', () => ({ useCart: () => ({ add: jest.fn() }) }))
const mockRouter = { isReady: true, query: {} as { token?: string } }
jest.mock('next/router', () => ({ useRouter: () => mockRouter }))

const quoteEndpoint = '/api/agent-checkout/quotes/quote-1'
const purchaseEndpoint = quoteEndpoint + '/purchase'
const buyer = { email: 'buyer@example.test', revision: 'r'.repeat(22) }
const partialRefund = { currency: 'RUB', refunded_amount: '250.25', pending_amount: '100.10' }
const confirmedRefund = { currency: 'RUB', refunded_amount: '350.35', pending_amount: '0.00' }
const fullRefund = { currency: 'RUB', refunded_amount: '1000.00', pending_amount: '0.00' }
const quote = {
  tenant_id: 'demo-shop',
  items: [{ offer_id: 'offer-1', sku: 'SKU-1', qty: '2', unit_price: '110.00', total: '220.00' }],
  subtotal: '220.00',
  discount: '10.00',
  delivery: '0.00',
  fees: '5.00',
  total: '215.00',
  currency: 'RUB',
  expires_at: '',
  status: 'pending',
}

const jsonResponse = (status: number, data: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => data,
})

describe('Покупка через агента', () => {
  let container: HTMLDivElement
  let root: Root
  const fetchMock = jest.fn()
  const originalFetch = globalThis.fetch
  const reactEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }

  beforeEach(() => {
    reactEnvironment.IS_REACT_ACT_ENVIRONMENT = true
    globalThis.fetch = fetchMock
    fetchMock.mockReset()
    mockRouter.query = {}
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    setSession(buyer)
    quote.expires_at = new Date(Date.now() + 60_000).toISOString()
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    setSession(null)
    globalThis.fetch = originalFetch
    delete reactEnvironment.IS_REACT_ACT_ENVIRONMENT
  })

  it('выдаёт токен агента через сессию покупателя и показывает срок', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(201, {
      agent_token: 'agent_temporary',
      tenant_id: 'demo-shop',
      expires_at: quote.expires_at,
    }))
    await act(async () => root.render(<AgentGrant revision={buyer.revision} />))
    await act(async () => container.querySelector('button')!.click())

    expect(fetchMock).toHaveBeenCalledWith('/api/agent-checkout/grants', {
      method: 'POST',
      cache: 'no-store', credentials: 'same-origin', redirect: 'error',
      headers: { 'x-storefront-buyer': buyer.revision, 'x-requested-with': 'storefront' },
    })
    const grantFields = Array.from(container.querySelectorAll<HTMLInputElement>('input[readonly]'), input => input.value)
    expect(grantFields).toHaveLength(2)
    expect(grantFields).toEqual(expect.arrayContaining(['agent_temporary', new URL('/mcp', window.location.origin).href]))
    expect(container.textContent).toContain('до 15 минут')
    expect(container.textContent).toContain(new Date(quote.expires_at).toLocaleString('ru-RU'))
    expect(JSON.stringify(localStorage)).not.toContain('agent_temporary')
    expect(window.location.href).not.toContain('agent_temporary')
  })

  it('передаёт лимит при выдаче и отзывает поручение покупателя', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(201, {
      id: 'grant-1', agent_token: 'agent_temporary', tenant_id: 'demo-shop', expires_at: quote.expires_at,
    })).mockResolvedValueOnce(jsonResponse(204, null))
    await act(async () => root.render(<AgentGrant revision={buyer.revision} />))
    container.querySelector<HTMLInputElement>('input[name="max_amount"]')!.value = '1500,50'
    await act(async () => container.querySelector<HTMLButtonElement>('button[type="submit"]')!.click())
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/agent-checkout/grants', {
      method: 'POST', cache: 'no-store', credentials: 'same-origin', redirect: 'error',
      headers: { 'x-storefront-buyer': buyer.revision, 'x-requested-with': 'storefront', 'content-type': 'application/json' },
      body: JSON.stringify({ max_amount: '1500.50', currency: 'RUB' }),
    })
    expect(container.textContent).toContain('1500.50 RUB')
    await act(async () => container.querySelector<HTMLButtonElement>('button[type="button"]')!.click())
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/agent-checkout/grants/grant-1/revoke', {
      method: 'POST', cache: 'no-store', credentials: 'same-origin', redirect: 'error', headers: { 'x-storefront-buyer': buyer.revision, 'x-requested-with': 'storefront' },
    })
    expect(container.querySelector('input[readonly]')).toBeNull()
    expect(container.textContent).toContain('Поручение отозвано.')
  })

  it('отображает условия и отправляет только подтверждение', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, quote))
      .mockResolvedValueOnce(jsonResponse(200, { ...quote, status: 'confirmed' }))
      .mockResolvedValueOnce(jsonResponse(404, { error: { code: 'purchase_not_found' } }))
    await act(async () => root.render(<QuotePage id="quote-1" />))
    const button = container.querySelector('button')!
    expect(button.textContent).toBe('Подтвердить покупку на 215.00 RUB')
    expect(container.textContent).toContain('demo-shop')
    expect(container.textContent).toContain('SKU-1 · 2 × 110.00 RUB')
    expect(container.textContent).toContain('Скидка10.00 RUB')
    expect(container.textContent).toContain('Сборы5.00 RUB')
    await act(async () => button.click())

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([quoteEndpoint, quoteEndpoint + '/confirm', purchaseEndpoint])
    expect(fetchMock.mock.calls[1][1]).toMatchObject({
      method: 'POST',
      headers: { 'x-storefront-buyer': buyer.revision, 'x-requested-with': 'storefront' },
    })
    expect(container.textContent).toContain('Покупка подтверждена')
    expect(container.textContent).toContain('Ожидаем, когда агент оформит заказ.')
    expect(container.querySelector('button')?.textContent).toBe('Обновить статус')
  })

  it('открывает HTTPS-форму провайдера и сверяет оплату повторным GET', async () => {
    window.history.replaceState(null, '', '/agent-checkout/quotes/quote-1?status=succeeded')
    const redirectUrl = 'https://provider.example.test/pay/123'
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { ...quote, status: 'confirmed' }))
      .mockResolvedValueOnce(jsonResponse(200, {
        order_id: 'order-1', payment_status: 'requires_action',
        next_action: { type: 'redirect', redirect_url: redirectUrl },
      }))
      .mockResolvedValueOnce(jsonResponse(200, {
        order_id: 'order-1', payment_status: 'succeeded', next_action: null,
      }))
    try {
      await act(async () => root.render(<QuotePage id="quote-1" />))
      const redirect = container.querySelector<HTMLAnchorElement>('a[target="_blank"]')
      expect(redirect?.href).toBe(redirectUrl)
      expect(redirect?.rel).toBe('noopener noreferrer')
      expect(container.textContent).not.toContain('Оплата подтверждена')
      await act(async () => container.querySelector('button')!.click())

      expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([quoteEndpoint, purchaseEndpoint, purchaseEndpoint])
      for (const [, options] of fetchMock.mock.calls.slice(1)) {
        expect(options).toMatchObject({
          method: 'GET', cache: 'no-store', credentials: 'same-origin', redirect: 'error', headers: { 'x-storefront-buyer': buyer.revision, 'x-requested-with': 'storefront' },
        })
      }
      expect(container.textContent).toContain('Оплата подтверждена')
      expect(container.querySelector('a[target="_blank"]')).toBeNull()
      expect(container.querySelector('a')?.getAttribute('href')).toBe('/orders/order-1')
    } finally {
      window.history.replaceState(null, '', '/')
    }
  })

  it('читает результат после истечения расчёта и скрывает HTTP-ссылку', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(410, {}))
      .mockResolvedValueOnce(jsonResponse(200, {
        order_id: 'order-dev', payment_status: 'requires_action',
        next_action: { type: 'redirect', redirect_url: 'http://localhost/dev-payment' },
      }))
    await act(async () => root.render(<QuotePage id="quote-1" />))

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([quoteEndpoint, purchaseEndpoint])
    expect(container.textContent).toContain('Срок действия расчёта истёк')
    expect(container.querySelector('a[target="_blank"]')).toBeNull()
    expect(container.querySelector('a')?.getAttribute('href')).toBe('/orders/order-dev')
  })

  it('обновляет возвраты по поручению только через GET и скрывает их после отказа в доступе', async () => {
    const purchase = { order_id: 'order-1', payment_status: 'succeeded', next_action: null }
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { ...quote, status: 'confirmed' }))
      .mockResolvedValueOnce(jsonResponse(200, { ...purchase, refund_summary: partialRefund }))
      .mockResolvedValueOnce(jsonResponse(200, { ...purchase, payment_status: 'refunded', refund_summary: fullRefund }))
      .mockResolvedValueOnce(jsonResponse(401, { refund_summary: partialRefund }))
    await act(async () => root.render(<QuotePage id="quote-1" />))
    expect(container.textContent).toContain('Возвращено: 250.25 RUB')
    expect(container.textContent).toContain('Возврат в обработке: 100.10 RUB')

    await act(async () => container.querySelector('button')!.click())
    expect(container.textContent).toContain('Возвращено: 1000.00 RUB')
    expect(container.textContent).not.toContain('Возврат в обработке')
    expect(container.textContent).not.toContain('Перейти к оплате')

    await act(async () => container.querySelector('button')!.click())
    expect(container.textContent).toContain('чтобы проверить покупку')
    expect(container.textContent).not.toContain('Возвращено')
    expect(container.textContent).not.toContain('Возврат в обработке')
    expect(fetchMock.mock.calls.slice(1).map(([url, init]) => [url, init.method])).toEqual(
      Array(3).fill([purchaseEndpoint, 'GET']),
    )
  })

  it('скрывает условия после отказа Core для другой сессии', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, quote))
      .mockResolvedValueOnce(jsonResponse(404, { error: { code: 'quote_not_found' } }))
    await act(async () => root.render(<QuotePage id="quote-1" />))
    const foreign = { email: 'foreign@example.test', revision: 'f'.repeat(22) }
    await act(async () => setSession(foreign))

    expect(fetchMock).toHaveBeenLastCalledWith(quoteEndpoint, expect.objectContaining({
      headers: { 'x-storefront-buyer': foreign.revision, 'x-requested-with': 'storefront' },
    }))
    expect(container.textContent).toContain('Расчёт недоступен')
    expect(container.textContent).not.toContain('215.00 RUB')
    expect(container.querySelector('button')).toBeNull()
  })

  it.each([
    [409, 'Условия изменились'],
    [410, 'Срок действия расчёта истёк'],
  ])('показывает ответ Core %i при подтверждении обычным текстом', async (status, message) => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, quote))
      .mockResolvedValueOnce(jsonResponse(status, {}))
    if (status === 410) fetchMock.mockResolvedValueOnce(jsonResponse(404, {}))
    await act(async () => root.render(<QuotePage id="quote-1" />))
    await act(async () => container.querySelector('button')!.click())
    expect(container.textContent).toContain(message)
    expect(container.textContent).not.toContain('Подтвердить покупку')
    if (status === 410) {
      expect(fetchMock).toHaveBeenLastCalledWith(purchaseEndpoint, expect.objectContaining({ method: 'GET' }))
      expect(container.textContent).toContain('Заказ по этому расчёту недоступен.')
      expect(container.querySelector('a')).toBeNull()
    } else {
      expect(fetchMock).toHaveBeenCalledTimes(2)
    }
  })

  it('открывает личный заказ по bearer и показывает состояние платежа', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, {
      id: 'order-1', total: 215, currency: 'RUB', payment_status: 'succeeded', items: [],
    }))
    await act(async () => root.render(<I18nProvider><OrderDetailsPage id="order-1" /></I18nProvider>))
    expect(fetchMock).toHaveBeenCalledWith('/api/orders/order-1', expect.objectContaining({
      headers: { 'x-storefront-buyer': buyer.revision, 'x-requested-with': 'storefront' },
    }))
    expect(container.textContent).toContain('Статус платежа: succeeded')
  })

  it('продолжает оплату из карточки SaaS-заказа с суммой от Core', async () => {
    const orderId = 'web-order'
    const paymentEndpoint = `/api/orders/${orderId}/checkout/payment`
    const payment = {
      order_id: orderId, amount: '215.00', currency: 'RUB',
      payment_status: 'not_started', reservation_state: 'held', next_action: null,
    }
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { id: orderId, total: 215, items: [] }))
      .mockResolvedValueOnce(jsonResponse(200, payment))
      .mockResolvedValueOnce(jsonResponse(200, {
        ...payment, payment_status: 'succeeded', reservation_state: 'consumed',
        refund_summary: { currency: 'RUB', refunded_amount: '0.00', pending_amount: '100.10' },
      }))

    await act(async () => root.render(<I18nProvider><OrderDetailsPage id={orderId} saas /></I18nProvider>))
    expect(container.textContent).toContain('К оплате 215.00 RUB')
    const pay = Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'Перейти к оплате')
    expect(pay).toBeDefined()
    await act(async () => pay!.click())

    expect(fetchMock).toHaveBeenNthCalledWith(2, paymentEndpoint, {
      method: 'GET', cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal: expect.anything(), headers: {
        'x-storefront-buyer': buyer.revision, 'x-requested-with': 'storefront',
      },
    })
    expect(fetchMock).toHaveBeenNthCalledWith(3, paymentEndpoint, {
      method: 'POST', cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal: expect.anything(), headers: {
        'x-storefront-buyer': buyer.revision, 'x-requested-with': 'storefront',
      },
    })
    expect(container.textContent).toContain('Оплата подтверждена')
    expect(container.textContent).not.toContain('Перейти к оплате')
    expect(container.textContent).not.toContain('К оплате')
    expect(container.textContent).toContain('Возврат в обработке: 100.10 RUB')
    expect(container.textContent).not.toContain('Возвращено')
  })

  it('показывает возвраты из карточки агентского заказа при 404 от проверки оплаты', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, {
      id: 'legacy-order', payment_status: 'succeeded', items: [], refund_summary: partialRefund,
      payment_url: 'https://payment.example.test/old-link',
    }))
      .mockResolvedValueOnce(jsonResponse(404, {}))

    await act(async () => root.render(<I18nProvider><OrderDetailsPage id="legacy-order" saas /></I18nProvider>))

    expect(container.textContent).toContain('Статус платежа: succeeded')
    expect(container.textContent).toContain('Возвращено: 250.25 RUB')
    expect(container.textContent).toContain('Возврат в обработке: 100.10 RUB')
    expect(container.textContent).not.toContain('Не удалось проверить оплату заказа')
    expect(container.textContent).not.toContain('Перейти к оплате')
  })

  it('в карточке показывает только актуальные суммы из ответа проверки оплаты', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, {
      id: 'web-order', payment_status: 'succeeded', items: [], refund_summary: partialRefund,
    }))
      .mockResolvedValueOnce(jsonResponse(200, {
        order_id: 'web-order', payment_status: 'succeeded', amount: '1000.00', currency: 'RUB',
        reservation_state: 'held', next_action: null, refund_summary: confirmedRefund,
      }))
      .mockResolvedValueOnce(jsonResponse(404, { refund_summary: partialRefund }))
    await act(async () => root.render(<I18nProvider><OrderDetailsPage id="web-order" saas /></I18nProvider>))
    expect(container.textContent?.match(/Возвращено: 350\.35 RUB/g)).toHaveLength(1)
    expect(container.textContent).not.toContain('250.25')
    expect(container.textContent).not.toContain('Возврат в обработке')
    expect(container.textContent).not.toContain('К оплате')
    expect(container.textContent).not.toContain('Перейти к оплате')

    await act(async () => container.querySelector('button')!.click())
    expect(container.textContent).toContain('Не удалось проверить оплату заказа')
    expect(container.textContent).not.toContain('Возвращено')
  })

  it.each([401, 403, 404, 200])('не показывает чужие суммы из ответа карточки со статусом %i', async status => {
    fetchMock.mockResolvedValueOnce(jsonResponse(status, { id: 'other-order', refund_summary: fullRefund }))
    await act(async () => root.render(<I18nProvider><OrderDetailsPage id="web-order" saas /></I18nProvider>))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(container.textContent).not.toContain('Возвращено')
    expect(container.textContent).not.toContain('other-order')
  })

  it('отбрасывает запоздалый ответ при смене заказа и очищает суммы при смене сессии', async () => {
    const payment = { payment_status: 'succeeded', amount: '1000.00', currency: 'RUB', next_action: null }
    let finishFirstRequest!: (response: ReturnType<typeof jsonResponse>) => void
    fetchMock.mockImplementationOnce(() => new Promise(resolve => { finishFirstRequest = resolve }))
      .mockResolvedValueOnce(jsonResponse(200, { ...payment, order_id: 'order-b', refund_summary: confirmedRefund }))
      .mockResolvedValueOnce(jsonResponse(403, { refund_summary: fullRefund }))

    await act(async () => root.render(<I18nProvider><CheckoutReturn orderId="order-a" /></I18nProvider>))
    await act(async () => root.render(<I18nProvider><CheckoutReturn orderId="order-b" /></I18nProvider>))
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true)
    await act(async () => finishFirstRequest(jsonResponse(200, { ...payment, order_id: 'order-a', refund_summary: partialRefund })))
    expect(container.textContent).toContain('Возвращено: 350.35 RUB')
    expect(container.textContent).not.toContain('250.25')

    await act(async () => setSession({ ...buyer, revision: 's'.repeat(22) }))
    expect(fetchMock.mock.calls[2][1].headers['x-storefront-buyer']).toBe('s'.repeat(22))
    expect(container.textContent).toContain('Не удалось проверить оплату заказа')
    expect(container.textContent).not.toContain('Возвращено')
  })

  it.each([null, undefined, { ...fullRefund, refunded_amount: '0.00' }])(
    'скрывает строки для пустой сводки %p на гостевом пути', async refund => {
      setSession(null)
      fetchMock.mockResolvedValueOnce(jsonResponse(200, {
        order_id: 'guest-order', payment_status: 'succeeded', amount: '1000.00', currency: 'RUB',
        ...(refund !== undefined && { refund_summary: refund }),
      }))
      await act(async () => root.render(<I18nProvider><CheckoutReturn orderId="guest-order" /></I18nProvider>))
      expect(fetchMock.mock.calls[0][1].headers.authorization).toBeUndefined()
      expect(container.textContent).toContain('Оплата подтверждена')
      expect(container.textContent).not.toMatch(/Возвращено|Возврат в обработке|К оплате/)
    },
  )

  it('открывает гостевой заказ по токену ссылки', async () => {
    setSession(null)
    mockRouter.query = { token: 'signed-guest-token' }
    fetchMock.mockResolvedValueOnce(jsonResponse(200, {
      order_id: 'order-2', payment_status: 'pending', items: [],
    }))
    await act(async () => root.render(<I18nProvider><OrderDetailsPage id="order-2" /></I18nProvider>))
    expect(fetchMock).toHaveBeenCalledWith('/api/orders/order-2?token=signed-guest-token', {
      cache: 'no-store', signal: expect.anything(),
    })
    expect(container.textContent).toContain('Заказ #order-2')
    expect(container.textContent).toContain('Статус платежа: pending')
  })

  it('принимает только локальный путь возврата', () => {
    expect(localReturnPath('/agent-checkout/quotes/quote-1')).toBe('/agent-checkout/quotes/quote-1')
    expect(localReturnPath('//other.example')).toBeNull()
    expect(localReturnPath('/\\other.example')).toBeNull()
    expect(localReturnPath('/path/..//other.example')).toBeNull()
  })
})
