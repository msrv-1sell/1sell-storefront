import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { OnPremPaymentChoice, OnPremPaymentSummary } from '../../components/OnPremPayment'
import type { OnPremPaymentDetails } from '../../lib/on-prem-payment'

const transfer: OnPremPaymentDetails = {
  method: 'bank_transfer', settings_version: 2, reserve_hours: 72,
  reserve_until: '2026-12-24T05:10:35Z', reservation_state: 'active', status: 'pending',
  require_confirmation_before_packing: true, amount: '19.99', currency: 'RUB', confirmed_at: null,
  instructions: 'Пробный перевод\n<script>synthetic</script>',
}

test('shows only offered payment methods and their individual reserve periods', () => {
  const cash = renderToStaticMarkup(createElement(OnPremPaymentChoice, {
    lang: 'ru', options: [{ method: 'on_receipt', reserve_hours: 24 }], selected: 'on_receipt', onSelect() {},
  }))
  expect(cash).toContain('При получении')
  expect(cash).toContain('24 ч')
  expect(cash).not.toContain('Перевод по реквизитам')

  const both = renderToStaticMarkup(createElement(OnPremPaymentChoice, {
    lang: 'en', options: [{ method: 'on_receipt', reserve_hours: 24 }, { method: 'bank_transfer', reserve_hours: 72 }],
    selected: 'bank_transfer', onSelect() {}, disabled: true,
  }))
  expect(both).toContain('Bank transfer')
  expect(both).toContain('72 h')
  expect(both).toContain('disabled')
})

test('shows the exact server deadline and prints instructions as plain text', () => {
  const output = renderToStaticMarkup(createElement(OnPremPaymentSummary, { lang: 'ru', details: transfer }))
  expect(output).toContain('dateTime="2026-12-24T05:10:35Z"')
  expect(output).toContain('UTC')
  expect(output).toContain('Оплата не подтверждена')
  expect(output).toContain('&lt;script&gt;synthetic&lt;/script&gt;')
})

test('shows seller confirmation and both times while removing transfer instructions', () => {
  const output = renderToStaticMarkup(createElement(OnPremPaymentSummary, { lang: 'en', details: {
    ...transfer, confirmed_at: '2026-12-21T05:10:35Z', status: 'confirmed',
  } }))
  expect(output).toContain('Payment confirmed by the seller')
  expect(output).toContain('Original reservation deadline')
  expect(output).toContain('dateTime="2026-12-21T05:10:35Z"')
  expect(output).toContain('dateTime="2026-12-24T05:10:35Z"')
  expect(output).not.toContain('synthetic')
})

test.each(['expired', 'released'] as const)('does not solicit a transfer after the reservation is %s', reservation_state => {
  const output = renderToStaticMarkup(createElement(OnPremPaymentSummary, { lang: 'ru', details: {
    ...transfer, reservation_state,
  } }))
  expect(output).not.toContain('synthetic')
  expect(output).toContain('Оплата не подтверждена')
})
