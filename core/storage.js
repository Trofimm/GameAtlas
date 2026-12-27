/**
 * Общее хранилище настроек: namespace `atlas:<domain>:<key>`.
 *
 * Значения сериализуются в JSON. При недоступном хранилище (отключено,
 * quota, приватный режим) — тихий fallback в память сессии, без падения
 * сайта. Legacy-миграции нет: старых ключей в коде не было.
 */

const memory = new Map();

/** Ключ хранилища: atlas:<domainId>:<key>. */
export function nsKey(domainId, key) {
  return `atlas:${domainId}:${key}`;
}

/**
 * Прочитать значение домена. Сначала кэш сессии, затем localStorage;
 * при отсутствии/ошибке — fallback.
 */
export function read(domainId, key, fallback) {
  const fullKey = nsKey(domainId, key);
  if (memory.has(fullKey)) return memory.get(fullKey);
  try {
    const raw = globalThis.localStorage.getItem(fullKey);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/**
 * Записать значение домена. Кэш сессии обновляется всегда; в localStorage
 * значение попадает, если хранилище доступно.
 */
export function write(domainId, key, value) {
  const fullKey = nsKey(domainId, key);
  memory.set(fullKey, value);
  try {
    globalThis.localStorage.setItem(fullKey, JSON.stringify(value));
  } catch {
    // Хранилище недоступно — значение живёт только в памяти сессии.
  }
}
