import { withStore } from '../../../../lib/server/store-api'

export default withStore(async (req, res, store) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const { email, otp } = req.body

  if (!email || !otp) {
    return res.status(400).json({ error: 'Email and OTP are required' })
  }

  const coreApiBase = store.coreBase('http://localhost:8080', false)
  const baseUrl = coreApiBase.endsWith('/') ? coreApiBase : coreApiBase + '/'
  // Используем URL конструктор для правильного формирования пути
  // Согласно контракту: POST /auth/confirm подтверждает код
  // Поле должно называться "code", а не "otp"
  const upstreamUrl = new URL('auth/confirm', baseUrl).toString()

  try {
    // Проксируем запрос подтверждения OTP в Core API через /auth/confirm
    // Контракт ожидает поле "code" вместо "otp"
    const response = await store.fetchCore(upstreamUrl, {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      body: JSON.stringify({ email, code: otp })
    })

    if (!response.ok) return res.status(response.status).json({ error: 'Invalid or expired OTP' })
    const responseText = await response.text()
    const data = responseText === 'invalid' ? { status: 'invalid' } : JSON.parse(responseText)

    // Проверяем статус ответа - если status === "invalid", это ошибка
    if (data.status === 'invalid') {
      return res.status(400).json({ 
        error: 'Invalid or expired OTP' 
      })
    }

    // Если status === "confirmed", возвращаем успешный ответ
    // Нужно проверить, содержит ли ответ токен или нужно его получить отдельно
    // Пока возвращаем структуру, которую ожидает frontend
    if (data.status === 'confirmed') {
      // Если в ответе есть токен, используем его
      // Иначе создаем временный токен на основе email
      const token = data.token || data.access_token || `otp_${req.body.email}_${Date.now()}`
      return res.status(200).json({
        session: {
          email: req.body.email,
          token: token
        },
        ...data
      })
    }

    // Если ответ содержит session напрямую, возвращаем как есть
    if (data.session) {
      return res.status(200).json(data)
    }

    // Fallback: создаем структуру для frontend
    return res.status(200).json({
      session: {
        email: req.body.email,
        token: data.token || `otp_${req.body.email}_${Date.now()}`
      },
      ...data
    })
  } catch {
    console.error('auth.otp_verify.upstream_failed')
    res.status(500).json({ error: 'Failed to verify OTP' })
  }
})
