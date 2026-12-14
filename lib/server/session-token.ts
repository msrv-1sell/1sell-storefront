const SECRET_ENV_KEYS = [
  'AUTH_JWT_SECRET',
  'AUTH_SECRET',
  'JWT_SECRET',
  'NEXTAUTH_SECRET'
] as const

export const SESSION_COOKIE_NAME = 'session_token'

export type SessionValidationReason = 'invalid' | 'expired' | 'missing-secret'

export type SessionValidationResult =
  | { valid: true; payload: Record<string, unknown> }
  | { valid: false; reason: SessionValidationReason }

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

let cachedSecretKey: CryptoKey | null = null
let cachedSecretValue: string | null = null

function resolveSecret(): string | null {
  for (const key of SECRET_ENV_KEYS) {
    const value = process.env[key]
    if (value) {
      return value
    }
  }
  return null
}

function atobPolyfill(input: string): string {
  if (typeof atob === 'function') {
    return atob(input)
  }
  // Node.js fallback для тестов и SSR
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(input, 'base64').toString('binary')
  }
  throw new Error('Base64 decode недоступно в текущей среде')
}

function base64UrlToUint8Array(segment: string) {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
  const binary = atobPolyfill(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

function decodeJwtSegment(segment: string): Record<string, unknown> {
  const bytes = base64UrlToUint8Array(segment)
  const json = textDecoder.decode(bytes)
  return JSON.parse(json)
}

async function getSecretKey(secret: string): Promise<CryptoKey> {
  if (cachedSecretKey && cachedSecretValue === secret) {
    return cachedSecretKey
  }

  if (!crypto?.subtle) {
    throw new Error('SubtleCrypto API недоступно в текущем окружении')
  }

  const key = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify']
  )

  cachedSecretKey = key
  cachedSecretValue = secret
  return key
}

async function verifySignature(
  secret: string,
  signingInput: string,
  signatureSegment: string
): Promise<boolean> {
  try {
    const key = await getSecretKey(secret)
    const signature = base64UrlToUint8Array(signatureSegment)
    const data = textEncoder.encode(signingInput)
    return await crypto.subtle.verify('HMAC', key, signature, data)
  } catch {
    console.error('session.invalid_signature')
    return false
  }
}

export async function validateSessionToken(token: string): Promise<SessionValidationResult> {
  const secret = resolveSecret()
  if (!secret) {
    return { valid: false, reason: 'missing-secret' }
  }

  const segments = token.split('.')
  if (segments.length !== 3) {
    return { valid: false, reason: 'invalid' }
  }

  const [headerSegment, payloadSegment, signatureSegment] = segments

  let payload: Record<string, unknown>
  try {
    // Проверяем структуру токена и декодируем полезную нагрузку
    payload = decodeJwtSegment(payloadSegment)
  } catch {
    console.warn('session.invalid_payload')
    return { valid: false, reason: 'invalid' }
  }

  if (!payload || typeof payload !== 'object') {
    console.warn('JWT payload имеет некорректный формат')
    return { valid: false, reason: 'invalid' }
  }

  const signingInput = `${headerSegment}.${payloadSegment}`
  const signatureValid = await verifySignature(secret, signingInput, signatureSegment)
  if (!signatureValid) {
    return { valid: false, reason: 'invalid' }
  }

  const exp = typeof payload.exp === 'number' ? payload.exp : Number.NaN
  if (!Number.isNaN(exp)) {
    const expiresAt = exp * 1000
    if (expiresAt <= Date.now()) {
      return { valid: false, reason: 'expired' }
    }
  }

  return { valid: true, payload }
}
