import type { GetServerSideProps } from "next";
import { SaleTermsConsent, SellerTerms } from "../components/SaleTerms";
import { formatSaleAmount, SaleTermsState } from "../lib/sale-terms";
import { storeSaleTerms } from "../lib/server/sale-terms";
import { createStoreApi } from "../lib/server/store-api";
import { resolveStoreWithCore } from "../lib/server/store-domain";
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { createOrder, Order, createPaymentIntent, confirmPayment } from "../lib/api";
import { useRouter } from "next/router";
import { useCart } from "../lib/cart_context";
import { getSession, setSession } from "../lib/session";
import Header from "../components/Header";
import { useAddressConfig } from "../lib/hooks/useAddressConfig";
import { AddressAutocompleteInput, AddressSuggestion } from "../components/AddressAutocompleteInput";
import { AddressForm } from "../components/AddressForm";
import {
  mapAddressSuggestionToOrder,
  formValueToUserAddressPayload,
  normalizeUserAddress,
  userAddressToOrder,
  formatAddressForDisplay,
  UserAddress,
  AddressFormValue,
} from "../lib/address-utils";

const humanizeBackendError = (message: string | null | undefined, fallback: string): string => {
  const normalized = message?.toString().trim().toLowerCase()
  if (!normalized) return fallback

  if (normalized.includes('internal_server_error')) {
    return 'Сервис подсказок временно недоступен. Попробуйте позже или заполните адрес вручную.'
  }

  if (normalized === 'authentication_required') {
    return 'Для использования сохранённых адресов войдите заново.'
  }

  if (normalized === 'core api unavailable') {
    return 'Core API недоступен. Попробуйте позже.'
  }

  return message ?? fallback
}

const resolveErrorMessage = (payload: any, fallback: string): string => {
  if (!payload || (typeof payload === 'string' && payload.trim().length === 0)) {
    return fallback;
  }

  if (typeof payload === 'string') {
    return humanizeBackendError(payload, fallback);
  }

  if (typeof payload?.detail === 'string') {
    return humanizeBackendError(payload.detail, fallback);
  }

  if (typeof payload?.message === 'string' && payload.message.trim().length > 0) {
    return humanizeBackendError(payload.message, fallback);
  }

  const err = payload?.error;
  if (typeof err === 'string' && err.trim().length > 0) {
    return humanizeBackendError(err, fallback);
  }

  if (err && typeof err === 'object') {
    if (typeof err.message === 'string' && err.message.trim().length > 0) {
      return humanizeBackendError(err.message, fallback);
    }
    if (err.code) {
      const code = String(err.code).trim();
      const message = typeof err.message === 'string' ? err.message.trim() : '';
      return humanizeBackendError([code, message].filter(Boolean).join(': '), fallback);
    }
  }

  return fallback;
};

type CheckoutProps = { saleTerms?: SaleTermsState; saas?: boolean };

export const getServerSideProps: GetServerSideProps<CheckoutProps> = async ({ req, res }) => {
  res.setHeader("Cache-Control", "private, no-store");
  const store = await resolveStoreWithCore(req?.headersDistinct?.host ?? req?.headers.host);
  if (!store) return { notFound: true };
  return { props: { saas: Boolean(store.hostname), saleTerms: await storeSaleTerms(createStoreApi(store)) } };
};

