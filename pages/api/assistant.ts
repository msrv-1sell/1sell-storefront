import { withStore } from '../../lib/server/store-api';

export const config = { api: { bodyParser: { sizeLimit: '2kb' } } };

export default withStore(async (req, res, store) => {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).end();
  }
  const base = store.coreBase('http://localhost:8080/api/v1/');
  const endpoint = new URL('assistant/search', base.endsWith('/') ? base : `${base}/`);
  try {
    const upstream = await store.fetchCore(endpoint.toString(), {
      method: req.method,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: req.method === 'POST' ? JSON.stringify(req.body) : undefined,
      signal: AbortSignal.timeout(25000),
    });
    res.setHeader('Content-Type', 'application/json');
    return res.status(upstream.status).send(await upstream.text());
  } catch {
    return res.status(502).json({ error: 'assistant_unavailable' });
  }
});
