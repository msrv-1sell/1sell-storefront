import Link from 'next/link';
import { createContext, useContext, useEffect, useState, type CSSProperties, type ReactNode } from 'react';

const targets = { home: '/', catalog: '/#catalog', account: '/account' } as const;
type Appearance = {
  theme: 'classic' | 'soft';
  accent: string;
  brand: string | null;
  headline: string | null;
  description: string | null;
  logo_url: string | null;
  cover_url: string | null;
  navigation: { target: keyof typeof targets; label: string }[];
};

const AppearanceContext = createContext<Appearance | null>(null);
export const useStoreAppearance = () => useContext(AppearanceContext);

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Appearance | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/appearance', { signal: controller.signal, cache: 'no-store' })
      .then(response => response.ok ? response.json() : null)
      .then(result => { if (!controller.signal.aborted) setSettings(result?.settings ?? null); })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const style = settings ? {
    '--appearance-accent': settings.accent,
    '--appearance-surface': settings.theme === 'soft' ? '#f4f7fb' : '#fff',
  } as CSSProperties : undefined;
  return <AppearanceContext.Provider value={settings}>
    <div className={settings ? 'store-appearance' : undefined} style={style}>{children}</div>
  </AppearanceContext.Provider>;
}

export function AppearanceNavigation({ settings }: { settings: Appearance }) {
  if (!settings.navigation.length) return null;
  return <nav className="store-appearance-nav" aria-label="Меню витрины">
    {settings.navigation.map(link => <Link key={link.target} href={targets[link.target]}>{link.label}</Link>)}
  </nav>;
}

export function StorefrontBanner() {
  const settings = useStoreAppearance();
  if (!settings || (!settings.headline && !settings.description && !settings.cover_url)) return null;
  return <section className="store-appearance-banner" aria-label="О магазине">
    {(settings.headline || settings.description) && <div>
      {settings.headline && <h2>{settings.headline}</h2>}
      {settings.description && <p>{settings.description}</p>}
    </div>}
    {settings.cover_url && <img src={settings.cover_url} alt="" />}
  </section>;
}
