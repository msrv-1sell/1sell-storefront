import { withStore } from '../../../../lib/server/store-api'
import { sendProxyResponse } from '../../../../lib/server/proxy-response'
import legacyFetch from 'cross-fetch';

/**
 * Cart Item API proxy to Core
 * PATCH /api/cart/items/{offer_id} - изменить количество позиции
 * DELETE /api/cart/items/{offer_id} - удалить позицию
 * 
 * Поддерживает:
 * - ETag в ответах
 * - If-Match через тело запроса (if_match) для PATCH
 * - Обработку ошибок 401/403/409/422
 */
export default withStore(async (req, res, store) => {
  res.setHeader('Cache-Control', 'no-store');
  
  const { offer_id } = req.query;
  
  if (!offer_id || typeof offer_id !== 'string') {
    return res.status(400).json({ error: 'offer_id required' });
  }

  const base = store.coreBase('');
  const upstreamUrl = base.replace(/\/$/, '') + `/cart/items/${encodeURIComponent(offer_id)}`;

  if (!base) {
    // Dev/test fallback
    if (process.env.NODE_ENV !== 'production') {
      if (req.method === 'PATCH') {
        res.setHeader('ETag', `W/"dev-${Date.now()}"`);
        return res.status(200).json({ id: 'dev-cart', items: [{ offer_id }], total: 0 });
      }
      if (req.method === 'DELETE') {
        res.setHeader('ETag', `W/"dev-${Date.now()}"`);
        return res.status(200).json({ id: 'dev-cart', items: [], total: 0 });
      }
    }
    return res.status(503).json({ error: 'CORE_API_BASE_URL not configured' });
  }

  // Только PATCH и DELETE поддерживаются
  if (req.method !== 'PATCH' && req.method !== 'DELETE') {
    res.setHeader('Allow', 'PATCH, DELETE');
    return res.status(405).end('Method Not Allowed');
  }

  try {
    const url = new URL(upstreamUrl);
    
    // Cookie-first: приоритет HttpOnly cookie, затем query параметр
    const cartIdFromCookie = req.cookies.cart_id;
    const cartIdFromQuery = String(req.query.cart_id || '');
    const cartId = cartIdFromCookie || cartIdFromQuery;
    if (!store.hostname && cartId) url.searchParams.set('cart_id', cartId);

    // Подготовка заголовков для проксирования
    const headers: HeadersInit = {
      'content-type': 'application/json',
      'accept': 'application/json',
    };

    // Проксируем Authorization если есть
    if (req.headers.authorization) {
      headers['Authorization'] = String(req.headers.authorization);
    }

    const upstream = await store.fetchCore(url.toString(), {
      method: req.method,
      headers,
      // If-Match для PATCH передается в теле согласно OAS
      body: req.method === 'PATCH' ? JSON.stringify(req.body ?? {}) : undefined,
    });

    // Проксируем ETag обратно клиенту
    const etag = upstream.headers.get('etag');
    if (etag) {
      res.setHeader('ETag', etag);
    }

    const text = await upstream.text();
    const status = upstream.status;

    // Если корзина по cart_id отсутствует — очищаем cookie (для PATCH/DELETE не создаём новую)
    if (!store.hostname && status === 404) {
      res.setHeader('Set-Cookie', `cart_id=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
    }

    return sendProxyResponse(res, status, text);
  } catch {
    console.error('cart.item.upstream_failed');
    return res.status(502).json({ error: 'upstream_failed' });
  }
}, { legacyFetch, guestCart: true })
