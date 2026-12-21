import { useState } from 'react'
import { SWRConfig } from 'swr'
import useSWRInfinite from 'swr/infinite'
import { getProductReviews, type Review, type ReviewsResponse } from '../lib/api'
import { PrivacyPolicyLink, useStorePolicies } from './SaleTerms'

type ReviewsSectionProps = {
  productId: string
  source?: 'shop' | 'on_prem'
}

export default function ReviewsSection({ productId, source }: ReviewsSectionProps) {
  const { legal, pending, privacy } = useStorePolicies()
  if (!productId || !source || pending || legal?.collectionAllowed === false || legal?.checkoutAllowed === false ||
      (source === 'shop' && !privacy)) return null

  return <SWRConfig key={JSON.stringify([productId, source, privacy?.version, privacy?.url])}
    value={{ provider: () => new Map() }}>
    <ReviewList productId={productId} recheck={source === 'shop'} />
  </SWRConfig>
}

function ReviewList({ productId, recheck }: { productId: string; recheck: boolean }) {
  const [expanded, setExpanded] = useState(false)
  const { privacy } = useStorePolicies()
  const pageKey = (index: number, previous: ReviewsResponse | null) => {
    const cursor = index === 0 ? undefined : previous?.pagination.cursor
    if (index > 0 && (!previous?.pagination.has_more || !cursor)) return null
    return ['published-reviews', productId, cursor] as const
  }
  const { data, error, isValidating, size, setSize } = useSWRInfinite<ReviewsResponse, Error, typeof pageKey>(
    pageKey,
    ([, id, cursor]) => getProductReviews(id, cursor ?? undefined),
    {
      revalidateAll: true,
      shouldRetryOnError: false,
      refreshInterval: recheck ? 15_000 : 0,
    },
  )

  if (error || !data?.[0]?.reviews.length) return null

  const reviews = [...new Map(data.flatMap(page => page.reviews.map(review => [review.id, review] as const))).values()]
  const pagination = data[data.length - 1].pagination
  const nextCursor = pagination.has_more && pagination.cursor
  const hasMore = Boolean(nextCursor && !data.slice(0, -1).some(page => page.pagination.cursor === nextCursor))
  const total = data[0].pagination.total

  return (
    <div className="mt-8">
      {recheck && privacy && <p><PrivacyPolicyLink notice={privacy} /></p>}
      <button type="button" onClick={() => setExpanded(value => !value)}
        className="text-blue-600 hover:text-blue-800 font-medium text-lg"
        aria-expanded={expanded} aria-controls="reviews-section">
        {expanded ? 'Скрыть отзывы' : 'Показать отзывы'}{!expanded && total ? ` (${total})` : ''}
      </button>
      <section id="reviews-section" aria-labelledby="reviews-title" hidden={!expanded}>
        {expanded && <>
          <h3 id="reviews-title" className="text-xl font-semibold text-gray-900">
            Отзывы{total ? ` (${total})` : ''}
          </h3>
          <div className="space-y-6">
            {reviews.map(review => <ReviewCard key={review.id} review={review} />)}
          </div>
          {hasMore && (
            <div className="text-center pt-6">
              <button type="button" onClick={() => void setSize(size + 1)} disabled={isValidating}
                className="bg-blue-600 text-white px-6 py-2 rounded-md hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed">
                {isValidating ? 'Загрузка…' : 'Показать еще'}
              </button>
            </div>
          )}
        </>}
      </section>
    </div>
  )
}

function ReviewCard({ review }: { review: Review }) {
  const date = new Date(review.created_at)
  return (
    <article className="bg-white border border-gray-200 rounded-lg p-6 shadow-sm" style={{ overflowWrap: 'anywhere' }}>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <span aria-label={`Оценка ${review.rating} из 5`}>
          {Array.from({ length: 5 }, (_, i) => <span key={i} aria-hidden="true"
            className={i < review.rating ? 'text-yellow-400' : 'text-gray-300'}>★</span>)}
        </span>
        {review.user_name && <span className="font-medium text-gray-900">{review.user_name}</span>}
        {review.verified && <span className="bg-green-100 text-green-800 text-xs px-2 py-1 rounded-full">Проверенный</span>}
        {!Number.isNaN(date.getTime()) && (
          <time dateTime={review.created_at} className="text-sm text-gray-500">{date.toLocaleDateString('ru-RU', {
            year: 'numeric', month: 'long', day: 'numeric',
          })}</time>
        )}
      </div>
      {review.title && <h4 className="font-semibold text-gray-900 mb-2">{review.title}</h4>}
      {review.content && <p className="text-gray-700 leading-relaxed">{review.content}</p>}
    </article>
  )
}
