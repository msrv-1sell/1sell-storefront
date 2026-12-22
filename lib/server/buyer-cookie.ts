import { randomBytes } from 'node:crypto'
import type { NextApiRequest, NextApiResponse } from 'next'

export const buyerCookieName = process.env.NODE_ENV === 'production' ? '__Host-sf_buyer' : 'sf_buyer'
const cookiePattern = /^([A-Za-z0-9_.-]{1,512})~([A-Za-z0-9_-]{22})$/

export function readBuyerCookie(value: string | undefined) {
  const match = cookiePattern.exec(value ?? '')
  return match && { token: match[1], revision: match[2] }
}

export function buyerCookie(req: NextApiRequest) {
  return readBuyerCookie(req.cookies?.[buyerCookieName])
}

function writeCookie(res: NextApiResponse, value: string, lifetime: number) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  res.setHeader('Set-Cookie', `${buyerCookieName}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${lifetime}${secure}`)
}

export function establishBuyerSession(res: NextApiResponse, payload: unknown) {
  if (!payload || typeof payload !== 'object') return undefined
  const { access_token: token, expires_in: expiry } = payload as { access_token?: unknown; expires_in?: unknown }
  if (typeof token !== 'string' || !/^[A-Za-z0-9_.-]{1,512}$/.test(token) || token.startsWith('oauth_')) return undefined
  if (expiry !== undefined && (typeof expiry !== 'number' || !Number.isSafeInteger(expiry) || expiry < 1)) return undefined
  const revision = randomBytes(16).toString('base64url')
  writeCookie(res, token + '~' + revision, Math.min(typeof expiry === 'number' ? expiry : 900, 86400))
  return revision
}

export function clearBuyerSession(res: NextApiResponse) {
  writeCookie(res, '', 0)
}
