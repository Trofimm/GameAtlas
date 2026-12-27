/**
 * Валидация профилей фильмов: локально и в CI на каждый PR.
 *
 * Профиль проверяет общий движок build/validate_items.mjs по рубрике,
 * манифесту и декларативной схеме домена (schema.json); доменного слоя
 * поверх движка больше нет.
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

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

const baseCtx = { rubric: RUBRIC, manifest: MANIFEST, schema: SCHEMA };

/** Проверка одной записи (профиль). Возвращает массив строк-ошибок (пустой = OK). */
export function validateFilm(film, ctx = {}) {
  return validateItem(film, { ...baseCtx, ...ctx });
}

/** Загрузка и проверка всех файлов каталога. Возвращает { films, problems, warnings }. */
export function loadAndValidate(dir) {
  const { items, problems, warnings } = loadAndValidateItems(dir, baseCtx);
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