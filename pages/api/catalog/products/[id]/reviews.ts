import { withStore } from '../../../../../lib/server/store-api'
import { canCollectStoreData, legalMode } from '../../../../../lib/server/store-legal'

export default withStore(async (req, res, store) => {
  const enforced = legalMode() !== 'pilot';
  if (enforced && !canCollectStoreData(store)) return res.status(403).json({ error: 'store_legal_unavailable' });
  if (enforced && req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).end();
  }
  const { id } = req.query;

  if (!id || typeof id !== 'string') {
    return res.status(400).json({ error: 'Product ID is required' });
  }

  const base = store.coreBase("http://localhost:8080/");
  const coreBase = base.endsWith("/") ? base : base + "/";

  try {
    const url = new URL(`catalog/products/${encodeURIComponent(id)}/reviews`, coreBase);

    // Добавляем параметры запроса
    const { cursor, limit } = req.query;
    if (cursor && typeof cursor === 'string') {
      url.searchParams.set('cursor', cursor);
    }
    if (limit && typeof limit === 'string') {
      url.searchParams.set('limit', limit);
    }

    const upstream = await store.fetchCore(url.toString(), {
      headers: { accept: "application/json" }
    });

    if (upstream.status === 404) {
      return res.status(404).json({ error: 'Reviews not found for this product' });
    }

    if (!upstream.ok) {
      throw new Error(`Upstream error: ${upstream.status}`);
    }

    const data = await upstream.json();
    
    // Устанавливаем кэш на 60 секунд согласно требованиям
    res.setHeader('Cache-Control', enforced ? 'private, no-store' : 'public, max-age=60, s-maxage=60, stale-while-revalidate=300');
    res.status(200).json(data);
  } catch {
    console.error('catalog.product_reviews.upstream_failed');
    return res.status(503).json({ error: 'upstream_failed' });
  }
}, { publicData: true })
