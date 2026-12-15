import type { GetServerSideProps } from "next";
import { listCatalogProducts, productSchema, type Product } from "../lib/api";
import { createStoreApi } from "../lib/server/store-api";
import { resolveStoreWithCore } from "../lib/server/store-domain";
import { canCollectStoreData, legalMode } from "../lib/server/store-legal";
import { publicAppearanceSchema } from "../lib/store-appearance";

export default function SitemapXml() {
  return null;
}

export const getServerSideProps: GetServerSideProps = async ({ req, res }) => {
  const enforced = legalMode() !== "pilot";
  if (enforced) res.setHeader("Cache-Control", "private, no-store");

  const empty = (status: number) => {
    res.setHeader("Cache-Control", enforced ? "private, no-store" : "no-store");
    res.statusCode = status;
    res.end();
    return { props: {} };
  };

  const store = await resolveStoreWithCore(req.headersDistinct?.host ?? req.headers.host);
  if (!store) return { notFound: true };
  if (store.hostname) res.setHeader("Vary", "Host");
  if (enforced && !canCollectStoreData(store)) return empty(403);

  const api = createStoreApi(store);
  if (!api) return empty(503);

  try {
    const site = store.hostname
      ? `https://${store.hostname}`
      : (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/$/, "");
    let prods: Product[];
    if (store.hostname) {
      const base = api.coreBase("");
      const directory = base.endsWith("/") ? base : `${base}/`;
      const fetchStore = (path: string) => api.fetchCore(new URL(path, directory).toString(), {
        headers: { accept: "application/json", ...(enforced && { "cache-control": "no-cache, no-store" }) },
        ...(enforced && { cache: "no-store", signal: AbortSignal.timeout(3500) }),
      });

      if (enforced) {
        // Core checks its store policy and active restrictions before serving appearance.
        const admission = await fetchStore("meta/appearance");
        if (admission.status === 403 || admission.status === 404) return empty(admission.status);
        if (!admission.ok || admission.headers.get("x-tenant-id") !== store.tenantId ||
            !publicAppearanceSchema.safeParse(await admission.json()).success) return empty(503);
      }

      const response = await fetchStore("catalog/products?page=1&pageSize=100");
      if (enforced && (response.status === 403 || response.status === 404)) return empty(response.status);
      if (!response.ok || (enforced && response.headers.get("x-tenant-id") !== store.tenantId)) {
        return empty(enforced ? 503 : 500);
      }
      prods = productSchema.array().parse(await response.json());
    } else {
      prods = await listCatalogProducts({ page: 1, pageSize: 100 });
    }
    const urls = [
      `${site}/`,
      `${site}/account`,
      `${site}/checkout`,
      `${site}/orders`,
      ...prods.flatMap(({ id, external_id }) => {
        const key = id || external_id;
        return key ? [`${site}/product/${encodeURIComponent(key)}`] : [];
      }),
    ];
    const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map((u) => `  <url><loc>${u}</loc><changefreq>daily</changefreq><priority>0.7</priority></url>`) 
  .join("\n")}
</urlset>`;
    
    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    if (!enforced) res.setHeader("Cache-Control", "public, max-age=600, s-maxage=1800");
    res.end(body);
  } catch {
    console.error("sitemap.upstream_failed");
    return empty(enforced ? 503 : 500);
  }

  return {
    props: {},
  };
};
