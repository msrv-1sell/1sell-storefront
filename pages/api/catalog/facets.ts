import { withStore } from '../../../lib/server/store-api'

export default withStore(async (req, res, store) => {
  const base = store.coreBase("http://localhost:8080/");
  const coreBase = base.endsWith("/") ? base : base + "/";
  
  const buildUrl = (suffix: string) => {
    const u = new URL(suffix, coreBase);
    const allowed = new Set(["category", "q", "brand", "price_min", "price_max", "filters"]);
    
    for (const [k, v] of Object.entries(req.query)) {
      if (typeof v === "string" && allowed.has(k)) {
        u.searchParams.set(k, v);
      }
    }
    
    return u;
  };

  try {
    const upstream = await store.fetchCore(buildUrl("catalog/facets").toString(), {
      headers: { accept: "application/json" } 
    });
    
    if (!upstream.ok) {
      throw new Error(`Upstream error: ${upstream.status}`);
    }
    
    const data = await upstream.json();
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=120, stale-while-revalidate=300');
    res.status(200).json(data);
  } catch {
    console.error('catalog.facets.upstream_failed');
    return res.status(503).json({ error: 'upstream_failed' });
  }
}, { publicData: true })
