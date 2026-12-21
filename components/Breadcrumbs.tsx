import React from 'react';
import Link from 'next/link';
import { Product } from '../lib/api';
import { getCategoryPathSegments } from '../lib/category-utils';
import { useI18n } from '../lib/i18n';
import CategoryBreadcrumbItem from './CategoryBreadcrumbItem';

interface BreadcrumbsProps {
  product: Product;
  className?: string;
  style?: React.CSSProperties;
}

const Breadcrumbs: React.FC<BreadcrumbsProps> = ({
  product,
  className = '',
  style = {}
}) => {
  const { t } = useI18n();
  // Получаем сегменты пути категории для ссылок
  const categorySegments = product.category_path && product.category_path.length > 0 
    ? product.category_path 
    : getCategoryPathSegments(product.primary_category_path);
  
  // Если нет пути категории, показываем только основные ссылки
  if (categorySegments.length === 0) {
    return (
      <nav className={className} style={style}>
        <ol style={{
          display: 'flex',
          alignItems: 'center',
          listStyle: 'none',
          padding: 0,
          margin: 0,
          fontSize: 14,
          color: '#6b7280',
          flexWrap: 'wrap',
          gap: '8px'
        }}>
          <li>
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
          <li style={{ display: 'flex', alignItems: 'center' }}>
            <span style={{ margin: '0 8px', color: '#d1d5db' }}>/</span>
            <span style={{ color: '#111827', fontWeight: 500 }}>
              {product.title}
            </span>
          </li>
        </ol>
      </nav>
    );
  }


  return (
    <nav className={className} style={style}>
      <ol style={{
        display: 'flex',
        alignItems: 'center',
        listStyle: 'none',
        padding: 0,
        margin: 0,
        fontSize: 14,
        color: '#6b7280',
        flexWrap: 'wrap',
        gap: '8px'
      }}>
        <li>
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
        {/* Отображаем полный путь категории */}
        {categorySegments.map((segment, index) => {
          const segmentPath = categorySegments.slice(0, index + 1).join('/');
          // Все категории кликабельны, так как последним элементом является название товара
          const isLast = false;
          return (
            <CategoryBreadcrumbItem 
              key={index} 
              segment={segment} 
              segmentPath={segmentPath} 
              isLast={isLast} 
            />
          );
        })}
        
        <li style={{ display: 'flex', alignItems: 'center' }}>
          <span style={{ margin: '0 8px', color: '#d1d5db' }}>/</span>
          <span style={{ color: '#111827', fontWeight: 500 }}>
            {product.title}
          </span>
        </li>
      </ol>
    </nav>
  );
};

export default Breadcrumbs;
