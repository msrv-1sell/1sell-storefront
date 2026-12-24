export function isInsufficientStockResponse(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false
  const { error, detail } = payload as { error?: unknown; detail?: unknown }
  return [error, detail].some(value =>
    value === 'insufficient_stock' ||
    (value !== null && typeof value === 'object' && 'code' in value && value.code === 'insufficient_stock'),
  )
}
