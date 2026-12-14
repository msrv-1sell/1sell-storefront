import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const legacyWorker = `self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));`;
const worker = readFileSync('public/sw.js', 'utf8');

test('standalone worker retires only its own caches and never replays another shopper’s page', async ({ browser }) => {
  let script = legacyWorker;
  let store = 'магазин А';
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://fixture.test').pathname;
    if (path === '/sw.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript', 'Cache-Control': 'no-store' }).end(script);
      return;
    }
    const activeBuyer = req.headers.cookie?.match(/(?:^|; )buyer=(one|two)(?:;|$)/)?.[1];
    const buyerNames: Record<string, string> = { one: 'покупатель 1', two: 'покупатель 2' };
    const buyer = path === '/logout' ? 'гость' : buyerNames[activeBuyer ?? ''] ?? 'гость';
    if (path === '/logout') res.setHeader('Set-Cookie', 'buyer=; Path=/; Max-Age=0');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' });
    res.end(`<h1>${store}, ${buyer}</h1>`);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Loopback server unavailable');
  const origin = `http://127.0.0.1:${address.port}`;
  const context = await browser.newContext({ serviceWorkers: 'allow' });
  try {
    const page = await context.newPage();
    await context.addCookies([{ name: 'buyer', value: 'one', url: origin }]);
    await page.goto(`${origin}/product/fixture`);
    await expect(page.getByRole('heading')).toHaveText('магазин А, покупатель 1');

    await page.evaluate(async () => {
      for (const name of ['sf-cache-v1', 'sf-cache-v3', 'sf-cache-v3-unrelated', 'another-application']) {
        const cache = await caches.open(name);
        await cache.put('/product/fixture', new Response(`fixture ${name}`, { headers: { 'Cache-Control': 'private, no-store' } }));
      }
      await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
    });
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    script = worker;
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      await registration.update();
    });
    await expect.poll(() => page.evaluate(async () => (await caches.keys()).sort())).toEqual([
      'another-application', 'sf-cache-v3-unrelated',
    ]);

    const product = `${origin}/product/fixture`;
    const online = await page.goto(product);
    expect(online?.headers()['cache-control']).toBe('private, no-store');
    await expect(page.getByRole('heading')).toHaveText('магазин А, покупатель 1');
    await page.goto(`${origin}/logout`);
    await page.goto(product);
    await expect(page.getByRole('heading')).toHaveText('магазин А, гость');
    await context.addCookies([{ name: 'buyer', value: 'two', url: origin }]);
    store = 'магазин Б';
    await page.goto(product);
    await expect(page.getByRole('heading')).toHaveText('магазин Б, покупатель 2');

    // Same port with a different host has an independent worker and Cache Storage scope.
    const other = await context.newPage();
    await other.goto(`http://localhost:${address.port}/`);
    expect(await other.evaluate(async () => ({ worker: Boolean(navigator.serviceWorker.controller), names: await caches.keys() })))
      .toEqual({ worker: false, names: [] });

    await context.setOffline(true);
    for (const path of ['/', '/catalog', '/product/fixture']) {
      const offline = await page.goto(origin + path);
      expect(offline?.status()).toBe(503);
      expect(offline?.headers()['cache-control']).toBe('no-store');
      await expect(page.getByRole('heading')).toHaveText('Нет подключения');
      await expect(page.locator('body')).not.toContainText(/магазин [АБ]|покупатель|fixture/);
    }
    for (const path of ['/product/fixture?q=synthetic', '/checkout', '/api/cart']) {
      await expect(page.goto(origin + path)).rejects.toThrow(/ERR_INTERNET_DISCONNECTED/);
    }
    await context.setOffline(false);
    await page.goto(product);
    expect(await page.evaluate(async () => Promise.all((await caches.keys()).sort().map(async name => {
      const cache = await caches.open(name);
      return [name, (await cache.keys()).map(key => new URL(key.url).pathname), await (await cache.match('/product/fixture'))?.text()];
    })))).toEqual([
      ['another-application', ['/product/fixture'], 'fixture another-application'],
      ['sf-cache-v3-unrelated', ['/product/fixture'], 'fixture sf-cache-v3-unrelated'],
    ]);
  } finally {
    await context.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
