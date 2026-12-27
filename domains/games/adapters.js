/**
 * Доменные адаптеры games: связка generic-ядра core/ui с данными домена.
 *
 * Core не знает ни об именах полей, ни о словаре тегов: он получает
 * дескриптор слоя тегов отсюда и читает надписи по ключам из texts.json.
 */

import { MECHANICS } from "./mechanics.js";
import { isBoardOnly } from "./platformRules.js";

/**
 * Носители, исключаемые из трактовок лексикона: режим «только настольная»
 * отбрасывает чтения, несовместимые с настольным форматом.
 * settings — настройки промпта (поле platforms).
 */
export function excludedTargetsFor(settings) {
  return isBoardOnly(settings?.platforms) ? ["настольная"] : [];
}

/**
 * Дефолты настроек промпта (core хранит их как есть, не зная имён полей).
 * Пустые массивы — носитель свободен, теги слоя не выбраны. Жанр не
 * настраивается: автожанр вычисляется от профиля и показывается только
 * для чтения. Порог трактовки в UI не вынесен: декодер использует дефолт 0.30.
 * Сырой вектор включён всегда; детализация по умолчанию максимальная.
 */
export const promptSettingsDefaults = {
  maxFeatures: 10,
  maxPairs: 5,
  includeNeighbors: true,
  platforms: [],
  mechanics: [],
};

/**
 * Слой тегов домена: поле объекта с тегами, словарь и ключи надписей.
 * title/note/emptyNote — пути к строкам в domains/games/texts.json.
 */
export const tagLayer = {
  field: "mechanics",
  dictionary: MECHANICS,
  familyKey: "family",
  labelKey: "label",
  descKey: "desc",
  titleKey: "sidebar.panels.mechanics",
  noteKey: "sidebar.mechanicsNote",
  emptyNoteKey: "sidebar.mechanicsEmpty",
};

/**
 * Разрешает дескриптор слоя тегов в готовый объект с надписями.
 *
 * @param {object} texts содержимое domains/games/texts.json
 * @returns {object} дескриптор с полями title/note/emptyNote (строки)
 */
export function resolveTagLayer(texts) {
  const at = (path) =>
    path.split(".").reduce((acc, key) => (acc == null ? undefined : acc[key]), texts);
  return {
    ...tagLayer,
    title: at(tagLayer.titleKey) ?? tagLayer.field,
    note: at(tagLayer.noteKey) ?? "",
    emptyNote: at(tagLayer.emptyNoteKey) ?? "",
  };
}
