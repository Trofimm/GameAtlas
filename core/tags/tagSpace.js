/**
 * Пространство тегов: отдельная от основной раскладка по тегам.
 *
 * Сходство объектов — взвешенный Жаккар (core/tags/overlap.js), расстояние
 * d = 1 - Жаккар. Раскладка в 2D — классическое MDS (PCoA): двойное
 * центрирование квадратов расстояний и две старшие собственные пары
 * степенным методом. Основная модель здесь не используется и не меняется.
 *
 * Результат детерминирован: фиксированный seed инициализации и
 * детерминированный знак собственных векторов.
 */

import { buildTagWeights, weightedJaccard } from "./overlap.js";
import { makeRandom } from "../math/metrics.js";

const SEED = 7;
const POWER_ITER = 300;
const POWER_TOL = 1e-10;

/** Евклидова норма вектора. */
function norm(v) {
  let sum = 0;
  for (let i = 0; i < v.length; i += 1) sum += v[i] * v[i];
  return Math.sqrt(sum);
}

/** Умножение симметричной матрицы (массив строк) на вектор. */
function multiply(matrix, v, m) {
  const out = new Float64Array(m);
  for (let i = 0; i < m; i += 1) {
    const row = matrix[i];
    let sum = 0;
    for (let j = 0; j < m; j += 1) sum += row[j] * v[j];
    out[i] = sum;
  }
  return out;
}

/** Квадратичная форма v^T B v (v нормирован). */
function rayleigh(matrix, v, m) {
  const bv = multiply(matrix, v, m);
  let sum = 0;
  for (let i = 0; i < m; i += 1) sum += v[i] * bv[i];
  return sum;
}

/**
 * Старшая собственная пара симметричной матрицы B степенным методом.
 * Детерминированная инициализация ГПСЧ; знак вектора на этом шаге
 * произволен — канонический знак выставляется позже.
 */
function topEigenpair(matrix, m, random) {
  const v = new Float64Array(m);
  for (let i = 0; i < m; i += 1) v[i] = random() * 2 - 1;
  let nv = norm(v);
  if (nv < 1e-12) {
    v[0] = 1;
    nv = 1;
  }
  for (let i = 0; i < m; i += 1) v[i] /= nv;

  let lambda = rayleigh(matrix, v, m);

  for (let iter = 0; iter < POWER_ITER; iter += 1) {
    const w = multiply(matrix, v, m);
    const nw = norm(w);
    if (nw < 1e-14) {
      lambda = 0;
      break;
    }
    for (let i = 0; i < m; i += 1) w[i] /= nw;

    // Выравниваем знак с предыдущим вектором: для отрицательного λ
    // иначе шаги степенного метода будут перескакивать v → -v → v.
    let dot = 0;
    for (let i = 0; i < m; i += 1) dot += w[i] * v[i];
    if (dot < 0) for (let i = 0; i < m; i += 1) w[i] = -w[i];

    const nextLambda = rayleigh(matrix, w, m);
    for (let i = 0; i < m; i += 1) v[i] = w[i];
    const converged = Math.abs(nextLambda - lambda) < POWER_TOL;
    lambda = nextLambda;
    if (converged) break;
  }

  return { lambda, vector: v };
}

/**
 * Координаты объектов в пространстве тегов.
 *
 * @param {string[][]} tagLists массив наборов id тегов, по одному на объект
 * @returns {(number[]|null)[]} координаты [x, y]; null — у объекта нет тегов
 */
export function projectTags(tagLists) {
  const out = new Array(tagLists.length).fill(null);

  const tagged = [];
  for (let i = 0; i < tagLists.length; i += 1) {
    const list = tagLists[i];
    if (Array.isArray(list) && list.length > 0) tagged.push(i);
  }

  if (tagged.length === 0) return out;
  if (tagged.length === 1) {
    out[tagged[0]] = [0, 0];
    return out;
  }

  const weights = buildTagWeights(tagLists);
  const m = tagged.length;

  // Матрица расстояний d = 1 - взвешенный Жаккар, диагональ 0.
  const D2 = Array.from({ length: m }, () => new Float64Array(m));
  for (let a = 0; a < m; a += 1) {
    for (let b = a + 1; b < m; b += 1) {
      const overlap = weightedJaccard(tagLists[tagged[a]], tagLists[tagged[b]], weights);
      const d = 1 - overlap;
      const d2 = d * d;
      D2[a][b] = d2;
      D2[b][a] = d2;
    }
  }

  // Двойное центрирование: B_ij = -0.5 * (D2_ij - rowMean_i - rowMean_j + grandMean).
  const rowMean = new Float64Array(m);
  let total = 0;
  for (let a = 0; a < m; a += 1) {
    let sum = 0;
    for (let b = 0; b < m; b += 1) sum += D2[a][b];
    rowMean[a] = sum / m;
    total += sum;
  }
  const grandMean = total / (m * m);

  const B = Array.from({ length: m }, () => new Float64Array(m));
  for (let a = 0; a < m; a += 1) {
    for (let b = 0; b < m; b += 1) {
      B[a][b] = -0.5 * (D2[a][b] - rowMean[a] - rowMean[b] + grandMean);
    }
  }

  const random = makeRandom(SEED);
  const first = topEigenpair(B, m, random);

  // Дефляция: B - λ1 v1 v1^T, затем вторая собственная пара.
  const B2 = Array.from({ length: m }, () => new Float64Array(m));
  for (let a = 0; a < m; a += 1) {
    for (let b = 0; b < m; b += 1) {
      B2[a][b] = B[a][b] - first.lambda * first.vector[a] * first.vector[b];
    }
  }
  const second = topEigenpair(B2, m, random);

  // Детерминированный знак: сумма компонент неотрицательна.
  const canonicalSign = (vector) => {
    let sum = 0;
    for (let i = 0; i < m; i += 1) sum += vector[i];
    return sum < 0 ? -1 : 1;
  };
  const sign1 = canonicalSign(first.vector);
  const sign2 = canonicalSign(second.vector);
  const scale1 = Math.sqrt(Math.max(first.lambda, 0));
  const scale2 = Math.sqrt(Math.max(second.lambda, 0));

  const coords = new Array(m);
  for (let i = 0; i < m; i += 1) {
    coords[i] = [first.vector[i] * sign1 * scale1, second.vector[i] * sign2 * scale2];
  }

  // Нормировка в квадрат [-0.92, 0.92] по максимуму размаха (как в core/math/projection.js).
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const c of coords) {
    if (c[0] < minX) minX = c[0];
    if (c[0] > maxX) maxX = c[0];
    if (c[1] < minY) minY = c[1];
    if (c[1] > maxY) maxY = c[1];
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const half = Math.max(maxX - minX, maxY - minY) / 2 || 1;

  for (let i = 0; i < m; i += 1) {
    const [x, y] = coords[i];
    out[tagged[i]] = [((x - cx) / half) * 0.92, ((y - cy) / half) * 0.92];
  }

  return out;
}