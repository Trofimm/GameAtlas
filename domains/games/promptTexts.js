/**
 * Тексты промпта и словарь сильных сторон домена games.
 *
 * Содержит шаблон промпта для внешнего ИИ, названия сильных сторон,
 * мутации/объединения набора механик (словарь домена) — всё, что содержит
 * доменные тексты и данные. Алгоритмы над векторами остаются в core.
 */

import { FEATURES } from "../../src/core/features.js";
import { MECHANICS } from "./mechanics.js";
import { nearestVectors } from "../../core/math/metrics.js";
import { platformPromptFragments } from "./platformRules.js";

/** Ограничение значения характеристики диапазоном [0, 1]. */
function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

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

/**
 * Промпт для внешнего ИИ: придумать правила новой игры по профилю гипотезы.
 * Содержит постановку задачи, определения всех 22 характеристик, целевые
 * значения и ближайших существующих соседей как ориентир. Человек копирует
 * его и вставляет в любой ИИ-чат.
 *
 * options (необязательно): { spec, includeRaw, includeNeighbors, genreFreedom, genres, platforms, mechanics, platformAdjustments }
 *   spec — спецификация трактовок из decodeSpec (core/lexicon.js);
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
