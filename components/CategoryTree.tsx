import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import type { Category } from '../lib/api';
import { useI18n } from '../lib/i18n';

interface CategoryTreeProps {
  categories: Category[];
  currentPath?: string[];
  onCategorySelect?: (category: Category) => void;
  style?: React.CSSProperties;
}

const CategoryTree: React.FC<CategoryTreeProps> = ({ 
  categories, 
  currentPath = [], 
  onCategorySelect,
  style 
}) => {
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(new Set());
  const { t } = useI18n();

  // Автоматически раскрываем категории, которые содержат активную категорию
  useEffect(() => {
    if (currentPath.length > 0) {
      const newExpanded = new Set(expandedCategories);
      
      // Находим все родительские категории для активного пути
      currentPath.forEach(activeCategoryCode => {
        const activeCategory = categories.find(cat => cat.code === activeCategoryCode);
        if (activeCategory) {
          // Раскрываем всех родителей этой категории
          let currentParentId = activeCategory.parent_id;
          while (currentParentId) {
            newExpanded.add(currentParentId);
            const parentCategory = categories.find(cat => cat.id === currentParentId);
            currentParentId = parentCategory?.parent_id || null;
          }
        }
      });
      
      setExpandedCategories(newExpanded);
    }
  }, [categories, currentPath]);

  const toggleExpanded = (categoryId: string) => {
    const newExpanded = new Set(expandedCategories);
    if (newExpanded.has(categoryId)) {
      newExpanded.delete(categoryId);
    } else {
      newExpanded.add(categoryId);
    }
    setExpandedCategories(newExpanded);
  };

  const isCategoryActive = (category: Category) => {
    return currentPath.includes(category.code);
  };

  // Строим дерево из плоского списка
  const buildTree = (categories: Category[]): Category[] => {
    const categoryMap = new Map<string, Category & { children: Category[] }>();
    const rootCategories: (Category & { children: Category[] })[] = [];

    // Создаем карту категорий с пустыми массивами children
    categories.forEach(cat => {
      categoryMap.set(cat.id, { ...cat, children: [] });
    });

    // Строим дерево
    categories.forEach(cat => {
      const categoryWithChildren = categoryMap.get(cat.id)!;
      if (cat.parent_id && categoryMap.has(cat.parent_id)) {
        categoryMap.get(cat.parent_id)!.children.push(categoryWithChildren);
      } else {
        rootCategories.push(categoryWithChildren);
      }
    });

    return rootCategories;
  };

  const treeCategories = buildTree(categories);

  const renderCategory = (category: Category & { children: Category[] }, level: number = 0, parentPath: string = '') => {
    const hasChildren = category.children && category.children.length > 0;
    const isExpanded = expandedCategories.has(category.id);
    const isActive = isCategoryActive(category);
    
    // Формируем иерархический путь для ссылки
    const categoryPath = parentPath ? `${parentPath}/${category.code}` : category.code;

    return (
      <div key={category.id} style={{ marginLeft: level * 16 }}>
        <div style={{ 
          display: 'flex', 
          alignItems: 'center', 
          padding: '8px 12px',
          borderRadius: 6,
          backgroundColor: isActive ? '#eff6ff' : 'transparent',
          border: isActive ? '1px solid #2563eb' : '1px solid transparent',
          marginBottom: 2
        }}>
          {hasChildren && (
            <button
              type="button"
              aria-label={category.title}
              aria-expanded={isExpanded}
              onClick={() => toggleExpanded(category.id)}
              style={{
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                padding: '4px',
                marginRight: 8,
                fontSize: 12,
                color: '#6b7280'
              }}
            >
              {isExpanded ? '▼' : '▶'}
            </button>
          )}
          
          {!hasChildren && <div style={{ width: 24 }} />}
          
          <Link 
            href={`/catalog/${categoryPath}`}
            style={{
              textDecoration: 'none',
              color: isActive ? '#2563eb' : '#374151',
              fontWeight: isActive ? 600 : 400,
              fontSize: 14,
              flex: 1
            }}
            onClick={() => onCategorySelect?.(category)}
          >
            {category.title}
          </Link>
        </div>
        
        {hasChildren && isExpanded && (
          <div style={{ marginTop: 4 }}>
            {category.children.map(child => renderCategory(child as Category & { children: Category[] }, level + 1, categoryPath))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div style={{ ...style }}>
      <h3 style={{ 
        fontSize: 16, 
        fontWeight: 600, 
        marginBottom: 16, 
        color: '#111827',
        padding: '0 12px'
      }}>
        {t('categories')}
      </h3>
      
      <div style={{ maxHeight: 400, overflowY: 'auto' }}>
        {treeCategories.map(category => renderCategory(category as Category & { children: Category[] }, 0, ''))}
      </div>
    </div>
  );
};

export default CategoryTree;
