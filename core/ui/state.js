/**
 * Состояние приложения и производные выборки.
 *
 * Здесь живёт единственный источник правды о том, что видно на карте:
 * фильтры, выбранные объекты, активные слои, режим генерации.
 * Рендер читает состояние, элементы управления его меняют.
 *
 * Поля объекта, группировки и метрика размера берутся из манифеста домена
 * (filters.chips / filters.groups / sizeBy.field); доменные имена полей
 * в этом модуле не зашиты. Сырые поля объекта сохраняются как есть —
 * доменные плагины читают их по именам из манифеста.
 */

import { toVector } from "../state/vector.js";
import { pairwiseDistances, knnIndices } from "../../core/math/metrics.js";
import { resolveProjection } from "../../core/math/projection.js";
import { projectTags } from "../../core/tags/tagSpace.js";
import { buildTagWeights, weightedJaccard } from "../../core/tags/overlap.js";
import { buildWardTree } from "../../core/math/clustering.js";
import { matchesSearch } from "./search.js";

/**
 * Приводит сырой JSON датасета к внутренней модели.
 *
 * savedProjection — зафиксированная совместная проекция: t-SNE объектов
 * и посевных якорей одной картой. Если она покрывает все объекты и ничего
 * не удалено, координаты берутся из неё: карта не перестраивается при
 * пополнении базы. Новые объекты размещаются интерполяцией по якорям той же
 * карты. Полная пересборка — только явной командой tools/build_projection.mjs
 * (совместный t-SNE дорог для браузера).
 *
 * manifest — манифест домена: facetFields (фильтры-чипы), groupField
 * (группировка ориентиров), sizeField (метрика размера).
 * tagLayer — дескриптор слоя тегов домена { field, dictionary }; null,
 * если слоя тегов нет.
 * rubric — рубрика домена (обязательна): порядок осей задаёт вектор профиля.
 */
export function buildModel(rawItems, savedProjection = null, manifest = null, tagLayer = null, rubric = null) {
  if (!rubric || !Array.isArray(rubric.axes) || !rubric.axes.length) {
    throw new Error("buildModel: domain rubric is required");
  }
  const tagField = tagLayer?.field ?? null;
  const tagDictionary = tagLayer?.dictionary ?? null;
  const items = rawItems.map((raw, index) => ({
    ...raw,
    index,
    vector: toVector(raw.features, rubric),
    // В агрегате текстовые поля опущены — карточка догружает их из
    // исходного профиля (data.itemFile из манифеста).
    detailsLoaded: Boolean(raw.description || raw.rationale || raw.sources?.length),
    // Слой тегов: в агрегате — индексы по порядку словаря домена
    // или null, если запись не размечена. Разворачиваем в описания тегов.
    tags:
      tagField == null
        ? null
        : Array.isArray(raw[tagField])
          ? raw[tagField].map((i) => tagDictionary?.[i] ?? null).filter(Boolean)
          : raw[tagField] ?? null,
  }));

  const vectors = items.map((item) => item.vector);
  const dist = pairwiseDistances(vectors);
  const neighbors = knnIndices(dist, items.length, 8);

  const { coords, anchors, info: projectionInfo } = resolveProjection(items, vectors, savedProjection);

  // Слой тегов: отдельная раскладка по тегам (взвешенный Жаккар → MDS).
  // Не смешивается с проекцией осей и считается по своим наборам id тегов.
  const tagLists = items.map((item) =>
    Array.isArray(item.tags) ? item.tags.map((t) => t.id).filter(Boolean) : [],
  );
  const tagCoords = projectTags(tagLists);
  const tagWeights = buildTagWeights(tagLists);

  const tree = buildWardTree(vectors);

  const years = items.map((item) => item.year).filter((y) => Number.isFinite(y));

  // Группировка ориентиров: поле из манифеста; объект {field, top} задаёт
  // лимит значений на объект (top: 1 — только первое/главное значение).
  const groupsConfig = manifest?.filters?.groups ?? null;
  const groupField = typeof groupsConfig === "string" ? groupsConfig : groupsConfig?.field ?? null;
  const groupTop = typeof groupsConfig === "object" && groupsConfig !== null ? groupsConfig.top ?? null : null;

  // Фильтры-чипы: набор значений каждого поля домена (sorted unique).
  const facetFields = manifest?.filters?.chips ?? [];
  const facets = {};
  for (const field of facetFields) {
    facets[field] = uniqueSorted(items.flatMap((item) => item[field] ?? []));
  }

  // Range-фильтры (manifest.filters.ranges): числовые поля с ползунками мин/макс.
  // Граница сверху — максимум по данным; объекты без значения поля скрываются,
  // только когда нижняя граница поднята выше нуля.
  const rangeFields = (Array.isArray(manifest?.filters?.ranges) ? manifest.filters.ranges : [])
    .filter((r) => r && typeof r.field === "string");
  const rangeExtents = {};
  for (const { field } of rangeFields) {
    const values = items.map((item) => item[field]).filter((v) => Number.isFinite(v));
    rangeExtents[field] = [0, values.length ? Math.max(...values) : 0];
  }

  // Диапазон и сумма значений метрики размера — шкала площадей точек.
  const sizeField = manifest?.sizeBy?.field ?? null;
  const knownSizes = sizeField
    ? items.map((item) => fieldOf(item, sizeField) ?? 0).filter((h) => h > 0)
    : [];
  const hoursTotal = knownSizes.reduce((acc, h) => acc + h, 0);

  return {
    modelVersion: rubric.modelVersion,
    items,
    vectors,
    dist,
    neighbors,
    projection: projectionInfo,
    coords,
    tagCoords,
    tagWeights,
    anchors,
    tree,
    facetFields,
    facets,
    rangeFields,
    rangeExtents,
    groupField,
    groupTop,
    sizeField,
    yearRange: years.length ? [Math.min(...years), Math.max(...years)] : [0, 0],
    hoursExtent: knownSizes.length ? [Math.min(...knownSizes), Math.max(...knownSizes)] : null,
    hoursTotal,
  };
}

