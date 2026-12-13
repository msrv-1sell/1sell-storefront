import type { GetServerSideProps } from "next";
import { resolveStoreWithCore } from "../lib/server/store-domain";

export default function RobotsTxt() {
  return null;
}

export const getServerSideProps: GetServerSideProps = async ({ req, res }) => {
  const store = await resolveStoreWithCore(req.headersDistinct?.host ?? req.headers.host);
  if (!store) return { notFound: true };
  const base = store.hostname ? `https://${store.hostname}` : process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";
  const robotsTxt = `User-agent: *
Allow: /
Sitemap: ${base.replace(/\/$/, "")}/sitemap.xml
`;

  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  if (store.hostname) res.setHeader("Vary", "Host");
  res.setHeader("Cache-Control", "public, max-age=300, s-maxage=600");
  res.write(robotsTxt);
  res.end();

  return {
    props: {},
  };
};