export default function CheckoutPage({ saleTerms, saas }: CheckoutProps) {
  const [acceptedTerms, setAcceptedTerms] = useState<string>();
  const [manualAddress, setManualAddress] = useState(false);
  const [deliveryChoice, setDeliveryChoice] = useState<'delivery' | 'pickup'>();
  const terms = saleTerms?.terms;
  const options = saas ? terms?.shipping : undefined;
  const fulfillmentMethod = options && (deliveryChoice ?? (options.delivery ? 'delivery' : 'pickup'));
  const needsAddress = fulfillmentMethod !== 'pickup';
  const termsKey = terms ? JSON.stringify([terms.tenantId, terms.version]) : undefined;
  const accepted = termsKey !== undefined && acceptedTerms === termsKey;
  const termsReady = !saleTerms?.required || accepted;
  const router = useRouter();
  const { cart, clear, isLoading: cartLoading } = useCart();
  const orderAttempt = useRef<string | null>(null);
  const submittingOrder = useRef(false);
  const [result, setResult] = useState<Order | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [paymentIntent, setPaymentIntent] = useState<string | null>(null);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [redirectToken, setRedirectToken] = useState<string | null>(null);
  const [paymentStatus, setPaymentStatus] = useState<string | null>(null);
  const [providerStatus, setProviderStatus] = useState<string | null>(null);
  const [providerMessage, setProviderMessage] = useState<string | null>(null);
  const [isPaid, setIsPaid] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [line1, setLine1] = useState("");
  const [city, setCity] = useState("");
  const [zip, setZip] = useState("");
  const [country, setCountry] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [selectedAddressSuggestion, setSelectedAddressSuggestion] = useState<AddressSuggestion | null>(null);
  const [addresses, setAddresses] = useState<UserAddress[]>([]);
  const [addressesLoading, setAddressesLoading] = useState(false);
  const [addressesError, setAddressesError] = useState<string | null>(null);
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
  const [showNewAddressForm, setShowNewAddressForm] = useState(false);
  const [addressFormSubmitting, setAddressFormSubmitting] = useState(false);

  // Чтение конфигурации адреса
  const { config: addressConfig, isLoading: addressConfigLoading, error: addressConfigErrorData } = useAddressConfig();
  const useAutocomplete = addressConfig?.enabled === true && addressConfig?.provider === 'dadata' && !addressConfigErrorData && !manualAddress;
  const useFallbackForm = !useAutocomplete;
  const [otpSent, setOtpSent] = useState(false);
  const [otp, setOtp] = useState("");
  const [authMsg, setAuthMsg] = useState<string | null>(null);
  const hasItems = cart.items.length > 0;
  const canAct = hasItems && !cartLoading;
  const showEmptyCartNotice = !cartLoading && cart.items.length === 0;
  const friendlyAddressesError = useMemo(() => {
    if (!addressesError) return null;
    if (addressesError === 'authentication_required') {
      return 'Не удалось загрузить адреса. Войдите заново, чтобы использовать сохранённые адреса.';
    }
    return addressesError;
  }, [addressesError]);

  // Auth note: если нет сессии, не редиректим, но показываем подсказку
  const [loggedIn, setLoggedIn] = useState<boolean>(false);
  useEffect(() => {
    try {
      const s = getSession();
      setLoggedIn(!!s);
      if (s?.email) setEmail(s.email);
    } catch {
      setLoggedIn(false);
    }
  }, []);

  const loadAddresses = useCallback(
    async () => {
      const sessionData = getSession();
      if (!sessionData?.token) {
        setAddresses([]);
        setSelectedAddressId(null);
        setAddressesError(null);
        return;
      }

      setAddressesLoading(true);
      setAddressesError(null);

      try {
        const headers = new Headers({ accept: 'application/json' });
        headers.set('authorization', `Bearer ${sessionData.token}`);

        const response = await fetch('/api/account/addresses', { headers });
        const text = await response.text();
        let data: any = null;
        if (text) {
          try {
            data = JSON.parse(text);
          } catch {
            data = null;
          }
        }

        if (!response.ok) {
          const message = resolveErrorMessage(data, `Не удалось загрузить адреса (код ${response.status})`);
          throw new Error(message);
        }

        const list = Array.isArray(data) ? data.map(normalizeUserAddress) : [];
        const sorted = list.sort((a, b) => Number(!!b.is_default) - Number(!!a.is_default));
        setAddresses(sorted);
        setSelectedAddressId(prev => {
          let nextId = prev;
          if (nextId && !sorted.some(addr => addr.id === nextId)) {
            nextId = null;
          }
          if (!nextId) {
            nextId = sorted.find(addr => addr.is_default)?.id || sorted[0]?.id || null;
          }
          return nextId;
        });
      } catch (error) {
        console.error('Failed to load addresses', error);
        const message = error instanceof Error ? error.message : resolveErrorMessage(error, 'Не удалось загрузить адреса');
        setAddresses([]);
        setAddressesError(message);
        setSelectedAddressId(null);
      } finally {
        setAddressesLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!loggedIn) {
      setAddresses([]);
      setSelectedAddressId(null);
      setShowNewAddressForm(false);
      return;
    }

    void loadAddresses();
  }, [loggedIn, loadAddresses]);

  const handleAddAddress = useCallback(
    async (formValue: AddressFormValue) => {
      setAddressFormSubmitting(true);
      try {
        const sessionData = getSession();
        if (!sessionData?.token) {
          throw new Error('Требуется авторизация для сохранения адреса');
        }

        const payload = formValueToUserAddressPayload(formValue);
        const headers = new Headers({
          accept: 'application/json',
          'content-type': 'application/json',
        });
        headers.set('authorization', `Bearer ${sessionData.token}`);

        const response = await fetch('/api/account/addresses', {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
        });

        const text = await response.text();
        let created: any = null;
        if (text) {
          try {
            created = JSON.parse(text);
          } catch {
            created = null;
          }
        }

        if (!response.ok) {
          const message = resolveErrorMessage(created, `Не удалось сохранить адрес (код ${response.status})`);
          throw new Error(message);
        }

        if (!created?.id || !['number', 'string'].includes(typeof created.id)) {
          throw new Error('Сервис не вернул идентификатор сохранённого адреса');
        }
        const saved = normalizeUserAddress(created);
        setAddresses(previous => [
          saved,
          ...previous.filter(address => address.id !== saved.id).map(address =>
            saved.is_default ? { ...address, is_default: false } : address,
          ),
        ]);
        setSelectedAddressId(saved.id);
        setShowNewAddressForm(false);
        setAddressesError(null);
        setSelectedAddressSuggestion(null);
      } finally {
        setAddressFormSubmitting(false);
      }
    },
    [],
  );

  const handleSelectAddress = useCallback((id: string) => {
    setSelectedAddressId(id);
    setSelectedAddressSuggestion(null);
    setError((prev) => (prev && prev.toLowerCase().includes('адрес') ? null : prev));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (submittingOrder.current) return;
    setError(null);
    setResult(null);
    if (!termsReady) {
      setError("Подтвердите действующую версию условий продажи");
      return;
    }
    
    // Берем товары из корзины
    if (!cartLoading && cart.items.length === 0) {
      setError("Корзина пуста. Добавьте товары в корзину для оформления заказа.");
      return;
    }
    
    setSubmitted(true);
    const emailValid = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email);
    const nameValid = name.trim().length >= 2;
    const addressValid = !needsAddress || (loggedIn ? !!selectedAddressId : (
      useAutocomplete
        ? !!(line1.trim() && selectedAddressSuggestion)
        : !!(line1.trim() && city.trim() && zip.trim() && country.trim())
    ));

    if (!nameValid) {
      setError("Укажите имя");
      return;
    }
    if (!emailValid) {
      setError("Введите корректный email");
      return;
    }
    if (!addressValid) {
      setError(loggedIn ? "Выберите или добавьте адрес доставки" : "Заполните адрес");
      return;
    }
    submittingOrder.current = true;
    let orderCreated = false;
    setLoading(true);
    try {
      // Приводим к контракту Core API: id/status/channel/total/items[{offer_id, qty, price}]
      // Берем товары из корзины
      const itemsNormalized = cart.items.map((item) => ({
        offer_id: item.productId,
        qty: item.qty,
        price: item.price || 0,
      }))
      const totalCalc = itemsNormalized.reduce((s, i) => s + i.price * i.qty, 0)
      
      // Формируем структуру адреса для заказа
      let shipping: any = null;
      if (loggedIn && selectedAddressId) {
        const savedAddress = addresses.find((addr) => addr.id === selectedAddressId);
        if (savedAddress) {
          const mappedAddress = userAddressToOrder(savedAddress);
          shipping = {
            address: {
              display: mappedAddress.display,
            },
            meta: mappedAddress.meta,
          };
        }
      } else if (useAutocomplete && selectedAddressSuggestion) {
        const addressData = mapAddressSuggestionToOrder(selectedAddressSuggestion);
        shipping = {
          address: {
            display: addressData.display,
          },
          meta: addressData.meta,
        };
      } else if (line1.trim()) {
        const manualMeta: Record<string, any> = {};
        if (country.trim()) manualMeta.country = country.trim();
        if (zip.trim()) manualMeta.postal_code = zip.trim();
        if (city.trim()) manualMeta.city = city.trim();
        shipping = {
          address: {
            display: line1.trim(),
          },
          meta: manualMeta,
        };
      }

      const orderPayload: any = {
        id: orderAttempt.current ??= `web-${Date.now()}-${Math.random().toString(36).slice(2,8)}`,
        status: 'new',
        channel: 'web',
        total: totalCalc,
        items: itemsNormalized,
      };
      
      if (fulfillmentMethod) orderPayload.fulfillment_method = fulfillmentMethod;
      if (needsAddress && shipping) {
        orderPayload.shipping = shipping;
      }
      if (terms && accepted) {
        orderPayload.sale_terms_acceptance = { tenantId: terms.tenantId, version: terms.version };
      }
      if (!loggedIn && (saas || (terms && accepted))) orderPayload.guest_email = email;
      const savedId = Number(selectedAddressId);
      if (needsAddress && loggedIn && selectedAddressId && /^\d+$/.test(selectedAddressId) &&
          Number.isSafeInteger(savedId) && savedId > 0) {
        orderPayload.shipping_address_id = savedId;
        delete orderPayload.shipping;
      }
      if (saas && !getSession()?.token) {
        const response = await fetch(`/api/orders/${encodeURIComponent(orderPayload.id)}/checkout/session`, {
          method: 'POST',
          headers: { 'x-requested-with': 'storefront' },
        });
        if (!response.ok) throw new Error('Не удалось подготовить гостевую сессию заказа');
      }
      let acceptedVersion: string | undefined;
      const order = await createOrder(orderPayload, version => { acceptedVersion = version; });
      orderCreated = true;
      orderAttempt.current = null;
      setResult(order);
      // Очистка корзины и редирект на страницу статуса заказа
      const oid = (order as any)?.id || orderPayload.id;
      const target = saas
        ? `/checkout/return?order_id=${encodeURIComponent(oid)}`
        : `/order-status?id=${encodeURIComponent(oid)}`;
      if (terms && acceptedVersion) {
        try {
          sessionStorage.setItem(`sale-terms:order:${oid}`, JSON.stringify({
            version: acceptedVersion, seller: terms.seller.name, total: order.total,
          }));
        } catch {
          // The order and its acceptance are already saved on the server.
        }
      }
      await clear(itemsNormalized);
      try {
        await router.push(target);
      } catch {
        if (typeof window !== 'undefined') window.location.assign(target);
      }
    } catch (err: any) {
      setError(String(err?.message || err));
    } finally {
      if (!orderCreated) submittingOrder.current = false;
      setLoading(false);
    }
  }

  async function createPayment(e: React.MouseEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);
    setPaymentStatus(null);
    setProviderStatus(null);
    setProviderMessage(null);
    setLoading(true);
    try {
      const intent = await createPaymentIntent(1000);
      setPaymentIntent(intent.payment_intent);
      setClientSecret(intent.client_secret);
    } catch (err: any) {
      setError(String(err?.message || err));
    } finally {
      setLoading(false);
    }
  }

  async function sendOtp(e: React.MouseEvent) {
    e.preventDefault();
    setAuthMsg(null); setError(null); setLoading(true);
    try {
      const res = await fetch('/api/auth/otp/send', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({ email }) });
      const j = await res.json().catch(()=>({}));
      if (!res.ok) throw new Error(j?.error || 'Не удалось отправить код');
      setOtpSent(true); setAuthMsg('Код отправлен на почту');
    } catch (err: any) { setError(String(err?.message || err)); }
    finally { setLoading(false); }
  }

  async function verifyOtp(e: React.MouseEvent) {
    e.preventDefault();
    setAuthMsg(null); setError(null); setLoading(true);
    try {
      const res = await fetch('/api/auth/otp/verify', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({ email, otp }) });
      const j = await res.json().catch(()=>({}));
      if (!res.ok) throw new Error(j?.error || 'Неверный код');
      const sessionData = j?.session ?? j;
      if (!sessionData?.token) {
        throw new Error('Core API не вернул токен авторизации');
      }
      setSession({ email, token: sessionData.token });
      setLoggedIn(true); setAuthMsg('Вход выполнен');
    } catch (err: any) { setError(String(err?.message || err)); }
    finally { setLoading(false); }
  }

  async function confirm(e: React.MouseEvent) {
    e.preventDefault();
    if (!paymentIntent) return;
    setError(null);
    setPaymentStatus(null);
    setProviderStatus(null);
    setProviderMessage(null);
    setLoading(true);
    try {
      const res: any = await confirmPayment(paymentIntent);
      const status: string | null = typeof res?.status === "string" ? res.status : null;
      if (status) setPaymentStatus(status);
      if (status === "requires_action" || status === "pending" || status === "processing") {
        const msg = res?.message || res?.error_message || "Требуется дополнительное подтверждение платежа";
        setError(msg);
        return;
      }
      if (status === "failed" || status === "canceled" || status === "cancelled" || status === "declined") {
        const msg = res?.error_message || res?.message || "Оплата отклонена";
        throw new Error(msg);
      }
      if (status === "succeeded") {
        setIsPaid(true);
      }
    } catch (err: any) {
      setError(String(err?.message || err));
    } finally {
      setLoading(false);
    }
  }

  async function redirectToProvider(e: React.MouseEvent) {
    e.preventDefault();
    setError(null);
    setPaymentStatus(null);
    setProviderStatus(null);
    setProviderMessage(null);
    setLoading(true);
    try {
      const base = (process.env.NEXT_PUBLIC_SITE_URL || (typeof window !== 'undefined' ? window.location.origin : '') || '').replace(/\/$/, "");
      const returnUrl = base ? `${base}/checkout` : '/checkout';
      const res = await fetch('/api/payments/provider/create', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: 1000, return_url: returnUrl }),
      });
      const text = await res.text();
      let json: any = null;
      if (text) {
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
      }
      if (json?.token) setRedirectToken(json.token);
      const status: string | null = typeof json?.status === 'string' ? json.status : (res.status === 202 ? 'requires_action' : null);
      if (status) setProviderStatus(status);
      if (!res.ok && res.status !== 202) {
        const msg = json?.error_message || json?.message || text || 'Ошибка провайдера';
        throw new Error(msg);
      }
      if (status === 'failed' || status === 'canceled' || status === 'cancelled' || status === 'declined') {
        const msg = json?.error_message || json?.message || 'Оплата отклонена провайдером';
        throw new Error(msg);
      }
      if (status === 'requires_action') {
        if (json?.redirect_url) {
          await router.push(json.redirect_url);
          return;
        }
        setProviderMessage('Провайдер запросил дополнительное действие. Следуйте инструкциям в личном кабинете.');
        return;
      }
      if (json?.redirect_url) {
        await router.push(json.redirect_url);
        return;
      }
      if (status === 'succeeded') {
        setProviderMessage('Оплата подтверждена провайдером.');
        setIsPaid(true);
        if (json?.return_url) {
          await router.push(String(json.return_url));
        }
        return;
      }
      if (status) {
        setProviderMessage(`Получен статус провайдера: ${status}`);
      } else {
        setProviderMessage('Провайдер вернул неожиданный ответ без redirect_url.');
      }
    } catch (err: any) {
      setError(String(err?.message || err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!submitted) return;

    let addressValid = false;
    if (loggedIn) {
      addressValid = !!selectedAddressId;
    } else {
      addressValid = useAutocomplete
        ? !!(line1.trim() && selectedAddressSuggestion)
        : !!(line1.trim() && city.trim() && zip.trim() && country.trim());
    }

    if (addressValid) {
      setError((prev) => (prev && prev.toLowerCase().includes('адрес') ? null : prev));
    }
  }, [
    submitted,
    loggedIn,
    selectedAddressId,
    line1,
    city,
    zip,
    country,
    selectedAddressSuggestion,
    useAutocomplete,
  ]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const usp = new URLSearchParams(window.location.search);
      const paid = usp.get('paid');
      setIsPaid(paid === '1');
    }
  }, []);

  return (
    <>
      <Header />
      
      <div style={{ maxWidth: 720, margin: "0 auto", padding: 16 }}>
        <h1>Чекаут</h1>
      {!loggedIn && (
        <div style={{ marginBottom: 12, padding: 12, border: '1px solid #e5e7eb', borderRadius: 8 }}>
          <div style={{ marginBottom: 6, color: '#374151' }}>Гостевой заказ: можно войти по коду, чтобы привязать заказ к аккаунту.</div>
          <div style={{ display:'flex', gap:8, flexWrap:'wrap', marginBottom: 6 }}>
            <input placeholder="Email" value={email} onChange={(e)=>setEmail(e.target.value)} />
            <button onClick={sendOtp} disabled={loading || !email}>Отправить код</button>
          </div>
          {otpSent && (
            <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
              <input placeholder="Код из письма" value={otp} onChange={(e)=>setOtp(e.target.value)} />
              <button onClick={verifyOtp} disabled={loading || !otp}>Подтвердить</button>
            </div>
          )}
          {authMsg && <div style={{ marginTop:6, color:'#2563eb' }}>{authMsg}</div>}
        </div>
      )}
      <div style={{ marginBottom: 8, color: '#555' }}>
        {cartLoading ? (
          'Загрузка корзины…'
        ) : (
          <>
            Товаров: {cart.items.length}{cart.total != null ? `, сумма: ${cart.total}` : ''}
            {cart.items.length > 0 && (
              <button type="button" onClick={() => void clear()} disabled={loading} style={{ marginLeft: 8 }}>Очистить корзину</button>
            )}
          </>
        )}
      </div>
      {cartLoading && (
        <div style={{ marginBottom: 12, color: '#6b7280' }}>Синхронизируем корзину…</div>
      )}
      {!cartLoading && cart.items.length > 0 && (
        <div className="sf-card" style={{ marginBottom: 12 }}>
          <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 8 }}>
            {cart.items.map((i) => (
              <li key={i.productId} style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', gap: 8, alignItems: 'center' }}>
                <div>
                  <div style={{ fontWeight: 600 }}>{i.title}</div>
                  {i.variantLabel && <small style={{ color: '#6b7280' }}>{i.variantLabel}</small>}
                </div>
                <div style={{ textAlign: 'right', minWidth: 80 }}>{typeof i.price === 'number' ? formatSaleAmount(i.price) : '—'}</div>
                <div style={{ textAlign: 'right', minWidth: 80 }}>x {i.qty}</div>
              </li>
            ))}
          </ul>
        </div>
      )}
      {options && <fieldset style={{ marginBottom: 12 }}>
        <legend>Способ получения</legend>
        {options.delivery && <div>
          <label><input type="radio" name="fulfillment" checked={fulfillmentMethod === 'delivery'}
            onChange={() => setDeliveryChoice('delivery')} /> Доставка по адресу · {formatSaleAmount(options.delivery.fee)}</label>
          {options.delivery.description && <p>{options.delivery.description}</p>}
        </div>}
        {options.pickup && <div>
          <label><input type="radio" name="fulfillment" checked={fulfillmentMethod === 'pickup'}
            onChange={() => setDeliveryChoice('pickup')} /> Самовывоз</label>
          {fulfillmentMethod === 'pickup' && <p>{options.pickup}</p>}
        </div>}
      </fieldset>}
      <section style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
        <div>
          <label htmlFor="checkout-name" style={{ display: 'block', fontWeight: 600 }}>Имя</label>
          <input id="checkout-name" value={name} onChange={(e) => setName(e.target.value)} style={{ width: '100%', padding: 8, borderColor: submitted && name.trim().length < 2 ? '#b00' : undefined }} />
          {submitted && name.trim().length < 2 && <div style={{ color: '#b00' }}>Укажите имя</div>}
        </div>
        <div>
          <label htmlFor="checkout-email" style={{ display: 'block', fontWeight: 600 }}>Email</label>
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
            <input id="checkout-email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={loggedIn}
                   style={{ flex: 1, padding: 8, background: loggedIn ? '#f3f4f6' : undefined, color: loggedIn ? '#6b7280' : undefined, borderColor: (!loggedIn && (submitted || email) && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) ? '#b00' : undefined }} />
            {!loggedIn && (
              <a href="/account?redirect=/checkout" style={{ padding: '8px 12px', fontSize: 14, color: '#2563eb', textDecoration: 'none', whiteSpace: 'nowrap', alignSelf: 'center' }}>
                Войти
              </a>
            )}
          </div>
          {!loggedIn && (submitted || email) && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) && <div style={{ color: '#b00', marginTop: 4 }}>Некорректный email</div>}
          {loggedIn && <div style={{ color: '#6b7280', fontSize: 12, marginTop: 4 }}>Email взят из профиля.</div>}
        </div>
        <div>
          <label style={{ display: 'block', fontWeight: 600 }}>Телефон</label>
          <input value={phone} onChange={(e) => setPhone(e.target.value)} style={{ width: '100%', padding: 8 }} />
        </div>
        <div />
        {needsAddress && <div style={{ gridColumn: '1 / span 2', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label style={{ display: 'block', fontWeight: 600 }}>Адрес</label>
          {loggedIn ? (
            <>
              {addressesLoading && (
                <div style={{ padding: 8, color: '#6b7280', fontSize: 14 }}>Загрузка адресов...</div>
              )}
              {friendlyAddressesError && (
                <div style={{ color: '#b00', fontSize: 13, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span>{friendlyAddressesError}</span>
                  {addressesError === 'authentication_required' && (
                    <button
                      type="button"
                      onClick={() => {
                        void router.push('/account?redirect=/checkout');
                      }}
                      style={{ alignSelf: 'flex-start', padding: '6px 10px', fontSize: 13 }}
                    >
                      Перейти в личный кабинет
                    </button>
                  )}
                </div>
              )}
              {addresses.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {addresses.map((addr) => {
                    const selected = selectedAddressId === addr.id;
                    const formatted = formatAddressForDisplay({
                      country: addr.country,
                      postal_code: addr.postal_code ?? undefined,
                      region: addr.region ?? undefined,
                      city: addr.city ?? undefined,
                      street: addr.street ?? undefined,
                      house: addr.house ?? undefined,
                      block: addr.block ?? undefined,
                      apartment: addr.apartment ?? undefined,
                    });

                    return (
                      <label
                        key={addr.id}
                        style={{
                          display: 'flex',
                          gap: 12,
                          alignItems: 'flex-start',
                          padding: 12,
                          border: '1px solid #e5e7eb',
                          borderRadius: 8,
                          background: selected ? '#f3f4f6' : '#fff',
                          cursor: 'pointer',
                        }}
                      >
                        <input
                          type="radio"
                          name="shipping-address"
                          value={addr.id}
                          checked={selected}
                          onChange={() => handleSelectAddress(addr.id)}
                          disabled={addressesLoading || addressFormSubmitting}
                          style={{ marginTop: 4 }}
                        />
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <span style={{ fontWeight: 600 }}>{addr.display || formatted || 'Без названия'}</span>
                          {formatted && (
                            <span style={{ fontSize: 13, color: '#4b5563' }}>{formatted}</span>
                          )}
                          <span style={{ fontSize: 12, color: '#6b7280' }}>
                            ID: {addr.id}
                            {addr.is_default ? ' · по умолчанию' : ''}
                          </span>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
              {!addressesLoading && addresses.length === 0 && !showNewAddressForm && (
                <div style={{ fontSize: 14, color: '#6b7280' }}>
                  Адресов пока нет. Добавьте адрес, чтобы ускорить оформление.
                </div>
              )}
              {showNewAddressForm && addressConfigLoading ? (
                <div role="status">Загрузка конфигурации адреса...</div>
              ) : showNewAddressForm ? (
                <div style={{ border: '1px solid #e5e7eb', borderRadius: 8, padding: 12, background: '#f9fafb' }}>
                  <AddressForm
                    useAutocomplete={useAutocomplete}
                    defaultCountry={addressConfig?.country || 'RU'}
                    submitLabel="Сохранить адрес"
                    isSubmitting={addressFormSubmitting}
                    onSubmit={handleAddAddress}
                    onCancel={() => {
                      if (!addressFormSubmitting) {
                        setShowNewAddressForm(false);
                      }
                    }}
                  />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowNewAddressForm(true)}
                  disabled={addressFormSubmitting || addressesLoading}
                  style={{ alignSelf: 'flex-start' }}
                >
                  {addresses.length === 0 ? 'Добавить адрес' : 'Добавить ещё один адрес'}
                </button>
              )}
            </>
          ) : (
            <>
              {addressConfigLoading && (
                <div style={{ padding: 8, color: '#6b7280', fontSize: 14 }}>Загрузка конфигурации адреса...</div>
              )}
              {useAutocomplete && (
                <>
                  <AddressAutocompleteInput
                    value={line1}
                    onChange={(value) => {
                      setLine1(value);
                      setSelectedAddressSuggestion(null);
                    }}
                    onSelect={(suggestion) => {
                      setSelectedAddressSuggestion(suggestion);
                      const addressData = mapAddressSuggestionToOrder(suggestion);
                      if (addressData.meta.city) setCity(addressData.meta.city);
                      if (addressData.meta.postal_code) setZip(addressData.meta.postal_code);
                      if (addressData.meta.country) setCountry(addressData.meta.country);
                    }}
                    placeholder="Введите адрес"
                    disabled={loading}
                    error={submitted && !line1}
                    country={addressConfig?.country || 'RU'}
                    selectedSuggestion={selectedAddressSuggestion}
                  />
                  <button type="button" onClick={() => setManualAddress(true)}>Ввести адрес вручную</button>

                </>
              )}
              {useFallbackForm && (
                <>
                  {addressConfigErrorData && (
                    <div role="status">Автоподсказки недоступны, заполните адрес вручную.</div>
                  )}
                  <input
                    placeholder="Строка адреса"
                    value={line1}
                    onChange={(e) => {
                      setLine1(e.target.value);
                      setSelectedAddressSuggestion(null);
                    }}
                    style={{ width: '100%', padding: 8, marginBottom: 6, borderColor: submitted && !line1 ? '#b00' : undefined }}
                  />
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <input
                      placeholder="Город"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      style={{ padding: 8, borderColor: submitted && !city ? '#b00' : undefined }}
                    />
                    <input
                      placeholder="Индекс"
                      value={zip}
                      onChange={(e) => setZip(e.target.value)}
                      style={{ padding: 8, borderColor: submitted && !zip ? '#b00' : undefined }}
                    />
                  </div>
                  <input
                    placeholder="Страна"
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    style={{ width: '100%', padding: 8, marginTop: 6, borderColor: submitted && !country ? '#b00' : undefined }}
                  />
                </>
              )}
            </>
          )}
        </div>}
      </section>
      <form onSubmit={submit}>
        {fulfillmentMethod === 'delivery' && options?.delivery && cart.total != null && Number(options.delivery.fee) > 0 &&
          <p>Итого с доставкой {formatSaleAmount(cart.total + Number(options.delivery.fee))}</p>}
        {terms && <>
          <SellerTerms terms={terms} />
          <SaleTermsConsent accepted={accepted} onChange={value => setAcceptedTerms(value ? termsKey : undefined)} />
        </>}
        {saleTerms?.required && !terms && <p role="status">Условия продажи сейчас недоступны.</p>}
        {showEmptyCartNotice && (
          <div style={{ padding: 12, border: '1px solid #f59e0b', borderRadius: 8, marginBottom: 12, backgroundColor: '#fef3c7' }}>
            <p style={{ margin: 0, color: '#92400e' }}>Корзина пуста. Добавьте товары в корзину для оформления заказа.</p>
          </div>
        )}
        <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
          {!saas && <>
            <button type="button" onClick={createPayment} disabled={loading || !canAct || !termsReady}>
              {paymentIntent ? "Платёж создан" : "Создать платёж"}
            </button>
            <button type="button" onClick={confirm} disabled={loading || !paymentIntent || !termsReady}>
              Подтвердить оплату
            </button>
            <button type="button" onClick={redirectToProvider} disabled={loading || !canAct || !termsReady}>
              Оплата через провайдера
            </button>
          </>}
          <button type="submit" disabled={loading || Boolean(result) || !canAct || !termsReady || (needsAddress && loggedIn && (showNewAddressForm || addressesLoading))} style={{ padding: "8px 12px" }}>
            {loading ? "Отправка..." : "Создать заказ"}
          </button>
        </div>
      </form>
      {!saas && isPaid && (<p style={{ marginTop: 8, color: '#2f855a' }}>Оплата подтверждена (paid=1)</p>)}
      {paymentStatus && <p style={{ marginTop: 8, color: '#2563eb' }}>Статус платежа: {paymentStatus}</p>}
      {providerStatus && <p style={{ marginTop: 4, color: providerStatus === 'succeeded' ? '#2f855a' : '#2563eb' }}>Статус провайдера: {providerStatus}</p>}
      {providerMessage && <p style={{ marginTop: 4, color: '#555' }}>{providerMessage}</p>}
      {paymentIntent && (
        <p style={{ marginTop: 8, color: "#555" }}>PI: {paymentIntent}, secret: {clientSecret}</p>
      )}
      {redirectToken && (
        <p style={{ marginTop: 4, color: "#6b7280" }}>Токен провайдера: {redirectToken}</p>
      )}
      {error && <p style={{ color: "#b00" }}>Ошибка: {error}</p>}
      {result && (
        <pre style={{ marginTop: 12, background: "#f7f7f7", padding: 12 }}>{JSON.stringify(result, null, 2)}</pre>
      )}
      </div>
    </>
  );
}


