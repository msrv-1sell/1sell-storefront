import Head from "next/head";
import { useRouter } from "next/router";
import { useState, useMemo } from "react";
import useSWR from "swr";
import { canOrderOffer, getProduct, getProductOffers, Product, Offer } from "../../lib/api";
import { productMedia } from "../../lib/product-media";
import SpecsTable from "../../components/SpecsTable";
import OfferSelector from "../../components/OfferSelector";
import SafeHtmlRenderer from "../../components/SafeHtmlRenderer";
import ReviewsSection from "../../components/ReviewsSection";
import Header from "../../components/Header";
import Gallery from "../../components/Gallery";
import Breadcrumbs from "../../components/Breadcrumbs";
import { useCart } from "../../lib/cart_context";
import { useI18n } from "../../lib/i18n";

export default function ProductPage() {
  const router = useRouter();
  const { id, offer: requestedOffer } = router.query;
  const selectionKey = JSON.stringify([id, requestedOffer]);
  const [selection, setSelection] = useState<{ key: string; offerId?: string }>();
  const selectedOfferId = selection?.key === selectionKey ? selection.offerId : undefined;
  const { add: addToCart, isLoading: cartLoading } = useCart();
  const { t } = useI18n();

  // Загружаем данные товара
  const { data: product, error: productError } = useSWR<Product>(
    id ? `product-${id}` : null,
    () => getProduct(id as string)
  );

  // Загружаем оферы товара
  const { data: offers, error: offersError } = useSWR<Offer[]>(
    id ? `offers-${id}` : null,
    () => getProductOffers(id as string)
  );

  const explicitOffer = offers?.find(offer => selectedOfferId !== undefined && offer.id === selectedOfferId);
  const linkedOffer = typeof requestedOffer === 'string' && requestedOffer
    ? offers?.find(offer => offer.id === requestedOffer && canOrderOffer(offer))
    : undefined;
  const linkedOfferUnavailable = requestedOffer !== undefined && !linkedOffer;
  const selectedOffer = explicitOffer ?? linkedOffer ?? (requestedOffer === undefined
    ? offers?.find(offer => canOrderOffer(offer)) ?? offers?.[0]
    : undefined);
  const canAdd = selectedOffer !== undefined && canOrderOffer(selectedOffer);
  const purchaseDisabled = cartLoading || !canAdd;

  const handleAddToCart = async () => {
    if (!canAdd || !selectedOffer?.id || !product) return;
    
    try {
      await addToCart({
        offerId: selectedOffer.id,
        title: product.title,
        qty: 1,
        price: selectedOffer.price?.amount
      });
    } catch (error) {
      console.error('Failed to add to cart:', error);
    }
  };

  const media = useMemo(() => productMedia(product, selectedOffer), [selectedOffer, product]);

  if (productError || offersError) {
    return (
      <>
        <Head>
          <title>Ошибка — 1sell Storefront</title>
        </Head>
        <Header />
        <div style={{ maxWidth: 1200, margin: "0 auto", padding: "24px 16px" }}>
          <div style={{ textAlign: 'center', padding: '40px 0' }}>
            <h1 style={{ fontSize: 24, color: '#ef4444', marginBottom: 16 }}>
              Товар не найден
            </h1>
            <p style={{ color: '#6b7280', marginBottom: 24 }}>
              Запрашиваемый товар не существует или был удален
            </p>
            <button
              onClick={() => router.push('/')}
              style={{
                padding: '12px 24px',
                backgroundColor: '#2563eb',
                color: 'white',
                border: 'none',
                borderRadius: 6,
                cursor: 'pointer',
                fontSize: 14,
                fontWeight: 500
              }}
            >
              Вернуться в каталог
            </button>
          </div>
        </div>
      </>
    );
  }

  if (!product || !offers) {
    return (
      <>
        <Head>
          <title>Загрузка — 1sell Storefront</title>
        </Head>
        <Header />
        <div style={{ maxWidth: 1200, margin: "0 auto", padding: "24px 16px" }}>
          <div style={{ textAlign: 'center', padding: '40px 0' }}>
            <div style={{ fontSize: 18, color: '#6b7280' }}>
              Загрузка товара...
            </div>
          </div>
        </div>
      </>
    );
  }

  const pageTitle = `${product.title} — 1sell Storefront`;
  const descriptionHtml = product.description_html?.trim();
  const descriptionText = product.description?.trim() || product.description_md?.trim();
  const pageDescription = descriptionText || `Купить ${product.title} в интернет-магазине 1sell`;

  return (
    <>
      <Head>
        <title>{pageTitle}</title>
        <meta name="description" content={pageDescription} />
        <link rel="canonical" href={`${process.env.NEXT_PUBLIC_SITE_URL || ""}/product/${id}`} />
        <meta property="og:title" content={pageTitle} />
        <meta property="og:description" content={pageDescription} />
        <meta property="og:type" content="product" />
        {product.primary_image_url && (
          <meta property="og:image" content={product.primary_image_url} />
        )}
      </Head>

      <Header />

      <div style={{ maxWidth: 1200, margin: "0 auto", padding: "24px 16px" }}>
        {/* Хлебные крошки */}
        <Breadcrumbs 
          product={product} 
          style={{ marginBottom: 24 }} 
        />

        {/* Основной контент товара */}
        <div className="product-grid">
          {/* Левая колонка - медиа-галерея */}
          <div>
            <Gallery
              key={selectedOffer?.id ?? product.id}
              items={media}
              alt={product.title}
              style={{ width: '100%' }}
            />
          </div>

          {/* Правая колонка - информация о товаре */}
          <div>
            <h1 style={{ 
              fontSize: 32, 
              fontWeight: 700, 
              marginBottom: 16, 
              color: '#111827',
              lineHeight: 1.2
            }}>
              {product.title}
            </h1>

            {product.brand && (
              <p style={{ 
                fontSize: 16, 
                color: '#6b7280', 
                marginBottom: 16 
              }}>
                {t('brand')}: <span style={{ fontWeight: 500, color: '#374151' }}>{product.brand}</span>
              </p>
            )}

            {(descriptionHtml || descriptionText) && (
              <div style={{ marginBottom: 24 }}>
                <h2 style={{ 
                  fontSize: 18, 
                  fontWeight: 600, 
                  marginBottom: 8, 
                  color: '#111827' 
                }}>
                  {t('product_description')}
                </h2>
                {descriptionHtml ? <SafeHtmlRenderer html={descriptionHtml} className="text-gray-600 leading-relaxed" /> : (
                  <p className="text-gray-600 leading-relaxed" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                    {descriptionText}
                  </p>
                )}
              </div>
            )}

            {/* Селектор вариантов */}
            {linkedOfferUnavailable && !explicitOffer && <p role="status" style={{ marginBottom: 12 }}>
              {t('linked_variant_unavailable')}{' '}{offers.some(offer => canOrderOffer(offer)) && t('choose_another_variant')}
            </p>}
            <OfferSelector
              offers={offers}
              showSingle={linkedOfferUnavailable}
              selectedOfferId={selectedOffer?.id}
              onOfferChange={offer => setSelection({ key: selectionKey, offerId: offer.id })}
              style={{ marginBottom: 24 }}
            />

            {/* Цена и кнопка покупки */}
            {selectedOffer?.price && (
              <div style={{ 
                padding: 24, 
                backgroundColor: '#f9fafb', 
                borderRadius: 8, 
                border: '1px solid #e5e7eb',
                marginBottom: 24
              }}>
                <div style={{ 
                  fontSize: 24, 
                  fontWeight: 700, 
                  color: '#111827',
                  marginBottom: 16
                }}>
                  {selectedOffer.price.amount.toLocaleString()} {selectedOffer.price.currency}
                </div>
                <button 
                  onClick={handleAddToCart}
                  disabled={purchaseDisabled}
                  style={{
                    width: '100%',
                    padding: '16px 24px',
                    backgroundColor: purchaseDisabled ? '#9ca3af' : '#2563eb',
                    color: 'white',
                    border: 'none',
                    borderRadius: 8,
                    fontSize: 16,
                    fontWeight: 600,
                    cursor: purchaseDisabled ? 'not-allowed' : 'pointer',
                    transition: 'background-color 0.2s'
                  }}
                  onMouseEnter={(e) => {
                    if (!purchaseDisabled) {
                      (e.target as HTMLElement).style.backgroundColor = '#1d4ed8';
                    }
                  }}
                  onMouseLeave={(e) => {
                    if (!purchaseDisabled) {
                      (e.target as HTMLElement).style.backgroundColor = '#2563eb';
                    }
                  }}
                >
                  {t(!canAdd ? 'variant_out_of_stock' : cartLoading ? 'cart_adding' : 'add_to_cart')}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Характеристики товара и атрибуты офера */}
        <div className="product-specs-grid">
          {/* Характеристики товара */}
          <SpecsTable
            attributes={product.specifications ?? product.attributes ?? {}}
            title={t('product_specs')}
          />

          {/* Атрибуты выбранного офера */}
          {selectedOffer && (
            <SpecsTable
              attributes={selectedOffer.specifications ?? selectedOffer.attributes ?? {}}
              title={t('variant_specs')}
            />
          )}
        </div>

        {/* Секция отзывов */}
        <ReviewsSection productId={product.id || ''} source={product.published_reviews} />
      </div>
    </>
  );
}
