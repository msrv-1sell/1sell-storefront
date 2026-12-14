import { sendProxyResponse } from '../../../../lib/server/proxy-response'
import { withStore, type StoreApi } from '../../../../lib/server/store-api'
import type { NextApiRequest, NextApiResponse } from 'next'

const resolveCoreUrl = (store: StoreApi, path: string) => {
  const base = store.coreBase('http://localhost:8080/api/v1').replace(/\/$/, '')
  return `${base}${path.startsWith('/') ? path : `/${path}`}`
}

const buildHeaders = (req: NextApiRequest): Headers => {
  const headers = new Headers({
    accept: 'application/json',
    'user-agent': '1sell-storefront/1.0',
  })

  const authHeader = req.headers.authorization
  if (authHeader) {
    headers.set('authorization', Array.isArray(authHeader) ? authHeader[0] : authHeader)
  }

  return headers
}

const mergeHeaders = (base: Headers, extra?: HeadersInit): Headers => {
  const headers = new Headers(base)
  if (extra) {
    const extraHeaders = extra instanceof Headers ? extra : new Headers(extra)
    extraHeaders.forEach((value, key) => {
      headers.set(key, value)
    })
  }
  return headers
}

const forward = async (
  req: NextApiRequest,
  res: NextApiResponse,
  store: StoreApi,
  path: string,
  init: RequestInit = {}
) => {
  try {
    const headers = mergeHeaders(buildHeaders(req), init.headers)
    const response = await store.fetchCore(resolveCoreUrl(store, path), {
      ...init,
      headers,
    })

    const text = await response.text()
    if (response.status >= 400) return sendProxyResponse(res, response.status, text)
    res.status(response.status)
    const contentType = response.headers.get('content-type') || 'application/json'
    res.setHeader('content-type', contentType)
    res.send(text)
  } catch {
    console.error('account.addresses.upstream_failed')
    res.status(502).json({ error: 'Core API unavailable' })
  }
}

export default withStore(async (req, res, store) => {
  if (req.method === 'GET') {
    return forward(req, res, store, '/account/addresses', {
      method: 'GET',
    })
  }

  if (req.method === 'POST') {
    return forward(req, res, store, '/account/addresses', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(req.body ?? {}),
    })
  }

  res.setHeader('Allow', 'GET,POST')
  return res.status(405).json({ error: 'Method Not Allowed' })
})
