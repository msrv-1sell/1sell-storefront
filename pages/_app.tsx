import { PrivacyPolicyLink, SaleTermsProvider, SellerTerms, useStorePolicies } from "../components/SaleTerms";
import type { AppProps, NextWebVitalsMetric } from "next/app";
import { useEffect, useState } from "react";
import { CartProvider, useCart } from "../lib/cart_context";
import { ToastProvider } from "../lib/toast";
import { I18nProvider, useI18n } from "../lib/i18n";
import Head from "next/head";
import { AppearanceProvider } from "../components/StoreAppearance";
import { initSentry, sendWebVital } from "../lib/monitoring";
import "../styles/globals.css";

export default function App({ Component, pageProps }: AppProps) {
  initSentry();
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
        <CartProvider>
          <Head>
            {process.env.NEXT_PUBLIC_CORE_API_BASE_URL && require('react').createElement('link', { rel: 'preconnect', href: process.env.NEXT_PUBLIC_CORE_API_BASE_URL })}
            {/* Use createElement in dev to avoid jsxDEV edge in some toolchains */}
            {require('react').createElement('meta', { name: 'theme-color', content: '#111827' })}
          </Head>
          <AppearanceProvider>
            <SaleTermsProvider terms={pageProps.saleTerms} privacy={pageProps.privacyNotice}>
              <SkipLink />
              <main id="main">
                <Component {...pageProps} />
              </main>
              <SaleTermsFooter showSeller={!pageProps.saleTerms} />
              <LangSwitcher />
            </SaleTermsProvider>
          </AppearanceProvider>
        </CartProvider>
      </ToastProvider>
    </I18nProvider>
  );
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


function SkipLink() {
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
      Пропустить к содержимому
    </a>
  );
}



function SaleTermsFooter({ showSeller }: { showSeller: boolean }) {
  const { terms, privacy } = useStorePolicies();
  const sellerTerms = showSeller ? terms?.terms : null;
  return sellerTerms || privacy ? (
    <footer style={{ maxWidth: 1200, margin: "0 auto", padding: 16 }}>
      {sellerTerms && <SellerTerms terms={sellerTerms} current />}
      {privacy && <PrivacyPolicyLink notice={privacy} />}
    </footer>
  ) : null;
}
