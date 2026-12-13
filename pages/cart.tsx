import { useCart } from "../lib/cart_context";
import { Container } from "../components/Container";
import { Button } from "../components/Button";
import Head from "next/head";
import { useMemo, useState } from "react";
import { applyPromo, CartError } from "../lib/cart_client";
import { useToast } from "../lib/toast";
import Header from "../components/Header";

export default function CartPage() {
  const { cart, update, remove, clear, isLoading } = useCart();
  const { show } = useToast();
  const items = cart.items;
  const total = useMemo(() => cart.total ?? items.reduce((s, i) => s + (i.price || 0) * i.qty, 0), [cart, items]);
  const [promo, setPromo] = useState("");
  const [discount, setDiscount] = useState<number>(0);
  const [promoLoading, setPromoLoading] = useState(false);
  const finalTotal = Math.max(0, total - discount);

  return (
    <>
      <Head>
        <title>Корзина — 1sell</title>
        <meta name="description" content="Содержимое вашей корзины" />
        <link rel="canonical" href="/cart" />
      </Head>
      
      <Header />
      
      <Container>
        <h1>Корзина</h1>
      {items.length === 0 ? (
        <p>Корзина пуста</p>
      ) : (
        <div className="sf-card" style={{ display: "grid", gap: 12 }}>
          {items.map((i) => (
            <div key={i.productId} style={{ display: "grid", gridTemplateColumns: "1fr auto auto auto", gap: 8, alignItems: "center" }}>
              <div>
                <div style={{ fontWeight: 600 }}>{i.title}</div>
                {i.variantLabel && <div style={{ color: '#475569', fontSize: 14 }}>{i.variantLabel}</div>}
                {typeof i.price === "number" ? <small>{i.price} ₽ за шт.</small> : null}
              </div>
              <input
                type="number"
                min={1}
                max={999}
                value={i.qty}
                onChange={(e) => update(i.productId, Math.max(1, Math.min(999, parseInt(e.target.value || "1", 10))))}
                aria-label={`Количество для ${i.title}${i.variantLabel ? `, ${i.variantLabel}` : ''}`}
                style={{ width: 72 }}
                disabled={isLoading}
              />
              <div style={{ textAlign: "right", minWidth: 100 }}>
                {typeof i.price === "number" ? (i.price * i.qty).toFixed(2) : "—"} ₽
              </div>
              <Button onClick={() => remove(i.productId)} disabled={isLoading}>
                {isLoading ? 'Удаление...' : 'Удалить'}
              </Button>
            </div>
          ))}
          <div style={{ display: "flex", gap: 8, alignItems: 'center' }}>
            <input 
              value={promo} 
              onChange={(e) => setPromo(e.target.value)} 
              placeholder="Промокод" 
              aria-label="Промокод"
              disabled={promoLoading || isLoading}
            />
            <Button 
              onClick={async () => { 
                setPromoLoading(true);
                try { 
                  const r = await applyPromo(promo); 
                  setDiscount(r.discount);
                  if (r.discount > 0) {
                    show({ type: 'success', text: `Промокод применён! Скидка: ${r.discount.toFixed(2)} ₽` });
                  }
                } catch (e) { 
                  setDiscount(0);
                  if (e instanceof CartError) {
                    show({ type: 'error', text: e.message });
                  } else {
                    show({ type: 'error', text: 'Ошибка при применении промокода' });
                  }
                } finally {
                  setPromoLoading(false);
                }
              }}
              disabled={promoLoading || isLoading || !promo.trim()}
            >
              {promoLoading ? 'Применение...' : 'Применить'}
            </Button>
            {discount > 0 && <small style={{ color: '#16a34a' }}>Скидка: {discount.toFixed(2)} ₽</small>}
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", borderTop: "1px solid #e5e7eb", paddingTop: 12 }}>
            <div style={{ fontWeight: 600 }}>Итого</div>
            <div style={{ fontWeight: 700 }}>{finalTotal.toFixed(2)} ₽</div>
          </div>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <Button onClick={() => clear()} disabled={isLoading}>Очистить</Button>
            <a 
              href="/checkout" 
              className={`sf-button sf-button--primary ${isLoading ? 'sf-button--disabled' : ''}`}
              aria-label="Перейти к оформлению"
              style={{ pointerEvents: isLoading ? 'none' : 'auto', opacity: isLoading ? 0.6 : 1 }}
            >
              Оформить заказ
            </a>
          </div>
        </div>
      )}
      </Container>
    </>
  );
}
