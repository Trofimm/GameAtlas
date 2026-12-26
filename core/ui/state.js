/**
 * Состояние приложения и производные выборки.
 *
 * Здесь живёт единственный источник правды о том, что видно на карте:
 * фильтры, выбранные объекты, активные слои, режим генерации.
 * Рендер читает состояние, элементы управления его меняют.
 *
 * Поля объекта, группировки и метрика размера берутся из манифеста домена
 * (filters.chips / filters.groups / sizeBy.field); доменные имена полей
 * в этом модуле не зашиты.
 */

import { FEATURES, FEATURE_KEYS, toVector, MODEL_VERSION } from "../../src/core/features.js";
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
 * tagDictionary — словарь тегов домена (массив объектов с id); null, если
 * слоя тегов нет.
 */
export function buildModel(rawGames, savedProjection = null, manifest = null, tagDictionary = null) {
  const games = rawGames.map((game, index) => ({
    index,
    id: game.id,
    title: game.title,
    year: game.year,
    developer: game.developer,
    platforms: game.platforms ?? [],
    genres: game.genres ?? [],
    modes: game.modes ?? [],
    mode: game.mode ?? null,
    parent: game.parent ?? null,
    description: game.description ?? "",
    rationale: game.rationale ?? "",
    sources: game.sources ?? [],
    // В агрегате текстовые поля опущены — карточка догружает их из
    // исходного профиля (data.itemFile из манифеста).
    detailsLoaded: Boolean(game.description || game.rationale || game.sources?.length),
    confidence: game.confidence ?? null,
    activity: game.activity ?? null,
    features: game.features,
    vector: toVector(game.features),
    // Слой тегов: в агрегате — индексы по порядку словаря домена
    // или null, если запись не размечена. Разворачиваем в описания тегов.
    mechanics:
      Array.isArray(game.mechanics)
        ? game.mechanics.map((i) => tagDictionary?.[i] ?? null).filter(Boolean)
        : game.mechanics === undefined
          ? null
          : game.mechanics,
  }));

  const vectors = games.map((game) => game.vector);
  const dist = pairwiseDistances(vectors);
  const neighbors = knnIndices(dist, games.length, 8);

  const { coords, anchors, info: projectionInfo } = resolveProjection(games, vectors, savedProjection);

  // Слой тегов: отдельная раскладка по тегам (взвешенный Жаккар → MDS).
  // Не смешивается с проекцией осей и считается по своим наборам id тегов.
  const tagLists = games.map((game) =>
    Array.isArray(game.mechanics) ? game.mechanics.map((m) => m.id).filter(Boolean) : [],
  );
  const mechanicsCoords = projectTags(tagLists);
  const mechanicsWeights = buildTagWeights(tagLists);

  const tree = buildWardTree(vectors);

  const years = games.map((game) => game.year).filter((y) => Number.isFinite(y));

  // Фильтры-чипы: набор значений каждого поля домена (sorted unique).
  const facetFields = manifest?.filters?.chips ?? [];
  const facets = {};
  for (const field of facetFields) {
    facets[field] = uniqueSorted(games.flatMap((game) => game[field] ?? []));
  }

  // Диапазон и сумма значений метрики размера — шкала площадей точек.
  const sizeField = manifest?.sizeBy?.field ?? null;
  const knownSizes = sizeField
    ? games.map((game) => fieldOf(game, sizeField) ?? 0).filter((h) => h > 0)
    : [];
  const hoursTotal = knownSizes.reduce((acc, h) => acc + h, 0);

  return {
    modelVersion: MODEL_VERSION,
    games,
    vectors,
    dist,
    neighbors,
    projection: projectionInfo,
    coords,
    mechanicsCoords,
    mechanicsWeights,
    anchors,
    tree,
    facetFields,
    facets,
    groupField: manifest?.filters?.groups ?? null,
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

  return {
    model,

    // Конфигурация домена: манифест и тексты (null — без домена).
    domain,

    // Матрица трактовок; null, если не загрузилась.
    lexicon: null,

    // Настройки промпта окна «Настроить промпт» (общие для сессии).
    // Порог трактовки в UI не вынесен: декодер использует дефолт 0.30.
    // Сырой вектор включён всегда (выключателя нет). Детализация по умолчанию
    // максимальная — пользователь хочет дать ИИ максимум информации.
    promptSettings: {
      maxFeatures: 10,
      maxPairs: 5,
      includeNeighbors: true,
      // Пустые массивы — жанр и носитель свободны (свобода + 2–3 ядра);
      // иначе выбранные тегами значения из model.facets.
      genres: [],
      platforms: [],
      // Выбранные теги слоя (id из словаря домена). Для промпта на основе
      // объекта заполняются его тегами, для гипотез остаются пустыми.
      mechanics: [],
    },

    // Режим карты: "rules" — пространство осей (t-SNE),
    // "mechanics" — пространство тегов (взвешенный Жаккар → MDS).
    mapMode: "rules",

    // Координаты точек на карте (активная проекция режима).
    coords: model.coords,

    // Что выбрано.
    selection: null, // { type: 'game' | 'cluster' | 'hypothesis' | 'space', index }
    hover: null,

    // Фильтры.
    search: "",
    yearFrom: model.yearRange[0],
    yearTo: model.yearRange[1],
    filters,
    mechanics: new Set(),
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
      mechanicMutation: 0.35,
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
  gameLoop: for (const game of model.games) {
    // В пространстве тегов объекты без тегов не имеют координат и скрыты.
    if (state.mapMode === "mechanics" && !(Array.isArray(game.mechanics) && game.mechanics.length)) continue;
    if (game.year < state.yearFrom || game.year > state.yearTo) continue;
    for (const [field, selected] of Object.entries(state.filters)) {
      if (selected.size && !(game[field] ?? []).some((value) => selected.has(value))) continue gameLoop;
    }
    if (state.mechanics.size && !(game.mechanics ?? []).some((m) => state.mechanics.has(m.id))) continue;
    if (state.onlyHighConfidence && (game.confidence ?? 1) < 0.85) continue;

    if (query && !matchesSearch(game, query, searchFields)) continue;

    out.push(game.index);
  }
  return out;
}

/**
 * Ближайшие соседи выбранной игры: в режиме правил — в ИСХОДНОМ 22-мерном
 * пространстве, в режиме механик — по взвешенному Жаккару (1 - перекрытие).
 */
export function neighborsOf(state, index, k = 6) {
  const { model } = state;
  if (state.mapMode === "mechanics") {
    const tagsOf = (game) =>
      Array.isArray(game.mechanics) ? game.mechanics.map((m) => m.id).filter(Boolean) : [];
    const own = tagsOf(model.games[index]);
    if (!own.length) return [];
    const out = [];
    for (const other of model.games) {
      if (other.index === index) continue;
      const tags = tagsOf(other);
      if (!tags.length) continue;
      const overlap = weightedJaccard(own, tags, model.mechanicsWeights);
      out.push({ index: other.index, game: other, distance: 1 - overlap });
    }
    out.sort((a, b) => a.distance - b.distance || a.index - b.index);
    return out.slice(0, k);
  }
  const n = model.games.length;
  return model.neighbors[index].slice(0, k).map((i) => ({
    index: i,
    game: model.games[i],
    distance: Math.sqrt(model.dist.values[index * n + i]),
  }));
}

/**
 * Ориентиры групп: подпись ставится на реальный объект группы, ближайший
 * к центроиду его видимых объектов. Чистый центроид разбросанной группы
 * попадает в пустоту между кластерами — ориентир «не совпадал» с объектами;
 * привязка к якорному объекту это исправляет.
 *
 * Поле группировки — model.groupField (из манифеста домена).
 */
export function groupCenters(state) {
  const { model } = state;
  const field = model.groupField;
  if (!field) return [];
  const visible = visibleIndices(state);
  const members = new Map();

  for (const index of visible) {
    for (const value of model.games[index][field] ?? []) {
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

export { FEATURES, FEATURE_KEYS };