import React, { useId, useRef, useState } from 'react'
import { Session, setSession } from '../lib/session'
import { useToast } from '../lib/toast'
import { PrivacyPolicyLink, useStorePolicies } from './SaleTerms'

interface UserProfileProps {
  session: Session
  onLogout: () => void
}

const UserProfile: React.FC<UserProfileProps> = ({ session, onLogout }) => {
  const { legal, privacy } = useStorePolicies()
  const [showProfile, setShowProfile] = useState(false)
  const profileButton = useRef<HTMLButtonElement>(null)
  const profilePanelId = useId()
  const [isEditing, setIsEditing] = useState(false)
  const [profileData, setProfileData] = useState({
    name: '',
    phone: '',
    preferences: {
      newsletter: false,
      notifications: true
    }
  })
  const { show } = useToast()

  if (!session) return null

  const handleSaveProfile = async () => {
    try {
      // В реальном приложении здесь был бы API вызов
      await new Promise(resolve => setTimeout(resolve, 1000))
      
      show({ type: 'success', text: 'Профиль обновлен' })
      setIsEditing(false)
    } catch (error) {
      show({ type: 'error', text: 'Ошибка сохранения профиля' })
    }
  }

  const handleLogout = () => {
    if (confirm('Вы уверены, что хотите выйти?')) {
      // Очищаем сессию
      setSession(null)
      if (typeof window !== 'undefined') {
        localStorage.removeItem('sf_cart')
        localStorage.removeItem('sf_favorites')
      }
      
      // Вызываем callback
      onLogout()
      
      // Редиректим на главную
      window.location.href = '/'
    }
  }

  return (
    <div style={{ position: 'relative', minWidth: 0, maxWidth: '16rem' }} onKeyDown={event => {
      if (event.key === 'Escape' && showProfile && !isEditing) {
        event.preventDefault()
        setShowProfile(false)
        profileButton.current?.focus()
      }
    }}>
      {/* Кнопка профиля */}
      <button
        type="button"
        className="storefront-profile-toggle"
        ref={profileButton}
        aria-expanded={showProfile}
        aria-controls={showProfile ? profilePanelId : undefined}
        onClick={() => setShowProfile(open => !open)}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'flex-start',
          width: '100%',
          backgroundColor: 'white',
          border: '1px solid #d1d5db',
          borderRadius: 8,
          cursor: 'pointer',
          fontSize: 14,
          color: '#374151',
          transition: 'all 0.2s'
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.borderColor = '#2563eb'
          e.currentTarget.style.backgroundColor = '#f8fafc'
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.borderColor = '#d1d5db'
          e.currentTarget.style.backgroundColor = 'white'
        }}
      >
        <span aria-hidden="true" className="storefront-profile-avatar" style={{
          flexShrink: 0,
          borderRadius: '50%',
          backgroundColor: '#2563eb',
          color: 'white',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 14,
          fontWeight: 500
        }}>
          {session.email.charAt(0).toUpperCase()}
        </span>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{session.email}</span>
        <span aria-hidden="true" style={{ flexShrink: 0, fontSize: 12, color: '#6b7280' }}>
          {showProfile ? '▲' : '▼'}
        </span>
      </button>

      {/* Выпадающее меню профиля */}
      {showProfile && (
        <div id={profilePanelId} style={{
          position: 'absolute',
          top: '100%',
          right: 0,
          marginTop: 8,
          backgroundColor: 'white',
          border: '1px solid #d1d5db',
          borderRadius: 8,
          boxShadow: '0 10px 25px rgba(0,0,0,0.1)',
          width: 'min(280px, calc(100vw - 32px))',
          zIndex: 1000
        }}>
          {/* Заголовок */}
          <div style={{
            padding: 16,
            borderBottom: '1px solid #e5e7eb'
          }}>
            <div style={{
              fontSize: 16,
              fontWeight: 600,
              color: '#111827',
              marginBottom: 4,
              overflowWrap: 'anywhere'
            }}>
              {session.email}
            </div>
            <div style={{
              fontSize: 12,
              color: '#6b7280'
            }}>
              {session.token?.startsWith('oauth_') ? 'Вход через социальную сеть' : 'Email аутентификация'}
            </div>
          </div>

          {/* Навигация */}
          <div style={{ padding: 8 }}>
            <button
              onClick={() => setIsEditing(true)}
              style={{
                width: '100%',
                padding: '12px 16px',
                border: 'none',
                backgroundColor: 'transparent',
                textAlign: 'left',
                cursor: 'pointer',
                borderRadius: 6,
                fontSize: 14,
                color: '#374151',
                transition: 'background-color 0.2s'
              }}
              onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#f3f4f6'}
              onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
            >
              📝 Редактировать профиль
            </button>
            
            <button
              onClick={() => window.location.href = '/orders'}
              style={{
                width: '100%',
                padding: '12px 16px',
                border: 'none',
                backgroundColor: 'transparent',
                textAlign: 'left',
                cursor: 'pointer',
                borderRadius: 6,
                fontSize: 14,
                color: '#374151',
                transition: 'background-color 0.2s'
              }}
              onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#f3f4f6'}
              onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
            >
              📦 Мои заказы
            </button>
          </div>

          {/* Разделитель */}
          <div style={{
            height: 1,
            backgroundColor: '#e5e7eb',
            margin: '8px 0'
          }} />

          {/* Выход */}
          <div style={{ padding: 8 }}>
            <button
              onClick={handleLogout}
              style={{
                width: '100%',
                padding: '12px 16px',
                border: 'none',
                backgroundColor: 'transparent',
                textAlign: 'left',
                cursor: 'pointer',
                borderRadius: 6,
                fontSize: 14,
                color: '#dc2626',
                transition: 'background-color 0.2s'
              }}
              onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#fef2f2'}
              onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
            >
              🚪 Выйти
            </button>
          </div>
        </div>
      )}

      {/* Модальное окно редактирования профиля */}
      {isEditing && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.5)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 2000
        }}>
          <div style={{
            backgroundColor: 'white',
            padding: 24,
            borderRadius: 12,
            minWidth: 400,
            maxWidth: 500
          }}>
            <h3 style={{
              fontSize: 18,
              fontWeight: 600,
              marginBottom: 16,
              color: '#111827'
            }}>
              Редактирование профиля
            </h3>
            {legal && privacy && <p><PrivacyPolicyLink notice={privacy} /></p>}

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
                value={session.email}
                disabled
                style={{
                  width: '100%',
                  padding: '12px 16px',
                  border: '1px solid #d1d5db',
                  borderRadius: 8,
                  fontSize: 16,
                  backgroundColor: '#f9fafb',
                  color: '#6b7280',
                  boxSizing: 'border-box'
                }}
              />
            </div>

            <div style={{ marginBottom: 16 }}>
              <label style={{
                display: 'block',
                fontSize: 14,
                fontWeight: 500,
                marginBottom: 6,
                color: '#374151'
              }}>
                Имя
              </label>
              <input
                type="text"
                value={profileData.name}
                onChange={(e) => setProfileData({ ...profileData, name: e.target.value })}
                placeholder="Введите ваше имя"
                style={{
                  width: '100%',
                  padding: '12px 16px',
                  border: '1px solid #d1d5db',
                  borderRadius: 8,
                  fontSize: 16,
                  boxSizing: 'border-box'
                }}
              />
            </div>

            <div style={{ marginBottom: 16 }}>
              <label style={{
                display: 'block',
                fontSize: 14,
                fontWeight: 500,
                marginBottom: 6,
                color: '#374151'
              }}>
                Телефон
              </label>
              <input
                type="tel"
                value={profileData.phone}
                onChange={(e) => setProfileData({ ...profileData, phone: e.target.value })}
                placeholder="+7 (999) 123-45-67"
                style={{
                  width: '100%',
                  padding: '12px 16px',
                  border: '1px solid #d1d5db',
                  borderRadius: 8,
                  fontSize: 16,
                  boxSizing: 'border-box'
                }}
              />
            </div>

            <div style={{ marginBottom: 24 }}>
              <div style={{ marginBottom: 12 }}>
                <label style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  cursor: 'pointer'
                }}>
                  <input
                    type="checkbox"
                    checked={profileData.preferences.newsletter}
                    onChange={(e) => setProfileData({
                      ...profileData,
                      preferences: {
                        ...profileData.preferences,
                        newsletter: e.target.checked
                      }
                    })}
                  />
                  <span style={{ fontSize: 14, color: '#374151' }}>
                    Подписка на рассылку
                  </span>
                </label>
              </div>

              <div>
                <label style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  cursor: 'pointer'
                }}>
                  <input
                    type="checkbox"
                    checked={profileData.preferences.notifications}
                    onChange={(e) => setProfileData({
                      ...profileData,
                      preferences: {
                        ...profileData.preferences,
                        notifications: e.target.checked
                      }
                    })}
                  />
                  <span style={{ fontSize: 14, color: '#374151' }}>
                    Уведомления о заказах
                  </span>
                </label>
              </div>
            </div>

            <div style={{
              display: 'flex',
              gap: 12,
              justifyContent: 'flex-end'
            }}>
              <button
                onClick={() => setIsEditing(false)}
                style={{
                  padding: '12px 24px',
                  border: '1px solid #d1d5db',
                  borderRadius: 8,
                  backgroundColor: 'white',
                  color: '#374151',
                  fontSize: 14,
                  fontWeight: 500,
                  cursor: 'pointer'
                }}
              >
                Отмена
              </button>
              <button
                onClick={handleSaveProfile}
                style={{
                  padding: '12px 24px',
                  border: 'none',
                  borderRadius: 8,
                  backgroundColor: '#2563eb',
                  color: 'white',
                  fontSize: 14,
                  fontWeight: 500,
                  cursor: 'pointer'
                }}
              >
                Сохранить
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default UserProfile
