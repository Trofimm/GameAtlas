/**
 * Метрики расстояния и соседства в исходном 22-мерном пространстве.
 *
 * Все вычисления здесь работают ТОЛЬКО с многомерными векторами профилей.
 * 2D-координаты карты в эти расчёты не попадают никогда.
 */

/** Квадрат евклидова расстояния между векторами одинаковой размерности. */
export function sqDistance(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return sum;
}

/** Евклидово расстояние. */
export function distance(a, b) {
  return Math.sqrt(sqDistance(a, b));
}

/**
 * k ближайших векторов к заданному (евклидово расстояние в исходном
 * пространстве). Возвращает массив { index, distance }, отсортированный
 * по возрастанию расстояния (при равенстве — по индексу).
 */
export function nearestVectors(vector, vectors, k) {
  const out = vectors.map((row, index) => ({ index, distance: distance(vector, row) }));
  out.sort((a, b) => a.distance - b.distance || a.index - b.index);
  return out.slice(0, Math.min(k, vectors.length));
}

/**
 * Матрица попарных расстояний по набору векторов.
 * O(n²·d) по времени и O(n²) по памяти: приемлемо для тысяч точек,
 * но не для сотен тысяч (матрица 100k×100k — это ~80 ГБ).
 *
 * @returns {{n:number, values:Float64Array}} n — число точек, values — n×n
 */
export function pairwiseDistances(vectors) {
  const n = vectors.length;
  const out = new Float64Array(n * n);
  for (let i = 0; i < n; i += 1) {
    out[i * n + i] = 0;
    for (let j = i + 1; j < n; j += 1) {
      const d = sqDistance(vectors[i], vectors[j]);
      out[i * n + j] = d;
      out[j * n + i] = d;
    }
  }
  return { n, values: out };
}

/**
 * Индексы k ближайших соседей для каждой точки (без самой точки).
 * Возвращает массив длиной n из массивов длины min(k, n-1).
 */
export function knnIndices(dist, n, k) {
  const kk = Math.max(1, Math.min(k, n - 1));
  const values = dist.values ?? dist;
  const order = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const row = new Array(n);
    for (let j = 0; j < n; j += 1) row[j] = j;
    const offset = i * n;
    // Сортировка по расстоянию; сама точка исключается из результата.
    row.sort((a, b) => values[offset + a] - values[offset + b] || a - b);
    order[i] = row.filter((j) => j !== i).slice(0, kk);
  }
  return order;
}

/**
 * Trustworthiness проекции: насколько локальное соседство в исходном
 * пространстве сохранено в проекции. 1.0 — идеально, ниже — искажения.
 *
 * Формула соответствует sklearn.metrics.trustworthiness.
 */
export function trustworthiness(sourceDist, projectedDist, k = 5) {
  const n = sourceDist.n;
  if (n < k + 1) return 1;
  const kk = Math.min(k, n - 1);

  const sourceOrder = knnIndices(sourceDist, n, kk);
  const projOrder = knnIndices(projectedDist, n, kk);

  // Ранги в исходном пространстве, где 0 — ближайший сосед, сама точка не считается.
  const srcValues = sourceDist.values ?? sourceDist;
  const ranks = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const offset = i * n;
    const idx = Array.from({ length: n }, (_, j) => j).filter((j) => j !== i);
    idx.sort((a, b) => srcValues[offset + a] - srcValues[offset + b] || a - b);
    const r = new Array(n);
    idx.forEach((point, rank) => {
      r[point] = rank;
    });
    ranks[i] = r;
  }

  let total = 0;
  for (let i = 0; i < n; i += 1) {
    const inSource = new Set(sourceOrder[i]);
    for (const j of projOrder[i]) {
      if (!inSource.has(j)) total += Math.max(ranks[i][j] - kk, 0);
    }
  }

  const norm = 2 / (n * kk * (2 * n - 3 * kk - 1));
  return 1 - norm * total;
}

/** Нормировка вектора в диапазон [0, 1] по минимальному и максимальному значению. */
export function normalize(values) {
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = max - min || 1;
  return values.map((v) => (v - min) / span);
}

/** Среднее значение массива чисел. */
export function mean(values) {
  if (!values.length) return 0;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

/** Стандартное отклонение (популяционное). */
export function std(values) {
  const m = mean(values);
  const variance = mean(values.map((v) => (v - m) ** 2));
  return Math.sqrt(variance);
}

/** Детерминированный ГПСЧ (mulberry32) — нужен для воспроизводимых проекций. */
export function makeRandom(seed = 42) {
  let state = seed >>> 0;
  return function random() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}