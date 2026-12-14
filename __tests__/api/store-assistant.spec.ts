import fetch from 'cross-fetch';
import { createMocks } from '../../__mocks__/node-mocks-http';
import handler from '../../pages/api/assistant';

jest.mock('cross-fetch', () => jest.fn());
const core = jest.mocked(fetch);
const host = 'assistant.example.test';
const env = process.env;
const privateFields = { assistant_budget: { remaining: '12345' }, ai_pack_offers: [{ amount_kopecks: '29000' }] };

beforeEach(() => {
  core.mockReset();
  process.env = { ...env, CORE_API_BASE_URL: 'http://core.test/api/v1/', SAAS_VERIFIED_DOMAINS: JSON.stringify({ [host]: 'fixture' }) };
});
afterEach(() => { process.env = env; });

async function request(method: 'GET' | 'POST', status: number, body: unknown) {
  core.mockResolvedValue(new Response(JSON.stringify(body), { status }));
  const { req, res } = createMocks({ method, headers: { host, authorization: 'Bearer fixture', 'x-tenant-id': 'other' },
    body: method === 'POST' ? { query: 'Рюкзак' } : undefined });
  await handler(req, res);
  expect(res.getHeader('cache-control')).toBe('private, no-store');
  return res;
}

it('returns only public status and product recommendations for the verified storefront', async () => {
  const status = await request('GET', 200, { enabled: true, ...privateFields });
  expect(status._getJSONData()).toEqual({ enabled: true });

  const recommendation = { product_id: 'p', offer_id: 'o', title: 'Рюкзак', amount_kopecks: 150000, available_quantity: 1.5,
    color: 'Синий', size: null };
  const result = await request('POST', 200, { shopping: true, items: [{ ...recommendation, ...privateFields }], ...privateFields });
  expect(result._getJSONData()).toEqual({ shopping: true, items: [recommendation] });
  const [url, options] = core.mock.calls[1];
  expect(url).toBe('http://core.test/api/v1/assistant/search');
  expect(new Headers(options?.headers).get('host')).toBe(host);
  expect(new Headers(options?.headers).has('authorization')).toBe(false);
  expect(new Headers(options?.headers).has('x-tenant-id')).toBe(false);
});

it.each([
  [429, 'ai_token_limit_reached', 'ai_token_limit_reached'],
  [429, 'rate_limited', 'assistant_rate_limited'],
  [403, 'ai_budget_unavailable', 'assistant_unavailable'],
  [404, 'assistant_unavailable', 'assistant_unavailable'],
  [422, 'validation_error', 'http_422'],
  [502, 'assistant_model_unavailable', 'http_502'],
])('returns HTTP %i with only public code for %s', async (status, upstreamCode, publicCode) => {
  const res = await request('POST', status, { error: { code: upstreamCode, trace_id: 'fixture', details: privateFields }, ...privateFields });
  expect(res.statusCode).toBe(status);
  expect(res._getJSONData()).toEqual({ error: { code: publicCode } });
});

it('handles an unrecognized rate response and validates successful output', async () => {
  const rate = await request('POST', 429, 'non-object rate response');
  expect(rate._getJSONData()).toEqual({ error: { code: 'assistant_rate_limited' } });
  const invalid = await request('POST', 200, { shopping: true, ...privateFields });
  expect(invalid.statusCode).toBe(502);
  expect(invalid._getJSONData()).toEqual({ error: { code: 'http_502' } });
});
