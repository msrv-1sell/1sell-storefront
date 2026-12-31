import type { GetServerSideProps } from "next";
import type { components } from "../lib/generated/core";
import { PrivacyPolicyLink, SaleTermsConsent, SellerTerms, StoreUnavailable, useStorePolicies } from "../components/SaleTerms";
import { formatSaleAmount, type SaleTermsState, type StorePolicyProps } from "../lib/sale-terms";
import { addMoney, formatMoney, sameMoney } from "../lib/money";
import { saveCheckoutReceipt } from "../lib/checkout-receipt";
import { legalMode, storePolicyProps } from "../lib/server/store-legal";
import { storeSaleTerms } from "../lib/server/sale-terms";
import {
  checkoutProvidersSchema, emptyCheckoutProviders, formatShippingWindow, recipientAddressSchema,
  recipientNameSchema, recipientPhoneSchema, shippingQuoteError, type CheckoutProviders,
} from "../lib/checkout-providers";
import { storeCheckoutProviders } from "../lib/server/checkout-providers";
import { adapterChoiceKey, merchantAddressId, type AdapterMethod } from "../lib/checkout-adapters";
import { quoteAddressChanged, quotePriceChanged } from "../lib/checkout-errors";
import { storefrontAdapterMethods } from "../lib/server/checkout-adapters";
import { readBuyerCookie, buyerCookieName } from "../lib/server/buyer-cookie";
import { useShippingQuote } from "../lib/hooks/useShippingQuote";
import { createStoreApi } from "../lib/server/store-api";
import { resolveStoreWithCore } from "../lib/server/store-domain";
import { onPremCheckoutConnection, readOnPremCheckoutOptions } from "../lib/server/on-prem-checkout";
import {
  manualPaymentOptionsSchema, paymentSettingsConflict, type OnPremPaymentMethod, type OnPremPaymentOptions,
} from "../lib/on-prem-payment";
import { OnPremPaymentChoice } from "../components/OnPremPayment";
import { useI18n } from "../lib/i18n";
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { ApiResponseError, createOrder } from "../lib/api";
import { useRouter } from "next/router";
import { useCart } from "../lib/cart_context";
import { getSession, refreshSession, setSession } from "../lib/session";
import { buyerFetch, useBuyerRevision } from "../lib/buyer-session";
import { loginWithOtp } from "../lib/otp";
import Header from "../components/Header";
import CheckoutRecovery, { pendingCheckoutKey, savePendingCheckoutKey } from "../components/CheckoutRecovery";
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

type CheckoutProps = StorePolicyProps & {
  saleTerms?: SaleTermsState;
  saas?: boolean;
  onPremCheckout?: boolean;
  manualPaymentOptions?: OnPremPaymentOptions | null;
  providers?: CheckoutProviders;
  adapterMethods?: AdapterMethod[] | null;
};
type Fulfillment = 'delivery' | 'pickup' | 'carrier';
type OrderPayload = Omit<components['schemas']['OrderCreateRequest'], 'sale_terms_acceptance'> & {
  id: string; sale_terms_acceptance?: { tenantId: string; version: string };
  payment_method?: OnPremPaymentMethod; payment_settings_version?: number;
};
type CheckoutSubmission = {
  payload: OrderPayload;
  buyerRevision: string | undefined;
  legacyBinding: boolean;
};
const recipientFields = {
  name: { schema: recipientNameSchema, error: 'Укажите ФИО получателя' },
  phone: { schema: recipientPhoneSchema, error: 'Укажите телефон получателя в формате +79990000000' },
  address: { schema: recipientAddressSchema, error: 'Укажите адрес получателя' },
};
type RecipientField = keyof typeof recipientFields;

export const getServerSideProps: GetServerSideProps<CheckoutProps> = async ({ req, res }) => {
  res.setHeader("Cache-Control", "private, no-store");
  const store = await resolveStoreWithCore(req?.headersDistinct?.host ?? req?.headers.host);
  if (!store) return { notFound: true };
  const api = createStoreApi(store);
  const termsRequest = storeSaleTerms(api);
  const connection = onPremCheckoutConnection(store);
  const buyerToken = readBuyerCookie(req.cookies[buyerCookieName])?.token;
  const adapterRequest = legalMode() === 'pilot' ? storefrontAdapterMethods(api, buyerToken)
    : termsRequest.then(policy => policy.terms ? storefrontAdapterMethods(api, buyerToken) : null);
  const providersRequest = adapterRequest.then(async methods => methods === null &&
    (legalMode() === 'pilot' || (await termsRequest).terms) ? storeCheckoutProviders(api) : emptyCheckoutProviders);
  const [saleTerms, providers, manualPaymentOptions, adapterMethods] = await Promise.all([
    termsRequest, providersRequest, readOnPremCheckoutOptions(connection), adapterRequest,
  ]);
  return { props: { saas: Boolean(store.hostname), onPremCheckout: connection !== undefined,
    saleTerms, providers, manualPaymentOptions, adapterMethods, ...storePolicyProps(store, saleTerms) } };
};

export default function CheckoutPage(props: CheckoutProps) {
  const { legal, terms, privacy } = useStorePolicies();
  const admission = legal ?? props.legal;
  const protectedCheckout = Boolean(admission && props.saas);
  const [attempt, setAttempt] = useState<{ key: string; uncertain: boolean }>();
  const [deniedAtSubmit, setDeniedAtSubmit] = useState(false);
  const [pendingSelfHosted, setPendingSelfHosted] = useState(false);
  useEffect(() => {
    const key = pendingCheckoutKey();
    if (key && protectedCheckout) setAttempt(previous => previous ?? { key, uncertain: true });
    if (key && !props.saas) setPendingSelfHosted(true);
  }, [protectedCheckout, props.saas]);

  function updateAttempt(key?: string, uncertain = false) {
    savePendingCheckoutKey(key);
    setAttempt(key ? { key, uncertain } : undefined);
  }

  const unavailable = (admission?.checkoutAllowed === false || deniedAtSubmit);
  if (protectedCheckout && attempt && (attempt.uncertain || unavailable)) {
    return <><Header /><CheckoutRecovery orderKey={attempt.key} onRecovered={() => updateAttempt()} /></>;
  }
  if (pendingSelfHosted) return <><Header /><section className="sf-container" style={{ paddingBlock: 24 }}>
    <h1>Проверьте отправленный заказ</h1>
    <p>Оформление могло завершиться. Проверьте раздел заказов или уточните статус у продавца перед новой отправкой.</p>
    <p><a href="/account#tab=orders">Мои заказы</a></p>
    <button type="button" onClick={() => { updateAttempt(); setPendingSelfHosted(false); }}>Начать новое оформление</button>
  </section></>;
  if (unavailable) return <StoreUnavailable checkout={admission?.collectionAllowed} />;
  return <CheckoutForm {...props} saleTerms={legal ? terms : props.saleTerms}
    privacyNotice={legal ? privacy : props.privacyNotice}
    onAttempt={protectedCheckout || !props.saas ? updateAttempt : undefined}
    onAdmissionDenied={protectedCheckout ? () => setDeniedAtSubmit(true) : undefined} />;
}

