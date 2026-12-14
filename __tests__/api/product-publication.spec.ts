import fetch from 'cross-fetch';
import { createMocks } from '../../__mocks__/node-mocks-http';
import product from '../../pages/api/catalog/products/[id]';
import offers from '../../pages/api/catalog/offers';
import { publicProductDetailSchema } from '../../lib/catalog-data';
import { productMedia } from '../../lib/product-media';

jest.mock('cross-fetch', () => jest.fn());
const core = jest.mocked(fetch);
const host = 'published.example.test';
const env = process.env;

beforeEach(() => {
  core.mockReset();
  process.env = { ...env, CORE_API_BASE_URL: 'http://core.test/api/v1/', SAAS_VERIFIED_DOMAINS: JSON.stringify({ [host]: 'fixture' }) };
});
afterEach(() => { process.env = env; });

it('projects only published fields in product and variant responses', async () => {
  const image = { kind: 'image', url: '/media/public.webp', alt: ' Опубликованное фото ' };
  const clip = { kind: 'video', url: '/media/clip.mp4', alt: 'Private fixture' };
  const hidden = { draft_id: 'private fixture', tokens: '123', instruction: 'private instruction', image_base64: 'private preview' };
  const offer = { id: 'sku', product_id: 'p', attributes: { color: 'Синий' }, price: null,
    gallery: [{ ...image, ...hidden }], ...hidden };
  core.mockResolvedValueOnce(Response.json({ id: 'p', title: 'Товар', description_md: 'Описание',
    specifications: { Материал: 'Лён' }, gallery: [{ ...image, ...hidden }, clip], offers: [offer], ...hidden }));
  core.mockResolvedValueOnce(Response.json({ items: [offer], total: 1, ...hidden }));
  const productRequest = createMocks({ method: 'GET', query: { id: 'p' }, headers: { host, 'x-tenant-id': 'other' } });
  const offersRequest = createMocks({ method: 'GET', query: { product_id: 'p' }, headers: { host } });
  await product(productRequest.req, productRequest.res);
  await offers(offersRequest.req, offersRequest.res);

  const publicImage = { ...image, alt: 'Опубликованное фото' };
  const publicOffer = { id: 'sku', product_id: 'p', attributes: { color: 'Синий' }, price: null, gallery: [publicImage] };
  expect(productRequest.res.statusCode).toBe(200);
  expect(productRequest.res._getJSONData()).toEqual({ id: 'p', title: 'Товар', description_md: 'Описание',
    specifications: { Материал: 'Лён' }, gallery: [publicImage, { kind: 'video', url: clip.url }], offers: [publicOffer] });
  expect(offersRequest.res.statusCode).toBe(200);
  expect(offersRequest.res._getJSONData()).toEqual({ items: [publicOffer], total: 1 });
  expect(core.mock.calls.map(([url, options]) => [url, new Headers(options?.headers).get('host'),
    new Headers(options?.headers).has('x-tenant-id')])).toEqual([
    ['http://core.test/api/v1/catalog/products/p', host, false],
    ['http://core.test/api/v1/catalog/offers?product_id=p', host, false],
  ]);
});

it('preserves image order and the matching alt when a URL occurs in several fields', () => {
  const gallery = [
    { kind: 'image' as const, url: '/media/main.webp', alt: 'Главное фото' },
    { kind: 'image' as const, url: '/media/added.webp', alt: 'Новое фото' },
  ];
  const published = { gallery, primary_image_url: gallery[0].url };
  const lead = { kind: 'image' as const, url: '/media/blue.webp', alt: 'Синий вариант' };
  expect(productMedia(published, { gallery: [lead, { ...gallery[0], alt: '' }] })).toEqual([lead, ...gallery]);
  const variantCaption = { ...gallery[0], alt: 'Подпись варианта для общего фото' };
  expect(productMedia(published, { gallery: [variantCaption] })).toEqual([variantCaption, gallery[1]]);
  expect(productMedia({ gallery: [], images: ['/media/old.webp'], primary_image_url: '/media/old.webp' })).toEqual([
    { kind: 'image', url: '/media/old.webp' },
  ]);
});

it('retains the allowed Unicode caption and falls back when a caption is too long', () => {
  const alt = '🎒'.repeat(300);
  const first = { kind: 'image', url: '/media/public.webp', alt };
  const second = { kind: 'image', url: '/media/second.webp', alt: alt + '!' };
  const { gallery } = publicProductDetailSchema.parse({ title: 'Товар', gallery: [first, second] });
  expect(gallery).toEqual([first, { ...second, alt: null }]);
});
