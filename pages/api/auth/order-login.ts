import { establishBuyerSession } from '../../../lib/server/buyer-cookie'
import { z } from 'zod'
import { withStore } from '../../../lib/server/store-api'
import { legalMode } from '../../../lib/server/store-legal'

export const config = { api: { bodyParser: { sizeLimit: '2kb' } } }

const email = z.string().email().max(254)
const login = z.discriminatedUnion('action', [
  z.object({ action: z.literal('send'), email }).strict(),
  z.object({ action: z.literal('verify'), email, otp_code: z.string().regex(/^[0-9]{4}$/) }).strict(),
])

export default withStore(async (req, res, store) => {
  if (legalMode() !== 'required' || !store.hostname) return res.status(404).end()
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).end()
  }
  if (req.headers['x-requested-with'] !== 'storefront') return res.status(403).end()
  const parsed = login.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'order_login_invalid' })

  const { action, ...body } = parsed.data
  const sendCode = action === 'send'
  try {
    const base = store.coreBase('http://localhost:8080/api/v1/')
    const url = new URL(sendCode ? '/internal/v1/storefront/login-code' : '/internal/v1/storefront/login', base)
    const upstream = await store.fetchCore(url.toString(), {
      method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json', 'accept-language': 'ru' },
      cache: 'no-store', redirect: 'error', body: JSON.stringify(body), signal: AbortSignal.timeout(5_000),
    })
    if (sendCode && upstream.status === 202) return res.status(202).json({ status: 'accepted' })
    if (!sendCode && upstream.status === 401) return res.status(401).json({ error: 'order_login_rejected' })
    if (!sendCode && upstream.status === 200) {
      const revision = establishBuyerSession(res, await upstream.json())
      if (revision) return res.status(200).json({ session: { email: body.email, revision } })
    }
  } catch {
    // Surface only a fixed response for upstream failures.
  }
  return res.status(502).json({ error: 'order_login_unavailable' })
})
