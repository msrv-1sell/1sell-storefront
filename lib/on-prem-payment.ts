import { z } from 'zod'

const method = z.enum(['on_receipt', 'bank_transfer'])
const hours = z.number().int().min(1).max(720)
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const timestamp = z.string().datetime({ offset: true })

export const manualPaymentOptionsSchema = z.object({
  version,
  methods: z.array(z.object({ method, reserve_hours: hours })).min(1).max(2)
    .refine(methods => new Set(methods.map(item => item.method)).size === methods.length),
})

export const manualPaymentSelectionSchema = z.object({ payment_method: method, payment_settings_version: version })

export const manualPaymentSchema = z.object({
  method,
  settings_version: version,
  reserve_hours: hours,
  reserve_until: timestamp,
  reservation_state: z.enum(['active', 'expired', 'released', 'consumed']),
  status: z.enum(['pending', 'confirmed']),
  require_confirmation_before_packing: z.boolean(),
  amount: z.string().regex(/^\d+\.\d{2}$/),
  currency: z.string().regex(/^[A-Z]{3}$/),
  confirmed_at: timestamp.nullable(),
  instructions: z.string().trim().min(1).max(4000).nullable(),
}).refine(value =>
  (value.method === 'on_receipt' ? value.instructions === null : value.instructions !== null) &&
  (value.status === 'confirmed' ? value.confirmed_at !== null : value.confirmed_at === null),
)

export const orderManualPaymentSchema = z.object({ order_id: z.string(), manual_payment: manualPaymentSchema })
export type OnPremPaymentOptions = z.infer<typeof manualPaymentOptionsSchema>
export type OnPremPaymentMethod = z.infer<typeof method>
export type OnPremPaymentDetails = z.infer<typeof manualPaymentSchema>

export function validOnPremOrderId(id: unknown): id is string {
  return typeof id === 'string' && /^web-[A-Za-z0-9_-]{1,60}$/.test(id)
}

export function paymentSettingsConflict(code: unknown): code is 'manual_payment_settings_changed' | 'manual_payment_method_unavailable' {
  return code === 'manual_payment_settings_changed' || code === 'manual_payment_method_unavailable'
}

export function canCancelManualPayment(payment: OnPremPaymentDetails) {
  return payment.status === 'pending' && payment.reservation_state === 'active'
}

export async function readOrderManualPayment(id: string, token: string | null, signal: AbortSignal) {
  const response = await fetch(`/api/orders/${encodeURIComponent(id)}/manual-payment`, {
    headers: token ? { authorization: `Bearer ${token}` } : undefined,
    cache: 'no-store', signal,
  })
  if ([401, 403, 404].includes(response.status)) return { status: response.status }
  if (!response.ok) throw new Error('Manual payment unavailable')
  const result = orderManualPaymentSchema.parse(await response.json())
  if (result.order_id !== id) throw new Error('Unexpected order ID')
  return { status: 200, payment: result.manual_payment }
}
