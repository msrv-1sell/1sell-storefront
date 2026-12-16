import { createContext, useContext, useEffect, useMemo, useState } from "react";

type Dict = Record<string, string>;
const ru: Dict = {
  catalog: "Каталог",
  search: "Поиск",
  category: "Категория",
  add_to_cart: "В корзину",
  product: "Товар",
  offers: "Офферы",
  cart: "Корзина",
  back_to_catalog: "← Каталог",
  price: "Цена",
  catalog_description: "Каталог товаров с фильтрами и поиском",
  browse_catalog: "Смотреть каталог",
  home_headline: "Найдите своё.",
  store_navigation: "Меню витрины",
  about_store: "О магазине",
  filters_categories: "Фильтры и категории",
  sort_by: "Сортировка",
  sort_default: "По умолчанию",
  price_low_high: "Цена: по возрастанию",
  price_high_low: "Цена: по убыванию",
  title_ascending: "Название: А-Я",
  title_descending: "Название: Я-А",
  price_from: "Цена от",
  price_to: "до",
  products_loading: "Загрузка товаров…",
  products_empty: "Товары не найдены",
  catalog_error: "Ошибка загрузки каталога",
  page_short: "Стр.",
  page_of: "из",
  previous_page: "Предыдущая страница",
  next_page: "Следующая страница",
  page_size: "На странице",
  search_site: "Поиск по сайту",
  sign_in: "Войти",
  home: "Главная",
  filters: "Фильтры",
  filters_loading: "Загрузка фильтров…",
  filters_empty: "Фильтры не найдены",
  clear_filters: "Очистить все",
  active_filters: "Активные фильтры",
  remove_filter: "Удалить фильтр",
  categories: "Категории",
  color: "Цвет",
  size: "Размер",
  brand: "Бренд",
  material: "Материал",
  gender: "Пол",
};
const en: Dict = {
  catalog: "Catalog",
  search: "Search",
  category: "Category",
  add_to_cart: "Add to cart",
  product: "Product",
  offers: "Offers",
  cart: "Cart",
  back_to_catalog: "← Catalog",
  price: "Price",
  catalog_description: "Browse, search and filter the product catalog",
  browse_catalog: "Explore the catalog",
  home_headline: "Find your thing.",
  store_navigation: "Store navigation",
  about_store: "About the store",
  filters_categories: "Filters and categories",
  sort_by: "Sort by",
  sort_default: "Default",
  price_low_high: "Price: low to high",
  price_high_low: "Price: high to low",
  title_ascending: "Name: A–Z",
  title_descending: "Name: Z–A",
  price_from: "Price from",
  price_to: "to",
  products_loading: "Loading products…",
  products_empty: "No products found",
  catalog_error: "Unable to load the catalog",
  page_short: "Page",
  page_of: "of",
  previous_page: "Previous page",
  next_page: "Next page",
  page_size: "Per page",
  search_site: "Search the store",
  sign_in: "Sign in",
  home: "Home",
  filters: "Filters",
  filters_loading: "Loading filters…",
  filters_empty: "No filters available",
  clear_filters: "Clear all",
  active_filters: "Active filters",
  remove_filter: "Remove filter",
  categories: "Categories",
  color: "Color",
  size: "Size",
  brand: "Brand",
  material: "Material",
  gender: "Gender",
};

type I18nCtx = {
  lang: "ru" | "en";
  setLang: (l: "ru" | "en") => void;
  t: (k: keyof typeof ru) => string;
};

const Ctx = createContext<I18nCtx | null>(null);

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLang] = useState<"ru" | "en">("ru");
  // Restore language from localStorage
  useEffect(() => {
    if (typeof window !== "undefined") {
      const saved = window.localStorage.getItem("lang");
      if (saved === "ru" || saved === "en") {
        setLang(saved);
      }
    }
  }, []);
  // Persist selected language
  useEffect(() => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem("lang", lang);
      document.documentElement.lang = lang;
    }
  }, [lang]);
  const dict = lang === "ru" ? ru : en;
  const value = useMemo<I18nCtx>(() => ({
    lang,
    setLang,
    t: (key) => {
      const translation = dict[key];
      return typeof translation === 'string' ? translation : key;
    },
  }), [lang, dict]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n() {
  const v = useContext(Ctx);
  if (!v) throw new Error("I18nProvider is required");
  return v;
}


