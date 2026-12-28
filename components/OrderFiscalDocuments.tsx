import { useId } from 'react'
import { useI18n } from '../lib/i18n'
import { formatMoney } from '../lib/money'
import type { OrderFiscalDocument } from '../lib/order-fiscal-documents'

const copy = {
  ru: {
    title: 'Фискальные документы',
    reconcile: 'Требуется сверка документа',
    labels: { registration: 'Регистрация', delivery: 'Доставка покупателю' },
    purpose: {
      sale: 'Чек оплаты', prepayment: 'Чек предоплаты', settlement: 'Чек зачёта предоплаты',
      refund: 'Чек возврата', unknown: 'Фискальный документ',
    },
    registration: {
      pending: 'Ожидает регистрации', registered: 'Зарегистрирован', failed: 'Не удалось зарегистрировать',
      unknown: 'Статус регистрации неизвестен',
    },
    delivery: {
      pending: 'Ожидает отправки', delivered: 'Доставлен',
      failed: 'Не удалось доставить', unknown: 'Доставка не подтверждена',
    },
  },
  en: {
    title: 'Fiscal documents',
    reconcile: 'Document needs reconciliation',
    labels: { registration: 'Registration', delivery: 'Delivery to buyer' },
    purpose: {
      sale: 'Payment receipt', prepayment: 'Prepayment receipt', settlement: 'Prepayment settlement receipt',
      refund: 'Refund receipt', unknown: 'Fiscal document',
    },
    registration: {
      pending: 'Awaiting registration', registered: 'Registered', failed: 'Registration failed',
      unknown: 'Registration status unknown',
    },
    delivery: {
      pending: 'Awaiting dispatch', delivered: 'Delivered',
      failed: 'Delivery failed', unknown: 'Delivery unconfirmed',
    },
  },
}

export default function OrderFiscalDocuments({ documents }: { documents: readonly OrderFiscalDocument[] }) {
  const { lang } = useI18n()
  const headings = useId()
  const labels = copy[lang]
  if (!documents.length) return null

  return <section aria-labelledby={headings}>
    <h2 id={headings}>{labels.title}</h2>
    <ul style={{ padding: 0, listStyle: 'none' }}>
      {documents.map(document => <li key={document.document_id} style={{ borderTop: '1px solid #e5e7eb', paddingBlock: 12 }}>
        <h3 style={{ margin: 0 }}>{labels.purpose[document.purpose]}</h3>
        {document.money && <p>{formatMoney(document.money)}</p>}
        {document.reconciliation_required && <p>{labels.reconcile}</p>}
        <dl style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 24px', margin: 0 }}>
          <div>
            <dt>{labels.labels.registration}</dt>
            <dd style={{ margin: 0 }}>{labels.registration[document.registration_status]}</dd>
          </div>
          <div>
            <dt>{labels.labels.delivery}</dt>
            <dd style={{ margin: 0 }}>{labels.delivery[document.delivery_status]}</dd>
          </div>
        </dl>
      </li>)}
    </ul>
  </section>
}
