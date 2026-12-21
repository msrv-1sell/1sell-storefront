import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useCart } from '../lib/cart_context';
import { formatSaleAmount } from '../lib/sale-terms';
import { useI18n } from '../lib/i18n';
import { getSession, setSession as persistSession, Session, sessionEventName } from '../lib/session';
import UserProfile from './UserProfile';
import { AppearanceNavigation, useStoreAppearance } from './StoreAppearance';
import { useStorePolicies } from './SaleTerms';

interface HeaderProps {
  onSearch?: (query: string) => void;
  sticky?: boolean;
  className?: string;
}

const Header: React.FC<HeaderProps> = ({ onSearch, sticky = true, className }) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [session, setSessionState] = useState<Session>(null);
  const router = useRouter();
  const { cart } = useCart();
  const appearance = useStoreAppearance();
  const { t, lang } = useI18n();
  const { legal, privacy, pending } = useStorePolicies();
  const mayCollect = !pending && legal?.collectionAllowed !== false;

  const updateSession = useCallback(() => {
    setSessionState(getSession());
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    updateSession();

    const sessionListener = (event: Event) => {
      const custom = event as CustomEvent<{ session: Session | null }>;
      if (custom.detail && 'session' in custom.detail) {
        setSessionState(custom.detail.session ?? null);
      } else {
        updateSession();
      }
    };
    const storageListener = (_event: StorageEvent) => updateSession();

    window.addEventListener(sessionEventName, sessionListener as EventListener);
    window.addEventListener('storage', storageListener);

    return () => {
      window.removeEventListener(sessionEventName, sessionListener as EventListener);
      window.removeEventListener('storage', storageListener);
    };
  }, [updateSession]);

  // Функция выхода
  const handleLogout = () => {
    persistSession(null);
    setSessionState(null);
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!mayCollect) return;
    if (searchQuery.trim()) {
      if (onSearch) {
        onSearch(searchQuery.trim());
      } else {
        // По умолчанию переходим на главную с поисковым запросом
        router.push(`/?q=${encodeURIComponent(searchQuery.trim())}`);
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleSearch(e);
    }
  };

  // Вычисляем количество товаров и сумму
  const itemCount = cart.items.length;
  const totalSum = cart.total ?? cart.items.reduce((sum, item) => sum + (item.price || 0) * item.qty, 0);

  return (
    <header className={[appearance && 'store-appearance-header', className].filter(Boolean).join(' ') || undefined} style={{
      backgroundColor: appearance ? 'var(--appearance-surface)' : '#fff',
      borderBottom: '1px solid #e5e7eb',
      padding: '12px 0',
      ...(sticky ? { position: 'sticky', top: 0, zIndex: 100 } : {})
    }}>
      <div className="storefront-header-row" style={{
        maxWidth: 1200,
        margin: '0 auto',
        padding: '0 16px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between'
      }}>
        {/* Логотип */}
        <Link href="/" className="store-appearance-brand" style={{ textDecoration: 'none', color: 'inherit' }}>
          {appearance?.logo_url && <img src={appearance.logo_url} alt="" />}
          <div style={{
            fontSize: 24,
            fontWeight: 700,
            color: appearance ? '#111827' : '#2563eb'
          }}>
            {appearance?.brand ?? '1sell'}
          </div>
        </Link>

        {/* Поиск - по центру */}
        {mayCollect && <form className="storefront-search" onSubmit={handleSearch}>
          {legal && privacy && <a href={privacy.url} rel="noopener noreferrer" target="_blank" className="store-privacy-link">
            Политика обработки персональных данных
          </a>}
          <div style={{ position: 'relative' }}>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={t('search_site')}
              aria-label={t('search_site')}
              style={{
                width: '100%',
                padding: '12px 44px 12px 16px',
                border: '2px solid #e5e7eb',
                borderRadius: 8,
                fontSize: 16,
                outline: 'none',
                transition: 'border-color 0.2s'
              }}
              onFocus={(e) => e.target.style.borderColor = '#2563eb'}
              onBlur={(e) => e.target.style.borderColor = '#e5e7eb'}
            />
            <button
              type="submit"
              aria-label={t('search')}
              style={{
                position: 'absolute',
                right: 8,
                top: '50%',
                transform: 'translateY(-50%)',
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                padding: 8,
                color: '#6b7280'
              }}
            >
              🔍
            </button>
          </div>
        </form>}

        {/* Навигация */}
        <nav className="storefront-header-nav">
          <Link href="/cart" className="storefront-header-cart" style={{
            textDecoration: 'none',
            color: '#374151',
            fontSize: 14,
            fontWeight: 500,
            display: 'flex',
            alignItems: 'center',
            minWidth: 0,
            overflowWrap: 'anywhere',
            gap: 8,
            padding: '8px 12px',
            borderRadius: 6,
            backgroundColor: itemCount > 0 ? '#f3f4f6' : 'transparent',
            transition: 'background-color 0.2s'
          }}>
            <span>{t('cart')}</span>
            {itemCount > 0 && (
              <div style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                fontSize: 12,
                lineHeight: 1.2
              }}>
                <span style={{ fontWeight: 600, color: '#2563eb' }}>
                  {itemCount} {lang === 'en'
                    ? (itemCount === 1 ? 'item' : 'items')
                    : (itemCount === 1 ? 'товар' : itemCount < 5 ? 'товара' : 'товаров')}
                </span>
                <span style={{ color: '#6b7280' }}>
                  {formatSaleAmount(totalSum)}
                </span>
              </div>
            )}
          </Link>
          {session && !mayCollect ? (
            <Link href="/account#tab=orders">Мои заказы</Link>
          ) : session ? (
            <UserProfile session={session} onLogout={handleLogout} />
          ) : (
            <Link href="/account" style={{
              textDecoration: 'none',
              color: '#374151',
              fontSize: 14,
              fontWeight: 500,
              padding: '8px 12px',
              borderRadius: 6,
              backgroundColor: '#f3f4f6',
              transition: 'background-color 0.2s'
            }}>
              {t('sign_in')}
            </Link>
          )}
        </nav>
      </div>
      {appearance && <AppearanceNavigation settings={appearance} />}
    </header>
  );
};

export default Header;
