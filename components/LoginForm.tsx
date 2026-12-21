import React, { useState, useEffect, useId, useMemo, useRef } from 'react'
import { useToast, type Toast } from '../lib/toast'
import { setSession, Session } from '../lib/session'
import { loginWithOtp, OtpLoginError } from '../lib/otp'
import { useI18n } from '../lib/i18n'
import { buyerLoginCopy } from './buyer-login-copy'
import { useAuthConfig } from '../lib/hooks/useAuthConfig'
import { updateOAuthConfig } from '../lib/oauth_utils'
import { PrivacyPolicyLink, useStorePolicies } from './SaleTerms'

interface LoginFormProps {
  onLogin: (session: Session) => void
  onClose?: () => void
  orderHistoryOnly?: boolean
}

type LoginNotice = Exclude<keyof typeof buyerLoginCopy.ru, 'resendIn'>

type LoginMethod = 'password' | 'otp' | 'google' | 'vk'

const LoginForm: React.FC<LoginFormProps> = ({ onLogin, onClose, orderHistoryOnly = false }) => {
  const { privacy } = useStorePolicies()
  const { lang } = useI18n()
  const labels = buyerLoginCopy[lang]
  const currentLanguage = useRef(lang)
  const fieldId = useId()
  useEffect(() => { currentLanguage.current = lang }, [lang])
  const [method, setMethod] = useState<LoginMethod>('otp')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [otp, setOtp] = useState('')
  const [loading, setLoading] = useState(false)
  const [otpSent, setOtpSent] = useState(false)
  const [countdown, setCountdown] = useState(0)
  const [isRegistering, setIsRegistering] = useState(false)
  const [showReset, setShowReset] = useState(false)
  const [resetStep, setResetStep] = useState<'request' | 'confirm'>('request')
  const [resetCode, setResetCode] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const { show } = useToast()
  function notify(type: Toast['type'], key: LoginNotice, ...serverText: unknown[]) {
    const language = currentLanguage.current
    const detail = language === 'ru' ? serverText.find(value => typeof value === 'string' && value.trim()) : undefined
    show({ type, text: typeof detail === 'string' ? detail : buyerLoginCopy[language][key] })
  }

  const { config: authConfig, isLoading: configLoading } = useAuthConfig(!orderHistoryOnly)

  const { otpEnabled, passwordEnabled } = useMemo(() => {
    const mode = authConfig?.auth_mode
    return {
      otpEnabled: mode === 'otp' || mode === 'both' || mode === 'otp+password',
      passwordEnabled: mode === 'password' || mode === 'both' || mode === 'otp+password',
    }
  }, [authConfig])

  // Обновляем конфигурацию OAuth при загрузке
  useEffect(() => {
    if (authConfig) {
      updateOAuthConfig(authConfig as unknown as { [key: string]: unknown; oauth_providers?: unknown })
    }
  }, [authConfig])

  useEffect(() => {
    if (method !== 'password') {
      setShowReset(false)
      setResetStep('request')
      setResetCode('')
      setNewPassword('')
    }
  }, [method])

  useEffect(() => {
    if (configLoading || !authConfig) return

    if (passwordEnabled && !otpEnabled && method !== 'password') {
      setMethod('password')
    } else if (otpEnabled && !passwordEnabled && method !== 'otp') {
      setMethod('otp')
    } else if (!otpEnabled && !passwordEnabled) {
      setMethod('otp')
    }
  }, [authConfig, configLoading, method, otpEnabled, passwordEnabled])

  const emailValid = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)
  const resetCodeValid = resetCode.trim().length > 0
  const newPasswordValid = newPassword.length >= 8

  // Обратный отсчет для повторной отправки OTP
  useEffect(() => {
    if (countdown > 0) {
      const timer = setTimeout(() => setCountdown(countdown - 1), 1000)
      return () => clearTimeout(timer)
    }
  }, [countdown])

  const sendOTP = async () => {
    if (!emailValid) {
      notify('error', 'validEmail')
      return
    }

    setLoading(true)
    try {
      const response = await fetch(orderHistoryOnly ? '/api/auth/order-login' : '/api/auth/otp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(orderHistoryOnly && { 'x-requested-with': 'storefront' }) },
        body: JSON.stringify(orderHistoryOnly ? { action: 'send', email } : { email }),
      })

      const data = await response.json()

      if (response.ok) {
        setOtpSent(true)
        setCountdown(60) // 60 секунд до повторной отправки
        notify('success', orderHistoryOnly ? 'historyCodeRequested' : 'otpSent')
      } else {
        if (orderHistoryOnly) notify('error', 'historyCodeRequestFailed')
        else notify('error', 'otpSendFailed', data.error)
      }
    } catch (error) {
      notify('error', 'networkError')
    } finally {
      setLoading(false)
    }
  }

  const verifyOTP = async () => {
    if (!otp || otp.length !== 4) {
      notify('error', 'enterFourDigitCode')
      return
    }

    setLoading(true)
    try {
      const session = await loginWithOtp(email, otp, orderHistoryOnly)
      setSession(session)
      onLogin(session)
      notify('success', 'signedIn')
      onClose?.()
    } catch (error) {
      notify('error', error instanceof OtpLoginError ? error.code : 'otpLoginFailed')
    } finally {
      setLoading(false)
    }
  }


  const handlePasswordLogin = async () => {
    if (!emailValid) {
      notify('error', 'validEmail')
      return
    }

    if (!password) {
      notify('error', 'enterPassword')
      return
    }

    setLoading(true)
    try {
      const response = await fetch('/api/auth/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          email, 
          password, 
          action: 'login' 
        })
      })

      const data = await response.json()

      if (response.ok) {
        if (!data || typeof data !== 'object' || typeof (data as any).access_token !== 'string') {
          notify('error', 'sessionUnavailable')
          return
        }

        const session: Session = {
          email,
          token: (data as any).access_token,
        }
        setSession(session)
        onLogin(session)
        notify('success', 'signedIn')

        onClose?.()
      } else {
        notify('error', 'loginFailed', data.error)
      }
    } catch (error) {
      notify('error', 'networkError')
    } finally {
      setLoading(false)
    }
  }

  const handlePasswordRegister = async () => {
    if (!emailValid) {
      notify('error', 'validEmail')
      return
    }

    if (!password) {
      notify('error', 'enterPassword')
      return
    }

    if (password.length < 8) {
      notify('error', 'passwordTooShort')
      return
    }

    setLoading(true)
    try {
      const response = await fetch('/api/auth/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          email, 
          password, 
          action: 'register' 
        })
      })

      const text = await response.text()
      let data: any = {}
      try {
        data = text ? JSON.parse(text) : {}
      } catch {
        data = { message: text }
      }

      if (response.ok) {
        if (response.status === 202) {
          notify('info', 'registrationCodeSent', data.message)
          if (otpEnabled) {
            setMethod('otp')
            setOtp('')
            setOtpSent(true)
            if (countdown === 0) {
              setCountdown(60)
            }
          }
          return
        }

        if (!data || typeof data !== 'object' || typeof (data as any).access_token !== 'string') {
          notify('error', 'sessionUnavailable')
          return
        }

        const session: Session = { 
          email, 
          token: (data as any).access_token 
        }
        setSession(session)
        onLogin(session)
        notify('success', 'registered')
        onClose?.()
      } else {
        notify('error', 'registrationFailed', data.error, data.message)
      }
    } catch (error) {
      notify('error', 'networkError')
    } finally {
      setLoading(false)
    }
  }

  const handlePasswordResetRequest = async () => {
    if (!emailValid) {
      notify('error', 'validEmail')
      return
    }

    setLoading(true)
    try {
      const response = await fetch('/api/auth/reset/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email })
      })

      const text = await response.text()
      let data: any = {}
      try {
        data = text ? JSON.parse(text) : {}
      } catch {
        data = { message: text }
      }

      if (response.ok) {
        notify('info', 'resetCodeSent', data.message)
        setResetStep('confirm')
        setResetCode('')
        setNewPassword('')
      } else {
        notify('error', 'resetCodeRequestFailed', data.error, data.message)
      }
    } catch (error) {
      notify('error', 'networkError')
    } finally {
      setLoading(false)
    }
  }

  const handlePasswordResetConfirm = async () => {
    if (!resetCodeValid) {
      notify('error', 'enterEmailCode')
      return
    }

    if (!newPasswordValid) {
      notify('error', 'passwordTooShort')
      return
    }

    setLoading(true)
    try {
      const response = await fetch('/api/auth/reset/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code: resetCode.trim(), new_password: newPassword })
      })

      const text = await response.text()
      let data: any = {}
      try {
        data = text ? JSON.parse(text) : {}
      } catch {
        data = { message: text }
      }

      if (response.ok) {
        if (typeof data.status !== 'string') {
          notify('error', 'resetFailed', data?.message)
          return
        }

        const statusValue = data.status.toLowerCase()

        if (statusValue === 'ok') {
          notify('success', 'resetSucceeded', data.message)
          setShowReset(false)
          setResetStep('request')
          setResetCode('')
          setNewPassword('')
          setPassword('')
          setIsRegistering(false)
          setMethod('password')
          return
        }

        if (statusValue === 'invalid') {
          notify('error', 'invalidResetCode', data.message)
          return
        }

        notify('error', 'resetFailed', data.message)
      } else {
        notify('error', 'resetFailed', data.error, data.message)
      }
    } catch (error) {
      notify('error', 'networkError')
    } finally {
      setLoading(false)
    }
  }

  const handleResetCancel = () => {
    setShowReset(false)
    setResetStep('request')
    setResetCode('')
    setNewPassword('')
  }

  const handleOAuthLogin = (provider: 'google' | 'vk') => {
    const returnUrl = window.location.origin + '/account'
    window.location.href = `/api/auth/${provider}/start?return=${encodeURIComponent(returnUrl)}`
  }

  return (
    <div style={{ 
      backgroundColor: 'white', 
      padding: 24, 
      borderRadius: 12, 
      boxShadow: '0 10px 25px rgba(0,0,0,0.1)',
      maxWidth: 400,
      width: '100%'
    }}>
      <h2 style={{ 
        fontSize: 24, 
        fontWeight: 600, 
        marginBottom: 24, 
        textAlign: 'center',
        color: '#111827'
      }}>
        {orderHistoryOnly ? labels.orderHistoryTitle : labels.title}
      </h2>
      {privacy && <p><PrivacyPolicyLink notice={privacy} lang={lang} /></p>}
      {orderHistoryOnly && <p>{labels.orderHistoryHelp}</p>}

      {/* Выбор метода входа */}
      {!orderHistoryOnly && !configLoading && (
        <div style={{ 
          display: 'flex', 
          gap: 4, 
          marginBottom: 24,
          backgroundColor: '#f3f4f6',
          padding: 4,
          borderRadius: 8
        }}>
          {passwordEnabled ? (
            <button
              onClick={() => setMethod('password')}
              style={{
                flex: 1,
                padding: '8px 12px',
                border: 'none',
                borderRadius: 6,
                background: method === 'password' ? 'white' : 'transparent',
                color: method === 'password' ? '#111827' : '#6b7280',
                fontSize: 14,
                fontWeight: method === 'password' ? 500 : 400,
                cursor: 'pointer',
                boxShadow: method === 'password' ? '0 1px 2px rgba(0,0,0,0.05)' : 'none'
              }}
            >
              {labels.password}
            </button>
          ) : null}
          {otpEnabled ? (
            <button
              onClick={() => setMethod('otp')}
              style={{
                flex: 1,
                padding: '8px 12px',
                border: 'none',
                borderRadius: 6,
                background: method === 'otp' ? 'white' : 'transparent',
                color: method === 'otp' ? '#111827' : '#6b7280',
                fontSize: 14,
                fontWeight: method === 'otp' ? 500 : 400,
                cursor: 'pointer',
                boxShadow: method === 'otp' ? '0 1px 2px rgba(0,0,0,0.05)' : 'none'
              }}
            >
              {labels.code}
            </button>
          ) : null}
        </div>
      )}

      {/* Email ввод */}
      <div style={{ marginBottom: 16 }}>
        <label htmlFor={`${fieldId}-email`} style={{
          display: 'block', 
          fontSize: 14, 
          fontWeight: 500, 
          marginBottom: 6,
          color: '#374151'
        }}>
          Email
        </label>
        <input id={`${fieldId}-email`}
          type="email"
          value={email}
          readOnly={orderHistoryOnly && otpSent}
          onChange={(e) => setEmail(e.target.value)}
          onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
          placeholder="example@email.com"
          style={{
            width: '100%',
            padding: '12px 16px',
            border: `1px solid ${email && !emailValid ? '#dc2626' : '#d1d5db'}`,
            borderRadius: 8,
            fontSize: 16,
            outline: 'none',
            transition: 'border-color 0.2s',
            boxSizing: 'border-box'
          }}
          onFocus={(e) => e.target.style.borderColor = '#2563eb'}
          onBlur={(e) => e.target.style.borderColor = email && !emailValid ? '#dc2626' : '#d1d5db'}
        />
        {email && !emailValid && (
          <div style={{ color: '#dc2626', fontSize: 12, marginTop: 4 }}>
            {labels.validEmail}
          </div>
        )}
      </div>

      {/* Пароль ввод (только для метода password) */}
      {method === 'password' && (
        <div style={{ marginBottom: 16 }}>
          <label htmlFor={`${fieldId}-password`} style={{
            display: 'block', 
            fontSize: 14, 
            fontWeight: 500, 
            marginBottom: 6,
            color: '#374151'
          }}>
            {labels.password}
          </label>
          <input id={`${fieldId}-password`}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={labels.enterPassword}
            style={{
              width: '100%',
              padding: '12px 16px',
              border: '1px solid #d1d5db',
              borderRadius: 8,
              fontSize: 16,
              outline: 'none',
              transition: 'border-color 0.2s',
              boxSizing: 'border-box'
            }}
            onFocus={(e) => e.target.style.borderColor = '#2563eb'}
            onBlur={(e) => e.target.style.borderColor = '#d1d5db'}
            disabled={loading}
          />
        {!showReset && (
          <button
            type="button"
            onClick={() => {
              setShowReset(true)
              setResetStep('request')
              setResetCode('')
              setNewPassword('')
              setIsRegistering(false)
            }}
            style={{
              marginTop: 8,
              background: 'none',
              border: 'none',
              color: '#2563eb',
              cursor: 'pointer',
              fontSize: 13,
              textDecoration: 'underline',
              padding: 0,
            }}
          >
            {labels.forgotPassword}
          </button>
        )}
        </div>
      )}

      {/* OTP ввод */}
      {method === 'otp' && (!orderHistoryOnly || otpSent) && (
        <div style={{ marginBottom: 16 }}>
          <label htmlFor={`${fieldId}-otp`} style={{
            display: 'block', 
            fontSize: 14, 
            fontWeight: 500, 
            marginBottom: 6,
            color: '#374151'
          }}>
            {labels.confirmationCode}
          </label>
          <input id={`${fieldId}-otp`}
            type="text"
            value={otp}
            onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 4))}
            onInput={(e) => setOtp((e.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 4))}
            placeholder="0000"
            style={{
              width: '100%',
              padding: '12px 16px',
              border: '1px solid #d1d5db',
              borderRadius: 8,
              fontSize: 16,
              textAlign: 'center',
              letterSpacing: '0.2em',
              outline: 'none',
              transition: 'border-color 0.2s',
              boxSizing: 'border-box'
            }}
            onFocus={(e) => e.target.style.borderColor = '#2563eb'}
            onBlur={(e) => e.target.style.borderColor = '#d1d5db'}
          />
        </div>
      )}

      {/* Кнопки действий / восстановление */}
      <div style={{ marginBottom: 16 }}>
        {method === 'password' && showReset ? (
          <div style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            backgroundColor: '#f3f4f6',
            padding: '12px 16px',
            borderRadius: 8,
          }}>
            {resetStep === 'request' ? (
              <>
                <div style={{ fontSize: 13, color: '#374151' }}>
                  {labels.resetRequestHelp}
                </div>
                <button
                  onClick={handlePasswordResetRequest}
                  disabled={!emailValid || loading}
                  style={{
                    padding: '10px 14px',
                    backgroundColor: emailValid ? '#2563eb' : '#9ca3af',
                    color: '#fff',
                    border: 'none',
                    borderRadius: 8,
                    fontSize: 15,
                    fontWeight: 500,
                    cursor: emailValid ? 'pointer' : 'not-allowed'
                  }}
                >
                  {loading ? labels.sending : labels.getCode}
                </button>
                <button
                  onClick={handleResetCancel}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#6b7280',
                    cursor: 'pointer',
                    fontSize: 13,
                    textDecoration: 'underline',
                  }}
                  disabled={loading}
                >
                  {labels.cancel}
                </button>
              </>
            ) : (
              <>
                <div style={{ fontSize: 13, color: '#374151' }}>
                  {labels.resetConfirmHelp}
                </div>
                <div>
                  <label htmlFor={`${fieldId}-resetCode`} style={{ display: 'block', fontSize: 13, fontWeight: 500, marginBottom: 4 }}>
                    {labels.confirmationCode}
                  </label>
                  <input id={`${fieldId}-resetCode`}
                    value={resetCode}
                    onChange={(e) => setResetCode(e.target.value)}
                    placeholder="0000"
                    style={{
                      width: '100%',
                      padding: '10px 14px',
                      border: '1px solid #d1d5db',
                      borderRadius: 8,
                      fontSize: 15,
                      boxSizing: 'border-box',
                    }}
                    disabled={loading}
                  />
                </div>
                <div>
                  <label htmlFor={`${fieldId}-newPassword`} style={{ display: 'block', fontSize: 13, fontWeight: 500, marginBottom: 4 }}>
                    {labels.newPassword}
                  </label>
                  <input id={`${fieldId}-newPassword`}
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder={labels.minPassword}
                    style={{
                      width: '100%',
                      padding: '10px 14px',
                      border: '1px solid #d1d5db',
                      borderRadius: 8,
                      fontSize: 15,
                      boxSizing: 'border-box',
                    }}
                    disabled={loading}
                  />
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    onClick={handlePasswordResetConfirm}
                    disabled={loading || !resetCodeValid || !newPasswordValid}
                    style={{
                      flex: 1,
                      padding: '10px 14px',
                      backgroundColor: (!resetCodeValid || !newPasswordValid) ? '#9ca3af' : '#2563eb',
                      color: '#fff',
                      border: 'none',
                      borderRadius: 8,
                      fontSize: 15,
                      fontWeight: 500,
                      cursor: (!resetCodeValid || !newPasswordValid) ? 'not-allowed' : 'pointer'
                    }}
                  >
                    {loading ? labels.saving : labels.resetPassword}
                  </button>
                  <button
                    onClick={handleResetCancel}
                    style={{
                      padding: '10px 14px',
                      backgroundColor: '#fff',
                      color: '#374151',
                      border: '1px solid #d1d5db',
                      borderRadius: 8,
                      fontSize: 15,
                      fontWeight: 500,
                      cursor: 'pointer'
                    }}
                    disabled={loading}
                  >
                    {labels.cancel}
                  </button>
                </div>
              </>
            )}
          </div>
        ) : method === 'password' ? (
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              onClick={isRegistering ? handlePasswordRegister : handlePasswordLogin}
              disabled={!emailValid || !password || loading}
              style={{
                flex: 1,
                padding: '12px 16px',
                backgroundColor: (emailValid && password) ? '#2563eb' : '#9ca3af',
                color: 'white',
                border: 'none',
                borderRadius: 8,
                fontSize: 16,
                fontWeight: 500,
                cursor: (emailValid && password) ? 'pointer' : 'not-allowed',
                transition: 'background-color 0.2s'
              }}
            >
              {loading ? (isRegistering ? labels.registering : labels.signingIn) : (isRegistering ? labels.register : labels.signIn)}
            </button>
            <button
              onClick={() => setIsRegistering(!isRegistering)}
              style={{
                padding: '12px 16px',
                backgroundColor: 'transparent',
                color: '#2563eb',
                border: '1px solid #2563eb',
                borderRadius: 8,
                fontSize: 16,
                fontWeight: 500,
                cursor: 'pointer',
                transition: 'all 0.2s'
              }}
            >
              {isRegistering ? labels.loginTab : labels.registerTab}
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 8 }}>
            {!otpSent ? (
              <button
                onClick={sendOTP}
                disabled={!emailValid || loading}
                style={{
                  flex: 1,
                  padding: '12px 16px',
                  backgroundColor: emailValid ? '#059669' : '#9ca3af',
                  color: 'white',
                  border: 'none',
                  borderRadius: 8,
                  fontSize: 16,
                  fontWeight: 500,
                  cursor: emailValid ? 'pointer' : 'not-allowed'
                }}
              >
                {loading ? labels.sending : labels.sendCode}
              </button>
            ) : (
              <button
                onClick={verifyOTP}
                disabled={otp.length !== 4 || loading}
                style={{
                  flex: 1,
                  padding: '12px 16px',
                  backgroundColor: otp.length === 4 ? '#2563eb' : '#9ca3af',
                  color: 'white',
                  border: 'none',
                  borderRadius: 8,
                  fontSize: 16,
                  fontWeight: 500,
                  cursor: otp.length === 4 ? 'pointer' : 'not-allowed'
                }}
              >
                {loading ? labels.verifying : labels.confirm}
              </button>
            )}
            
            {otpSent && countdown === 0 && (
              <button
                onClick={sendOTP}
                disabled={loading}
                style={{
                  padding: '12px 16px',
                  backgroundColor: 'white',
                  color: '#2563eb',
                  border: '1px solid #2563eb',
                  borderRadius: 8,
                  fontSize: 14,
                  fontWeight: 500,
                  cursor: 'pointer'
                }}
              >
                {labels.resend}
              </button>
            )}
          </div>
        )}

        {otpSent && countdown > 0 && method === 'otp' && (
          <div style={{ 
            textAlign: 'center', 
            fontSize: 12, 
            color: '#6b7280',
            marginTop: 8
          }}>
            {labels.resendIn(countdown)}
          </div>
        )}
      </div>

      {/* OAuth кнопки */}
      {!orderHistoryOnly && !configLoading && authConfig && authConfig.oauth_providers && authConfig.oauth_providers.length > 0 && (
        <div style={{ 
          borderTop: '1px solid #e5e7eb', 
          paddingTop: 16,
          marginTop: 16
        }}>
          <div style={{ 
            textAlign: 'center', 
            fontSize: 14, 
            color: '#6b7280',
            marginBottom: 12
          }}>
            {labels.signInWith}
          </div>
          
          <div style={{ display: 'flex', gap: 8 }}>
            {authConfig?.oauth_providers?.includes('google') && (
              <button
                onClick={() => handleOAuthLogin('google')}
                style={{
                  flex: 1,
                  padding: '12px 16px',
                  backgroundColor: '#4285f4',
                  color: 'white',
                  border: 'none',
                  borderRadius: 8,
                  fontSize: 14,
                  fontWeight: 500,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8
                }}
              >
                <span>🔍</span>
                Google
              </button>
            )}
            {authConfig?.oauth_providers?.includes('vk') && (
              <button
                onClick={() => handleOAuthLogin('vk')}
                style={{
                  flex: 1,
                  padding: '12px 16px',
                  backgroundColor: '#0077ff',
                  color: 'white',
                  border: 'none',
                  borderRadius: 8,
                  fontSize: 14,
                  fontWeight: 500,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8
                }}
              >
                <span>VK</span>
                VK
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export default LoginForm
