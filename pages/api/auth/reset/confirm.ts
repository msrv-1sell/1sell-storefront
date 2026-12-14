import { withStore } from '../../../../lib/server/store-api'

export default withStore(async (req, res, store) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const { email, code, new_password: newPassword } = req.body ?? {}

  if (!email || typeof email !== 'string' || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return res.status(400).json({ error: 'Invalid email' })
  }

  if (!code || typeof code !== 'string') {
    return res.status(400).json({ error: 'Reset code is required' })
  }

  if (!newPassword || typeof newPassword !== 'string' || newPassword.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters' })
  }

  const coreApiBase = store.coreBase('http://localhost:8080', false)
  const baseUrl = coreApiBase.endsWith('/') ? coreApiBase : `${coreApiBase}/`

  try {
    const upstream = await store.fetchCore(new URL('auth/reset/confirm', baseUrl).toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code, new_password: newPassword }),
    })

    if (upstream.status >= 400) return res.status(upstream.status).json({ error: 'password_reset_rejected' })
    const text = await upstream.text()
    if (!text) return res.status(upstream.status).end()
    return res.status(upstream.status).json(JSON.parse(text))
  } catch {
    console.error('auth.reset_confirm.upstream_failed')
    return res.status(503).json({ error: 'Core API unavailable' })
  }
})
