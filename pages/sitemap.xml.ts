import type { GetServerSideProps } from "next";
import { listCatalogProducts, productSchema, type Product } from "../lib/api";
import { createStoreApi } from "../lib/server/store-api";
import { resolveStoreWithCore } from "../lib/server/store-domain";

export default function SitemapXml() {
  return null;
}

export const getServerSideProps: GetServerSideProps = async ({ req, res }) => {
  const store = await resolveStoreWithCore(req.headersDistinct?.host ?? req.headers.host);
  if (!store) return { notFound: true };
  const api = createStoreApi(store);
  if (!api) {
    res.setHeader("Cache-Control", "no-store");
    res.statusCode = 503;
    res.end();
    return { props: {} };
  }
  try {
    const site = store.hostname
      ? `https://${store.hostname}`
      : (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/$/, "");
    let prods: Product[];
    if (store.hostname) {
      const base = api.coreBase("");
      const url = new URL("catalog/products?page=1&pageSize=100", base.endsWith("/") ? base : `${base}/`);
      const response = await api.fetchCore(url.toString(), { headers: { accept: "application/json" } });
      if (!response.ok) throw new Error(`Core catalog returned ${response.status}`);
      prods = productSchema.array().parse(await response.json());
      res.setHeader("Vary", "Host");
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
    res.setHeader("Cache-Control", "public, max-age=600, s-maxage=1800");
    res.write(body);
    res.end();
  } catch (error) {
    console.error("Error generating sitemap:", error);
    res.setHeader("Cache-Control", "no-store");
    res.statusCode = 500;
    res.end();
  }

  return {
    props: {},
  };
};
