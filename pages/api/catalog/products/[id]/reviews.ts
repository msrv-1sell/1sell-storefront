import { readProductReviews } from '../../../../../lib/product-reviews'
import { withStore } from '../../../../../lib/server/store-api'
import { publishedReviewsStatus } from '../../../../../lib/server/published-reviews'
import { legalMode } from '../../../../../lib/server/store-legal'
import { hasStorefrontCheckoutAdmission } from '../../../../../lib/server/sale-terms'

export default withStore(async (req, res, store) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).end()
  }
  const source = publishedReviewsStatus(store)
  if (source === 'forbidden') return res.status(403).json({ error: 'store_legal_unavailable' })
  if (source === 'disabled') return res.status(404).json({ error: 'reviews_unavailable' })

  const { id, cursor, limit } = req.query
  if (typeof id !== 'string' || !id || id === '.' || id === '..') {
    return res.status(400).json({ error: 'product_id_required' })
  }
  if ((cursor !== undefined && typeof cursor !== 'string') ||
      (limit !== undefined && (typeof limit !== 'string' || !/^\d{1,3}$/.test(limit) || +limit < 1 || +limit > 200))) {
    return res.status(400).json({ error: 'reviews_pagination_invalid' })
  }

  if (legalMode() === 'required' && !(await hasStorefrontCheckoutAdmission(store))) {
    return res.status(403).json({ error: 'store_legal_unavailable' })
  }

  try {
    const base = store.coreBase('http://localhost:8080/api/v1/')
    const url = new URL(`catalog/products/${encodeURIComponent(id)}/reviews`, base.endsWith('/') ? base : base + '/')
    if (cursor) url.searchParams.set('cursor', cursor)
    if (limit) url.searchParams.set('limit', limit)
    const upstream = await store.fetchCore(url.toString(), {
      headers: { accept: 'application/json' }, cache: 'no-store', redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    })
    if (upstream.status === 403) return res.status(403).json({ error: 'store_legal_unavailable' })
    if (upstream.status === 404) return res.status(404).json({ error: 'reviews_not_found' })
    if (!upstream.ok) throw new Error('Reviews unavailable')
    return res.json(readProductReviews(await upstream.json(), id))
  } catch {
    console.error('catalog.product_reviews.upstream_failed')
    return res.status(503).json({ error: 'upstream_failed' })
  }
})
