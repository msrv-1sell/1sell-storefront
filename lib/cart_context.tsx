import { createContext, useContext, useEffect, useMemo, useState, useCallback, useRef } from "react";
import { Cart, addToCart, removeFromCart, setQty, recalc } from "./cart";
import { cartClient, type CartItemQuantity, type ServerCart } from "./cart_client";
import { useToast } from "./toast";
import { canOrderOffer } from "./api";
import { readMoney } from "./money";

type CartAddition = { title: string; qty?: number; price?: number } & ({ productId: string } | { offerId: string });

type CartContextValue = {
  cart: Cart;
  add: (item: CartAddition) => Promise<void>;
  remove: (productId: string) => Promise<void>;
  update: (productId: string, qty: number) => Promise<void>;
  clear: (expected?: readonly CartItemQuantity[]) => Promise<void>;
  refresh: () => Promise<void>;
  isLoading: boolean;
};

const Ctx = createContext<CartContextValue | null>(null);

function storefrontCart(cart: ServerCart): Cart {
  const items = cart.items.map(item => ({
    productId: item.offer_id,
    title: item.title || 'Товар недоступен',
    variantLabel: item.variant_label ?? undefined,
    qty: item.qty,
    price: item.price,
    unitMoney: readMoney(item.unit_money),
    lineMoney: readMoney(item.line_money),
  }));
  return recalc({ items, money: 'money' in cart ? readMoney(cart.money) : undefined });
}

function pendingCart(cart: Cart) {
  return cart.money === undefined ? cart : {
    ...cart, money: null,
    items: cart.items.map(item => ({ ...item, unitMoney: null, lineMoney: null })),
  };
}

