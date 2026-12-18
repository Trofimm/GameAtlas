/**
 * PCA методом степенных итераций (power iteration) — без внешних зависимостей.
 *
 * Нужен для двух вещей: стартовой инициализации нелинейной проекции
 * и как линейная базовая линия при сравнении алгоритмов.
 */

import { mean } from "./metrics.js";

/** Центрирование матрицы по столбцам. Возвращает { centered, mean }. */
export function center(matrix) {
  const n = matrix.length;
  const dim = matrix[0].length;
  const mu = new Array(dim).fill(0);
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < dim; j += 1) mu[j] += matrix[i][j];
  }
  for (let j = 0; j < dim; j += 1) mu[j] /= n;

  const centered = matrix.map((row) => row.map((v, j) => v - mu[j]));
  return { centered, mean: mu };
}

/** Ковариационная матрица центрированных данных (dim x dim). */
export function covariance(centered) {
  const n = centered.length;
  const dim = centered[0].length;
  const cov = Array.from({ length: dim }, () => new Array(dim).fill(0));
  for (let i = 0; i < n; i += 1) {
    const row = centered[i];
    for (let a = 0; a < dim; a += 1) {
      for (let b = a; b < dim; b += 1) {
        cov[a][b] += row[a] * row[b];
      }
    }
  }
  for (let a = 0; a < dim; a += 1) {
    for (let b = a; b < dim; b += 1) {
      const value = cov[a][b] / (n - 1 || 1);
      cov[a][b] = value;
      cov[b][a] = value;
    }
  }
  return cov;
}

/** Умножение матрицы dim x dim на вектор dim. */
function applyMatrix(matrix, vector) {
  const dim = matrix.length;
  const out = new Array(dim).fill(0);
  for (let i = 0; i < dim; i += 1) {
    let sum = 0;
    const row = matrix[i];
    for (let j = 0; j < dim; j += 1) sum += row[j] * vector[j];
    out[i] = sum;
  }
  return out;
}

function norm(vector) {
  let sum = 0;
  for (const v of vector) sum += v * v;
  return Math.sqrt(sum);
}

/**
 * Главные компоненты методом степенных итераций с ортогонализацией Грама-Шмидта.
 * Возвращает { components: number[][], eigenvalues: number[] }.
 */
export function pcaComponents(cov, k, random, iterations = 300) {
  const dim = cov.length;
  const components = [];
  const eigenvalues = [];

  for (let c = 0; c < k; c += 1) {
    // Детерминированный старт: базисный вектор с малым шумом.
    let v = new Array(dim).fill(0);
    v[c % dim] = 1;
    v = v.map((x, i) => x + (random() - 0.5) * 1e-3 * (i === c ? 0 : 1));

    let lambda = 0;
    for (let it = 0; it < iterations; it += 1) {
      let next = applyMatrix(cov, v);
      // Ортогонализация относительно уже найденных компонент.
      for (const prev of components) {
        const dot = prev.reduce((acc, x, i) => acc + x * next[i], 0);
        next = next.map((x, i) => x - dot * prev[i]);
      }
      const n = norm(next);
      if (n === 0) break;
      v = next.map((x) => x / n);
      lambda = n;
    }

    components.push(v);
    eigenvalues.push(lambda);
  }

  return { components, eigenvalues };
}

/**
 * Проекция данных на k главных компонент.
 * Возвращает { coords, mean, components, eigenvalues, explained }.
 */
export function project(matrix, k = 2, random) {
  const { centered, mean: mu } = center(matrix);
  const cov = covariance(centered);
  const { components, eigenvalues } = pcaComponents(cov, k, random);

  const coords = centered.map((row) => components.map((comp) => comp.reduce((acc, c, i) => acc + c * row[i], 0)));

  // Полная дисперсия — след ковариационной матрицы, а не сумма найденных
  // компонент: иначе explained всегда суммируется в 1.0.
  let totalVar = 0;
  for (let i = 0; i < cov.length; i += 1) totalVar += cov[i][i];
  if (!(totalVar > 0)) totalVar = 1;
  return {
    coords,
    mean: mu,
    components,
    eigenvalues,
    explained: eigenvalues.map((v) => v / totalVar),
  };
}

/** Проекция НОВЫХ точек через уже обученный PCA (без переобучения). */
export function transformWith(model, rows) {
  return rows.map((row) =>
    model.components.map((comp) => comp.reduce((acc, c, i) => acc + c * (row[i] - model.mean[i]), 0)),
  );
}

export { mean };