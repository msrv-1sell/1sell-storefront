import { withStore } from '../../../lib/server/store-api'

export default withStore(async (req, res, store) => {
  const base = store.coreBase("http://localhost:8080/");
  const coreBase = base.endsWith("/") ? base : base + "/";
  
  const buildUrl = (suffix: string) => {
    const u = new URL(suffix, coreBase);
    
    // Поддерживаем параметры для фильтрации категорий
    for (const [k, v] of Object.entries(req.query)) {
      if (typeof v === "string") {
        u.searchParams.set(k, v);
      }
    }
    
    return u;
  };

  try {
    const upstream = await store.fetchCore(buildUrl("catalog/categories").toString(), {
      headers: { accept: "application/json" } 
    });
    
    if (!upstream.ok) {
      throw new Error(`Upstream error: ${upstream.status}`);
    }
    
    const data = await upstream.json();
    res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=600, stale-while-revalidate=1800');
    res.status(200).json(data);
  } catch {
    console.error('catalog.categories.upstream_failed');
    return res.status(503).json({ error: 'upstream_failed' });
  }
}, { publicData: true })
