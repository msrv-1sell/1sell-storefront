import { sendProxyResponse } from './proxy-response'
import type { StoreApi } from './store-api'
import type { NextApiRequest, NextApiResponse } from 'next'

export function buyerBearer(req: NextApiRequest) {
  const values = req.headersDistinct?.authorization ?? [req.headers.authorization]
  if (values.length !== 1 || typeof values[0] !== 'string') return undefined
  const credential = /^Bearer ([^\s,]{1,512})$/i.exec(values[0])?.[1]
  return credential && `Bearer ${credential}`
}

export function buyerCoreRequest(
  req: NextApiRequest, store: StoreApi, path: string, method: 'GET' | 'POST',
  query?: URLSearchParams, requestBody?: unknown,
) {
  const base = store.coreBase('http://localhost:8080/api/v1')
  const headers = new Headers({ accept: 'application/json' })
  if (!query?.has('token') && req.headers.authorization) {
    headers.set('authorization', req.headers.authorization)
  }
  if (!store.hostname && process.env.CORE_TENANT_ID) headers.set('x-tenant-id', process.env.CORE_TENANT_ID)
  const url = new URL(path, base.endsWith('/') ? base : base + '/')
  if (query) url.search = query.toString()
  const body = requestBody === undefined ? undefined : JSON.stringify(requestBody)
  if (body !== undefined) headers.set('content-type', 'application/json')
  return store.fetchCore(url.toString(), { method, headers, cache: 'no-store', redirect: 'error', body })
}

export async function forwardBuyerRequest(
  req: NextApiRequest,
  res: NextApiResponse,
  store: StoreApi,
  path: string,
  method: 'GET' | 'POST',
  query?: URLSearchParams,
  requestBody?: unknown,
  options?: { saleTermsVersion: true; onMissingSaleTermsVersion?: (output: string) => Promise<void> },
) {
  res.setHeader('Cache-Control', 'private, no-store')
  if (req.method !== method) {
    res.setHeader('Allow', method)
    return res.status(405).json({ error: 'Method Not Allowed' })
  }

  try {
    const upstream = await buyerCoreRequest(req, store, path, method, query, requestBody)
    if (upstream.status === 204) return res.status(204).end()
    const output = await upstream.text()
    if (upstream.status >= 400) return sendProxyResponse(res, upstream.status, output)
    if (upstream.ok && options?.saleTermsVersion) {
      const acceptedVersion = upstream.headers.get('X-Sale-Terms-Version')
      if (acceptedVersion) res.setHeader('X-Sale-Terms-Version', acceptedVersion)
      else await options.onMissingSaleTermsVersion?.(output)
    }
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json')
    return res.status(upstream.status).send(output)
  } catch {
    return res.status(502).json({ error: 'Core API unavailable' })
  }
}
