import type { GalleryMedia } from './catalog-data';

type MediaSource = { gallery?: GalleryMedia[]; images?: string[] };

function photos(urls: string[] = []): GalleryMedia[] {
  return urls.map(url => ({ kind: 'image', url }));
}

export function productMedia(product?: MediaSource & { primary_image_url?: string | null }, variant?: MediaSource): GalleryMedia[] {
  const variantItems = variant?.gallery?.length ? variant.gallery : photos(variant?.images);
  const productItems = product?.gallery?.length ? product.gallery : photos(product?.images);
  const cover = product?.primary_image_url;
  const byUrl = new Map<string, GalleryMedia>();

  for (const item of [...variantItems, ...productItems, ...photos(cover ? [cover] : [])]) {
    if (!item.url) continue;
    const first = byUrl.get(item.url);
    if (!first) byUrl.set(item.url, item);
    else if (first.kind === 'image' && item.kind === 'image' && !first.alt && item.alt) {
      byUrl.set(item.url, { ...first, alt: item.alt });
    }
  }
  return [...byUrl.values()];
}
