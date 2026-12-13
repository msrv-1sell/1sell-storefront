/** @jest-environment jsdom */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { CartProvider, useCart } from '../lib/cart_context'
import { ToastProvider } from '../lib/toast'

jest.mock('cross-fetch', () => ({
  ...jest.requireActual('cross-fetch'),
  __esModule: true,
  default: (input: RequestInfo, init?: RequestInit) => globalThis.fetch(input, init),
}))

it.each([
  { name: 'та же корзина', current: 1, deletion: 204, visible: '', gets: 2 },
  { name: 'изменение до чтения версии', current: 2, deletion: null, visible: '2', gets: 2 },
  { name: 'изменение после чтения версии', current: 1, deletion: 409, visible: '3', gets: 3 },
  { name: 'ошибка сервера', current: 1, deletion: 503, visible: '1', gets: 2 },
])('$name', async ({ current, deletion, visible, gets }) => {
  const originalFetch = globalThis.fetch
  const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  const originalAct = environment.IS_REACT_ACT_ENVIRONMENT
  environment.IS_REACT_ACT_ENVIRONMENT = true
  jest.useFakeTimers()
  const container = document.createElement('div')
  const root = createRoot(container)
  let reads = 0
  const deleteRequests: Array<[string, RequestInit]> = []
  globalThis.fetch = jest.fn(async (url, init) => {
    if (init?.method === 'DELETE') {
      deleteRequests.push([String(url), init])
      return { status: deletion, ok: deletion === 204 } as Response
    }
    reads++
    const qty = [1, current, 3][reads - 1]
    return {
      ok: true, status: 200,
      headers: { get: (name: string) => name === 'etag' ? `W/"${reads}"` : null },
      json: async () => ({ id: 'cart-test', total: 100 * qty, items: [{ offer_id: 'offer-test', qty, price: 100 }] }),
    } as Response
  })
  const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {})
  function CartProbe() {
    const { cart, clear } = useCart()
    return createElement('button', { onClick: () => void clear([{ offer_id: 'offer-test', qty: 1 }]) },
      cart.items[0]?.qty)
  }
  try {
    await act(async () => root.render(createElement(ToastProvider, {
      children: createElement(CartProvider, { children: createElement(CartProbe) }),
    })))
    const button = container.querySelector('button')!
    expect(button.textContent).toBe('1')
    await act(async () => button.click())
    expect(button.textContent).toBe(visible)
    expect(reads).toBe(gets)
    expect(deleteRequests).toEqual(deletion === null ? [] : [['/api/cart', {
      method: 'DELETE', credentials: 'include',
      headers: { Accept: 'application/json', 'If-Match': 'W/"2"', 'X-Requested-With': 'storefront' },
    }]])
  } finally {
    await act(async () => root.unmount())
    errorLog.mockRestore()
    jest.useRealTimers()
    environment.IS_REACT_ACT_ENVIRONMENT = originalAct
    globalThis.fetch = originalFetch
  }
})
