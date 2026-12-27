import { z } from 'zod'

export const clientMoney = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/),
  minor_units: z.number().int().nonnegative(),
  scale: z.number().int().min(0).max(6),
})

export type ClientMoney = z.infer<typeof clientMoney>

export function readMoney(value: unknown): ClientMoney | null {
  const parsed = clientMoney.safeParse(value)
  return parsed.success ? parsed.data : null
}

export function decimalMoney({ minor_units, scale }: ClientMoney): string {
  const digits = String(minor_units).padStart(scale + 1, '0')
  return scale === 0 ? digits : `${digits.slice(0, -scale)}.${digits.slice(-scale)}`
}

export function formatMoney(money: ClientMoney): string {
  return `${decimalMoney(money)} ${money.currency}`
}

export function formatOrderTotal(order: { money?: unknown; total?: number | null; currency?: string | null }): string {
  const money = readMoney(order.money)
  if (money) return formatMoney(money)
  return `${order.total ?? '—'}${order.currency ? ` ${order.currency}` : ''}`
}

export function sameMoney(left: ClientMoney | null | undefined, right: ClientMoney | null | undefined): boolean {
  return Boolean(left && right && left.currency === right.currency &&
    left.scale === right.scale && left.minor_units === right.minor_units)
}

export function addMoney(subtotal: ClientMoney | null | undefined, fee: ClientMoney | null | undefined) {
  if (!subtotal || !fee || subtotal.currency !== fee.currency || subtotal.scale !== fee.scale) return null
  const minor_units = subtotal.minor_units + fee.minor_units
  return Number.isSafeInteger(minor_units) ? { ...subtotal, minor_units } : null
}
