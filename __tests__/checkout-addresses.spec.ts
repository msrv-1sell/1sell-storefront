/** @jest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { Headers, Response } from 'cross-fetch'
import { SWRConfig } from 'swr'
import CheckoutPage from '../pages/checkout'
import { setSession } from '../lib/session'
import { I18nProvider } from '../lib/i18n'

const mockPush = jest.fn()
const mockClear = jest.fn()
jest.mock('cross-fetch', () => ({
  ...jest.requireActual('cross-fetch'),
  __esModule: true,
  default: (input: RequestInfo, init?: RequestInit) => globalThis.fetch(input, init),
}))
jest.mock('next/router', () => ({ useRouter: () => ({ push: mockPush }) }))
jest.mock('../components/Header', () => () => null)
jest.mock('../lib/cart_context', () => ({
  useCart: () => ({ cart: { items: [{ productId: 'offer-1', qty: 1, price: 100 }] }, clear: mockClear }),
}))

function fill(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

test.each([
  ['disabled', 'guest'],
  ['disabled', 'existing'],
  ['disabled', 'new'],
  ['503', 'existing'],
  ['503', 'new'],
  ['429', 'new'],
  ['suggestion', 'new'],
] as const)('чекаут с режимом %s и адресом %s', async (mode, choice) => {
  mockPush.mockClear()
  mockClear.mockReset()
  jest.useFakeTimers()
  const original = { fetch: globalThis.fetch, Headers: globalThis.Headers }
  const reactEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  reactEnvironment.IS_REACT_ACT_ENVIRONMENT = true
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const existing = { id: 21, country: 'RU', display: 'Сохранённый адрес', is_default: true }
  const orders: Array<Record<string, unknown>> = []
  const saved: Array<Record<string, unknown>> = []
  const queries: string[] = []
  const buyer = choice === 'guest' ? null : { email: 'buyer@example.test', revision: 'r'.repeat(22) }
  const fetchMock = jest.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, location.origin)
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
    switch (url.pathname) {
      case '/api/auth/session': return json({ session: buyer })
      case `/api/orders/${url.pathname.split('/')[3]}/checkout/session`: return new Response(null, { status: 204 })
      case '/api/meta/address-config':
        return json({ enabled: mode !== 'disabled', provider: 'dadata', country: 'RU' })
      case '/api/utils/address/suggest':
        queries.push(url.searchParams.get('q')!)
        if (mode === '503' || mode === '429') return json({}, Number(mode))
        return json([{ display: 'г. Тестовый, ул. Садовая, 1', country: 'RU', city: 'Тестовый', street: 'Садовая', house: '1', fias_id: 'test-fias' }])
      case '/api/account/addresses':
        expect(new Headers(init?.headers as Headers).get('x-storefront-buyer')).toBe(buyer?.revision)
        if (init?.method !== 'POST') return json([existing])
        saved.push(JSON.parse(String(init.body)))
        return json({ ...saved[0], id: 22 }, 201)
      case '/api/orders':
        expect(new Headers(init?.headers as Headers).get('authorization')).toBeNull()
        expect(new Headers(init?.headers as Headers).get('x-storefront-buyer')).toBe(buyer?.revision ?? 'guest')
        orders.push(JSON.parse(String(init?.body)))
        return json({ id: 'synthetic-order' }, 201)
      default:
        throw new Error(`Unexpected request to ${url.pathname}`)
    }
  })
  Object.assign(globalThis, { fetch: fetchMock, Headers })
  const button = (label: string) => Array.from(container.querySelectorAll('button'))
    .find(element => element.textContent === label)!
  const input = (selector: string) => container.querySelector<HTMLInputElement>(selector)!

  try {
    setSession(buyer)
    await act(async () => root.render(createElement(SWRConfig, { value: { provider: () => new Map() } },
      createElement(I18nProvider, { children: createElement(CheckoutPage, { saas: choice !== 'guest' }) }))))
    await act(async () => fill(input('#checkout-name'), 'Тестовый покупатель'))

    if (choice === 'guest') {
      const clearButton = button('Очистить корзину')
      expect(clearButton.type).toBe('button')
      await act(async () => clearButton.click())
      expect(mockClear).toHaveBeenLastCalledWith()
      expect(orders).toHaveLength(0)
      expect(mockPush).not.toHaveBeenCalled()
      mockClear.mockClear()
      await act(async () => {
        fill(input('#checkout-email'), 'guest@example.test')
        fill(input('[placeholder="Строка адреса"]'), 'Тестовый, Садовая, 1')
        fill(input('[placeholder="Город"]'), 'Тестовый')
        fill(input('[placeholder="Индекс"]'), '630000')
        fill(input('[placeholder="Страна"]'), 'RU')
      })
      await act(async () => button('Создать заказ').click())
      expect(mockClear).toHaveBeenCalledWith([{ offer_id: 'offer-1', qty: 1, price: 100 }])
      expect(orders[0]).toMatchObject({
        shipping: {
          address: { display: 'Тестовый, Садовая, 1' },
          meta: { country: 'RU', city: 'Тестовый', postal_code: '630000' },
        },
      })
      expect(orders[0]).not.toHaveProperty('shipping_address_id')
      expect(queries).toEqual([])
      return
    }

    expect(input('input[value="21"]').checked).toBe(true)
    if (choice === 'new' || mode === '503') {
      await act(async () => button('Добавить ещё один адрес').click())
      if (mode !== 'disabled') {
        const combo = input('[role="combobox"]')
        await act(async () => fill(combo, 'Сад'))
        await act(async () => { jest.advanceTimersByTime(200) })
        await act(async () => fill(combo, 'Садовая'))
        await act(async () => { jest.advanceTimersByTime(274) })
        expect(queries).toEqual([])
        await act(async () => { jest.advanceTimersByTime(1) })
        expect(queries).toEqual(['Садовая'])
        if (mode === 'suggestion') {
          await act(async () => combo.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })))
          expect(document.getElementById(combo.getAttribute('aria-activedescendant')!)?.getAttribute('role')).toBe('option')
          await act(async () => combo.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
          expect(combo.value).toBe('г. Тестовый, ул. Садовая, 1')
        } else {
          expect(input('[aria-label="Полный адрес"]').value).toBe('Садовая')
          expect(container.querySelector('[role="status"]')?.textContent).toContain(
            mode === '429' ? 'Превышен лимит' : 'Сервис подсказок недоступен',
          )
        }
        await act(async () => { jest.advanceTimersByTime(1_500) })
        expect(queries).toEqual(['Садовая'])
      }

      if (choice === 'existing') {
        await act(async () => button('Отмена').click())
      } else {
        if (mode !== 'suggestion') {
          await act(async () => fill(input('[aria-label="Полный адрес"]'), 'Тестовый, Садовая, 1'))
          const city = Array.from(container.querySelectorAll('label')).find(label => label.textContent === 'Город')!
          await act(async () => fill(city.querySelector('input')!, 'Тестовый'))
        }
        await act(async () => button('Сохранить адрес').click())
        expect(saved[0]).toMatchObject({ country: 'RU', city: 'Тестовый' })
        if (mode === 'suggestion') expect(saved[0]).toMatchObject({ street: 'Садовая', house: '1', meta: { fias_id: 'test-fias' } })
        expect(input('input[value="22"]').checked).toBe(true)
      }
    }

    if (mode === 'disabled' && choice === 'existing') {
      let finishClear!: () => void
      mockClear.mockReturnValueOnce(new Promise<void>(resolve => { finishClear = resolve }))
      const submit = button('Создать заказ')
      await act(async () => submit.click())
      expect(mockClear).toHaveBeenCalledWith([{ offer_id: 'offer-1', qty: 1, price: 100 }])
      expect(mockPush).not.toHaveBeenCalled()
      await act(async () => submit.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
      expect(orders).toHaveLength(1)
      await act(async () => finishClear())
    } else {
      await act(async () => button('Создать заказ').click())
    }
    expect(orders).toHaveLength(1)
    expect(orders[0].shipping_address_id).toBe(choice === 'existing' ? 21 : 22)
    expect(orders[0]).not.toHaveProperty('shipping')
    expect(mockPush).toHaveBeenLastCalledWith('/checkout/return?order_id=synthetic-order')
  } finally {
    await act(async () => root.unmount())
    container.remove()
    setSession(null)
    Object.assign(globalThis, original)
    delete reactEnvironment.IS_REACT_ACT_ENVIRONMENT
    jest.useRealTimers()
  }
})
