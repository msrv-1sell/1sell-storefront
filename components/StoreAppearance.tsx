import Link from 'next/link';
import Router from 'next/router';
import { createContext, useContext, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { publicAppearanceSchema, standardAppearance, type PublicAppearance, type StoreAppearance } from '../lib/store-appearance';
import { useI18n } from '../lib/i18n';

const targets = { home: '/', catalog: '/#catalog', account: '/account' } as const;
const AppearanceContext = createContext(standardAppearance);
export const useStoreAppearance = () => useContext(AppearanceContext).settings;
export const useStorefrontLayout = () => useContext(AppearanceContext).layout;

const CHECK_INTERVAL_MS = 30_000;
const REQUEST_TIMEOUT_MS = 5_000;

function hasPaidLayout(appearance: PublicAppearance) {
  // Studio Pro is the only supported commercial layout in the current catalog.
  return appearance.layout === 'editorial' && appearance.settings?.storefront_id === 'studio-pro';
}

export function AppearanceProvider({ children, enabled = true }: { children: ReactNode; enabled?: boolean }) {
  const [loadedAppearance, setAppearance] = useState(standardAppearance);
  const appearance = enabled ? loadedAppearance : standardAppearance;
  const { settings } = appearance;
  useEffect(() => {
    if (!enabled) {
      setAppearance(standardAppearance);
      return;
    }

    let current = standardAppearance;
    let pending: { controller: AbortController; timeout: number } | undefined;
    let nextCheck: number | undefined;

    function stopCheck() {
      window.clearTimeout(nextCheck);
      nextCheck = undefined;
      if (pending) {
        window.clearTimeout(pending.timeout);
        pending.controller.abort();
        pending = undefined;
      }
    }

    function refresh() {
      stopCheck();
      const controller = new AbortController();

      function finish(result?: PublicAppearance) {
        if (pending?.controller !== controller) return;
        stopCheck();
        // Keep the merchant's verified settings when the layout cannot be revalidated.
        current = result ?? { ...current, layout: 'standard' };
        setAppearance(current);
        if (hasPaidLayout(current) && document.visibilityState === 'visible') {
          nextCheck = window.setTimeout(checkVisible, CHECK_INTERVAL_MS);
        }
      }

      pending = { controller, timeout: window.setTimeout(() => finish(), REQUEST_TIMEOUT_MS) };
      fetch('/api/appearance', { signal: controller.signal, cache: 'no-store', redirect: 'error' })
        .then(response => response.ok ? response.json() : null)
        .then(result => {
          const parsed = publicAppearanceSchema.safeParse(result);
          finish(parsed.success ? parsed.data : undefined);
        })
        .catch(() => finish());
    }

    function checkVisible() {
      if (!hasPaidLayout(current)) return;
      if (document.visibilityState !== 'visible') stopCheck();
      else if (!pending) refresh();
    }

    function startNavigation() {
      if (hasPaidLayout(current)) stopCheck();
    }

    function completeNavigation() {
      if (hasPaidLayout(current) && document.visibilityState === 'visible') refresh();
    }

    function restorePage(event: PageTransitionEvent) {
      if (event.persisted) checkVisible();
    }

    Router.events.on('routeChangeStart', startNavigation);
    Router.events.on('routeChangeComplete', completeNavigation);
    Router.events.on('routeChangeError', checkVisible);
    window.addEventListener('focus', checkVisible);
    window.addEventListener('pageshow', restorePage);
    document.addEventListener('visibilitychange', checkVisible);
    refresh();

    return () => {
      stopCheck();
      Router.events.off('routeChangeStart', startNavigation);
      Router.events.off('routeChangeComplete', completeNavigation);
      Router.events.off('routeChangeError', checkVisible);
      window.removeEventListener('focus', checkVisible);
      window.removeEventListener('pageshow', restorePage);
      document.removeEventListener('visibilitychange', checkVisible);
    };
  }, [enabled]);

  const style = settings ? {
    '--appearance-accent': settings.accent,
    '--appearance-surface': settings.theme === 'soft' ? '#f4f7fb' : '#fff',
  } as CSSProperties : undefined;
  return <AppearanceContext.Provider value={appearance}>
    <div className={settings || appearance.layout === 'editorial' ? 'store-appearance' : undefined}
      data-storefront-layout={appearance.layout} style={style}>{children}</div>
  </AppearanceContext.Provider>;
}

export function AppearanceNavigation({ settings }: { settings: StoreAppearance }) {
  const { t } = useI18n();
  if (!settings.navigation.length) return null;
  return <nav className="store-appearance-nav" aria-label={t('store_navigation')}>
    {settings.navigation.map(link => <Link key={link.target} href={targets[link.target]}>{link.label}</Link>)}
  </nav>;
}

export function StorefrontBanner() {
  const settings = useStoreAppearance();
  const { t } = useI18n();
  if (!settings || (!settings.headline && !settings.description && !settings.cover_url)) return null;
  return <section className="store-appearance-banner" aria-label={t('about_store')}>
    {(settings.headline || settings.description) && <div>
      {settings.headline && <h2>{settings.headline}</h2>}
      {settings.description && <p>{settings.description}</p>}
    </div>}
    {settings.cover_url && <img src={settings.cover_url} alt="" />}
  </section>;
}

export function EditorialHero() {
  const appearance = useStoreAppearance();
  const { t } = useI18n();
  return (
    <section className="editorial-hero" aria-labelledby="editorial-hero-title">
      <div className="editorial-hero-copy">
        <h1 id="editorial-hero-title">{appearance?.headline || appearance?.brand || '1sell'}</h1>
        {appearance?.description && <p>{appearance.description}</p>}
        <a className="editorial-hero-link" href="#catalog">
          {t('browse_catalog')} <span aria-hidden="true">↓</span>
        </a>
      </div>
      {appearance?.cover_url && (
        <div className="editorial-hero-media"><img src={appearance.cover_url} alt="" decoding="async" /></div>
      )}
    </section>
  );
}
