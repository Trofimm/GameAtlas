/**
 * Генерация гипотетических игровых систем.
 *
 * Три направления из концепции:
 *   A. Мутация существующей системы
 *   B. Комбинация нескольких систем
 *   C. Поиск необычных сочетаний характеристик
 *
 * Все операции идут по ИСХОДНЫМ 22-мерным векторам. Ползунок «Мутация
 * правил» масштабирует отклонение в многомерном пространстве, а не
 * перемещение точки по 2D-карте; «Мутация механик» меняет набор тегов
 * механик (см. mutateMechanics).
 */

import { FEATURES } from "./features.js";
import { MECHANICS } from "../../domains/games/mechanics.js";
import { makeRandom, distance, nearestVectors } from "../../core/math/metrics.js";
import { novelty } from "../../core/math/density.js";
import { formatSpecBlock } from "./lexicon.js";
import { platformPromptFragments } from "../../domains/games/platformRules.js";


/** Порядок механик в словаре — для сортировки наборов по словарю. */
const MECHANIC_ORDER = new Map(MECHANICS.map((m, i) => [m.id, i]));

export const STRENGTH_NAMES = [
  "тактическая глубина",
  "стратегическая глубина",
  "большое пространство решений",
  "работа со скрытой информацией",
  "значение накопленной истории",
  "глубокое управление ресурсами",
  "пространственные задачи",
  "элемент случайности",
  "выраженная прогрессия",
  "острое противостояние",
  "кооперативная составляющая",
  "социальное взаимодействие",
  "системное конструирование",
  "исследовательская составляющая",
  "свобода постановки целей",
  "требование скорости реакции",
  "моторная сложность",
  "требование точности",
  "динамичность состояния",
  "высокая вариативность",
  "непрерывность процесса",
  "давление времени",
];

/** Предположения о сильных сторонах: какие оси профиля особенно задействованы. */
export function suggestStrengths(vector) {
  // Топ-3 вставкой за один проход: при равных значениях впереди остаётся
  // меньший индекс — тай-брейк как у стабильной сортировки.
  const top = [];
  for (let i = 0; i < vector.length; i += 1) {
    const value = vector[i];
    let t = top.length;
    while (t > 0 && top[t - 1].value < value) t -= 1;
    if (t < 3) {
      top.splice(t, 0, { value, i });
      if (top.length > 3) top.pop();
    }
  }
  return top.map(({ value, i }) => `${STRENGTH_NAMES[i]} — ${value.toFixed(2)}`);
}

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
  // Дельта незатронутой оси — ноль, а не исходное значение характеристики.
  const deltas = new Array(vector.length).fill(0);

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
 * Мутация механик: набор тегов меняется — часть исходных убирается,
 * часть новых добавляется из словаря. Сила 0..1 задаёт долю изменений.
 *
 * @param {string[]} mechanicIds исходные id механик (может быть пустым)
 * @param {number} mutationStrength 0..1 — сила мутации
 * @param {function} random ГПСЧ
 * @returns {string[]} новые id механик в порядке словаря
 */
export function mutateMechanics(mechanicIds, mutationStrength, random) {
  const current = new Set(mechanicIds ?? []);
  const strength = clamp01(mutationStrength);
  if (strength <= 0) return [...current];

  const next = new Set(current);

  // Убираем часть исходных тегов: при слабой мутации редко, при сильной — часто.
  const removeProb = strength * 0.6;
  for (const id of current) {
    if (random() < removeProb) next.delete(id);
  }

  // Добавляем новые теги из словаря: тем больше, чем сильнее мутация.
  const target = Math.max(1, Math.round(MECHANICS.length * strength * 0.12));
  const pool = MECHANICS.filter((m) => !next.has(m.id));
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  for (let i = 0; i < pool.length && i < target; i += 1) {
    next.add(pool[i].id);
  }

  // Ненулевая мутация всегда меняет набор тегов.
  const unchanged = next.size === current.size && [...next].every((id) => current.has(id));
  if (unchanged) {
    if (next.size) {
      const drop = [...next][Math.floor(random() * next.size)];
      next.delete(drop);
    } else {
      next.add(MECHANICS[Math.floor(random() * MECHANICS.length)].id);
    }
  }

  // Порядок — как в словаре MECHANICS.
  return [...next].sort((a, b) => (MECHANIC_ORDER.get(a) ?? Infinity) - (MECHANIC_ORDER.get(b) ?? Infinity));
}

