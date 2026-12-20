/**
 * Мобильный режим: панели переключаются нижней панелью вкладок,
 * карточка и окно настроек занимают весь экран между шапкой и вкладками.
 *
 * Планшеты (сенсорный экран, pointer: coarse) получают мобильную раскладку
 * и в ландшафте — до 1366px. Тач-ноутбуки с мышью (pointer: fine) остаются
 * на десктопной версии. Условие должно совпадать с media-запросом в CSS.
 */

export const MOBILE_QUERY = "(max-width: 760px), (pointer: coarse) and (max-width: 1366px)";

export const mobileMQ = window.matchMedia(MOBILE_QUERY);

export function isMobile() {
  return mobileMQ.matches;
}
