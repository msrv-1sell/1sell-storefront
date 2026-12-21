import React from 'react';
import { humanizeKey, renderAttributeValue, storefrontAttributeLabel } from '../lib/attribute-utils';
import { useI18n } from '../lib/i18n';

interface SpecsTableProps {
  attributes: Record<string, any>;
  title: string;
  className?: string;
  style?: React.CSSProperties;
}

const SpecsTable: React.FC<SpecsTableProps> = ({ 
  attributes, 
  title, 
  className = '', 
  style = {} 
}) => {
  const { t } = useI18n();
  if (!attributes || Object.keys(attributes).length === 0) {
    return null;
  }

  const attributeEntries = Object.entries(attributes)
    .map(([key, value]) => ({
      key,
      humanizedKey: humanizeKey(key),
      renderedValue: renderAttributeValue(value)
    }))
    .filter(entry => entry.renderedValue !== null)
    .reduce((acc, entry) => {
      // Универсальная дедупликация: убираем дубли по ключу и значению
      const isDuplicate = acc.some(existing => 
        existing.humanizedKey === entry.humanizedKey && 
        JSON.stringify(existing.renderedValue) === JSON.stringify(entry.renderedValue)
      );
      
      if (!isDuplicate) {
        acc.push(entry);
      }
      
      return acc;
    }, [] as Array<{ key: string; humanizedKey: string; renderedValue: any }>);


  if (attributeEntries.length === 0) {
    return null;
  }

  return (
    <div className={className} style={style} role="region" aria-label={title}>
      <h3 style={{ 
        fontSize: 18, 
        fontWeight: 600, 
        marginBottom: 16, 
        color: '#111827' 
      }}>
        {title}
      </h3>
      
      {/* Универсальная версия - простой список */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {attributeEntries.map(({ key, renderedValue }) => (
          <div key={key} style={{ 
            padding: '12px', 
            backgroundColor: '#f9fafb', 
            borderRadius: '8px', 
            border: '1px solid #e5e7eb' 
          }}>
            <div style={{ 
              fontSize: '14px', 
              fontWeight: '500', 
              marginBottom: '6px', 
              color: '#374151' 
            }}>
              {storefrontAttributeLabel(key, t)}
            </div>
            <div style={{ fontSize: '14px', color: '#6b7280' }}>
              {Array.isArray(renderedValue) ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                  {renderedValue.map((item, index) => (
                    <span
                      key={index}
                      style={{
                        backgroundColor: '#e5e7eb',
                        color: '#374151',
                        padding: '4px 8px',
                        borderRadius: '4px',
                        fontSize: '12px',
                        fontWeight: '500'
                      }}
                    >
                      {item}
                    </span>
                  ))}
                </div>
              ) : (
                <span style={{ whiteSpace: 'pre-wrap' }}>
                  {renderedValue}
                </span>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export default SpecsTable;
