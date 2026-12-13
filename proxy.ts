import { NextRequest, NextResponse } from 'next/server'
import { resolveStoreWithCore } from './lib/server/store-domain'
import { SESSION_COOKIE_NAME, validateSessionToken } from './lib/server/session-token'

function buildLoginUrl(request: NextRequest, pathname: string) {
  const loginUrl = new URL('/account', request.url)
  loginUrl.searchParams.set('redirect', pathname)
  return loginUrl
}

/**
 * Proxy для обработки аутентификации и авторизации
 */
export async function proxy(request: NextRequest) {
  if (!await resolveStoreWithCore(request.headers?.get('host'))) {
    return new NextResponse('Unknown storefront', {
      status: 404,
      headers: { 'Cache-Control': 'private, no-store' },
    })
  }
  const { pathname } = request.nextUrl

  if (pathname === '/favicon.svg' || pathname === '/manifest.json' || pathname === '/favicon.ico') {
    return NextResponse.next()
  }

  // Buyer and guest data are authorized by Core after the shell loads.
  if (/^\/(?:agent-checkout\/quotes|orders|guest-orders)\/[^/]+\/?$/.test(pathname)) {
    return NextResponse.next()
  }

  // Публичные маршруты, которые не требуют аутентификации
  const publicRoutes = [
    '/',
    '/catalog',
    '/product',
    '/cart',
    '/checkout',
    '/order-status',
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
    if (route === '/order-status') return pathname === '/order-status' || pathname === '/order-status/'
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
     * - api (API routes)
     * - _next/static (static files)
     * - _next/image (image optimization files)
     */
    '/((?!api|_next/static|_next/image).*)',
  ],
}
