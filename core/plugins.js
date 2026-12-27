/**
 * Core: реестр и загрузка плагинов домена.
 *
 * Домен объявляет слоты в манифесте (manifest.plugins): путь к ES-модулю
 * плагина относительно корня сайта. Core импортирует модуль динамически и
 * вызывает функции плагина, если он задан; иначе использует generic-поведение.
 * Core не знает имён доменов и не импортирует плагины статически.
 */

/**
 * Загрузить плагин домена по имени слота.
 *
 * @param {object} manifest манифест домена
 * @param {string} slot имя слота (например "card", "promptBridge")
 * @returns {Promise<object|null>} модуль плагина или null, если слот не задан
 */
export async function loadPlugin(manifest, slot) {
  const path = manifest?.plugins?.[slot];
  if (!path) return null;
  try {
    return await import(`../${path}`);
  } catch {
    return null;
  }
}
