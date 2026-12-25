/**
 * Платформенные ограничения профиля: безопасная зона для настольного формата.
 *
 * Чистые функции без DOM и сети.
 *
 * Безопасная зона = low-полоса лексикона (bands.low = 0.30): после clamp ось
 * гарантированно получает low-инвариант, а связки с требованием >= 0.7 по оси
 * перестают проходить фильтр decodeSpec. timepressure сознательно НЕ ограничен
 * (песочные часы/таймеры в настолках есть: Escape, Fuse).
 *
 * Ловкостные настолки (Jenga и т.п.) сознательно вне охвата v1.
 */

import { FEATURES } from "../../src/core/features.js";

export const PLATFORM_RULES = {
  "настольная": {
    caps: { react: 0.30, motor: 0.30, precision: 0.30, dynamic: 0.30, continuous: 0.30 },
  },
};

const BOARD = "настольная";

/** Режим A: ровно один носитель — настольная. */
export function isBoardOnly(platforms) {
  return Array.isArray(platforms) && platforms.length === 1 && platforms[0] === BOARD;
}

/** Режим B: настольная вместе с хотя бы одним другим носителем. */
export function isBoardMixed(platforms) {
  return Array.isArray(platforms) && platforms.includes(BOARD) && platforms.some((p) => p !== BOARD);
}

/**
 * Прижимает ограниченные оси вектора к caps в режиме A.
 * Остальные оси не трогает, минимумов/бустов нет. Вне режима A — no-op.
 *
 * @param {number[]} vector
 * @param {string[]} platforms
 * @returns {{vector:number[], adjustments:{index:number,key:string,label:string,from:number,to:number}[]}}
 */
export function clampVectorForPlatform(vector, platforms) {
  if (!isBoardOnly(platforms)) return { vector, adjustments: [] };
  const caps = PLATFORM_RULES[BOARD].caps;
  const next = vector.slice();
  const adjustments = [];
  FEATURES.forEach((f, index) => {
    const cap = caps[f.key];
    if (cap == null) return;
    if (next[index] > cap) {
      const from = next[index];
      next[index] = cap;
      adjustments.push({ index, key: f.key, label: f.label, from, to: cap });
    }
  });
  return { vector: next, adjustments };
}

const BOARD_BLOCK = [
  "ОГРАНИЧЕНИЯ НАСТОЛЬНОГО ФОРМАТА",
  "- Игра полностью физическая: карты, кубики, жетоны, тайлы, планшеты, поле. Никаких обязательных экранов, приложений, электронного судьи или скрытых вычислений.",
  "- Состояние партии отслеживается игроками вручную: минимум бухгалтерии, любые проверки выполнимы по компонентам на столе; сложные формулы и частые пересчёты недопустимы.",
  "- Случайность — физические генераторы: кубики, колоды, мешочки. Давление времени, если задано профилем, — песочные часы или обычный таймер, не требующий отдельного приложения.",
  "- Профиль уже приведён к настольной безопасной зоне. Не возвращай высокие значения скорости реакции, моторики, точности, динамичности и непрерывности цифровыми приёмами — реализуй их низкие инварианты.",
  "- Если заданная пользователем механика требует цифрового исполнения, предложи аналоговый эквивалент, сохраняющий её суть, либо честно сообщи о невозможности и предложи замену.",
  "- Учитывай настольную эргономику: разумное число компонентов, место на столе, длительность партии и даунтайм между ходами.",
].join("\n");

const MIXED_NOTE =
  "Среди носителей есть настольная вместе с цифровыми. Профиль и механики могли быть заданы без учёта настольных ограничений, поэтому допускается их корректировка ради реализуемости на всех указанных носителях. Сам разрешай возникающие противоречия (например: непрерывный процесс против поочерёдных ходов; скрытые автоматические вычисления против ручного учёта состояния; мгновенная реакция против обдумывания хода). Каждую корректировку явно сообщи пользователю: что изменено, было → стало, почему. Если требование несовместимо с носителями и компромисса нет — честно скажи об этом.";

/**
 * Текстовые фрагменты промпта для платформенных ограничений.
 *
 * @param {string[]} platforms
 * @param {{label:string,from:number,to:number}[]} adjustments
 * @returns {{platformNote:string, boardBlock:string, adjustmentsBlock:string, formatLine:string, extra:string}}
 */
export function platformPromptFragments(platforms, adjustments = []) {
  if (isBoardOnly(platforms)) {
    const adjustmentsBlock =
      Array.isArray(adjustments) && adjustments.length
        ? [
            "КОРРЕКТИРОВКИ ПРОФИЛЯ ПОД НАСТОЛЬНЫЙ ФОРМАТ (выполнены сайтом)",
            ...adjustments.map(
              (a) => `- «${a.label}»: ${a.from.toFixed(2)} → ${a.to.toFixed(2)}`,
            ),
          ].join("\n")
        : "";
    return {
      platformNote: "",
      boardBlock: BOARD_BLOCK,
      adjustmentsBlock,
      formatLine: "- Настольная реализуемость: состав компонентов и как игроки ведут учёт состояния.",
      extra: "",
    };
  }
  if (isBoardMixed(platforms)) {
    return {
      platformNote: MIXED_NOTE,
      boardBlock: "",
      adjustmentsBlock: "",
      formatLine:
        "- Корректировки под носители: что изменено в профиле/механиках, было → стало, причина (если корректировки были).",
      extra:
        "Носители смешанные: при необходимости корректируй характеристики и механики и перечисли все корректировки с причинами в отдельном разделе ответа",
    };
  }
  return { platformNote: "", boardBlock: "", adjustmentsBlock: "", formatLine: "", extra: "" };
}
