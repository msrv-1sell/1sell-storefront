import type { GetServerSideProps } from "next";
import Head from "next/head";
import { useCallback, useEffect, useMemo, useState } from "react";
import { getSession, setSession, sessionEventName, Session } from "../lib/session";
import { buyerFetch, localReturnPath, orderHistoryLoginHref } from "../lib/buyer-session";
import AgentGrant from "../components/AgentGrant";
import { useToast } from "../lib/toast";
import { useI18n } from "../lib/i18n";
import useSWR from 'swr'
import Header from "../components/Header";
import LoginForm from "../components/LoginForm";
import { PrivacyPolicyLink, StoreUnavailable, useStorePolicies } from "../components/SaleTerms";
import { AddressForm as SharedAddressForm } from "../components/AddressForm";
import { useAddressConfig } from "../lib/hooks/useAddressConfig";
import type { StorePolicyProps } from "../lib/sale-terms";
import { legalMode, legacyPaymentMethodsAllowed, storePolicyProps } from "../lib/server/store-legal";
import { resolveStoreWithCore } from "../lib/server/store-domain";
import { createStoreApi } from "../lib/server/store-api";
import { storeSaleTerms } from "../lib/server/sale-terms";
import {
  formValueToUserAddressPayload,
  normalizeUserAddress,
  userAddressToFormValue,
  userAddressToSuggestion,
  UserAddress,
  AddressFormValue,
  formatAddressForDisplay,
} from "../lib/address-utils";

type AccountPaymentMethod = {
  id: string;
  type: 'card';
  last4: string;
  is_default: boolean;
  status?: 'active' | 'inactive' | 'requires_action' | string;
};

type AddressFormProps = {
  initial?: UserAddress | null;
  submitLabel: string;
  onSubmit: (value: AddressFormValue) => Promise<void>;
  onCancel: () => void;
  busy?: boolean;
};

const formatMetaValue = (value: unknown): string => {
  if (value === undefined || value === null) return '';
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
};

function AddressForm({ initial = null, submitLabel, onSubmit, onCancel, busy = false }: AddressFormProps) {
  const { config, isLoading, error } = useAddressConfig();
  const defaultCountry = config?.country || 'RU';
  if (isLoading) return <div role="status">Загрузка конфигурации адреса...</div>;

  return (
    <SharedAddressForm
      initialValue={initial ? userAddressToFormValue(initial, defaultCountry) : undefined}
      initialSuggestion={initial ? userAddressToSuggestion(initial) : null}
      useAutocomplete={!error && config?.enabled === true && config.provider === 'dadata'}
      defaultCountry={defaultCountry}
      submitLabel={submitLabel}
      onSubmit={onSubmit}
      onCancel={onCancel}
      isSubmitting={busy}
    />
  );
}

type AccountProps = StorePolicyProps & {
  legacyPaymentMethods?: boolean;
  orderLoginEnabled?: boolean;
  initialOrderLogin?: boolean;
};

export const getServerSideProps: GetServerSideProps<AccountProps> = async ({ req, res, query }) => {
  res.setHeader("Cache-Control", "private, no-store");
  const store = await resolveStoreWithCore(req.headersDistinct?.host ?? req.headers.host);
  if (!store) return { notFound: true };
  const orderLoginEnabled = legalMode() === 'required' && Boolean(store.hostname);
  const terms = orderLoginEnabled ? await storeSaleTerms(createStoreApi(store)) : undefined;
  return { props: { ...storePolicyProps(store, terms), legacyPaymentMethods: legacyPaymentMethodsAllowed(),
    orderLoginEnabled, initialOrderLogin: query['order-login'] === '1' } };
};

