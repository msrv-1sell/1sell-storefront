import { withStore } from '../../../../lib/server/store-api'

export default withStore(async (req, res, store) => {
  const returnUrl = typeof req.query.return === 'string' ? req.query.return : '/account'
  const coreApiBase = store.coreBase('http://localhost:8080', false).replace(/\/$/, '')
  const authBase = store.hostname ? coreApiBase : coreApiBase + '/api'
  
  try {
    // Проксируем OAuth start запрос в Core API
    const response = await store.fetchCore(`${authBase}/auth/google/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ return_url: returnUrl })
    })

    if (!response.ok) return res.status(response.status).json({ error: 'oauth_start_rejected' })

    const data = await response.json()
    
    if (data.redirect_url) {
      res.redirect(data.redirect_url)
    } else {
      res.status(400).json({ error: 'No redirect URL received from Core API' })
    }
  } catch {
    console.error('auth.google_start.upstream_failed')
    res.status(500).json({ error: 'Internal server error' })
  }
})
