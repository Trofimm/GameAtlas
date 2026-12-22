/**
 * Последовательность Соболя — квазимонтекарловский (QMC) посев гиперкуба
 * [0,1]^dim. В отличие от чистого рандома точки ложатся равномерно, без
 * комков и пустот: 10К точек Соболя покрывают пространство лучше, чем
 * десятки тысяч случайных. Направляющие числа — таблица Джо–Куо
 * (new-joe-kuo-6.21201), первые dim измерений.
 *
 * Случайный цифровой сдвиг (XOR со случайным 32-битным числом на каждое
 * измерение) рандомизирует последовательность, сохраняя равномерность:
 * каждый запуск даёт новое облако, но одинаково хорошо покрывающее куб.
 */

import { makeRandom } from "./metrics.js";

// [s, a, m_1..m_s] для измерений 2..22 (измерение 1 — без полинома).
const DIRECTION_PARAMS = [
  [1, 0, 1],
  [2, 1, 1, 3],
  [3, 1, 1, 3, 1],
  [3, 2, 1, 1, 1],
  [4, 1, 1, 1, 3, 3],
  [4, 4, 1, 3, 5, 13],
  [5, 2, 1, 1, 5, 5, 17],
  [5, 4, 1, 1, 5, 5, 5],
  [5, 7, 1, 1, 7, 11, 19],
  [5, 11, 1, 1, 5, 1, 1],
  [5, 13, 1, 1, 1, 3, 11],
  [5, 14, 1, 3, 5, 5, 31],
  [6, 1, 1, 3, 3, 9, 7, 49],
  [6, 13, 1, 1, 1, 15, 21, 21],
  [6, 16, 1, 3, 1, 13, 27, 49],
  [6, 19, 1, 1, 1, 15, 7, 5],
  [6, 22, 1, 3, 1, 15, 13, 25],
  [6, 25, 1, 1, 5, 5, 19, 61],
  [7, 1, 1, 3, 7, 11, 23, 15, 103],
  [7, 4, 1, 3, 7, 13, 13, 15, 69],
  [7, 7, 1, 1, 3, 13, 7, 35, 63],
];

const BITS = 32;
const SCALE = 2 ** 32;

/** Направляющие числа измерения: v[i] = m_i << (32-i), далее рекуррентно. */
function directionNumbers(params) {
  const v = new Uint32Array(BITS);
  if (!params) {
    // Измерение 1: последовательность ван дер Корпута в основании 2.
    for (let i = 0; i < BITS; i += 1) v[i] = 1 << (31 - i);
    return v;
  }
  const [s, a, ...m] = params;
  for (let i = 1; i <= s; i += 1) v[i - 1] = m[i - 1] << (BITS - i);
  for (let i = s + 1; i <= BITS; i += 1) {
    let value = v[i - 1 - s] ^ (v[i - 1 - s] >>> s);
    for (let k = 1; k <= s - 1; k += 1) {
      if ((a >>> (s - 1 - k)) & 1) value ^= v[i - 1 - k];
    }
    v[i - 1] = value;
  }
  return v;
}

/**
 * count точек Соболя в [0,1]^dim со случайным цифровым сдвигом.
 *
 * @param {number} dim размерность (до 22 включительно)
 * @param {number} count число точек
 * @param {function} random ГПСЧ для цифрового сдвига (makeRandom)
 * @returns {Float64Array} count×dim, значения в [0,1)
 */
export function sobolPoints(dim, count, random = makeRandom(1)) {
  if (dim < 1 || dim > DIRECTION_PARAMS.length + 1) {
    throw new Error(`Соболь: размерность ${dim} вне 1..${DIRECTION_PARAMS.length + 1}`);
  }
  const directions = Array.from({ length: dim }, (_, j) => directionNumbers(DIRECTION_PARAMS[j - 1]));
  const shift = Array.from({ length: dim }, () => Math.floor(random() * SCALE) >>> 0);
  const state = new Uint32Array(dim);
  const out = new Float64Array(count * dim);

  for (let i = 0; i < count; i += 1) {
    if (i > 0) {
      // Код Грея: меняется ровно один бит — номер правого нуля в i-1.
      let c = 0;
      let bits = i - 1;
      while (bits & 1) {
        bits >>>= 1;
        c += 1;
      }
      for (let j = 0; j < dim; j += 1) state[j] ^= directions[j][c];
    }
    const off = i * dim;
    for (let j = 0; j < dim; j += 1) out[off + j] = ((state[j] ^ shift[j]) >>> 0) / SCALE;
  }
  return out;
}
