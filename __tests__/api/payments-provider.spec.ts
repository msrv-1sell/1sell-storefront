import { createMocks, RequestMethod } from '../../__mocks__/node-mocks-http';
import type { NextApiRequest, NextApiResponse } from 'next';
import providerCreateHandler from '../../pages/api/payments/provider/create';
import providerConfirmHandler from '../../pages/api/payments/provider/confirm';

const mockFetch = jest.fn();

describe('API /api/payments/provider', () => {
  beforeAll(() => {
    (global as any).fetch = mockFetch;
  });

  beforeEach(() => {
    mockFetch.mockReset();
    process.env.CORE_API_BASE_URL = 'http://core-api.test/api/v1';
  });

  afterEach(() => {
    delete process.env.CORE_API_BASE_URL;
  });

  afterAll(() => {
    delete (global as any).fetch;
  });

  it('create проксирует тело и возвращает ответ провайдера', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/json' : null) },
      text: async () => JSON.stringify({ token: 'pt-123', status: 'requires_action', redirect_url: 'https://pay.local/redirect' }),
    });

    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: 'POST' as RequestMethod,
      body: { amount: 1990, return_url: 'https://site.local/checkout' },
    });

    await providerCreateHandler(req, res);

    expect(mockFetch).toHaveBeenCalledWith(
      'http://core-api.test/api/v1/payments/provider/create',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ amount: 1990, return_url: 'https://site.local/checkout' }),
      })
    );
    expect(res.statusCode).toBe(200);
    expect(JSON.parse((res as any)._getData())).toEqual({ token: 'pt-123', status: 'requires_action', redirect_url: 'https://pay.local/redirect' });
  });

  it('create валидирует amount и return_url', async () => {
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: 'POST' as RequestMethod,
      body: { amount: 0 },
    });

    await providerCreateHandler(req, res);

    expect(res.statusCode).toBe(400);
    expect(JSON.parse((res as any)._getData())).toMatchObject({ error: 'invalid_amount' });
  });

  it('create возвращает 400 если нет return_url', async () => {
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: 'POST' as RequestMethod,
      body: { amount: 100 },
    });

    await providerCreateHandler(req, res);

    expect(res.statusCode).toBe(400);
    expect(JSON.parse((res as any)._getData())).toMatchObject({ error: 'invalid_return_url' });
  });

  it('confirm возвращает 202 для requires_action', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      text: async () => JSON.stringify({ token: 'pt-123', status: 'requires_action', redirect_url: 'https://pay.local/step' }),
    });

    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: 'POST' as RequestMethod,
      body: { token: 'pt-123' },
    });

    await providerConfirmHandler(req, res);

    expect(mockFetch).toHaveBeenCalledWith(
      'http://core-api.test/api/v1/payments/provider/confirm',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ token: 'pt-123' }),
      })
    );
    expect(res.statusCode).toBe(202);
    expect(JSON.parse((res as any)._getData())).toMatchObject({ status: 'requires_action' });
  });

  it('confirm возвращает 400 если не передан token', async () => {
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: 'POST' as RequestMethod,
      body: {},
    });

    await providerConfirmHandler(req, res);

    expect(res.statusCode).toBe(400);
    expect(JSON.parse((res as any)._getData())).toMatchObject({ error: 'token_required' });
  });

  it('confirm возвращает 400 для неуспешного статуса', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      text: async () => JSON.stringify({ token: 'pt-err', status: 'failed', error_message: 'card_declined' }),
    });

    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: 'POST' as RequestMethod,
      body: { token: 'pt-err' },
    });

    await providerConfirmHandler(req, res);

    expect(res.statusCode).toBe(400);
    expect(JSON.parse((res as any)._getData())).toMatchObject({ status: 'failed', error: 'payment_failed', error_message: 'card_declined' });
  });

  it('confirm пробрасывает ошибки провайдера', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 500,
      headers: { get: () => 'application/json' },
      text: async () => JSON.stringify({ error: 'upstream_error' }),
    });

    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: 'POST' as RequestMethod,
      body: { token: 'pt-err' },
    });

    await providerConfirmHandler(req, res);

    expect(res.statusCode).toBe(500);
    expect(JSON.parse((res as any)._getData())).toEqual({ error: 'http_500' });
  });
});
