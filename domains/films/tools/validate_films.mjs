/**
 * Валидация профилей фильмов: локально и в CI на каждый PR.
 *
 * Профиль проверяет общий движок build/validate_items.mjs по рубрике,
 * манифесту и декларативной схеме домена (schema.json); whitelist студий
 * закадра — опциональный доменный слой, подключается хуком здесь.
 *
 * Запуск: node tools/validate_films.mjs [каталог]
 * По умолчанию каталог — data/films/items (один фильм = один файл).
 */
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { validateItem, loadAndValidateItems } from "../../../build/validate_items.mjs";
import RUBRIC from "../rubric.json" with { type: "json" };
import MANIFEST from "../manifest.json" with { type: "json" };
import SCHEMA from "../schema.json" with { type: "json" };
import RU_STUDIOS from "../ru_studios.json" with { type: "json" };

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

const baseCtx = { rubric: RUBRIC, manifest: MANIFEST, schema: SCHEMA };

/**
 * Доменный слой: kind=закадр → студия обязательна и из whitelist
 * (domains/films/ru_studios.json). Остальные kind студию не требуют.
 * Форму самого ru_localization проверяет движок по схеме.
 */
function validateLocalization(film) {
  const errors = [];
  const loc = film?.ru_localization;
  if (typeof loc !== "object" || loc === null || Array.isArray(loc)) return { errors, warnings: [] };
  if (loc.kind !== "закадр") return { errors, warnings: [] };
  const studios = RU_STUDIOS.studios ?? [];
  if (typeof loc.studio !== "string" || !loc.studio.trim()) {
    errors.push("ru_localization.studio: для закадра обязательна студия из whitelist");
  } else if (!studios.includes(loc.studio)) {
    errors.push(`ru_localization.studio: «${loc.studio}» нет в whitelist; допустимы: ${studios.join(", ")}`);
  }
  return { errors, warnings: [] };
}

/** Проверка одной записи (профиль). Возвращает массив строк-ошибок (пустой = OK). */
export function validateFilm(film, ctx = {}) {
  return validateItem(film, { ...baseCtx, ...ctx });
}

/** Загрузка и проверка всех файлов каталога. Возвращает { films, problems, warnings }. */
export function loadAndValidate(dir) {
  const { items, problems, warnings } = loadAndValidateItems(dir, {
    ...baseCtx,
    extraValidate: (film) => validateLocalization(film),
  });
  return { films: items, problems, warnings };
}

// CLI
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] ? resolve(process.argv[2]) : join(root, "data", "films", "items");
  const { films, problems, warnings } = loadAndValidate(dir);
  if (warnings?.length) {
    console.warn(`Предупреждений: ${warnings.length}`);
    for (const w of warnings) console.warn("  ! " + w);
  }
  if (problems.length) {
    console.error(`Ошибок: ${problems.length}`);
    for (const p of problems) console.error("  " + p);
    process.exit(1);
  }
  console.log(`Профилей проверено: ${films.length}. Ошибок нет.`);
}