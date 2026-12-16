import React, { useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { useRouter } from "next/router";
import { useCart } from "../lib/cart_context";
import { useToast } from "../lib/toast";
import { useI18n } from "../lib/i18n";
import { listCatalogProducts, getCatalogCategories, getCatalogFacets, Product, Category, Facets } from "../lib/api";
import CatalogGrid from "./CatalogGrid";
import SidebarFilters from "./SidebarFilters";
import ActiveFilters from "./ActiveFilters";
import StoreAssistant from "./StoreAssistant";
import { useStorefrontLayout } from "./StoreAppearance";

const fetcher = async (key: string) => {
  const url = new URL(key);
  const params: any = {
    category: url.searchParams.get("category") || undefined,
    q: url.searchParams.get("q") || undefined,
    page: parseInt(url.searchParams.get("page") || "1", 10) || 1,
    pageSize: parseInt(url.searchParams.get("pageSize") || "12", 10) || 12,
    sort: url.searchParams.get('sort') || undefined,
    price_min: url.searchParams.get('price_min') || undefined,
    price_max: url.searchParams.get('price_max') || undefined,
  };

  // Добавляем динамические фильтры из URL
  const filtersParam = url.searchParams.get('filters');
  if (filtersParam) {
    try {
      const filters = JSON.parse(filtersParam);
      Object.assign(params, filters);
    } catch (e) {
      console.warn('Failed to parse filters from URL:', e);
    }
  }


  return await listCatalogProducts(params);
};

interface CatalogPageProps {
  title?: string;
  category?: string;
  secondaryHeading?: boolean;
  home?: boolean;
}

const CatalogPage: React.FC<CatalogPageProps> = ({
  title = "Каталог",
  category = "",
  secondaryHeading = false,
  home = false,
}) => {
  const router = useRouter();
  const editorial = useStorefrontLayout() === 'editorial';
  const { t, lang } = useI18n();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(12);
  const [sort, setSort] = useState("");
  const [priceMin, setPriceMin] = useState("");
  const [priceMax, setPriceMax] = useState("");
  const [dynamicFilters, setDynamicFilters] = useState<Record<string, string[]>>({});

  // Загружаем информацию о категориях
  const { data: categories } = useSWR<Category[]>("categories", async () => {
    const data = await getCatalogCategories();
    return data;
  });

  // Загружаем фасеты для отображения labels в активных фильтрах
  const facetsKey = useMemo(() => {
    const url = new URL("/facets", "http://local");
    if (category) url.searchParams.set("category", category);
    if (q) url.searchParams.set("q", q);
    if (priceMin) url.searchParams.set('price_min', priceMin);
    if (priceMax) url.searchParams.set('price_max', priceMax);
    
    // Добавляем динамические фильтры в URL
    if (Object.keys(dynamicFilters).length > 0) {
      url.searchParams.set('filters', JSON.stringify(dynamicFilters));
    }
    
    return url.toString();
  }, [category, q, priceMin, priceMax, dynamicFilters]);

  const { data: facets } = useSWR<Facets>(facetsKey, async () => {
    const params: Record<string, string> = {};
    if (category) params.category = category;
    if (q) params.q = q;
    if (priceMin) params.price_min = priceMin;
    if (priceMax) params.price_max = priceMax;
    
    // Добавляем активные фильтры как JSON строку
    if (Object.keys(dynamicFilters).length > 0) {
      params.filters = JSON.stringify(dynamicFilters);
    }
    
    return await getCatalogFacets(params);
  });

  // Sync state with URL params
  useEffect(() => {
    const usp = new URLSearchParams(window.location.search);
    const qp = usp.get("q") || "";
    const p = parseInt(usp.get("page") || "1", 10) || 1;
    const ps = parseInt(usp.get("pageSize") || "12", 10) || 12;
    const srt = usp.get('sort') || '';
    const pmin = usp.get('price_min') || '';
    const pmax = usp.get('price_max') || '';
    
    // Загружаем динамические фильтры из URL
    const filtersParam = usp.get('filters');
    let filters = {};
    if (filtersParam) {
      try {
        filters = JSON.parse(filtersParam);
      } catch (e) {
        console.warn('Failed to parse filters from URL:', e);
      }
    }
    
    
    setQ(qp);
    setPage(p);
    setPageSize(ps);
    setSort(srt);
    setPriceMin(pmin);
    setPriceMax(pmax);
    setDynamicFilters(filters);
  }, [router.asPath, router.query]);

  // Инициализация состояния при монтировании компонента
  useEffect(() => {
    const usp = new URLSearchParams(window.location.search);
    const pmin = usp.get('price_min') || '';
    const pmax = usp.get('price_max') || '';
    
    
    setPriceMin(pmin);
    setPriceMax(pmax);
  }, []); // Пустой массив зависимостей - выполняется только при монтировании
  
  const key = useMemo(() => {
    const url = new URL("/catalog", "http://local");
    if (category) url.searchParams.set("category", category);
    if (q) url.searchParams.set("q", q);
    url.searchParams.set("page", String(page));
    url.searchParams.set("pageSize", String(pageSize));
    if (sort) url.searchParams.set('sort', sort);
    if (priceMin) url.searchParams.set('price_min', priceMin);
    if (priceMax) url.searchParams.set('price_max', priceMax);
    
    // Добавляем динамические фильтры в URL
    if (Object.keys(dynamicFilters).length > 0) {
      url.searchParams.set('filters', JSON.stringify(dynamicFilters));
    }
    
    return url.toString();
  }, [category, q, page, pageSize, sort, priceMin, priceMax, dynamicFilters]);

  const { data, error, isLoading } = useSWR<Product[]>(key, fetcher);
  const { show } = useToast();
  useEffect(() => {
    if (error) {
      show({ type: "error", text: t("catalog_error") });
    }
  }, [error, show, t]);

  // Обработчик для динамических фильтров
  const handleDynamicFiltersChange = (filters: Record<string, string[]>) => {
    setDynamicFilters(filters);
    setPage(1); // Сбрасываем на первую страницу при изменении фильтров
  };

  // Обработчик для удаления одного фильтра
  const handleRemoveFilter = (facetName: string, valueSlug: string) => {
    const newFilters = { ...dynamicFilters };
    if (newFilters[facetName]) {
      newFilters[facetName] = newFilters[facetName].filter(v => v !== valueSlug);
      if (newFilters[facetName].length === 0) {
        delete newFilters[facetName];
      }
    }
    setDynamicFilters(newFilters);
    setPage(1);
  };

  // Обработчик для очистки всех фильтров
  const handleClearAllFilters = () => {
    setDynamicFilters({});
    setPage(1);
  };

  // Обработчик для выбора категории
  const handleCategorySelect = (selectedCategory: Category) => {
    router.push(`/catalog/${selectedCategory.code}`);
  };

  const items = data || [];
  const { add } = useCart();

  // Фильтрация происходит на сервере через API
  const filteredItems = items;

  const totalPages = Math.ceil(filteredItems.length / pageSize);
  const start = (page - 1) * pageSize;
  const end = start + pageSize;
  const pageItems = filteredItems.slice(start, end);

  // Функция добавления в корзину
  const addToCart = (product: Product) => {
    add({
      productId: product.id || product.external_id || '',
      title: product.title,
      price: product.min_price?.amount
    });
    show({ type: "success", text: `${product.title} добавлен в корзину` });
  };

  function applyFilters() {
    const usp = new URLSearchParams();
    if (q) usp.set("q", q);
    if (category) usp.set("category", category);
    usp.set("page", String(page));
    usp.set("pageSize", String(pageSize));
    if (sort) usp.set('sort', sort);
    if (priceMin) usp.set('price_min', priceMin);
    if (priceMax) usp.set('price_max', priceMax);
    
    // Добавляем динамические фильтры в URL
    if (Object.keys(dynamicFilters).length > 0) {
      usp.set('filters', JSON.stringify(dynamicFilters));
    }
    
    const { pathname, hash } = window.location;
    const next = `${pathname}?${usp.toString()}${hash}`;
    window.history.replaceState(null, "", next);
  }

  useEffect(() => { applyFilters(); }, [q, page, pageSize, sort, priceMin, priceMax, dynamicFilters, category]);

  const Heading = secondaryHeading ? 'h2' : 'h1';
  const filters = (
    <SidebarFilters
      category={category}
      searchQuery={q}
      priceMin={priceMin}
      priceMax={priceMax}
      onFiltersChange={handleDynamicFiltersChange}
      onCategorySelect={handleCategorySelect}
      initialFilters={dynamicFilters}
      facets={facets}
      className="catalog-filters"
      style={{ backgroundColor: '#f9fafb', padding: 20, borderRadius: 8 }}
    />
  );
  return (
    <div className={editorial ? 'catalog-page editorial-catalog' : 'catalog-page'}>
      <Heading className="catalog-heading">{title}</Heading>
      <StoreAssistant />
      
      {/* Активные фильтры */}
      <ActiveFilters
        filters={dynamicFilters}
        facets={facets?.facets || null}
        onRemoveFilter={handleRemoveFilter}
        onClearAll={handleClearAllFilters}
      />
      
      {/* Двухколоночный layout */}
      <div className="catalog-layout">
        {/* Левая панель - фильтры */}
        <aside>{editorial || home
          ? <details className="editorial-filters"><summary>{t('filters_categories')}</summary>{filters}</details>
          : filters}
        </aside>
        
        {/* Правая панель - товары */}
        <div className="catalog-results" id="catalog-results" tabIndex={-1}>
          {/* Панель управления */}
          <div className="catalog-controls" style={{
            display: 'flex', 
            gap: 16, 
            marginBottom: 24, 
            alignItems: 'center',
            flexWrap: 'wrap'
          }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <label htmlFor="catalog-sort" style={{ fontSize: 14, fontWeight: 500 }}>{t('sort_by')}:</label>
              <select 
                id="catalog-sort"
                value={sort} 
                onChange={(e) => setSort(e.target.value)}
                style={{ 
                  padding: '6px 12px', 
                  border: '1px solid #d1d5db', 
                  borderRadius: 6,
                  fontSize: 14
                }}
              >
                <option value="">{t('sort_default')}</option>
                <option value="price_asc">{t('price_low_high')}</option>
                <option value="price_desc">{t('price_high_low')}</option>
                <option value="title_asc">{t('title_ascending')}</option>
                <option value="title_desc">{t('title_descending')}</option>
              </select>
            </div>
            
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <label htmlFor="catalog-price-min" style={{ fontSize: 14, fontWeight: 500 }}>{t('price_from')}:</label>
              <input 
                id="catalog-price-min"
                type="number" 
                value={priceMin} 
                onChange={(e) => setPriceMin(e.target.value)}
                placeholder="0"
                style={{ 
                  width: 80, 
                  padding: '6px 8px', 
                  border: '1px solid #d1d5db', 
                  borderRadius: 6,
                  fontSize: 14
                }}
              />
              <label htmlFor="catalog-price-max" style={{ fontSize: 14, fontWeight: 500 }}>{t('price_to')}:</label>
              <input 
                id="catalog-price-max"
                type="number" 
                value={priceMax} 
                onChange={(e) => setPriceMax(e.target.value)}
                placeholder="∞"
                style={{ 
                  width: 80, 
                  padding: '6px 8px', 
                  border: '1px solid #d1d5db', 
                  borderRadius: 6,
                  fontSize: 14
                }}
              />
            </div>
          </div>

          {/* Результаты поиска */}
          {isLoading ? (
            <div style={{ textAlign: 'center', padding: '40px 0' }}>
              <div style={{ fontSize: 16, color: '#6b7280' }}>{t('products_loading')}</div>
            </div>
          ) : (
            <>
              {!isLoading && filteredItems.length === 0 && (
                <div style={{ textAlign: 'center', padding: '40px 0' }}>
                  <div style={{ fontSize: 16, color: '#6b7280' }}>
                    {t('products_empty')}
                  </div>
                </div>
              )}
              
              {!isLoading && filteredItems.length > 0 && (
                <CatalogGrid 
                  products={pageItems} 
                  editorial={editorial}
                  lang={lang}
                  addLabel={t('add_to_cart')}
                  compactActions={home}
                  onAdd={(id, title, price) => { add({ productId: id, title, price }); }} 
                />
              )}
              
              {/* Пагинация снизу */}
              <div style={{ 
                display: "flex", 
                justifyContent: "center", 
                alignItems: "center", 
                flexWrap: "wrap",
                gap: 16, 
                marginTop: 32 
              }}>
                <button 
                  aria-label={t('previous_page')}
                  onClick={() => setPage(Math.max(1, page - 1))}
                  disabled={page === 1}
                  style={{
                    padding: '8px 16px',
                    border: '1px solid #d1d5db',
                    borderRadius: 6,
                    background: page === 1 ? '#f9fafb' : 'white',
                    color: page === 1 ? '#9ca3af' : '#374151',
                    cursor: page === 1 ? 'not-allowed' : 'pointer',
                    fontSize: 14
                  }}
                >
                  ←
                </button>
                
                <span style={{ fontSize: 14, color: '#6b7280' }}>
                  {t('page_short')} {page} {t('page_of')} {totalPages}
                </span>
                
                <button 
                  aria-label={t('next_page')}
                  onClick={() => setPage(Math.min(totalPages, page + 1))}
                  disabled={page === totalPages}
                  style={{
                    padding: '8px 16px',
                    border: '1px solid #d1d5db',
                    borderRadius: 6,
                    background: page === totalPages ? '#f9fafb' : 'white',
                    color: page === totalPages ? '#9ca3af' : '#374151',
                    cursor: page === totalPages ? 'not-allowed' : 'pointer',
                    fontSize: 14
                  }}
                >
                  →
                </button>
                
                <select 
                  value={pageSize} 
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  style={{ 
                    padding: '8px 12px', 
                    border: '1px solid #d1d5db', 
                    borderRadius: 6,
                    fontSize: 14
                  }}
                >
                  <option value={12}>{t('page_size')}: 12</option>
                  <option value={24}>{t('page_size')}: 24</option>
                  <option value={48}>{t('page_size')}: 48</option>
                </select>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default CatalogPage;
