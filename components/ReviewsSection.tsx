import React, { useState, useCallback } from 'react';
import useSWRInfinite from 'swr/infinite';
import { getProductReviews, Review, ReviewsResponse } from '../lib/api';
import { PrivacyPolicyLink, useStorePolicies } from './SaleTerms';

interface ReviewsSectionProps {
  productId: string;
}

const ReviewsSection: React.FC<ReviewsSectionProps> = ({ productId }) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const { legal, pending, privacy } = useStorePolicies();
  const mayRead = !pending && legal?.collectionAllowed !== false;
  const reviewsKey = (index: number, previous: ReviewsResponse | null) => {
    if (!mayRead || !isExpanded) return null;
    if (index > 0 && (!previous?.pagination.has_more || !previous.pagination.cursor)) return null;
    return ['reviews', productId, previous?.pagination.cursor, privacy?.version] as const;
  };

  // Используем SWR Infinite для ленивой загрузки отзывов
  const {
    data,
    error,
    isLoading,
    isValidating,
    size,
    setSize,
  } = useSWRInfinite<ReviewsResponse, Error, typeof reviewsKey>(
    reviewsKey,
    ([, id, cursor]) => getProductReviews(id, cursor, Boolean(legal)),
    {
      revalidateFirstPage: false,
      revalidateAll: false,
    }
  );

  const reviews = data ? data.flatMap(page => page.reviews) : [];
  const pagination = data?.[data.length - 1]?.pagination;
  const hasMore = Boolean(pagination?.has_more && pagination.cursor);
  const total = data ? data[0]?.pagination.total : 0;

  const loadMore = useCallback(() => {
    if (!isValidating && hasMore) {
      setSize(size + 1);
    }
  }, [isValidating, hasMore, setSize, size]);

  const toggleExpanded = useCallback(() => {
    setIsExpanded(!isExpanded);
  }, [isExpanded]);

  if (!mayRead) return null;
  if (!isExpanded) {
    return (
      <div className="mt-8">
        {legal && privacy && <p><PrivacyPolicyLink notice={privacy} /></p>}
        <button
          onClick={toggleExpanded}
          className="text-blue-600 hover:text-blue-800 font-medium text-lg"
          aria-expanded="false"
          aria-controls="reviews-section"
        >
          Показать отзывы {total ? `(${total})` : ''}
        </button>
      </div>
    );
  }

  return (
    <div id="reviews-section" className="mt-8">
      {legal && privacy && <p><PrivacyPolicyLink notice={privacy} /></p>}
      <div className="flex items-center justify-between mb-6">
        <h3 className="text-xl font-semibold text-gray-900">
          Отзывы {total ? `(${total})` : ''}
        </h3>
        <button
          onClick={toggleExpanded}
          className="text-gray-500 hover:text-gray-700 text-sm"
          aria-expanded="true"
        >
          Скрыть отзывы
        </button>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-md p-4 mb-6">
          <p className="text-red-800">Ошибка загрузки отзывов. Попробуйте позже.</p>
        </div>
      )}

      {isLoading && (
        <div className="text-center py-8">
          <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
          <p className="mt-2 text-gray-600">Загрузка отзывов...</p>
        </div>
      )}

      {reviews.length === 0 && !isLoading && !error && (
        <div className="text-center py-8 text-gray-500">
          <p>Пока нет отзывов об этом товаре.</p>
        </div>
      )}

      {reviews.length > 0 && (
        <div className="space-y-6">
          {reviews.map((review) => (
            <ReviewCard key={review.id} review={review} />
          ))}

          {hasMore && (
            <div className="text-center pt-6">
              <button
                onClick={loadMore}
                disabled={isValidating}
                className="bg-blue-600 text-white px-6 py-2 rounded-md hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isValidating ? 'Загрузка...' : 'Показать еще'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

interface ReviewCardProps {
  review: Review;
}

const ReviewCard: React.FC<ReviewCardProps> = ({ review }) => {
  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString('ru-RU', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  };

  const renderStars = (rating: number) => {
    return Array.from({ length: 5 }, (_, i) => (
      <span
        key={i}
        className={`text-lg ${
          i < rating ? 'text-yellow-400' : 'text-gray-300'
        }`}
      >
        ★
      </span>
    ));
  };

  return (
    <div className="bg-white border border-gray-200 rounded-lg p-6 shadow-sm">
      <div className="flex items-start justify-between mb-3">
        <div className="flex items-center space-x-3">
          <div className="flex items-center">
            {renderStars(review.rating)}
          </div>
          {review.user_name && (
            <span className="font-medium text-gray-900">
              {review.user_name}
            </span>
          )}
          {review.verified && (
            <span className="bg-green-100 text-green-800 text-xs px-2 py-1 rounded-full">
              ✓ Проверенный
            </span>
          )}
        </div>
        <time className="text-sm text-gray-500">
          {formatDate(review.created_at)}
        </time>
      </div>

      {review.title && (
        <h4 className="font-semibold text-gray-900 mb-2">
          {review.title}
        </h4>
      )}

      {review.content && (
        <div className="text-gray-700 leading-relaxed">
          {review.content}
        </div>
      )}
    </div>
  );
};

export default ReviewsSection;
