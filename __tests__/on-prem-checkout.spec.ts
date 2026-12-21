import { createMocks } from 'node-mocks-http'
import orders from '../pages/api/orders'
import prepare from '../pages/api/orders/[id]/checkout/session'
import cancel from '../pages/api/orders/[id]/cancel'
import manualPayment from '../pages/api/orders/[id]/manual-payment'
import paymentOptions from '../pages/api/checkout/manual-payment-options'
import { onPremCheckoutConnection } from '../lib/server/on-prem-checkout'

const originalEnv = process.env
const id = 'web-test-on-prem'
const secret = 'a'.repeat(64)
const headers = { host: 'shop.example.test', 'x-requested-with': 'storefront' }
const body = { id, items: [{ offer_id: 'sample', qty: 1 }] }
const snapshot = {
  method: 'bank_transfer', settings_version: 2, reserve_hours: 72,
  reserve_until: '2026-12-24T05:10:35.451230+00:00', reservation_state: 'active', status: 'pending',
  require_confirmation_before_packing: true, amount: '19.99', currency: 'RUB', confirmed_at: null,
  instructions: 'Synthetic transfer instructions',
}
let send: jest.SpiedFunction<typeof fetch>

beforeEach(() => {
  process.env = {
    ...originalEnv, ON_PREM_CHECKOUT_ENABLED: '1', ON_PREM_CHECKOUT_SECRET: secret,
    CORE_API_BASE_URL: 'http://core.test/api/v1/', SAAS_LEGAL_MODE: 'pilot',
  }
  delete process.env.SAAS_VERIFIED_DOMAINS
  delete process.env.SAAS_SELF_SERVICE_DOMAIN
  delete process.env.CORE_TENANT_ID
  delete process.env.STORE_SALE_TERMS
  send = jest.spyOn(global, 'fetch')
})

afterEach(() => {
  send.mockRestore()
  process.env = originalEnv
})

test('options carry only available methods and version with server-only credentials and no caching', async () => {
  const data = { version: 2, methods: [{ method: 'bank_transfer', reserve_hours: 72 }] }
  send.mockResolvedValueOnce(Response.json({
    ...data, instructions: secret, owner: 'synthetic', methods: [{ ...data.methods[0], instructions: secret }],
  }))
  const { req, res } = createMocks({ method: 'GET', headers: { ...headers, authorization: 'Bearer buyer-token',
    'x-1sell-checkout-secret': 'client-supplied' } })
  await paymentOptions(req, res)
  expect(res.statusCode).toBe(200)
  expect(res._getJSONData()).toEqual(data)
  expect(res.getHeader('Cache-Control')).toBe('private, no-store')
  const [url, init] = send.mock.calls[0]
  expect(url).toBe('http://core.test/internal/on-prem/checkout-options')
  expect(init).toMatchObject({ cache: 'no-store', redirect: 'error' })
  expect(Object.fromEntries(new Headers(init?.headers))).toEqual({
    accept: 'application/json', 'x-1sell-checkout-secret': secret,
  })

  for (const invalid of [Response.json({ ...data, methods: [] }), Response.json(data, { status: 404 })]) {
    send.mockResolvedValueOnce(invalid)
    const unavailable = createMocks({ method: 'GET', headers })
    await paymentOptions(unavailable.req, unavailable.res)
    expect(unavailable.res.statusCode).toBe(503)
    expect(unavailable.res._getJSONData()).toEqual({ error: 'manual_payment_settings_unavailable' })
  }
})

