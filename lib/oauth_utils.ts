/**
 * Утилиты для работы с OAuth провайдерами
 */

export interface OAuthProvider {
  name: string
  displayName: string
  icon: string
  color: string
  authUrl: string
  clientId: string
  scope: string
}

export interface OAuthState {
  returnUrl: string
  nonce: string
  timestamp: number
}

/**
 * Конфигурация OAuth провайдеров (будет загружаться из Core API)
 */
export const OAUTH_PROVIDERS: Record<string, OAuthProvider> = {
  google: {
    name: 'google',
    displayName: 'Google',
    icon: '🔍',
    color: '#4285f4',
    authUrl: 'https://accounts.google.com/oauth/authorize',
    clientId: '', // Будет заполнено из Core API
    scope: 'openid email profile'
  },
  vk: {
    name: 'vk',
    displayName: 'VK',
    icon: 'VK',
    color: '#0077ff',
    authUrl: 'https://oauth.vk.com/authorize',
    clientId: '', // Будет заполнено из Core API
    scope: 'email'
  }
}

// Сохраняем значения по умолчанию, чтобы можно было сбрасывать конфиг
const PROVIDER_DEFAULTS: Record<string, { scope: string }> = {}
for (const [name, provider] of Object.entries(OAUTH_PROVIDERS)) {
  PROVIDER_DEFAULTS[name] = { scope: provider.scope }
}

/**
 * Обновляет конфигурацию OAuth провайдеров из Core API
 */
