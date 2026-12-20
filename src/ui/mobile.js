/**
 * Мобильный режим: панели переключаются нижней панелью вкладок,
 * карточка и окно настроек занимают весь экран между шапкой и вкладками.
 */

export const mobileMQ = window.matchMedia("(max-width: 760px)");

export function isMobile() {
  return mobileMQ.matches;
}