test('on-prem reads forward exactly one verified credential and project the matching result', async () => {
  const cookies = await guestCookie()
  const query = { id, token: 'untrusted-query-token' }
  for (const [authorization, requestCookies, status] of [
    [undefined, {}, 404], ['Basic invalid', cookies, 401],
    [undefined, cookies, 200], ['Bearer buyer-token', cookies, 200],
  ] as const) {
    const { req, res } = createMocks({ method: 'GET', query,
      headers: { ...headers, ...(authorization ? { authorization } : {}), 'x-guest-order-session': 'x'.repeat(43) } })
    req.cookies = requestCookies
    if (status === 200) send.mockResolvedValueOnce(Response.json({
      order_id: id, manual_payment: { ...snapshot, buyer_email: 'synthetic' }, secret,
    }))
    await manualPayment(req, res)
    expect(res.statusCode).toBe(status)
    expect(res.getHeader('Cache-Control')).toBe('private, no-store')
    if (status === 200) expect(res._getJSONData()).toEqual({ order_id: id, manual_payment: snapshot })
  }
  expect(send).toHaveBeenCalledTimes(2)
  for (const [url, init] of send.mock.calls) {
    expect(url).toBe(`http://core.test/internal/on-prem/orders/${id}/manual-payment`)
    expect(new Headers(init?.headers).get('x-1sell-checkout-secret')).toBe(secret)
  }
  expect(new Headers(send.mock.calls[0][1]?.headers).get('x-guest-order-session')).toBe(Object.values(cookies)[0])
  const signed = new Headers(send.mock.calls[1][1]?.headers)
  expect(signed.get('authorization')).toBe('Bearer buyer-token')
  expect(signed.has('x-guest-order-session')).toBe(false)

  send.mockResolvedValueOnce(Response.json({ order_id: 'web-foreign', manual_payment: snapshot }))
  const wrong = createMocks({ method: 'GET', query: { id }, headers: { ...headers, authorization: 'Bearer buyer-token' } })
  await manualPayment(wrong.req, wrong.res)
  expect(wrong.res.statusCode).toBe(502)
  expect(wrong.res._getJSONData()).toEqual({ error: 'manual_payment_unavailable' })
})

test('forwards only complete valid payment selections and publishes only safe conflict codes', async () => {
  const request = (payment_method: string, payment_settings_version?: number) => createMocks({
    method: 'POST', headers: { ...headers, authorization: 'Bearer buyer-token' },
    body: { ...body, payment_method, payment_settings_version, instructions: 'injected' },
  })
  const incomplete = request('bank_transfer')
  await orders(incomplete.req, incomplete.res)
  expect(incomplete.res.statusCode).toBe(422)
  expect(send).not.toHaveBeenCalled()

  const versionConflict = request('bank_transfer', 2)
  send.mockResolvedValueOnce(Response.json({
    detail: { code: 'manual_payment_settings_changed', instructions: secret },
  }, { status: 409 }))
  await orders(versionConflict.req, versionConflict.res)
  expect(versionConflict.res._getJSONData()).toEqual({ error: 'manual_payment_settings_changed' })
  expect(JSON.parse(String(send.mock.calls[0][1]?.body))).toEqual({
    ...body, status: 'new', channel: 'web', payment_method: 'bank_transfer', payment_settings_version: 2,
  })

  const accepted = request('bank_transfer', 2)
  send.mockResolvedValueOnce(Response.json({
    id, status: 'new', total: 19.99, manual_payment: snapshot, guest_email: 'sensitive',
  }, { status: 201 }))
  await orders(accepted.req, accepted.res)
  expect(accepted.res.statusCode).toBe(201)
  expect(accepted.res._getJSONData()).toEqual({ id, status: 'new', total: 19.99, manual_payment: snapshot })
})

test.each([paymentOptions, manualPayment])('manual-payment reads are disabled without the on-prem flag', async handler => {
  delete process.env.ON_PREM_CHECKOUT_ENABLED
  const { req, res } = createMocks({ method: 'GET', headers, query: { id } })
  await handler(req, res)
  expect(res.statusCode).toBe(404)
  expect(send).not.toHaveBeenCalled()
})

async function guestCookie() {
  const { req, res } = createMocks({ method: 'POST', query: { id }, headers })
  await prepare(req, res)
  expect(res.statusCode).toBe(204)
  const cookie = String(res.getHeader('Set-Cookie'))
  expect(cookie).toContain('HttpOnly')
  expect(cookie).toContain('Path=/api/orders')
  const [name, value] = cookie.split(';')[0].split('=')
  expect(value).toMatch(/^[a-zA-Z0-9_-]{43}$/)
  return { [name]: value }
}

