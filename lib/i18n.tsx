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
  assistant_title: "Помощник по подбору товаров",
  assistant_privacy: "Не вводите в запрос личные данные, например имя, телефон или адрес.",
  assistant_query: "Что ищете?",
  assistant_example: "Опишите товар и бюджет",
  assistant_submit: "Подобрать товары",
  assistant_pending: "Подбираем…",
  assistant_results: "Результаты подбора",
  assistant_available: "В наличии",
  assistant_refine: "Опишите, какой товар вам нужен. Можно указать цвет, размер и бюджет.",
  assistant_empty: "В наличии нет товаров по этим условиям. Попробуйте изменить запрос.",
  assistant_exhausted: "Лимит ИИ-помощника исчерпан. Подбор через каталог доступен.",
  assistant_disabled: "Помощник недоступен. Подбор через каталог доступен.",
  assistant_rate_limited: "Слишком много запросов. Попробуйте чуть позже или продолжите поиск в каталоге.",
  assistant_unavailable: "Помощник временно недоступен. Подбор через каталог доступен.",
  assistant_catalog_link: "Перейти к товарам каталога",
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
  product_variants: "Варианты товара",
  linked_variant_unavailable: "Вариант по ссылке недоступен.",
  choose_another_variant: "Выберите другой вариант.",
  product_description: "Описание",
  product_specs: "Характеристики товара",
  variant_specs: "Характеристики варианта",
  variant_out_of_stock: "Нет в наличии",
  cart_adding: "Добавление...",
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
  assistant_title: "Shopping assistant",
  assistant_privacy: "Keep personal details like your name, phone number or address out of your request.",
  assistant_query: "What are you looking for?",
  assistant_example: "Describe the product and your budget",
  assistant_submit: "Find products",
  assistant_pending: "Finding products…",
  assistant_results: "Suggested products",
  assistant_available: "In stock",
  assistant_refine: "Describe what you're looking for. You can include a color, size or budget.",
  assistant_empty: "No in-stock products match. Try changing your request.",
  assistant_exhausted: "The shopping assistant has reached its limit. You can still browse the catalog.",
  assistant_disabled: "The shopping assistant is unavailable. You can still browse the catalog.",
  assistant_rate_limited: "Too many requests. Try again later or keep browsing the catalog.",
  assistant_unavailable: "The shopping assistant is temporarily unavailable. You can still browse the catalog.",
  assistant_catalog_link: "Browse the catalog",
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
  product_variants: "Product variants",
  linked_variant_unavailable: "The linked variant is unavailable.",
  choose_another_variant: "Choose another variant.",
  product_description: "Description",
  product_specs: "Product specifications",
  variant_specs: "Variant specifications",
  variant_out_of_stock: "Out of stock",
  cart_adding: "Adding…",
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


