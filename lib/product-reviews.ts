import { z } from 'zod'

export const reviewSchema = z.object({
  id: z.string().min(1),
  product_id: z.string(),
  rating: z.number().min(1).max(5),
  title: z.string().optional(),
  content: z.string().optional(),
  user_name: z.string().optional(),
  created_at: z.string(),
  verified: z.boolean().optional(),
})

export const reviewsResponseSchema = z.object({
  reviews: z.array(reviewSchema),
  pagination: z.object({
    cursor: z.string().nullish(),
    has_more: z.boolean(),
    total: z.number().int().nonnegative().optional(),
  }),
})

export type Review = z.infer<typeof reviewSchema>
export type ReviewsResponse = z.infer<typeof reviewsResponseSchema>

const coreReview = reviewSchema.pick({ id: true, product_id: true, title: true }).extend({
  rating: z.number().int().min(1).max(5),
  created_at: z.iso.datetime({ offset: true }),
  body: z.string().optional(),
  author: z.object({ display_name: z.string() }).optional(),
})

const corePage = z.object({ items: z.array(coreReview), next_cursor: z.string().nullish() })

export function readProductReviews(raw: unknown, productId: string): ReviewsResponse {
  const page = corePage.safeParse(raw)
  const result = page.success ? {
    reviews: page.data.items.map(({ body, author, ...review }) => ({
      ...review,
      content: body,
      user_name: author?.display_name,
    })),
    pagination: { has_more: Boolean(page.data.next_cursor), cursor: page.data.next_cursor ?? undefined },
  } : reviewsResponseSchema.parse(raw)
  if (result.reviews.some(review => review.product_id !== productId)) throw new Error('Reviews unavailable')
  return result
}
