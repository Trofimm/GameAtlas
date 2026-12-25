/**
 * Валидация слоя механик в профилях игр.
 *
 * Запуск: node tools/validate_mechanics.mjs [каталог]
 * По умолчанию каталог — data/games.
 *
 * Поле mechanics опционально: запись без него считается неразмеченной и валидна.
 * Ошибки останавливают сборку, предупреждения (рассинхрон prior) — нет.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { MECHANICS, MECHANICS_VERSION } from "../domains/games/mechanics.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const TAG_INDEX = new Map(MECHANICS.map((m, i) => [m.id, i]));
const TAG_BY_ID = new Map(MECHANICS.map((m) => [m.id, m]));
const MIN_TAGS = 1;
const MAX_TAGS = 25;
// Допустимое расхождение prior с профилем: меньше — норма, больше — warning.
const PRIOR_TOLERANCE = 0.3;

/** Проверка одной записи. Возвращает { errors, warnings }. */
export function validateMechanics(game, ctx = {}) {
  const errors = [];
  const warnings = [];
  const err = (msg) => errors.push(msg);
  const warn = (msg) => warnings.push(msg);

  const mech = game.mechanics;
  if (mech === undefined) return { errors, warnings };

  if (typeof mech !== "object" || mech === null || Array.isArray(mech)) {
    err("mechanics: объект обязателен");
    return { errors, warnings };
  }

  if (typeof mech.version !== "string" || !mech.version.trim()) {
    err("mechanics.version: строка обязательна");
  } else if (mech.version !== MECHANICS_VERSION) {
    err(`mechanics.version: «${mech.version}» не совпадает с версией словаря «${MECHANICS_VERSION}»`);
  }

  const tags = mech.tags;
  if (!Array.isArray(tags)) {
    err("mechanics.tags: массив обязателен");
  } else {
    if (tags.some((t) => typeof t !== "string")) {
      err("mechanics.tags: только строки");
    } else {
      const seen = new Set();
      for (const id of tags) {
        if (seen.has(id)) err(`mechanics.tags: дубликат «${id}»`);
        seen.add(id);
        const def = TAG_BY_ID.get(id);
        if (!def) {
          err(`mechanics.tags: неизвестный id «${id}»`);
          continue;
        }
        if (def.deprecated) err(`mechanics.tags: тег «${id}» помечен deprecated`);
      }
      if (tags.length > 0 && (tags.length < MIN_TAGS || tags.length > MAX_TAGS)) {
        err(`mechanics.tags: количество ${tags.length} вне диапазона ${MIN_TAGS}–${MAX_TAGS}`);
      }
      // Теги отсортированы по порядку словаря (индексу в MECHANICS).
      const known = tags.filter((id) => TAG_INDEX.has(id));
      const sorted = [...known].sort((a, b) => TAG_INDEX.get(a) - TAG_INDEX.get(b));
      if (known.some((id, i) => id !== sorted[i])) {
        err("mechanics.tags: порядок не совпадает с порядком словаря mechanicOrder");
      }
    }
  }

  const unique = mech.unique;
  if (unique !== undefined) {
    if (!Array.isArray(unique) || unique.some((u) => typeof u !== "string")) {
      err("mechanics.unique: массив строк");
    } else {
      const seen = new Set();
      for (const u of unique) {
        if (!u.trim()) err("mechanics.unique: пустая строка");
        if (seen.has(u)) err(`mechanics.unique: дубликат «${u.slice(0, 40)}»`);
        seen.add(u);
      }
    }
  } else {
    err("mechanics.unique: массив обязателен (может быть пустым)");
  }

  const reasons = mech.reasons;
  if (typeof reasons !== "object" || reasons === null || Array.isArray(reasons)) {
    err("mechanics.reasons: объект обязателен");
  } else {
    if (Array.isArray(tags)) {
      for (const id of tags) {
        if (typeof reasons[id] !== "string" || !reasons[id].trim()) {
          err(`mechanics.reasons: нет обоснования для тега «${id}»`);
        }
      }
    }
  }

  if (!Array.isArray(mech.sources) || !mech.sources.length || mech.sources.some((s) => typeof s !== "string" || !/^https?:\/\//.test(s))) {
    err("mechanics.sources: непустой массив http(s)-ссылок");
  }

  if (typeof mech.confidence !== "number" || mech.confidence < 0 || mech.confidence > 1) {
    err("mechanics.confidence: число в [0, 1]");
  }

  // Рассинхрон prior с профилем — предупреждение, не ошибка.
  if (Array.isArray(tags) && game.features && typeof game.features === "object") {
    for (const id of tags) {
      const def = TAG_BY_ID.get(id);
      if (!def || !def.prior) continue;
      for (const [key, expected] of Object.entries(def.prior)) {
        const actual = game.features[key];
        if (typeof actual !== "number") continue;
        const diff = Math.abs(actual - expected);
        if (diff > PRIOR_TOLERANCE) {
          warn(`mechanics.prior: «${id}» ожидает ${key}≈${expected}, в профиле ${actual} (расхождение ${diff.toFixed(2)})`);
        }
      }
    }
  }

  return { errors, warnings };
}

/** Загрузка и проверка всех файлов каталога. Возвращает { games, problems, warnings }. */
export function loadAndValidateMechanics(dir) {
  const problems = [];
  const warnings = [];
  const games = [];
  if (!existsSync(dir)) return { games, problems: [`каталог не найден: ${dir}`], warnings };

  const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  for (const file of files) {
    let game;
    try {
      game = JSON.parse(readFileSync(join(dir, file), "utf8"));
    } catch (e) {
      problems.push(`${file}: невалидный JSON — ${e.message}`);
      continue;
    }
    const res = validateMechanics(game);
    for (const e of res.errors) problems.push(`${file}: ${e}`);
    for (const w of res.warnings) warnings.push(`${file}: ${w}`);
    games.push(game);
  }
  return { games, problems, warnings };
}

// CLI
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] ? resolve(process.argv[2]) : join(root, "data", "games");
  const { games, problems, warnings } = loadAndValidateMechanics(dir);
  if (warnings.length) {
    console.warn(`Предупреждений: ${warnings.length}`);
    for (const w of warnings) console.warn("  ! " + w);
  }
  if (problems.length) {
    console.error(`Ошибок: ${problems.length}`);
    for (const p of problems) console.error("  " + p);
    process.exit(1);
  }
  const marked = games.filter((g) => g.mechanics !== undefined).length;
  console.log(`Профилей проверено: ${games.length}, размечено механиками: ${marked}. Ошибок нет.`);
}
