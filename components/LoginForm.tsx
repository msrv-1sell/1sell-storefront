import React, { useState, useEffect, useMemo } from 'react'
import { useToast } from '../lib/toast'
import { setSession, Session } from '../lib/session'
import { loginWithOtp } from '../lib/otp'
import { useAuthConfig } from '../lib/hooks/useAuthConfig'
import { updateOAuthConfig } from '../lib/oauth_utils'
import { PrivacyPolicyLink, useStorePolicies } from './SaleTerms'

interface LoginFormProps {
  onLogin: (session: Session) => void
  onClose?: () => void
  orderHistoryOnly?: boolean
}

type LoginMethod = 'password' | 'otp' | 'google' | 'vk'

const LoginForm: React.FC<LoginFormProps> = ({ onLogin, onClose, orderHistoryOnly = false }) => {
  const { privacy } = useStorePolicies()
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
      show({ type: 'error', text: 'Введите корректный email' })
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
        show({ type: 'success', text: orderHistoryOnly
          ? 'Если для этого аккаунта доступен вход, код придёт на почту.'
          : 'OTP код отправлен на email' })
      } else {
        show({ type: 'error', text: orderHistoryOnly ? 'Не удалось запросить код для входа' : data.error || 'Ошибка отправки OTP' })
      }
    } catch (error) {
      show({ type: 'error', text: 'Ошибка сети' })
    } finally {
      setLoading(false)
    }
  }

  const verifyOTP = async () => {
    if (!otp || otp.length !== 4) {
      show({ type: 'error', text: 'Введите 4-значный код' })
      return
    }

    setLoading(true)
    try {
      const session = await loginWithOtp(email, otp, orderHistoryOnly)
      setSession(session)
      onLogin(session)
      show({ type: 'success', text: 'Вход выполнен успешно' })
      onClose?.()
    } catch (error) {
      show({ type: 'error', text: error instanceof Error ? error.message : 'Не удалось войти по коду' })
    } finally {
      setLoading(false)
    }
  }


  const handlePasswordLogin = async () => {
    if (!emailValid) {
      show({ type: 'error', text: 'Введите корректный email' })
      return
    }

    if (!password) {
      show({ type: 'error', text: 'Введите пароль' })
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
          show({ type: 'error', text: 'Core API не вернул access_token' })
          return
        }

        const session: Session = {
          email,
          token: (data as any).access_token,
        }
        setSession(session)
        onLogin(session)
        show({ type: 'success', text: 'Вход выполнен успешно' })

        onClose?.()
      } else {
        show({ type: 'error', text: data.error || 'Ошибка входа' })
      }
    } catch (error) {
      show({ type: 'error', text: 'Ошибка сети' })
    } finally {
      setLoading(false)
    }
  }

  const handlePasswordRegister = async () => {
    if (!emailValid) {
      show({ type: 'error', text: 'Введите корректный email' })
      return
    }

    if (!password) {
      show({ type: 'error', text: 'Введите пароль' })
      return
    }

    if (password.length < 8) {
      show({ type: 'error', text: 'Пароль должен содержать минимум 8 символов' })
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
          show({ type: 'info', text: data.message || 'На почту отправлен код подтверждения. Введите его, чтобы завершить регистрацию.' })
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
          show({ type: 'error', text: 'Core API не вернул access_token' })
          return
        }

        const session: Session = { 
          email, 
          token: (data as any).access_token 
        }
        setSession(session)
        onLogin(session)
        show({ type: 'success', text: 'Регистрация выполнена успешно' })
        onClose?.()
      } else {
        show({ type: 'error', text: data.error || data.message || 'Ошибка регистрации' })
      }
    } catch (error) {
      show({ type: 'error', text: 'Ошибка сети' })
    } finally {
      setLoading(false)
    }
  }

  const handlePasswordResetRequest = async () => {
    if (!emailValid) {
      show({ type: 'error', text: 'Введите корректный email' })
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
        show({ type: 'info', text: data.message || 'Письмо с кодом отправлено на указанный email.' })
        setResetStep('confirm')
        setResetCode('')
        setNewPassword('')
      } else {
        show({ type: 'error', text: data.error || data.message || 'Не удалось отправить код' })
      }
    } catch (error) {
      show({ type: 'error', text: 'Ошибка сети' })
    } finally {
      setLoading(false)
    }
  }

  const handlePasswordResetConfirm = async () => {
    if (!resetCodeValid) {
      show({ type: 'error', text: 'Введите код из письма' })
      return
    }

    if (!newPasswordValid) {
      show({ type: 'error', text: 'Пароль должен содержать минимум 8 символов' })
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
          show({ type: 'error', text: data?.message || 'Не удалось сменить пароль' })
          return
        }

        const statusValue = data.status.toLowerCase()

        if (statusValue === 'ok') {
          show({ type: 'success', text: data.message || 'Пароль изменён. Войдите с новым паролем.' })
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
          show({ type: 'error', text: data.message || 'Неверный или уже использованный код подтверждения' })
          return
        }

        show({ type: 'error', text: data.message || 'Не удалось сменить пароль' })
      } else {
        show({ type: 'error', text: data.error || data.message || 'Не удалось сменить пароль' })
      }
    } catch (error) {
      show({ type: 'error', text: 'Ошибка сети' })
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
        {orderHistoryOnly ? 'Вход для просмотра заказов' : 'Вход в аккаунт'}
      </h2>
      {privacy && <p><PrivacyPolicyLink notice={privacy} /></p>}
      {orderHistoryOnly && <p>Укажите почту аккаунта, с которого оформляли заказ в этом магазине.</p>}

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
              Пароль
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
              Код
            </button>
          ) : null}
        </div>
      )}

      {/* Email ввод */}
      <div style={{ marginBottom: 16 }}>
        <label style={{ 
          display: 'block', 
          fontSize: 14, 
          fontWeight: 500, 
          marginBottom: 6,
          color: '#374151'
        }}>
          Email
        </label>
        <input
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
            Введите корректный email
          </div>
        )}
      </div>

      {/* Пароль ввод (только для метода password) */}
      {method === 'password' && (
        <div style={{ marginBottom: 16 }}>
          <label style={{ 
            display: 'block', 
            fontSize: 14, 
            fontWeight: 500, 
            marginBottom: 6,
            color: '#374151'
          }}>
            Пароль
          </label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Введите пароль"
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
            Забыли пароль?
          </button>
        )}
        </div>
      )}

      {/* OTP ввод */}
      {method === 'otp' && (!orderHistoryOnly || otpSent) && (
        <div style={{ marginBottom: 16 }}>
          <label style={{ 
            display: 'block', 
            fontSize: 14, 
            fontWeight: 500, 
            marginBottom: 6,
            color: '#374151'
          }}>
            Код подтверждения
          </label>
          <input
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
                  Введите email, мы отправим код для восстановления пароля.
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
                  {loading ? 'Отправка...' : 'Получить код'}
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
                  Отмена
                </button>
              </>
            ) : (
              <>
                <div style={{ fontSize: 13, color: '#374151' }}>
                  Введите код из письма и новый пароль.
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: 13, fontWeight: 500, marginBottom: 4 }}>
                    Код подтверждения
                  </label>
                  <input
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
                  <label style={{ display: 'block', fontSize: 13, fontWeight: 500, marginBottom: 4 }}>
                    Новый пароль
                  </label>
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Минимум 8 символов"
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
                    {loading ? 'Сохранение...' : 'Сменить пароль'}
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
                    Отмена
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
              {loading ? (isRegistering ? 'Регистрация...' : 'Вход...') : (isRegistering ? 'Зарегистрироваться' : 'Войти')}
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
              {isRegistering ? 'Вход' : 'Регистрация'}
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
                {loading ? 'Отправка...' : 'Отправить код'}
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
                {loading ? 'Проверка...' : 'Подтвердить'}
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
                Повторить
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
            Повторная отправка через {countdown}с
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
            Или войдите через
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
