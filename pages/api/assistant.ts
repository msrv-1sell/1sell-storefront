import { withStore } from '../../lib/server/store-api';
import { assistantResultSchema, assistantStatusSchema, publicAssistantError } from '../../lib/store-assistant';
import { legalMode } from '../../lib/server/store-legal';

export const config = { api: { bodyParser: { sizeLimit: '2kb' } } };

export default withStore(async (req, res, store) => {
  if (legalMode() !== 'pilot') return res.status(403).json({ error: 'store_legal_unavailable' });
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).end();
  }
  const base = store.coreBase('http://localhost:8080/api/v1/');
  try {
    const endpoint = new URL('assistant/search', base.endsWith('/') ? base : `${base}/`);
    const upstream = await store.fetchCore(endpoint.toString(), {
      method: req.method,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: req.method === 'POST' ? JSON.stringify(req.body) : undefined,
      signal: AbortSignal.timeout(25000),
    });
    if (!upstream.ok) {
      const body = [403, 404, 429].includes(upstream.status) ? await upstream.json().catch(() => null) : null;
      return res.status(upstream.status).json({ error: { code: publicAssistantError(upstream.status, body) } });
    }
    const schema = req.method === 'GET' ? assistantStatusSchema : assistantResultSchema;
    return res.status(upstream.status).json(schema.parse(await upstream.json()));
  } catch {
    return res.status(502).json({ error: { code: 'http_502' } });
  }
});
