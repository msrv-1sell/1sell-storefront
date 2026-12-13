import fetch from 'cross-fetch'
import { createMocks } from '../../__mocks__/node-mocks-http'
import handler from '../../pages/api/utils/address/suggest'

jest.mock('cross-fetch', () => jest.fn())

const mockFetch = jest.mocked(fetch)
const host = 'suggest.example.test'
const address = 'Синтетическая улица, 42'
const token = 'synthetic-suggest-token'

describe('/api/utils/address/suggest', () => {
  const originalEnv = process.env

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      CORE_API_BASE_URL: 'http://core.test/api/v1',
      SAAS_VERIFIED_DOMAINS: JSON.stringify({ [host]: 'fixture' }),
    }
    mockFetch.mockReset()
  })

  afterEach(() => {
    process.env = originalEnv
    jest.restoreAllMocks()
  })

  it('возвращает 503 и пишет только фиксированную диагностику при ошибке транспорта', async () => {
    mockFetch.mockImplementation(async url => {
      const error = new Error(`Request failed for ${url}&token=${token}`)
      throw Object.assign(error, { cause: { token } })
    })
    const log = jest.spyOn(console, 'error').mockImplementation(() => {})
    const { req, res } = createMocks({ method: 'GET', query: { q: address }, headers: { host } })

    await handler(req, res)

    const upstreamUrl = new URL(String(mockFetch.mock.calls[0][0]))
    expect(upstreamUrl.searchParams.get('q')).toBe(address)
    expect(upstreamUrl.searchParams.get('country')).toBe('RU')
    expect(res.statusCode).toBe(503)
    expect(res._getJSONData()).toEqual({ error: 'Core API unavailable' })
    expect(log.mock.calls).toEqual([['Address suggest: Core request or response failed']])
  })

  it('сохраняет ответы Core и заголовки ограничителя для своего магазина', async () => {
    const suggestions = { suggestions: [{ value: address }] }
    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify(suggestions)))
    mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Rate limited' }), {
      status: 429, headers: { 'Retry-After': '2', 'RateLimit-Remaining': '0' },
    }))
    const makeRequest = () => createMocks({ method: 'GET', query: { q: address, country: 'KZ' }, headers: { host } })
    const ok = makeRequest()
    const limited = makeRequest()

    await handler(ok.req, ok.res)
    await handler(limited.req, limited.res)

    expect(ok.res.statusCode).toBe(200)
    expect(ok.res._getJSONData()).toEqual(suggestions)
    expect(limited.res.statusCode).toBe(429)
    expect(limited.res._getJSONData()).toEqual({ error: 'Rate limited' })
    expect(limited.res.getHeader('retry-after')).toBe('2')
    expect(limited.res.getHeader('ratelimit-remaining')).toBe('0')
    const [url, options] = mockFetch.mock.calls[0]
    expect(new URL(String(url)).searchParams.get('country')).toBe('KZ')
    expect(new Headers(options?.headers).get('host')).toBe(host)
  })

  it('отказывает неизвестному магазину до обращения к Core', async () => {
    const { req, res } = createMocks({
      method: 'GET', query: { q: address }, headers: { host: 'unknown.example.test' },
    })
    await handler(req, res)
    expect(res.statusCode).toBe(404)
    expect(mockFetch).not.toHaveBeenCalled()
  })
})
