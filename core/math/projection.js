/**
 * Единая нелинейная проекция многомерного пространства в 2D: совместный
 * t-SNE объектов и посева пространства.
 *
 * Одно правило для всех точек: объекты и посевные якоря обучаются ОДНИМ
 * t-SNE, поэтому соседство на карте честно по всем осям (локальная
 * близость сохраняется, в отличие от линейных проекций). Новые точки
 * (новые объекты, гипотезы, интерактивный посев) размещаются интерполяцией
 * по якорям той же карты — карта при этом не пересчитывается.
 *
 * Реализован точный t-SNE (O(n²) на итерацию) с PCA-инициализацией.
 * Совместная пересборка (объекты + тысячи якорей) выполняется офлайн
 * скриптом сборки проекции; браузер карту не перестраивает.
 *
 * ВАЖНО: проекция — это только визуализация. Все расчёты сходства,
 * расстояний, новизны и мутаций выполняются в core/math/metrics.js
 * по исходным многомерным векторам.
 */

import { makeRandom, pairwiseDistances, sqDistance } from "./metrics.js";
import { project as pcaProject } from "./pca.js";
// Временно: алгоритмы гипотез ещё не перенесены в core (отдельный шаг).
import { buildTensionModel, tensionScore } from "../hypotheses.js";
import { sobolPoints } from "./sobol.js";

/**
 * Вычисление условных вероятностей P(j|i) бинарным поиском beta
 * так, чтобы энтропия распределения была равна log(perplexity).
 */
function computeP(dist, perplexity, tol = 1e-5, maxIter = 64) {
  const n = dist.n;
  const target = Math.log(perplexity);
  const P = new Float64Array(n * n);

  for (let i = 0; i < n; i += 1) {
    const offset = i * n;
    const row = new Float64Array(n);
    for (let j = 0; j < n; j += 1) if (j !== i) row[j] = dist.values[offset + j];

    let beta = 1;
    let betaMin = -Infinity;
    let betaMax = Infinity;

    for (let iter = 0; iter < maxIter; iter += 1) {
      let sum = 0;
      const weights = new Float64Array(n);
      for (let j = 0; j < n; j += 1) {
        if (j === i) continue;
        const w = Math.exp(-row[j] * beta);
        weights[j] = w;
        sum += w;
      }
      if (sum <= 0) continue;

      let entropy = 0;
      for (let j = 0; j < n; j += 1) {
        if (j === i) continue;
        const p = weights[j] / sum;
        if (p > 0) entropy -= p * Math.log(p);
      }

      const diff = entropy - target;
      if (Math.abs(diff) < tol) break;

      if (diff > 0) {
        betaMin = beta;
        beta = betaMax === Infinity ? beta * 2 : (beta + betaMax) / 2;
      } else {
        betaMax = beta;
        beta = betaMin === -Infinity ? beta / 2 : (beta + betaMin) / 2;
      }
    }

    let sum = 0;
    for (let j = 0; j < n; j += 1) {
      if (j === i) continue;
      const w = Math.exp(-row[j] * beta);
      P[offset + j] = w;
      sum += w;
    }
    if (sum > 0) {
      for (let j = 0; j < n; j += 1) P[offset + j] /= sum;
    }
  }

  // Симметризация и нормировка.
  let total = 0;
  const sym = new Float64Array(n * n);
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) {
      if (i === j) continue;
      const v = P[i * n + j] + P[j * n + i];
      sym[i * n + j] = v;
      total += v;
    }
  }
  if (total > 0) {
    for (let i = 0; i < n * n; i += 1) sym[i] /= total;
  }
  return sym;
}

/**
 * t-SNE с градиентным спуском и momentum.
 *
 * @param {{n:number, values:Float64Array}} dist матрица расстояний ИСХОДНОГО пространства
 * @param {number[][]} init начальная 2D-проекция (обычно PCA)
 * @param {object} options perplexity, nIter, learningRate, earlyExaggeration, seed
 */
