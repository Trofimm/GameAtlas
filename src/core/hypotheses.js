/**
 * Генерация гипотетических игровых систем.
 *
 * Три направления из концепции:
 *   A. Мутация существующей системы
 *   B. Комбинация нескольких систем
 *   C. Поиск необычных сочетаний характеристик
 *
 * Все операции идут по ИСХОДНЫМ 22-мерным векторам. Ползунок «Мутация»
 * масштабирует отклонение в многомерном пространстве, а не перемещение
 * точки по 2D-карте.
 */

import { FEATURES } from "./features.js";
import { makeRandom, pairwiseDistances, knnIndices, sqDistance } from "./metrics.js";
import { novelty } from "./density.js";
import { formatSpecBlock } from "./lexicon.js";

/** Ограничение значения характеристики диапазоном [0, 1]. */
function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

/**
 * A. Мутация: гауссово отклонение отдельных характеристик.
 *
 * @param {number[]} vector исходный вектор
 * @param {number} mutationStrength 0..1 — сила мутации
 * @param {function} random ГПСЧ
 * @returns {{vector:number[], changed:number[], deltas:number[]}}
 */
export function mutate(vector, mutationStrength, random, options = {}) {
  const { sigma = 0.35, spread = 0.45 } = options;

  // При высокой мутации затрагиваем больше характеристик.
  const affected = Math.max(1, Math.round(FEATURES.length * spread * (0.3 + mutationStrength)));
  const indices = new Set();
  while (indices.size < affected) {
    indices.add(Math.floor(random() * FEATURES.length));
  }

  // Сила отклонения растёт с ползунком мутации.
  const scale = sigma * (0.15 + mutationStrength * 1.4);

  const next = vector.slice();
  const changed = [];
  const deltas = vector.slice();

  for (const i of indices) {
    // Приблизительно нормальное распределение через сумму равномерных.
    const noise = (random() + random() + random() - 1.5) * scale;
    const value = clamp01(next[i] + noise);
    deltas[i] = value - vector[i];
    if (Math.abs(deltas[i]) > 1e-6) {
      next[i] = value;
      changed.push(i);
    } else {
      deltas[i] = 0;
    }
  }

  return { vector: next, changed, deltas };
}

/**
 * B. Комбинация: вектор, собранный из нескольких систем.
 *
 * Для каждой характеристики берётся взвешенная выборка среди родителей:
 * либо значение одного из них (дискретный перенос), либо среднее (смешивание).
 *
 * @param {number[][]} parents векторы родительских систем
 * @param {number} mutationStrength влияет на долю плавного смешивания
 * @param {function} random ГПСЧ
 */
export function combine(parents, mutationStrength, random) {
  if (parents.length === 0) throw new Error("Для комбинации нужна хотя бы одна система");
  if (parents.length === 1) return mutate(parents[0], mutationStrength, random);

  // Доля «переноса» против «смешивания»: при высокой мутации — больше смешивания.
  const blendBias = 0.3 + mutationStrength * 0.5;

  const vector = new Array(parents[0].length);
  const changed = [];
  const deltas = new Array(parents[0].length).fill(0);

  for (let i = 0; i < parents[0].length; i += 1) {
    if (random() < blendBias) {
      // Плавное смешивание: случайные веса.
      const weights = parents.map(() => random() + 0.05);
      const sum = weights.reduce((a, b) => a + b, 0);
      vector[i] = clamp01(parents.reduce((acc, p, k) => acc + (p[i] * weights[k]) / sum, 0));
    } else {
      // Дискретный перенос значения от одного из родителей.
      const pick = Math.min(parents.length - 1, Math.floor(random() * parents.length));
      vector[i] = parents[pick][i];
    }
    deltas[i] = vector[i] - parents[0][i];
    if (Math.abs(deltas[i]) > 1e-6) changed.push(i);
  }

  return { vector, changed, deltas };
}

/**
 * C. Поиск необычных сочетаний.
 *
 * Идея: отдельная характеристика может быть распространена, но её редкое
 * СОЧЕТАНИЕ с другими — нет. Ищем вектора, у которых значения отдельных
 * характеристик близки к частым, а комбинация редко встречается в датасете.
 */
