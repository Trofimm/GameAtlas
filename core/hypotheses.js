/**
 * Генерация гипотетических систем.
 *
 * Три направления из концепции:
 *   A. Мутация существующей системы
 *   B. Комбинация нескольких систем
 *   C. Поиск необычных сочетаний характеристик
 *
 * Все операции идут по ИСХОДНЫМ N-мерным векторам. Ползунок «Мутация
 * правил» масштабирует отклонение в многомерном пространстве, а не
 * перемещение точки по 2D-карте; мутация тегов меняет набор тегов слоя
 * (реализация — в домене).
 */

import { makeRandom, distance } from "./math/metrics.js";
import { novelty } from "./math/density.js";

/** Ограничение значения характеристики диапазоном [0, 1]. */
function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

/**
 * A. Мутация: гауссово отклонение отдельных характеристик.
 *
 * @param {number[]} vector исходный вектор
 * @param {number} mutationStrength 0..1 — сила мутации
 * @param {function} random ГПСЧ
 * @returns {{vector:number[], changed:number[], deltas:number[]}}
 */
export function mutate(vector, mutationStrength, random, options = {}) {
  const { sigma = 0.35, spread = 0.45 } = options;

  // При высокой мутации затрагиваем больше характеристик.
  const dim = vector.length;
  const affected = Math.max(1, Math.round(dim * spread * (0.3 + mutationStrength)));
  const indices = new Set();
  while (indices.size < affected) {
    indices.add(Math.floor(random() * dim));
  }

  // Сила отклонения растёт с ползунком мутации.
  const scale = sigma * (0.15 + mutationStrength * 1.4);

  const next = vector.slice();
  const changed = [];
  // Дельта незатронутой оси — ноль, а не исходное значение характеристики.
  const deltas = new Array(vector.length).fill(0);

  for (const i of indices) {
    // Приблизительно нормальное распределение через сумму равномерных.
    const noise = (random() + random() + random() - 1.5) * scale;
    const value = clamp01(next[i] + noise);
    deltas[i] = value - vector[i];
    if (Math.abs(deltas[i]) > 1e-6) {
      next[i] = value;
      changed.push(i);
    } else {
      deltas[i] = 0;
    }
  }

  return { vector: next, changed, deltas };
}

/**
 * B. Комбинация: вектор, собранный из нескольких систем.
 *
 * Каждая характеристика — плавное смешивание значений родителей (взвешенное
 * среднее со случайными весами). Мутации не применяются: комбинация только
 * блендит параметры родителей.
 *
 * @param {number[][]} parents векторы родительских систем
 * @param {function} random ГПСЧ
 */
export function combine(parents, random) {
  if (parents.length === 0) throw new Error("Для комбинации нужна хотя бы одна система");

  const dim = parents[0].length;
  const deltas = new Array(dim).fill(0);
  if (parents.length === 1) {
    return { vector: parents[0].slice(), changed: [], deltas };
  }

  const vector = new Array(dim);
  const changed = [];

  for (let i = 0; i < dim; i += 1) {
    // Плавное смешивание характеристик родителей: случайные веса.
    const weights = parents.map(() => random() + 0.05);
    const sum = weights.reduce((a, b) => a + b, 0);
    vector[i] = clamp01(parents.reduce((acc, p, k) => acc + (p[i] * weights[k]) / sum, 0));
    deltas[i] = vector[i] - parents[0][i];
    if (Math.abs(deltas[i]) > 1e-6) changed.push(i);
  }

  return { vector, changed, deltas };
}

/**
 * C. Поиск необычных сочетаний.
 *
 * Идея: отдельная характеристика может быть распространена, но её редкое
 * СОЧЕТАНИЕ с другими — нет. Ищем вектора, у которых значения отдельных
 * характеристик близки к частым, а комбинация редко встречается в датасете.
 */
