import { NextRequest, NextResponse } from 'next/server'
import { resolveStoreWithCore } from './lib/server/store-domain'
import { buyerCookieName, readBuyerCookie } from './lib/server/buyer-cookie'
import { SESSION_COOKIE_NAME, validateSessionToken } from './lib/server/session-token'
import { canCollectStoreData, isExistingOrderApi, legalMode, legacyPaymentMethodsAllowed, storeUnavailableHtml } from './lib/server/store-legal'
import { isExistingOrderPage } from './lib/legal-publication'

function legalDenied() {
  return NextResponse.json({ error: 'store_legal_unavailable' }, {
    status: 403, headers: { 'Cache-Control': 'private, no-store' },
  })
}

function buildLoginUrl(request: NextRequest, pathname: string) {
  const loginUrl = new URL('/account', request.url)
  loginUrl.searchParams.set('redirect', pathname)
  return loginUrl
}

/**
 * Proxy для обработки аутентификации и авторизации
 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  const mode = legalMode()
  const isApi = pathname === '/api' || pathname.startsWith('/api/')
  const path = pathname.replace(/\/$/, '')
  if (path === '/api/account/payment_methods' && !legacyPaymentMethodsAllowed()) return legalDenied()
  if (isApi && mode === 'pilot') {
    if (/^\/api\/payments\/(?:intent|confirm|status|provider\/(?:create|confirm))$/.test(path)) {
      return new NextResponse(null, { status: 404, headers: { 'Cache-Control': 'private, no-store' } })
    }
    return NextResponse.next()
  }

  const store = await resolveStoreWithCore(request.headers?.get('host'))
  if (!store) {
    return new NextResponse('Unknown storefront', {
      status: 404,
      headers: { 'Cache-Control': 'private, no-store' },
    })
  }
  if (/^\/payments\/provider\/[^/]+$/.test(path)) {
    return new NextResponse(null, {
      status: 404, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
    })
  }
  if (isApi) {
    const unavailable = ['/api/assistant', '/api/metrics/webvitals']
    const publicLegalState = path === '/api/meta/sale-terms' && request.method === 'GET'
    const buyerSession = path === '/api/auth/session' && ['GET', 'DELETE'].includes(request.method)
    const existingOrder = Boolean(store.hostname) && isExistingOrderApi(path, request.method)
    const orderLogin = mode === 'required' && Boolean(store.hostname) &&
      path === '/api/auth/order-login' && request.method === 'POST'
    if (unavailable.includes(path) || path.startsWith('/api/payments/') ||
        (!publicLegalState && !buyerSession && !existingOrder && !orderLogin && !canCollectStoreData(store))) {
      return legalDenied()
    }
    if (request.method !== 'GET' && /^\/api\/catalog\/products\/[^/]+\/reviews$/.test(path)) {
      return new NextResponse(null, { status: 405, headers: { Allow: 'GET', 'Cache-Control': 'private, no-store' } })
    }
    return NextResponse.next()
  }

  if (['/favicon.svg', '/manifest.json', '/favicon.ico'].includes(pathname)) {
    return NextResponse.next()
  }

  // Buyer and guest data are authorized by Core after the shell loads.
  if ((mode === 'pilot' || store.hostname) && /^\/(?:agent-checkout\/quotes|orders|guest-orders)\/[^/]+\/?$/.test(pathname)) {
    return NextResponse.next()
  }

  if (mode !== 'pilot' && !canCollectStoreData(store) &&
      !(store.hostname && isExistingOrderPage(pathname)) && !['/robots.txt', '/sitemap.xml'].includes(pathname) &&
      !pathname.startsWith('/_next/')) {
    // Serve the notice directly so there is no internal proxy request across the TLS boundary.
    return new NextResponse(request.method === 'HEAD' ? null : storeUnavailableHtml(store), {
      status: 403, headers: {
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer',
      },
    })
  }

  // Only the shell is rendered here. The BFF and Core authorize order data.
  if (path === '/orders' && readBuyerCookie(request.cookies.get(buyerCookieName)?.value)) return NextResponse.next()

  // Публичные маршруты, которые не требуют аутентификации
  const publicRoutes = [
    '/',
    '/catalog',
    '/product',
    '/cart',
    '/checkout',
    '/order-status',
    '/order-placed',
    '/auth/signed-link',
    '/account',
    '/api/auth',
    '/api/catalog',
    '/_next',
    '/robots.txt',
    '/sitemap.xml'
  ]

  // Проверяем, является ли маршрут публичным
  const isPublicRoute = publicRoutes.some(route => {
    if (route === '/') return pathname === '/'
    if (route === '/catalog') return pathname.startsWith('/catalog')
    if (route === '/product') return pathname.startsWith('/product')
    if (route === '/cart') return pathname.startsWith('/cart')
    if (['/order-status', '/order-placed', '/auth/signed-link'].includes(route)) return path === route
    if (route === '/checkout') return pathname.startsWith('/checkout')
    if (route === '/account') return pathname.startsWith('/account')
    if (route === '/api/auth') return pathname.startsWith('/api/auth')
    if (route === '/api/catalog') return pathname.startsWith('/api/catalog')
    return pathname.startsWith(route)
  })

  const requiresAuth = !isPublicRoute
  const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value

  if (!sessionToken) {
    return requiresAuth ? NextResponse.redirect(buildLoginUrl(request, pathname)) : NextResponse.next()
  }

  const validation = await validateSessionToken(sessionToken)

  if (!validation.valid) {
    const response = requiresAuth
      ? NextResponse.redirect(buildLoginUrl(request, pathname))
      : NextResponse.next()

    response.cookies.delete(SESSION_COOKIE_NAME)
    return response
  }

  return NextResponse.next()
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     */
    '/((?!api|_next/static|_next/image).*)',
    '/api/:path*',
  ],
}
