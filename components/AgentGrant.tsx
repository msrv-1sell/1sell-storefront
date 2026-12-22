import { useState } from 'react'
import type { FormEvent } from 'react'
import { buyerFetch } from '../lib/buyer-session'

type Grant = {
  id?: string
  agent_token: string
  tenant_id: string
  expires_at: string
  mcpUrl: string
  limit?: { max_amount: string; currency: string }
}

export default function AgentGrant({ revision }: { revision: string }) {
  const [grant, setGrant] = useState<Grant>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  async function issueGrant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const maxAmount = String(form.get('max_amount') || '').trim().replace(',', '.')
    const currency = String(form.get('currency') || '').trim().toUpperCase()
    if (maxAmount && (!/^\d{1,10}(\.\d{1,2})?$/.test(maxAmount) || !/^[A-Z]{3}$/.test(currency))) {
      setMessage('Укажите сумму с точностью до двух знаков и трёхбуквенный код валюты.')
      return
    }
    const limit = maxAmount ? { max_amount: maxAmount, currency } : undefined
    setBusy(true)
    setMessage('')
    try {
      const request: RequestInit = { method: 'POST' }
      if (limit) {
        request.headers = { 'content-type': 'application/json' }
        request.body = JSON.stringify(limit)
      }
      const response = await buyerFetch('/api/agent-checkout/grants', revision, request)
      if (response.status === 401) {
        setMessage('Сессия истекла. Войдите в кабинет снова.')
      } else if (response.ok) {
        setGrant({ ...await response.json(), limit, mcpUrl: new URL('/mcp', window.location.origin).href })
      } else {
        setMessage('Не удалось получить токен агента.')
      }
    } catch {
      setMessage('Не удалось получить токен агента.')
    } finally {
      setBusy(false)
    }
  }

  async function revokeGrant() {
    if (!grant?.id) return
    setBusy(true)
    setMessage('')
    try {
      const path = `/api/agent-checkout/grants/${encodeURIComponent(grant.id)}/revoke`
      const response = await buyerFetch(path, revision, { method: 'POST' })
      if (response.status === 204) {
        setGrant(undefined)
        setMessage('Поручение отозвано.')
      } else if (response.status === 401) {
        setMessage('Сессия истекла. Войдите в кабинет снова.')
      } else {
        setMessage('Не удалось отозвать поручение.')
      }
    } catch {
      setMessage('Не удалось отозвать поручение.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section>
      <h2>Подключение агента</h2>
      <p>Передайте токен своему агенту. Он действует до 15 минут. Каждую покупку нужно подтвердить отдельно.</p>
      <form onSubmit={issueGrant}>
        <label>Лимит на заказ <input name="max_amount" inputMode="decimal" placeholder="Без лимита" /></label>{' '}
        <label>Валюта <input name="currency" defaultValue="RUB" maxLength={3} /></label>{' '}
        <button type="submit" disabled={busy}>Получить токен агента</button>
      </form>
      {message && <p role="status">{message}</p>}
      {grant && (
        <div>
          <p>Магазин {grant.tenant_id}. Токен действует до {new Date(grant.expires_at).toLocaleString('ru-RU')}.</p>
          {grant.limit && <p>Лимит на заказ {grant.limit.max_amount} {grant.limit.currency}.</p>}
          <label>Адрес MCP <input readOnly value={grant.mcpUrl} onFocus={event => event.currentTarget.select()} /></label>
          <label>Токен агента <input readOnly value={grant.agent_token} onFocus={event => event.currentTarget.select()} /></label>
          {grant.id && <button type="button" onClick={revokeGrant} disabled={busy}>Отозвать поручение</button>}
        </div>
      )}
    </section>
  )
}
