import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import styles from './StoreAssistant.module.css';

type Recommendation = {
  product_id: string;
  offer_id: string;
  title: string;
  amount_kopecks: number;
  available_quantity: number;
  color: string | null;
  size: string | null;
};

const rubles = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 2 });

export default function StoreAssistant() {
  const [enabled, setEnabled] = useState(false);
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<Recommendation[]>([]);
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const [exhausted, setExhausted] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/assistant', { signal: controller.signal })
      .then(async response => {
        if (response.ok && !controller.signal.aborted) setEnabled((await response.json()).enabled === true);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || exhausted) return;
    setPending(true);
    setMessage('');
    setItems([]);
    try {
      const response = await fetch('/api/assistant', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query }),
      });
      if (response.status === 429) {
        const { error } = await response.json();
        if (error?.code === 'ai_token_limit_reached') {
          setExhausted(true);
          setMessage('Лимит ИИ-помощника исчерпан. Подбор через каталог доступен.');
        } else {
          setMessage('Слишком много запросов. Попробуйте чуть позже.');
        }
        return;
      }
      if (!response.ok) throw new Error('Assistant unavailable');
      const result = await response.json() as { shopping: boolean; items: Recommendation[] };
      setItems(result.items);
      if (!result.shopping) setMessage('Опишите, какой товар вам нужен. Можно указать цвет, размер и бюджет.');
      else if (!result.items.length) setMessage('В наличии нет товаров по этим условиям. Попробуйте изменить запрос.');
    } catch {
      setMessage('Помощник временно недоступен. Подбор через каталог доступен.');
    } finally {
      setPending(false);
    }
  }

  if (!enabled) return null;
  return (
    <section className={styles.panel} aria-labelledby="store-assistant-title">
      <h2 id="store-assistant-title">Помощник по подбору товаров</h2>
      <form className={styles.form} onSubmit={search}>
        <div className={styles.query}>
          <label htmlFor="store-assistant-query">Что ищете?</label>
          <input id="store-assistant-query" value={query} onChange={event => setQuery(event.target.value)}
            required minLength={2} maxLength={240} placeholder="Синий рюкзак до 3 000 ₽" disabled={pending || exhausted} />
        </div>
        <button className="sf-button--primary" disabled={pending || exhausted} type="submit">
          {pending ? 'Подбираем…' : 'Подобрать товары'}
        </button>
      </form>
      <div aria-live="polite" aria-busy={pending}>
        {message && <p className={styles.message}>{message}</p>}
        {exhausted && <Link href="/catalog">Открыть каталог</Link>}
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
    </section>
  );
}