export function findUnusualCombinations(vectors, options = {}) {
  const { count = 20, random: seedRandom } = options;
  const random = seedRandom ?? makeRandom(7);
  const n = vectors.length;
  if (n < 3) return [];

  const dim = vectors[0].length;

  // Частотность каждого значения характеристики (по корзинам шириной 0.1).
  const bins = 10;
  const frequency = Array.from({ length: dim }, () => new Array(bins).fill(0));
  for (const vec of vectors) {
    for (let i = 0; i < dim; i += 1) {
      const b = Math.min(bins - 1, Math.floor(vec[i] * bins));
      frequency[i][b] += 1;
    }
  }

  // Насколько редка каждая корзина: 0 = частая, 1 = уникальная.
  const rarity = frequency.map((counts) => counts.map((c) => 1 - c / (n + 1)));

  const candidates = [];
  const attempts = Math.max(count * 30, 200);

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const baseIndex = Math.floor(random() * n);
    const base = vectors[baseIndex];

    // Приоритет — характеристикам с редким значением: они дают необычность.
    const ranked = Array.from({ length: dim }, (_, i) => ({
      i,
      r: rarity[i][Math.min(bins - 1, Math.floor(base[i] * bins))],
    })).sort((a, b) => b.r - a.r);

    const pickCount = 3 + Math.floor(random() * 5);
    const picked = ranked.slice(0, pickCount * 2).sort(() => random() - 0.5).slice(0, pickCount);

    const vector = base.slice();
    const changed = [];
    for (const { i } of picked) {
      const direction = random() < 0.5 ? -1 : 1;
      const step = 0.1 + random() * 0.3;
      vector[i] = clamp01(base[i] + direction * step);
      changed.push(i);
    }

    // Редкость получившегося вектора оцениваем по соседству в исходном пространстве.
    const near = novelty(vector, vectors);
    const score = near.nearestDistance + near.meanDistance * 0.35;

    candidates.push({
      vector,
      changed,
      origin: baseIndex,
      score,
      nearestDistance: near.nearestDistance,
      nearest: near.nearest,
      meanDistance: near.meanDistance,
    });
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates.slice(0, count);
}

/**
 * Оценка «необычности» готового вектора относительно датасета.
 * Используется для карточки гипотезы.
 */
export function describeHypothesis(vector, games, vectors, originIndexes) {
  const near = novelty(vector, vectors);

  const neighbors = originIndexes
    .map((i) => ({ index: i, game: games[i] }))
    .filter(Boolean)
    .sort((a, b) => distTo(a.index, vector, vectors) - distTo(b.index, vector, vectors))
    .slice(0, 3);

  // Сколько осей профиля задействовано на уровне «существенно».
  const active = vector.filter((v) => v >= 0.5).length;

  return {
    nearestDistance: near.nearestDistance,
    meanDistance: near.meanDistance,
    nearestGame: games[near.nearest]?.title ?? null,
    closestOrigins: neighbors,
    activeAxes: active,
  };
}

function distTo(index, vector, vectors) {
  const row = vectors[index];
  let sum = 0;
  for (let i = 0; i < vector.length; i += 1) {
    const d = vector[i] - row[i];
    sum += d * d;
  }
  return Math.sqrt(sum);
}

/**
 * Статистика совместной встречаемости характеристик по датасету:
 * сколько систем имеют каждую характеристику «существенной» (>= 0.5)
 * и как часто пары характеристик существенны одновременно.
 * Считается один раз; по ней оцениваются противоречия любого профиля.
 */
export function buildTensionModel(vectors) {
  const dim = vectors[0].length;
  const coOccurrence = Array.from({ length: dim }, () => new Array(dim).fill(0));
  const totals = new Array(dim).fill(0);

  for (const row of vectors) {
    for (let i = 0; i < dim; i += 1) {
      if (row[i] >= 0.5) totals[i] += 1;
      for (let j = i + 1; j < dim; j += 1) {
        if (row[i] >= 0.5 && row[j] >= 0.5) coOccurrence[i][j] += 1;
      }
    }
  }

  return { coOccurrence, totals, n: vectors.length, dim };
}

