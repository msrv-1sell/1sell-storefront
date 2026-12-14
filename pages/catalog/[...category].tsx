import { useRouter } from "next/router";
import Link from "next/link";
import { useState, useEffect } from "react";
import { formatCategoryPath, getCategoryPathSegments } from "../../lib/category-utils";
import { getCategoryPathTitle } from "../../lib/category-title-utils";
import CatalogPage from "../../components/CatalogPage";
import Header from "../../components/Header";
import CategoryBreadcrumbItem from "../../components/CategoryBreadcrumbItem";
import { useI18n } from "../../lib/i18n";

export default function CategoryPage() {
  const router = useRouter();
  const { t } = useI18n();
  const categoryPath = Array.isArray(router.query.category) ? router.query.category.join('/') : (router.query.category || "");
  const [categoryTitle, setCategoryTitle] = useState<string>();
  const categorySegments = getCategoryPathSegments(categoryPath);

  // Получаем информацию о текущей категории для breadcrumbs
  useEffect(() => {
    if (!categoryPath) {
      setCategoryTitle(undefined);
      return;
    }

    getCategoryPathTitle(categoryPath).then(title => {
      setCategoryTitle(title);
    }).catch(error => {
      console.warn('Failed to get category title:', error);
      setCategoryTitle(formatCategoryPath(categoryPath));
    });
  }, [categoryPath]);

  return (
    <>
      <Header />
      <div style={{ maxWidth: 1200, margin: "0 auto", padding: "24px 16px" }}>
        {/* Breadcrumbs */}
        <nav style={{ marginBottom: 16 }}>
          <ol style={{
            display: 'flex',
            alignItems: 'center',
            listStyle: 'none',
            padding: 0,
            margin: 0,
            fontSize: 14,
            color: '#6b7280'
          }}>
            <li style={{ display: 'flex', alignItems: 'center' }}>
              <Link 
                href="/"
                style={{ 
                  textDecoration: 'none', 
                  color: '#6b7280',
                  transition: 'color 0.2s'
                }}
                onMouseEnter={(e) => (e.target as HTMLElement).style.color = '#2563eb'}
                onMouseLeave={(e) => (e.target as HTMLElement).style.color = '#6b7280'}
              >
                {t('home')}
              </Link>
            </li>
            <li style={{ display: 'flex', alignItems: 'center' }}>
              <span style={{ margin: '0 8px', color: '#d1d5db' }}>/</span>
              <Link 
                href="/catalog"
                style={{ 
                  textDecoration: 'none', 
                  color: '#6b7280',
                  transition: 'color 0.2s'
                }}
                onMouseEnter={(e) => (e.target as HTMLElement).style.color = '#2563eb'}
                onMouseLeave={(e) => (e.target as HTMLElement).style.color = '#6b7280'}
              >
                {t('catalog')}
              </Link>
            </li>
            {categorySegments.map((segment, index) => {
              const segmentPath = categorySegments.slice(0, index + 1).join('/');
              const isLast = index === categorySegments.length - 1;
              return (
                <CategoryBreadcrumbItem
                  key={index}
                  segment={segment}
                  segmentPath={segmentPath}
                  isLast={isLast} 
                />
              );
            })}
          </ol>
        </nav>

        <CatalogPage
          title={categoryTitle || t('catalog')}
          category={categoryPath}
        />
      </div>
    </>
  );
}