test('provisions an order-scoped guest credential before any Core order call and reuses it on replay', async () => {
  const headersWithSpoofs = {
    ...headers, 'x-tenant-id': 'another-shop', 'x-user-id': 'another-buyer',
    'x-1sell-checkout-secret': 'client-supplied', 'x-guest-order-session': 'x'.repeat(43),
    'idempotency-key': 'replace-key',
  }
  const unprepared = createMocks({ method: 'POST', headers: headersWithSpoofs, body })
  await orders(unprepared.req, unprepared.res)
  expect(unprepared.res.statusCode).toBe(403)
  const cookies = await guestCookie()
  const provisionAgain = createMocks({ method: 'POST', query: { id }, headers })
  provisionAgain.req.cookies = cookies
  await prepare(provisionAgain.req, provisionAgain.res)
  expect(provisionAgain.res.statusCode).toBe(204)
  expect(provisionAgain.res.getHeader('Set-Cookie')).toBeUndefined()
  const otherOrder = createMocks({ method: 'POST', headers, body: { ...body, id: 'web-other' } })
  otherOrder.req.cookies = cookies
  await orders(otherOrder.req, otherOrder.res)
  expect(otherOrder.res.statusCode).toBe(403)
  expect(send).not.toHaveBeenCalled()

  for (const status of ['new', 'cancelled']) {
    send.mockResolvedValueOnce(Response.json({
      id, status, channel: 'web', total: 250, guest_email: 'redacted', guest_phone: 'redacted', secret,
    }, { status: 201, headers: { 'X-Guest-Order-Session': 'private-core-header' } }))
    const attempt = createMocks({
      method: 'POST', headers: headersWithSpoofs,
      body: { ...body, tenant_id: 'another-shop', user_id: 'another-buyer', fulfillment_method: 'pickup' },
    })
    attempt.req.cookies = cookies
    await orders(attempt.req, attempt.res)
    expect(attempt.res.statusCode).toBe(201)
    expect(attempt.res._getJSONData()).toEqual({ id, status, channel: 'web', total: 250 })
    expect(attempt.res.getHeader('X-Guest-Order-Session')).toBeUndefined()
    expect(attempt.res.getHeader('Cache-Control')).toBe('private, no-store')
  }
  for (const [url, init] of send.mock.calls) {
    expect(url).toBe('http://core.test/internal/on-prem/checkout')
    expect(init).toMatchObject({ method: 'POST', cache: 'no-store', redirect: 'error' })
    const outbound = new Headers(init?.headers)
    expect(outbound.get('idempotency-key')).toBe(id)
    expect(outbound.get('x-1sell-checkout-secret')).toBe(secret)
    expect(outbound.get('x-guest-order-session')).toBe(Object.values(cookies)[0])
    for (const header of ['authorization', 'x-user-id', 'x-tenant-id']) expect(outbound.has(header)).toBe(false)
    expect(JSON.parse(String(init?.body))).toEqual({ ...body, fulfillment_method: 'pickup', status: 'new', channel: 'web' })
  }
})

test('authenticates a buyer independently of the guest cookie and refuses an invalid bearer without fallback', async () => {
  const cookies = await guestCookie()
  const malformed = createMocks({ method: 'POST', headers: { ...headers, authorization: 'Basic value' }, body })
  malformed.req.cookies = cookies
  await orders(malformed.req, malformed.res)
  expect(malformed.res.statusCode).toBe(401)
  expect(send).not.toHaveBeenCalled()

  for (const status of [401, 201]) {
    send.mockResolvedValueOnce(Response.json({ id, status: 'new', total: 250 }, { status }))
    const { req, res } = createMocks({
      method: 'POST', headers: { ...headers, authorization: 'Bearer buyer-token' },
      body: { ...body, fulfillment_method: 'delivery', shipping: { address: { display: 'Manual destination' } } },
    })
    req.cookies = cookies
    await orders(req, res)
    expect(res.statusCode).toBe(status)
    expect(res.getHeader('Set-Cookie')).toBeUndefined()
  }
  expect(send).toHaveBeenCalledTimes(2)
  for (const [url, init] of send.mock.calls) {
    expect(url).toBe('http://core.test/internal/on-prem/checkout')
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer buyer-token')
    expect(new Headers(init?.headers).has('x-guest-order-session')).toBe(false)
  }
})

test.each([
  ['ON_PREM_CHECKOUT_ENABLED', ''], ['ON_PREM_CHECKOUT_ENABLED', 'yes'],
  ['ON_PREM_CHECKOUT_SECRET', ''], ['ON_PREM_CHECKOUT_SECRET', 'A'.repeat(64)],
  ['CORE_API_BASE_URL', ''], ['CORE_TENANT_ID', 'other'],
])('fails closed with an invalid %s when enabled', async (name, value) => {
  process.env[name] = value
  const intent = createMocks({ method: 'POST', headers, body })
  await orders(intent.req, intent.res)
  expect(intent.res.statusCode).toBe(503)
  const guest = createMocks({ method: 'POST', headers, query: { id } })
  await prepare(guest.req, guest.res)
  expect(guest.res.statusCode).toBe(503)
  const cancellation = createMocks({ method: 'POST', headers, query: { id } })
  await cancel(cancellation.req, cancellation.res)
  expect(cancellation.res.statusCode).toBe(503)
  expect(send).not.toHaveBeenCalled()
})