export function updateOAuthConfig(config: {
  oauth_providers?: unknown
  [key: string]: unknown
}) {
  if (!config || typeof config !== 'object') {
    console.warn('oauth.invalid_config')
    return
  }

  // Собираем список провайдеров, доступных на витрине
  const availableProviders = new Set<string>()

  if (Array.isArray(config.oauth_providers)) {
    for (const provider of config.oauth_providers) {
      if (typeof provider === 'string') {
        availableProviders.add(provider)
      }
    }
  } else if (config.oauth_providers !== undefined) {
    console.warn('oauth.invalid_provider_list')
  }

  const providerData: Record<string, Record<string, unknown>> = {}

  // Хелпер для объединения данных провайдера из разных разделов ответа
  const mergeProviderData = (provider: string, data: unknown) => {
    if (!providerData[provider]) {
      providerData[provider] = {}
    }

    if (data && typeof data === 'object' && !Array.isArray(data)) {
      providerData[provider] = { ...providerData[provider], ...(data as Record<string, unknown>) }
    }
  }

  const registerProvidersFromObject = (obj: unknown) => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      return
    }

    for (const [provider, value] of Object.entries(obj as Record<string, unknown>)) {
      if (typeof provider !== 'string') {
        continue
      }
      availableProviders.add(provider)
      mergeProviderData(provider, value)
    }
  }

  // Возможные контейнеры с конфигурацией провайдеров
  registerProvidersFromObject((config as Record<string, unknown>).oauth)
  registerProvidersFromObject((config as Record<string, unknown>).oauth_config)
  registerProvidersFromObject((config as Record<string, unknown>).oauth_configs)
  registerProvidersFromObject((config as Record<string, unknown>).oauth_settings)
  registerProvidersFromObject((config as Record<string, unknown>).oauthSettings)
  registerProvidersFromObject((config as Record<string, unknown>).oauth_clients)
  registerProvidersFromObject((config as Record<string, unknown>).oauthClients)

  const registerFromFlatMap = (obj: unknown, field: string) => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      return
    }

    for (const [provider, value] of Object.entries(obj as Record<string, unknown>)) {
      if (typeof provider !== 'string') {
        continue
      }
      availableProviders.add(provider)
      mergeProviderData(provider, { [field]: value })
    }
  }

  registerFromFlatMap((config as Record<string, unknown>).oauth_client_ids, 'client_id')
  registerFromFlatMap((config as Record<string, unknown>).oauthClientIds, 'client_id')
  registerFromFlatMap((config as Record<string, unknown>).oauth_scopes, 'scope')
  registerFromFlatMap((config as Record<string, unknown>).oauthScopes, 'scope')

  // Разбираем плоские ключи вида oauth_google_client_id, oauth-google-scope и т.п.
  for (const [rawKey, rawValue] of Object.entries(config)) {
    if (typeof rawKey !== 'string') {
      continue
    }

    if (!rawKey.startsWith('oauth_') || rawKey === 'oauth_providers') {
      continue
    }

    const remainder = rawKey.slice('oauth_'.length)
    if (!remainder) {
      continue
    }

    const parts = remainder.split(/[_-]/g).filter(Boolean)
    if (parts.length === 0) {
      continue
    }

    const provider = parts.shift()!.toLowerCase()
    availableProviders.add(provider)

    if (parts.length === 0) {
      mergeProviderData(provider, rawValue)
      continue
    }

    const field = parts.join('_')
    mergeProviderData(provider, { [field]: rawValue })
  }

  // Предупреждаем о неизвестных провайдерах
  for (const provider of Array.from(availableProviders)) {
    if (!OAUTH_PROVIDERS[provider]) {
      console.warn('oauth.unknown_provider')
      availableProviders.delete(provider)
    }
  }

  const normalizeScope = (scope: unknown): string | null => {
    if (Array.isArray(scope)) {
      const filtered = scope.filter(item => typeof item === 'string') as string[]
      if (filtered.length === 0) {
        return null
      }
      const joined = filtered.join(' ')
      const trimmed = joined.trim()
      return trimmed.length > 0 ? trimmed : null
    }

    if (typeof scope === 'string') {
      const trimmed = scope.trim()
      return trimmed.length > 0 ? trimmed : null
    }

    return null
  }

  for (const [providerName, providerConfig] of Object.entries(OAUTH_PROVIDERS)) {
    if (!availableProviders.has(providerName)) {
      providerConfig.clientId = ''
      const defaults = PROVIDER_DEFAULTS[providerName]
      if (defaults?.scope) {
        providerConfig.scope = defaults.scope
      }
      continue
    }

    const raw = providerData[providerName] || {}

    const clientId = raw.client_id ?? raw.clientId ?? raw.client ?? raw.id
    if (typeof clientId === 'string' && clientId.trim().length > 0) {
      providerConfig.clientId = clientId.trim()
    } else {
      providerConfig.clientId = ''
      console.warn(`Для OAuth провайдера ${providerName} не указан client_id`)
    }

    const scope = normalizeScope(raw.scope ?? raw.scopes ?? raw.scope_list)
    if (scope) {
      providerConfig.scope = scope
    } else {
      const defaults = PROVIDER_DEFAULTS[providerName]
      if (defaults?.scope) {
        providerConfig.scope = defaults.scope
      }
      console.warn(`Для OAuth провайдера ${providerName} не указаны scopes`)
    }
  }
}

/**
 * Генерирует безопасный nonce для OAuth state
 */
export function generateNonce(): string {
  return Math.random().toString(36).substring(2, 15) + 
         Math.random().toString(36).substring(2, 15)
}

/**
 * Кодирует OAuth state
 */
export function encodeOAuthState(state: OAuthState): string {
  return Buffer.from(JSON.stringify(state)).toString('base64')
}

/**
 * Декодирует OAuth state
 */
export function decodeOAuthState(encodedState: string): OAuthState | null {
  try {
    const decoded = Buffer.from(encodedState, 'base64').toString()
    return JSON.parse(decoded)
  } catch {
    console.error('oauth.invalid_state')
    return null
  }
}

/**
 * Создает OAuth URL для провайдера
 */
