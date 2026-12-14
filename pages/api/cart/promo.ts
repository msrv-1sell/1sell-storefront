import { withStore } from '../../../lib/server/store-api'
import { sendProxyResponse } from '../../../lib/server/proxy-response'

export default withStore(async (req, res, store) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).end('Method Not Allowed');
  }

  res.setHeader('Cache-Control', 'no-store');
  const base = store.coreBase('');
  const upstreamUrl = base.replace(/\/$/, '') + '/cart/promo';
  const body = req.body ?? {};

  if (!base) {
    return res.status(503).json({ error: 'CORE_API_BASE_URL not configured' });
  }

  try {
    const upstream = await store.fetchCore(upstreamUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
    });
    return sendProxyResponse(res, upstream.status, await upstream.text());
  } catch {
    console.error('cart.promo.upstream_failed');
    return res.status(502).json({ error: 'upstream_failed' });
  }
})
