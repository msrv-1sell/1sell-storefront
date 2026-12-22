import { createMocks } from 'node-mocks-http'
import type { NextApiRequest, NextApiResponse } from 'next'
import fetch from 'cross-fetch'
import verify from '../../pages/api/auth/otp/verify'

jest.mock('cross-fetch', () => jest.fn())

const coreFetch = jest.mocked(fetch)
const originalEnv = process.env
const email = 'reader@example.test'

beforeEach(() => {
  coreFetch.mockReset()
  process.env = {
    ...originalEnv,
    SAAS_VERIFIED_DOMAINS: '{"one.example.test":"one"}',
    CORE_API_BASE_URL: 'http://fixture-core.example.test/api/v1/',
  }
})

afterEach(() => { process.env = originalEnv })

function request() {
  return createMocks<NextApiRequest, NextApiResponse>({
    method: 'POST',
    headers: { host: 'one.example.test', 'x-requested-with': 'storefront' },
    body: { email, otp: '1234' },
  })
}

it('uses the Core OTP once and keeps both Core credentials out of JavaScript', async () => {
  const { req, res } = request()
  const token = 'issued-by-core'
  coreFetch.mockResolvedValue(Response.json({ access_token: token, refresh_token: 'fixture-refresh' }))

  await verify(req, res)

  expect(coreFetch).toHaveBeenCalledTimes(1)
  expect(coreFetch).toHaveBeenCalledWith(
    'http://fixture-core.example.test/api/v1/auth/login',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ email, otp_code: '1234' }) }),
  )
  expect(res.statusCode).toBe(200)
  expect(res.getHeader('Cache-Control')).toBe('private, no-store')
  const reply = res._getJSONData() as { session: { revision: string } }
  expect(reply).toEqual({ session: { email, revision: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/) } })
  expect(res.getHeader('Set-Cookie')).toMatch(new RegExp(`=${token}~${reply.session.revision}; HttpOnly; SameSite=Lax; Path=/;`))
  expect(res._getData()).not.toContain(token)
  expect(res._getData()).not.toContain('fixture-refresh')
})

it.each([
  { status: 'confirmed' }, { status: 'not_found' }, { status: 'invalid' },
  { session: { token: 'untrusted-format' } }, { access_token: '' }, { access_token: 'line\nbreak' },
])('rejects successful HTTP responses without a usable Core access token (%p)', async payload => {
  const { req, res } = request()
  coreFetch.mockResolvedValue(Response.json(payload))
  await verify(req, res)
  expect(res.statusCode).toBe(502)
  expect(res._getJSONData()).toEqual({ error: 'Core session unavailable' })
})

it('returns Core auth refusal without an access token or upstream response details', async () => {
  const { req, res } = request()
  coreFetch.mockResolvedValue(Response.json({ detail: 'fixture private marker' }, { status: 401 }))
  await verify(req, res)
  expect(res.statusCode).toBe(401)
  expect(res._getJSONData()).toEqual({ error: 'Invalid or expired OTP' })
})
