import { withStore } from '../../../../lib/server/store-api'
import { handleOAuthCallback, createOAuthRedirectUrl } from '../../../../lib/oauth_utils'

export default withStore(async (req, res, store) => {
  const { code, state, error } = req.query
  const origin = req.headers.origin || 'http://localhost:3000'
  
  // Обрабатываем ошибки OAuth
  if (error) {
    const errorMessage = error as string
    console.error('auth.google_callback.provider_rejected')
    
    // Определяем понятное сообщение об ошибке
    let userMessage = 'oauth_error'
    switch (errorMessage) {
      case 'access_denied':
        userMessage = 'access_denied'
        break
      case 'invalid_request':
        userMessage = 'invalid_request'
        break
      default:
        userMessage = 'oauth_failed'
    }
    
    return res.redirect(`/account?error=${encodeURIComponent(userMessage)}`)
  }
  
  if (!code || !state) {
    return res.redirect('/account?error=missing_parameters')
  }
  
  try {
    // Обрабатываем OAuth callback
    const result = await handleOAuthCallback(
      'google',
      code as string,
      state as string,
      origin,
      store.fetchCore,
      store.hostname ? store.coreBase('').replace(/\/$/, '') : undefined
    )
    
    if (!result.success) {
      return res.redirect('/account?error=oauth_failed')
    }
    
    // Создаем URL для редиректа
    const redirectUrl = createOAuthRedirectUrl(
      result.returnUrl || '/account',
      result.user!,
      result.error
    )
    
    res.redirect(redirectUrl)
  } catch {
    console.error('auth.google_callback.upstream_failed')
    res.redirect('/account?error=oauth_failed')
  }
})
