import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { useI18n } from '../lib/i18n';
import type { AssistantResult } from '../lib/store-assistant';
import { PrivacyPolicyLink, useStorePolicies } from './SaleTerms';
import styles from './StoreAssistant.module.css';

const failureMessages = {
  exhausted: 'assistant_exhausted',
  disabled: 'assistant_disabled',
  rateLimited: 'assistant_rate_limited',
  unavailable: 'assistant_unavailable',
};

const rubles = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 2 });

export default function StoreAssistant() {
  const { t, lang } = useI18n();
  const { privacy, optionalFeaturesAllowed } = useStorePolicies();
  const [enabled, setEnabled] = useState(false);
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<AssistantResult['items']>([]);
  const [message, setMessage] = useState<'assistant_refine' | 'assistant_empty' | null>(null);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<keyof typeof failureMessages | null>(null);
  const blocked = failure === 'exhausted' || failure === 'disabled';
  const locale = lang === 'en' ? 'en-US' : 'ru-RU';

  useEffect(() => {
    if (!optionalFeaturesAllowed) return;
    const controller = new AbortController();
    fetch('/api/assistant', { signal: controller.signal })
      .then(async response => {
        if (response.ok && !controller.signal.aborted) setEnabled((await response.json()).enabled === true);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [optionalFeaturesAllowed]);

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!optionalFeaturesAllowed || pending || blocked) return;
    setPending(true);
    setMessage(null);
    setItems([]);
    setFailure(null);
    try {
      const response = await fetch('/api/assistant', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query }),
      });
      if (!response.ok) {
        const { error } = await response.json();
        if (response.status === 429) setFailure(error?.code === 'ai_token_limit_reached' ? 'exhausted' : 'rateLimited');
        else setFailure(error?.code === 'assistant_unavailable' ? 'disabled' : 'unavailable');
        return;
      }
      const result = await response.json() as AssistantResult;
      setItems(result.items);
      if (!result.shopping) setMessage('assistant_refine');
      else if (!result.items.length) setMessage('assistant_empty');
    } catch {
      setFailure('unavailable');
    } finally {
      setPending(false);
    }
  }

  if (!optionalFeaturesAllowed || !enabled || privacy === undefined) return null;
  return (
    <section className={styles.panel} aria-labelledby="store-assistant-title">
      <h2 id="store-assistant-title">{t('assistant_title')}</h2>
      <p id="store-assistant-privacy">
        {t('assistant_privacy')}
        {privacy && <> <PrivacyPolicyLink notice={privacy} lang={lang} /></>}
      </p>
      <form className={styles.form} onSubmit={search}>
        <div className={styles.query}>
          <label htmlFor="store-assistant-query">{t('assistant_query')}</label>
          <input id="store-assistant-query" aria-describedby="store-assistant-privacy" value={query} onChange={event => setQuery(event.target.value)}
            required minLength={2} maxLength={240} placeholder={t('assistant_example')} disabled={pending || blocked} />
        </div>
        <button className="sf-button--primary" disabled={pending || blocked} type="submit">
          {t(pending ? 'assistant_pending' : 'assistant_submit')}
        </button>
      </form>
      <div aria-live="polite" aria-busy={pending}>
        {failure && <p className={styles.message}>{t(failureMessages[failure])}</p>}
        {message && <p className={styles.message}>{t(message)}</p>}
        {items.length > 0 && <ul className={styles.results} aria-label={t('assistant_results')}>
          {items.map(item => <li className="sf-card" key={item.offer_id}>
            <Link href={{ pathname: '/product/[id]', query: { id: item.product_id, offer: item.offer_id } }}>{item.title}</Link>
            <div className={styles.details}>
              {item.color && <span>{t('color')} {item.color}</span>}
              {item.size && <span>{t('size')} {item.size}</span>}
              <span>{rubles.format(item.amount_kopecks / 100)}</span>
              <span>{t('assistant_available')} · {item.available_quantity.toLocaleString(locale)}</span>
            </div>
          </li>)}
        </ul>}
      </div>
      {failure && <a className={styles.catalogLink} href="#catalog-results">{t('assistant_catalog_link')}</a>}
    </section>
  );
}
