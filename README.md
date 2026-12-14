# 1sell Headless Storefront

Это headless фронтенд для интернет-магазина 1sell, который работает исключительно с Core API и не хранит собственные данные.

## 🎯 Архитектура

### Headless подход
- **Нет локальной базы данных** - все данные хранятся в Core API
- **Нет локального хранения пользователей** - аутентификация через Core API
- **Нет локальной корзины** - корзина управляется Core API
- **Только токены и сессии** - минимальное хранение для работы с Core API

### Что хранится локально
- `sf_session_v1` - токен аутентификации пользователя
- `sf_cart_id` - ID корзины для связи с Core API
- `sf_favorites` - избранные товары (опционально)

## 🚀 Быстрый старт

### 1. Установка зависимостей
```bash
nvm use
npm ci
```

### 2. Настройка переменных окружения
Создайте файл `.env.local` в корне проекта (если его ещё нет) и задайте в нём необходимые переменные:

**Обязательные переменные:**
- `CORE_API_BASE_URL` - URL Core API
- `NEXT_PUBLIC_STANDALONE_PWA_ORIGIN` разрешает регистрацию service worker для отдельной установки.
  Укажите точный HTTPS origin без пути при сборке, если внешний сервер этой установки
  самостоятельно обслуживает файлы автономного режима. Для SaaS оставляйте переменную пустой.

**Переменные для мониторинга:**
- `NEXT_PUBLIC_APP_ENV` — окружение (`development`, `staging`, `production`)
- `NEXT_PUBLIC_SENTRY_DSN` / `SENTRY_DSN` — DSN для клиента и сервера (для staging можно использовать `NEXT_PUBLIC_SENTRY_DSN_STAGING` и `SENTRY_DSN_STAGING`)
- `NEXT_PUBLIC_METRICS_ENDPOINT` — путь для отправки Web Vitals (по умолчанию `/api/metrics/webvitals`)

**Конфигурация из Core API:**
- OAuth credentials (Google, VK) загружаются автоматически через `/meta/auth-config`
- Настройки аутентификации (OTP, пароли) приходят из Core API
- Никаких локальных переменных окружения для OAuth не требуется

### 3. Запуск
```bash
npm run dev
```

## Проверки релиза

Node.js закреплён в `.nvmrc`. CI устанавливает зависимости из `package-lock.json`,
проверяет OpenAPI, запускает Jest и TypeScript, собирает приложение и проверяет
агентский чекаут в Chromium с тестовыми ответами API и платёжного провайдера.

`python3 scripts/validate_openapi.py` проверяет [Core OpenAPI 0.1.43](contracts/http/core.openapi.yaml),
локальные ссылки, операции и совпадение с сохранёнными типами. CI использует файлы
этого репозитория и установленные зависимости. Для обновления контракта возьмите
OpenAPI и дерево DTO из одного снимка Core, обновите закреплённую версию валидатора,
запустите `npm run gen:types` и повторите проверку. Для проверки отдельного кандидата
скрипту можно передать путь к локальному YAML или архиву.

Для запуска браузерной проверки после сборки выполните `npm run e2e:install`,
затем `npm run test:agent-checkout`.

## 📋 Функциональность

### ✅ Реализовано
- **Аутентификация**: Email/пароль, OTP, OAuth (Google, VK) - все через Core API
- **Каталог товаров**: Проксирование запросов в Core API
- **Корзина**: Управление через Core API
- **Профиль пользователя**: Данные из Core API
- **Поиск и фильтрация**: Проксирование в Core API; все фасетные фильтры собраны в `SidebarFilters`, отдельный компонент `DynamicFilters` удалён как дублирующий функциональность

### 🔧 Технические особенности
- **Next.js 16** с Pages Router
- **TypeScript** для типизации
- **SWR** для кэширования данных
- **Проксирование API** - все запросы идут в Core API
- **Минимальное хранение** - только токены и ID корзины
- **Конфигурация из Core API** - все настройки загружаются динамически
- **Headless архитектура** - никаких локальных переменных окружения

## 🛠 API Endpoints

Все API endpoints являются прокси к Core API:

### Конфигурация
- `GET /api/meta/auth-config` → `GET {CORE_API}/meta/auth-config` (кэш 60с)

### Аутентификация
- `POST /api/auth/password` → `POST {CORE_API}/api/auth/login|register`
- `POST /api/auth/otp/send` → `POST {CORE_API}/api/auth/otp/send`
- `POST /api/auth/otp/verify` → `POST {CORE_API}/api/auth/otp/verify`
- `GET /api/auth/google/start` → OAuth redirect
- `GET /api/auth/google/callback` → `POST {CORE_API}/api/auth/oauth/callback`

### Каталог
- `GET /api/catalog/categories` → `GET {CORE_API}/catalog/categories`
- `GET /api/catalog/products` → `GET {CORE_API}/catalog/products`
- `GET /api/catalog/facets` → `GET {CORE_API}/catalog/facets`

### Корзина (через Core API напрямую)
- `POST /api/cart/items` → `POST {CORE_API}/api/cart/items`
- `DELETE /api/cart/items/:id` → `DELETE {CORE_API}/api/cart/items/:id`
- `GET /api/cart` → `GET {CORE_API}/api/cart`

## 🔒 Безопасность

### Аутентификация
- Все запросы аутентификации проксируются в Core API
- Токены JWT передаются в заголовке `Authorization: Bearer <token>`
- OAuth интеграция через Core API

