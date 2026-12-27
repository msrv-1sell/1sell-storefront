import { useCart } from "../lib/cart_context";
import { Container } from "../components/Container";
import { Button } from "../components/Button";
import Head from "next/head";
import { useMemo, useState } from "react";
import { applyPromo, CartError } from "../lib/cart_client";
import { useToast } from "../lib/toast";
import Header from "../components/Header";
import { useI18n } from "../lib/i18n";
import { formatMoney } from "../lib/money";

const copy = {
  ru: {
    description: 'Содержимое вашей корзины', empty: 'Корзина пуста',
    each: 'за шт.', quantityFor: 'Количество для', removing: 'Удаление...', remove: 'Удалить',
    promoCode: 'Промокод', applying: 'Применение...', apply: 'Применить',
    promoApplied: 'Промокод применён!', discount: 'Скидка', promoFailed: 'Ошибка при применении промокода',
    total: 'Итого', clear: 'Очистить', checkoutLabel: 'Перейти к оформлению', checkout: 'Оформить заказ',
  },
  en: {
    description: 'Items in your cart', empty: 'Your cart is empty',
    each: 'each', quantityFor: 'Quantity for', removing: 'Removing…', remove: 'Remove',
    promoCode: 'Promo code', applying: 'Applying…', apply: 'Apply',
    promoApplied: 'Promo code applied.', discount: 'Discount', promoFailed: 'Could not apply the promo code',
    total: 'Total', clear: 'Clear', checkoutLabel: 'Proceed to checkout', checkout: 'Checkout',
  },
};

export default function CartPage() {
  const { cart, update, remove, clear, isLoading } = useCart();
  const { show } = useToast();
  const { lang, t } = useI18n();
  const labels = copy[lang];
  const items = cart.items;
  const total = useMemo(() => cart.total ?? items.reduce((s, i) => s + (i.price || 0) * i.qty, 0), [cart, items]);
  const [promo, setPromo] = useState("");
  const [discount, setDiscount] = useState<number>(0);
  const [promoLoading, setPromoLoading] = useState(false);
  const finalTotal = Math.max(0, total - discount);
  const legacyPricing = cart.money === undefined;

  return (
    <>
      <Head>
        <title>{`${t('cart')} — 1sell`}</title>
        <meta name="description" content={labels.description} />
        <link rel="canonical" href="/cart" />
      </Head>
      
      <Header />
      
      <Container>
        <h1>{t('cart')}</h1>
      {items.length === 0 ? (
        <p>{labels.empty}</p>
      ) : (
        <div className="sf-card" style={{ display: "grid", gap: 12 }}>
          {items.map((i) => (
            <div key={i.productId} className="cart-item-row">
              <div>
                <div style={{ fontWeight: 600 }}>{i.title}</div>
                {i.variantLabel && <div style={{ color: '#475569', fontSize: 14 }}>{i.variantLabel}</div>}
                {legacyPricing && typeof i.price === "number" && <small>{i.price} ₽ {labels.each}</small>}
                {!legacyPricing && i.unitMoney && <small>{formatMoney(i.unitMoney)} {labels.each}</small>}
              </div>
              <input
                type="number"
                min={1}
                max={999}
                value={i.qty}
                onChange={(e) => update(i.productId, Math.max(1, Math.min(999, parseInt(e.target.value || "1", 10))))}
                aria-label={`${labels.quantityFor} ${i.title}${i.variantLabel ? `, ${i.variantLabel}` : ''}`}
                style={{ width: 72 }}
                disabled={isLoading}
              />
              <div className="cart-item-total">
                {legacyPricing ? `${typeof i.price === "number" ? (i.price * i.qty).toFixed(2) : "—"} ₽`
                  : i.lineMoney ? formatMoney(i.lineMoney) : '—'}
              </div>
              <Button onClick={() => remove(i.productId)} disabled={isLoading}>
                {isLoading ? labels.removing : labels.remove}
              </Button>
            </div>
          ))}
          {legacyPricing && <div className="cart-promo">
            <input 
              value={promo} 
              onChange={(e) => setPromo(e.target.value)} 
              placeholder={labels.promoCode}
              aria-label={labels.promoCode}
              disabled={promoLoading || isLoading}
            />
            <Button 
              onClick={async () => { 
                setPromoLoading(true);
                try { 
                  const r = await applyPromo(promo); 
                  setDiscount(r.discount);
                  if (r.discount > 0) {
                    show({ type: 'success', text: `${labels.promoApplied} ${labels.discount}: ${r.discount.toFixed(2)} ₽` });
                  }
                } catch (e) { 
                  setDiscount(0);
                  if (e instanceof CartError && lang === 'ru') {
                    show({ type: 'error', text: e.message });
                  } else {
                    show({ type: 'error', text: labels.promoFailed });
                  }
                } finally {
                  setPromoLoading(false);
                }
              }}
              disabled={promoLoading || isLoading || !promo.trim()}
            >
              {promoLoading ? labels.applying : labels.apply}
            </Button>
            {discount > 0 && <small style={{ color: '#16a34a' }}>{labels.discount}: {discount.toFixed(2)} ₽</small>}
          </div>}
          <div style={{ display: "flex", justifyContent: "space-between", borderTop: "1px solid #e5e7eb", paddingTop: 12 }}>
            <div style={{ fontWeight: 600 }}>{labels.total}</div>
            <div className="cart-total" style={{ fontWeight: 700 }}>
              {legacyPricing ? `${finalTotal.toFixed(2)} ₽` : cart.money ? formatMoney(cart.money) : '—'}
            </div>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "flex-end" }}>
            <Button onClick={() => clear()} disabled={isLoading}>{labels.clear}</Button>
            <a 
              href="/checkout" 
              className={`sf-button sf-button--primary ${isLoading ? 'sf-button--disabled' : ''}`}
              aria-label={labels.checkoutLabel}
              style={{ pointerEvents: isLoading ? 'none' : 'auto', opacity: isLoading ? 0.6 : 1 }}
            >
              {labels.checkout}
            </a>
          </div>
        </div>
      )}
      </Container>
    </>
  );
}
