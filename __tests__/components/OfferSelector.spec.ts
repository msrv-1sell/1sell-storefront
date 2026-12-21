/** @jest-environment jsdom */

import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

import OfferSelector from '../../components/OfferSelector';
import type { Offer } from '../../lib/api';
import { I18nProvider } from '../../lib/i18n';

function renderOffers(offers: Offer[], selectedOfferId: string, onOfferChange: (offer: Offer) => void) {
  const container = document.createElement('div');
  const root = createRoot(container);
  const selector = React.createElement(OfferSelector, { offers, selectedOfferId, onOfferChange });
  flushSync(() => root.render(React.createElement(I18nProvider, { children: selector })));
  return { buttons: Array.from(container.querySelectorAll('button')), close: () => flushSync(() => root.unmount()) };
}

test('SKU variants without attributes remain individually selectable', () => {
  const offers = [
    { id: 'one', sku: 'SHOP-A', available_quantity: 0 },
    { id: 'two', sku: 'SHOP-B', available_quantity: 3 },
  ];
  const onOfferChange = jest.fn();
  const { buttons, close } = renderOffers(offers, 'two', onOfferChange);
  try {
    expect(buttons.map(button => button.textContent?.replace('✓', ''))).toEqual(['SKU SHOP-A', 'SKU SHOP-B']);
    buttons[1].click();
    expect(onOfferChange).toHaveBeenLastCalledWith(offers[1]);
  } finally { close(); }
});

test('an available SKU remains selected when another SKU has the same attributes', () => {
  const attributes = { size: 'M', color: 'Синий' };
  const offers = [
    { id: 'out', sku: 'SHOP-A', attributes, available_quantity: 0 },
    { id: 'in', sku: 'SHOP-B', attributes, available_quantity: 3 },
  ];
  const onOfferChange = jest.fn();
  const { buttons, close } = renderOffers(offers, 'in', onOfferChange);
  try {
    expect(buttons).toHaveLength(1);
    expect(buttons[0].getAttribute('aria-pressed')).toBe('true');
    buttons[0].click();
    expect(onOfferChange).toHaveBeenLastCalledWith(offers[1]);
  } finally { close(); }
});
