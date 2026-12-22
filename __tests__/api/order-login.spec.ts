import fetchFromNode from 'cross-fetch'
import { createMocks } from 'node-mocks-http'
import orderLogin from '../../pages/api/auth/order-login'

jest.mock('cross-fetch', () => jest.fn())
const upstream = jest.mocked(fetchFromNode)
const originalEnv = process.env
const host = 'shop.example.test'
const email = 'buyer@example.test'
const headers = { host, 'x-requested-with': 'storefront' }

beforeEach(() => {
  upstream.mockReset()
  process.env = {
    ...originalEnv,
    SAAS_LEGAL_MODE: 'required',
    SAAS_VERIFIED_DOMAINS: JSON.stringify({ [host]: 'shop' }),
    CORE_API_BASE_URL: 'https://core.example.test/api/v1/',
  }
  delete process.env.STORE_PRIVACY_NOTICES
})

afterEach(() => { process.env = originalEnv })

test('uses only the host-scoped order login routes and drops the refresh token', async () => {
  upstream.mockResolvedValueOnce(Response.json({ status: 'accepted' }, { status: 202 }))
    .mockResolvedValueOnce(Response.json({ access_token: 'fixture-access', refresh_token: 'fixture-refresh' }))
  const code = createMocks({ method: 'POST', headers, body: { action: 'send', email } })
  await orderLogin(code.req, code.res)
  expect(code.res.statusCode).toBe(202)
  expect(code.res._getJSONData()).toEqual({ status: 'accepted' })

  const login = createMocks({ method: 'POST', headers, body: { action: 'verify', email, otp_code: '2222' } })
  await orderLogin(login.req, login.res)
  expect(login.res._getJSONData()).toEqual({ session: { email, revision: expect.any(String) } })
  expect(login.res._getData()).not.toContain('fixture-access')
  expect(login.res.getHeader('Set-Cookie')).toMatch(/fixture-access~[^;]+; HttpOnly; SameSite=Lax;/)
  expect(login.res.getHeader('Cache-Control')).toBe('private, no-store')
  const observed = upstream.mock.calls.map(([url, init]) => ({
    url, host: new Headers(init?.headers).get('host'), body: JSON.parse(String(init?.body)),
  }))
  expect(observed).toEqual([
    { url: 'https://core.example.test/internal/v1/storefront/login-code', host, body: { email } },
    { url: 'https://core.example.test/internal/v1/storefront/login', host, body: { email, otp_code: '2222' } },
  ])
})

test('old Core and malformed code do not fall back to another authentication route', async () => {
  upstream.mockResolvedValueOnce(Response.json({ error: 'synthetic-service-detail' }, { status: 404 }))
  const request = createMocks({ method: 'POST', headers, body: { action: 'send', email } })
  await orderLogin(request.req, request.res)
  expect(request.res.statusCode).toBe(502)
  expect(request.res._getJSONData()).toEqual({ error: 'order_login_unavailable' })

  const invalid = createMocks({ method: 'POST', headers, body: { action: 'verify', email, otp_code: '22' } })
  await orderLogin(invalid.req, invalid.res)
  expect(invalid.res.statusCode).toBe(400)
  process.env.SAAS_LEGAL_MODE = 'pilot'
  const pilot = createMocks({ method: 'POST', headers, body: { action: 'send', email } })
  await orderLogin(pilot.req, pilot.res)
  expect(pilot.res.statusCode).toBe(404)
  expect(upstream).toHaveBeenCalledTimes(1)
})