export function CartProvider({ children, enabled = true }: { children: React.ReactNode; enabled?: boolean }) {
  const [cart, setCart] = useState<Cart>({ items: [] });
  const [isLoading, setIsLoading] = useState(false);
  const { show } = useToast();
  const cartRef = useRef<Cart>({ items: [] });
  const readSequence = useRef(0);
  useEffect(() => { cartRef.current = cart; }, [cart]);

  const loadCartFromServer = useCallback(async () => {
    if (!enabled) return;
    const sequence = ++readSequence.current;
    try {
      const response = await cartClient.getCart();
      if (readSequence.current === sequence && response.data) setCart(storefrontCart(response.data));
    } catch (e) {
      console.error('Failed to load cart from server:', e);
    }
  }, [enabled]);

  // Всегда загружаем корзину при инициализации (HttpOnly cookie недоступно из JS)
  useEffect(() => {
    if (!enabled) {
      readSequence.current++;
      setCart({ items: [] });
      setIsLoading(false);
      return;
    }
    let cancelled = false;
    setIsLoading(true);
    loadCartFromServer().catch(() => {
      /* ошибки уже залогированы внутри */
    }).finally(() => {
      if (!cancelled) {
        setIsLoading(false);
      }
    });
    return () => {
      cancelled = true;
      readSequence.current++;
    };
  }, [enabled, loadCartFromServer]);

  const value = useMemo<CartContextValue>(() => ({
    cart,
    isLoading,
    refresh: async () => {
      setCart(pendingCart);
      setIsLoading(true);
      try {
        await loadCartFromServer();
      } finally {
        setIsLoading(false);
      }
    },
    add: async (item) => {
      if (!enabled) return;
      setIsLoading(true);

      const { title, qty = 1 } = item;
      const productId = 'offerId' in item ? undefined : item.productId;
      let offerId = 'offerId' in item ? item.offerId : item.productId;
      let { price } = item;
      let prevCart: Cart | null = null;
      let prevQty = 0;

      try {
        // 0) Не генерируем cart_id на фронте — Core создаёт корзину сам

        // 1) Сначала разрешаем offerId и price (до оптимистичного апдейта)
        if (productId !== undefined && typeof window !== 'undefined') {
          try {
            const res = await fetch(`/api/catalog/offers?product_id=${encodeURIComponent(productId)}`);
            if (res.ok) {
              const offers = await res.json();
              if (Array.isArray(offers) && offers.length > 0) {
                const available = offers.find(offer => canOrderOffer(offer, qty));
                if (!available) {
                  show({ type: 'error', text: 'Товар в нужном количестве сейчас недоступен' });
                  return;
                }
                offerId = available.id || available.sku || productId;
                price = available.price?.amount ?? price;
              }
            }
          } catch (e) {
            console.warn('Failed to load offers for product:', productId, e);
          }
        }

        // 2) Снимем актуальный снапшот до оптимизма (через ref, т.к. setState асинхронный)
        prevCart = cartRef.current;
        prevQty = prevCart.items.find(i => i.productId === offerId)?.qty || 0;

        // 3) Оптимистичный апдейт по offerId с итоговым qty
        readSequence.current++;
        setCart((c) => {
          const currentQty = (c.items.find(i => i.productId === offerId)?.qty || 0);
          const nextQty = currentQty + qty;
          const next = setQty(addToCart({ items: c.items.filter(i=>i.productId!==offerId) }, { productId: offerId, title, qty: nextQty, price }), offerId, nextQty);
          return pendingCart({ ...next, money: c.money });
        });

        // 4) Серверный вызов — qty как ИТОГОВОЕ количество (по контракту Core idempotent by offer_id)
        const body: any = { offer_id: offerId, qty: prevQty + qty };
        if (price != null) body.price = price;        // не отправляем undefined
        if (title) body.title = title;

        const response = await cartClient.addItem(body);

        if (response.error) {
          throw new Error(response.error);
        }
        if (!response.data) {
          // многие API возвращают пустой body на успех — не считаем это ошибкой
          // просто синхронизируем состояние с сервером
        }

        await loadCartFromServer();
        show({ type: 'success', text: 'Добавлено в корзину' });
      } catch (e) {
        console.error('Failed to add item to cart:', e);
        show({ type: 'error', text: 'Ошибка при добавлении в корзину' });

        // 5) Чистый откат: возвращаем весь предыдущий снапшот,
        // чтобы не ловить расхождения offerId/productId
        if (prevCart?.money !== undefined) {
          await loadCartFromServer();
        } else if (prevCart) {
          setCart(prevCart);
        } else {
          // на всякий — откат только по offerId
          setCart((c) => {
            const item = c.items.find(i => i.productId === offerId);
            if (item && item.qty > qty) {
              return setQty(c, offerId, item.qty - qty);
            }
            return removeFromCart(c, offerId);
          });
        }
      } finally {
        setIsLoading(false);
      }
    },
    remove: async (productId) => {
      if (!enabled) return;
      // Сохраняем для возможного отката
      const prevItem = cart.items.find(i => i.productId === productId);
      
      // Оптимистичное обновление UI
      readSequence.current++;
      setCart((c) => pendingCart({ ...removeFromCart(c, productId), money: c.money }));
      setIsLoading(true);

      try {
        // Используем productId как offerId для удаления
        const response = await cartClient.removeItem(productId);
        if (!response.error) {
          show({ type: 'success', text: 'Товар удален из корзины' });
          // Перезагружаем корзину с сервера после успешного удаления
          await loadCartFromServer();
        } else {
          throw new Error(response.error);
        }
      } catch (e) {
        console.error('Failed to remove item from cart:', e);
        show({ type: 'error', text: 'Ошибка при удалении из корзины' });
        // Откатываем удаление при ошибке
        if (cart.money !== undefined) {
          await loadCartFromServer();
        } else if (prevItem) {
          setCart((c) => addToCart(c, prevItem));
        }
      } finally {
        setIsLoading(false);
      }
    },
    update: async (productId, qty) => {
      if (!enabled) return;
      // Сохраняем для возможного отката
      const prevQty = cart.items.find(i => i.productId === productId)?.qty || 0;
      
      // Оптимистичное обновление UI
      readSequence.current++;
      setCart((c) => pendingCart(setQty(c, productId, qty)));
      setIsLoading(true);

      try {
        const response = await cartClient.updateItemQuantity(productId, qty);
        if (!response.error) {
          show({ type: 'success', text: 'Количество обновлено' });
          // Перезагружаем корзину с сервера после успешного обновления
          await loadCartFromServer();
        } else {
          throw new Error(response.error);
        }
      } catch (e) {
        console.error('Failed to update item quantity:', e);
        show({ type: 'error', text: 'Ошибка при изменении количества' });
        // Откатываем изменение при ошибке
        if (cart.money !== undefined) await loadCartFromServer();
        else setCart((c) => setQty(c, productId, prevQty));
      } finally {
        setIsLoading(false);
      }
    },
    clear: async (expected = cart.items.map(item => ({ offer_id: item.productId, qty: item.qty }))) => {
      if (!enabled) return;
      setIsLoading(true);
      try {
        const { data, etag, error } = await cartClient.getCart();
        if (!data || !etag) throw new Error(error || 'Версия корзины недоступна');

        const quantities = new Map(expected.map(item => [item.offer_id, item.qty]));
        if (data.items.length !== quantities.size || data.items.some(item => quantities.get(item.offer_id) !== item.qty)) {
          setCart(storefrontCart(data));
          show({ type: 'error', text: 'Корзина изменилась и сохранена' });
          return;
        }
        const response = await cartClient.clearCart(etag);
        if (response.status === 409) {
          await loadCartFromServer();
          show({ type: 'error', text: 'Корзина изменилась и сохранена' });
          return;
        }
        if (response.status !== 204) throw new Error(response.error || `HTTP ${response.status}`);

        readSequence.current++;
        setCart({ items: [], money: cart.money === undefined ? undefined : null });
        show({ type: 'success', text: 'Корзина очищена' });
      } catch (e) {
        console.error('Failed to clear cart:', e);
        show({ type: 'error', text: 'Ошибка при очистке корзины' });
      } finally {
        setIsLoading(false);
      }
    },
  }), [cart, enabled, isLoading, loadCartFromServer, show]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCart(): CartContextValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("CartProvider is required");
  return v;
}
