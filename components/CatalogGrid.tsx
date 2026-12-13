import React from "react";
import type { Product } from "../lib/api";
import SafeImage from "./Image";
import { getProductCategoryDisplay } from "../lib/category-utils";

type Props = {
  products: Product[];
  onAddToCart?: (product: Product) => void;
  onAdd?: (productId: string, title: string, price?: number) => void;
  isLoading?: boolean;
};

export default function CatalogGrid({ products, onAddToCart, onAdd, isLoading }: Props) {
  // Функция для обработки добавления в корзину
  const handleAddToCart = (product: Product) => {
    if (onAddToCart) {
      onAddToCart(product);
    } else if (onAdd) {
      const id = (product as any).id || (product as any).external_id || "";
      const title = (product as any).title || "";
      const priceAmount = product.min_price?.amount;
      onAdd(id, title, priceAmount);
    }
  };

  if (isLoading) {
    return (
      <div style={{ textAlign: 'center', padding: 40 }}>
        <div>Загрузка товаров...</div>
      </div>
    );
  }

  return (
        <ul className="catalog-products">
      {products.map((p) => {
        const id = (p as any).id || (p as any).external_id || "";
        // Приоритет: primary_image_url > первое изображение из массива images
        const primaryImage = p.primary_image_url || (Array.isArray(p.images) ? p.images[0] : undefined);
        const minPrice = p.min_price;
        const priceAmount = minPrice?.amount;
        const currency = minPrice?.currency || 'RUB';

        return (
              <li key={id} style={{ 
                border: "1px solid #e5e7eb", 
                borderRadius: 12, 
                padding: 16,
                backgroundColor: '#fff',
                transition: 'box-shadow 0.2s',
                cursor: 'pointer'
              }}
              onMouseEnter={(e) => e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.1)'}
              onMouseLeave={(e) => e.currentTarget.style.boxShadow = 'none'}
              >
                <a href={`/product/${id}`} style={{ textDecoration: "none", color: "inherit" }}>
                  <div style={{ marginBottom: 12 }}>
                    <SafeImage 
                      src={primaryImage} 
                      alt={(p as any).title} 
                      width={248} 
                      height={180}
                      style={{ borderRadius: 8, width: '100%', height: 180, objectFit: 'cover' }}
                    />
                  </div>
                  <div style={{ fontWeight: 600, marginBottom: 6, fontSize: 16, lineHeight: 1.4 }}>
                    {(p as any).title}
                  </div>
                  {(p as any).brand && (
                    <div style={{ color: "#6b7280", fontSize: 14, marginBottom: 4 }}>
                      {(p as any).brand}
                    </div>
                  )}
                  {/* Отображаем категорию товара */}
                  {getProductCategoryDisplay(p) && (
                    <div style={{ color: "#9ca3af", fontSize: 12, marginBottom: 8 }}>
                      {getProductCategoryDisplay(p)}
                    </div>
                  )}
                  {typeof priceAmount === 'number' && (
                    <div style={{ color: "#2563eb", fontWeight: 700, fontSize: 18 }}>
                      {priceAmount.toLocaleString('ru-RU')} {currency}
                    </div>
                  )}
                </a>
                <div style={{ marginTop: 12 }}>
                  <button 
                    onClick={() => handleAddToCart(p)}
                    style={{
                      width: '100%',
                      padding: '12px 16px',
                      backgroundColor: '#2563eb',
                      color: 'white',
                      border: 'none',
                      borderRadius: 8,
                      fontSize: 14,
                      fontWeight: 600,
                      cursor: 'pointer',
                      transition: 'background-color 0.2s'
                    }}
                    onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#1d4ed8'}
                    onMouseLeave={(e) => e.currentTarget.style.backgroundColor = '#2563eb'}
                  >
                    В корзину
                    {typeof priceAmount === 'number' && ` — ${priceAmount.toLocaleString('ru-RU')} ${currency}`}
                  </button>
                </div>
              </li>
        );
      })}
    </ul>
  );
}