/** Значение поля по пути с точками ("activity.hours"). */
function fieldOf(item, path) {
  return path
    .split(".")
    .reduce((acc, key) => (acc == null ? undefined : acc[key]), item);
}

function uniqueSorted(values) {
  return [...new Set(values)].sort((a, b) => String(a).localeCompare(String(b), "ru"));
}

/** Начальное состояние приложения. */
export function createState(model, domain = null) {
  // Фильтры-чипы: множество выбранных значений на каждое поле домена.
  const filters = {};
  for (const field of model.facetFields ?? []) filters[field] = new Set();

  // Range-фильтры: { from, to } на каждое числовое поле манифеста.
  const rangeFilters = {};
  for (const { field, min } of model.rangeFields ?? []) {
    rangeFilters[field] = { from: min ?? 0, to: model.rangeExtents[field]?.[1] ?? 0 };
  }

  return {
    model,

    // Конфигурация домена: манифест и тексты (null — без домена).
    domain,

    // Матрица трактовок; null, если не загрузилась.
    lexicon: null,

    // Настройки промпта (общие для сессии). Состав и дефолты задаёт домен
    // через адаптеры (promptSettingsDefaults); core хранит их как есть.
    promptSettings: { ...(domain?.adapters?.promptSettingsDefaults ?? {}) },

    // Режим карты: "rules" — пространство осей (t-SNE),
    // "tags" — пространство тегов (взвешенный Жаккар → MDS).
    mapMode: "rules",

    // Координаты точек на карте (активная проекция режима).
    coords: model.coords,

    // Что выбрано.
    selection: null, // { type: 'item' | 'cluster' | 'hypothesis' | 'space', index }
    hover: null,

    // Фильтры.
    search: "",
    yearFrom: model.yearRange[0],
    yearTo: model.yearRange[1],
    filters,
    rangeFilters,
    tagFilter: new Set(),
    onlyHighConfidence: false,

    // Слои. Точки — база карты, не отключаются.
    // Размер точек всегда отражает метрику размера домена.
    layers: {
      clusters: true,
      groupLabels: true,
      hypotheses: true,
    },

    // Вид.
    view: { x: 0, y: 0, scale: 1 },

    // Генерация гипотез.
    lab: {
      open: false,
      mode: "mutate",
      // Мутация профиля — отклонение N-мерного профиля характеристик.
      mutation: 0.35,
      // Мутация тегов — изменение набора тегов.
      tagMutation: 0.35,
      parents: [],
      results: [],
      // Все сгенерированные гипотезы до фильтра противоречий.
      allResults: [],
      // Фильтр противоречий: скрывать идеи с суммой напряжений выше порога.
      excludeConflicted: false,
      conflictThreshold: 2,
      // Число точек посева пространства (режим «Всё пространство»).
      spaceCount: 10_000,
    },
  };
}