/** Объединение наборов механик родителей (без мутаций). */
export function combineMechanics(parentsIds) {
  const out = new Set();
  for (const ids of parentsIds) {
    for (const id of ids ?? []) out.add(id);
  }
  return [...out].sort((a, b) => (MECHANIC_ORDER.get(a) ?? Infinity) - (MECHANIC_ORDER.get(b) ?? Infinity));
}

/**
 * B. Комбинация: вектор, собранный из нескольких систем.
 *
 * Каждая характеристика — плавное смешивание значений родителей (взвешенное
 * среднее со случайными весами). Мутации не применяются: комбинация только
 * блендит параметры родителей.
 *
 * @param {number[][]} parents векторы родительских систем
 * @param {function} random ГПСЧ
 */
export function combine(parents, random) {
  if (parents.length === 0) throw new Error("Для комбинации нужна хотя бы одна система");

  const dim = parents[0].length;
  const deltas = new Array(dim).fill(0);
  if (parents.length === 1) {
    return { vector: parents[0].slice(), changed: [], deltas };
  }

  const vector = new Array(dim);
  const changed = [];

  for (let i = 0; i < dim; i += 1) {
    // Плавное смешивание характеристик родителей: случайные веса.
    const weights = parents.map(() => random() + 0.05);
    const sum = weights.reduce((a, b) => a + b, 0);
    vector[i] = clamp01(parents.reduce((acc, p, k) => acc + (p[i] * weights[k]) / sum, 0));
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
export function describeHypothesis(vector, games, vectors, originIndexes, precomputed = null) {
  // precomputed (необязательно) — уже посчитанная новизна из объединённого
  // прохода placeAmongAnchorsWithNovelty: { nearest, nearestDistance, meanDistance }.
  const near = precomputed ?? novelty(vector, vectors);

  const neighbors = originIndexes
    .map((i) => ({ index: i, game: games[i] }))
    .filter(Boolean)
    .sort((a, b) => distance(vector, vectors[a.index]) - distance(vector, vectors[b.index]))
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

// Пороги оценки противоречий: характеристика «существенна» при >= 0.6,
// пара считается напряжённой при напряжении выше 0.55.
const TENSION_FEATURE_MIN = 0.6;
const TENSION_PAIR_MIN = 0.55;

/**
 * Пары характеристик профиля, редко встречающиеся вместе в датасете.
 * Общий проход для tensionScore (сводка) и detectTensions (топ пар).
 *
 * @returns {{i:number, j:number, tension:number}[]}
 */
function tensionPairs(vector, tensionModel, threshold = TENSION_PAIR_MIN) {
  const { coOccurrence, totals, n, dim } = tensionModel;
  const pairs = [];

  for (let i = 0; i < dim; i += 1) {
    if (vector[i] < TENSION_FEATURE_MIN) continue;
    for (let j = i + 1; j < dim; j += 1) {
      if (vector[j] < TENSION_FEATURE_MIN) continue;
      const expected = (totals[i] * totals[j]) / Math.max(1, n);
      const actual = coOccurrence[i][j];
      // Чем реже пара встречается вместе при высоких значениях, тем сильнее напряжение.
      const raw = expected > 0 ? 1 - actual / expected : 1;
      if (raw > threshold) pairs.push({ i, j, tension: Math.min(1, raw) });
    }
  }
  return pairs;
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
export function tensionScore(vector, tensionModel, threshold = TENSION_PAIR_MIN) {
  let sum = 0;
  let max = 0;
  const pairs = tensionPairs(vector, tensionModel, threshold);
  for (const { tension } of pairs) {
    sum += tension;
    if (tension > max) max = tension;
  }
  return { sum, count: pairs.length, max };
}

/**
 * Сведение противоречий правил: пары характеристик, которые редко
 * встречаются вместе и потому образуют напряжённые комбинации.
 */
export function detectTensions(vector, vectors, prebuiltModel = null) {
  const model = prebuiltModel ?? buildTensionModel(vectors);
  const tensions = tensionPairs(vector, model).map(({ i, j, tension }) => ({
    a: FEATURES[i].label,
    b: FEATURES[j].label,
    tension,
  }));

  tensions.sort((a, b) => b.tension - a.tension);
  return tensions.slice(0, 4);
}

/**
 * Сводка противоречий и топ-4 пар за один проход по tensionPairs:
 * заменяет пару tensionScore + detectTensions для одного и того же вектора.
 * Результат бит-в-бит совпадает с ними (тот же порядок суммирования и
 * стабильная сортировка по tension).
 *
 * @param {number[]|Float32Array} vector профиль
 * @param {object} tensionModel результат buildTensionModel
 * @param {number} threshold порог напряжения пары
 * @returns {{sum:number, count:number, max:number, tensions:{a:string,b:string,tension:number}[]}}
 */
export function tensionReport(vector, tensionModel, threshold = TENSION_PAIR_MIN) {
  const pairs = tensionPairs(vector, tensionModel, threshold);
  let sum = 0;
  let max = 0;
  const tensions = [];
  for (const { i, j, tension } of pairs) {
    sum += tension;
    if (tension > max) max = tension;
    tensions.push({ a: FEATURES[i].label, b: FEATURES[j].label, tension });
  }
  tensions.sort((a, b) => b.tension - a.tension);
  return { sum, count: pairs.length, max, tensions: tensions.slice(0, 4) };
}

/**
 * Промпт для внешнего ИИ: придумать правила новой игры по профилю гипотезы.
 * Содержит постановку задачи, определения всех 22 характеристик, целевые
 * значения и ближайших существующих соседей как ориентир. Человек копирует
 * его и вставляет в любой ИИ-чат.
 *
 * options (необязательно): { spec, includeRaw, includeNeighbors, genreFreedom, genres, platforms, mechanics, platformAdjustments }
 *   spec — спецификация трактовок из decodeSpec (src/core/lexicon.js);
 *   includeRaw — показывать ли сырой вектор в блоке профиля;
 *   includeNeighbors — включать ли блок ближайших существующих игр;
 *   genres — заданные пользователем жанры (массив, допустимо несколько);
 *   platforms — заданные пользователем носители (массив);
 *   mechanics — заданные пользователем механики (массив {label, desc} или строк);
 *     если пусто — механики ИИ придумывает сам;
 *   platformAdjustments — корректировки профиля под настольный формат
 *     (массив {label, from, to} из clampVectorForPlatform);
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
  const { spec = null, includeRaw = true, includeNeighbors = true, genreFreedom = false, genres = [], platforms = [], mechanics = [], platformAdjustments = [] } = options;
  const frag = platformPromptFragments(platforms, platformAdjustments);
  const lines = FEATURES.map(
    (f, i) => `${i + 1}. ${f.label} — ${fmt(i)}. ${f.desc}`,
  );

  let neighborsBlock = "";
  if (includeNeighbors && vector && games && vectors && vectors.length) {
    const nearest = nearestVectors(vector, vectors, k);

    const neighborLines = nearest.map(({ index: i, distance: d }, rank) => {
      // Расстояние 0 — профиль совпадает с игрой: она взята за основу,
      // характеристики не дублируем.
      if (d < 1e-9) {
        return `${rank + 1}. «${games[i].title}» — расстояние 0.00. Эта игра взята за основу; её характеристики идентичны перечисленным выше.`;
      }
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

  // Самостоятельные блоки заданных пользователем параметров (как профиль).
  let platformsBlock = "";
  if (platforms.length) {
    let tail = "";
    if (frag.boardBlock) tail += `\n\n${frag.boardBlock}`;
    if (frag.adjustmentsBlock) tail += `\n\n${frag.adjustmentsBlock}`;
    if (frag.platformNote) tail += `\n${frag.platformNote}`;
    platformsBlock = `

НОСИТЕЛИ (ЗАДАНЫ ПОЛЬЗОВАТЕЛЕМ)
${platforms.map((p) => `«${p}»`).join(", ")}.
Правила новой игры должны быть реализуемы на этих носителях.${tail}`;
  }
  let genresBlock = "";
  if (genres.length) {
    genresBlock = `

ЖАНРЫ (ЗАДАНЫ ПОЛЬЗОВАТЕЛЕМ)
${genres.map((g) => `«${g}»`).join(", ")}.
Реализуй профиль именно в этих жанрах; сочетание жанров допустимо, сеттинг свободен.`;
  }
  let mechanicsBlock = "";
  if (mechanics.length) {
    const list = mechanics
      .map((m) => {
        const label = typeof m === "string" ? m : m.label;
        return typeof m === "string" || !m.desc ? `«${label}»` : `«${label}» (${m.desc})`;
      })
      .join("\n");
    mechanicsBlock = `

МЕХАНИКИ (ЗАДАНЫ ПОЛЬЗОВАТЕЛЕМ)
${list}
Обязательно включи их в правила новой игры и сделай работающими вместе с профилем; если заданная механика плохо согласуется с профилем, честно укажи это и предложи компромисс (см. п. 5).`;
  }

  // Блок трактовок и дополнительные пункты задачи (нумерация после базовых 6).
  let specBlock = "";
  const extras = [];
  if (spec) {
    specBlock = `\n\n${formatSpecBlock(spec)}`;
    extras.push("Спецификация инвариантов обязательна: каждая выбранная трактовка должна быть узнаваема в правилах.");
  }
  if (platforms.length || genres.length || mechanics.length) {
    extras.push("Учитывай заданные пользователем носители, жанры и механики (блоки выше): они обязательны наравне с профилем.");
    if (frag.extra) extras.push(frag.extra);
  }
  if (!genres.length && !platforms.length && genreFreedom) {
    extras.push("Жанр, сеттинг и носитель (настольная/цифровая/гибрид) свободны: сначала предложи 2–3 принципиально разных ядра механики, затем разверни лучшее по формату ниже.");
  }
  const taskExtra = extras.map((text, i) => `\n${7 + i}. ${text}`).join("");

  // Пункт 2 согласуется с заданными механиками: если они есть, ИИ не
  // придумывает их заново, а строит правила вокруг них.
  const taskRules = mechanics.length
    ? "2. Придумай конкретные правила игры вокруг заданных механик (см. блок выше), обеспечивающие этот профиль: характеристики с высокими значениями должны быть определяющими, с низкими — почти отсутствовать."
    : "2. Придумай конкретные правила и механики, обеспечивающие этот профиль: характеристики с высокими значениями должны быть определяющими, с низкими — почти отсутствовать.";

  return `Ты — опытный геймдизайнер. Придумай правила НОВОЙ игры, которой не существует: не клон и не рескин известной игры, а оригинальная система, реализующая заданный профиль характеристик.

МОДЕЛЬ ОПИСАНИЯ ИГР
Игра описывается вектором из 22 характеристик. Каждая характеристика — число от 0 до 1:
- 0 — свойство практически не участвует в игровом процессе;
- 1 — свойство является одним из определяющих факторов игры;
- промежуточные значения — степень значимости свойства.
Оценивается типичный игровой процесс в стандартной конфигурации правил. Характеристики описывают свойства самих правил, а не графику, тематику, сюжет или навыки игрока. Косвенные последствия одной механики не должны повышать другие характеристики. Пространство профиля описывает только правила игры и не включает слой механик: механики — отдельный словарь тегов, они не входят в эти 22 характеристики.

ЦЕЛЕВОЙ ПРОФИЛЬ НОВОЙ ИГРЫ
${profileBlock}${neighborsBlock}${specBlock}${platformsBlock}${genresBlock}${mechanicsBlock}

ЗАДАЧА
1. Опиши ядро игры: цель игрока, игровой цикл, основные действия и способ победы/завершения.
${taskRules}
3. Для каждой характеристики со значением 0.5 и выше объясни, какая именно механика её реализует и почему значение соответствует степени значимости.
4. Соблюдай границы определений характеристик (они даны выше): не подменяй одну характеристику косвенным эффектом другой.
5. Если какие-то сочетания характеристик противоречивы или трудно реализуемы, честно укажи это и предложи компромисс, а не замалчивай.
6. Это гипотеза: не выдавай её за существующую игру и не приписывай ей реальных игроков или отзывы.${taskExtra}

ФОРМАТ ОТВЕТА
- Название и краткий питч (2–3 предложения).
- Правила игры: достаточно подробно, чтобы по ним можно было сыграть.
- Разбор по характеристикам: как профиль реализован в правилах.
- Возможные противоречия и слабые места замысла.${frag.formatLine ? `\n${frag.formatLine}` : ""}`;
}