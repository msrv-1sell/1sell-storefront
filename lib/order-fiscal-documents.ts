import { z } from 'zod'
import { clientMoney } from './money'

const confirmation = z.object({
  status: z.enum(['confirmed', 'unavailable']),
  accepted_at: z.iso.datetime({ offset: true }).nullable(),
  sale_terms_version: z.string().min(1).max(128).nullable(),
})

const payment = z.object({
  status: z.enum(['pending', 'succeeded', 'failed', 'cancelled', 'unknown']).catch('unknown'),
  money: clientMoney,
})

const fiscalDocument = z.object({
  document_id: z.uuid(),
  refund_operation_id: z.uuid().nullable(),
  purpose: z.enum(['sale', 'prepayment', 'settlement', 'refund', 'unknown']).catch('unknown'),
  money: clientMoney.nullable(),
  registration_status: z.enum(['unknown', 'pending', 'registered', 'failed']).catch('unknown'),
  delivery_status: z.enum(['unknown', 'pending', 'delivered', 'failed']).catch('unknown'),
  reconciliation_required: z.literal(true).optional().catch(undefined),
})

export const buyerFiscalRecord = z.object({
  order_id: z.string().min(1).max(64),
  confirmation,
  payment: payment.nullable(),
  documents: z.array(fiscalDocument),
})

export type BuyerFiscalRecord = z.infer<typeof buyerFiscalRecord>
export type OrderFiscalDocument = z.infer<typeof fiscalDocument>

const coreFiscalRecord = buyerFiscalRecord.extend({
  payment: payment.extend({ operation_id: z.uuid() }).nullable(),
  documents: z.array(fiscalDocument.extend({ payment_operation_id: z.uuid() })),
}).refine(record => record.documents.every(document =>
  document.payment_operation_id === record.payment?.operation_id) &&
  new Set(record.documents.map(document => document.document_id)).size === record.documents.length)

export function readCoreFiscalRecord(value: unknown): BuyerFiscalRecord {
  return buyerFiscalRecord.parse(coreFiscalRecord.parse(value))
}
