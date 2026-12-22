import { establishBuyerSession } from '../../../../lib/server/buyer-cookie'
import { withStore } from '../../../../lib/server/store-api'

export default withStore(async (req, res, store) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' })
  }
  if (req.headers['x-requested-with'] !== 'storefront') return res.status(403).end()

  const { email, otp } = req.body ?? {}

  if (typeof email !== 'string' || !email || typeof otp !== 'string' || !otp) {
    return res.status(400).json({ error: 'Email and OTP are required' })
  }

  try {
    const base = store.coreBase('http://localhost:8080/api/v1/', false)
    const upstreamUrl = new URL('auth/login', base.endsWith('/') ? base : base + '/').toString()
    const response = await store.fetchCore(upstreamUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      cache: 'no-store', redirect: 'error',
      body: JSON.stringify({ email, otp_code: otp }),
    })

    if (!response.ok) return res.status(response.status).json({ error: 'Invalid or expired OTP' })
    const revision = establishBuyerSession(res, await response.json())
    if (!revision) return res.status(502).json({ error: 'Core session unavailable' })
    return res.status(200).json({ session: { email, revision } })
  } catch {
    console.error('auth.otp_verify.upstream_failed')
    return res.status(502).json({ error: 'Core session unavailable' })
  }
})
