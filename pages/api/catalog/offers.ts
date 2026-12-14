import { withStore } from '../../../lib/server/store-api'
import { publicOffersResponseSchema } from '../../../lib/catalog-data'

export default withStore(async (req, res, store) => {
  const base = store.coreBase("http://localhost:8080/");
  const coreBase = base.endsWith("/") ? base : base + "/";
  try {
    const url = new URL("catalog/offers", coreBase);
    for (const [k, v] of Object.entries(req.query)) {
      if (typeof v === "string") url.searchParams.set(k, v);
    }
    const upstream = await store.fetchCore(url.toString(), { headers: { accept: "application/json" } });
    if (!upstream.ok) return res.status(upstream.status).json({ error: 'upstream_failed' });
    const data = publicOffersResponseSchema.parse(await upstream.json());
    res.setHeader("cache-control", "public, max-age=30, s-maxage=60, stale-while-revalidate=120");
    return res.status(upstream.status).json(data);
  } catch {
    console.error('catalog.offers.upstream_failed');
    return res.status(502).json({ error: 'upstream_failed' });
  }
}, { publicData: true })
