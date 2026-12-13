import Head from "next/head";
import Header from "../components/Header";
import CatalogPage from "../components/CatalogPage";
import { StorefrontBanner, useStoreAppearance } from "../components/StoreAppearance";

export default function HomePage() {
  const appearance = useStoreAppearance();
  const title = appearance?.brand ? `Каталог — ${appearance.brand}` : "Каталог — 1sell Storefront";
  return (
    <>
      <Head>
        <title>{title}</title>
        <meta name="description" content="Каталог товаров с фильтрами и поиском" />
        <link rel="canonical" href={(process.env.NEXT_PUBLIC_SITE_URL || "").replace(/\/$/, "") + "/"} />
        <meta property="og:title" content={title} />
        <meta property="og:type" content="website" />
      </Head>
      
      <Header />
      <StorefrontBanner />
      <div id="catalog">
        <CatalogPage title="Каталог" category="" showCategoryTree={true} />
      </div>
    </>
  );
}