export function tsne(dist, init, options = {}) {
  const {
    perplexity = 20,
    nIter = 1000,
    learningRate = null,
    earlyExaggeration = 12,
    earlyIter = 250,
    seed = 42,
  } = options;

  const n = dist.n;
  const dim = 2;
  const P = computeP(dist, perplexity);
  const lr = learningRate ?? Math.max(n / earlyExaggeration / 4, 50);

  let Y = init.map((row) => Float64Array.from(row));
  const dY = Array.from({ length: n }, () => new Float64Array(dim));
  const gains = Array.from({ length: n }, () => new Float64Array(dim).fill(1));

  const random = makeRandom(seed);

  for (let iter = 0; iter < nIter; iter += 1) {
    const exaggeration = iter < earlyIter ? earlyExaggeration : 1;
    const momentum = iter < earlyIter ? 0.5 : 0.8;

    // Плотность Q в тяжёлых хвостах t-распределения.
    const Q = new Float64Array(n * n);
    let Z = 0;
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        let sum = 0;
        for (let d = 0; d < dim; d += 1) {
          const delta = Y[i][d] - Y[j][d];
          sum += delta * delta;
        }
        const q = 1 / (1 + sum);
        Q[i * n + j] = q;
        Q[j * n + i] = q;
        Z += 2 * q;
      }
    }
    if (Z <= 0) continue;

    // Градиент: 4 * (exag * P - Q) * num * (yi - yj),
    // где num = 1/(1+d²) — ненормированное ядро, Q = num / Z.
    const grad = Array.from({ length: n }, () => new Float64Array(dim));
    for (let i = 0; i < n; i += 1) {
      for (let j = 0; j < n; j += 1) {
        if (i === j) continue;
        const num = Q[i * n + j];
        const q = num / Z;
        const coef = 4 * (exaggeration * P[i * n + j] - q) * num;
        if (coef === 0) continue;
        for (let d = 0; d < dim; d += 1) {
          grad[i][d] += coef * (Y[i][d] - Y[j][d]);
        }
      }
    }

    for (let i = 0; i < n; i += 1) {
      for (let d = 0; d < dim; d += 1) {
        const g = grad[i][d];
        const update = momentum * dY[i][d] - lr * g;

        // Адаптивный gain (как в оригинальном t-SNE).
        if (g > 0 !== dY[i][d] > 0) gains[i][d] = gains[i][d] + 0.2;
        else gains[i][d] = gains[i][d] * 0.8;
        if (gains[i][d] < 0.01) gains[i][d] = 0.01;

        dY[i][d] = update;
        Y[i][d] += gains[i][d] * update;
      }
    }
  }

  return Y.map((row) => Array.from(row));
}

/**
 * Полная пайплайн-проекция: PCA-инициализация, затем t-SNE.
 *
 * Детерминирована при фиксированном seed — одно и то же множество точек
 * даёт одно и то же расположение, что критично для стабильности карты.
 * Для совместной карты объектов и посева вызывается офлайн.
 */
export function projectTo2D(vectors, options = {}) {
  const {
    perplexity = 20,
    nIter = 1000,
    seed = 42,
    pcaComponents = 8,
  } = options;

  const dist = pairwiseDistances(vectors);

  // PCA для инициализации t-SNE (несколько компонент).
  const initPca = pcaProject(vectors, Math.min(pcaComponents, vectors[0].length), makeRandom(seed));
  // PCA на две компоненты — линейная базовая линия для сравнения алгоритмов.
  const pca2d = pcaProject(vectors, Math.min(2, vectors[0].length), makeRandom(seed));

  // Масштабируем PCA-выход под типичный шаг t-SNE.
  const flat = initPca.coords.flat();
  const scale = 1e-2 / (std(flat) || 1);
  const init = initPca.coords.map((row) => row.map((v) => v * scale));

  const coords = tsne(dist, init, { perplexity, nIter, seed });

  return { coords, pca: pca2d, initPca, perplexity, seed, nIter };
}

function std(values) {
  const n = values.length;
  if (!n) return 0;
  const m = values.reduce((a, b) => a + b, 0) / n;
  return Math.sqrt(values.reduce((acc, v) => acc + (v - m) ** 2, 0) / n);
}

/** Центр и полуразмер облака координат — для нормировки в квадрат. */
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