export default function AccountPage({
  legacyPaymentMethods = true, orderLoginEnabled = false, initialOrderLogin = false,
}: AccountProps) {
  const { lang } = useI18n();
  const title = <Head><title>{lang === 'en' ? 'Account — 1sell' : 'Личный кабинет — 1sell'}</title></Head>;
  const { legal, privacy, pending } = useStorePolicies();
  const mayCollect = !pending && legal?.collectionAllowed !== false;
  const mayManageLegacyPaymentMethods = mayCollect && !legal && legacyPaymentMethods;
  const [session, setSess] = useState<Session>(null);
  const [reauth, setReauth] = useState(false);
  const [orderLogin, setOrderLogin] = useState(initialOrderLogin);
  const [addresses, setAddresses] = useState<UserAddress[]>([]);
  const [methods, setMethods] = useState<AccountPaymentMethod[]>([]);
  const [pmLast4, setPmLast4] = useState("");
  const [tab, setTab] = useState<'orders'|'addresses'|'methods'>('orders');
  const [isAddingAddress, setIsAddingAddress] = useState(false);
  const [editingAddressId, setEditingAddressId] = useState<string | null>(null);
  const [addressActionInProgress, setAddressActionInProgress] = useState(false);
  const [addressMutationId, setAddressMutationId] = useState<string | null>(null);
  const { show } = useToast();
  const [tracking, setTracking] = useState(false);
  const editingAddress = useMemo(() => addresses.find((a) => a.id === editingAddressId) || null, [addresses, editingAddressId]);
  const { data: orders, error: ordersError, isLoading: ordersLoading, mutate: reloadOrders } = useSWR(
    session?.token && (!reauth || !mayCollect && !orderLoginEnabled) ? ['/api/account/orders?limit=50', session.token] as const : null,
    async ([path, token]): Promise<Array<{ id: string; status: string; total: number | null; currency: string | null }>> => {
      const response = await buyerFetch(path, token);
      if (!response.ok) {
        throw new Error(response.status === 401 ? 'Сессия истекла. Войдите в кабинет снова.' : 'Не удалось загрузить заказы.');
      }
      return response.json();
    },
    { refreshInterval: tracking ? 4000 : 0 }
  );

  const requestJson = useCallback(async (input: RequestInfo, init: RequestInit = {}) => {
    const headers = new Headers(init.headers as HeadersInit | undefined);
    headers.set('accept', 'application/json');
    if (session?.token) {
      headers.set('authorization', `Bearer ${session.token}`);
    }

    const response = await fetch(input, { ...init, headers });
    const text = await response.text();
    let payload: any = null;

    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = text;
      }
    }

    if (!response.ok) {
      const message = payload && typeof payload === 'object'
        ? (payload.message as string) || (payload.error as string)
        : undefined;
      throw new Error(message || `Запрос завершился с кодом ${response.status}`);
    }

    return payload;
  }, [session?.token]);

  const handleError = useCallback((error: unknown, fallback: string) => {
    const message = error instanceof Error && error.message ? error.message : fallback;
    show({ type: 'error', text: message });
  }, [show]);

  const refreshAddresses = useCallback(async (notifyOnError = true) => {
    try {
      const data = await requestJson('/api/account/addresses');
      if (Array.isArray(data)) {
        const sorted = data.map(normalizeUserAddress).sort((a, b) => Number(!!b.is_default) - Number(!!a.is_default));
        setAddresses(sorted);
      } else {
        setAddresses([]);
      }
    } catch (error) {
      console.error('Не удалось загрузить адреса', error);
      if (notifyOnError) {
        handleError(error, 'Не удалось загрузить адреса');
      }
    }
  }, [requestJson, handleError]);

  const refreshMethods = useCallback(async (notifyOnError = true) => {
    try {
      const data = await requestJson('/api/account/payment_methods');
      if (Array.isArray(data)) {
        setMethods(data as AccountPaymentMethod[]);
      } else {
        setMethods([]);
      }
    } catch (error) {
      console.error('Не удалось загрузить платёжные методы', error);
      if (notifyOnError) {
        handleError(error, 'Не удалось загрузить платёжные методы');
      }
    }
  }, [requestJson, handleError]);

  const handleCreateAddress = useCallback(
    async (formValue: AddressFormValue) => {
      setAddressActionInProgress(true);
      setAddressMutationId(null);
      try {
        const payload = formValueToUserAddressPayload(formValue);
        await requestJson('/api/account/addresses', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        });
        await refreshAddresses(false);
        setIsAddingAddress(false);
        show({ type: 'success', text: 'Адрес сохранён' });
      } catch (error) {
        throw error;
      } finally {
        setAddressActionInProgress(false);
        setAddressMutationId(null);
      }
    },
    [requestJson, refreshAddresses, show],
  );

  const handleUpdateAddress = useCallback(
    async (id: string, formValue: AddressFormValue) => {
      setAddressActionInProgress(true);
      setAddressMutationId(id);
      try {
        const payload = formValueToUserAddressPayload(formValue);
        await requestJson(`/api/account/addresses/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...payload, meta: payload.meta ?? {} }),
        });
        await refreshAddresses(false);
        setEditingAddressId(null);
        show({ type: 'success', text: 'Адрес обновлён' });
      } catch (error) {
        throw error;
      } finally {
        setAddressActionInProgress(false);
        setAddressMutationId(null);
      }
    },
    [requestJson, refreshAddresses, show],
  );

  const handleMakeDefaultAddress = useCallback(
    async (id: string) => {
      setAddressActionInProgress(true);
      setAddressMutationId(id);
      try {
        await requestJson(`/api/account/addresses/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ is_default: true }),
        });
        await refreshAddresses(false);
        show({ type: 'success', text: 'Адрес по умолчанию обновлён' });
      } catch (error) {
        handleError(error, 'Не удалось обновить адрес');
      } finally {
        setAddressActionInProgress(false);
        setAddressMutationId(null);
      }
    },
    [requestJson, refreshAddresses, show, handleError],
  );

  const handleDeleteAddress = useCallback(
    async (id: string) => {
      if (typeof window !== 'undefined') {
        const confirmed = window.confirm('Удалить адрес?');
        if (!confirmed) {
          return;
        }
      }

      setAddressActionInProgress(true);
      setAddressMutationId(id);
      try {
        await requestJson(`/api/account/addresses/${encodeURIComponent(id)}`, {
          method: 'DELETE',
        });
        await refreshAddresses(false);
        if (editingAddressId === id) {
          setEditingAddressId(null);
        }
        show({ type: 'success', text: 'Адрес удалён' });
      } catch (error) {
        handleError(error, 'Не удалось удалить адрес');
      } finally {
        setAddressActionInProgress(false);
        setAddressMutationId(null);
      }
    },
    [requestJson, refreshAddresses, show, handleError, editingAddressId],
  );

  const paymentStatusLabels = useMemo<Record<string, string>>(() => ({
    active: 'активен',
    inactive: 'отключен',
    requires_action: 'требует действий',
  }), []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setReauth(params.get('reauth') === '1' && !!localReturnPath(params.get('redirect')));
    setOrderLogin(params.get('order-login') === '1');
    const update = () => setSess(getSession());
    update();
    window.addEventListener(sessionEventName, update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener(sessionEventName, update);
      window.removeEventListener('storage', update);
    };
  }, []);
  // OAuth callback via URL param
  useEffect(() => {
    if (typeof window === 'undefined' || !mayCollect) return;
    const usp = new URLSearchParams(window.location.search);
    const oauthEmail = usp.get('oauth_email');
    const oauthProvider = usp.get('oauth_provider');
    const error = usp.get('error');
    
    if (error) {
      let errorMessage = 'Неизвестная ошибка';
      switch (error) {
        case 'access_denied':
          errorMessage = 'Доступ запрещен. Попробуйте еще раз.';
          break;
        case 'invalid_request':
          errorMessage = 'Некорректный запрос. Попробуйте еще раз.';
          break;
        case 'oauth_failed':
          errorMessage = 'Ошибка авторизации через социальную сеть.';
          break;
        case 'missing_parameters':
          errorMessage = 'Отсутствуют необходимые параметры.';
          break;
        default:
          errorMessage = `Ошибка авторизации: ${error}`;
      }
      
      show({ type: 'error', text: errorMessage });
      usp.delete('error');
      const url = `${window.location.pathname}${usp.toString() ? '?' + usp.toString() : ''}${window.location.hash}`;
      window.history.replaceState(null, '', url);
      return;
    }
    
    if (oauthEmail && !session) {
      const s: Session = { email: oauthEmail, token: `oauth_${oauthProvider}_${Date.now()}` };
      setSession(s);
      setSess(s);
      show({ type: 'success', text: `Вход через ${oauthProvider === 'google' ? 'Google' : 'VK'} выполнен` });
      usp.delete('oauth_email');
      usp.delete('oauth_provider');
      const url = `${window.location.pathname}${usp.toString() ? '?' + usp.toString() : ''}${window.location.hash}`;
      window.history.replaceState(null, '', url);
    }
  }, [mayCollect, session, show]);


  useEffect(() => {
    const usp = new URLSearchParams(typeof window !== 'undefined' ? window.location.hash.replace(/^#/, '') : '');
    const t = (usp.get('tab') as any) || 'orders';
    if (t === 'addresses' || t === 'methods' || t === 'orders') setTab(t);
  }, []);
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const usp = new URLSearchParams(); usp.set('tab', tab);
      window.location.hash = usp.toString();
    }
  }, [tab]);

  useEffect(() => {
    if (!session?.token || !mayCollect) {
      setAddresses([]);
      setMethods([]);
      return;
    }

    refreshAddresses();
    if (mayManageLegacyPaymentMethods) refreshMethods();
  }, [mayCollect, mayManageLegacyPaymentMethods, session, refreshAddresses, refreshMethods]);

  const handleLogin = (newSession: Session) => {
    setSess(newSession);
    const path = localReturnPath(new URLSearchParams(window.location.search).get('redirect'));
    if (newSession?.token && path) window.location.replace(path);
    else {
      setReauth(false);
      setOrderLogin(false);
    }
  };

  if (!session || reauth && (mayCollect || orderLoginEnabled)) {
    const orderHistoryOnly = orderLoginEnabled && (
      orderLogin || (mayCollect ? legal?.checkoutAllowed === false : reauth)
    );
    if (!mayCollect && !orderHistoryOnly) return <>
      {title}
      <StoreUnavailable />
      {!pending && orderLoginEnabled && <p className="sf-container">
        <a href={orderHistoryLoginHref()}>Войти для просмотра заказов</a>
      </p>}
    </>;
    return (
      <>
        {title}
        <Header />
        
        <div style={{ 
          maxWidth: 600, 
          margin: "0 auto", 
          padding: 32,
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          minHeight: '60vh'
        }}>
          <LoginForm key={String(orderHistoryOnly)} onLogin={handleLogin} orderHistoryOnly={orderHistoryOnly} />
        </div>
      </>
    );
  }

  return (
    <>
      {title}
      <Header />
      
      <div style={{ maxWidth: 900, margin: "0 auto", padding: 16 }}>
        <div style={{ display: "flex", justifyContent: "flex-start", alignItems: "center" }}>
          <h1>Личный кабинет</h1>
        </div>
        <div>Вы вошли как: {session.email}</div>
        {legal && privacy && <p><PrivacyPolicyLink notice={privacy} /></p>}
        {!mayCollect && <p role="status">Новые действия временно недоступны. Ранее оформленные заказы доступны ниже.</p>}
        {session.token && mayCollect && legal?.checkoutAllowed !== false && <AgentGrant key={session.token} token={session.token} />}
      <nav style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button onClick={() => setTab('orders')} aria-pressed={tab==='orders'}>Заказы</button>
        {session.token && mayCollect && <button onClick={() => setTab('addresses')} aria-pressed={tab==='addresses'}>Адреса</button>}
        {mayManageLegacyPaymentMethods && <button onClick={() => setTab('methods')} aria-pressed={tab==='methods'}>Платёжные методы</button>}
      </nav>

      {(tab === 'orders' || !mayCollect || tab === 'methods' && !mayManageLegacyPaymentMethods) && (
        <div>
          <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
            <button onClick={() => { void reloadOrders(); }} disabled={!session.token || ordersLoading}>Загрузить заказы</button>
            <button onClick={() => setTracking(!tracking)}>{tracking ? "Остановить трекинг" : "Включить трекинг"}</button>
          </div>
          {ordersLoading && <p>Загружаем заказы…</p>}
          {ordersError && <p role="status">{ordersError.message}{orderLoginEnabled && <> <a
            href={orderHistoryLoginHref()}>Войти для просмотра заказов</a></>}</p>}
          {orders?.length === 0 && !ordersError && <p>У вас пока нет заказов.</p>}
          <ul style={{ listStyle: "none", padding: 0, marginTop: 12 }}>
            {!ordersError && orders?.map((o) => (
              <li key={o.id} style={{ borderBottom: "1px solid #eee", padding: 8 }}>
                <a href={`/orders/${encodeURIComponent(o.id)}`} style={{ textDecoration: 'none' }}>#{o.id}</a> — {o.status} — {o.total ?? '—'} {o.currency}
              </li>
            ))}
          </ul>
        </div>
      )}

      {session.token && mayCollect && tab === 'addresses' && (
        <section style={{ marginTop: 24, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <h2 style={{ margin: 0 }}>Адреса доставки</h2>
            {!isAddingAddress && (
              <button
                type="button"
                onClick={() => {
                  setIsAddingAddress(true);
                  setEditingAddressId(null);
                }}
                disabled={addressActionInProgress}
              >
                Добавить адрес
              </button>
            )}
          </div>

          {isAddingAddress && (
            <div style={{ border: '1px solid #e5e7eb', borderRadius: 8, padding: 16, background: '#f9fafb' }}>
              <h3 style={{ marginTop: 0, marginBottom: 12 }}>Новый адрес</h3>
              <AddressForm
                submitLabel="Сохранить адрес"
                onSubmit={handleCreateAddress}
                onCancel={() => {
                  if (!addressActionInProgress) {
                    setIsAddingAddress(false);
                  }
                }}
                busy={addressActionInProgress}
              />
            </div>
          )}

          {addresses.length === 0 && !isAddingAddress && (
            <div style={{ padding: 16, borderRadius: 8, border: '1px dashed #d1d5db', color: '#6b7280', background: '#f9fafb' }}>
              Адресов пока нет. Добавьте адрес, чтобы ускорить оформление заказа.
            </div>
          )}

          <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
            {addresses.map((a) => {
              const isMutating = addressActionInProgress && addressMutationId === a.id;
              const formatted = formatAddressForDisplay({
                country: a.country,
                postal_code: a.postal_code ?? undefined,
                region: a.region ?? undefined,
                city: a.city ?? undefined,
                street: a.street ?? undefined,
                house: a.house ?? undefined,
                block: a.block ?? undefined,
                apartment: a.apartment ?? undefined,
              });
              const metaEntries = a.meta && typeof a.meta === 'object'
                ? Object.entries(a.meta).filter(([, value]) => {
                    if (value == null) return false;
                    return formatMetaValue(value).trim().length > 0;
                  })
                : [];

              if (editingAddressId === a.id) {
                return (
                  <li key={a.id} style={{ border: '1px solid #e5e7eb', borderRadius: 8, padding: 16, background: '#fff' }}>
                    <h3 style={{ marginTop: 0, marginBottom: 12 }}>Редактирование адреса</h3>
                    <AddressForm
                      initial={a}
                      submitLabel="Сохранить изменения"
                      onSubmit={async (value) => {
                        await handleUpdateAddress(a.id, value);
                      }}
                      onCancel={() => {
                        if (!addressActionInProgress) {
                          setEditingAddressId(null);
                        }
                      }}
                      busy={isMutating}
                    />
                  </li>
                );
              }

              return (
                <li key={a.id} style={{ border: '1px solid #e5e7eb', borderRadius: 8, padding: 16, background: '#fff', display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ fontWeight: 600 }}>{a.display || formatted || 'Без названия'}</div>
                    {formatted && <div style={{ fontSize: 13, color: '#4b5563' }}>{formatted}</div>}
                    {metaEntries.length > 0 && (
                      <div style={{ fontSize: 12, color: '#6b7280' }}>
                        {metaEntries.map(([key, value]) => `${key}: ${formatMetaValue(value)}`).join(', ')}
                      </div>
                    )}
                    <div style={{ fontSize: 12, color: '#6b7280', display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                      <span>ID: {a.id}</span>
                      {a.is_default && <span style={{ color: '#2563eb' }}>по умолчанию</span>}
                      {a.last_used_at && (
                        <span>последнее использование: {new Date(a.last_used_at).toLocaleString()}</span>
                      )}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingAddressId(a.id);
                        setIsAddingAddress(false);
                      }}
                      disabled={addressActionInProgress}
                    >
                      Редактировать
                    </button>
                    <button
                      type="button"
                      onClick={() => { void handleMakeDefaultAddress(a.id); }}
                      disabled={a.is_default || addressActionInProgress}
                    >
                      Сделать по умолчанию
                    </button>
                    <button
                      type="button"
                      onClick={() => { void handleDeleteAddress(a.id); }}
                      disabled={addressActionInProgress}
                    >
                      Удалить
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {mayManageLegacyPaymentMethods && tab === 'methods' && (<>
      <h2 style={{ marginTop: 24 }}>Платёжные методы</h2>
      <div style={{ display: "flex", gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
        <input placeholder="Последние 4 цифры" value={pmLast4} onChange={(e) => setPmLast4(e.target.value)} style={{ borderColor: pmLast4 && !/^[0-9]{4}$/.test(pmLast4) ? '#b00' : undefined }} />
        <button
          disabled={!/^[0-9]{4}$/.test(pmLast4)}
          onClick={async () => {
            try {
              await requestJson('/api/account/payment_methods', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ type: 'card', last4: pmLast4 }),
              });
              await refreshMethods();
              setPmLast4("");
              show({ type: 'success', text: 'Карта добавлена' });
            } catch (error) {
              handleError(error, 'Не удалось добавить платёжный метод');
            }
          }}
        >Добавить карту</button>
        {pmLast4 && !/^[0-9]{4}$/.test(pmLast4) && <div style={{ color: '#b00' }}>Введите последние 4 цифры</div>}
      </div>
      <ul style={{ listStyle: 'none', padding: 0 }}>
        {methods.map((m) => (
          <li key={m.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: 6, borderBottom: '1px solid #eee', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span>Карта **** {m.last4} {m.is_default ? '(по умолчанию)' : ''}</span>
              <span style={{ fontSize: 12, color: '#666' }}>ID: {m.id}</span>
              {m.status && <span style={{ fontSize: 12, color: '#555' }}>Статус: {paymentStatusLabels[m.status] || m.status}</span>}
            </div>
            <button
              disabled={m.is_default}
              onClick={async () => {
                try {
                  await requestJson(`/api/account/payment_methods?id=${m.id}`, {
                    method: 'PATCH',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ is_default: true }),
                  });
                  await refreshMethods();
                  show({ type: 'success', text: 'Метод по умолчанию обновлён' });
                } catch (error) {
                  handleError(error, 'Не удалось обновить платёжный метод');
                }
              }}
            >Сделать по умолчанию</button>
            <button
              onClick={async () => {
                try {
                  await requestJson(`/api/account/payment_methods?id=${m.id}`, { method: 'DELETE' });
                  await refreshMethods();
                  show({ type: 'success', text: 'Метод удалён' });
                } catch (error) {
                  handleError(error, 'Не удалось удалить платёжный метод');
                }
              }}
            >Удалить</button>
          </li>
        ))}
      </ul>
      </>)}
      </div>
    </>
  );
}


