const LEGACY_STOREFRONT_CACHES = ['sf-cache-v1', 'sf-cache-v3'];
const OFFLINE_PAGE = `<!doctype html>
<html lang="ru">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Нет подключения — 1sell</title>
<style>body{font-family:system-ui,sans-serif;max-width:45rem;margin:3rem auto;padding:0 1.5rem}</style>
<h1>Нет подключения</h1>
<p>Подключитесь к интернету и обновите страницу, чтобы продолжить покупки.</p>
</html>`;

self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => {
  // Retire only caches created by earlier versions of this worker.
  event.waitUntil(Promise.allSettled(LEGACY_STOREFRONT_CACHES.map(name => caches.delete(name)))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || request.mode !== 'navigate' || request.headers.has('authorization')) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.search) return;
  const publicPage = url.pathname === '/' || /^\/catalog\/?$/.test(url.pathname) || /^\/product\/[^/]+\/?$/.test(url.pathname);
  if (!publicPage) return;

  // The fallback is independent of the store, buyer and prior browser responses.
  event.respondWith(fetch(request, { cache: 'no-store' }).catch(() => new Response(OFFLINE_PAGE, {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  })));
});
