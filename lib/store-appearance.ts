import { z } from 'zod';

export function storefrontMediaPath(value: string | null | undefined): string | null {
  if (!value || value.length > 1024 || !/^\/media\/[^\s\\?#]+$/.test(value) ||
      /%(?:2f|5c|0a|0d|00)/i.test(value)) return null;
  const parsed = new URL(value, 'https://storefront.invalid');
  return parsed.pathname === value ? value : null;
}

const nullableText = (limit: number) => z.string().max(limit).nullish().transform(value => value ?? null);
const media = z.string().nullish().transform(storefrontMediaPath);
const appearanceSchema = z.object({
  theme: z.enum(['classic', 'soft']).default('classic'),
  accent: z.string().regex(/^#[0-9a-f]{6}$/i).default('#2563eb'),
  brand: nullableText(100),
  headline: nullableText(100),
  description: nullableText(320),
  logo_url: media,
  cover_url: media,
  navigation: z.array(z.object({
    target: z.enum(['home', 'catalog', 'account']),
    label: z.string().min(1).max(32),
  })).max(3).default([]),
  storefront_id: z.string().nullish(),
  storefront_version: z.string().nullish(),
});

export const publicAppearanceSchema = z.object({
  version: z.string().nullable(),
  settings: appearanceSchema.nullable(),
  layout: z.unknown().optional().transform(value => value === 'editorial' ? 'editorial' as const : 'standard' as const),
});

export type PublicAppearance = z.infer<typeof publicAppearanceSchema>;
export type StoreAppearance = NonNullable<PublicAppearance['settings']>;
export const standardAppearance: PublicAppearance = { version: null, settings: null, layout: 'standard' };
