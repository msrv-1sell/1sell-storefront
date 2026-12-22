import type { Page } from '@playwright/test'

export const buyerRevision = 'r'.repeat(22)

export function signedBuyerCookie(url: string, token: string, revision = buyerRevision) {
  return { url: new URL(url).origin.replace(/^http:/, 'https:'), name: '__Host-sf_buyer', value: token + '~' + revision,
    httpOnly: true, secure: true, sameSite: 'Lax' as const }
}

export function setBuyerCookie(page: Page, url: string, token: string, revision = buyerRevision) {
  return page.context().addCookies([signedBuyerCookie(url, token, revision)])
}

export function mockBuyerProfile(page: Page, email: string, revision = buyerRevision) {
  return page.route('**/api/auth/session', route => route.fulfill({ json: { session: { email, revision } } }))
}
