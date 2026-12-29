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
import { readFileSync } from "node:fs";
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

/**
 * Проверка прототипов автожанров (domains/films/genres.json): все объявленные
 * оси должны существовать в рубрике. Неизвестная ось = ошибка (прототип
 * иначе молча считает расстояние по несуществующей оси).
 * Возвращает массив строк-ошибок (пустой = OK).
 */
export function validateGenrePrototypes() {
  const problems = [];
  const axisIds = new Set(RUBRIC.axes.map((a) => a.id));
  let doc;
  try {
    doc = JSON.parse(readFileSync(join(root, "domains", "films", "genres.json"), "utf8"));
  } catch {
    return ["genres.json: файл не читается или не является JSON"];
  }
  const check = (where, axes) => {
    for (const key of Object.keys(axes ?? {})) {
      if (!axisIds.has(key)) problems.push(`genres.json: ${where}: неизвестная ось "${key}"`);
    }
  };
  for (const [id, proto] of Object.entries(doc.genres ?? {})) check(`жанр "${id}"`, proto?.axes);
  for (const [id, proto] of Object.entries(doc._meta?.reserve ?? {})) {
    if (proto?.axes) check(`резерв "${id}"`, proto.axes);
  }
  return problems;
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
  const genreProblems = validateGenrePrototypes();
  const allProblems = [...problems, ...genreProblems];
  if (warnings?.length) {
    console.warn(`Предупреждений: ${warnings.length}`);
    for (const w of warnings) console.warn("  ! " + w);
  }
  if (allProblems.length) {
    console.error(`Ошибок: ${allProblems.length}`);
    for (const p of allProblems) console.error("  " + p);
    process.exit(1);
  }
  console.log(`Профилей проверено: ${films.length}. Ошибок нет. Прототипы автожанров: OK.`);
}