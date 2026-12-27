import { z } from 'zod'
import { clientMoney, decimalMoney } from './money'

export const adapterContract = 'checkout-adapter/v1'
const methodId = z.string().regex(/^[a-z][a-z0-9-]{0,62}$/)
const currency = z.string().regex(/^[A-Z]{3}$/)
const amount = z.string().regex(/^(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,6})?$/)
const label = z.string().trim().min(1).max(128)
const reference = z.string().min(1).max(128)
const mode = z.enum(['pickup_point', 'door'])
const days = z.number().int().min(0).max(365)
const locationText = z.string().trim().min(1).max(255).regex(/^[^\p{Cc}]+$/u)
const money = clientMoney.partial({ scale: true })
const eta = z.object({ min_days: days, max_days: days })
function displayMoney(value: z.infer<typeof money> | undefined, previous?: string) {
  if (value?.scale === undefined) return previous
  return decimalMoney({ ...value, scale: value.scale })
}
export const adapterChoiceSchema = z.strictObject({
  profile_id: z.uuid(), profile_version: z.uuid(), method_id: methodId,
})
export type AdapterChoice = z.infer<typeof adapterChoiceSchema>
export function adapterChoiceKey(choice: AdapterChoice) {
  return JSON.stringify([choice.profile_id, choice.profile_version, choice.method_id])
}

const methodSchema = z.object({
  id: methodId, title: label, delivery_mode: mode.nullish(), action: z.literal('redirect').nullish(),
})
const choiceGroup = z.object({
  profile_id: z.uuid(), profile_version: z.uuid(), currency,
  title: label, mode: z.enum(['test', 'live']), kind: z.enum(['shipping', 'payment']),
  methods: z.array(z.unknown()).max(30),
  address_source: z.literal('saved_account').optional(),
})
export type AdapterMethod = AdapterChoice & {
  title: string; profileTitle: string; mode: 'test' | 'live'; currency: string
} & ({ kind: 'shipping'; deliveryMode: z.infer<typeof mode>; addressSource?: 'saved_account' } | { kind: 'payment' })
const discovery = z.object({ contract: z.literal(adapterContract), choices: z.array(z.unknown()).max(200) })

export function readAdapterMethods(value: unknown): AdapterMethod[] {
  const { choices } = discovery.parse(value)
  const methods = new Map<string, AdapterMethod>()
  for (const raw of choices) {
    const group = choiceGroup.safeParse(raw)
    if (!group.success) continue
    const { profile_id, profile_version, currency, title, mode, kind, address_source } = group.data
    for (const rawMethod of group.data.methods) {
      const parsed = methodSchema.safeParse(rawMethod)
      if (!parsed.success) continue
      const { id, title: methodTitle, delivery_mode } = parsed.data
      const choice = { profile_id, profile_version, method_id: id, currency, mode, profileTitle: title, title: methodTitle }
      if (kind === 'shipping' && delivery_mode && (!address_source || delivery_mode === 'door')) {
        methods.set(adapterChoiceKey(choice), { ...choice, kind, deliveryMode: delivery_mode,
          ...(address_source && { addressSource: address_source }) })
      }
      if (kind === 'payment' && !delivery_mode && !address_source) methods.set(adapterChoiceKey(choice), { ...choice, kind })
    }
  }
  return [...methods.values()]
}

export function merchantAddressId(address: unknown): number | undefined {
  if (!address || typeof address !== 'object') return undefined
  const { id, country, city, street, house } = address as Record<string, unknown>
  const numericId = typeof id === 'string' && /^[1-9]\d*$/.test(id) ? Number(id) : id
  if (typeof numericId !== 'number' || !Number.isSafeInteger(numericId) || numericId < 1 ||
      typeof country !== 'string' || !/^[A-Z]{2}$/.test(country.trim()) ||
      ![city, street, house].every(value => typeof value === 'string' && value.trim())) return undefined
  return numericId
}

export const adapterQuoteInput = adapterChoiceSchema.extend({
  destination: z.union([
    z.strictObject({ locality: locationText, address: locationText }),
    z.strictObject({ address_id: z.number().int().positive() }),
  ]),
  items: z.array(z.strictObject({ offer_id: z.string().trim().min(1).max(64), qty: z.number().int().min(1).max(100) })).min(1).max(100),
}).refine(value => value.items.reduce((sum, item) => sum + item.qty, 0) <= 100)