/** Индексы объектов, проходящих текущие фильтры. */
export function visibleIndices(state) {
  const { model } = state;
  const query = state.search.trim().toLowerCase();
  const searchFields = state.domain?.manifest?.item?.searchFields ?? [];

  const out = [];
  itemLoop: for (const item of model.items) {
    // В пространстве тегов объекты без тегов не имеют координат и скрыты.
    if (state.mapMode === "tags" && !(Array.isArray(item.tags) && item.tags.length)) continue;
    if (item.year < state.yearFrom || item.year > state.yearTo) continue;
    for (const [field, selected] of Object.entries(state.filters)) {
      if (selected.size && !(item[field] ?? []).some((value) => selected.has(value))) continue itemLoop;
    }
    for (const { field } of model.rangeFields ?? []) {
      const range = state.rangeFilters[field];
      if (!range) continue;
      const value = item[field];
      // Объекты без значения поля (значение null/отсутствует) скрыты, только
      // когда нижняя граница поднята выше нуля.
      if (value == null) {
        if (range.from > 0) continue itemLoop;
      } else if (value < range.from || value > range.to) continue itemLoop;
    }
    if (state.tagFilter.size && !(item.tags ?? []).some((t) => state.tagFilter.has(t.id))) continue;
    if (state.onlyHighConfidence && (item.confidence ?? 1) < 0.85) continue;

    if (query && !matchesSearch(item, query, searchFields)) continue;

    out.push(item.index);
  }
  return out;
}

/**
 * Ближайшие соседи выбранного объекта: в режиме правил — в ИСХОДНОМ
 * N-мерном пространстве, в режиме тегов — по взвешенному Жаккару
 * (1 - перекрытие). Результат: { index, item, distance }.
 */
export function neighborsOf(state, index, k = 6) {
  const { model } = state;
  if (state.mapMode === "tags") {
    const tagsOf = (item) =>
      Array.isArray(item.tags) ? item.tags.map((t) => t.id).filter(Boolean) : [];
    const own = tagsOf(model.items[index]);
    if (!own.length) return [];
    const out = [];
    for (const other of model.items) {
      if (other.index === index) continue;
      const tags = tagsOf(other);
      if (!tags.length) continue;
      const overlap = weightedJaccard(own, tags, model.tagWeights);
      out.push({ index: other.index, item: other, distance: 1 - overlap });
    }
    out.sort((a, b) => a.distance - b.distance || a.index - b.index);
    return out.slice(0, k);
  }
  const n = model.items.length;
  return model.neighbors[index].slice(0, k).map((i) => ({
    index: i,
    item: model.items[i],
    distance: Math.sqrt(model.dist.values[index * n + i]),
  }));
}

/**
 * Ориентиры групп: подпись ставится на реальный объект группы, ближайший
 * к центроиду его видимых объектов. Чистый центроид разбросанной группы
 * попадает в пустоту между кластерами — ориентир «не совпадал» с объектами;
 * привязка к якорному объекту это исправляет.
 *
 * Поле группировки — model.groupField, лимит значений на объект —
 * model.groupTop (из манифеста домена; top: 1 — только главное значение).
 */
export function groupCenters(state) {
  const { model } = state;
  const field = model.groupField;
  if (!field) return [];
  const visible = visibleIndices(state);
  const members = new Map();

  for (const index of visible) {
    let values = model.items[index][field] ?? [];
    if (model.groupTop != null) values = values.slice(0, model.groupTop);
    for (const value of values) {
      const list = members.get(value) ?? [];
      list.push(index);
      members.set(value, list);
    }
  }

  const out = [];
  for (const [value, list] of members) {
    if (list.length < 2) continue;

    let cx = 0;
    let cy = 0;
    for (const i of list) {
      cx += state.coords[i][0];
      cy += state.coords[i][1];
    }
    cx /= list.length;
    cy /= list.length;

    let anchor = list[0];
    let bestD = Infinity;
    for (const i of list) {
      const d = (state.coords[i][0] - cx) ** 2 + (state.coords[i][1] - cy) ** 2;
      if (d < bestD) {
        bestD = d;
        anchor = i;
      }
    }

    out.push({ group: value, x: state.coords[anchor][0], y: state.coords[anchor][1], count: list.length });
  }
  return out;
}

