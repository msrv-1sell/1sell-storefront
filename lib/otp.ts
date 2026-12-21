export async function loginWithOtp(email: string, otp: string, orderHistoryOnly = false) {
  const response = await fetch(orderHistoryOnly ? '/api/auth/order-login' : '/api/auth/otp/verify', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(orderHistoryOnly && { 'x-requested-with': 'storefront' }) },
    cache: 'no-store',
    body: JSON.stringify(orderHistoryOnly ? { action: 'verify', email, otp_code: otp } : { email, otp }),
  })
  if ([400, 401].includes(response.status)) throw new Error('Неверный или просроченный код')
  if (!response.ok) throw new Error('Не удалось войти по коду')

  const payload = await response.json().catch(() => null)
  const token = payload?.session?.token ?? payload?.token
  if (typeof token !== 'string' || !/^[^\s,]{1,512}$/.test(token)) {
    throw new Error('Сессия входа недоступна')
  }
  return { email, token }
}