export function findUnusualCombinations(vectors, options = {}) {
  const { count = 20, random: seedRandom } = options;
  const random = seedRandom ?? makeRandom(7);
  const n = vectors.length;
  if (n < 3) return [];

  const dim = vectors[0].length;

  // Частотность каждого значения характеристики (по корзинам шириной 0.1).
  const bins = 10;
  const frequency = Array.from({ length: dim }, () => new Array(bins).fill(0));
  for (const vec of vectors) {
    for (let i = 0; i < dim; i += 1) {
      const b = Math.min(bins - 1, Math.floor(vec[i] * bins));
      frequency[i][b] += 1;
    }
  }

  // Насколько редка каждая корзина: 0 = частая, 1 = уникальная.
  const rarity = frequency.map((counts) => counts.map((c) => 1 - c / (n + 1)));

  const candidates = [];
  const attempts = Math.max(count * 30, 200);

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const baseIndex = Math.floor(random() * n);
    const base = vectors[baseIndex];

    // Приоритет — характеристикам с редким значением: они дают необычность.
    const ranked = Array.from({ length: dim }, (_, i) => ({
      i,
      r: rarity[i][Math.min(bins - 1, Math.floor(base[i] * bins))],
    })).sort((a, b) => b.r - a.r);

    const pickCount = 3 + Math.floor(random() * 5);
    const picked = ranked.slice(0, pickCount * 2).sort(() => random() - 0.5).slice(0, pickCount);

    const vector = base.slice();
    const changed = [];
    for (const { i } of picked) {
      const direction = random() < 0.5 ? -1 : 1;
      const step = 0.1 + random() * 0.3;
      vector[i] = clamp01(base[i] + direction * step);
      changed.push(i);
    }

    // Редкость получившегося вектора оцениваем по соседству в исходном пространстве.
    const near = novelty(vector, vectors);
    const score = near.nearestDistance + near.meanDistance * 0.35;

    candidates.push({
      vector,
      changed,
      origin: baseIndex,
      score,
      nearestDistance: near.nearestDistance,
      nearest: near.nearest,
      meanDistance: near.meanDistance,
    });
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates.slice(0, count);
}

/**
 * Оценка «необычности» готового вектора относительно датасета.
 * Используется для карточки гипотезы.
 */
export function describeHypothesis(vector, items, vectors, originIndexes, precomputed = null) {
  // precomputed (необязательно) — уже посчитанная новизна из объединённого
  // прохода placeAmongAnchorsWithNovelty: { nearest, nearestDistance, meanDistance }.
  const near = precomputed ?? novelty(vector, vectors);

  const neighbors = originIndexes
    .map((i) => ({ index: i, item: items[i] }))
    .filter(Boolean)
    .sort((a, b) => distance(vector, vectors[a.index]) - distance(vector, vectors[b.index]))
    .slice(0, 3);

  // Сколько осей профиля задействовано на уровне «существенно».
  const active = vector.filter((v) => v >= 0.5).length;

  return {
    nearestDistance: near.nearestDistance,
    meanDistance: near.meanDistance,
    nearestItem: items[near.nearest]?.title ?? null,
    closestOrigins: neighbors,
    activeAxes: active,
  };
}

/**
 * Статистика совместной встречаемости характеристик по датасету:
 * сколько систем имеют каждую характеристику «существенной» (>= 0.5)
 * и как часто пары характеристик существенны одновременно.
 * Считается один раз; по ней оцениваются противоречия любого профиля.
 */
export function buildTensionModel(vectors) {
  const dim = vectors[0].length;
  const coOccurrence = Array.from({ length: dim }, () => new Array(dim).fill(0));
  const totals = new Array(dim).fill(0);

  for (const row of vectors) {
    for (let i = 0; i < dim; i += 1) {
      if (row[i] >= 0.5) totals[i] += 1;
      for (let j = i + 1; j < dim; j += 1) {
        if (row[i] >= 0.5 && row[j] >= 0.5) coOccurrence[i][j] += 1;
      }
    }
  }

  return { coOccurrence, totals, n: vectors.length, dim };
}

