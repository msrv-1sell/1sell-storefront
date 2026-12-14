import Head from "next/head";
import Header from "../components/Header";
import CatalogPage from "../components/CatalogPage";
import { EditorialHero, StorefrontBanner, useStoreAppearance, useStorefrontLayout } from "../components/StoreAppearance";
import { useI18n } from "../lib/i18n";

export default function HomePage() {
  const appearance = useStoreAppearance();
  const editorial = useStorefrontLayout() === 'editorial';
  const { t } = useI18n();
  const title = `${t('catalog')} — ${appearance?.brand || '1sell Storefront'}`;
  return (
    <>
      <Head>
        <title>{title}</title>
        <meta name="description" content={t('catalog_description')} />
        <link rel="canonical" href={(process.env.NEXT_PUBLIC_SITE_URL || "").replace(/\/$/, "") + "/"} />
        <meta property="og:title" content={title} />
        <meta property="og:type" content="website" />
      </Head>
      
      <Header />
      {editorial ? <EditorialHero /> : <StorefrontBanner />}
      <div id="catalog">
        <CatalogPage title={t('catalog')} secondaryHeading={editorial} />
      </div>
    </>
  );
}
