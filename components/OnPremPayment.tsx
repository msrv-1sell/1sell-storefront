import type { OnPremPaymentDetails, OnPremPaymentMethod, OnPremPaymentOptions } from '../lib/on-prem-payment'

const copy = {
  ru: {
    payment: 'Оплата', on_receipt: 'При получении', bank_transfer: 'Перевод по реквизитам',
    duration: 'Срок резерва', hours: 'ч', until: 'Срок резерва до оплаты', expired: 'Срок резерва истёк',
    released: 'Резерв снят', consumed: 'Товар списан из резерва', confirmedAt: 'Время подтверждения оплаты',
    originalUntil: 'Первоначальный срок резерва',
    pending: 'Оплата не подтверждена', confirmed: 'Оплата подтверждена продавцом',
    instructions: 'Инструкция по переводу', locale: 'ru-RU',
  },
  en: {
    payment: 'Payment', on_receipt: 'On receipt', bank_transfer: 'Bank transfer',
    duration: 'Reservation period', hours: 'h', until: 'Reservation deadline before payment', expired: 'Reservation expired',
    released: 'Reservation released', consumed: 'Reserved stock deducted', confirmedAt: 'Payment confirmation time',
    originalUntil: 'Original reservation deadline',
    pending: 'Payment unconfirmed', confirmed: 'Payment confirmed by the seller',
    instructions: 'Bank transfer instructions', locale: 'en-GB',
  },
}

export function OnPremPaymentChoice({ options, selected, onSelect, disabled, lang }: {
  options: OnPremPaymentOptions['methods']
  selected?: OnPremPaymentMethod
  onSelect: (method: OnPremPaymentMethod) => void
  disabled?: boolean
  lang: keyof typeof copy
}) {
  const labels = copy[lang]
  return <fieldset disabled={disabled} style={{ minInlineSize: 0, marginBlock: 12 }}>
    <legend>{labels.payment}</legend>
    <div style={{ display: 'grid', gap: 8 }}>
      {options.map(option => <label key={option.method} style={{ overflowWrap: 'anywhere' }}>
        <input type="radio" name="on-prem-payment" checked={option.method === selected}
          onChange={() => onSelect(option.method)} /> {labels[option.method]}
        <span style={{ display: 'block', marginInlineStart: 24 }}>
          {labels.duration} — {option.reserve_hours} {labels.hours}
        </span>
      </label>)}
    </div>
  </fieldset>
}

export function OnPremPaymentSummary({ details, lang }: { details: OnPremPaymentDetails; lang: keyof typeof copy }) {
  const labels = copy[lang]
  const confirmed = details.status === 'confirmed'
  function utcTime(value: string) {
    const text = new Intl.DateTimeFormat(labels.locale, {
      dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC',
    }).format(new Date(value))
    return <time dateTime={value}>{text} UTC</time>
  }
  return <section aria-label={labels.payment}>
    <h3>{labels.payment}</h3>
    <p>{labels[details.method]}</p>
    <p>{labels.duration} — {details.reserve_hours} {labels.hours}</p>
    <p>{confirmed ? labels.originalUntil : labels.until} {utcTime(details.reserve_until)}</p>
    {details.reservation_state !== 'active' && <p>{labels[details.reservation_state]}</p>}
    <p role="status">{confirmed ? labels.confirmed : labels.pending}</p>
    {details.confirmed_at && <p>{labels.confirmedAt} {utcTime(details.confirmed_at)}</p>}
    {!confirmed && details.reservation_state !== 'expired' && details.reservation_state !== 'released' &&
      details.method === 'bank_transfer' && details.instructions && <>
      <h4>{labels.instructions}</h4>
      <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{details.instructions}</p>
    </>}
  </section>
}
