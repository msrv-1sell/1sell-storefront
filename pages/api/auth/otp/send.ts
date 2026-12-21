import { withStore } from '../../../../lib/server/store-api'
import { hasStorefrontCheckoutAdmission } from '../../../../lib/server/sale-terms'

export default withStore(async (req, res, store) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  if (!(await hasStorefrontCheckoutAdmission(store))) {
    return res.status(403).json({ error: 'store_legal_unavailable' })
  }

  const { email } = req.body

  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return res.status(400).json({ error: 'Invalid email' })
  }

  const coreApiBase = store.coreBase('http://localhost:8080', false)
  const baseUrl = coreApiBase.endsWith('/') ? coreApiBase : coreApiBase + '/'
  // Используем URL конструктор для правильного формирования пути
  // Согласно контракту: POST /auth/signup отправляет OTP (пароль опционален)
  const upstreamUrl = new URL('auth/signup', baseUrl).toString()

  try {
    // Проксируем запрос отправки OTP в Core API через /auth/signup
    // Пароль не требуется для OTP режима
    const response = await store.fetchCore(upstreamUrl, {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      body: JSON.stringify({ email })
    })

    if (!response.ok) return res.status(response.status).json({ error: 'otp_send_rejected' })

    const data = await response.json()
    res.status(200).json(data)
  } catch {
    console.error('auth.otp_send.upstream_failed')
    res.status(500).json({ error: 'Failed to send OTP' })
  }
})
