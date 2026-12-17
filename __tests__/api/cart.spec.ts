import { createMocks, RequestMethod } from '../../__mocks__/node-mocks-http';
import type { NextApiRequest, NextApiResponse } from 'next';
import cartHandler from '../../pages/api/cart';
import fetch from 'cross-fetch';

jest.mock('cross-fetch', () => jest.fn());

describe('/api/cart', () => {
  const mockFetch = fetch as unknown as jest.Mock;

  beforeEach(() => {
    mockFetch.mockReset();
    process.env.CORE_API_BASE_URL = 'http://core-api.test/api/v1';
  });

  afterEach(() => {
    delete process.env.CORE_API_BASE_URL;
  });

  it('GET - проксирует запрос и возвращает ETag', async () => {
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: 'GET' as RequestMethod,
      query: { cart_id: 'test-cart-123' },
    });

    mockFetch.mockResolvedValue({
      status: 200,
      headers: new Map([['etag', '"abc123"']]),
      text: async () => JSON.stringify({ id: 'test-cart-123', items: [], total: 0 }),
    } as any);

    await cartHandler(req, res);

    expect(res.statusCode).toBe(200);
    expect((res as any)._getHeaders()['etag']).toBe('"abc123"');
    expect(JSON.parse((res as any)._getData())).toEqual({
      id: 'test-cart-123',
      items: [],
      total: 0,
    });
  });

  it('GET - работает без cart_id, сервер сам определяет корзину', async () => {
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: 'GET' as RequestMethod,
      query: {},
    });

    mockFetch.mockResolvedValue({
      status: 200,
      headers: new Map([['etag', '"abc123"']]),
      text: async () => JSON.stringify({ id: 'srv-cart', items: [], total: 0 }),
    } as any);

    await cartHandler(req, res);

    expect(res.statusCode).toBe(200);
    expect(JSON.parse((res as any)._getData())).toEqual({ id: 'srv-cart', items: [], total: 0 });
  });

  it('on-prem сохраняет гостевую cookie Core вместо legacy cart_id', async () => {
    const cookie = `guest_token=${'a'.repeat(32)}; HttpOnly; Path=/; SameSite=Lax`;
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>();
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ id: 'guest-cart', items: [] }), {
      status: 200, headers: { 'set-cookie': cookie, etag: 'W/"1"' },
    }));
    await cartHandler(req, res);
    expect(res.getHeader('Set-Cookie')).toBe(cookie);
    expect(res.getHeader('ETag')).toBe('W/"1"');
  });

  it('on-prem с гостевой cookie передаёт условие очистки только для текущей сессии', async () => {
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: 'DELETE', query: { cart_id: 'other-cart' },
      headers: { 'x-requested-with': 'storefront', 'if-match': 'W/"2"', 'x-cart-id': 'other-cart' },
    });
    req.cookies = { guest_token: 'a'.repeat(32), cart_id: 'other-cart' };
    mockFetch.mockResolvedValue(new Response(null, { status: 204 }));
    await cartHandler(req, res);
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe('http://core-api.test/api/v1/cart');
    expect(Object.fromEntries(init.headers)).toEqual({
      accept: 'application/json', cookie: `guest_token=${'a'.repeat(32)}`, 'if-match': 'W/"2"',
    });
    expect(init.body).toBeUndefined();
    expect(res.statusCode).toBe(204);
  });

  it('POST - проксирует Idempotency-Key', async () => {
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: 'POST' as RequestMethod,
      headers: {
        'idempotency-key': 'unique-key-123',
      },
      body: { items: [] },
    });

    mockFetch.mockResolvedValue({
      status: 201,
      headers: new Map([['etag', '"xyz789"']]),
      text: async () => JSON.stringify({ id: 'new-cart', items: [], total: 0 }),
    } as any);

    await cartHandler(req, res);

    expect(mockFetch).toHaveBeenCalledWith(
      'http://core-api.test/api/v1/cart',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'Idempotency-Key': 'unique-key-123',
        }),
      })
    );
    expect(res.statusCode).toBe(201);
  });

  it('обрабатывает ошибку 409 (conflict)', async () => {
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: 'POST' as RequestMethod,
      body: { items: [] },
    });

    mockFetch.mockResolvedValue({
      status: 409,
      headers: new Map(),
      text: async () => JSON.stringify({ error: 'conflict', message: 'ETag mismatch' }),
    } as any);

    await cartHandler(req, res);

    expect(res.statusCode).toBe(409);
    expect(JSON.parse((res as any)._getData())).toEqual({
      error: 'conflict',
      message: 'ETag mismatch',
    });
  });

  it('обрабатывает ошибку 422 (validation)', async () => {
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: 'POST' as RequestMethod,
      body: { invalid: 'data' },
    });

    mockFetch.mockResolvedValue({
      status: 422,
      headers: new Map(),
      text: async () => JSON.stringify({ error: 'validation_error', details: [] }),
    } as any);

    await cartHandler(req, res);

    expect(res.statusCode).toBe(422);
  });

  it('возвращает 405 для неподдерживаемых методов', async () => {
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: 'PUT' as RequestMethod,
      query: { cart_id: 'test-cart-123' },
    });

    await cartHandler(req, res);

    expect(res.statusCode).toBe(405);
    expect((res as any)._getHeaders()['allow']).toBe('GET, POST, DELETE');
  });

  it.each([
    [{ 'if-match': 'W/"4"' }, 403],
    [{ 'x-requested-with': 'storefront' }, 428],
  ])('для DELETE проверяет заголовки %j', async (headers, status) => {
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({ method: 'DELETE', headers });
    await cartHandler(req, res);
    expect(res.statusCode).toBe(status);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('отклоняет DELETE с телом', async () => {
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: 'DELETE', body: { cart_id: 'other-cart' },
      headers: { 'x-requested-with': 'storefront', 'if-match': 'W/"4"', 'content-length': '24' },
    });
    await cartHandler(req, res);
    expect(res.statusCode).toBe(422);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each([204, 409, 404])('DELETE сохраняет сессию магазина и возвращает %i без повторной попытки', async status => {
    const domains = process.env.SAAS_VERIFIED_DOMAINS;
    process.env.SAAS_VERIFIED_DOMAINS = '{"one.example.test":"one"}';
    try {
      const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
        method: 'DELETE',
        query: { cart_id: 'other-cart' },
        headers: {
          host: 'one.example.test',
          'x-requested-with': 'storefront',
          'x-tenant-id': 'two',
          'x-user-id': 'other-buyer',
          'x-cart-id': 'other-cart',
          'if-match': 'W/"4"',
          ...(status === 204 ? {} : { authorization: 'Bearer buyer-token' }),
        },
      });
      req.cookies = { guest_token: 'a'.repeat(32), cart_id: 'other-cart' };
      mockFetch.mockResolvedValue(new Response(status === 204 ? null : '{"error":"cart_changed"}', { status }));
      await cartHandler(req, res);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe('http://core-api.test/api/v1/cart');
      expect(init.method).toBe('DELETE');
      expect(init.body).toBeUndefined();
      expect(Object.fromEntries(init.headers)).toEqual({
        accept: 'application/json',
        cookie: 'guest_token=' + 'a'.repeat(32),
        host: 'one.example.test',
        'if-match': 'W/"4"',
        ...(status === 204 ? {} : { authorization: 'Bearer buyer-token' }),
      });
      expect(res.statusCode).toBe(status);
      if (status === 204) expect((res as any)._getData()).toBe('');
    } finally {
      if (domains === undefined) delete process.env.SAAS_VERIFIED_DOMAINS;
      else process.env.SAAS_VERIFIED_DOMAINS = domains;
    }
  });

  it('dev fallback работает без CORE_API_BASE_URL', async () => {
    delete process.env.CORE_API_BASE_URL;

    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: 'GET' as RequestMethod,
      query: { cart_id: 'dev-cart' },
    });

    await cartHandler(req, res);

    expect(res.statusCode).toBe(200);
    expect((res as any)._getHeaders()['etag']).toBeTruthy();
    expect(JSON.parse((res as any)._getData())).toEqual({
      id: 'dev-cart',
      items: [],
      total: 0,
    });
  });
});

