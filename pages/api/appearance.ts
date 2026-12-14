import { withStore } from '../../lib/server/store-api';
import { publicAppearanceSchema } from '../../lib/store-appearance';

export default withStore(async (req, res, store) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).end();
  }
  try {
    const base = store.coreBase('http://127.0.0.1:8000/api/v1');
    const upstream = await store.fetchCore(`${base.replace(/\/$/, '')}/meta/appearance`, {
      signal: AbortSignal.timeout(3500),
    });
    if (upstream.ok) return res.json(publicAppearanceSchema.parse(await upstream.json()));
  } catch {
    return res.status(503).json({ error: 'Storefront appearance unavailable' });
  }
  return res.status(503).json({ error: 'Storefront appearance unavailable' });
});
