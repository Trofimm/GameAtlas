/**
 * Нелинейная проекция 22-мерного пространства в 2D.
 *
 * Реализован точный t-SNE (O(n²) на итерацию) с PCA-инициализацией.
 * Работает в браузере без зависимостей. Для тысяч точек приемлемо;
 * для существенно больших наборов потребуется Barnes-Hut/FFT-ускорение.
 *
 * ВАЖНО: проекция — это только визуализация. Все расчёты сходства,
 * расстояний, новизны и мутаций выполняются в src/core/metrics.js
 * по исходным 22-мерным векторам.
 */

import { makeRandom, pairwiseDistances, sqDistance } from "./metrics.js";
import { project as pcaProject } from "./pca.js";
import { buildTensionModel, tensionScore } from "./hypotheses.js";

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
 * Детерминирована при фиксированном seed — одно и то же множество игр
 * даёт одно и то же расположение, что критично для стабильности карты.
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
  // PCA на две компоненты — для отображения как линейной базовой линии.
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

/**
 * Размещение НОВОЙ точки на уже построенной карте без пересчёта проекции.
 *
 * Out-of-sample приближение: координаты — взвешенное среднее фиксированных
 * координат k ближайших существующих систем, где близость и веса считаются
 * в ИСХОДНОМ 22-мерном пространстве. Карта при этом не меняется.
 *
 * @param {number[]} vector вектор новой точки (22D)
 * @param {number[][]} vectors векторы существующих систем
 * @param {number[][]} coords их фиксированные координаты на карте
 * @param {number} k число опорных соседей
 */