export const adapterQuote = adapterChoiceSchema.extend({
  quote_id: reference, expires_at: z.iso.datetime({ offset: true }), amount: amount.optional(), currency: currency.optional(),
  money: money.optional(), subtotal_money: clientMoney.optional(), total_money: clientMoney.optional(),
  eta: eta.optional(), min_days: days.optional(), max_days: days.optional(), delivery_mode: mode,
  points: z.array(z.object({ id: z.string().min(1).max(64), label: label.optional(), address: z.string().trim().min(1).max(512) })).max(500),
}).strip().transform((value, ctx) => {
  const fee = displayMoney(value.money, value.amount)
  const currencyCode = value.money?.currency ?? value.currency
  if (!fee || !currencyCode || (value.money && value.currency && value.money.currency !== value.currency)) {
    ctx.addIssue({ code: 'custom', message: 'Invalid shipping amount' })
    return z.NEVER
  }
  return { ...value, amount: fee, currency: currencyCode, min_days: value.eta?.min_days ?? value.min_days ?? -1,
    max_days: value.eta?.max_days ?? value.max_days ?? -1 }
}).refine(value => value.min_days >= 0 && value.min_days <= value.max_days &&
  (value.delivery_mode === 'pickup_point' ? value.points.length > 0 : value.points.length === 0) &&
  new Set(value.points.map(point => point.id)).size === value.points.length)

export const adapterOrderSummary = z.object({
  order_id: reference, status: reference, reservation_state: z.enum(['held', 'expired', 'consumed', 'released']),
  money: clientMoney, can_start_payment: z.boolean(),
})
export type AdapterOrderSummary = z.infer<typeof adapterOrderSummary>
export const adapterPaymentChoice = adapterChoiceSchema.extend({ expected_money: clientMoney.optional() })


const receipt = z.enum(['pending', 'succeeded', 'cancelled', 'unknown']).nullish().catch('unknown')
const refundSummary = z.object({ currency, refunded_amount: amount, pending_amount: amount })
const refund = z.object({
  refund_id: reference, status: z.enum(['pending', 'succeeded', 'failed', 'unknown']),
  amount: amount.optional(), currency: currency.optional(), money: money.optional(), receipt_status: receipt,
}).transform(value => ({ ...value, amount: displayMoney(value.money, value.amount), currency: value.money?.currency ?? value.currency }))
export const adapterPayment = adapterChoiceSchema.extend({
  order_id: reference, operation_id: reference,
  status: z.enum(['pending', 'succeeded', 'failed', 'cancelled', 'unknown']),
  amount: amount.optional(), currency: currency.optional(), money: money.optional(),
  receipt_status: receipt, refund_summary: refundSummary.nullish(),
  actions: z.array(z.string()).optional(),
  refunds: z.array(refund).optional(),
  next_action: z.object({ type: z.literal('redirect'), redirect_url: z.string().max(2048) }).nullish().catch(undefined),
}).strip().transform(value => ({ ...value, amount: displayMoney(value.money, value.amount), currency: value.money?.currency ?? value.currency }))
export type AdapterPayment = z.infer<typeof adapterPayment>

export const adapterShipments = z.object({
  shipments: z.array(z.object({
    order_id: reference, operation_id: reference, shipment_id: reference.optional(),
    status: z.enum(['pending', 'created', 'in_transit', 'delivered', 'failed', 'cancelled', 'unknown']),
    tracking_number: z.string().trim().min(1).max(128).optional(),
    items: z.array(z.object({ offer_id: reference, quantity: z.number().int().positive() })).optional(),
  })),
  delivery: z.object({
    address: z.string().trim().min(1).max(512).nullish(),
    label: label.nullish(), delivery_mode: mode.nullish(),
    fee: amount.optional(), currency: currency.optional(), money: money.optional(), eta: eta.optional(),
    min_days: days.optional(), max_days: days.optional(),
  }).transform(value => ({ ...value,
    fee: displayMoney(value.money, value.fee), currency: value.money?.currency ?? value.currency,
    min_days: value.eta?.min_days ?? value.min_days, max_days: value.eta?.max_days ?? value.max_days })).nullish(),
})
export type AdapterShipments = z.infer<typeof adapterShipments>

export function adapterRedirect(value: string) {
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port &&
        !/[\s\\]/u.test(value)) return url.href
  } catch {
    // Payment status remains readable.
  }
}
