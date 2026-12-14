import type { NextApiResponse } from 'next'

export function sendProxyResponse(res: NextApiResponse, status: number, text: string) {
  if (status >= 500) return res.status(status).json({ error: `http_${status}` })

  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    if (status >= 400) return res.status(status).json({ error: `http_${status}` })
    return res.status(status).send(text)
  }
  return res.status(status).json(data)
}
