import React from 'react';
import { canOrderOffer, type Offer } from '../lib/api';
import { renderAttributeValue, storefrontAttributeLabel } from '../lib/attribute-utils';
import { useI18n } from '../lib/i18n';

interface OfferSelectorProps {
  offers: Offer[];
  selectedOfferId?: string;
  showSingle?: boolean;
  onOfferChange: (offer: Offer) => void;
  className?: string;
  style?: React.CSSProperties;
}

function attributeText(value: unknown) {
  const text = renderAttributeValue(value);
  return Array.isArray(text) ? text.join(', ') : text;
}

export default function OfferSelector({ offers, selectedOfferId, onOfferChange, showSingle = false, className = '', style }: OfferSelectorProps) {
  const { t } = useI18n();
  if (!offers?.length || (offers.length === 1 && !showSingle)) return null;

  const groupedOffers = offers.reduce((groups, offer, index) => {
    const attributes = Object.entries(offer.attributes || {})
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => [key, typeof value === 'object' && value?.value_slug ? value.value_slug : String(value)]);
    const key = JSON.stringify(attributes.length ? attributes : offer.id ?? offer.sku ?? index);
    (groups[key] ??= []).push(offer);
    return groups;
  }, {} as Record<string, Offer[]>);

  return (
    <div className={className} style={style}>
      <h3 className="offer-selector-heading">{t('product_variants')}</h3>
      <div className="offer-selector">
        {Object.entries(groupedOffers).map(([key, offerGroup]) => {
          const selected = offerGroup.find(offer => selectedOfferId !== undefined && offer.id === selectedOfferId);
          const isSelected = selected !== undefined;
          const offer = selected && canOrderOffer(selected)
            ? selected
            : (offerGroup.find(candidate => canOrderOffer(candidate)) ?? selected ?? offerGroup[0]);
          const attributes = Object.entries(offer.attributes || {});
          const size = attributes.find(([key]) => key === 'size') ?? attributes.find(([key]) => /size|размер/i.test(key));
          const color = attributes.find(([key]) => key === 'color') ?? attributes.find(([key]) => /color|цвет/i.test(key));
          const options = [
            { label: t('size'), value: attributeText(size?.[1]) },
            { label: t('color'), value: attributeText(color?.[1]) },
          ].filter(option => option.value);
          const details = attributes.filter(([key]) => !/size|размер|color|цвет/i.test(key));

          return (
            <button type="button" className="offer-selector-card" key={key}
              aria-pressed={isSelected} onClick={() => onOfferChange(offer)}>
              <span className="offer-selector-description">
                {!attributes.length && <span>SKU {offer.sku ?? offer.id}</span>}
                {options.length > 0 && (
                  <span className="offer-selector-options">
                    {options.map(({ label, value }) => (
                      <span key={label} className="offer-selector-option">
                        <span className="offer-selector-label">{label}</span>
                        <span className="offer-selector-value">{value}</span>
                      </span>
                    ))}
                  </span>
                )}
                {details.map(([key, value]) => (
                  <span key={key} className="offer-selector-detail">
                    <span>{storefrontAttributeLabel(key, t)}:</span>{' '}{attributeText(value)}
                  </span>
                ))}
              </span>
              {offer.price && (
                <span className="offer-selector-price">{offer.price.amount.toLocaleString()} {offer.price.currency}</span>
              )}
              {isSelected && <span className="offer-selector-check" aria-hidden="true">✓</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
