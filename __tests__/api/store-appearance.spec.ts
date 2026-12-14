import fetch from 'cross-fetch'
import { createMocks } from '../../__mocks__/node-mocks-http'
import handler from '../../pages/api/appearance'
import { publicAppearanceSchema, storefrontMediaPath } from '../../lib/store-appearance'

jest.mock('cross-fetch', () => jest.fn())
const core = jest.mocked(fetch)
const host = 'layout.example.test'
const env = process.env

beforeEach(() => {
  core.mockReset()
  process.env = { ...env, CORE_API_BASE_URL: 'http://core.test/api/v1/', SAAS_VERIFIED_DOMAINS: JSON.stringify({ [host]: 'fixture' }) }
})
afterEach(() => { process.env = env })

it('selects only the top-level published layout; legacy and unknown values keep the brand and use standard', () => {
  const settings = { brand: 'Atelier', layout: 'editorial', storefront_id: 'atelier-paper', storefront_version: '1.0.0' }
  for (const layout of [undefined, 'future-layout', 'standard']) {
    const result = publicAppearanceSchema.parse({ version: 'rev', settings, layout })
    expect(result.layout).toBe('standard')
    expect(result.settings).toMatchObject({ brand: 'Atelier' })
    expect(result.settings).not.toHaveProperty('layout')
  }
  expect(publicAppearanceSchema.parse({ version: 'rev', settings, layout: 'editorial' }).layout).toBe('editorial')
  expect(publicAppearanceSchema.parse({ version: null, settings: null })).toEqual({
    version: null, settings: null, layout: 'standard',
  })
})

it.each([
  '//wrong.example.test/media/logo.png', 'https://wrong.example.test/media/logo.png', '/media/../catalog',
  '/media/%2e%2e/orders', '/media/one%2ftwo.png', '/media/a.png?url=https://wrong.example.test',
])('rejects nonlocal or noncanonical media %s', value => {
  expect(storefrontMediaPath(value)).toBeNull()
})

it('projects trusted fields, drops arbitrary resource fields and scopes Core by the verified host', async () => {
  core.mockResolvedValue(new Response(JSON.stringify({
    version: 'rev', layout: 'editorial', css: 'background:red',
    settings: { theme: 'soft', accent: '#9A3412', logo_url: 'https://wrong.example.test/logo.png',
      cover_url: '/media/fixture/cover%20photo.webp', remote_script: 'https://wrong.example.test/script.js' },
  })))
  const { req, res } = createMocks({ method: 'GET', headers: { host, 'x-tenant-id': 'other', authorization: 'Bearer fixture' } })
  await handler(req, res)
  expect(res.statusCode).toBe(200)
  expect(res.getHeader('cache-control')).toBe('private, no-store')
  expect(res._getJSONData()).toMatchObject({ layout: 'editorial', settings: {
    accent: '#9A3412', logo_url: null, cover_url: '/media/fixture/cover%20photo.webp',
  } })
  expect(res._getJSONData()).not.toHaveProperty('css')
  expect(res._getJSONData().settings).not.toHaveProperty('remote_script')
  const [url, options] = core.mock.calls[0]
  expect(url).toBe('http://core.test/api/v1/meta/appearance')
  expect(new Headers(options?.headers).get('host')).toBe(host)
  expect(new Headers(options?.headers).has('x-tenant-id')).toBe(false)
  expect(new Headers(options?.headers).has('authorization')).toBe(false)
})

it('hides an invalid upstream response and declines an unknown host', async () => {
  core.mockResolvedValue(new Response('invalid JSON'))
  const invalid = createMocks({ method: 'GET', headers: { host } })
  await handler(invalid.req, invalid.res)
  expect(invalid.res.statusCode).toBe(503)
  expect(invalid.res._getJSONData()).toEqual({ error: 'Storefront appearance unavailable' })

  core.mockClear()
  const wrongStore = createMocks({ method: 'GET', headers: { host: 'wrong.example.test' } })
  await handler(wrongStore.req, wrongStore.res)
  expect(wrongStore.res.statusCode).toBe(404)
  expect(core).not.toHaveBeenCalled()
})