/**
 * Координаты карты и якоря для датасета.
 *
 * savedProjection — зафиксированная совместная проекция:
 * t-SNE объектов и посевных якорей одной картой. Если она покрывает все
 * объекты и ничего не удалено, координаты берутся из неё: карта не
 * перестраивается при пополнении базы. Новые объекты размещаются
 * интерполяцией по якорям той же карты. Полная пересборка — только явной
 * командой (совместный t-SNE дорог для браузера).
 *
 * @param {{id:string}[]} items объекты датасета (в порядке агрегата)
 * @param {number[][]} vectors векторы объектов в том же порядке
 * @param {object|null} savedProjection содержимое файла проекции
 * @returns {{coords:number[][], anchors:object, info:{version:number|null, frozen:boolean, extended:number}}}
 */
export function resolveProjection(items, vectors, savedProjection = null) {
  let coords;
  let info;
  let anchors;

  const savedSeeds =
    savedProjection &&
    savedProjection.seeds &&
    Array.isArray(savedProjection.seeds.vectors) &&
    Array.isArray(savedProjection.seeds.coords)
      ? savedProjection.seeds
      : null;
  const savedById =
    savedProjection && Array.isArray(savedProjection.ids) && Array.isArray(savedProjection.coords) && savedSeeds
      ? new Map(savedProjection.ids.map((id, i) => [id, savedProjection.coords[i]]))
      : null;
  const idSet = new Set(items.map((g) => g.id));
  const noRemovals = savedById && savedProjection.ids.every((id) => idSet.has(id));
  const placeK = savedProjection?.algorithm?.placeK ?? 4;
  // Пустая заглушка проекции (нет ни одного id) — это «проекции нет», а не
  // «зафиксированная карта, покрывающая ничего»: иначе все объекты уезжают
  // в [0,0] по ветке интерполяции по пустым якорям.
  const usableSaved = savedById && (savedById.size > 0 || items.length === 0);

  if (usableSaved && noRemovals && items.every((g) => savedById.has(g.id))) {
    // Все объекты есть в зафиксированной проекции — используем её как есть.
    coords = items.map((g) => savedById.get(g.id));
    info = { version: savedProjection.version ?? null, frozen: true, extended: 0 };
  } else if (usableSaved && noRemovals) {
    // База пополнена: старые точки неподвижны, новые — интерполяцией по якорям.
    const knownIdx = items.map((g, i) => (savedById.has(g.id) ? i : -1)).filter((i) => i >= 0);
    const knownAnchors = {
      vectors: [...knownIdx.map((i) => vectors[i]), ...savedSeeds.vectors],
      coords: [...knownIdx.map((i) => savedById.get(items[i].id)), ...savedSeeds.coords],
      k: placeK,
    };
    coords = items.map((g, i) =>
      savedById.has(g.id) ? savedById.get(g.id) : placeAmongAnchors(vectors[i], knownAnchors),
    );
    info = { version: savedProjection.version ?? null, frozen: true, extended: items.length - knownIdx.length };
  } else {
    // Нет зафиксированной проекции или объекты удалялись — полный пересчёт.
    // Совместный t-SNE дорог для браузера: fallback обучает t-SNE по объектам,
    // а посевные якоря ставит интерполяцией — карта самосогласована.
    const projection = projectTo2D(vectors, { perplexity: 20, nIter: 900, seed: 42 });
    const bounds = fitBounds(projection.coords);
    const norm = (c) => [((c[0] - bounds.cx) / bounds.half) * 0.92, ((c[1] - bounds.cy) / bounds.half) * 0.92];
    coords = projection.coords.map(norm);
    const rnd = makeRandom(11);
    const seedVectors = Array.from({ length: 1000 }, () =>
      Array.from({ length: vectors[0].length }, () => rnd()),
    );
    const seedCoords = seedVectors.map((v) => norm(placeAmongAnchors(v, { vectors, coords })));
    anchors = { vectors: [...vectors, ...seedVectors], coords: [...coords, ...seedCoords], k: 4 };
    info = { version: null, frozen: false, extended: 0 };
  }

  if (!anchors) {
    anchors = {
      vectors: [...vectors, ...savedSeeds.vectors],
      coords: [...coords, ...savedSeeds.coords],
      k: placeK,
    };
  }

  return { coords, anchors, info };
}

