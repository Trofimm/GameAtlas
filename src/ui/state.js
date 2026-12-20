/**
 * Состояние приложения и производные выборки.
 *
 * Здесь живёт единственный источник правды о том, что видно на карте:
 * фильтры, выбранные объекты, активные слои, режим генерации.
 * Рендер читает состояние, элементы управления его меняют.
 */

import { FEATURES, FEATURE_KEYS, toVector, MODEL_VERSION } from "../core/features.js";
import { pairwiseDistances, knnIndices } from "../core/metrics.js";
import { projectTo2D } from "../core/projection.js";
import { buildWardTree } from "../core/clustering.js";
import { placeOutOfSample } from "../core/projection.js";

/**
 * Приводит сырой JSON датасета к внутренней модели.
 *
 * savedProjection — зафиксированная проекция (data/projection.json).
 * Если она покрывает все игры и ничего не удалено, координаты берутся
 * из неё: карта не перестраивается при пополнении базы. Новые игры
 * размещаются на фиксированной карте через out-of-sample. Полная
 * пересборка — только явной командой tools/build_projection.mjs.
 */
export function buildModel(rawGames, savedProjection = null) {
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
    // В агрегате текстовые поля опущены — карточка догружает их из data/games/<id>.json.
    detailsLoaded: Boolean(game.description || game.rationale || game.sources?.length),
    confidence: game.confidence ?? null,
    activity: game.activity ?? null,
    features: game.features,
    vector: toVector(game.features),
  }));

  const vectors = games.map((game) => game.vector);
  const dist = pairwiseDistances(vectors);
  const neighbors = knnIndices(dist, games.length, 8);

  let coords;
  let projectionInfo;

  const savedById =
    savedProjection && Array.isArray(savedProjection.ids) && Array.isArray(savedProjection.coords)
      ? new Map(savedProjection.ids.map((id, i) => [id, savedProjection.coords[i]]))
      : null;
  const idSet = new Set(games.map((g) => g.id));
  const noRemovals = savedById && savedProjection.ids.every((id) => idSet.has(id));

  if (savedById && noRemovals && games.every((g) => savedById.has(g.id))) {
    // Все игры есть в зафиксированной проекции — используем её как есть.
    coords = games.map((g) => savedById.get(g.id));
    projectionInfo = { version: savedProjection.version ?? null, frozen: true, extended: 0 };
  } else if (savedById && noRemovals) {
    // База пополнена: старые точки неподвижны, новые — out-of-sample.
    const knownIdx = games.map((g, i) => (savedById.has(g.id) ? i : -1)).filter((i) => i >= 0);
    const knownVectors = knownIdx.map((i) => vectors[i]);
    const knownCoords = knownIdx.map((i) => savedById.get(games[i].id));
    coords = games.map((g, i) =>
      savedById.has(g.id) ? savedById.get(g.id) : placeOutOfSample(vectors[i], knownVectors, knownCoords, 4),
    );
    projectionInfo = { version: savedProjection.version ?? null, frozen: true, extended: games.length - knownIdx.length };
  } else {
    // Нет зафиксированной проекции или игры удалялись — полный пересчёт.
    const projection = projectTo2D(vectors, { perplexity: 20, nIter: 900, seed: 42 });
    coords = normalizeCoords(projection.coords);
    projectionInfo = { version: null, frozen: false, extended: 0 };
  }

  const tree = buildWardTree(vectors);

  const years = games.map((game) => game.year).filter((y) => Number.isFinite(y));

  // Диапазон и сумма известных человеко-часов — шкала площадей точек и маркеров.
  const knownHours = games.map((game) => game.activity?.hours ?? 0).filter((h) => h > 0);
  const hoursTotal = knownHours.reduce((acc, h) => acc + h, 0);

  return {
    modelVersion: MODEL_VERSION,
    games,
    vectors,
    dist,
    neighbors,
    projection: projectionInfo,
    coords,
    tree,
    yearRange: years.length ? [Math.min(...years), Math.max(...years)] : [0, 0],
    hoursExtent: knownHours.length ? [Math.min(...knownHours), Math.max(...knownHours)] : null,
    hoursTotal,
    genres: uniqueSorted(games.flatMap((game) => game.genres)),
    platforms: uniqueSorted(games.flatMap((game) => game.platforms)),
  };
}

