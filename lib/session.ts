import { saveCheckoutReceipt } from './checkout-receipt'

export type BuyerProfile = { email: string; revision: string }
export type Session = BuyerProfile | null
export const sessionEventName = 'sf-session-changed'
let current: Session = null
let observedRevision = 'guest'
let generation = 0
let channel: BroadcastChannel | undefined
let pending: Promise<Session> | undefined

export function cleanupLegacyStorage() {
  try {
    for (const key of ['sf_session_v1', 'sf_cart_v1', 'sf_cart', 'sf_account_v1']) window.localStorage.removeItem(key)
  } catch {
    // Local storage can be disabled independently of session storage.
  }
  try {
    const storage = window.sessionStorage
    for (const key of Object.keys(storage)) {
      if (key === 'checkout:on-prem:receipt' || key.startsWith('sale-terms:order:')) storage.removeItem(key)
    }
  } catch {
    // Server authorization does not depend on browser storage.
  }
}

function channelForThisPage() {
  if (!channel && typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel('sf-session')
    channel.onmessage = () => { void refreshSession(true) }
  }
  return channel
}

export function readBuyerProfile(value: unknown): BuyerProfile | undefined {
  if (!value || typeof value !== 'object') return
  const { email, revision } = value as Partial<BuyerProfile>
  if (typeof email === 'string' && email.length > 0 && email.length <= 254 &&
      typeof revision === 'string' && /^[A-Za-z0-9_-]{22}$/.test(revision)) return { email, revision }
}

export function getSession(): Session {
  return typeof window === 'undefined' ? null : current
}

function publish(next: Session, revision: string) {
  const changed = current?.revision !== next?.revision || observedRevision !== revision
  current = next
  observedRevision = revision
  if (changed) {
    saveCheckoutReceipt()
    window.dispatchEvent(new Event(sessionEventName))
  }
}

export function setSession(next: Session) {
  if (typeof window === 'undefined') return
  generation += 1
  pending = undefined
  publish(next, next?.revision ?? 'guest')
  channelForThisPage()?.postMessage(null)
}

export function refreshSession(replace = false): Promise<Session> {
  if (typeof window === 'undefined') return Promise.resolve(null)
  if (!replace && pending) return pending
  cleanupLegacyStorage()
  channelForThisPage()
  const request = ++generation
  pending = (async () => {
    try {
      const response = await fetch('/api/auth/session', { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(6_000) })
      if (!response.ok) return current
      const result = await response.json()
      const next = readBuyerProfile(result?.session) ?? null
      if (request === generation) {
        publish(next, next?.revision ?? 'guest')
        if (!next && result?.expired && /^[A-Za-z0-9_-]{22}$/.test(result.revision)) {
          await fetch('/api/auth/session', { method: 'DELETE', headers: {
            'x-requested-with': 'storefront', 'x-storefront-buyer': result.revision,
          }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(6_000) })
        }
      }
      return current
    } catch {
      return current
    } finally {
      if (request === generation) pending = undefined
    }
  })()
  return pending
}

export async function logoutBuyer() {
  const response = await fetch('/api/auth/session', { method: 'DELETE', headers: {
    'x-requested-with': 'storefront', 'x-storefront-buyer': observedRevision,
  }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(6_000) })
  if (!response.ok) {
    await refreshSession(true)
    return false
  }
  generation += 1
  pending = undefined
  publish(null, 'guest')
  channelForThisPage()?.postMessage(null)
  return true
}
