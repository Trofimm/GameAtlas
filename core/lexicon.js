/**
 * Лексикон трактовок: декодер 22-мерного вектора в спецификацию инвариантов.
 *
 * Чистые функции, без UI и сети. Данные матрицы — data/lexicon.json
 * (загружает UI). Выбор трактовки детерминирован парой (seed, key):
 * сдвиг одного ползунка не перетасовывает трактовки остальных характеристик.
 */

import { FEATURES } from "../src/core/features.js";

export const LEXICON_VERSION = "lexicon-1.1.0";

/**
 * Нормализация чтения: строка или объект { text, notPlatforms }.
 * Строки дают то же поведение, что раньше (обратная совместимость).
 */
function normalizeReading(reading) {
  if (typeof reading === "string") return { text: reading, notPlatforms: [] };
  return { text: reading?.text ?? "", notPlatforms: Array.isArray(reading?.notPlatforms) ? reading.notPlatforms : [] };
}


/** FNV-1a: строковый ключ → 32-битное число для примешивания к seed. */
export function hash32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Быстрый детерминированный ГПСЧ (mulberry32). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomSeed() {
  return (Math.random() * 0x100000000) >>> 0;
}

/**
 * Полоса значения: low у нуля, high у единицы, null в середине.
 * Порог — ширина краевых полос (по умолчанию 0.30).
 */
export function bandFor(value, threshold) {
  const t = threshold == null ? 0.3 : threshold;
  return value <= t ? "low" : value >= 1 - t ? "high" : null;
}

/**
 * Декодер вектора в спецификацию: инварианты самых выраженных
 * характеристик со случайной трактовкой каждого + подходящие связки пар.
 *
 * @param {number[]} vector профиль (порядок FEATURES)
 * @param {object} lexicon матрица из data/lexicon.json
 * @param {number} seed seed трактовки
 * @param {object} opts { maxFeatures = 7, maxPairs = 3, threshold = 0.30, excludedPlatforms = [] }
 * @returns {{seed:number, invariants:object[], pairs:object[]}}
 */
export function decodeSpec(vector, lexicon, seed, opts) {
  const o = opts || {};
  const maxFeatures = o.maxFeatures == null ? 7 : o.maxFeatures;
  const maxPairs = o.maxPairs == null ? 3 : o.maxPairs;
  const threshold = o.threshold == null ? 0.3 : o.threshold;
  // Исключённые носители: чтения, несовместимые с ними, отбрасываются.
  const excludedPlatforms = Array.isArray(o.excludedPlatforms) ? o.excludedPlatforms : [];

  const keyIndex = {};
  FEATURES.forEach((f, i) => {
    keyIndex[f.key] = i;
  });

  // Самые выраженные характеристики первыми: |v − 0.5| по убыванию.
  const order = vector
    .map((v, i) => ({ i, s: Math.abs(v - 0.5) }))
    .sort((a, b) => b.s - a.s || a.i - b.i);

  const invariants = [];
  for (const { i } of order) {
    if (invariants.length >= maxFeatures) break;
    const f = FEATURES[i];
    const cell = lexicon.features[f.key];
    const band = bandFor(vector[i], threshold);
    if (!cell || !band || !cell[band]) continue;
    const rng = mulberry32((seed ^ hash32(f.key)) >>> 0);
    const allowed = cell[band].readings.map(normalizeReading).filter(
      (r) => !excludedPlatforms.some((platform) => r.notPlatforms.includes(platform)),
    );
    // Пустым список быть не должен (данные проверяются tools/validate_lexicon.mjs);
    // страховка — fallback на первое нормализованное чтение.
    const candidates = allowed.length ? allowed : cell[band].readings.map(normalizeReading);
    const idx = Math.floor(rng() * candidates.length);
    invariants.push({
      key: f.key,
      label: f.label,
      short: f.short,
      value: vector[i],
      band,
      invariant: cell[band].invariant,
      reading: candidates[idx].text,
    });
  }

  const pairs = (lexicon.pairs || [])
    .filter((p) => {
      const va = vector[keyIndex[p.a]];
      const vb = vector[keyIndex[p.b]];
      if (va == null || vb == null) return false;
      if (p.aMin != null && va < p.aMin) return false;
      if (p.aMax != null && va > p.aMax) return false;
      if (p.bMin != null && vb < p.bMin) return false;
      if (p.bMax != null && vb > p.bMax) return false;
      return true;
    })
    .map((p) => ({
      a: p.a,
      b: p.b,
      text: p.text,
      strength:
        Math.abs(vector[keyIndex[p.a]] - 0.5) + Math.abs(vector[keyIndex[p.b]] - 0.5),
    }))
    .sort((x, y) => y.strength - x.strength)
    .slice(0, maxPairs);

  return { seed: seed >>> 0, invariants, pairs };
}

/**
 * Спецификация гипотезы для API: та же расшифровка, что decodeSpec, но
 * каждая цифра подписана — у инварианта есть index (позиция в vector),
 * key и label; у связки — индексы, названия и значения обеих характеристик
 * в данном профиле. Так агент не путает, какое число к какой оси относится.
 *
 * @param {number[]} vector профиль (порядок FEATURES)
 * @param {object} lexicon матрица из data/lexicon.json
 * @param {number} seed seed трактовки
 * @param {object} opts { maxFeatures, maxPairs, threshold, excludedPlatforms }
 * @returns {{invariants:object[], pairs:object[]}}
 */
export function buildIdeaSpec(vector, lexicon, seed, opts) {
  const spec = decodeSpec(vector, lexicon, seed, opts);
  const indexOf = {};
  const labelOf = {};
  FEATURES.forEach((f, i) => {
    indexOf[f.key] = i;
    labelOf[f.key] = f.label;
  });

  return {
    invariants: spec.invariants.map((it) => ({
      index: indexOf[it.key],
      key: it.key,
      label: it.label,
      value: it.value,
      band: it.band,
      invariant: it.invariant,
      reading: it.reading,
    })),
    pairs: spec.pairs.map((p) => ({
      a: p.a,
      aIndex: indexOf[p.a],
      aLabel: labelOf[p.a],
      aValue: vector[indexOf[p.a]],
      b: p.b,
      bIndex: indexOf[p.b],
      bLabel: labelOf[p.b],
      bValue: vector[indexOf[p.b]],
      text: p.text,
    })),
  };
}

/** Текстовый блок спецификации для промпта проектирования игры. */
export function formatSpecBlock(spec) {
  const L = [];
  L.push("РАСШИФРОВКА ПРОФИЛЯ — ОБЯЗАТЕЛЬНЫЕ ИНВАРИАНТЫ");
  L.push(
    "Случайная трактовка вектора (seed 0x" +
      (spec.seed >>> 0).toString(16) +
      "). Инварианты описывают свойства правил, а не жанр; выбранная трактовка — один из способов обеспечить инвариант. Выполни все инварианты и сделай трактовки узнаваемыми в правилах.",
  );
  spec.invariants.forEach((it, i) => {
    L.push(
      `${i + 1}. ${it.label} — ${it.value.toFixed(2)} (${it.band === "high" ? "высоко" : "низко"}).`,
    );
    L.push(`   Инвариант: ${it.invariant}`);
    L.push(`   Трактовка: ${it.reading}`);
  });
  if (spec.pairs.length) {
    L.push("");
    L.push("СВЯЗКИ ХАРАКТЕРИСТИК (должны работать вместе)");
    spec.pairs.forEach((p) => L.push(`- ${p.text}`));
  }
  return L.join("\n");
}