type CheckoutReceipt = { id: string; total?: number }

const storageKey = 'checkout:on-prem:receipt'

export function saveCheckoutReceipt(id: string, total?: number) {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify({
      id, total: typeof total === 'number' && Number.isFinite(total) ? total : undefined,
    }))
  } catch {
    // The order was already accepted even if the browser blocks storage.
  }
}

export function readCheckoutReceipt(id: string): CheckoutReceipt | undefined {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null')
    if (saved?.id !== id) return
    return { id, total: typeof saved.total === 'number' && Number.isFinite(saved.total) ? saved.total : undefined }
  } catch {
    // Order status can still be fetched without browser storage.
  }
}
