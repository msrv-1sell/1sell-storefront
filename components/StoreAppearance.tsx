import Link from 'next/link';
import { createContext, useContext, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { publicAppearanceSchema, standardAppearance, type StoreAppearance } from '../lib/store-appearance';
import { useI18n } from '../lib/i18n';

const targets = { home: '/', catalog: '/#catalog', account: '/account' } as const;
const AppearanceContext = createContext(standardAppearance);
export const useStoreAppearance = () => useContext(AppearanceContext).settings;
export const useStorefrontLayout = () => useContext(AppearanceContext).layout;

export function AppearanceProvider({ children, enabled = true }: { children: ReactNode; enabled?: boolean }) {
  const [appearance, setAppearance] = useState(standardAppearance);
  const { settings } = appearance;
  useEffect(() => {
    if (!enabled) {
      setAppearance(standardAppearance);
      return;
    }
    const controller = new AbortController();
    fetch('/api/appearance', { signal: controller.signal, cache: 'no-store' })
      .then(response => response.ok ? response.json() : null)
      .then(result => {
        if (controller.signal.aborted) return;
        const parsed = publicAppearanceSchema.safeParse(result);
        if (parsed.success) setAppearance(parsed.data);
      })
      .catch(() => {});
    return () => controller.abort();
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
