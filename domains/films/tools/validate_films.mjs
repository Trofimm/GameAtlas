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
import COUNTRIES from "../countries.json" with { type: "json" };

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

// Словарь стран подставляется из countries.json (единый источник правды):
// в schema.json поле country ссылается на vocabulary "country", а сам список
// живёт в конфиге стран вместе с группами фильтра.
const baseCtx = {
  rubric: RUBRIC,
  manifest: MANIFEST,
  schema: { ...SCHEMA, vocabularies: { ...SCHEMA.vocabularies, country: COUNTRIES.countries } },
};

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

/**
 * Проверка конфига стран (domains/films/countries.json): страны уникальны,
 * группы ссылаются только на известные страны, fallbackGroup — строка.
 * Возвращает массив строк-ошибок (пустой = OK).
 */
export function validateCountries() {
  const problems = [];
  const known = new Set();
  for (const c of COUNTRIES.countries) {
    if (known.has(c)) problems.push(`countries.json: дубликат страны "${c}"`);
    known.add(c);
  }
  const grouped = new Set();
  for (const group of COUNTRIES.groups) {
    for (const c of group.countries ?? []) {
      if (!known.has(c)) problems.push(`countries.json: группа "${group.id}" — неизвестная страна "${c}"`);
      if (grouped.has(c)) problems.push(`countries.json: страна "${c}" входит в несколько групп`);
      grouped.add(c);
    }
  }
  if (typeof COUNTRIES.fallbackGroup !== "string" || !COUNTRIES.fallbackGroup) {
    problems.push("countries.json: fallbackGroup — непустая строка");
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
  const countryProblems = validateCountries();
  const allProblems = [...problems, ...genreProblems, ...countryProblems];
  if (warnings?.length) {
    console.warn(`Предупреждений: ${warnings.length}`);
    for (const w of warnings) console.warn("  ! " + w);
  }
  if (allProblems.length) {
    console.error(`Ошибок: ${allProblems.length}`);
    for (const p of allProblems) console.error("  " + p);
    process.exit(1);
  }
  console.log(`Профилей проверено: ${films.length}. Ошибок нет. Прототипы автожанров: OK. Страны: OK.`);
}