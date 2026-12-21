export function storefrontPageLanguage(pathname: string, language: 'ru' | 'en') {
  const storefrontPage = ['/', '/cart', '/account', '/catalog'].includes(pathname) ||
    pathname.startsWith('/catalog/') || pathname.startsWith('/product/')
  return storefrontPage ? language : 'ru'
}
