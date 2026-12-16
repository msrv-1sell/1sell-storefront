import Head from "next/head";
import { useRouter } from "next/router";
import Header from "../components/Header";
import CatalogPage from "../components/CatalogPage";
import { EditorialHero, useStoreAppearance, useStorefrontLayout } from "../components/StoreAppearance";
import StorefrontHero from "../components/StorefrontHero";
import { useI18n } from "../lib/i18n";

export default function HomePage() {
  const appearance = useStoreAppearance();
  const editorial = useStorefrontLayout() === 'editorial';
  const { query } = useRouter();
  const hasHero = editorial || !query.q;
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
      
      <Header className={editorial ? undefined : 'home-header'} />
      {editorial ? <EditorialHero /> : hasHero && <StorefrontHero />}
      <div id="catalog" className={editorial ? undefined : 'home-catalog'} tabIndex={-1}>
        <CatalogPage title={t('catalog')} secondaryHeading={hasHero} home={!editorial} />
      </div>
    </>
  );
}