function CheckoutForm({
  saleTerms, privacyNotice, saas, onPremCheckout = false, providers = emptyCheckoutProviders, onAttempt, onAdmissionDenied,
  manualPaymentOptions, adapterMethods = null,
}: CheckoutProps & {
  onAttempt?: (key?: string, uncertain?: boolean) => void;
  onAdmissionDenied?: () => void;
}) {
  const { lang } = useI18n();
  const [paymentOptions, setPaymentOptions] = useState(manualPaymentOptions);
  const [paymentMethod, setPaymentMethod] = useState<OnPremPaymentMethod | undefined>(() =>
    manualPaymentOptions?.methods.find(option => option.method === 'on_receipt')?.method ??
      manualPaymentOptions?.methods[0].method);
  const [reviewPaymentOptions, setReviewPaymentOptions] = useState(false);
  const [refreshingPaymentOptions, setRefreshingPaymentOptions] = useState(false);
  const paymentOptionsRequest = useRef<AbortController | null>(null);
  const [acceptedTerms, setAcceptedTerms] = useState<string>();
  const [manualAddress, setManualAddress] = useState(false);
  const [useSavedAddress, setUseSavedAddress] = useState(false);
  const [deliveryChoice, setDeliveryChoice] = useState<Fulfillment>();
  const [carrierCity, setCarrierCity] = useState<number | null>(null);
  const [adapterDestination, setAdapterDestination] = useState('');
  const [recipientAddress, setRecipientAddress] = useState('');
  const [adapterKey, setAdapterKey] = useState('');
  const [refreshedAdapterMethods, setRefreshedAdapterMethods] = useState<AdapterMethod[]>();
  const [refreshedProviders, setRefreshedProviders] = useState<CheckoutProviders>();
  const [checkingProviders, setCheckingProviders] = useState(false);
  const [providerNotice, setProviderNotice] = useState<'disabled' | 'city' | 'mode' | 'unavailable'>();
  const providerRequest = useRef<AbortController | null>(null);
  const [formBuyerRevision, setFormBuyerRevision] = useState<string | null>();
  const liveBuyerRevision = useBuyerRevision();
  const [addresses, setAddresses] = useState<UserAddress[]>([]);
  const [addressesLoading, setAddressesLoading] = useState(false);
  const [addressesError, setAddressesError] = useState<string | null>(null);
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
  const merchantBuyer = !!formBuyerRevision && liveBuyerRevision === formBuyerRevision;
  const merchantAddresses = merchantBuyer ? addresses.filter(address => merchantAddressId(address) !== undefined) : [];
  const merchantAddress = merchantAddresses.find(address => address.id === selectedAddressId);
  const currentProviders = refreshedProviders ?? providers;
  const terms = saleTerms?.terms;
  const options = saas || onPremCheckout ? terms?.shipping : undefined;
  const pickupAvailable = Boolean(options?.pickup || (onPremCheckout && !options));
  const methods = refreshedAdapterMethods ?? adapterMethods;
  const shippingMethods = methods?.filter(method => method.kind === 'shipping') ?? [];
  const savedShippingAvailable = merchantBuyer && shippingMethods.some(method => method.addressSource === 'saved_account');
  const adapter = shippingMethods.find(method => adapterChoiceKey(method) === adapterKey);
  const cdek = saas && methods === null
    ? currentProviders.shipping.find(provider => provider.id === 'cdek' && provider.cities.length > 0) : undefined;
  const deliveryMode = adapter?.deliveryMode ?? cdek?.delivery_mode ?? 'pickup_point';
  const fallback = options ? (options.delivery ? 'delivery' : 'pickup') : onPremCheckout ? 'delivery' : undefined;
  const fulfillmentMethod = deliveryChoice === 'carrier' && (adapter || cdek)
    ? 'carrier'
    : deliveryChoice === 'pickup' && pickupAvailable
      ? 'pickup'
      : deliveryChoice === 'delivery' && options?.delivery ? 'delivery' : fallback;
  const carrier = fulfillmentMethod === 'carrier';
  const merchantAdapter = carrier && adapter?.addressSource === 'saved_account';
  const needsAddress = !carrier && fulfillmentMethod !== 'pickup';
  const termsKey = terms ? JSON.stringify([terms.tenantId, terms.version]) : undefined;
  const accepted = termsKey !== undefined && acceptedTerms === termsKey;
  const termsReady = !saleTerms?.required || accepted;
  const router = useRouter();
  const { cart, clear, refresh: refreshCart, isLoading: cartLoading } = useCart();
  const destination = deliveryMode === 'door' ? recipientAddress : adapterDestination;
  const delivery = useShippingQuote(carrier ? carrierCity : null, cart.items, deliveryMode,
    carrier ? adapter : undefined, !carrier || !adapter ? undefined : merchantAdapter ? {
      addressId: merchantAddressId(merchantAddress), buyerRevision: merchantBuyer ? liveBuyerRevision : undefined,
      addressStamp: merchantAddress?.updated_at,
    } : { locality: adapterDestination, address: destination });
  const door = carrier && deliveryMode === 'door';
  const collectsRecipient = carrier && !merchantAdapter &&
    (Boolean(adapter) || (delivery.quote ? !!delivery.quote.delivery_mode : !!cdek?.delivery_mode));
  const legacyPricing = cart.money === undefined && methods === null;
  const checkoutSubtotal = legacyPricing
    ? cart.total != null && formatSaleAmount(cart.total)
    : cart.money && formatMoney(cart.money);
  const adapterTotal = sameMoney(cart.money, delivery.quote?.subtotal_money) &&
    sameMoney(addMoney(cart.money, delivery.quote?.money), delivery.quote?.total_money) ? delivery.quote?.total_money : undefined;
  const carrierReady = !!delivery.quote && (door || !!delivery.point) && (!adapter || !!adapterTotal) && !cartLoading &&
    (!merchantAdapter || (Boolean(merchantAddress) && !addressesLoading));
  const baseDeliveryFee = fulfillmentMethod === 'delivery' ? options?.delivery?.fee : undefined;
  // The existing sale settings price paid local delivery in RUB only.
  const paidBaseDelivery = baseDeliveryFee !== undefined && /[1-9]/.test(baseDeliveryFee);
  const baseFeeMatches = cart.money?.currency === 'RUB' && cart.money.scale === 2;
  const baseTotal = !paidBaseDelivery ? cart.money : baseFeeMatches
    ? addMoney(cart.money, { currency: 'RUB', scale: 2, minor_units: Number(baseDeliveryFee.replace('.', '')) })
    : null;
  const basePricingReady = carrier || legacyPricing || Boolean(baseTotal);
  useEffect(() => () => {
    providerRequest.current?.abort();
    providerRequest.current = null;
    paymentOptionsRequest.current?.abort();
    paymentOptionsRequest.current = null;
  }, []);
  const orderAttempt = useRef<string | null>(null);
  const submittingOrder = useRef(false);
  const [unconfirmed, setUnconfirmed] = useState<CheckoutSubmission>();
  const [acceptedOrder, setAcceptedOrder] = useState<{ href: string; cartPreserved: boolean; cancelled?: boolean }>();
  const [stockUnavailable, setStockUnavailable] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recipientError, setRecipientError] = useState<RecipientField>();
  const [loading, setLoading] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const nameValid = collectsRecipient ? recipientNameSchema.safeParse(name).success : name.trim().length >= 2;
  const visibleError = error ?? (recipientError && recipientFields[recipientError].error);
  const [line1, setLine1] = useState("");
  const [city, setCity] = useState("");
  const [zip, setZip] = useState("");
  const [country, setCountry] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [selectedAddressSuggestion, setSelectedAddressSuggestion] = useState<AddressSuggestion | null>(null);
  const [showNewAddressForm, setShowNewAddressForm] = useState(false);
  const [addressFormSubmitting, setAddressFormSubmitting] = useState(false);

  useEffect(() => setRecipientError(undefined), [fulfillmentMethod, deliveryMode, collectsRecipient]);

  function clearRecipientError(field: RecipientField, value: string) {
    if (recipientError === field && recipientFields[field].schema.safeParse(value).success) {
      setRecipientError(undefined);
    }
  }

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
  const chooseSavedAddress = loggedIn && (!onPremCheckout || useSavedAddress);
  useEffect(() => {
    let active = true;
    void refreshSession().then(session => {
      if (!active) return;
      setLoggedIn(Boolean(session));
      setFormBuyerRevision(session?.revision ?? null);
      if (session?.email) setEmail(session.email);
    });
    return () => { active = false; };
  }, []);

  const loadAddresses = useCallback(
    async () => {
      const sessionData = getSession();
      if (!sessionData?.revision || sessionData.revision !== formBuyerRevision) {
        setAddresses([]);
        setSelectedAddressId(null);
        setAddressesError(null);
        return;
      }

      setAddressesLoading(true);
      setAddressesError(null);

      try {
        const response = await buyerFetch('/api/account/addresses', sessionData.revision, { headers: { accept: 'application/json' } });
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

        if (getSession()?.revision !== sessionData.revision) return;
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
    [onPremCheckout, formBuyerRevision],
  );

  useEffect(() => {
    if (!loggedIn) {
      setAddresses([]);
      setSelectedAddressId(null);
      setShowNewAddressForm(false);
      return;
    }

    if ((needsAddress && chooseSavedAddress) || savedShippingAvailable) void loadAddresses();
  }, [loggedIn, needsAddress, chooseSavedAddress, savedShippingAvailable, loadAddresses]);

  const handleAddAddress = useCallback(
    async (formValue: AddressFormValue) => {
      setAddressFormSubmitting(true);
      try {
        const sessionData = getSession();
        if (!sessionData?.revision || sessionData.revision !== formBuyerRevision) {
          throw new Error('Требуется авторизация для сохранения адреса');
        }

        const payload = formValueToUserAddressPayload(formValue);
        const headers = new Headers({
          accept: 'application/json',
          'content-type': 'application/json',
        });
        const response = await buyerFetch('/api/account/addresses', sessionData.revision, {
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
        if (getSession()?.revision !== sessionData.revision) return;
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
    [onPremCheckout, formBuyerRevision],
  );

  const handleSelectAddress = useCallback((id: string) => {
    setSelectedAddressId(id);
    setSelectedAddressSuggestion(null);
    setError((prev) => (prev && prev.toLowerCase().includes('адрес') ? null : prev));
  }, []);

  async function completeOrder({ payload, buyerRevision, legacyBinding }: CheckoutSubmission, preserveCart = false) {
    if ((getSession()?.revision ?? null) !== (buyerRevision ?? null)) {
      throw new Error('Сессия изменилась. Вернитесь к исходной сессии покупателя.');
    }
    let acceptedVersion: string | undefined;
    const order = await createOrder(payload, version => { acceptedVersion = version; },
      { buyerRevision: buyerRevision ?? null, legacyBinding });
    if ((getSession()?.revision ?? null) !== (buyerRevision ?? null)) {
      throw new Error('Сессия изменилась. Вернитесь к исходной сессии покупателя.');
    }
    if (preserveCart && onPremCheckout && order.id !== payload.id) throw new Error('Не удалось подтвердить номер отправленного заказа');
    onAttempt?.();
    orderAttempt.current = null;
    setUnconfirmed(undefined);
    const oid = order.id || payload.id;
    const cancelled = onPremCheckout && ['cancelled', 'canceled'].includes(order.status ?? '');
    const target = saas
      ? `/checkout/return?order_id=${encodeURIComponent(oid)}`
      : `/order-status?id=${encodeURIComponent(oid)}`;
    if (!saas && !buyerRevision && !payload.payment_method) {
      saveCheckoutReceipt({ id: oid, total: order.total ?? undefined, currency: order.currency ?? undefined,
        saleTermsVersion: acceptedVersion, ...(cancelled && { cancelled: true }) });
    }
    if (preserveCart || cancelled) {
      setAcceptedOrder({ href: target, cartPreserved: true, cancelled });
      return;
    }
    try {
      await clear(payload.items);
    } catch {
      // The order is already saved even if the cart could not be cleared.
    }
    setAcceptedOrder({ href: target, cartPreserved: false });
    try {
      await router.push(target);
    } catch {
      if (typeof window !== 'undefined') window.location.assign(target);
    }
  }

  async function refreshCheckoutProviders() {
    if (!saas || providerRequest.current) return;
    const request = new AbortController();
    providerRequest.current = request;
    setCheckingProviders(true);
    setProviderNotice(undefined);
    let updated: CheckoutProviders | undefined;
    const timeout = setTimeout(() => request.abort(), 5_000);
    if (methods !== null) {
      try {
        const response = await buyerFetch('/api/checkout/adapters', formBuyerRevision, { signal: request.signal });
        if (!response.ok) throw new Error();
        const data = await response.json() as { methods?: AdapterMethod[] | null };
        if (providerRequest.current !== request) return;
        const next = Array.isArray(data.methods) ? data.methods : [];
        setRefreshedAdapterMethods(next);
        if (!next.some(method => adapterChoiceKey(method) === adapterKey)) {
          delivery.cancel();
          setAdapterKey('');
          if (adapterKey) setProviderNotice('disabled');
        }
      } catch {
        if (providerRequest.current !== request) return;
        delivery.cancel();
        setRefreshedAdapterMethods([]);
        setAdapterKey('');
        setProviderNotice('unavailable');
      } finally {
        clearTimeout(timeout);
        if (providerRequest.current === request) {
          providerRequest.current = null;
          setCheckingProviders(false);
        }
      }
      return;
    }
    try {
      const response = await fetch('/api/checkout/providers', { cache: 'no-store', signal: request.signal });
      if (response.ok) updated = checkoutProvidersSchema.parse(await response.json());
    } catch {
      // Hide external options until their availability can be confirmed.
    } finally {
      clearTimeout(timeout);
    }
    if (providerRequest.current !== request) return;
    providerRequest.current = null;
    setCheckingProviders(false);
    setRefreshedProviders(updated ?? emptyCheckoutProviders);

    const carrier = updated?.shipping.find(provider => provider.id === 'cdek' && provider.cities.length > 0);
    if (!carrier) {
      delivery.cancel();
      setDeliveryChoice(choice => choice === 'carrier' ? undefined : choice);
      setCarrierCity(null);
      setProviderNotice(updated ? 'disabled' : 'unavailable');
    } else if (carrierCity !== null && !carrier.cities.some(city => city.code === carrierCity)) {
      delivery.cancel();
      setCarrierCity(null);
      setProviderNotice('city');
    } else if ((carrier.delivery_mode ?? 'pickup_point') !== deliveryMode) {
      delivery.cancel();
      setProviderNotice('mode');
    }
  }

  const quotePriceChangedMessage = 'Цены изменились. Рассчитайте доставку заново и проверьте новую сумму перед оформлением.';

  async function calculateDelivery() {
    setError(previous => merchantAdapter || previous === quotePriceChangedMessage ? null : previous);
    const status = await delivery.calculate(adapter ? { current: cart.money, refresh: refreshCart } : undefined);
    if (merchantAdapter && status === 404) await loadAddresses();
    if (status === 409 || status === 422) await refreshCheckoutProviders();
  }

  async function refreshPaymentOptions() {
    if (paymentOptionsRequest.current) return;
    const request = new AbortController();
    paymentOptionsRequest.current = request;
    setRefreshingPaymentOptions(true);
    setPaymentOptions(null);
    setPaymentMethod(undefined);
    setReviewPaymentOptions(true);
    const timeout = setTimeout(() => request.abort(), 6_000);
    try {
      const response = await fetch('/api/checkout/manual-payment-options', { cache: 'no-store', signal: request.signal });
      if (response.ok && paymentOptionsRequest.current === request) {
        const options = manualPaymentOptionsSchema.parse(await response.json());
        if (paymentOptionsRequest.current === request) setPaymentOptions(options);
      }
    } catch {
      // Keep checkout closed until the available methods can be read.
    } finally {
      clearTimeout(timeout);
      if (paymentOptionsRequest.current === request) {
        paymentOptionsRequest.current = null;
        setRefreshingPaymentOptions(false);
      }
    }
  }

  async function handleSubmissionFailure(error: unknown, sent?: CheckoutSubmission) {
    if (error instanceof ApiResponseError && error.code === 'buyer_session_changed') {
      setError('Сессия изменилась. Откройте оформление заново.');
    } else if (onPremCheckout && error instanceof ApiResponseError && paymentSettingsConflict(error.code)) {
      setUnconfirmed(undefined);
      orderAttempt.current = null;
      await refreshPaymentOptions();
    } else if (error instanceof ApiResponseError && error.code === 'insufficient_stock') {
      setUnconfirmed(undefined);
      orderAttempt.current = null;
      setStockUnavailable(true);
      setError('На складе недостаточно товара. Проверьте количество в корзине.');
    } else if (adapter && error instanceof ApiResponseError && error.status === 409 && error.code === quotePriceChanged) {
      setUnconfirmed(undefined);
      orderAttempt.current = null;
      delivery.cancel();
      setError(quotePriceChangedMessage);
      await refreshCart();
    } else if (merchantAdapter && error instanceof ApiResponseError && error.status === 409 &&
        error.code === quoteAddressChanged) {
      setUnconfirmed(undefined);
      orderAttempt.current = null;
      delivery.cancel();
      setError('Сохранённый адрес изменился. Проверьте адрес и рассчитайте доставку заново.');
      await loadAddresses();
    } else if (saas && sent && error instanceof ApiResponseError && [409, 422].includes(error.status)) {
      setUnconfirmed(undefined);
      delivery.invalidate(shippingQuoteError(error.status));
      await refreshCheckoutProviders();
    } else if (sent) {
      // Core checks the same key and payload before creating or replaying an order.
      setUnconfirmed(sent);
      setError("Ответ о создании заказа не получен. Проверьте отправку того же заказа. Не оформляйте новый заказ до проверки.");
    } else if (onPremCheckout && error instanceof ApiResponseError && error.status === 401) {
      setError('Сессия покупателя недействительна. Войдите заново.');
    } else {
      setError(error instanceof Error ? error.message : String(error));
    }
  }

  async function retryOrder() {
    if (!unconfirmed || submittingOrder.current || !saas && !onPremCheckout && !unconfirmed.legacyBinding) return;
    if (getSession()?.revision !== unconfirmed.buyerRevision) {
      setError("Для проверки заказа вернитесь к исходной сессии покупателя.");
      return;
    }
    submittingOrder.current = true;
    setLoading(true);
    setError(null);
    try {
      await completeOrder(unconfirmed, !saas);
    } catch (error) {
      await handleSubmissionFailure(error, unconfirmed);
      submittingOrder.current = false;
    } finally {
      setLoading(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (submittingOrder.current || unconfirmed || acceptedOrder || providerRequest.current || paymentOptionsRequest.current) return;
    if (onPremCheckout && (!paymentOptions || !paymentMethod)) return;
    setError(null);
    setStockUnavailable(false);
    setRecipientError(undefined);
    const buyerRevision = getSession()?.revision;
    if ((buyerRevision ?? null) !== formBuyerRevision) {
      setError('Сессия изменилась. Откройте оформление заново.');
      return;
    }
    if (!termsReady) {
      setError("Подтвердите действующую версию условий продажи");
      return;
    }
    
    // Берем товары из корзины
    if (cartLoading || !basePricingReady) return;
    if (cart.items.length === 0) {
      setError("Корзина пуста. Добавьте товары в корзину для оформления заказа.");
      return;
    }
    
    setSubmitted(true);
    const emailValid = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email);
    const addressValid = !needsAddress || (chooseSavedAddress ? !!selectedAddressId : (
      useAutocomplete
        ? !!(line1.trim() && selectedAddressSuggestion)
        : !!(line1.trim() && city.trim() && zip.trim() && country.trim())
    ));

    if (!merchantAdapter && !nameValid) {
      if (collectsRecipient) setRecipientError('name');
      else setError("Укажите имя");
      return;
    }
    if (!merchantAdapter && !emailValid) {
      setError("Введите корректный email");
      return;
    }
    if (!addressValid) {
      setError(chooseSavedAddress ? "Выберите или добавьте адрес доставки" : "Заполните адрес");
      return;
    }
    const quote = delivery.quote;
    const point = delivery.point;
    if (carrier && (!quote || !carrierReady || Date.parse(quote.expires_at) <= Date.now())) {
      setError(door ? "Рассчитайте доставку" : "Рассчитайте доставку и выберите пункт выдачи");
      return;
    }
    if (collectsRecipient && !recipientPhoneSchema.safeParse(phone).success) {
      setRecipientError('phone');
      return;
    }
    if (door && !merchantAdapter && !recipientAddressSchema.safeParse(recipientAddress).success) {
      setRecipientError('address');
      return;
    }
    submittingOrder.current = true;
    let orderCreated = false;
    let sentOrder: CheckoutSubmission | undefined;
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
      let shipping: OrderPayload['shipping'];
      if (needsAddress && chooseSavedAddress && selectedAddressId) {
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
      } else if (needsAddress && useAutocomplete && selectedAddressSuggestion) {
        const addressData = mapAddressSuggestionToOrder(selectedAddressSuggestion);
        shipping = {
          address: {
            display: addressData.display,
          },
          meta: addressData.meta,
        };
      } else if (needsAddress && line1.trim()) {
        const manualMeta: Record<string, string> = {};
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

      const orderPayload: OrderPayload = {
        id: orderAttempt.current ??= `web-${Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')}`,
        status: 'new',
        channel: 'web',
        ...(carrier
          ? { items: itemsNormalized.map(({ offer_id, qty }) => ({ offer_id, qty })) }
          : { total: totalCalc, items: itemsNormalized }),
      };
      if (onPremCheckout && paymentOptions && paymentMethod) {
        orderPayload.payment_method = paymentMethod;
        orderPayload.payment_settings_version = paymentOptions.version;
      }
      
      if (fulfillmentMethod) orderPayload.fulfillment_method = fulfillmentMethod;
      if (carrier && quote) {
        orderPayload.shipping_quote_id = quote.quote_id;
        if (!merchantAdapter) {
          if (quote.delivery_mode) {
            orderPayload.recipient_name = name.trim();
            orderPayload.recipient_phone = phone.trim();
          }
          if (quote.delivery_mode === 'door') orderPayload.recipient_address = recipientAddress.trim();
          else if (point) orderPayload.pickup_point_code = point.code;
        }
      }
      if (needsAddress && shipping) {
        orderPayload.shipping = shipping;
      }
      if (terms && accepted) {
        orderPayload.sale_terms_acceptance = { tenantId: terms.tenantId, version: terms.version };
      }
      if (!loggedIn && (saas || onPremCheckout || (terms && accepted))) orderPayload.guest_email = email;
      const savedId = Number(selectedAddressId);
      if (needsAddress && chooseSavedAddress && selectedAddressId && /^\d+$/.test(selectedAddressId) &&
          Number.isSafeInteger(savedId) && savedId > 0) {
        orderPayload.shipping_address_id = savedId;
        delete orderPayload.shipping;
      }
      let legacyBinding = false;
      if (!buyerRevision || !saas && !onPremCheckout) {
        const response = await buyerFetch(`/api/orders/${encodeURIComponent(orderPayload.id)}/checkout/session`, buyerRevision, { method: 'POST' });
        if (response.status === 403 && onAdmissionDenied) {
          onAdmissionDenied();
          return;
        }
        if (response.status === 409) throw new ApiResponseError(409, 'buyer_session_changed');
        if (!response.ok) throw new Error('Не удалось подготовить гостевую сессию заказа');
        legacyBinding = response.headers.get('x-storefront-legacy-binding') === '1';
      }
      if (carrier && quote && Date.parse(quote.expires_at) <= Date.now()) {
        delivery.invalidate('Срок расчёта истёк. Рассчитайте доставку заново.');
        return;
      }
      const attempt = { payload: orderPayload, buyerRevision, legacyBinding };
      if (carrier) sentOrder = attempt;
      onAttempt?.(orderPayload.id);
      try {
        await completeOrder(attempt);
      } catch (error) {
        if (onAttempt && saas) {
          if (!(error instanceof ApiResponseError) || error.status >= 500 || error.status === 408) {
            onAttempt(orderPayload.id, true);
            return;
          }
          onAttempt();
          if (error.status === 403) {
            onAdmissionDenied?.();
            return;
          }
        }
        if (!saas && (!(error instanceof ApiResponseError) || error.status >= 500 || error.status === 408)) {
          sentOrder = attempt;
        } else if (!saas) {
          onAttempt?.();
        }
        throw error;
      }
      orderCreated = true;
    } catch (error) {
      await handleSubmissionFailure(error, sentOrder);
    } finally {
      if (!orderCreated) submittingOrder.current = false;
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
      const session = await loginWithOtp(email, otp);
      setSession(session);
      setFormBuyerRevision(session.revision);
      setLoggedIn(true); setAuthMsg('Вход выполнен');
    } catch (err: any) { setError(String(err?.message || err)); }
    finally { setLoading(false); }
  }

  useEffect(() => {
    if (!submitted) return;

    let addressValid = false;
    if (chooseSavedAddress) {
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
    chooseSavedAddress,
    selectedAddressId,
    line1,
    city,
    zip,
    country,
    selectedAddressSuggestion,
    useAutocomplete,
  ]);

  if (acceptedOrder?.cartPreserved) {
    return <><Header sticky={false} /><main className="sf-container" style={{ paddingBlock: 24 }}>
      <h1>{acceptedOrder.cancelled ? 'Заказ отменён' : 'Заказ уже создан'}</h1>
      <p>{acceptedOrder.cancelled ? 'Корзина сохранена. Вы можете вернуться к покупкам.' :
        'Корзина сохранена. Откройте квитанцию существующего заказа.'}</p>
      <a href={acceptedOrder.href}>Открыть заказ</a>
      {acceptedOrder.cancelled && <p><a href="/cart">Вернуться в корзину</a></p>}
    </main></>;
  }

  return (
    <>
      <Header sticky={false} />
      
      <div className="checkout" style={{ maxWidth: 720, margin: "0 auto", padding: 16 }}>
        <h1>Чекаут</h1>
        {terms && <SellerTerms terms={terms} />}
        {saleTerms?.required && !terms && <p role="status">Условия продажи сейчас недоступны.</p>}
        {privacyNotice && <p><PrivacyPolicyLink notice={privacyNotice} /></p>}
      {!loggedIn && (
        <div style={{ marginBottom: 12, padding: 12, border: '1px solid #e5e7eb', borderRadius: 8 }}>
          <div style={{ marginBottom: 6, color: '#374151' }}>Гостевой заказ: можно войти по коду, чтобы привязать заказ к аккаунту.</div>
          <div style={{ display:'flex', gap:8, flexWrap:'wrap', marginBottom: 6 }}>
            <input placeholder="Email" value={email} onChange={(e)=>setEmail(e.target.value)} />
            <button onClick={sendOtp} disabled={loading || !!unconfirmed || !email}>Отправить код</button>
          </div>
          {otpSent && (
            <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
              <input placeholder="Код из письма" value={otp} onChange={(e)=>setOtp(e.target.value)} />
              <button onClick={verifyOtp} disabled={loading || !!unconfirmed || !otp}>Подтвердить</button>
            </div>
          )}
          {authMsg && <div style={{ marginTop:6, color:'#2563eb' }}>{authMsg}</div>}
        </div>
      )}
      <div className="checkout-cart-summary">
        {cartLoading ? (
          'Загрузка корзины…'
        ) : (
          <>
            <span>Товаров: {cart.items.length}{checkoutSubtotal ? `, сумма: ${checkoutSubtotal}` : ''}</span>
            {cart.items.length > 0 && (
              <button type="button" onClick={() => void clear()} disabled={loading || !!unconfirmed}>Очистить корзину</button>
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
              <li key={i.productId} className="checkout-item-row">
                <div>
                  <div style={{ fontWeight: 600 }}>{i.title}</div>
                  {i.variantLabel && <small style={{ color: '#6b7280' }}>{i.variantLabel}</small>}
                </div>
                <div>{legacyPricing ? typeof i.price === 'number' ? formatSaleAmount(i.price) : '—'
                  : i.unitMoney ? formatMoney(i.unitMoney) : '—'}</div>
                <div>x {i.qty}</div>
              </li>
            ))}
          </ul>
        </div>
      )}
      {(options || cdek || shippingMethods.length > 0 || onPremCheckout) && <fieldset className="checkout-fulfillment" disabled={loading || !!unconfirmed || checkingProviders}>
        <legend>Способ получения</legend>
        {(!options || options.delivery) && <div>
          <label><input type="radio" name="fulfillment" checked={needsAddress}
            onChange={() => { delivery.cancel(); setDeliveryChoice('delivery'); }} /> Доставка по адресу
            {(legacyPricing || baseFeeMatches) && options?.delivery && <> · {formatSaleAmount(options.delivery.fee)}</>}
          </label>
          {options?.delivery?.description && <p>{options.delivery.description}</p>}
        </div>}
        {pickupAvailable && <div>
          <label><input type="radio" name="fulfillment" checked={fulfillmentMethod === 'pickup'}
            onChange={() => { delivery.cancel(); setDeliveryChoice('pickup'); }} /> Самовывоз</label>
          {fulfillmentMethod === 'pickup' && options?.pickup && <p>{options.pickup}</p>}
        </div>}
        {cdek && !checkingProviders && <label><input type="radio" name="fulfillment" checked={carrier}
          onChange={() => setDeliveryChoice('carrier')} /> {deliveryMode === 'door'
          ? 'СДЭК до двери · тестовая доставка' : 'СДЭК в пункт выдачи · тестовая доставка'}</label>}
        {shippingMethods.map(method => {
          if (method.addressSource === 'saved_account' && merchantAddresses.length === 0) return null;
          const key = adapterChoiceKey(method);
          return <div key={key}><label><input type="radio" name="fulfillment" value={key} checked={carrier && adapterKey === key}
            disabled={!!cart.money && cart.money.currency !== method.currency}
            onChange={() => { delivery.cancel(); setAdapterKey(key); setDeliveryChoice('carrier'); }} />
            {' '}{method.title} · {method.profileTitle}{method.mode === 'test' ? ' · тестовый режим' : ''}
          </label></div>;
        })}
        {carrier && (adapter || cdek) && !checkingProviders && <div className="checkout-carrier">
          {merchantAdapter ? <>
            <label htmlFor="merchant-address">Сохранённый адрес доставки</label>
            <select id="merchant-address" value={merchantAddress?.id ?? ''} disabled={addressesLoading}
              onChange={event => {
                delivery.cancel();
                setError(null);
                setSelectedAddressId(event.target.value || null);
              }}>
              <option value="">Выберите сохранённый адрес</option>
              {merchantAddresses.map(address => <option key={address.id} value={address.id}>{address.display}</option>)}
            </select>
            {addressesLoading && <p role="status">Загружаем адреса…</p>}
            {!addressesLoading && merchantAddresses.length === 0 && <p role="status">
              Сохранённый адрес недоступен. Проверьте адреса в личном кабинете или выберите другой способ доставки.
            </p>}
          </> : adapter ? <><label htmlFor="adapter-locality">Город или район доставки</label>
            <input id="adapter-locality" value={adapterDestination} maxLength={255} onChange={event => {
              delivery.cancel();
              setAdapterDestination(event.target.value);
            }} />
            {door && <><label htmlFor="adapter-destination">Адрес получателя</label>
              <input id="adapter-destination" value={recipientAddress} maxLength={255} autoComplete="off" onChange={event => {
                delivery.cancel();
                setRecipientAddress(event.target.value);
                clearRecipientError('address', event.target.value);
              }} /></>}
          </> : <><label htmlFor="cdek-city">Город доставки</label>
          <select id="cdek-city" value={carrierCity ?? ''} onChange={event => {
            delivery.cancel();
            setCarrierCity(event.target.value ? Number(event.target.value) : null);
          }}>
            <option value="">Выберите город</option>
            {cdek?.cities.map(city => <option key={city.code} value={city.code}>{city.name}</option>)}
          </select></>}
          <div className="checkout-carrier-actions">
            <button type="button" disabled={!canAct || (merchantAdapter ? !merchantAddress || addressesLoading
              : adapter ? !adapterDestination.trim() || !destination.trim() : carrierCity === null) || delivery.busy}
              onClick={() => void calculateDelivery()}>
              {delivery.busy ? 'Рассчитываем доставку…' : delivery.quote ? 'Пересчитать доставку' : 'Рассчитать доставку'}
            </button>
            {(delivery.busy || delivery.quote) &&
              <button type="button" onClick={delivery.cancel}>Отменить расчёт</button>}
          </div>
          {delivery.notice && !unconfirmed && <p role="status">{delivery.notice}</p>}
          {delivery.quote && (!merchantAdapter || adapterTotal) && <>
            {!door && <>
              <label htmlFor="cdek-point">Пункт выдачи</label>
              <select id="cdek-point" value={delivery.point?.code ?? ''} onChange={event => delivery.setPickupCode(event.target.value)}>
                <option value="">Выберите пункт выдачи</option>
                {delivery.quote.points.map(point => <option key={point.code} value={point.code}>
                  {delivery.point?.code === point.code ? `ПВЗ ${point.code}` : point.address}
                </option>)}
              </select>
              {delivery.point && <p className="checkout-pickup-address" aria-live="polite">{delivery.point.address}</p>}
            </>}
            <p>{merchantAdapter && delivery.quote.money?.minor_units === 0 ? 'Бесплатная доставка'
              : adapter ? `Доставка ${delivery.quote.fee} ${delivery.quote.currency}`
              : `Доставка СДЭК ${formatSaleAmount(delivery.quote.fee, delivery.quote.currency)}`}</p>
            <p>Срок доставки — {formatShippingWindow(delivery.quote.min_days, delivery.quote.max_days)}</p>
          </>}
        </div>}
      </fieldset>}
      {checkingProviders && <p role="status">Обновляем способы доставки и оплаты…</p>}
      {providerNotice === 'disabled' && !checkingProviders &&
        <p role="status">{methods === null ? 'СДЭК больше недоступен' : 'Этот способ доставки больше недоступен'}. Выберите другой способ получения.</p>}
      {providerNotice === 'city' && !checkingProviders &&
        <p role="status">Доставка СДЭК в выбранный город больше недоступна. Выберите другой город или способ получения.</p>}
      {providerNotice === 'mode' && !checkingProviders &&
        <p role="status">Способ доставки СДЭК изменился. Рассчитайте доставку заново.</p>}
      {providerNotice === 'unavailable' && !checkingProviders &&
        <div>
          <p role="status">Не удалось обновить способы доставки и оплаты магазина.</p>
          <button type="button" disabled={loading || !!unconfirmed} onClick={() => void refreshCheckoutProviders()}>
            Обновить способы доставки и оплаты
          </button>
        </div>}
      {!merchantAdapter && <section className="checkout-fields">
        <div>
          <label htmlFor="checkout-name" style={{ display: 'block', fontWeight: 600 }}>{collectsRecipient ? 'ФИО получателя' : 'Имя'}</label>
          <input id="checkout-name" value={name} autoComplete={collectsRecipient ? 'off' : undefined}
            maxLength={collectsRecipient ? 255 : undefined}
            onChange={event => {
              setName(event.target.value);
              clearRecipientError('name', event.target.value);
            }}
            style={{ width: '100%', padding: 8, borderColor: (collectsRecipient ? recipientError === 'name' : submitted && !nameValid) ? '#b00' : undefined }} />
        </div>
        <div>
          <label htmlFor="checkout-email" style={{ display: 'block', fontWeight: 600 }}>Email</label>
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
            <input id="checkout-email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={loggedIn}
                   style={{ flex: 1, minWidth: 0, padding: 8, background: loggedIn ? '#f3f4f6' : undefined, color: loggedIn ? '#6b7280' : undefined, borderColor: (!loggedIn && (submitted || email) && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) ? '#b00' : undefined }} />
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
          <label htmlFor="checkout-phone" style={{ display: 'block', fontWeight: 600 }}>{collectsRecipient ? 'Телефон получателя' : 'Телефон'}</label>
          <input id="checkout-phone" type="tel" value={phone} autoComplete={collectsRecipient ? 'off' : undefined}
            placeholder={collectsRecipient ? '+79990000000' : undefined}
            onChange={event => {
              setPhone(event.target.value);
              clearRecipientError('phone', event.target.value);
            }}
            style={{ width: '100%', padding: 8, borderColor: recipientError === 'phone' ? '#b00' : undefined }} />
        </div>
        {door && !adapter && <div style={{ gridColumn: '1 / -1' }}>
          <label htmlFor="cdek-recipient-address" style={{ display: 'block', fontWeight: 600 }}>Адрес получателя</label>
          <input id="cdek-recipient-address" value={recipientAddress} maxLength={255} autoComplete="off"
            onChange={event => {
              setRecipientAddress(event.target.value);
              clearRecipientError('address', event.target.value);
            }}
            style={{ width: '100%', padding: 8, borderColor: recipientError === 'address' ? '#b00' : undefined }} />
        </div>}
        {needsAddress && <div style={{ gridColumn: '1 / -1', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label style={{ display: 'block', fontWeight: 600 }}>Адрес</label>
          {onPremCheckout && loggedIn && <fieldset disabled={loading || !!unconfirmed}>
            <legend>Адрес доставки</legend>
            <label><input type="radio" name="checkout-address-source" checked={!useSavedAddress}
              onChange={() => setUseSavedAddress(false)} /> Ввести адрес</label>
            <label><input type="radio" name="checkout-address-source" checked={useSavedAddress}
              onChange={() => setUseSavedAddress(true)} /> Выбрать сохранённый адрес</label>
          </fieldset>}
          {chooseSavedAddress ? (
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
                  <div className="checkout-address-parts">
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
      </section>}
      <form onSubmit={submit}>
        {carrier && adapter && delivery.quote && (adapterTotal
          ? <p>Итого с доставкой {formatMoney(adapterTotal)}</p>
          : <p role="status">Не удалось сверить сумму товаров и доставки. Проверьте корзину и рассчитайте доставку заново.</p>)}
        {carrier && !adapter && legacyPricing && delivery.quote && cart.total != null &&
          <p>Итого с доставкой {formatSaleAmount(
            (Math.round(cart.total * 100) + Number(delivery.quote.fee.replace('.', ''))) / 100,
            delivery.quote.currency,
          )}</p>}
        {saas && methods === null && !checkingProviders && currentProviders.payment === 'yookassa-test' &&
          <p>Оплата через ЮKassa в тестовом режиме.</p>}
        {onPremCheckout && (paymentOptions ? <>
          {reviewPaymentOptions && <p role="status">{lang === 'ru'
            ? 'Проверьте способы оплаты и срок резерва, затем выберите способ.'
            : 'Review the payment methods and reservation periods, then select a method.'}</p>}
          <OnPremPaymentChoice lang={lang} options={paymentOptions.methods} selected={paymentMethod}
            onSelect={setPaymentMethod} disabled={loading || !!unconfirmed} />
        </> : <div>
          <p role="status">{refreshingPaymentOptions
            ? (lang === 'ru' ? 'Проверяем способы оплаты…' : 'Checking payment methods…')
            : (lang === 'ru' ? 'Способы оплаты сейчас недоступны.' : 'Payment methods are currently unavailable.')}</p>
          {!refreshingPaymentOptions && !unconfirmed && <button type="button" onClick={() => void refreshPaymentOptions()}>
            {lang === 'ru' ? 'Проверить способы оплаты' : 'Check payment methods'}
          </button>}
        </div>)}
        {legacyPricing && fulfillmentMethod === 'delivery' && options?.delivery && cart.total != null && Number(options.delivery.fee) > 0 &&
          <p>Итого с доставкой {formatSaleAmount(cart.total + Number(options.delivery.fee))}</p>}
        {!carrier && !legacyPricing && baseTotal && <p>
          {fulfillmentMethod === 'delivery' ? 'Итого с доставкой' : 'Итого'} {formatMoney(baseTotal)}
        </p>}
        {!basePricingReady && !cartLoading && cart.items.length > 0 && <p role="status">
          Не удалось сверить сумму заказа. Проверьте корзину или выберите другой способ получения.
        </p>}
        {terms && <SaleTermsConsent accepted={accepted} onChange={value => setAcceptedTerms(value ? termsKey : undefined)} />}
        {showEmptyCartNotice && (
          <div style={{ padding: 12, border: '1px solid #f59e0b', borderRadius: 8, marginBottom: 12, backgroundColor: '#fef3c7' }}>
            <p style={{ margin: 0, color: '#92400e' }}>Корзина пуста. Добавьте товары в корзину для оформления заказа.</p>
          </div>
        )}
        <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
          {acceptedOrder
            ? <a href={acceptedOrder.href}>Открыть заказ</a>
            : unconfirmed
            ? (saas || onPremCheckout || unconfirmed.legacyBinding
              ? <button type="button" disabled={loading} onClick={() => void retryOrder()}>Проверить отправку заказа</button>
              : <a href="/account#tab=orders">Проверить заказы или уточнить статус у продавца</a>)
            : <button type="submit" disabled={loading || checkingProviders || !canAct || !termsReady || !basePricingReady ||
                (onPremCheckout && (!paymentOptions || !paymentMethod)) ||
                (carrier && !carrierReady) || (needsAddress && chooseSavedAddress && (showNewAddressForm || addressesLoading))}
              style={{ padding: "8px 12px" }}>
              {loading ? "Отправка..." : "Создать заказ"}
            </button>}
        </div>
      </form>
      {visibleError && <p role="alert" style={{ color: "#b00" }}>Ошибка: {visibleError}</p>}
      {stockUnavailable && <p><a href="/cart">Проверить корзину</a></p>}
      </div>
    </>
  );
}


