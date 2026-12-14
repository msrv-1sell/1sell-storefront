import { withStore } from '../../../../lib/server/store-api'

export default withStore(async (req, res, store) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const { email } = req.body ?? {}

  if (!email || typeof email !== 'string' || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return res.status(400).json({ error: 'Invalid email' })
  }

  const coreApiBase = store.coreBase('http://localhost:8080', false)
  const baseUrl = coreApiBase.endsWith('/') ? coreApiBase : `${coreApiBase}/`

  try {
    const upstream = await store.fetchCore(new URL('auth/reset/request', baseUrl).toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    })

    if (upstream.status >= 400) return res.status(upstream.status).json({ error: 'password_reset_rejected' })
    const text = await upstream.text()
    if (!text) return res.status(upstream.status).end()
    return res.status(upstream.status).json(JSON.parse(text))
  } catch {
    console.error('auth.reset_request.upstream_failed')
    return res.status(503).json({ error: 'Core API unavailable' })
  }
})
