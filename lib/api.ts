import { readAcceptedSaleTermsVersion } from "./sale-terms";
import { withRetry } from './retry-utils';
import { z } from "zod";
import fetch from "cross-fetch";
import { getSession, setSession } from './session'

const galleryMediaSchema = z.object({ kind: z.enum(['image', 'video']), url: z.string() });
export type GalleryMedia = z.infer<typeof galleryMediaSchema>;
const specificationScalar = z.union([z.string(), z.number(), z.boolean()]);
const specificationsSchema = z.record(z.string(), z.union([specificationScalar, z.array(specificationScalar)]));

export const productSchema = z
      .object({
        id: z.string().optional(),
        external_id: z.string().optional(),
        title: z.string(),
        description: z.string().optional(),
        description_html: z.string().optional().nullable(), // Готовый HTML от бэкенда
        description_md: z.string().optional().nullable(), // Markdown (если нужен)
        brand: z.string().optional(),
        category: z.string().optional().nullable(),
        // Новое поле из обновленного контракта
        primary_category_path: z.string().optional().nullable(),
        // Новые поля для иерархических категорий
        parent_category: z.string().optional().nullable(),
        category_path: z.array(z.string()).optional(),
        // Будем терпимее к значениям изображений (относительные пути/невалидные URL)
        images: z.array(z.string()).optional(),
        gallery: z.array(galleryMediaSchema).optional(),
        // Новое поле primary_image_url из медиа-системы
        primary_image_url: z.string().optional().nullable(),
        attributes: z.record(z.string(), z.any()).optional(),
        specifications: specificationsSchema.optional(),
        // Бэкенд иногда присылает null — допускаем
        updated_at: z.string().optional().nullable(),
        // Новое поле min_price из контракта 0.1.8
        min_price: z.object({
          amount: z.number(),
          currency: z.string().default('RUB'),
        }).optional().nullable(),
      })
      .passthrough();

export type Product = z.infer<typeof productSchema>;

// Backend может возвращать только { id } на успешное создание заказа.
// Разрешаем дополнительные поля, но делаем status/total необязательными.
export const orderSchema = z
  .object({
    id: z.string(),
    status: z.string().optional(),
    total: z.number().optional(),
  })
  .passthrough();

export type Order = z.infer<typeof orderSchema>;

export const offerSchema = z
      .object({
        id: z.string().optional(),
        product_id: z.string().optional(),
        sku: z.string().optional(),
        in_stock: z.boolean().optional(),
        available_quantity: z.number().nonnegative().optional(),
        updated_at: z.string().optional().nullable(),
        // Новое поле price из контракта 0.1.8 (заменяет старые price/currency)
        price: z.object({
          offer_id: z.string(),
          price_type: z.string(),
          amount: z.number(),
          currency: z.string().default('RUB'),
          vat: z.number().optional(),
          valid_from: z.string().optional(),
          valid_to: z.string().optional(),
          updated_at: z.string().optional().nullable(),
        }).optional(),
        // Новые поля из контракта 0.1.10
        images: z.array(z.string()).optional(),
        gallery: z.array(galleryMediaSchema).optional(),
        videos: z.array(z.union([z.string(), z.object({
          url: z.string(),
          title: z.string().optional(),
          thumbnail: z.string().optional(),
          platform: z.enum(['youtube', 'vimeo', 'direct']).optional(),
        })])).optional(),
        // Атрибуты оффера для фильтрации
        attributes: z.record(z.string(), z.any()).optional().nullable(),
        specifications: specificationsSchema.optional(),
      })
      .passthrough();

export type Offer = z.infer<typeof offerSchema>;

export function canOrderOffer(offer: Pick<Offer, 'in_stock' | 'available_quantity'>, quantity = 1): boolean {
  return offer.in_stock !== false && (offer.available_quantity === undefined || offer.available_quantity >= quantity);
}

