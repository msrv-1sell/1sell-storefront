import { withStore } from '../../../lib/server/store-api'

export default withStore(async (req, res, store) => {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const coreApiBase = store.coreBase('http://localhost:8080', false)

  try {
    // Если CORE_API_BASE_URL уже содержит /api/v1, используем путь без префикса
    const baseUrl = coreApiBase.endsWith('/') ? coreApiBase.slice(0, -1) : coreApiBase
    const url = baseUrl.includes('/api/v1') 
      ? `${baseUrl}/meta/address-config`
      : `${baseUrl}/api/v1/meta/address-config`
    
    // Получаем конфигурацию адреса из Core API
    const response = await store.fetchCore(url, {
      method: 'GET',
      headers: { 
        'Accept': 'application/json',
        'User-Agent': '1sell-storefront/1.0'
      }
    })

    if (!response.ok) {
      console.error('Core API meta address-config endpoint unavailable')
      return res.status(503).json({ error: 'Core API unavailable' })
    }

    const config = await response.json()
    
    if (!store.hostname) {
      res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=60, stale-while-revalidate=300')
    }
    res.status(200).json(config)
  } catch {
    console.error('meta.address_config.upstream_failed')
    return res.status(503).json({ error: 'Core API unavailable' })
  }
}, { publicData: true })