// Пороги оценки противоречий: характеристика «существенна» при >= 0.6,
// пара считается напряжённой при напряжении выше 0.55.
const TENSION_FEATURE_MIN = 0.6;
const TENSION_PAIR_MIN = 0.55;

/**
 * Пары характеристик профиля, редко встречающиеся вместе в датасете.
 * Общий проход для tensionScore (сводка) и detectTensions (топ пар).
 *
 * @returns {{i:number, j:number, tension:number}[]}
 */
function tensionPairs(vector, tensionModel, threshold = TENSION_PAIR_MIN) {
  const { coOccurrence, totals, n, dim } = tensionModel;
  const pairs = [];

  for (let i = 0; i < dim; i += 1) {
    if (vector[i] < TENSION_FEATURE_MIN) continue;
    for (let j = i + 1; j < dim; j += 1) {
      if (vector[j] < TENSION_FEATURE_MIN) continue;
      const expected = (totals[i] * totals[j]) / Math.max(1, n);
      const actual = coOccurrence[i][j];
      // Чем реже пара встречается вместе при высоких значениях, тем сильнее напряжение.
      const raw = expected > 0 ? 1 - actual / expected : 1;
      if (raw > threshold) pairs.push({ i, j, tension: Math.min(1, raw) });
    }
  }
  return pairs;
}

/**
 * Противоречия профиля: пары характеристик (обе >= 0.6), которые редко
 * встречаются вместе в датасете. Возвращает сводку: сумму напряжений,
 * число таких пар и максимальное напряжение.
 *
 * @param {number[]|Float32Array} vector профиль
 * @param {object} tensionModel результат buildTensionModel
 * @param {number} threshold порог напряжения пары
 */
export function tensionScore(vector, tensionModel, threshold = TENSION_PAIR_MIN) {
  let sum = 0;
  let max = 0;
  const pairs = tensionPairs(vector, tensionModel, threshold);
  for (const { tension } of pairs) {
    sum += tension;
    if (tension > max) max = tension;
  }
  return { sum, count: pairs.length, max };
}

/**
 * Сведение противоречий правил: пары характеристик, которые редко
 * встречаются вместе и потому образуют напряжённые комбинации.
 * features — список осей домена { label } в порядке вектора (для подписей пар).
 */
export function detectTensions(vector, vectors, prebuiltModel = null, features = null) {
  if (!Array.isArray(features)) throw new Error("detectTensions: features (domain axis list) is required");
  const model = prebuiltModel ?? buildTensionModel(vectors);
  const tensions = tensionPairs(vector, model).map(({ i, j, tension }) => ({
    a: features[i].label,
    b: features[j].label,
    tension,
  }));

  tensions.sort((a, b) => b.tension - a.tension);
  return tensions.slice(0, 4);
}

/**
 * Сводка противоречий и топ-4 пар за один проход по tensionPairs:
 * заменяет пару tensionScore + detectTensions для одного и того же вектора.
 * Результат бит-в-бит совпадает с ними (тот же порядок суммирования и
 * стабильная сортировка по tension).
 *
 * @param {number[]|Float32Array} vector профиль
 * @param {object} tensionModel результат buildTensionModel
 * @param {{label:string}[]} features список осей домена в порядке вектора (для подписей пар)
 * @param {number} threshold порог напряжения пары
 * @returns {{sum:number, count:number, max:number, tensions:{a:string,b:string,tension:number}[]}}
 */
export function tensionReport(vector, tensionModel, features, threshold = TENSION_PAIR_MIN) {
  if (!Array.isArray(features)) throw new Error("tensionReport: features (domain axis list) is required");
  const pairs = tensionPairs(vector, tensionModel, threshold);
  let sum = 0;
  let max = 0;
  const tensions = [];
  for (const { i, j, tension } of pairs) {
    sum += tension;
    if (tension > max) max = tension;
    tensions.push({ a: features[i].label, b: features[j].label, tension });
  }
  tensions.sort((a, b) => b.tension - a.tension);
  return { sum, count: pairs.length, max, tensions: tensions.slice(0, 4) };
}
