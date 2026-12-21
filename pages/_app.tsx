import { PrivacyPolicyLink, SaleTermsProvider, SellerTerms, StoreUnavailable, useStorePolicies } from "../components/SaleTerms";
import type { AppProps, NextWebVitalsMetric } from "next/app";
import { useEffect, useState } from "react";
import { CartProvider, useCart } from "../lib/cart_context";
import { ToastProvider } from "../lib/toast";
import { I18nProvider, useI18n } from "../lib/i18n";
import Head from "next/head";
import { AppearanceProvider } from "../components/StoreAppearance";
import { sendWebVital, setBrowserMonitoringAllowed } from "../lib/monitoring";
import { isExistingOrderPage, storeComplaintsLabel } from "../lib/legal-publication";
import { storefrontPageLanguage } from "../lib/storefront-locales";
import "../styles/globals.css";
import "../styles/storefront-home.css";

export default function App({ Component, pageProps, router }: AppProps) {
  useEffect(() => {
    const origin = process.env.NEXT_PUBLIC_STANDALONE_PWA_ORIGIN;
    if (!origin || window.location.protocol !== 'https:' || window.location.origin !== origin ||
        !('serviceWorker' in navigator)) return;

    const register = () => { void navigator.serviceWorker.register('/sw.js').catch(() => {}); };
    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register, { once: true });
    return () => window.removeEventListener('load', register);
  }, []);
  return (
    <I18nProvider>
      <ToastProvider>
        <SaleTermsProvider terms={pageProps.saleTerms} privacy={pageProps.privacyNotice}
          complaints={pageProps.complaints} legal={pageProps.legal} page={router.asPath}>
          <StoreProviders>
              <Head>
                {/* Use createElement in dev to avoid jsxDEV edge in some toolchains */}
                {require('react').createElement('meta', { name: 'theme-color', content: '#111827' })}
              </Head>
              <OptionalServices />
              <SkipLink pathname={router.pathname} />
              <main id="main">
                <StorePage pathname={router.pathname}><Component {...pageProps} /></StorePage>
              </main>
              <SaleTermsFooter showSeller={!pageProps.saleTerms} localize={router.pathname === '/cart'} />
              <LangSwitcher />
          </StoreProviders>
        </SaleTermsProvider>
      </ToastProvider>
    </I18nProvider>
  );
}

function StoreProviders({ children }: { children: React.ReactNode }) {
  const { legal } = useStorePolicies();
  const enabled = legal?.collectionAllowed !== false;
  return <CartProvider enabled={enabled}><AppearanceProvider enabled={enabled}>{children}</AppearanceProvider></CartProvider>;
}

function StorePage({ children, pathname }: { children: React.ReactNode; pathname: string }) {
  const { legal, pending } = useStorePolicies();
  if (legal?.collectionAllowed === false && !isExistingOrderPage(pathname)) {
    return pending ? <p role="status">Проверяем доступность витрины…</p> : <StoreUnavailable />;
  }
  return children;
}

function OptionalServices() {
  const { optionalFeaturesAllowed } = useStorePolicies();
  useEffect(() => {
    setBrowserMonitoringAllowed(optionalFeaturesAllowed);
    return () => setBrowserMonitoringAllowed(false);
  }, [optionalFeaturesAllowed]);
  return optionalFeaturesAllowed && process.env.NEXT_PUBLIC_CORE_API_BASE_URL
    ? <Head><link rel="preconnect" href={process.env.NEXT_PUBLIC_CORE_API_BASE_URL} /></Head>
    : null;
}

export function reportWebVitals(metric: NextWebVitalsMetric) {
  // Map next metric format to our sender
  void sendWebVital({ name: metric.name, value: metric.value as number, id: metric.id, label: metric.label });
}

function LangSwitcher() {
  const { lang, setLang } = useI18n();
  return (
    <div className="language-switcher">
      <div className="language-switcher-control">
        <button type="button" onClick={() => setLang(lang === "ru" ? "en" : "ru")}>{lang.toUpperCase()}</button>
      </div>
    </div>
  );
}


function SkipLink({ pathname }: { pathname: string }) {
  const { lang } = useI18n();
  const [focused, setFocused] = useState(false);
  const hidden: React.CSSProperties = { position: "absolute", left: -10000, top: "auto", width: 1, height: 1, overflow: "hidden" };
  const visible: React.CSSProperties = { position: "static", width: "auto", height: "auto" };
  return (
    <a
      href="#main"
      style={focused ? visible : hidden}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      {storefrontPageLanguage(pathname, lang) === 'en' ? 'Skip to content' : 'Пропустить к содержимому'}
    </a>
  );
}



function SaleTermsFooter({ showSeller, localize }: { showSeller: boolean; localize: boolean }) {
  const { terms, privacy, complaints } = useStorePolicies();
  const { lang } = useI18n();
  const language = localize ? lang : 'ru';
  const sellerTerms = showSeller ? terms?.terms : null;
  return sellerTerms || privacy || complaints ? (
    <footer style={{ maxWidth: 1200, margin: "0 auto", padding: 16 }}>
      {sellerTerms && <SellerTerms terms={sellerTerms} current lang={language} />}
      {privacy && <PrivacyPolicyLink notice={privacy} lang={language} />}
      {complaints && <p><a href={complaints} target="_blank" rel="noopener noreferrer">
        {language === 'en' ? 'Contact the seller or submit a complaint' : storeComplaintsLabel}
      </a></p>}
    </footer>
  ) : null;
}
