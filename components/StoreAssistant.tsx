import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import type { AssistantResult } from '../lib/store-assistant';
import { PrivacyPolicyLink, useStorePolicies } from './SaleTerms';
import styles from './StoreAssistant.module.css';

const failureMessages = {
  exhausted: 'Лимит ИИ-помощника исчерпан. Подбор через каталог доступен.',
  disabled: 'Помощник недоступен. Подбор через каталог доступен.',
  rateLimited: 'Слишком много запросов. Попробуйте чуть позже или продолжите поиск в каталоге.',
  unavailable: 'Помощник временно недоступен. Подбор через каталог доступен.',
};

const rubles = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 2 });

export default function StoreAssistant() {
  const { privacy, optionalFeaturesAllowed } = useStorePolicies();
  const [enabled, setEnabled] = useState(false);
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<AssistantResult['items']>([]);
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<keyof typeof failureMessages | null>(null);
  const blocked = failure === 'exhausted' || failure === 'disabled';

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
    setMessage('');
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
      if (!result.shopping) setMessage('Опишите, какой товар вам нужен. Можно указать цвет, размер и бюджет.');
      else if (!result.items.length) setMessage('В наличии нет товаров по этим условиям. Попробуйте изменить запрос.');
    } catch {
      setFailure('unavailable');
    } finally {
      setPending(false);
    }
  }

  if (!optionalFeaturesAllowed || !enabled || privacy === undefined) return null;
  return (
    <section className={styles.panel} aria-labelledby="store-assistant-title">
      <h2 id="store-assistant-title">Помощник по подбору товаров</h2>
      <p id="store-assistant-privacy">
        Не вводите в запрос личные данные, например имя, телефон или адрес.
        {privacy && <> <PrivacyPolicyLink notice={privacy} /></>}
      </p>
      <form className={styles.form} onSubmit={search}>
        <div className={styles.query}>
          <label htmlFor="store-assistant-query">Что ищете?</label>
          <input id="store-assistant-query" aria-describedby="store-assistant-privacy" value={query} onChange={event => setQuery(event.target.value)}
            required minLength={2} maxLength={240} placeholder="Синий рюкзак до 3 000 ₽" disabled={pending || blocked} />
        </div>
        <button className="sf-button--primary" disabled={pending || blocked} type="submit">
          {pending ? 'Подбираем…' : 'Подобрать товары'}
        </button>
      </form>
      <div aria-live="polite" aria-busy={pending}>
        {(failure || message) && <p className={styles.message}>{failure ? failureMessages[failure] : message}</p>}
        {items.length > 0 && <ul className={styles.results} aria-label="Результаты подбора">
          {items.map(item => <li className="sf-card" key={item.offer_id}>
            <Link href={{ pathname: '/product/[id]', query: { id: item.product_id, offer: item.offer_id } }}>{item.title}</Link>
            <div className={styles.details}>
              {item.color && <span>Цвет {item.color}</span>}
              {item.size && <span>Размер {item.size}</span>}
              <span>{rubles.format(item.amount_kopecks / 100)}</span>
              <span>В наличии {item.available_quantity.toLocaleString('ru-RU')} шт.</span>
            </div>
          </li>)}
        </ul>}
      </div>
      {failure && <a className={styles.catalogLink} href="#catalog-results">Перейти к товарам каталога</a>}
    </section>
  );
}
