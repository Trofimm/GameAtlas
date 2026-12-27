/**
 * Core: производные дескрипторы рубрики домена.
 *
 * Рубрика (domains/<id>/rubric.json) — единый источник правды об осях.
 * Этот модуль превращает её в плоские списки для рендера и декодеров:
 * порядок осей = порядок компонент вектора. Доменных слов нет.
 */

/**
 * Плоский список осей в порядке рубрики.
 * Форма совместима с прежним адаптером FEATURES: { key, label, group, short, desc }.
 *
 * @param {object} rubric валидированная рубрика домена
 * @returns {{key:string, label:string, group:string, short:string, desc:string}[]}
 */
export function rubricFeatures(rubric) {
  const groupsById = new Map((rubric.groups ?? []).map((g) => [g.id, g]));
  return rubric.axes.map((axis) => ({
    key: axis.id,
    label: axis.name,
    group: groupsById.get(axis.group)?.name ?? axis.group,
    short: axis.short,
    desc: axis.description,
  }));
}

/**
 * Цвета смысловых групп по имени группы: единый источник для профилей и легенд.
 *
 * @param {object} rubric валидированная рубрика домена
 * @returns {Object<string, string>}
 */
export function rubricGroupHues(rubric) {
  return Object.fromEntries((rubric.groups ?? []).map((g) => [g.name, g.hue]));
}
