import { withStore } from '../../../../lib/server/store-api'
import { sendProxyResponse } from '../../../../lib/server/proxy-response'
import legacyFetch from 'cross-fetch';

/**
 * Cart Items API proxy to Core with cookie-first approach
 * POST /api/cart/items - добавить или обновить позицию в корзине
 * 
 * Поддерживает:
 * - Cookie-first подход (HttpOnly cookies для cart_id)
 * - Fallback на cart_id query параметр
 * - ETag в ответах
 * - If-Match через тело запроса (if_match)
 * - Idempotency-Key для POST
 * - Обработку ошибок 401/403/409/422
 */
export default withStore(async (req, res, store) => {
  res.setHeader('Cache-Control', 'no-store');
  
  const base = store.coreBase('');
  const upstreamUrl = base.replace(/\/$/, '') + '/cart/items';

  if (!base) {
    // Dev/test fallback
    if (process.env.NODE_ENV !== 'production') {
      if (req.method === 'POST') {
        const cartId = String(req.query.cart_id || req.cookies.cart_id || 'dev-cart');
        res.setHeader('ETag', `W/"dev-${Date.now()}"`);
        return res.status(201).json({ id: cartId, items: [], total: 0 });
      }
    }
    return res.status(503).json({ error: 'CORE_API_BASE_URL not configured' });
  }

  // Только POST поддерживается на этом endpoint
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).end('Method Not Allowed');
  }

  try {
    const url = new URL(upstreamUrl);
    
    // Cookie-first подход: приоритет HttpOnly cookie, fallback на query параметр
    const cartIdFromCookie = req.cookies.cart_id;
    const cartIdFromQuery = String(req.query.cart_id || '');
    
    const cartId = cartIdFromCookie || cartIdFromQuery;
    
    if (!store.hostname && cartId) {
      url.searchParams.set('cart_id', cartId);
    }

    // Подготовка заголовков для проксирования
    const headers: HeadersInit = {
      'content-type': 'application/json',
      'accept': 'application/json',
    };

    // Проксируем Idempotency-Key (по OAS)
    const idem = req.headers['x-idempotency-key'] || req.headers['idempotency-key'];
    if (idem) {
      headers['Idempotency-Key'] = String(idem);
    }

    // Проксируем Authorization если есть
    if (req.headers.authorization) {
      headers['Authorization'] = String(req.headers.authorization);
    }

    // Читаем тело запроса самостоятельно, чтобы избежать 400 Invalid JSON от встроенного парсера
    let rawBody = '';
    try {
      for await (const chunk of req as any) {
        rawBody += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      }
    } catch {
      rawBody = '';
    }
    let bodyObj: any = {};
    const nextParsed: any = (req as any).body;
    if (nextParsed) {
      if (typeof nextParsed === 'string') {
        try { bodyObj = JSON.parse(nextParsed); } catch { /* ignore, fallback below */ }
      } else if (typeof nextParsed === 'object') {
        bodyObj = nextParsed;
      }
    }
    if (!Object.keys(bodyObj).length) {
      if (rawBody && rawBody.trim().length > 0) {
        try {
          bodyObj = JSON.parse(rawBody);
        } catch {
          console.error('cart.items.invalid_json');
          return res.status(400).send('Invalid JSON');
        }
      }
    }

    // If-Match передается в теле запроса согласно OAS
    const upstream = await store.fetchCore(url.toString(), {
      method: 'POST',
      headers,
      body: JSON.stringify(bodyObj),
    });

    // Проксируем ETag обратно клиенту
    const etag = upstream.headers.get('etag');
    if (etag) {
      res.setHeader('ETag', etag);
    }

    let text = await upstream.text();
    let status = upstream.status;
    // Если корзина по cart_id отсутствует — очищаем cookie и пробуем повторно без cart_id
    if (!store.hostname && status === 404) {
      res.setHeader('Set-Cookie', `cart_id=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
      const retryUrl = new URL(upstreamUrl);
      const retryUpstream = await store.fetchCore(retryUrl.toString(), {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyObj),
      });
      text = await retryUpstream.text();
      status = retryUpstream.status;
    }

    // Обрабатываем cookie для cart_id при успешном ответе
    if (!store.hostname && (status === 200 || status === 201)) {
      try {
        const data = JSON.parse(text);
        if (data.id || data.cart_id) {
          const cartId = data.id || data.cart_id;
          // Устанавливаем HttpOnly cookie для cart_id
          res.setHeader('Set-Cookie', `cart_id=${cartId}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}`); // 30 дней
        }
      } catch (e) {
        // Игнорируем ошибки парсинга JSON
      }
    }

    return sendProxyResponse(res, status, text);
  } catch {
    console.error('cart.items.upstream_failed');
    return res.status(502).json({ error: 'upstream_failed' });
  }
}, { legacyFetch, guestCart: true })

// Отключаем встроенный bodyParser, чтобы принимать и разбирать сырое тело самостоятельно
export const config = {
  api: {
    bodyParser: false,
  },
}
