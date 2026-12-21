import { withStore } from '../../../lib/server/store-api'
import { hasStorefrontCheckoutAdmission } from '../../../lib/server/sale-terms'

export default withStore(async (req, res, store) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const { email, password, action } = req.body ?? {}

  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return res.status(400).json({ error: 'Invalid email' })
  }

  const coreApiBase = store.coreBase('http://localhost:8080', false)
  const baseUrl = coreApiBase.endsWith('/') ? coreApiBase : coreApiBase + '/'
  // Используем URL конструктор для правильного формирования пути
  const buildAuthPath = (endpoint: string) => new URL(`auth/${endpoint}`, baseUrl).toString()
  
  try {
    switch (action) {
      case 'login':
        if (!password) {
          return res.status(400).json({ error: 'Password is required' })
        }

        // Проксируем запрос в Core API
        const loginResponse = await store.fetchCore(buildAuthPath('login'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password })
        })

        if (!loginResponse.ok) return res.status(loginResponse.status).json({ error: 'Login failed' })
        return res.status(loginResponse.status).json(await loginResponse.json())

      case 'register':
        if (!(await hasStorefrontCheckoutAdmission(store))) {
          return res.status(403).json({ error: 'store_legal_unavailable' })
        }
        if (!password) {
          return res.status(400).json({ error: 'Password is required' })
        }

        if (password.length < 8) {
          return res.status(400).json({ error: 'Password must be at least 8 characters' })
        }

        // Проксируем запрос регистрации в Core API
        const registerResponse = await store.fetchCore(buildAuthPath('register'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password })
        })

        if (!registerResponse.ok) return res.status(registerResponse.status).json({ error: 'Registration failed' })
        return res.status(registerResponse.status).json(await registerResponse.json())

      case 'check_email':
        // Проверяем существование email через Core API
        const checkResponse = await store.fetchCore(buildAuthPath('check-email'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email })
        })

        if (!checkResponse.ok) {
          return res.status(200).json({ exists: false, canRegister: true })
        }

        const checkData = await checkResponse.json()
        return res.status(200).json(checkData)

      default:
        return res.status(400).json({ error: 'Invalid action' })
    }
  } catch {
    console.error('auth.password.upstream_failed')
    return res.status(500).json({ error: 'Internal server error' })
  }
})
