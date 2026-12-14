import { z } from 'zod'

const nonemptyText = (max?: number) => {
  const text = max === undefined ? z.string() : z.string().max(max)
  return text.refine(value => Boolean(value.trim()))
}
const cityCode = z.number().int().positive()
const deliveryMode = z.enum(['pickup_point', 'door'])

export const checkoutProvidersSchema = z.object({
  payment: z.literal('yookassa-test').nullable(),
  shipping: z.array(z.object({
    id: z.literal('cdek'),
    cities: z.array(z.object({ code: cityCode, name: nonemptyText() })),
    delivery_mode: deliveryMode.optional(),
  })),
})

export const shippingQuoteRequestSchema = z.strictObject({
  provider: z.literal('cdek'),
  city_code: cityCode,
  items: z.array(z.strictObject({ offer_id: nonemptyText(64), qty: z.number().int().min(1).max(100) }))
    .min(1).max(100),
}).refine(data => data.items.reduce((sum, item) => sum + item.qty, 0) <= 100)

export const shippingQuoteSchema = z.object({
  provider: z.literal('cdek'),
  delivery_mode: deliveryMode.optional(),
  quote_id: nonemptyText(),
  expires_at: z.string().datetime({ offset: true }).refine(value => /(?:Z|\+00:00)$/.test(value)),
  fee: z.string().regex(/^\d+\.\d{2}$/),
  currency: z.literal('RUB'),
  min_days: z.number().int().nonnegative(),
  max_days: z.number().int().nonnegative(),
  points: z.array(z.object({ code: nonemptyText(64), address: nonemptyText(512) })),
}).refine(data => data.min_days <= data.max_days)
  .refine(data => data.delivery_mode === 'door' ? data.points.length === 0 : data.points.length > 0)

export type CheckoutProviders = z.infer<typeof checkoutProvidersSchema>
export type ShippingQuote = z.infer<typeof shippingQuoteSchema>
export type CarrierDeliveryMode = z.infer<typeof deliveryMode>

export const recipientNameSchema = z.string().trim().min(1).max(255)
export const recipientPhoneSchema = z.string().trim().regex(/^\+[1-9][0-9]{7,14}$/)
export const recipientAddressSchema = z.string().trim().min(1).max(255)

export const emptyCheckoutProviders: CheckoutProviders = { payment: null, shipping: [] }

export function shippingQuoteError(status: number) {
  switch (status) {
    case 409: return 'Расчёт доставки или пункт выдачи больше не действуют. Рассчитайте доставку заново.'
    case 422: return 'Доставка СДЭК в этот город недоступна для выбранных товаров. Выберите другой город или способ получения.'
    case 429: return 'Слишком много расчётов доставки. Попробуйте через минуту или выберите другой способ получения.'
    default: return 'Сервис доставки СДЭК сейчас недоступен. Повторите расчёт или выберите другой способ получения.'
  }
}

const dayPlural = new Intl.PluralRules('ru-RU')

export function formatShippingWindow(minDays: number, maxDays: number) {
  const count = minDays === maxDays ? String(minDays) : `${minDays}–${maxDays}`
  const plural = dayPlural.select(maxDays)
  const unit = plural === 'one' ? 'день' : plural === 'few' ? 'дня' : 'дней'
  return `${count} ${unit}`
}
