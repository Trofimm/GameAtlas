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