import { createMocks } from 'node-mocks-http'
import storeFetch from 'cross-fetch'
import session from '../../pages/api/auth/session'
import orders from '../../pages/api/account/orders'
import { buyerCookieName } from '../../lib/server/buyer-cookie'
import { startBuyerOAuth, finishBuyerOAuth } from '../../lib/server/storefront-oauth'

jest.mock('cross-fetch', () => jest.fn())
const upstream = jest.mocked(storeFetch)
const originalEnv = process.env
const host = 'shop.example.test'
const token = 'fixture-auth-token'
const revision = 'r'.repeat(22)
const marker = { host, 'x-requested-with': 'storefront', 'x-storefront-buyer': revision }

beforeEach(() => {
  upstream.mockReset()
  process.env = { ...originalEnv, SAAS_VERIFIED_DOMAINS: JSON.stringify({ [host]: 'fixture' }),
    CORE_API_BASE_URL: 'http://isolated-core.test/api/v1/' }
})
afterEach(() => { process.env = originalEnv })

test('profile, protected buyer read and logout use only the store cookie', async () => {
  const profile = createMocks({ method: 'GET', headers: { host } })
  profile.req.cookies = { [buyerCookieName]: token + '~' + revision }
  upstream.mockResolvedValueOnce(Response.json({ email: 'buyer@example.test', id: 8, extra: 'private' }))
  await session(profile.req, profile.res)
  expect(profile.res._getJSONData()).toEqual({ session: { email: 'buyer@example.test', revision } })
  expect(profile.res.getHeader('Cache-Control')).toBe('private, no-store')
  expect(new Headers(upstream.mock.calls[0][1]?.headers).get('authorization')).toBe('Bearer ' + token)
  expect(upstream.mock.calls[0][0]).toBe('http://isolated-core.test/api/v1/auth/me')

  const foreign = createMocks({ method: 'GET', headers: { ...marker, 'x-storefront-buyer': 's'.repeat(22) } })
  foreign.req.cookies = profile.req.cookies
  await orders(foreign.req, foreign.res)
  expect(foreign.res.statusCode).toBe(409)
  expect(upstream).toHaveBeenCalledTimes(1)

  const current = createMocks({ method: 'GET', headers: marker })
  current.req.cookies = profile.req.cookies
  upstream.mockResolvedValueOnce(Response.json([{ id: 'my-order' }]))
  await orders(current.req, current.res)
  expect(current.res._getJSONData()).toEqual([{ id: 'my-order' }])
  expect(new Headers(upstream.mock.calls[1][1]?.headers).get('authorization')).toBe('Bearer ' + token)

  for (const [headers, expected] of [[{ host }, 403], [marker, 204]] as const) {
    const logout = createMocks({ method: 'DELETE', headers })
    logout.req.cookies = profile.req.cookies
    await session(logout.req, logout.res)
    expect(logout.res.statusCode).toBe(expected)
    if (expected === 204) expect(logout.res.getHeader('Set-Cookie')).toMatch(/HttpOnly.*Max-Age=0/)
  }
})

test.each(['google', 'vk'] as const)('OAuth %s binds state and only accepts a Core-issued session', async provider => {
  const providerOrigin = provider === 'google' ? 'https://accounts.google.com' : 'https://oauth.vk.com'
  const state = 'fixture-state-1234567'
  const callback = `https://${host}/api/auth/${provider}/callback`
  const url = new URL('/authorize', providerOrigin)
  url.searchParams.set('redirect_uri', callback)
  url.searchParams.set('state', state)
  upstream.mockResolvedValueOnce(Response.json({ redirect_url: url.href }))
  const start = createMocks({ method: 'GET', headers: { host }, query: { return: 'https://other.invalid' } })
  start.res.redirect = jest.fn((destination: string) => { start.res.setHeader('Location', destination); start.res.status(307).end() }) as typeof start.res.redirect
  await startBuyerOAuth(provider)(start.req, start.res)
  expect(start.res.getHeader('Location')).toBe(url.href)
  const [cookie, value] = String(start.res.getHeader('Set-Cookie')).split(';')[0].split('=')
  expect(value).toBeTruthy()

  for (const [supplied, result, destination] of [
    ['wrong-state-1234567', undefined, '/account?error=oauth_failed'],
    [state, { email: 'unverified@example.test' }, '/account?error=oauth_failed'],
    [state, { access_token: token, refresh_token: 'unused-fixture' }, '/account'],
  ] as const) {
    const finish = createMocks({ method: 'GET', headers: { host }, query: { code: 'fake-provider-code', state: supplied } })
    finish.req.cookies = { [cookie]: value }
    if (result) upstream.mockResolvedValueOnce(Response.json(result))
    finish.res.redirect = jest.fn((target: string) => { finish.res.setHeader('Location', target); finish.res.status(307).end() }) as typeof finish.res.redirect
    await finishBuyerOAuth(provider)(finish.req, finish.res)
    expect(finish.res.getHeader('Location')).toBe(destination)
    expect(String(finish.res.getHeader('Set-Cookie'))).toContain('Max-Age=0')
    expect(String(finish.res.getHeader('Set-Cookie')).includes(token)).toBe(destination === '/account')
    expect(finish.res._getData()).not.toContain('unused-fixture')
  }
  expect(upstream).toHaveBeenCalledTimes(3)
})