### Защита маршрутов
- Middleware проверяет токены аутентификации
- Защищенные маршруты требуют валидный токен
- Редирект на страницу входа при отсутствии токена

### Утилиты аутентификации на клиенте
- `useAuthGuard` — хук для проверки сессии в компонентах. Возвращает состояние авторизации, методы `login/logout` и выполняет редирект при необходимости.
- `AuthLoadingSpinner` — готовый индикатор проверки авторизации для состояний загрузки.
- `authenticatedFetch` — обёртка над `fetch`, автоматически добавляющая токен и вызывающая обработку 401/403 ошибок.
- Пример использования в `pages/account.tsx` и `pages/orders.tsx`.

## 📊 Мониторинг

### Логирование
- Все ошибки API логируются
- Проксирование ошибок от Core API
- OAuth ошибки детально логируются

### Метрики
- Время ответа Core API
- Количество ошибок проксирования
- Статистика аутентификации

## 🚀 Деплой

### Vercel (рекомендуется)
```bash
vercel --prod
```

### Docker
```bash
docker build -t 1sell-headless .
docker run -p 3000:3000 1sell-headless
```

### Nginx конфигурация
```nginx
server {
    listen 80;
    server_name your-domain.com;
    
    location / {
        proxy_pass http://localhost:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }
}
```

## 🔧 Разработка

### Структура проекта
```
├── components/          # React компоненты
├── lib/                # Утилиты (cart_client, oauth_utils)
├── pages/              # API routes (прокси к Core API)
├── public/             # Статические файлы
└── styles/             # CSS стили
```

### Основные компоненты
- `LoginForm` - форма входа/регистрации
- `CatalogGrid` - сетка товаров
- `CategoryTree` - дерево категорий
- `SafeImage` - безопасная загрузка изображений
- `UserProfile` - профиль пользователя

### API Routes
Все API routes в `pages/api/` являются прокси к Core API:
- Валидация входных данных
- Проксирование запросов
- Обработка ошибок
- Передача токенов аутентификации

## 📞 Поддержка

При возникновении проблем:
1. Проверьте доступность Core API
2. Убедитесь в правильности переменных окружения
3. Проверьте токены аутентификации
4. Обратитесь к документации Core API

## 📄 Лицензия

MIT License - см. файл LICENSE для деталей.

### Маршрутизация магазинов в SaaS

Задайте серверную переменную `SAAS_VERIFIED_DOMAINS` с JSON-объектом вида
`{"alpha.example.test":"alpha","beta.example.test":"beta"}`. Ключи содержат
проверенные домены в нижнем регистре без порта и завершающей точки. Используйте
те же соответствия доменов и магазинов в Core. Входной прокси должен сохранять
исходный `Host`, проверенный для входного TLS-соединения.

Витрина отклоняет неизвестный домен с HTTP 404. BFF соединяется с Core по
серверному `CORE_API_BASE_URL` (например, `http://core:8080/api/v1`) и передаёт
канонический домен в HTTP-заголовке `Host`. Для публичного кэша сохраняйте домен
в ключе и учитывайте `Vary: Host`. При отсутствии `SAAS_VERIFIED_DOMAINS`
действует режим одного магазина.

### Условия дистанционной продажи

Включите условия через серверную переменную `STORE_SALE_TERMS` с JSON-объектом,
ключи которого совпадают с идентификаторами магазинов. В SaaS витрина публикует
запись для магазина, выбранного по домену. В режиме одного магазина
используется `CORE_TENANT_ID` (по умолчанию `default`). Задайте
`CORE_API_BASE_URL` с префиксом Core API, например `http://core:8080/api/v1/`.

Формат синтетической конфигурации для локальной проверки:

```json
{
  "demo-shop": {
    "approvedBySeller": true,
    "version": "demo-1",
    "seller": {
      "name": "Учебный магазин",
      "inn": "0000000000",
      "registrationNumber": "0000000000000",
      "address": "Учебный адрес",
      "email": "seller@example.test"
    },
    "documents": {
      "offer": "https://example.test/offer/demo-1",
      "payment": "https://example.test/payment/demo-1",
      "delivery": "https://example.test/delivery/demo-1",
      "returns": "https://example.test/returns/demo-1"
    }
  }
}
```

Для реального магазина продавец утверждает реквизиты и тексты всех четырёх
документов перед установкой `approvedBySeller: true`. При изменении содержания
выпускайте новую версию с неизменяемыми ссылками на документы этой версии.
Витрина сверяет утверждённые версию и URL оферты с `GET /api/v1/meta/sale-terms`
для домена магазина. При расхождении оформление блокируется. Если магазин
не активировал условия, действует прежний сценарий оформления.

Core сохраняет согласие вместе с созданием заказа или подтверждением расчёта
и возвращает версию в заголовке `X-Sale-Terms-Version`. Адрес передаётся в данных
доставки заказа. Если остались старые синтетические записи расчётов, можно указать
их закрытый каталог в `STORE_SALE_ACCEPTANCE_DIR` с правом чтения для витрины.

### Оплата оформленного заказа в SaaS

В профиле оплаты Core укажите HTTPS-адрес витрины с путём `/checkout/return`
как `return_url`. Core добавляет `order_id`. При возврате витрина запрашивает
состояние оплаты сохранённого заказа. Гостю нужна та же сессия браузера.

Команды собирают витрину и запускают синтетический сценарий с локальным
имитатором Core и перехватом страницы провайдера.

```bash
npm run build
npx playwright test --config playwright-order-payment.config.ts
```
