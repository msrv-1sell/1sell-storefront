import CatalogPage from "../../components/CatalogPage";
import CatalogPageLayout from "../../components/CatalogPageLayout";
import { useI18n } from "../../lib/i18n";

export default function CatalogIndexPage() {
  const { t } = useI18n();
  return (
    <CatalogPageLayout
      title={t('catalog')}
      description={t('catalog_description')}
      canonicalPath="/catalog"
    >
      <CatalogPage title={t('catalog')} />
    </CatalogPageLayout>
  );
}