export function placeOutOfSample(vector, vectors, coords, k = 4) {
  const n = vectors.length;
  if (n === 0) return [0, 0];

  const order = Array.from({ length: n }, (_, i) => i);
  const d2 = order.map((i) => sqDistance(vector, vectors[i]));
  order.sort((a, b) => d2[a] - d2[b] || a - b);

  const kk = Math.min(k, n);
  if (d2[order[0]] < 1e-12) return [coords[order[0]][0], coords[order[0]][1]];

  let wx = 0;
  let wy = 0;
  let wSum = 0;
  for (let t = 0; t < kk; t += 1) {
    const i = order[t];
    const w = 1 / (Math.sqrt(d2[i]) + 1e-6);
    wx += coords[i][0] * w;
    wy += coords[i][1] * w;
    wSum += w;
  }
  return [wx / wSum, wy / wSum];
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
 * Наилучшее аффинное приближение карты: Y ≈ X·W + b.
 *
 * Замороженная карта — нелинейная проекция (t-SNE), но для НОВЫХ точек
 * у неё нет определённого продолжения: out-of-sample t-SNE для далёких
 * от игр точек уходит в бесконечность (их распределение соседства почти
 * равномерно, и KL-минимум достигается уходом вдаль). Поэтому проекция
 * произвольной точки задаётся линейной картой, ближайшей к координатам
 * известных систем: задача наименьших квадратов с лёгкой регуляризацией.
 * Для игр она воспроизводит замороженную карту с R² ≈ 0.89.
 *
 * @returns {{W:number[][], b:number[]}} W — dim×2 коэффициентов, b — сдвиг [2]
 */
function fitLinearMap(vectors, coords) {
  const dim = vectors[0].length;
  const n = vectors.length;
  const D = dim + 1; // последний столбец — константа 1 (сдвиг)

  const A = Array.from({ length: D }, () => new Float64Array(D));
  const B = Array.from({ length: D }, () => new Float64Array(2));

  for (let i = 0; i < n; i += 1) {
    const v = vectors[i];
    for (let a = 0; a < D; a += 1) {
      const va = a < dim ? v[a] : 1;
      for (let b = a; b < D; b += 1) {
        A[a][b] += va * (b < dim ? v[b] : 1);
      }
      B[a][0] += va * coords[i][0];
      B[a][1] += va * coords[i][1];
    }
  }
  for (let a = 0; a < D; a += 1) {
    for (let b = 0; b < a; b += 1) A[a][b] = A[b][a];
    A[a][a] += 1e-3;
  }

  // Гауссово исключение с выбором главного элемента.
  const M = A.map((row, i) => Float64Array.from([...row, B[i][0], B[i][1]]));
  for (let c = 0; c < D; c += 1) {
    let piv = c;
    for (let r = c + 1; r < D; r += 1) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (piv !== c) {
      const tmp = M[c];
      M[c] = M[piv];
      M[piv] = tmp;
    }
    const d = M[c][c] || 1e-12;
    for (let j = c; j < D + 2; j += 1) M[c][j] /= d;
    for (let r = 0; r < D; r += 1) {
      if (r === c) continue;
      const f = M[r][c];
      if (f === 0) continue;
      for (let j = c; j < D + 2; j += 1) M[r][j] -= f * M[c][j];
    }
  }

  const W = Array.from({ length: dim }, (_, d) => [M[d][D], M[d][D + 1]]);
  const b = [M[dim][D], M[dim][D + 1]];
  return { W, b };
}

/**
 * Граница линейной проекции куба [0,1]^dim: зонотоп — сумма Минковского
 * отрезков от b до b + W_d. Это настоящий контур всего пространства
 * возможных систем в текущей 2D-проекции (а не оболочка координат игр).
 */
function cubeOutline(W, b) {
  let poly = [[b[0], b[1]]];
  for (const [wx, wy] of W) {
    const shifted = poly.map(([x, y]) => [x + wx, y + wy]);
    poly = convexHull([...poly, ...shifted]);
  }
  return poly;
}

/**
 * Случайный посев всего пространства возможных систем.
 *
 * Точки равномерны в гиперкубе [0,1]^dim: каждая характеристика —
 * независимая случайная величина 0..1. На карту они проецируются
 * линейной картой — наилучшим аффинным приближением замороженной
 * проекции (см. fitLinearMap). В 2D распределение получается
 * НЕравномерным — это честная проекция куба: плотное ядро и
 * разреженные края; граница — зонотоп, проекция границы куба.
 *
 * Новизна точки — расстояние до ближайшей известной системы в ИСХОДНОМ
 * 22-мерном пространстве: она считается по настоящему вектору точки.
 * Противоречия точки — сумма напряжений редких пар характеристик её
 * профиля (по статистике датасета, см. buildTensionModel / tensionScore).
 *
 * Результат — типизированные массивы: компактно хранятся десятки тысяч
 * точек, тяжёлые характеристики карточки досчитываются лениво по клику.
 *
 * @param {number[][]} vectors векторы известных систем
 * @param {number[][]} coords их фиксированные координаты на карте
 * @param {number} count число посеянных точек
 * @param {function} random ГПСЧ
 * @returns {{vectors:Float32Array, coords:Float32Array, nearest:Uint16Array, nearestDist:Float32Array, tensionSum:Float32Array, tensionCount:Uint8Array, count:number, dim:number, outline:number[][]}}
 */
export function seedSpace(vectors, coords, count, random) {
  const n = vectors.length;
  const dim = vectors[0].length;

  const { W, b } = fitLinearMap(vectors, coords);
  const tensionModel = buildTensionModel(vectors);

  const outVectors = new Float32Array(count * dim);
  const outCoords = new Float32Array(count * 2);
  const nearest = new Uint16Array(count);
  const nearestDist = new Float32Array(count);
  const tensionSum = new Float32Array(count);
  const tensionCount = new Uint8Array(count);

  for (let p = 0; p < count; p += 1) {
    const off = p * dim;
    for (let d = 0; d < dim; d += 1) outVectors[off + d] = random();

    // Проекция на карту: аффинная линейная карта.
    let x = b[0];
    let y = b[1];
    for (let d = 0; d < dim; d += 1) {
      x += outVectors[off + d] * W[d][0];
      y += outVectors[off + d] * W[d][1];
    }
    outCoords[p * 2] = x;
    outCoords[p * 2 + 1] = y;

    // Новизна: расстояние до ближайшей известной системы в 22D.
    let bestI = 0;
    let bestD2 = Infinity;
    for (let i = 0; i < n; i += 1) {
      const row = vectors[i];
      let sum = 0;
      for (let d = 0; d < dim; d += 1) {
        const diff = outVectors[off + d] - row[d];
        sum += diff * diff;
      }
      if (sum < bestD2) {
        bestD2 = sum;
        bestI = i;
      }
    }
    nearest[p] = bestI;
    nearestDist[p] = Math.sqrt(bestD2);

    // Противоречия: сумма напряжений редких пар характеристик профиля.
    const tension = tensionScore(outVectors.subarray(off, off + dim), tensionModel);
    tensionSum[p] = tension.sum;
    tensionCount[p] = Math.min(255, tension.count);
  }

  const outline = cubeOutline(W, b);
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