/**
 * Состояние приложения и производные выборки.
 *
 * Здесь живёт единственный источник правды о том, что видно на карте:
 * фильтры, выбранные объекты, активные слои, режим генерации.
 * Рендер читает состояние, элементы управления его меняют.
 */

import { FEATURES, FEATURE_KEYS, toVector, MODEL_VERSION } from "../core/features.js";
import { MECHANICS } from "../../domains/games/mechanics.js";
import { pairwiseDistances, knnIndices } from "../../core/math/metrics.js";
import { resolveProjection } from "../../core/math/projection.js";
import { projectTags } from "../../core/tags/tagSpace.js";
import { buildTagWeights, weightedJaccard } from "../../core/tags/overlap.js";
import { buildWardTree } from "../../core/math/clustering.js";
import { matchesSearch } from "./search.js";

/**
 * Приводит сырой JSON датасета к внутренней модели.
 *
 * savedProjection — зафиксированная совместная проекция (data/projection.json):
 * t-SNE игр и посевных якорей одной картой. Если она покрывает все игры и
 * ничего не удалено, координаты берутся из неё: карта не перестраивается
 * при пополнении базы. Новые игры размещаются интерполяцией по якорям
 * той же карты. Полная пересборка — только явной командой
 * tools/build_projection.mjs (совместный t-SNE дорог для браузера).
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
    // Слой механик: в агрегате — индексы по mechanicOrder (порядок MECHANICS)
    // или null, если запись не размечена. Разворачиваем в описания тегов.
    mechanics:
      Array.isArray(game.mechanics)
        ? game.mechanics.map((i) => MECHANICS[i]).filter(Boolean)
        : game.mechanics === undefined
          ? null
          : game.mechanics,
  }));

  const vectors = games.map((game) => game.vector);
  const dist = pairwiseDistances(vectors);
  const neighbors = knnIndices(dist, games.length, 8);

  const { coords, anchors, info: projectionInfo } = resolveProjection(games, vectors, savedProjection);

  // Слой механик: отдельная раскладка по тегам (взвешенный Жаккар → MDS).
  // Не смешивается с 22D-проекцией и считается по своим наборам id тегов.
  const tagLists = games.map((game) =>
    Array.isArray(game.mechanics) ? game.mechanics.map((m) => m.id).filter(Boolean) : [],
  );
  const mechanicsCoords = projectTags(tagLists);
  const mechanicsWeights = buildTagWeights(tagLists);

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
    mechanicsCoords,
    mechanicsWeights,
    anchors,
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
      // Выбранные механики (id из MECHANICS). Для промпта на основе игры
      // заполняются её механиками, для гипотез остаются пустыми.
      mechanics: [],
    },

    // Режим карты: "rules" — пространство правил (22D t-SNE),
    // "mechanics" — пространство механик (взвешенный Жаккар → MDS).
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
    genres: new Set(),
    platforms: new Set(),
    mechanics: new Set(),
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
      // Мутация правил — отклонение 22-мерного профиля характеристик.
      mutation: 0.35,
      // Мутация механик — изменение набора тегов механик.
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

/** Индексы игр, проходящих текущие фильтры. */
export function visibleIndices(state) {
  const { model } = state;
  const query = state.search.trim().toLowerCase();

  const out = [];
  for (const game of model.games) {
    // В пространстве механик игры без тегов не имеют координат и скрыты.
    if (state.mapMode === "mechanics" && !(Array.isArray(game.mechanics) && game.mechanics.length)) continue;
    if (game.year < state.yearFrom || game.year > state.yearTo) continue;
    if (state.genres.size && !game.genres.some((g) => state.genres.has(g))) continue;
    if (state.platforms.size && !game.platforms.some((p) => state.platforms.has(p))) continue;
    if (state.mechanics.size && !(game.mechanics ?? []).some((m) => state.mechanics.has(m.id))) continue;
    if (state.onlyHighConfidence && (game.confidence ?? 1) < 0.85) continue;

    if (query && !matchesSearch(game, query)) continue;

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

export { FEATURES, FEATURE_KEYS };