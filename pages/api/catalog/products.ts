import { withStore } from '../../../lib/server/store-api'

export default withStore(async (req, res, store) => {
  const base = store.coreBase("http://localhost:8080/");
  const coreBase = base.endsWith("/") ? base : base + "/";
  const buildUrl = (suffix: string) => {
    const u = new URL(suffix, coreBase); // preserve base path (/api/v1/)
    const allowed = new Set(["category", "q", "page", "pageSize", "sort", "price_min", "price_max", "ids"]);
    
    // Добавляем поддержку динамических фильтров
    for (const [k, v] of Object.entries(req.query)) {
      if (typeof v === "string" && allowed.has(k)) {
        u.searchParams.set(k, v);
      } else if (typeof v === "string" && k.startsWith("filter_")) {
        // Поддерживаем параметры вида filter_color, filter_size и т.д.
        const filterName = k.replace("filter_", "");
        u.searchParams.set(filterName, v);
      }
    }
    
    // Передаем фильтры как JSON параметр в Core API
    const filtersParam = req.query.filters;
    if (typeof filtersParam === "string") {
      u.searchParams.set("filters", filtersParam);
    }
    
    return u;
  };
  try {
    let upstream = await store.fetchCore(buildUrl("catalog/products").toString(), { headers: { accept: "application/json" } });
    if (upstream.status === 404) {
      upstream = await store.fetchCore(buildUrl("catalog/products/").toString(), { headers: { accept: "application/json" } });
    }
    if (!upstream.ok) return res.status(upstream.status).json({ error: 'upstream_failed' });
    res.setHeader("content-type", upstream.headers.get("content-type") || "application/json");
    res.setHeader("cache-control", "public, max-age=30, s-maxage=60, stale-while-revalidate=120");
    return res.status(upstream.status).send(await upstream.text());
  } catch {
    console.error('catalog.products.upstream_failed');
    return res.status(502).json({ error: 'upstream_failed' });
  }
}, { publicData: true })
