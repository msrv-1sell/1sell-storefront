import { withStore } from '../../../../lib/server/store-api'
import { publicProductDetailSchema } from '../../../../lib/catalog-data'
import { publishedReviewsStatus } from '../../../../lib/server/published-reviews'

export default withStore(async (req, res, store) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET']);
    return res.status(405).end(`Method ${req.method} Not Allowed`);
  }


  const base = store.coreBase("http://localhost:8080/");
  const coreBase = base.endsWith("/") ? base : base + "/";

  const { id } = req.query;
  if (!id || typeof id !== 'string') {
    return res.status(400).json({ error: 'Product ID is required' });
  }

  try {
    const upstream = await store.fetchCore(`${coreBase}catalog/products/${encodeURIComponent(id)}`, {
      headers: { accept: "application/json" }
    });

    if (!upstream.ok) {
      if (upstream.status === 404) {
        return res.status(404).json({ error: 'Product not found' });
      }
      throw new Error(`Upstream error: ${upstream.status}`);
    }

    const data = publicProductDetailSchema.parse(await upstream.json());
    const source = publishedReviewsStatus(store);
    if (source === 'shop' || source === 'on_prem') {
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json({ ...data, published_reviews: source });
    }
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=120, stale-while-revalidate=300');
    return res.status(200).json(data);
  } catch {
    console.error('catalog.product.upstream_failed');
    return res.status(503).json({ error: 'upstream_failed' });
  }
}, { publicData: true })
