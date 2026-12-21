/**
 * Единая линейная проекция 22-мерного пространства в 2D (PCA).
 *
 * Одно правило для всех точек: игры, посев пространства, контур куба и
 * новые точки (игры, гипотезы) проецируются одной аффинной картой W·v + b.
 * Ракурс — две главные компоненты: проекция максимального разброса игр.
 * Линейная карта определена всюду, поэтому замороженная карта не
 * требует приближений для новых точек: они ставятся той же формулой.
 *
 * ВАЖНО: проекция — это только визуализация. Все расчёты сходства,
 * расстояний, новизны и мутаций выполняются в src/core/metrics.js
 * по исходным 22-мерным векторам.
 */

import { makeRandom } from "./metrics.js";
import { project as pcaProject } from "./pca.js";
import { buildTensionModel, tensionScore } from "./hypotheses.js";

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
 * Обучение единой линейной карты: PCA на две компоненты (максимальный
 * разброс) плюс нормировка в квадрат [-extent, extent] под стартовый зум.
 *
 * Возвращает координаты игр И саму карту {W, b}: coords === W·v + b
 * с точностью до машинной epsilon, поэтому посев, контур и любые новые
 * точки размещаются той же формулой без пересчёта и без приближений.
 *
 * @param {number[][]} vectors векторы профилей
 * @param {{seed?:number, extent?:number}} options
 * @returns {{coords:number[][], linear:{W:number[][], b:number[]}, explained:number[], components:number[][], mean:number[]}}
 */
export function projectLinear(vectors, options = {}) {
  const { seed = 42, extent = 0.92 } = options;
  const pca = pcaProject(vectors, Math.min(2, vectors[0].length), makeRandom(seed));
  const bounds = fitBounds(pca.coords);
  const k = extent / bounds.half;

  const coords = pca.coords.map(([x, y]) => [(x - bounds.cx) * k, (y - bounds.cy) * k]);

  const dim = vectors[0].length;
  const W = Array.from({ length: dim }, (_, d) => [pca.components[0][d] * k, pca.components[1][d] * k]);
  const b = [0, 1].map((a) => {
    const dot = pca.components[a].reduce((acc, c, d) => acc + c * pca.mean[d], 0);
    return -k * (dot + (a === 0 ? bounds.cx : bounds.cy));
  });

  return { coords, linear: { W, b }, explained: pca.explained, components: pca.components, mean: pca.mean };
}

/**
 * Размещение ЛЮБОЙ точки на карте по единой линейной формуле.
 * Для профилей внутри куба [0,1]^dim результат гарантированно лежит
 * внутри зонотопа — границы проекции куба (cubeOutline).
 *
 * @param {number[]} vector вектор точки (22D)
 * @param {{W:number[][], b:number[]}} linear карта из projectLinear / projection.json
 */
export function applyLinear(vector, linear) {
  let x = linear.b[0];
  let y = linear.b[1];
  for (let d = 0; d < vector.length; d += 1) {
    x += vector[d] * linear.W[d][0];
    y += vector[d] * linear.W[d][1];
  }
  return [x, y];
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
 * Граница линейной проекции куба [0,1]^dim: зонотоп — сумма Минковского
 * отрезков от b до b + W_d. Это настоящий контур всего пространства
 * возможных систем в текущей 2D-проекции (а не оболочка координат игр).
 */
export function cubeOutline(W, b) {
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
 * независимая случайная величина 0..1. На карту они проецируются ТОЙ ЖЕ
 * линейной картой, что и игры (единое правило для всех точек). В 2D
 * распределение получается НЕравномерным — это честная проекция куба:
 * случайные смеси собираются в плотное ядро в середине, края разрежены;
 * граница — зонотоп, проекция границы куба. Реальные игры при этом
 * растянуты вдоль своего «хребта» к краям пространства: это структура
 * данных, а не артефакт проекции.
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
 * @param {{W:number[][], b:number[]}} linear единая карта проекции
 * @param {number} count число посеянных точек
 * @param {function} random ГПСЧ
 * @returns {{vectors:Float32Array, coords:Float32Array, nearest:Uint16Array, nearestDist:Float32Array, tensionSum:Float32Array, tensionCount:Uint8Array, count:number, dim:number, outline:number[][]}}
 */
export function seedSpace(vectors, linear, count, random) {
  const n = vectors.length;
  const dim = vectors[0].length;

  const { W, b } = linear;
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

    // Проекция на карту: та же аффинная карта, что и у игр.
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