test('denies non-checkout methods, missing storefront provenance, redirects and unexpected results', async () => {
  for (const method of ['GET', 'PATCH', 'DELETE'] as const) {
    const { req, res } = createMocks({ method, headers, body })
    await orders(req, res)
    expect(res.statusCode).toBe(405)
  }
  const unmarked = createMocks({ method: 'POST', headers: { host: headers.host }, body })
  await orders(unmarked.req, unmarked.res)
  expect(unmarked.res.statusCode).toBe(403)
  expect(send).not.toHaveBeenCalled()

  for (const response of [
    Response.redirect('https://outside.invalid/'),
    Response.json({ id: 'web-foreign', status: 'new', total: 250 }),
  ]) {
    send.mockResolvedValueOnce(response)
    const { req, res } = createMocks({ method: 'POST', headers: { ...headers, authorization: 'Bearer buyer-token' }, body })
    await orders(req, res)
    expect(res.statusCode).toBe(502)
    expect(res.getHeader('Location')).toBeUndefined()
  }
  expect(send).toHaveBeenCalledTimes(2)
})

test.each([undefined, '0'])('keeps the previous path when activation is %p', async enabled => {
  if (enabled === undefined) delete process.env.ON_PREM_CHECKOUT_ENABLED
  else process.env.ON_PREM_CHECKOUT_ENABLED = enabled
  send.mockResolvedValueOnce(Response.json({ id }, { status: 201 }))
  const { req, res } = createMocks({ method: 'POST', headers, body })
  await orders(req, res)
  expect(res.statusCode).toBe(201)
  const [url, init] = send.mock.calls[0]!
  expect(url).toBe('http://core.test/api/v1/orders')
  expect(new Headers(init?.headers).has('x-1sell-checkout-secret')).toBe(false)
})

test.each(['1',''])('a configured SaaS storefront ignores on-prem activation %p', flag => {
  process.env.ON_PREM_CHECKOUT_ENABLED = flag
  expect(onPremCheckoutConnection({ hostname: 'saas.example.test', tenantId: 'default' })).toBeUndefined()
})

test('cancels only the matching guest session and projects the confirmed response', async () => {
  const cookies = await guestCookie()
  for (const [guestHeaders, provided, status] of [
    [{ host: headers.host }, cookies, 403],
    [headers, {}, 404],
    [{ ...headers, authorization: 'Basic invalid' }, cookies, 401],
  ] as const) {
    const { req, res } = createMocks({ method: 'POST', query: { id }, headers: guestHeaders })
    req.cookies = provided
    await cancel(req, res)
    expect(res.statusCode).toBe(status)
  }
  const otherOrder = createMocks({ method: 'POST', query: { id: 'web-other' }, headers })
  otherOrder.req.cookies = cookies
  await cancel(otherOrder.req, otherOrder.res)
  expect(otherOrder.res.statusCode).toBe(404)
  expect(send).not.toHaveBeenCalled()

  for (const status of [200, 200, 409]) {
    send.mockResolvedValueOnce(Response.json({ id, status: 'cancelled', guest_email: 'redacted' }, { status }))
    const { req, res } = createMocks({
      method: 'POST', query: { id }, headers: { ...headers, 'x-guest-order-session': 'x'.repeat(43) },
    })
    req.cookies = cookies
    await cancel(req, res)
    expect(res.statusCode).toBe(status)
    expect(res._getJSONData()).toEqual(status === 200 ? { id, status: 'cancelled' } : { error: 'order_cancel_rejected' })
    expect(res.getHeader('Cache-Control')).toBe('private, no-store')
  }

  for (const [url, init] of send.mock.calls) {
    expect(String(url)).toBe(`http://core.test/api/v1/orders/${id}/cancel`)
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', cache: 'no-store' })
    const outbound = new Headers(init?.headers)
    expect(outbound.get('x-guest-order-session')).toBe(Object.values(cookies)[0])
    expect(outbound.has('x-1sell-checkout-secret')).toBe(false)
  }
})

test('does not use a guest cookie to retry a refused buyer cancellation', async () => {
  const cookies = await guestCookie()
  send.mockResolvedValueOnce(Response.json({}, { status: 401 }))
  const { req, res } = createMocks({
    method: 'POST', query: { id }, headers: { ...headers, authorization: 'Bearer invalid' },
  })
  req.cookies = cookies
  await cancel(req, res)
  expect(res.statusCode).toBe(401)
  expect(send).toHaveBeenCalledTimes(1)
  const outbound = new Headers(send.mock.calls[0]?.[1]?.headers)
  expect(outbound.get('authorization')).toBe('Bearer invalid')
  expect(outbound.has('x-guest-order-session')).toBe(false)
})
