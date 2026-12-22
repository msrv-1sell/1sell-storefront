import { readBuyerProfile } from './session'

const failureMessages = {
  invalidOtp: 'Неверный или просроченный код',
  otpLoginFailed: 'Не удалось войти по коду',
  sessionUnavailable: 'Сессия входа недоступна',
}

export class OtpLoginError extends Error {
  constructor(readonly code: keyof typeof failureMessages) {
    super(failureMessages[code])
  }
}

export async function loginWithOtp(email: string, otp: string, orderHistoryOnly = false) {
  const response = await fetch(orderHistoryOnly ? '/api/auth/order-login' : '/api/auth/otp/verify', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-requested-with': 'storefront' },
    cache: 'no-store',
    body: JSON.stringify(orderHistoryOnly ? { action: 'verify', email, otp_code: otp } : { email, otp }),
  })
  if ([400, 401].includes(response.status)) throw new OtpLoginError('invalidOtp')
  if (!response.ok) throw new OtpLoginError('otpLoginFailed')

  const payload = await response.json().catch(() => null)
  const session = readBuyerProfile(payload?.session)
  if (!session) throw new OtpLoginError('sessionUnavailable')
  return session
}
