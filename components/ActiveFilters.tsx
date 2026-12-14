import React from 'react';
import { FacetBucket } from '../lib/api';
import { useI18n } from '../lib/i18n';

interface ActiveFiltersProps {
  filters: Record<string, string[]>;
  facets: { [key: string]: FacetBucket[] } | null;
  onRemoveFilter: (facetName: string, valueSlug: string) => void;
  onClearAll: () => void;
  className?: string;
}

const ActiveFilters: React.FC<ActiveFiltersProps> = ({
  filters,
  facets,
  onRemoveFilter,
  onClearAll,
  className = ''
}) => {
  const { t, lang } = useI18n();

  const getDisplayLabel = (facetName: string, valueSlug: string): string => {
    if (facets && facets[facetName]) {
      const bucket = facets[facetName].find(b => b.value_slug === valueSlug);
      if (lang === 'ru' && bucket?.value_label_ru) {
        return bucket.value_label_ru;
      }
    }
    return valueSlug;
  };

  const activeFiltersCount = Object.values(filters).reduce((sum, values) => sum + values.length, 0);

  if (activeFiltersCount === 0) {
    return null;
  }

  return (
    <div className={`sf-active-filters ${className}`} style={{ 
      marginBottom: 16, 
      padding: 12, 
      backgroundColor: '#f3f4f6', 
      borderRadius: 8,
      border: '1px solid #e5e7eb'
    }}>
      <div style={{ 
        display: 'flex', 
        justifyContent: 'space-between', 
        alignItems: 'center', 
        marginBottom: 8 
      }}>
        <h3 style={{ 
          fontSize: 14, 
          fontWeight: 600, 
          margin: 0, 
          color: '#111827' 
        }}>
          {t('active_filters')} ({activeFiltersCount})
        </h3>
        <button
          onClick={onClearAll}
          style={{
            fontSize: 12,
            color: '#dc2626',
            background: 'none',
            border: 'none',
            cursor: 'pointer',
            textDecoration: 'underline'
          }}
        >
          {t('clear_filters')}
        </button>
      </div>
      
      <div style={{ 
        display: 'flex', 
        flexWrap: 'wrap', 
        gap: 8 
      }}>
        {Object.entries(filters).map(([facetName, values]) => 
          values.map(valueSlug => (
            <span
              key={`${facetName}-${valueSlug}`}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '4px 8px',
                backgroundColor: '#ffffff',
                border: '1px solid #d1d5db',
                borderRadius: 6,
                fontSize: 12,
                color: '#374151'
              }}
            >
              <span style={{ fontWeight: 500 }}>
                {t(facetName)}:
              </span>
              <span>{getDisplayLabel(facetName, valueSlug)}</span>
              <button
                onClick={() => onRemoveFilter(facetName, valueSlug)}
                style={{
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  padding: 0,
                  margin: 0,
                  color: '#6b7280',
                  fontSize: 14,
                  lineHeight: 1,
                  width: 16,
                  height: 16,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}
                aria-label={`${t('remove_filter')}: ${getDisplayLabel(facetName, valueSlug)}`}
              >
                ×
              </button>
            </span>
          ))
        )}
      </div>
    </div>
  );
};

export default ActiveFilters;
