[English](README.md) · Русский

# E2E Tests for Facets and Cyrillic Support

Этот набор тестов проверяет функциональность фасетов (фильтров) с поддержкой кириллических символов.

## Запуск тестов

### Предварительные требования

1. Убедитесь, что приложение запущено:
```bash
npm run dev
```

2. Установите зависимости Playwright:
```bash
npx playwright install
```

### Запуск всех тестов

```bash
npx playwright test
```

### Запуск конкретных тестов

```bash
# Тесты для фасетов с кириллицей
npx playwright test facets-cyrillic.spec.ts

# Базовые тесты функциональности
npx playwright test basic-facets.spec.ts
```

### Запуск в режиме отладки

```bash
npx playwright test --debug
```

### Запуск с UI

```bash
npx playwright test --ui
```

## Описание тестов

### facets-cyrillic.spec.ts

Тесты для проверки поддержки кириллических символов в фасетах:

- **Отображение кириллических labels**: Проверяет, что фильтры отображаются с правильными кириллическими названиями (Цвет, Размер, и т.д.)
- **URL с кириллическими фильтрами**: Проверяет корректную работу URL с кириллическими значениями фильтров
- **Активные фильтры**: Проверяет отображение активных фильтров с кириллическими labels
- **Навигация с фильтрами**: Проверяет сохранение фильтров при навигации по категориям
- **Кодирование/декодирование URL**: Проверяет правильное кодирование кириллических символов в URL
- **Очистка фильтров**: Проверяет функциональность очистки всех фильтров

### basic-facets.spec.ts

Базовые тесты функциональности:

- **Загрузка страницы каталога**: Проверяет корректную загрузку страницы с фасетами
- **Взаимодействие с фильтрами**: Проверяет базовую функциональность клика по фильтрам
- **Навигация по категориям**: Проверяет переходы между категориями

## Структура тестов

Тесты организованы по функциональным областям:

1. **Facets with Cyrillic Support** - тесты специфичные для кириллицы
2. **Catalog Navigation with Cyrillic** - тесты навигации с кириллическими символами
3. **Basic Facets Functionality** - базовые тесты функциональности

## Примеры использования

### Тестирование фильтрации по цвету

```typescript
// Применение фильтра по цвету
const colorFilter = page.locator('text=Цвет').locator('..');
const firstColorCheckbox = colorFilter.locator('input[type="checkbox"]').first();
await firstColorCheckbox.click();

// Проверка активных фильтров
const activeFilters = page.locator('.sf-active-filters');
await expect(activeFilters).toBeVisible();
await expect(activeFilters.locator('text=Цвет:')).toBeVisible();
```

### Тестирование навигации

```typescript
// Переход в категорию
const categoryLink = page.locator('a[href*="/catalog/"]').first();
await categoryLink.click();

// Проверка breadcrumbs
const breadcrumbs = page.locator('nav ol');
await expect(breadcrumbs).toBeVisible();
```

## Отладка

Если тесты падают, используйте следующие команды для отладки:

```bash
# Запуск с подробным выводом
npx playwright test --reporter=list

# Запуск конкретного теста в режиме отладки
npx playwright test facets-cyrillic.spec.ts --debug

# Генерация отчета
npx playwright show-report
```

## Примечания

- Тесты используют `networkidle` для ожидания завершения загрузки
- Все селекторы основаны на CSS-классах компонентов
- Тесты учитывают, что некоторые элементы могут отсутствовать (условные проверки)
- URL тестируется на предмет корректного кодирования кириллических символов
