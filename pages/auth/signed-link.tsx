import type { GetServerSideProps } from 'next'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import { setSession } from '../../lib/session'
import { loginWithOtp } from '../../lib/otp'
import { localReturnPath } from '../../lib/buyer-session'
import { useStorePolicies } from '../../components/SaleTerms'

export default function SignedLinkPage() {
  const router = useRouter()
  const { optionalFeaturesAllowed, pending } = useStorePolicies()
  const [message, setMessage] = useState('Подтверждаем ссылку…')
  const attempt = useRef<{ email: string | null; code: string | null; next: string | null } | undefined>(undefined)
  const started = useRef(false)

  useEffect(() => {
    const params = new URLSearchParams(location.search)
    attempt.current = {
      email: params.get('email'), code: params.get('token') || params.get('otp'),
      next: localReturnPath(params.get('redirect')),
    }
    history.replaceState(history.state, '', location.pathname)
  }, [])

  useEffect(() => {
    if (!optionalFeaturesAllowed || started.current || !attempt.current) return
    const { email, code, next } = attempt.current
    started.current = true
    attempt.current = undefined
    if (!email || !code) { setMessage('Некорректная ссылка'); return }
    void loginWithOtp(email, code).then(session => {
      setSession(session)
      return router.replace(next ?? '/account')
    }).catch(() => setMessage('Не удалось подтвердить ссылку. Войдите по новому коду.'))
  }, [optionalFeaturesAllowed, router])

  return <div style={{ maxWidth: 720, margin: '0 auto', padding: 16 }}>
    <h1>Подтверждение входа</h1>
    {!pending && !optionalFeaturesAllowed
      ? <p>Откройте <a href="/account">страницу входа</a>, чтобы продолжить.</p>
      : <p role="status">{message}</p>}
  </div>
}

export const getServerSideProps: GetServerSideProps = async ({ res }) => {
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  return { props: {} }
}
