import { sendProxyResponse } from '../../../lib/server/proxy-response'
import type { NextApiRequest, NextApiResponse } from 'next'

// Proxy to Core API: GET /payments/status?id=... and POST /payments/status
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  try {
    const base = process.env.CORE_API_BASE_URL || process.env.NEXT_PUBLIC_CORE_API_BASE_URL || 'http://localhost:8080/'
    const coreBase = base.endsWith('/') ? base : base + '/'
    if (req.method === 'GET') {
      const id = typeof req.query.id === 'string' ? req.query.id : ''
      const url = new URL('payments/status', coreBase)
      if (id) url.searchParams.set('id', id)
      const upstream = await fetch(url.toString(), { headers: { accept: 'application/json' } })
      const text = await upstream.text()
      if (upstream.status >= 400) return sendProxyResponse(res, upstream.status, text)
      res.status(upstream.status)
      res.setHeader('content-type', upstream.headers.get('content-type') || 'application/json')
      return res.send(text)
    }
    if (req.method === 'POST') {
      const url = new URL('payments/status', coreBase)
      const upstream = await fetch(url.toString(), { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(req.body || {}) })
      const text = await upstream.text()
      if (upstream.status >= 400) return sendProxyResponse(res, upstream.status, text)
      res.status(upstream.status)
      res.setHeader('content-type', upstream.headers.get('content-type') || 'application/json')
      return res.send(text)
    }
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).json({ error: 'Method Not Allowed' })
  } catch {
    console.error('payments.status.upstream_failed');
    return res.status(502).json({ error: 'upstream_failed' })
  }
}