// Схемы для отзывов согласно контракту 0.1.28
export const reviewSchema = z.object({
  id: z.string(),
  product_id: z.string(),
  user_id: z.string().optional(),
  user_name: z.string().optional(),
  rating: z.number().min(1).max(5),
  title: z.string().optional(),
  content: z.string().optional(),
  created_at: z.string(),
  updated_at: z.string().optional(),
  verified: z.boolean().optional(),
});

export const reviewsResponseSchema = z.object({
  reviews: z.array(reviewSchema),
  pagination: z.object({
    cursor: z.string().optional(),
    has_more: z.boolean(),
    total: z.number().optional(),
  }),
});

export type Review = z.infer<typeof reviewSchema>;
export type ReviewsResponse = z.infer<typeof reviewsResponseSchema>;

// Схемы для фасетов (контракт 0.1.25)
export const facetBucketSchema = z.object({
  value_slug: z.string(),
  value_label_ru: z.string().optional(),
  count: z.number(),
});

export const facetsSchema = z.object({
  facets: z.record(z.string(), z.array(facetBucketSchema)),
});

export type FacetBucket = z.infer<typeof facetBucketSchema>;
export type Facets = z.infer<typeof facetsSchema>;

// Схемы для иерархических категорий
export const categorySchema = z.object({
  id: z.string(),
  code: z.string(),
  title: z.string(),
  description: z.string().optional(),
  parent_id: z.string().nullable(),
  level: z.number(),
  path: z.string(),
  sort_order: z.number().optional(),
  is_active: z.boolean().optional(),
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
});

export type Category = z.infer<typeof categorySchema>;

export const categoriesSchema = z.array(categorySchema);

export type Categories = Category[];

// Use Next.js API route as proxy to avoid CORS in browser
const BASE_URL = typeof window === "undefined"
  ? (process.env.NEXT_PUBLIC_CORE_API_BASE_URL || "http://localhost:8080")
  : "";

const cache = new Map<string, { ts: number; data: unknown }>();
const TTL_MS = process.env.NODE_ENV === 'test' ? 0 : 30_000;

function cacheKey(path: string, params: Record<string, string | undefined>) {
  if (typeof window === "undefined") return null;
  const usp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v != null && v !== "") usp.set(k, v);
  }
  return `${window.location.origin}${path}?${usp.toString()}`;
}

