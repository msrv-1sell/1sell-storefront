import { z } from 'zod';

export type GalleryMedia = { kind: 'image' | 'video'; url: string; alt?: string | null };

const galleryMediaSchema = z.object({
  kind: z.enum(['image', 'video']),
  url: z.string(),
  alt: z.string().trim().refine(value => [...value].length <= 300).nullish().catch(null),
}).transform(({ kind, url, alt }): GalleryMedia => kind === 'image' && alt !== undefined ? { kind, url, alt } : { kind, url });
const specificationScalar = z.union([z.string(), z.number(), z.boolean()]);
const specificationsSchema = z.record(z.string(), z.union([specificationScalar, z.array(specificationScalar)]));

export const productSchema = z.object({
  id: z.string().optional(),
  external_id: z.string().nullish(),
  title: z.string(),
  published_reviews: z.enum(['shop', 'on_prem']).optional().catch(undefined),
  description: z.string().nullish(),
  description_html: z.string().nullish(),
  description_md: z.string().nullish(),
  brand: z.string().nullish(),
  category: z.string().optional().nullable(),
  primary_category_path: z.string().optional().nullable(),
  parent_category: z.string().optional().nullable(),
  category_path: z.array(z.string()).optional(),
  images: z.array(z.string()).optional(),
  gallery: z.array(galleryMediaSchema).optional(),
  primary_image_url: z.string().optional().nullable(),
  attributes: z.record(z.string(), z.any()).nullish(),
  specifications: specificationsSchema.optional(),
  updated_at: z.string().optional().nullable(),
  min_price: z.object({
    amount: z.number(),
    currency: z.string().default('RUB'),
  }).optional().nullable(),
}).passthrough();

export type Product = z.infer<typeof productSchema>;

export const offerSchema = z.object({
  id: z.string().optional(),
  product_id: z.string().optional(),
  sku: z.string().optional(),
  in_stock: z.boolean().optional(),
  available_quantity: z.number().nonnegative().optional(),
  updated_at: z.string().optional().nullable(),
  price: z.object({
    offer_id: z.string(),
    price_type: z.string(),
    amount: z.number(),
    currency: z.string().default('RUB'),
    vat: z.number().optional(),
    valid_from: z.string().optional(),
    valid_to: z.string().optional(),
    updated_at: z.string().optional().nullable(),
  }).nullish(),
  description_md: z.string().nullish(),
  description_html: z.string().nullish(),
  images: z.array(z.string()).optional(),
  gallery: z.array(galleryMediaSchema).optional(),
  videos: z.array(z.union([z.string(), z.object({
    url: z.string(),
    title: z.string().optional(),
    thumbnail: z.string().optional(),
    platform: z.enum(['youtube', 'vimeo', 'direct']).optional(),
  })])).optional(),
  attributes: z.record(z.string(), z.any()).optional().nullable(),
  specifications: specificationsSchema.optional(),
}).passthrough();

export type Offer = z.infer<typeof offerSchema>;

const publicOffers = z.array(offerSchema.strip());
export const publicProductDetailSchema = productSchema.omit({ published_reviews: true }).strip().extend({ offers: publicOffers.optional() });
export const publicOffersResponseSchema = z.union([
  publicOffers,
  z.object({
    items: publicOffers.optional(),
    results: publicOffers.optional(),
    data: publicOffers.optional(),
    total: z.number().optional(),
  }).refine(payload => payload.items !== undefined || payload.results !== undefined || payload.data !== undefined),
]);
