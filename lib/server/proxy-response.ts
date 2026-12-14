import type { NextApiResponse } from 'next'

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function safeCode(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-z][a-z0-9_.-]{0,79}$/i.test(value) ? value : undefined
}

function validationIssues(value: unknown) {
  if (!Array.isArray(value)) return undefined
  return value.slice(0, 50).map(issue => {
    const { loc, type } = asRecord(issue)
    const path: (string | number)[] = []
    if (Array.isArray(loc)) {
      // The final segment for unknown object fields is supplied by the caller.
      const end = type === 'extra_forbidden' ? -1 : loc.length
      for (const segment of loc.slice(0, end).slice(0, 16)) {
        if (typeof segment === 'number' && Number.isSafeInteger(segment) && segment >= 0) path.push(segment)
        else if (safeCode(segment)) path.push(segment)
        else break
      }
    }
    return { type: safeCode(type) ?? 'validation_error', loc: path, msg: 'Request validation failed' }
  })
}

function validationResponse(value: unknown) {
  const data = asRecord(value)
  const error = asRecord(data.error)
  const detail = asRecord(data.detail)
  const issues = validationIssues(data.detail) ?? validationIssues(asRecord(error.details).errors)
  const code = safeCode(error.code) ?? safeCode(detail.code) ?? safeCode(data.error) ?? 'validation_error'
  if (issues) return { detail: issues, error: { code, message: 'Request validation failed', details: { errors: issues } } }
  if (safeCode(detail.code)) return { detail: { code }, error: { code } }
  if (safeCode(data.error)) return { error: code }
  return { error: { code } }
}

export function sendProxyResponse(res: NextApiResponse, status: number, text: string) {
  if (status >= 500) return res.status(status).json({ error: `http_${status}` })

  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    if (status >= 400) return res.status(status).json({ error: `http_${status}` })
    return res.status(status).send(text)
  }
  return res.status(status).json(status === 422 ? validationResponse(data) : data)
}