/**
 * Размещение НОВОЙ точки на уже построенной совместной карте без её
 * пересчёта: взвешенное среднее координат k ближайших ЯКОРЕЙ (объекты и
 * посевные точки), где близость и веса считаются в ИСХОДНОМ многомерном
 * пространстве. Посевные якоря покрывают всё пространство, поэтому
 * далёкие точки не «улетают в бесконечность», как в out-of-sample t-SNE
 * по одним объектам: результат всегда внутри оболочки якорей.
 *
 * Ближайшие k якорей выбираются вставкой в топ-k за один проход, без
 * полной сортировки всех якорей (тот же приём, что в батч-проходе seedSpace).
 *
 * @param {number[]} vector вектор новой точки
 * @param {{vectors:number[][], coords:number[][]}} anchors якоря карты
 * @param {number} k число опорных соседей
 */
export function placeAmongAnchors(vector, anchors, k = 4) {
  const { vectors, coords } = anchors;
  const n = vectors.length;
  if (n === 0) return [0, 0];

  const kk = Math.min(k, n);
  // Индексы растут, поэтому при равных d2 меньший индекс остаётся
  // впереди — тай-брейк как в сортировке по (d2, индекс).
  const topIdx = new Int32Array(kk);
  const topD2 = new Float64Array(kk);
  let filled = 0;
  for (let i = 0; i < n; i += 1) {
    const d2 = sqDistance(vector, vectors[i]);
    if (filled < kk) {
      let t = filled;
      while (t > 0 && topD2[t - 1] > d2) {
        topD2[t] = topD2[t - 1];
        topIdx[t] = topIdx[t - 1];
        t -= 1;
      }
      topD2[t] = d2;
      topIdx[t] = i;
      filled += 1;
    } else if (d2 < topD2[kk - 1]) {
      let t = kk - 1;
      while (t > 0 && topD2[t - 1] > d2) {
        topD2[t] = topD2[t - 1];
        topIdx[t] = topIdx[t - 1];
        t -= 1;
      }
      topD2[t] = d2;
      topIdx[t] = i;
    }
  }

  if (topD2[0] < 1e-12) return [coords[topIdx[0]][0], coords[topIdx[0]][1]];

  let wx = 0;
  let wy = 0;
  let wSum = 0;
  for (let t = 0; t < kk; t += 1) {
    const i = topIdx[t];
    const w = 1 / (Math.sqrt(topD2[t]) + 1e-6);
    wx += coords[i][0] * w;
    wy += coords[i][1] * w;
    wSum += w;
  }
  return [wx / wSum, wy / wSum];
}

/**
 * Размещение новой точки на карте и оценка её новизны одним проходом по
 * якорям. Первые itemCount якорей — объекты датасета (см. resolveProjection:
 * anchors.vectors = [...vectors, ...seedVectors]), поэтому новизна считается
 * в том же проходе без отдельного перебора объектов.
 *
 * Результат бит-в-бит совпадает с парой placeAmongAnchors(vector, anchors)
 * и novelty(vector, itemVectors): тот же порядок суммирования d² и
 * расстояний, строгое < для ближайшего объекта, стабильный тай-брейк по
 * индексу для топ-k.
 *
 * @param {number[]} vector вектор новой точки
 * @param {{vectors:number[][], coords:number[][]}} anchors якоря карты
 * @param {number} itemCount число первых якорей, являющихся объектами датасета
 * @param {number} k число опорных соседей
 * @returns {{coords:number[], nearest:number, nearestDistance:number, meanDistance:number}}
 */
