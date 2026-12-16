import backdrop from '../assets/storefront/home-backdrop.webp';
import sculpture from '../assets/storefront/home-sculpture.webp';
import { useI18n } from '../lib/i18n';
import { useStoreAppearance } from './StoreAppearance';

export default function StorefrontHero() {
  const appearance = useStoreAppearance();
  const { t } = useI18n();
  const cover = appearance?.cover_url;

  return (
    <section className="home-hero" aria-labelledby="home-hero-title">
      <div className="home-hero-copy">
        <h1 id="home-hero-title">{appearance?.headline || t('home_headline')}</h1>
        {appearance?.description && <p>{appearance.description}</p>}
        <a className="home-hero-link" href="#catalog">
          {t('browse_catalog')} <span aria-hidden="true">↓</span>
        </a>
      </div>
      <div className={cover ? 'home-hero-art home-hero-custom' : 'home-hero-art'} aria-hidden="true">
        {cover ? (
          <img className="home-hero-cover" src={cover} alt="" decoding="async" />
        ) : (
          <>
            <img className="home-hero-backdrop" src={backdrop.src} alt="" fetchPriority="high" />
            <img className="home-hero-sculpture" src={sculpture.src} alt="" fetchPriority="high" />
          </>
        )}
      </div>
    </section>
  );
}