async function getJson<T>(path: string, params: Record<string, string | undefined>): Promise<T> {
  const key = cacheKey(path, params);
  const now = Date.now();
  const cached = key ? cache.get(key) : undefined;
  if (TTL_MS > 0 && cached && now - cached.ts < TTL_MS) {
    return cached.data as T;
  }
  const isBrowser = typeof window !== "undefined";
  const serverPath = path.replace(/^\//, "");
  const url = isBrowser ? new URL(`/api${path}`, window.location.origin) : new URL(serverPath, BASE_URL);
  for (const [k, v] of Object.entries(params)) {
    if (v != null && v !== "") url.searchParams.set(k, v);
  }
  const headers: Record<string, string> = { accept: 'application/json', 'x-requested-with': 'storefront' }
  const s = getSession()
  if (s?.token) headers['authorization'] = `Bearer ${s.token}`
  const res = await fetchWithHandling(url.toString(), { headers });
  if (!res.ok) {
    throw new Error(`Request failed ${res.status}`);
  }
  const data = (await res.json()) as unknown;
  if (key && TTL_MS > 0) {
    cache.set(key, { ts: now, data });
  }
  return data as T;
}

export async function listCatalogProducts(params: { 
  category?: string; 
  q?: string; 
  page?: number; 
  pageSize?: number; 
  sort?: string; 
  brand?: string; 
  price_min?: string; 
  price_max?: string;
  [key: string]: string | number | string[] | undefined;
} = {}): Promise<Product[]> {
  const qp: Record<string, string | undefined> = {
    category: params.category,
    q: params.q,
    page: params.page != null ? String(params.page) : undefined,
    pageSize: params.pageSize != null ? String(params.pageSize) : undefined,
    sort: params.sort,
    price_min: params.price_min,
    price_max: params.price_max,
  };

  // Добавляем динамические фильтры
  Object.entries(params).forEach(([key, value]) => {
    if (!['category', 'q', 'page', 'pageSize', 'sort', 'price_min', 'price_max'].includes(key)) {
      if (Array.isArray(value)) {
        // Для массивов добавляем как JSON в параметр filters
        if (!qp.filters) {
          qp.filters = JSON.stringify({ [key]: value });
        } else {
          try {
            const existingFilters = JSON.parse(qp.filters);
            existingFilters[key] = value;
            qp.filters = JSON.stringify(existingFilters);
          } catch (e) {
            qp.filters = JSON.stringify({ [key]: value });
          }
        }
      } else if (typeof value === 'string') {
        qp[key] = value;
      }
    }
  });

  const data = await getJson<unknown>("/catalog/products", qp);

  const rawArray = extractArray(data);
  if (!rawArray) {
    if (process.env.NODE_ENV !== "production") {
      // eslint-disable-next-line no-console
      console.warn("Catalog payload is not an array or known envelope", data);
    }
    return [];
  }

  // Терпимый парсинг каждого элемента; фильтруем валидные, коэрцим минимальные поля
  const parsed: Product[] = [];
  for (const item of rawArray) {
    const sp = productSchema.safeParse(item);
    if (sp.success) {
      parsed.push(sp.data);
      continue;
    }
    if (item && typeof item === 'object') {
      const o = item as Record<string, unknown>;
      const title = typeof o.title === 'string' ? o.title : undefined;
      if (title) {
        const idVal = o.id;
        const extVal = o.external_id;
        parsed.push({
          id: typeof idVal === 'string' ? idVal : idVal != null ? String(idVal) : undefined,
          external_id: typeof extVal === 'string' ? extVal : undefined,
          title,
        } as Product);
      }
    }
  }

  if (parsed.length === 0 && process.env.NODE_ENV !== 'production') {
    // eslint-disable-next-line no-console
    console.warn('No valid products after tolerant parsing', data);
  }
  return parsed;
}

export async function listCatalogOffers(params: { 
  product_id?: string;
  [key: string]: string | number | string[] | undefined;
} = {}): Promise<Offer[]> {
  const qp: Record<string, string | undefined> = {
    product_id: params.product_id,
  };

  // Добавляем динамические фильтры
  Object.entries(params).forEach(([key, value]) => {
    if (key !== 'product_id') {
      if (Array.isArray(value)) {
        // Для массивов добавляем как JSON в параметр filters
        if (!qp.filters) {
          qp.filters = JSON.stringify({ [key]: value });
        } else {
          try {
            const existingFilters = JSON.parse(qp.filters);
            existingFilters[key] = value;
            qp.filters = JSON.stringify(existingFilters);
          } catch (e) {
            qp.filters = JSON.stringify({ [key]: value });
          }
        }
      } else if (typeof value === 'string') {
        qp[key] = value;
      }
    }
  });

  const data = await getJson<unknown>("/catalog/offers", qp);
  const arr = z.array(offerSchema).safeParse(data);
  if (!arr.success) throw new Error("Invalid Offer[] payload");
  return arr.data;
}

export async function getCatalogFacets(params: { category?: string; q?: string; brand?: string; price_min?: string; price_max?: string; [key: string]: string | undefined } = {}): Promise<Facets> {
  const data = await getJson<unknown>("/catalog/facets", params);
  const parsed = facetsSchema.safeParse(data);
  if (!parsed.success) {
    console.error("Invalid Facets payload:", parsed.error);
    throw new Error("Invalid Facets payload");
  }
  return parsed.data;
}

export async function getCatalogCategories(params: { parent_id?: string; level?: number } = {}): Promise<Categories> {
  const stringParams: Record<string, string | undefined> = {};
  if (params.parent_id) stringParams.parent_id = params.parent_id;
  if (params.level !== undefined) stringParams.level = String(params.level);
  
  const data = await getJson<unknown>("/catalog/categories", stringParams);
  const parsed = categoriesSchema.safeParse(data);
  if (!parsed.success) throw new Error("Invalid Categories payload");
  return parsed.data;
}

// Универсальный извлекатель массива из разных обёрток
const extractArray = (raw: unknown): unknown[] | null => {
  if (Array.isArray(raw)) return raw as unknown[];
  if (raw && typeof raw === 'object') {
    const any = raw as Record<string, unknown>;
    const candidate = any.items || any.results || any.data || (any as any).products;
    if (Array.isArray(candidate)) return candidate as unknown[];
  }
  return null;
};

// Кэш для PDP запросов (60 секунд согласно рекомендациям)
const pdpCache = new Map<string, { data: any; timestamp: number; updatedAt?: string }>();
const CACHE_TTL = 60 * 1000; // 60 секунд

// API функции для PDP (Product Detail Page) - обновлено для контракта 0.1.28
export async function getProduct(productId: string): Promise<Product> {
  const key = cacheKey(`/catalog/products/${productId}`, {});
  const cached = key ? pdpCache.get(key) : undefined;
  
  // Проверяем кэш
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
    return cached.data;
  }
  
  const fetchProduct = async () => {
    // Используем API endpoint через наш storefront
    const data = await getJson<unknown>(`/catalog/products/${productId}`, {});
    
    const parsed = productSchema.safeParse(data);
    if (!parsed.success) {
      console.error("Invalid Product payload:", parsed.error);
      throw new Error("Invalid Product payload");
    }
    
    return parsed.data;
  };
  
  try {
    const product = await withRetry(fetchProduct, { maxRetries: 3 });
    
    // Кэшируем результат
    if (key) pdpCache.set(key, {
      data: product,
      timestamp: Date.now(),
      updatedAt: product.updated_at || undefined
    });
    
    return product;
  } catch (error) {
    // Если есть кэшированная версия, используем её даже если она устарела
    if (cached) {
      console.warn('Using stale cached product due to fetch error:', error);
      return cached.data;
    }
    throw error;
  }
}

