import { withStore } from '../../../lib/server/store-api'

export default withStore(async (req, res, store) => {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const coreApiBase = store.coreBase('http://localhost:8080', false).replace(/\/$/, '')

  try {
    // Получаем конфигурацию аутентификации из Core API
    const response = await store.fetchCore(`${coreApiBase}/meta/auth-config`, {
      method: 'GET',
      headers: { 
        'Accept': 'application/json',
        'User-Agent': '1sell-storefront/1.0'
      }
    })

    if (!response.ok) {
      console.error('Core API meta endpoint unavailable')
      return res.status(503).json({ error: 'Core API unavailable' })
    }

    const config = await response.json()
    
    // Кэшируем конфигурацию на 60 секунд
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=60, stale-while-revalidate=300')
    res.status(200).json(config)
  } catch {
    console.error('meta.auth_config.upstream_failed')
    return res.status(503).json({ error: 'Core API unavailable' })
  }
}, { publicData: true })
