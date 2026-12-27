/**
 * Проверки валидатора профилей фильмов: синтетическая запись в памяти
 * (базовый контракт + схема) и файловый уровень loadAndValidate
 * (whitelist студий закадра, дубли id, имя файла). Без DOM.
 *
 * Запуск: node domains/films/tests/validate_check.mjs
 */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { validateFilm, loadAndValidate } from "../tools/validate_films.mjs";

const fail = (msg) => {
  throw new Error(msg);
};

const rubric = JSON.parse(readFileSync(new URL("../rubric.json", import.meta.url), "utf8"));
const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
const schema = JSON.parse(readFileSync(new URL("../schema.json", import.meta.url), "utf8"));

const axisIds = rubric.axes.map((a) => a.id);
if (axisIds.length !== 25) fail(`Осей ${axisIds.length}, ожидалось 25`);
if (schema.features?.step !== 0.1) fail("schema.features.step должен быть 0.1");
if (manifest.item?.idPattern !== "^q[0-9]+$") fail("manifest.item.idPattern должен быть ^q[0-9]+$");

// Валидная синтетическая запись: все 25 осей на сетке 0.1.
const validFilm = () => ({
  id: "q999999",
  title: "Тестовый фильм",
  year: 2000,
  director: "Режиссёр",
  genres: ["драма"],
  description: "Описание тестового фильма.",
  rationale: "Обоснование профиля тестового фильма.",
  sources: ["https://example.com"],
  confidence: 0.8,
  features: Object.fromEntries(axisIds.map((id, i) => [id, i % 2 ? 0.6 : 0.3])),
  runtime: 100,
  ratings: { wikidata: 7.1 },
  distribution: ["прокат"],
  ru_localization: { kind: "дубляж", source: "https://example.com", confidence: 0.9 },
});

const expectOk = (label, item) => {
  const errs = validateFilm(item);
  if (errs.length) fail(`${label}: ожидались 0 ошибок, получено: ${errs.join("; ")}`);
  console.log(`  ${label}: OK`);
};

const expectError = (label, item, substr) => {
  const errs = validateFilm(item);
  if (!errs.length) fail(`${label}: ожидались ошибки, получено 0`);
  if (!errs.some((e) => e.includes(substr))) fail(`${label}: нет ошибки с «${substr}»: ${errs.join("; ")}`);
  console.log(`  ${label}: OK`);
};

/* ---------- 1. Базовый контракт и схема (validateFilm) ---------- */

console.log("Синтетическая запись (validateFilm):");

expectOk("валидная запись", validFilm());

{
  const f = validFilm();
  f.features[axisIds[0]] = 0.25;
  expectError("значение 0.25 вне сетки", f, "сетке");
}
{
  const f = validFilm();
  delete f.features[axisIds[0]];
  expectError("отсутствует ключ оси", f, "отсутствуют ключи");
}
{
  const f = validFilm();
  f.features.bonus_axis = 0.5;
  expectError("лишний ключ features", f, "лишние ключи");
}
{
  const f = validFilm();
  f.features[axisIds[0]] = 1.1;
  expectError("значение 1.1 вне диапазона", f, "число в [0, 1]");
}
{
  const f = validFilm();
  f.id = "tmdb-550";
  expectError("id не по паттерну ^q[0-9]+$", f, "slug");
}
{
  const f = validFilm();
  f.sources = ["ftp://x"];
  expectError("sources не http(s)", f, "sources");
}
{
  const f = validFilm();
  f.confidence = 1.2;
  expectError("confidence вне [0, 1]", f, "confidence");
}
{
  const f = validFilm();
  delete f.ru_localization;
  expectError("нет ru_localization", f, "обязательное поле");
}
{
  const f = validFilm();
  f.ru_localization.kind = "нет_такого";
  expectError("kind вне словаря", f, "неизвестное значение");
}
{
  const f = validFilm();
  f.distribution = ["нет_такого"];
  expectError("distribution вне словаря", f, "distribution");
}
{
  const f = validFilm();
  delete f.ru_localization.studio;
  expectOk("kind=дубляж без студии", f);
}

/* ---------- 2. Whitelist студий закадра (loadAndValidate, хук домена) ---------- */

console.log("\nWhitelist студий закадра (loadAndValidate):");

// Хук подключается только в loadAndValidate: пишем запись во временный
// каталог и смотрим problems.
const checkLocalization = (label, loc, substr) => {
  const dir = mkdtempSync(join(tmpdir(), "films-validate-"));
  try {
    const rec = validFilm();
    rec.ru_localization = loc;
    writeFileSync(join(dir, `${rec.id}.json`), JSON.stringify(rec, null, 2) + "\n");
    const { problems } = loadAndValidate(dir);
    if (substr === null) {
      if (problems.length) fail(`${label}: ожидались 0 ошибок, получено: ${problems.join("; ")}`);
    } else {
      if (!problems.some((p) => p.includes(substr))) fail(`${label}: нет ошибки с «${substr}»: ${problems.join("; ")}`);
    }
    console.log(`  ${label}: OK`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const zakadr = (studio) => {
  const loc = { kind: "закадр", source: "https://example.com", confidence: 0.9 };
  if (studio !== undefined) loc.studio = studio;
  return loc;
};

checkLocalization("закадр без студии", zakadr(), "для закадра обязательна студия из whitelist");
checkLocalization("закадр со студией вне whitelist", zakadr("UnknownStudio"), "нет в whitelist");
checkLocalization("закадр со студией LostFilm", zakadr("LostFilm"), null);
checkLocalization("дубляж без студии", { kind: "дубляж", source: "https://example.com", confidence: 0.9 }, null);

/* ---------- 3. Файловый уровень: дубли id и имя файла ---------- */

console.log("\nФайловый уровень (loadAndValidateItems):");

{
  const dir = mkdtempSync(join(tmpdir(), "films-validate-"));
  try {
    const rec = validFilm();
    writeFileSync(join(dir, "q999999.json"), JSON.stringify(rec, null, 2) + "\n");
    writeFileSync(join(dir, "other-file.json"), JSON.stringify(rec, null, 2) + "\n");
    const { problems } = loadAndValidate(dir);
    if (!problems.some((p) => p.includes("уже встречен"))) fail(`ожидался дубликат id: ${problems.join("; ")}`);
    if (!problems.some((p) => p.includes("имя файла не совпадает"))) fail(`ожидалось несовпадение имени файла: ${problems.join("; ")}`);
    console.log("  дубликат id и несовпадение имени файла: OK");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log("\nВсе проверки валидатора фильмов пройдены.");