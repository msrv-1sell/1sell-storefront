/**
 * Cart Client for cookie-first approach
 * 
 * Этот клиент не хранит cart_id или токены в JavaScript.
 * Все операции выполняются через BFF API routes с HttpOnly cookies.
 * Fallback режим поддерживается через query параметры.
 */

import { Cart, CartItem } from './cart';
import fetch from 'cross-fetch';

export type CartClientResponse<T> = {
  data?: T;
  error?: string;
  etag?: string;
  status: number;
};

export type ServerCartItem = {
  offer_id: string;
  qty: number;
  price?: number;
  title?: string | null;
  variant_label?: string | null;
};

export type ServerCart = {
  id: string;
  items: ServerCartItem[];
  total: number;
  discount?: number;
  applied_coupon?: string;
};

export type CartItemQuantity = Pick<ServerCartItem, 'offer_id' | 'qty'>;

export class CartClient {
  private baseUrl: string;
  private fallbackCartId?: string;

  constructor(baseUrl: string = '/api', fallbackCartId?: string) {
    this.baseUrl = baseUrl;
    this.fallbackCartId = fallbackCartId;
  }

  private async parseJsonSafe<T>(response: Response): Promise<T | undefined> {
    try {
      // В тестах моки часто реализуют только json()
      const anyRes: any = response as any;
      if (typeof anyRes.json === 'function') {
        return (await anyRes.json()) as T;
      }
      if (typeof anyRes.text === 'function') {
        const text = await anyRes.text();
        if (!text) return undefined;
        return JSON.parse(text) as T;
      }
      return undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Устанавливает cart_id для fallback режима
   */
  setFallbackCartId(cartId: string) {
    this.fallbackCartId = cartId;
  }

  /**
   * Получить корзину с сервера
   * Использует cookie-first подход, fallback на cart_id query параметр
   */
  async getCart(cartId?: string): Promise<CartClientResponse<ServerCart>> {
    try {
      // Приоритет: переданный cartId, затем fallback cartId, затем без параметров (cookie-first)
      const effectiveCartId = cartId || this.fallbackCartId;
      const url = effectiveCartId ? `${this.baseUrl}/cart?cart_id=${encodeURIComponent(effectiveCartId)}` : `${this.baseUrl}/cart`;
      
      const response = await fetch(url, {
        method: 'GET',
        credentials: 'include', // Важно для отправки cookies
        cache: 'no-store',
        headers: {
          'Accept': 'application/json',
        },
      });

      const data = response.ok ? await this.parseJsonSafe<ServerCart>(response) : undefined;
      
      return {
        data,
        etag: response.headers?.get('etag') ?? undefined,
        status: response.status,
        error: response.ok ? undefined : `HTTP ${response.status}`
      };
    } catch (error) {
      return {
        status: 500,
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }

  /**
   * Добавить товар в корзину
   * Использует cookie-first подход
   */
  async addItem(item: ServerCartItem, cartId?: string): Promise<CartClientResponse<ServerCart>> {
    try {
      const effectiveCartId = cartId || this.fallbackCartId;
      const url = effectiveCartId ? `${this.baseUrl}/cart/items?cart_id=${encodeURIComponent(effectiveCartId)}` : `${this.baseUrl}/cart/items`;
      
      const response = await fetch(url, {
        method: 'POST',
        credentials: 'include', // Важно для отправки cookies
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'Idempotency-Key': `item_${encodeURIComponent(item.offer_id)}_${Date.now()}`,
        },
        body: JSON.stringify(item),
      });

      const data = response.ok ? await this.parseJsonSafe<ServerCart>(response) : undefined;
      
      return {
        data,
        status: response.status,
        error: response.ok ? undefined : `HTTP ${response.status}`
      };
    } catch (error) {
      return {
        status: 500,
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }

  /**
   * Удалить товар из корзины
   * Использует cookie-first подход
   */
  async removeItem(offerId: string, cartId?: string): Promise<CartClientResponse<void>> {
    try {
      const effectiveCartId = cartId || this.fallbackCartId;
      const url = effectiveCartId 
        ? `${this.baseUrl}/cart/items/${encodeURIComponent(offerId)}?cart_id=${encodeURIComponent(effectiveCartId)}`
        : `${this.baseUrl}/cart/items/${encodeURIComponent(offerId)}`;
      
      const response = await fetch(url, {
        method: 'DELETE',
        credentials: 'include', // Важно для отправки cookies
        headers: {
          'Accept': 'application/json',
        },
      });

      return {
        status: response.status,
        error: response.ok ? undefined : `HTTP ${response.status}`
      };
    } catch (error) {
      return {
        status: 500,
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }

  /**
   * Обновить количество товара в корзине
   * Использует cookie-first подход
   */
  async updateItemQuantity(offerId: string, qty: number, cartId?: string): Promise<CartClientResponse<ServerCart>> {
    try {
      const effectiveCartId = cartId || this.fallbackCartId;
      const url = effectiveCartId 
        ? `${this.baseUrl}/cart/items/${encodeURIComponent(offerId)}?cart_id=${encodeURIComponent(effectiveCartId)}`
        : `${this.baseUrl}/cart/items/${encodeURIComponent(offerId)}`;
      
      const response = await fetch(url, {
        method: 'PATCH',
        credentials: 'include', // Важно для отправки cookies
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify({ qty }),
      });

      const data = response.ok ? await this.parseJsonSafe<ServerCart>(response) : undefined;
      
      return {
        data,
        status: response.status,
        error: response.ok ? undefined : `HTTP ${response.status}`
      };
    } catch (error) {
      return {
        status: 500,
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }

  /**
   * Применить промокод
   * Использует cookie-first подход
   */
  async applyPromo(code: string, cartId?: string): Promise<CartClientResponse<{ code: string; discount: number }>> {
    try {
      const effectiveCartId = cartId || this.fallbackCartId;
      const url = effectiveCartId 
        ? `${this.baseUrl}/cart/promo?cart_id=${encodeURIComponent(effectiveCartId)}`
        : `${this.baseUrl}/cart/promo`;
      
      const response = await fetch(url, {
        method: 'POST',
        credentials: 'include', // Важно для отправки cookies
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify({ code }),
      });

      const data = response.ok ? await this.parseJsonSafe<{ code: string; discount: number }>(response) : undefined;
      
      return {
        data,
        status: response.status,
        error: response.ok ? undefined : `HTTP ${response.status}`
      };
    } catch (error) {
      return {
        status: 500,
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }

  /**
   * Очистить корзину
   * Использует cookie-first подход
   */
  async clearCart(etag: string): Promise<CartClientResponse<void>> {
    try {
      const response = await fetch(`${this.baseUrl}/cart`, {
        method: 'DELETE',
        credentials: 'include', // Важно для отправки cookies
        headers: {
          'Accept': 'application/json',
          'If-Match': etag,
          'X-Requested-With': 'storefront',
        },
      });

      return {
        status: response.status,
        error: response.ok ? undefined : `HTTP ${response.status}`
      };
    } catch (error) {
      return {
        status: 500,
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }

  /**
   * Объединить корзину с пользователем
   * Используется при логине для переноса анонимной корзины в пользовательскую
   */
  async mergeCartWithUser(userEmail: string, cartId?: string): Promise<CartClientResponse<void>> {
    try {
      const effectiveCartId = cartId || this.fallbackCartId;
      const url = effectiveCartId 
        ? `${this.baseUrl}/cart/merge?cart_id=${encodeURIComponent(effectiveCartId)}`
        : `${this.baseUrl}/cart/merge`;
      
      const response = await fetch(url, {
        method: 'POST',
        credentials: 'include', // Важно для отправки cookies
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify({ user: userEmail }),
      });

      return {
        status: response.status,
        error: response.ok ? undefined : `HTTP ${response.status}`
      };
    } catch (error) {
      return {
        status: 500,
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }
}

/**
 * Класс ошибок корзины
 */
export class CartError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
    this.name = 'CartError';
  }
}

/**
 * Устаревшие функции для обратной совместимости
 * @deprecated Используйте CartClient вместо этих функций
 */

/**
 * @deprecated Используйте cartClient.mergeCartWithUser()
 */
export async function mergeCartWithUser(userEmail: string): Promise<void> {
  const response = await cartClient.mergeCartWithUser(userEmail);
  if (response.error) {
    throw new CartError(response.error, response.status);
  }
}

/**
 * @deprecated Используйте cartClient.applyPromo()
 */
export async function applyPromo(code: string): Promise<{ code: string; discount: number }> {
  const response = await cartClient.applyPromo(code);
  if (response.error) {
    throw new CartError(response.error, response.status);
  }
  return response.data!;
}

// Экспортируем экземпляр по умолчанию
export const cartClient = new CartClient();