function uniqueSorted(values) {
  return [...new Set(values)].sort((a, b) => String(a).localeCompare(String(b), "ru"));
}

function fitBounds(coords) {
  const xs = coords.map((c) => c[0]);
  const ys = coords.map((c) => c[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return {
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
    half: Math.max(maxX - minX, maxY - minY) / 2 || 1,
  };
}

/** Начальное состояние приложения. */
export function createState(model) {
  return {
    model,

    // Матрица трактовок (data/lexicon.json); null, если не загрузилась.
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
      // иначе выбранные тегами жанры/платформы из model.genres/model.platforms.
      genres: [],
      platforms: [],
    },

    // Координаты точек на карте (единственная проекция, фиксирована).
    coords: model.coords,

    // Что выбрано.
    selection: null, // { type: 'game' | 'cluster' | 'hypothesis' | 'space', index }
    hover: null,

    // Фильтры.
    search: "",
    yearFrom: model.yearRange[0],
    yearTo: model.yearRange[1],
    genres: new Set(),
    platforms: new Set(),
    onlyHighConfidence: false,

    // Слои. Точки — база карты, не отключаются.
    // Размер точек всегда отражает человеко-часы активности.
    layers: {
      clusters: true,
      genreLabels: true,
      hypotheses: true,
    },

    // Вид.
    view: { x: 0, y: 0, scale: 1 },

    // Генерация гипотез.
    lab: {
      open: false,
      mode: "mutate",
      mutation: 0.35,
      parents: [],
      results: [],
      // Все сгенерированные гипотезы до фильтра противоречий.
      allResults: [],
      // Фильтр противоречий: скрывать идеи с суммой напряжений выше порога.
      excludeConflicted: false,
      conflictThreshold: 2,
      // Число точек случайного посева пространства (режим «Всё пространство»).
      spaceCount: 10_000,
    },
  };
}

/** Индексы игр, проходящих текущие фильтры. */
export function visibleIndices(state) {
  const { model } = state;
  const query = state.search.trim().toLowerCase();

  const out = [];
  for (const game of model.games) {
    if (game.year < state.yearFrom || game.year > state.yearTo) continue;
    if (state.genres.size && !game.genres.some((g) => state.genres.has(g))) continue;
    if (state.platforms.size && !game.platforms.some((p) => state.platforms.has(p))) continue;
    if (state.onlyHighConfidence && (game.confidence ?? 1) < 0.85) continue;

    if (query) {
      const haystack = `${game.title} ${game.developer} ${game.genres.join(" ")}`.toLowerCase();
      if (!haystack.includes(query)) continue;
    }

    out.push(game.index);
  }
  return out;
}

/** Ближайшие соседи выбранной игры в ИСХОДНОМ 22-мерном пространстве. */
export function neighborsOf(state, index, k = 6) {
  const { model } = state;
  const n = model.games.length;
  return model.neighbors[index].slice(0, k).map((i) => ({
    index: i,
    game: model.games[i],
    distance: Math.sqrt(model.dist.values[index * n + i]),
  }));
}

/**
 * Жанровые ориентиры: подпись ставится на реальную игру жанра,
 * ближайшую к центроиду его видимых игр. Чистый центроид разбросанного
 * жанра попадает в пустоту между кластерами — ориентир «не совпадал»
 * с играми; привязка к якорной игре это исправляет.
 */
export function genreCenters(state) {
  const { model } = state;
  const visible = visibleIndices(state);
  const members = new Map();

  for (const index of visible) {
    for (const genre of model.games[index].genres) {
      const list = members.get(genre) ?? [];
      list.push(index);
      members.set(genre, list);
    }
  }

  const out = [];
  for (const [genre, list] of members) {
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

    out.push({ genre, x: state.coords[anchor][0], y: state.coords[anchor][1], count: list.length });
  }
  return out;
}

/** Нормировка проекции в квадрат [-0.92, 0.92] под стартовый зум. */
export function normalizeCoords(coords) {
  const bounds = fitBounds(coords);
  return coords.map(([x, y]) => [
    ((x - bounds.cx) / bounds.half) * 0.92,
    ((y - bounds.cy) / bounds.half) * 0.92,
  ]);
}

export { FEATURES, FEATURE_KEYS };