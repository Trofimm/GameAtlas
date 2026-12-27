/**
 * Совместимый адаптер к рубрике домена games (domains/games/rubric.json).
 *
 * Единый источник истины о характеристиках вынесен в рубрику домена;
 * этот модуль сохраняет прежний публичный интерфейс (FEATURES, FEATURE_KEYS,
 * FEATURE_GROUPS, GROUP_HUES, MODEL_VERSION, toVector) для существующих
 * импортеров (src/*, tools/*). Порядок элементов рубрики определяет
 * порядок компонент в векторе профиля. Менять порядок нельзя без
 * пересчёта версии модели (см. MODEL_VERSION в рубрике).
 */

import RUBRIC from "../../domains/games/rubric.json" with { type: "json" };
import { toVector as toVectorFromRubric } from "../../core/state/vector.js";

export const MODEL_VERSION = RUBRIC.modelVersion;

const GROUPS_BY_ID = new Map(RUBRIC.groups.map((g) => [g.id, g]));

/** прежняя форма: { key, label, group (имя группы), short, desc } */
export const FEATURES = RUBRIC.axes.map((axis) => ({
  key: axis.id,
  label: axis.name,
  group: GROUPS_BY_ID.get(axis.group).name,
  short: axis.short,
  desc: axis.description,
}));

export const FEATURE_KEYS = FEATURES.map((f) => f.key);

export const FEATURE_GROUPS = RUBRIC.groups.map((g) => g.name);

/** Цвета смысловых групп: единый источник для профилей, ползунков и легенд. */
export const GROUP_HUES = Object.fromEntries(RUBRIC.groups.map((g) => [g.name, g.hue]));

/**
 * Вектор профиля из объекта игры. Порядок строго соответствует FEATURES.
 * Принимает и объект { key: value }, и массив чисел в порядке FEATURE_KEYS
 * (так features хранятся в агрегате data/games.json).
 */
export function toVector(features) {
  return toVectorFromRubric(features, RUBRIC);
}