export async function getProductOffers(productId: string): Promise<Offer[]> {
  const fetchOffers = async () => {
    // Используем product_id фильтр для получения оферов конкретного товара
    const data = await getJson<unknown>("/catalog/offers", { product_id: productId });
    const offers = extractArray(data);
    if (!offers) {
      throw new Error("Invalid offers payload");
    }

    const parsed = z.array(offerSchema).safeParse(offers);
    if (!parsed.success) {
      console.error("Invalid Offers payload:", parsed.error);
      throw new Error("Invalid Offers payload");
    }
    
    return parsed.data;
  };
  
  return withRetry(fetchOffers, { maxRetries: 3 });
}

export async function getProductReviews(productId: string, cursor?: string): Promise<ReviewsResponse> {
  const key = cacheKey(`/catalog/products/${productId}/reviews`, { cursor });
  const cached = key ? pdpCache.get(key) : undefined;
  
  // Проверяем кэш
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
    return cached.data;
  }
  
  const fetchReviews = async () => {
    const params: Record<string, string> = {};
    if (cursor) {
      params.cursor = cursor;
    }
    
    const data = await getJson<unknown>(`/catalog/products/${productId}/reviews`, params);
    
    const parsed = reviewsResponseSchema.safeParse(data);
    if (!parsed.success) {
      console.error("Invalid Reviews payload:", parsed.error);
      throw new Error("Invalid Reviews payload");
    }
    
    return parsed.data;
  };
  
  try {
    const reviews = await withRetry(fetchReviews, { maxRetries: 3 });
    
    // Кэшируем результат
    if (key) pdpCache.set(key, {
      data: reviews,
      timestamp: Date.now()
    });
    
    return reviews;
  } catch (error) {
    // Если есть кэшированная версия, используем её даже если она устарела
    if (cached) {
      console.warn('Using stale cached reviews due to fetch error:', error);
      return cached.data;
    }
    throw error;
  }
}