export function placeAmongAnchorsWithNovelty(vector, anchors, itemCount, k = 4) {
  const { vectors, coords } = anchors;
  const n = vectors.length;
  const dim = vector.length;

  // Индексы растут, поэтому при равных d2 меньший индекс остаётся
  // впереди — тай-брейк как в сортировке по (d2, индекс).
  const kk = Math.min(k, n);
  const topIdx = new Int32Array(kk);
  const topD2 = new Float64Array(kk);
  let filled = 0;

  const items = Math.min(itemCount, n);
  let nearest = 0;
  let nearestDistance = Infinity;
  let sumDistances = 0;

  for (let i = 0; i < n; i += 1) {
    const row = vectors[i];
    let sum = 0;
    for (let d = 0; d < dim; d += 1) {
      const diff = vector[d] - row[d];
      sum += diff * diff;
    }

    // Новизна по первым itemCount якорям (объекты датасета): порядок как в novelty.
    if (i < items) {
      const dist = Math.sqrt(sum);
      sumDistances += dist;
      if (dist < nearestDistance) {
        nearestDistance = dist;
        nearest = i;
      }
    }

    if (filled < kk) {
      let t = filled;
      while (t > 0 && topD2[t - 1] > sum) {
        topD2[t] = topD2[t - 1];
        topIdx[t] = topIdx[t - 1];
        t -= 1;
      }
      topD2[t] = sum;
      topIdx[t] = i;
      filled += 1;
    } else if (sum < topD2[kk - 1]) {
      let t = kk - 1;
      while (t > 0 && topD2[t - 1] > sum) {
        topD2[t] = topD2[t - 1];
        topIdx[t] = topIdx[t - 1];
        t -= 1;
      }
      topD2[t] = sum;
      topIdx[t] = i;
    }
  }

  // Среднее расстояние по объектам — сумма sqrt в порядке индексов, как в novelty.
  const meanDistance = items > 0 ? sumDistances / items : 0;

  let placed;
  if (n === 0) {
    placed = [0, 0];
  } else if (topD2[0] < 1e-12) {
    placed = [coords[topIdx[0]][0], coords[topIdx[0]][1]];
  } else {
    let wx = 0;
    let wy = 0;
    let wSum = 0;
    for (let t = 0; t < kk; t += 1) {
      const i = topIdx[t];
      const w = 1 / (Math.sqrt(topD2[t]) + 1e-6);
      wx += coords[i][0] * w;
      wy += coords[i][1] * w;
      wSum += w;
    }
    placed = [wx / wSum, wy / wSum];
  }

  return { coords: placed, nearest, nearestDistance, meanDistance };
}

/**
 * Выпуклая оболочка точек (монотонная цепь Эндрю).
 * Возвращает вершины оболочки без повторов (порядок обхода согласован).
 */
export function convexHull(points) {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length <= 2) return pts;

  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i -= 1) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * Посев всего пространства возможных объектов.
 *
 * Точки — последовательность Соболя (QMC) в гиперкубе [0,1]^dim со
 * случайным цифровым сдвигом: покрытие равномернее чистого рандома,
 * без комков и пустот, при этом каждый запуск даёт новое облако.
 * На карту точки ставятся интерполяцией по якорям совместной карты
 * (объекты + посевные якоря) — тем же правилом, что и новые объекты и гипотезы.
 * Интерполяция — приближение: у равномерного посева нет многообразия,
 * и усреднение соседей слегка сжимает облако к середине. Контур —
 * выпуклая оболочка того, что реально показано: объектов и посеянных точек вместе.
 *
 * Новизна точки — расстояние до ближайшего известного ОБЪЕКТА в ИСХОДНОМ
 * многомерном пространстве: она считается по настоящему вектору точки.
 * Противоречия точки — сумма напряжений редких пар характеристик её
 * профиля (по статистике датасета, см. buildTensionModel / tensionScore).
 *
 * Результат — типизированные массивы: компактно хранятся десятки тысяч
 * точек, тяжёлые характеристики карточки досчитываются лениво по клику.
 *
 * Размещение и новизна считаются одним проходом по плоскому массиву
 * якорей с выбором топ-k вставкой (без полной сортировки на каждую точку):
 * результат бит-в-бит совпадает с placeAmongAnchors + полным перебором объектов.
 *
 * @param {number[][]} itemVectors векторы известных объектов (для новизны и противоречий)
 * @param {{vectors:number[][], coords:number[][]}} anchors якоря совместной карты
 * @param {number} count число посеянных точек
 * @param {function} random ГПСЧ (цифровой сдвиг Соболя)
 * @param {function|null} onProgress колбэк прогресса (обработано точек)
 * @returns {{vectors:Float32Array, coords:Float32Array, nearest:Uint16Array, nearestDist:Float32Array, tensionSum:Float32Array, tensionCount:Uint8Array, count:number, dim:number, outline:number[][]}}
 */
