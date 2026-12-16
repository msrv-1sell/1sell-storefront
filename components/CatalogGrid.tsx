import type { Product } from "../lib/api";
import { getProductCategoryDisplay } from "../lib/category-utils";
import { storefrontMediaPath } from "../lib/store-appearance";
import SafeImage from "./Image";

type Props = {
  products: Product[];
  onAddToCart?: (product: Product) => void;
  onAdd?: (productId: string, title: string, price?: number) => void;
  isLoading?: boolean;
  editorial?: boolean;
  lang?: 'ru' | 'en';
  addLabel?: string;
  compactActions?: boolean;
};

export default function CatalogGrid({
  products, onAddToCart, onAdd, isLoading, editorial = false, lang = 'ru', addLabel = 'В корзину', compactActions = false,
}: Props) {
  function handleAddToCart(product: Product, id: string) {
    if (onAddToCart) onAddToCart(product);
    else onAdd?.(id, product.title, product.min_price?.amount);
  }

  if (isLoading) {
    return <div style={{ textAlign: 'center', padding: 40 }}>{lang === 'en' ? 'Loading products…' : 'Загрузка товаров…'}</div>;
  }

  return (
    <ul className="catalog-products">
      {products.map(product => {
        const id = product.id || product.external_id || '';
        const media = product.primary_image_url || product.images?.[0];
        const sameOrigin = typeof window !== 'undefined' && media?.startsWith(window.location.origin + '/media/')
          ? media.slice(window.location.origin.length) : media;
        const src = editorial ? storefrontMediaPath(sameOrigin) ?? undefined : media;
        const amount = product.min_price?.amount;
        const currency = product.min_price?.currency || 'RUB';
        const price = typeof amount === 'number' ? `${amount.toLocaleString(lang === 'en' ? 'en-US' : 'ru-RU')} ${currency}` : null;
        const category = getProductCategoryDisplay(product);

        return (
          <li key={id} className="catalog-product">
            <a href={`/product/${encodeURIComponent(id)}`} className="catalog-product-link" aria-label={product.title}>
              <div className="catalog-product-media">
                <SafeImage
                  key={src}
                  src={src}
                  alt=""
                  width={248}
                  height={180}
                  style={{ borderRadius: 8, width: '100%', height: '100%', objectFit: 'cover' }}
                  imageStyle={editorial ? { width: '100%', height: '100%', objectFit: 'contain' } : undefined}
                />
              </div>
              <div className="catalog-product-title">{product.title}</div>
              {product.brand && <div className="catalog-product-brand">{product.brand}</div>}
              {category && <div className="catalog-product-category">{category}</div>}
              {price && <div className="catalog-product-price">{price}</div>}
            </a>
            <div className="catalog-product-actions">
              <button type="button" onClick={() => handleAddToCart(product, id)}>
                {addLabel}{!compactActions && price && ` — ${price}`}
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