export class ApiResponseError extends Error {
  constructor(public readonly status: number) {
    super(`Request failed ${status}`);
  }
}

async function postJson<TRequest extends Record<string, unknown>, TResponse>(
  path: string, body: TRequest, onResponse?: (headers: Headers) => void, maxRetries = 3,
): Promise<TResponse> {
  const isBrowser = typeof window !== "undefined";
  const serverPath = path.replace(/^\//, "");
  const url = isBrowser ? new URL(`/api${path}`, window.location.origin) : new URL(serverPath, BASE_URL);
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json", 'x-requested-with': 'storefront' }
  const s = getSession()
  if (s?.token) headers['authorization'] = `Bearer ${s.token}`
  const res = await fetchWithHandling(url.toString(), {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  }, maxRetries);
  if (!res.ok) {
    throw new ApiResponseError(res.status);
  }
  onResponse?.(res.headers);
  return (await res.json()) as TResponse;
}

export async function createOrder(payload: { items: Array<Record<string, unknown>> }, onAcceptedVersion?: (version: string) => void): Promise<Order> {
  let acceptedVersion: string | undefined;
  const data = await postJson<Parameters<typeof createOrder>[0], unknown>("/orders", payload, headers => {
    acceptedVersion = readAcceptedSaleTermsVersion(headers);
  }, 0);
  const parsed = orderSchema.safeParse(data);
  if (!parsed.success) throw new Error("Invalid Order payload");
  if (acceptedVersion) onAcceptedVersion?.(acceptedVersion);
  return parsed.data;
}

export type OrdersDelta = { orders: Order[]; nextUpdatedSince?: string | null };

export async function listOrdersDelta(params: { updated_since?: string; status?: string; channel?: string; limit?: number; cursor?: string } = {}): Promise<OrdersDelta> {
  const isBrowser = typeof window !== "undefined";
  const serverPath = "/orders".replace(/^\//, "");
  const url = isBrowser ? new URL(`/api/${serverPath}`, window.location.origin) : new URL(serverPath, BASE_URL);
  for (const [k, v] of Object.entries(params)) {
    if (v != null && v !== "") url.searchParams.set(k, String(v));
  }
  const headers: Record<string, string> = { accept: 'application/json', 'x-requested-with': 'storefront' }
  const s = getSession()
  if (s?.token) headers['authorization'] = `Bearer ${s.token}`
  const res = await fetchWithHandling(url.toString(), { headers });
  if (!res.ok) throw new Error(`Request failed ${res.status}`);
  const nextUpdated = res.headers.get("x-next-updated-since");
  const data = (await res.json()) as unknown;
  const arr = z.array(orderSchema).safeParse(data);
  if (!arr.success) throw new Error("Invalid Order[] payload");
  return { orders: arr.data, nextUpdatedSince: nextUpdated };
}

export async function createPaymentIntent(amount: number): Promise<{ payment_intent: string; client_secret: string; amount: number; currency: string }>{
  return await postJson("/payments/intent", { amount });
}

export async function confirmPayment(payment_intent: string): Promise<{ payment_intent: string; status: string }>{
  return await postJson("/payments/confirm", { payment_intent });
}


async function fetchWithHandling(input: RequestInfo, init?: RequestInit, maxRetries = 3): Promise<Response> {
  let attempt = 0;
  while (true) {
    const res = await fetch(input, init);
    if (res.status === 401) {
      setSession(null);
      if (typeof window !== 'undefined') window.location.assign('/account');
      return res;
    }
    if (res.status !== 429) return res;
    attempt += 1;
    if (attempt > maxRetries) return res;
    const retryAfter = parseInt(res.headers.get('retry-after') || '0', 10);
    const delayMs = (retryAfter > 0 ? retryAfter : Math.min(2 ** attempt, 10)) * 1000;
    await new Promise((r) => setTimeout(r, delayMs));
  }
}
