import type { GetServerSideProps } from 'next'
import { useState } from 'react'
import { setSession } from '../lib/session'
import { PrivacyPolicyLink, useStorePolicies } from '../components/SaleTerms'
import type { StorePolicyProps } from '../lib/sale-terms'
import { resolveStoreWithCore } from '../lib/server/store-domain'
import { storePolicyProps } from '../lib/server/store-legal'

type Props = StorePolicyProps & { id: string | null; email?: string | null }

export default function OrderPlaced({ id, email }: Props) {
  const { legal, pending, privacy } = useStorePolicies()
  const mayCollect = !pending && legal?.collectionAllowed !== false
  const [otpEmail, setOtpEmail] = useState(email || '')
  const [otp, setOtp] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const [loading, setLoading] = useState(false)

  async function sendCode() {
    if (!mayCollect) return
    setErr(null); setMsg(null); setLoading(true)
    try {
      const res = await fetch('/api/auth/otp/send', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({ email: otpEmail }) })
      const j = await res.json().catch(()=>({}))
      if (!res.ok) throw new Error(j?.error || 'Не удалось отправить код')
      setSent(true); setMsg('Код отправлен на почту')
    } catch (e: any) {
      setErr(String(e?.message || e))
    } finally { setLoading(false) }
  }

  async function verifyCode() {
    if (!mayCollect) return
    setErr(null); setMsg(null); setLoading(true)
    try {
      const res = await fetch('/api/auth/otp/verify', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({ email: otpEmail, otp }) })
      const j = await res.json().catch(()=>({}))
      if (!res.ok) throw new Error(j?.error || 'Неверный код')
      setSession({ email: otpEmail, token: j?.token })
      setMsg('Вход выполнен')
    } catch (e: any) {
      setErr(String(e?.message || e))
    } finally { setLoading(false) }
  }
  return (
    <div style={{ maxWidth: 720, margin: '0 auto', padding: 16 }}>
      <h1>Заказ оформлен</h1>
      {id ? (
        <>
          <p>Спасибо! Ваш заказ <strong>{id}</strong> успешно создан.</p>
          {email && <p>Подтверждение отправлено на <strong>{email}</strong>.</p>}
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <a href="/account#tab=orders"><button>К моим заказам</button></a>
            <a href="/"><button>На главную</button></a>
          </div>
          {mayCollect && <div style={{ marginTop: 24, padding: 12, border: '1px solid #e5e7eb', borderRadius: 8 }}>
            <h3 style={{ marginTop: 0 }}>Войти для отслеживания заказа</h3>
            {legal && privacy && <p><PrivacyPolicyLink notice={privacy} /></p>}
            <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
              <input placeholder="Email" value={otpEmail} onChange={e=>setOtpEmail(e.target.value)} />
              <button onClick={sendCode} disabled={loading || !otpEmail}>Отправить код</button>
            </div>
            {sent && (
              <div style={{ marginTop:8, display:'flex', gap:8, flexWrap:'wrap' }}>
                <input placeholder="Код из письма" value={otp} onChange={e=>setOtp(e.target.value)} />
                <button onClick={verifyCode} disabled={loading || !otp}>Подтвердить</button>
              </div>
            )}
            {msg && <p style={{ color:'#2563eb' }}>{msg}</p>}
            {err && <p style={{ color:'#b00' }}>{err}</p>}
          </div>}
        </>
      ) : (
        <>
          <p>Не удалось определить номер заказа.</p>
          <a href="/"><button>На главную</button></a>
        </>
      )}
    </div>
  )
}

export const getServerSideProps: GetServerSideProps<Props> = async ({ query, req, res }) => {
  res.setHeader('Cache-Control', 'private, no-store')
  const store = await resolveStoreWithCore(req.headersDistinct?.host ?? req.headers.host)
  if (!store) return { notFound: true }
  const policy = storePolicyProps(store)
  const id = typeof query.id === 'string' ? query.id : null
  const email = !policy.legal && typeof query.email === 'string' ? query.email : null
  return { props: { id, email, ...policy } }
}