export function createOAuthUrl(
  provider: string, 
  returnUrl: string, 
  origin: string
): string | null {
  const config = OAUTH_PROVIDERS[provider]
  if (!config) {
    return null
  }

  const state: OAuthState = {
    returnUrl,
    nonce: generateNonce(),
    timestamp: Date.now()
  }

  const encodedState = encodeOAuthState(state)
  const redirectUri = `${origin}/api/auth/${provider}/callback`

  const url = new URL(config.authUrl)
  url.searchParams.set('client_id', config.clientId)
  url.searchParams.set('redirect_uri', redirectUri)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', config.scope)
  url.searchParams.set('state', encodedState)

  // Специфичные параметры для провайдеров
  if (provider === 'vk') {
    url.searchParams.set('v', '5.131')
  }

  return url.toString()
}

/**
 * Валидирует OAuth state
 */
export function validateOAuthState(state: OAuthState, maxAge: number = 600000): boolean {
  // Проверяем возраст state (по умолчанию 10 минут)
  if (Date.now() - state.timestamp > maxAge) {
    return false
  }

  // Проверяем наличие обязательных полей
  return !!(state.returnUrl && state.nonce && state.timestamp)
}

/**
 * Получает данные пользователя от OAuth провайдера через Core API
 */
export async function fetchUserData(
  provider: string, 
  code: string, 
  redirectUri: string,
  fetchCore: (url: string, init?: RequestInit) => Promise<Response> = fetch,
  versionedCoreBase?: string,
): Promise<{ email: string; name: string; provider: string } | null> {
  try {
    const authBase = versionedCoreBase ?? `${process.env.CORE_API_BASE_URL || 'http://localhost:8080'}/api`
    
    // Проксируем OAuth callback в Core API
    const response = await fetchCore(`${authBase}/auth/oauth/callback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider,
        code,
        redirect_uri: redirectUri
      })
    })

    if (!response.ok) {
      throw new Error('Failed to process OAuth callback')
    }

    const data = await response.json()
    return {
      email: data.email,
      name: data.name || `${provider} User`,
      provider
    }
  } catch {
    console.error('oauth.user_data_unavailable')
    return null
  }
}

/**
 * Обрабатывает OAuth callback и возвращает результат
 */
export async function handleOAuthCallback(
  provider: string,
  code: string,
  state: string,
  origin: string,
  fetchCore?: (url: string, init?: RequestInit) => Promise<Response>,
  versionedCoreBase?: string,
): Promise<{
  success: boolean
  user?: { email: string; name: string; provider: string }
  returnUrl?: string
  error?: string
}> {
  try {
    // Декодируем state
    const oauthState = decodeOAuthState(state)
    if (!oauthState) {
      return {
        success: false,
        error: 'Invalid state parameter'
      }
    }

    // Валидируем state
    if (!validateOAuthState(oauthState)) {
      return {
        success: false,
        error: 'Expired or invalid state'
      }
    }

    // Получаем данные пользователя
    const redirectUri = `${origin}/api/auth/${provider}/callback`
    const userData = await fetchUserData(provider, code, redirectUri, fetchCore, versionedCoreBase)

    if (!userData) {
      return {
        success: false,
        error: 'Failed to fetch user data'
      }
    }

    return {
      success: true,
      user: userData,
      returnUrl: oauthState.returnUrl
    }
  } catch {
    console.error('oauth.callback_failed')
    return {
      success: false,
      error: 'Internal server error'
    }
  }
}

/**
 * Создает URL для редиректа после OAuth
 */
export function createOAuthRedirectUrl(
  returnUrl: string,
  user: { email: string; name: string; provider: string },
  error?: string
): string {
  const url = new URL(returnUrl)
  
  if (error) {
    url.searchParams.set('error', error)
  } else {
    url.searchParams.set('oauth_email', user.email)
    url.searchParams.set('oauth_name', user.name)
    url.searchParams.set('oauth_provider', user.provider)
  }

  return url.pathname + (url.search || '') + (url.hash || '')
}
