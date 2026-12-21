import { useState, useEffect } from 'react'
import useSWR from 'swr'

export interface AuthConfig {
  auth_mode: 'otp' | 'password' | 'both' | 'otp+password'
  oauth_providers: string[]
  access_ttl_seconds: number
  refresh_ttl_seconds: number
}

const fetcher = (url: string) => fetch(url).then(res => res.json())

export function useAuthConfig(enabled = true): {
  config: AuthConfig | null
  isLoading: boolean
  error: any
} {
  const { data, error, isLoading } = useSWR<AuthConfig>(
    enabled ? '/api/meta/auth-config' : null,
    fetcher,
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: true,
      refreshInterval: 60000, // Обновляем каждую минуту
      dedupingInterval: 30000 // Дедупликация на 30 секунд
    }
  )

  return {
    config: data || null,
    isLoading,
    error
  }
}

// SSR-инъекция конфигурации в window объект
export function injectAuthConfig(config: AuthConfig) {
  if (typeof window !== 'undefined') {
    ;(window as any).__AUTH_CONFIG__ = config
  }
}

// Получение конфигурации из window объекта (для SSR)
export function getAuthConfigFromWindow(): AuthConfig | null {
  if (typeof window !== 'undefined') {
    return (window as any).__AUTH_CONFIG__ || null
  }
  return null
}
