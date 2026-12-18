/**
 * Освоенность игрового пространства.
 *
 * Плотность считается в ИСХОДНОМ 22-мерном пространстве по k-му ближайшему
 * соседу — это независимая оценка локальной плотности, не зависящая от
 * 2D-проекции. Именно по ней строится слой «хорошо / слабо освоено».
 *
 * Плотность не связана с популярностью игр и не влияет на положение точек.
 */

import { pairwiseDistances, knnIndices } from "./metrics.js";

/**
 * k-NN плотность: расстояние до k-го соседа каждой точки.
 * Большое значение = точка в глухой области (плохо освоено).
 *
 * @param {number[][]} vectors векторы профилей
 * @param {number} k число соседей
 * @returns {Float64Array} расстояние до k-го соседа для каждой точки
 */
export function knnDensity(vectors, k = 5) {
  const n = vectors.length;
  if (n === 0) return new Float64Array(0);
  const dist = pairwiseDistances(vectors);
  const neighbors = knnIndices(dist, n, k);

  const result = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const offset = i * dist.n;
    const kth = neighbors[i][neighbors[i].length - 1];
    result[i] = Math.sqrt(dist.values[offset + kth]);
  }
  return result;
}

/**
 * Сетка плотности: поле для визуального слоя «освоенность».
 *
 * Геометрия ячеек берётся из проекции (только для размещения на карте),
 * а ВЕС ячейки — из 22-мерной k-NN плотности. То есть положение ячеек
 * — это проекция, а величина — исходное многомерное пространство.
 *
 * @param {number[][]} coords координаты точек в проекции
 * @param {Float64Array|number[]|null} weights 22-мерная плотность точек
 * @param {number} bins размер сетки
 */
export function densityGrid(coords, weights = null, bins = 24) {
  const xs = coords.map((row) => row[0]);
  const ys = coords.map((row) => row[1]);

  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yMin = Math.min(...ys);
  const yMax = Math.max(...ys);

  const xSpan = xMax - xMin || 1;
  const ySpan = yMax - yMin || 1;

  const grid = new Float64Array(bins * bins);
  coords.forEach(([x, y], i) => {
    const cx = Math.min(bins - 1, Math.floor(((x - xMin) / xSpan) * bins));
    const cy = Math.min(bins - 1, Math.floor(((y - yMin) / ySpan) * bins));
    grid[cy * bins + cx] += weights ? weights[i] : 1;
  });

  // Сглаживание 3x3 для плавного визуального слоя.
  const smoothed = new Float64Array(bins * bins);
  for (let y = 0; y < bins; y += 1) {
    for (let x = 0; x < bins; x += 1) {
      let sum = 0;
      let weight = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= bins || ny >= bins) continue;
          const w = dx === 0 && dy === 0 ? 4 : 1;
          sum += grid[ny * bins + nx] * w;
          weight += w;
        }
      }
      smoothed[y * bins + x] = sum / weight;
    }
  }

  let max = 0;
  for (const v of smoothed) if (v > max) max = v;

  return { bins, xMin, xMax, yMin, yMax, values: smoothed, max: max || 1 };
}

/**
 * Новизна вектора: насколько он далёк от ближайших существующих систем.
 * Используется для оценки сгенерированных гипотез.
 *
 * @param {number[]} vector гипотетический вектор
 * @param {number[][]} existing векторы существующих систем
 */
export function novelty(vector, existing) {
  const distances = existing.map((row) => {
    let sum = 0;
    for (let i = 0; i < vector.length; i += 1) {
      const d = vector[i] - row[i];
      sum += d * d;
    }
    return Math.sqrt(sum);
  });

  let nearest = 0;
  let nearestDistance = Infinity;
  distances.forEach((d, i) => {
    if (d < nearestDistance) {
      nearestDistance = d;
      nearest = i;
    }
  });

  const meanDistance = distances.reduce((a, b) => a + b, 0) / (distances.length || 1);

  return { distance: nearestDistance, nearest, nearestDistance, meanDistance };
}