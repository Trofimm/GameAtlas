/**
 * Валидация прототипов автожанров домена games.
 *
 * Проверяет: ключи осей прототипов ∈ ключам признаков домена; значения на
 * сетке 0.1 в [0,1]; служебные теги без прототипов объявлены в _meta.excluded.
 * Отчёт (не ошибки): исторические теги без прототипов и прототипы без игр.
 *
 * Запуск: node tools/validate_genres.mjs [каталог]
 * По умолчанию каталог — data/games (одна игра = один файл).
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { FEATURE_KEYS } from "../../../src/core/features.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

/** Проверка документа прототипов. Возвращает массив строк-ошибок. */
export function validateGenresDoc(doc) {
  const errors = [];
  const err = (msg) => errors.push(msg);

  if (typeof doc !== "object" || doc === null) return ["genres.json: не объект"];
  if (typeof doc._meta !== "object" || doc._meta === null) err("_meta: обязателен");
  else {
    if (!(doc._meta.softmaxT > 0)) err("_meta.softmaxT: число > 0");
    if (typeof doc._meta.excluded !== "object" || doc._meta.excluded === null) err("_meta.excluded: объект служебных тегов");
  }
  if (typeof doc.genres !== "object" || doc.genres === null || !Object.keys(doc.genres).length) {
    err("genres: непустая карта прототипов");
    return errors;
  }

  for (const [id, proto] of Object.entries(doc.genres)) {
    if (typeof proto !== "object" || proto === null) {
      err(`${id}: прототип не объект`);
      continue;
    }
    if (typeof proto.note !== "string" || !proto.note.trim()) err(`${id}: note — непустая строка-подсказка`);
    const axes = proto.axes;
    if (typeof axes !== "object" || axes === null || !Object.keys(axes).length) {
      err(`${id}: axes — непустой частичный профиль`);
      continue;
    }
    for (const [key, value] of Object.entries(axes)) {
      if (!FEATURE_KEYS.includes(key)) err(`${id}: неизвестная ось «${key}» (нет в рубрике домена)`);
      if (typeof value !== "number" || Number.isNaN(value) || value < 0 || value > 1) {
        err(`${id}.${key}: число в [0,1], получено ${JSON.stringify(value)}`);
      } else if (Math.abs(value * 10 - Math.round(value * 10)) > 1e-9) {
        err(`${id}.${key}: значение ${value} не на сетке 0.1`);
      }
    }
  }

  const excluded = doc._meta?.excluded ?? {};
  for (const tag of Object.keys(excluded)) {
    if (doc.genres[tag]) err(`«${tag}» объявлен служебным (excluded), но имеет прототип`);
  }
  return errors;
}

/**
 * Сверка словаря исторических тегов данных с прототипами.
 * errors — расхождения, не объявленные в _meta.excluded;
 * report — строки отчёта (теги без прототипов, прототипы без игр).
 */
export function crossCheckTags(games, doc) {
  const errors = [];
  const report = [];
  const tagCounts = new Map();
  for (const game of games) {
    for (const tag of game.genres ?? []) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
  }
  const protoIds = Object.keys(doc.genres ?? {});
  const excluded = doc._meta?.excluded ?? {};

  const withoutProto = [...tagCounts.keys()].filter((t) => !protoIds.includes(t)).sort();
  for (const tag of withoutProto) {
    const line = `тег «${tag}» (${tagCounts.get(tag)} игр) без прототипа${excluded[tag] ? ` — объявлен: ${excluded[tag]}` : ""}`;
    if (!excluded[tag]) errors.push(`исторический ${line}; добавьте прототип или объявьте в _meta.excluded`);
    else report.push(line);
  }
  for (const id of protoIds) {
    if (!tagCounts.has(id)) report.push(`прототип «${id}» без игр: исторический тег не встречается в данных`);
  }
  return { errors, report, tagCounts };
}

// CLI
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] ? resolve(process.argv[2]) : join(root, "data", "games");
  const doc = JSON.parse(readFileSync(join(root, "domains", "games", "genres.json"), "utf8"));
  const errors = validateGenresDoc(doc);

  const games = [];
  if (!existsSync(dir)) errors.push(`каталог не найден: ${dir}`);
  else {
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
      try {
        games.push(JSON.parse(readFileSync(join(dir, file), "utf8")));
      } catch (e) {
        errors.push(`${file}: невалидный JSON — ${e.message}`);
      }
    }
  }

  const cross = crossCheckTags(games, doc);
  errors.push(...cross.errors);

  console.log(`Прототипов: ${Object.keys(doc.genres ?? {}).length}, исторических тегов: ${cross.tagCounts.size}, игр: ${games.length}`);
  if (cross.report.length) {
    console.log("Отчёт (ожидаемые расхождения, не ошибки):");
    for (const line of cross.report) console.log("  · " + line);
  }
  if (errors.length) {
    console.error(`Ошибок: ${errors.length}`);
    for (const e of errors) console.error("  " + e);
    process.exit(1);
  }
  console.log("Ошибок нет.");
}