/**
 * Противоречия профиля: пары характеристик (обе >= 0.6), которые редко
 * встречаются вместе в датасете. Возвращает сводку: сумму напряжений,
 * число таких пар и максимальное напряжение.
 *
 * @param {number[]|Float32Array} vector профиль
 * @param {object} tensionModel результат buildTensionModel
 * @param {number} threshold порог напряжения пары
 */
export function tensionScore(vector, tensionModel, threshold = 0.55) {
  const { coOccurrence, totals, n, dim } = tensionModel;
  let sum = 0;
  let count = 0;
  let max = 0;

  for (let i = 0; i < dim; i += 1) {
    if (vector[i] < 0.6) continue;
    for (let j = i + 1; j < dim; j += 1) {
      if (vector[j] < 0.6) continue;
      const expected = (totals[i] * totals[j]) / Math.max(1, n);
      const actual = coOccurrence[i][j];
      // Чем реже пара встречается вместе при высоких значениях, тем сильнее напряжение.
      const tension = expected > 0 ? Math.min(1, 1 - actual / expected) : 1;
      if (tension > threshold) {
        sum += tension;
        count += 1;
        if (tension > max) max = tension;
      }
    }
  }

  return { sum, count, max };
}

/**
 * Сведение противоречий правил: пары характеристик, которые редко
 * встречаются вместе и потому образуют напряжённые комбинации.
 */
export function detectTensions(vector, vectors, prebuiltModel = null) {
  const model = prebuiltModel ?? buildTensionModel(vectors);
  const { coOccurrence, totals, n, dim } = model;

  const tensions = [];
  for (let i = 0; i < dim; i += 1) {
    for (let j = i + 1; j < dim; j += 1) {
      if (vector[i] < 0.6 || vector[j] < 0.6) continue;
      const expected = (totals[i] * totals[j]) / Math.max(1, n);
      const actual = coOccurrence[i][j];
      const tension = expected > 0 ? 1 - actual / expected : 1;
      if (tension > 0.55) {
        tensions.push({
          a: FEATURES[i].label,
          b: FEATURES[j].label,
          tension: Math.min(1, tension),
        });
      }
    }
  }

  tensions.sort((a, b) => b.tension - a.tension);
  return tensions.slice(0, 4);
}

/**
 * Промпт для внешнего ИИ: придумать правила новой игры по профилю гипотезы.
 * Содержит постановку задачи, определения всех 22 характеристик, целевые
 * значения и ближайших существующих соседей как ориентир. Человек копирует
 * его и вставляет в любой ИИ-чат.
 *
 * options (необязательно): { spec, includeRaw, includeNeighbors, genreFreedom, genres, platforms }
 *   spec — спецификация трактовок из decodeSpec (src/core/lexicon.js);
 *   includeRaw — показывать ли сырой вектор в блоке профиля;
 *   includeNeighbors — включать ли блок ближайших существующих игр;
 *   genres — заданные пользователем жанры (массив, допустимо несколько);
 *   platforms — заданные пользователем носители (массив);
 *   genreFreedom — свобода жанра/сеттинга/носителя + 2–3 ядра механики
 *     (только если genres и platforms пусты).
 * Без options вывод совпадает с базовым промптом (обратная совместимость).
 */
export function buildDesignPrompt(vector, games = null, vectors = null, k = 3, options = {}) {
  return designPromptText(vector, (i) => vector[i].toFixed(2), games, vectors, k, options);
}

/**
 * Шаблон промпта для API: значения заменены маркером X.XX.
 * Агент подставляет вектор гипотезы из api/ideas.json.
 */
export function buildDesignPromptTemplate() {
  return designPromptText(null, () => "X.XX");
}

