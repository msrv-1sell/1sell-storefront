/**
 * Универсальная функция для преобразования ключей атрибутов в читабельный вид
 * Преобразует snake_case, kebab-case в Title Case
 * Заменяет подчеркивания и дефисы на пробелы
 * Не использует словари - универсальная для любых ключей
 */
export function humanizeKey(key: string): string {
  if (/\s|[А-ЯЁ]/u.test(key)) return key;
  return key
    .replace(/[_-]/g, ' ') // Заменяем подчеркивания и дефисы на пробелы
    .split(' ')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()) // Title Case
    .join(' ');
}

export function storefrontAttributeLabel(key: string, translate: (key: string) => string): string {
  const builtIn = ['color', 'size', 'brand', 'material', 'gender'].includes(key);
  return builtIn ? translate(key) : humanizeKey(key);
}

/**
 * Рендерит значение атрибута в читабельном виде
 * Массивы отображаются как чипы
 * Объекты с value_label_ru извлекают это значение
 * Пустые значения не отображаются
 */
export function renderAttributeValue(value: any): string | string[] | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  if (Array.isArray(value)) {
    if (value.length === 0) return null;
    return value.map(item => {
      if (typeof item === 'boolean') return item ? 'Да' : 'Нет';
      // Если элемент массива - объект с value_label_ru, извлекаем его
      if (typeof item === 'object' && item !== null && item.value_label_ru) {
        return item.value_label_ru;
      }
      return String(item);
    });
  }

  if (typeof value === 'object') {
    // Если это объект с value_label_ru (например, из атрибутов офера), извлекаем значение
    if (value.value_label_ru) {
      return value.value_label_ru;
    }
    // Для других объектов используем JSON
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return String(value);
    }
  }

  if (typeof value === 'boolean') return value ? 'Да' : 'Нет';
  return String(value);
}