export function seedSpace(itemVectors, anchors, count, random, onProgress = null) {
  const n = itemVectors.length;
  const dim = itemVectors[0].length;
  const k = anchors.k ?? 4;

  const tensionModel = buildTensionModel(itemVectors);

  // Якоря — в плоский Float64Array: один последовательный проход по памяти
  // вместо массива массивов с аллокациями на каждую точку.
  const anchorCount = anchors.vectors.length;
  const flat = new Float64Array(anchorCount * dim);
  for (let i = 0; i < anchorCount; i += 1) {
    const row = anchors.vectors[i];
    const aoff = i * dim;
    for (let d = 0; d < dim; d += 1) flat[aoff + d] = row[d];
  }
  const anchorCoords = anchors.coords;

  const outVectors = new Float32Array(count * dim);
  const outCoords = new Float32Array(count * 2);
  const nearest = new Uint16Array(count);
  const nearestDist = new Float32Array(count);
  const tensionSum = new Float32Array(count);
  const tensionCount = new Uint8Array(count);

  const points = sobolPoints(dim, count, random);

  // Топ-k ближайших якорей: слоты по возрастанию (d2, индекс). Индексы
  // растут, поэтому при равных d2 раньше вставленный (меньший) индекс
  // остаётся впереди — тай-брейк как в сортировке placeAmongAnchors.
  const topIdx = new Int32Array(k);
  const topD2 = new Float64Array(k);

  for (let p = 0; p < count; p += 1) {
    const off = p * dim;
    for (let d = 0; d < dim; d += 1) outVectors[off + d] = points[off + d];

    let filled = 0;
    let bestItem = 0;
    let bestItemD2 = Infinity;

    for (let i = 0; i < anchorCount; i += 1) {
      const aoff = i * dim;
      let sum = 0;
      for (let d = 0; d < dim; d += 1) {
        const diff = outVectors[off + d] - flat[aoff + d];
        sum += diff * diff;
      }

      // Объекты датасета — первые n якорей: новизна считается в том же проходе.
      if (i < n && sum < bestItemD2) {
        bestItemD2 = sum;
        bestItem = i;
      }

      if (filled < k) {
        let t = filled;
        while (t > 0 && topD2[t - 1] > sum) {
          topD2[t] = topD2[t - 1];
          topIdx[t] = topIdx[t - 1];
          t -= 1;
        }
        topD2[t] = sum;
        topIdx[t] = i;
        filled += 1;
      } else if (sum < topD2[k - 1]) {
        let t = k - 1;
        while (t > 0 && topD2[t - 1] > sum) {
          topD2[t] = topD2[t - 1];
          topIdx[t] = topIdx[t - 1];
          t -= 1;
        }
        topD2[t] = sum;
        topIdx[t] = i;
      }
    }

    // Размещение на совместной карте: взвешенное среднее топ-k якорей
    // (порядок суммирования — от ближайшего, как в placeAmongAnchors).
    let x = 0;
    let y = 0;
    if (anchorCount > 0) {
      if (topD2[0] < 1e-12) {
        x = anchorCoords[topIdx[0]][0];
        y = anchorCoords[topIdx[0]][1];
      } else {
        let wx = 0;
        let wy = 0;
        let wSum = 0;
        for (let t = 0; t < filled; t += 1) {
          const i = topIdx[t];
          const w = 1 / (Math.sqrt(topD2[t]) + 1e-6);
          wx += anchorCoords[i][0] * w;
          wy += anchorCoords[i][1] * w;
          wSum += w;
        }
        x = wx / wSum;
        y = wy / wSum;
      }
    }
    outCoords[p * 2] = x;
    outCoords[p * 2 + 1] = y;

    nearest[p] = bestItem;
    nearestDist[p] = Math.sqrt(bestItemD2);

    // Противоречия: сумма напряжений редких пар характеристик профиля.
    const tension = tensionScore(outVectors.subarray(off, off + dim), tensionModel);
    tensionSum[p] = tension.sum;
    tensionCount[p] = Math.min(255, tension.count);

    if (onProgress && (p & 1023) === 1023) onProgress(p + 1);
  }
  if (onProgress) onProgress(count);

  const shown = anchors.coords.slice(0, n);
  for (let p = 0; p < count; p += 1) shown.push([outCoords[p * 2], outCoords[p * 2 + 1]]);
  const outline = convexHull(shown);
  return {
    vectors: outVectors,
    coords: outCoords,
    nearest,
    nearestDist,
    tensionSum,
    tensionCount,
    count,
    dim,
    outline,
  };
}