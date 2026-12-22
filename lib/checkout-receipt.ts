type CheckoutReceipt = { id: string; total?: number; currency?: string; cancelled?: true; saleTermsVersion?: string }

// Kept only in this page's JS lifetime for older Core versions without a guest read.
let accepted: CheckoutReceipt | undefined

export function saveCheckoutReceipt(receipt?: CheckoutReceipt) { accepted = receipt }

export function readCheckoutReceipt(id: string) {
  return accepted?.id === id ? accepted : undefined
}
