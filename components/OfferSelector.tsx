import React from 'react';
import { canOrderOffer, type Offer } from '../lib/api';

interface OfferSelectorProps {
  offers: Offer[];
  selectedOfferId?: string;
  onOfferChange: (offer: Offer) => void;
  className?: string;
  style?: React.CSSProperties;
}

const OfferSelector: React.FC<OfferSelectorProps> = ({
  offers,
  selectedOfferId,
  onOfferChange,
  className = '',
  style = {}
}) => {
  if (!offers || offers.length === 0) {
    return null;
  }

  // Если только один офер, не показываем селектор
  if (offers.length === 1) {
    return null;
  }

  // Группируем оферы по атрибутам для отображения вариантов
  const groupedOffers = offers.reduce((acc, offer, index) => {
    const attributes = Object.entries(offer.attributes || {})
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => {
        // Извлекаем value_slug из объекта атрибута
        const value = typeof v === 'object' && v?.value_slug ? v.value_slug : String(v);
        return [k, value];
      });
    const key = JSON.stringify(attributes.length ? attributes : offer.id ?? offer.sku ?? index);
    
    if (!acc[key]) {
      acc[key] = [];
    }
    acc[key].push(offer);
    return acc;
  }, {} as Record<string, Offer[]>);


  return (
    <div className={className} style={style}>
      <h3 style={{ 
        fontSize: 18, 
        fontWeight: 600, 
        marginBottom: 16, 
        color: '#111827' 
      }}>
        Варианты товара
      </h3>
      
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {Object.entries(groupedOffers).map(([key, offerGroup]) => {
          const selected = offerGroup.find(offer => selectedOfferId !== undefined && offer.id === selectedOfferId);
          const isSelected = selected !== undefined;
          const offer = selected && canOrderOffer(selected)
            ? selected
            : (offerGroup.find(candidate => canOrderOffer(candidate)) ?? selected ?? offerGroup[0]);
          
          // Группируем атрибуты для лучшего отображения
          const attributes = Object.entries(offer.attributes || {});
          const sizeAttr = attributes.find(([key]) => key === 'size')
            ?? attributes.find(([key]) => /size|размер/i.test(key));
          const colorAttr = attributes.find(([key]) => key === 'color')
            ?? attributes.find(([key]) => /color|цвет/i.test(key));
          const otherAttrs = attributes.filter(([key]) => 
            !/size|размер|color|цвет/i.test(key)
          );
          
          return (
            <button
              key={key}
              onClick={() => onOfferChange(offer)}
              aria-pressed={isSelected}
              style={{
                padding: 16,
                border: isSelected ? '2px solid #2563eb' : '1px solid #e5e7eb',
                borderRadius: 12,
                backgroundColor: isSelected ? '#f0f9ff' : '#ffffff',
                cursor: 'pointer',
                textAlign: 'left',
                transition: 'all 0.2s ease',
                boxShadow: isSelected ? '0 2px 8px rgba(37, 99, 235, 0.15)' : '0 1px 3px rgba(0, 0, 0, 0.1)',
                position: 'relative'
              }}
              onMouseEnter={(e) => {
                if (!isSelected) {
                  (e.target as HTMLElement).style.borderColor = '#2563eb';
                  (e.target as HTMLElement).style.backgroundColor = '#f8fafc';
                  (e.target as HTMLElement).style.transform = 'translateY(-1px)';
                  (e.target as HTMLElement).style.boxShadow = '0 4px 12px rgba(0, 0, 0, 0.15)';
                }
              }}
              onMouseLeave={(e) => {
                if (!isSelected) {
                  (e.target as HTMLElement).style.borderColor = '#e5e7eb';
                  (e.target as HTMLElement).style.backgroundColor = '#ffffff';
                  (e.target as HTMLElement).style.transform = 'translateY(0)';
                  (e.target as HTMLElement).style.boxShadow = '0 1px 3px rgba(0, 0, 0, 0.1)';
                }
              }}
            >
              {/* Индикатор выбора */}
              {isSelected && (
                <div style={{
                  position: 'absolute',
                  top: 8,
                  right: 8,
                  width: 20,
                  height: 20,
                  backgroundColor: '#2563eb',
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'white',
                  fontSize: 12,
                  fontWeight: 'bold'
                }}>
                  ✓
                </div>
              )}
              
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginRight: isSelected ? 28 : 0 }}>
                <div style={{ flex: 1 }}>
                  {attributes.length === 0 && <span>SKU {offer.sku ?? offer.id}</span>}
                  {/* Размер и цвет в одной строке */}
                  {(sizeAttr || colorAttr) && (
                    <div style={{ 
                      display: 'flex', 
                      gap: 16, 
                      marginBottom: otherAttrs.length > 0 ? 8 : 0,
                      flexWrap: 'wrap'
                    }}>
                      {sizeAttr && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{
                            fontSize: 12,
                            fontWeight: 500,
                            color: '#6b7280',
                            textTransform: 'uppercase',
                            letterSpacing: '0.5px'
                          }}>
                            Размер
                          </span>
                          <span style={{
                            fontSize: 14,
                            fontWeight: 600,
                            color: '#111827',
                            backgroundColor: '#f3f4f6',
                            padding: '4px 8px',
                            borderRadius: 6
                          }}>
                            {Array.isArray(sizeAttr[1]) 
                              ? sizeAttr[1].map(item => 
                                  typeof item === 'object' && item?.value_label_ru 
                                    ? item.value_label_ru 
                                    : String(item)
                                ).join(', ')
                              : typeof sizeAttr[1] === 'object' && sizeAttr[1]?.value_label_ru
                                ? sizeAttr[1].value_label_ru
                                : String(sizeAttr[1])
                            }
                          </span>
                        </div>
                      )}
                      
                      {colorAttr && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{
                            fontSize: 12,
                            fontWeight: 500,
                            color: '#6b7280',
                            textTransform: 'uppercase',
                            letterSpacing: '0.5px'
                          }}>
                            Цвет
                          </span>
                          <span style={{
                            fontSize: 14,
                            fontWeight: 600,
                            color: '#111827',
                            backgroundColor: '#f3f4f6',
                            padding: '4px 8px',
                            borderRadius: 6
                          }}>
                            {Array.isArray(colorAttr[1]) 
                              ? colorAttr[1].map(item => 
                                  typeof item === 'object' && item?.value_label_ru 
                                    ? item.value_label_ru 
                                    : String(item)
                                ).join(', ')
                              : typeof colorAttr[1] === 'object' && colorAttr[1]?.value_label_ru
                                ? colorAttr[1].value_label_ru
                                : String(colorAttr[1])
                            }
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                  
                  {/* Другие атрибуты */}
                  {otherAttrs.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {otherAttrs.map(([attrKey, attrValue]) => (
                        <div key={attrKey} style={{ fontSize: 13, color: '#6b7280' }}>
                          <span style={{ fontWeight: 500 }}>
                            {attrKey.replace(/[_-]/g, ' ').replace(/\b\w/g, l => l.toUpperCase())}:
                          </span>{' '}
                          <span>
                            {Array.isArray(attrValue) 
                              ? attrValue.map(item => 
                                  typeof item === 'object' && item?.value_label_ru 
                                    ? item.value_label_ru 
                                    : String(item)
                                ).join(', ')
                              : typeof attrValue === 'object' && attrValue?.value_label_ru
                                ? attrValue.value_label_ru
                                : String(attrValue)
                            }
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                
                {/* Цена */}
                {offer.price && (
                  <div style={{ 
                    fontSize: 18, 
                    fontWeight: 700, 
                    color: '#111827',
                    textAlign: 'right',
                    minWidth: '80px'
                  }}>
                    {offer.price.amount.toLocaleString()} {offer.price.currency}
                  </div>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export default OfferSelector;