function designPromptText(vector, fmt, games = null, vectors = null, k = 3, options = {}) {
  const { spec = null, includeRaw = true, includeNeighbors = true, genreFreedom = false, genres = [], platforms = [] } = options;
  const lines = FEATURES.map(
    (f, i) => `${i + 1}. ${f.label} — ${fmt(i)}. ${f.desc}`,
  );

  let neighborsBlock = "";
  if (includeNeighbors && vector && games && vectors && vectors.length) {
    const nearest = vectors
      .map((row, i) => ({ i, d: Math.sqrt(sqDistance(vector, row)) }))
      .sort((a, b) => a.d - b.d || a.i - b.i)
      .slice(0, Math.min(k, vectors.length));

    const neighborLines = nearest.map(({ i, d }, rank) => {
      const profile = FEATURES.map((f, j) => `${f.short} ${vectors[i][j].toFixed(2)}`).join(", ");
      return `${rank + 1}. «${games[i].title}» — расстояние ${d.toFixed(2)}.\n   Профиль: ${profile}.`;
    });

    neighborsBlock = `

БЛИЖАЙШИЕ СУЩЕСТВУЮЩИЕ ИГРЫ (ОРИЕНТИР)
Это ближайшие системы в пространстве профилей. Они показывают, какие сочетания характеристик уже заняты: используй их как ориентир при проектировании, но новая игра должна быть самостоятельной системой, а не клоном этих игр.
${neighborLines.join("\n")}`;
  }

  const profileBlock = includeRaw
    ? lines.join("\n")
    : "(полный вектор скрыт настройкой; ориентир — инварианты ниже)";

  // Блок трактовок и дополнительные пункты задачи (нумерация после базовых 6).
  let specBlock = "";
  const extras = [];
  if (spec) {
    specBlock = `\n\n${formatSpecBlock(spec)}`;
    extras.push("Спецификация инвариантов обязательна: каждая выбранная трактовка должна быть узнаваема в правилах.");
  }
  if (genres.length) {
    extras.push(`Жанры игры заданы пользователем: ${genres.map((g) => `«${g}»`).join(", ")}. Реализуй профиль именно в этих жанрах; сочетание жанров допустимо, сеттинг свободен.`);
  }
  if (platforms.length) {
    extras.push(`Носители игры заданы пользователем: ${platforms.map((p) => `«${p}»`).join(", ")}. Правила новой игры должны быть реализуемы на этих носителях.`);
  }
  if (!genres.length && !platforms.length && genreFreedom) {
    extras.push("Жанр, сеттинг и носитель (настольная/цифровая/гибрид) свободны: сначала предложи 2–3 принципиально разных ядра механики, затем разверни лучшее по формату ниже.");
  }
  const taskExtra = extras.map((text, i) => `\n${7 + i}. ${text}`).join("");

  return `Ты — опытный геймдизайнер. Придумай правила НОВОЙ игры, которой не существует: не клон и не рескин известной игры, а оригинальная система, реализующая заданный профиль характеристик.

МОДЕЛЬ ОПИСАНИЯ ИГР
Игра описывается вектором из 22 характеристик. Каждая характеристика — число от 0 до 1:
- 0 — свойство практически не участвует в игровом процессе;
- 1 — свойство является одним из определяющих факторов игры;
- промежуточные значения — степень значимости свойства.
Оценивается типичный игровой процесс в стандартной конфигурации правил. Характеристики описывают свойства самих правил, а не графику, тематику, сюжет или навыки игрока. Косвенные последствия одной механики не должны повышать другие характеристики.

ЦЕЛЕВОЙ ПРОФИЛЬ НОВОЙ ИГРЫ
${profileBlock}${neighborsBlock}${specBlock}

ЗАДАЧА
1. Опиши ядро игры: цель игрока, игровой цикл, основные действия и способ победы/завершения.
2. Придумай конкретные правила и механики, обеспечивающие этот профиль: характеристики с высокими значениями должны быть определяющими, с низкими — почти отсутствовать.
3. Для каждой характеристики со значением 0.5 и выше объясни, какая именно механика её реализует и почему значение соответствует степени значимости.
4. Соблюдай границы определений характеристик (они даны выше): не подменяй одну характеристику косвенным эффектом другой.
5. Если какие-то сочетания характеристик противоречивы или трудно реализуемы, честно укажи это и предложи компромисс, а не замалчивай.
6. Это гипотеза: не выдавай её за существующую игру и не приписывай ей реальных игроков или отзывы.${taskExtra}

ФОРМАТ ОТВЕТА
- Название и краткий питч (2–3 предложения).
- Правила игры: достаточно подробно, чтобы по ним можно было сыграть.
- Разбор по характеристикам: как профиль реализован в правилах.
- Возможные противоречия и слабые места замысла.`;
}