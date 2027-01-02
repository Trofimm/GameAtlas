/**
 * Сборщик данных домена films: исходники data/films/items/*.json →
 * агрегат data/films/items.json, метаданные, заглушка проекции, компактный
 * API-индекс api/films/items-index.json и машинная модель api/films/schema.json.
 *
 * Детерминированно, без временных меток. Генерации гипотез в домене films
 * нет: аргумент --seed игнорируется. Реальная t-SNE-проекция появится в
 * более поздней фазе; пока пишется пустая заглушка (только если файла ещё
 * нет или датасет пуст), чтобы зафиксированный путь загрузки работал.
 *
 * Запуск: node domains/films/tools/build_data.mjs
 * Generic-раннер: build/build_data.mjs импортирует этот модуль.
 */
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadAndValidate } from "./validate_films.mjs";
import { classifyGenres } from "../genres.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

const rubric = JSON.parse(readFileSync(join(root, "domains/films/rubric.json"), "utf8"));
const manifest = JSON.parse(readFileSync(join(root, "domains/films/manifest.json"), "utf8"));
const schema = JSON.parse(readFileSync(join(root, "domains/films/schema.json"), "utf8"));
const countries = JSON.parse(readFileSync(join(root, "domains/films/countries.json"), "utf8"));
const featureOrder = rubric.axes.map((axis) => axis.id);
// Прототипы автожанров: априорные определения, не зависят от тегов и соседей.
const genrePrototypes = JSON.parse(readFileSync(join(root, "domains/films/genres.json"), "utf8"));
const round3 = (x) => Math.round(x * 1000) / 1000;

// Страна → группа фильтра (countries.json — единый источник правды).
// Страна вне всех групп попадает в fallbackGroup («Другие»).
const countryToGroup = new Map();
for (const group of countries.groups) {
  for (const country of group.countries) countryToGroup.set(country, group.id);
}
const countryGroups = (list) => {
  const out = [];
  for (const country of list ?? []) {
    const group = countryToGroup.get(country) ?? countries.fallbackGroup;
    if (!out.includes(group)) out.push(group);
  }
  return out;
};

// Исходники: одна запись = один файл data/films/items/<id>.json.
const itemsDir = join(root, "data/films/items");

// Валидация исходников до агрегации: битые профили останавливают сборку.
const { problems } = loadAndValidate(itemsDir);
if (problems.length) {
  console.error("Сборка остановлена, ошибки валидации:");
  for (const p of problems) console.error("  " + p);
  process.exit(1);
}

const sources = existsSync(itemsDir)
  ? readdirSync(itemsDir)
      .filter((name) => name.endsWith(".json"))
      .map((name) => JSON.parse(readFileSync(join(itemsDir, name), "utf8")))
  : [];
sources.sort((a, b) => String(a.id).localeCompare(String(b.id)));

// Компактная запись агрегата: тяжёлые тексты (description, rationale,
// sources) не входят — карточка догружает их по шаблону data.itemFile.
// autoGenres/autoWeights/autoDistance — вычисляемые по прототипам жанров.
const items = sources.map((src) => {
  const auto = classifyGenres(src.features ?? {}, genrePrototypes);
  return {
    id: src.id,
    title: src.title,
    year: src.year,
    director: src.director,
    genres: src.genres ?? [],
    country: src.country ?? [],
    countryGroup: countryGroups(src.country),
    episodes: src.episodes ?? null,
    confidence: src.confidence ?? null,
    features: featureOrder.map((axisId) => src.features?.[axisId]),
    autoGenres: auto.labels.map((l) => l.genre),
    autoWeights: auto.labels.map((l) => round3(l.weight)),
    autoDistance: auto.distance === null ? null : round3(auto.distance),
    ruLocalization: src.ru_localization?.kind ? [src.ru_localization.kind] : [],
    distribution: src.distribution ?? [],
    runtime: src.runtime ?? null,
    ratings: src.ratings ?? null,
  };
});

const dataDir = join(root, "data/films");
mkdirSync(dataDir, { recursive: true });

writeFileSync(
  join(dataDir, "items.json"),
  JSON.stringify(
    {
      schema: "films-items-0.1.0",
      modelVersion: rubric.modelVersion,
      featureOrder,
      note: "Компактный агрегат профилей фильмов (25 характеристик устройства истории, 0..1). Тяжёлые тексты — в исходниках data/films/items/<id>.json.",
      items,
    },
    null,
    2,
  ) + "\n",
);

writeFileSync(
  join(dataDir, "meta.json"),
  JSON.stringify(
    {
      domain: "films",
      count: items.length,
      order: items.map((item) => item.id),
      note: "Метаданные домена films: порядок агрегата data/films/items.json.",
    },
    null,
    2,
  ) + "\n",
);

// Пустая заглушка проекции: пишем только если файла ещё нет или датасет пуст.
// Непустую зафиксированную проекцию не трогаем (её пересчёт — отдельная фаза).
const projectionFile = join(dataDir, "projection.json");
if (!existsSync(projectionFile) || items.length === 0) {
  writeFileSync(
    projectionFile,
    JSON.stringify(
      {
        schema: "projection-1",
        version: 1,
        modelVersion: rubric.modelVersion,
        algorithm: { placeK: 4 },
        ids: [],
        coords: [],
        seeds: { vectors: [], coords: [] },
      },
      null,
      2,
    ) + "\n",
  );
}

const apiDir = join(root, "api/films");
mkdirSync(apiDir, { recursive: true });
writeFileSync(
  join(apiDir, "items-index.json"),
  JSON.stringify(
    items.map((item) => ({ id: item.id, title: item.title, year: item.year, genres: item.genres })),
    null,
    2,
  ) + "\n",
);

// Машинная модель и формат вклада для ИИ-агентов: детерминированно,
// из рубрики + схемы + манифеста.
writeFileSync(
  join(apiDir, "schema.json"),
  JSON.stringify(
    {
      schema: schema.schema,
      modelVersion: rubric.modelVersion,
      featureCount: featureOrder.length,
      featureOrder,
      scale: {
        range: [0, 1],
        step: schema.features.step,
        anchors: { "0.0": "отсутствует", "0.3": "приправа", "0.6": "заметный элемент", "1.0": "двигатель" },
      },
      features: rubric.axes.map((a) => ({ key: a.id, label: a.name, short: a.short, group: a.group, definition: a.description })),
      groups: rubric.groups,
      profileFile: {
        path: "data/films/items/<id>.json",
        idPattern: manifest.item.idPattern,
        idNote: "lowercase Wikidata QID, например q184843",
        required: ["id", "title", "year", "director", "genres", "country", "description", "features", "rationale", "sources", "confidence", "ru_localization", "distribution"],
        featuresNote: "объект ровно с 25 ключами из featureOrder, значения 0..1 с шагом 0.1",
        countryNote: "страны-производители (может быть несколько, со-продакции); whitelist — domains/films/countries.json",
        optional: ["runtime", "ratings", "episodes"],
        episodesNote: "общее число серий во всех сезонах — только у сериалов; у фильмов поле отсутствует",
      },
      gates: [
        "Нарративное кино для широкого зрителя; потолок экспериментальности — Тарковский; экспериментальный авангард исключается",
        "RU-доступность: подтверждённая русская озвучка (дубляж или закадр, включая сценовые/торрент-релизы) ИЛИ русские субтитры ИЛИ ru-оригинал; источник подтверждения любой",
      ],
      localization: {
        kinds: schema.vocabularies.localizationKind,
        rule: "Достаточно факта наличия русской озвучки или субтитров; кто сделал озвучку и на каком ресурсе найдена информация — не важно; studio — необязательная справка; source и confidence обязательны",
        note: "ru-название/синопсис в каталогах ≠ наличие дубляжа",
      },
      aggregationNote: "Правила агрегации по осям (max по хронометражу vs дозировка) — черновик рубрики, фаза 3; сериальные оси у фильмов вырождены: serialization 0, anthology 0, arc_finiteness 1",
      contribution: {
        voluntary: "Участие добровольное: добавляйте столько реально существующих фильмов, сколько считаете нужным (один, несколько или ни одного). Никаких обязательств и вознаграждения. Технические требования к данным обязательны для целостности.",
        realOnly: "Только реальные существующие фильмы; выдуманные не добавляются",
        path: "PR с файлом data/films/items/<id>.json",
        sources: "Источники должны подтверждать существование фильма и описывать его повествование; honest confidence",
      },
      validation: "node tools/validate_films.mjs",
    },
    null,
    2,
  ) + "\n",
);

console.log(
  `films: фильмов ${items.length}, осей ${featureOrder.length} → data/films/items.json, data/films/meta.json, api/films/items-index.json, api/films/schema.json`,
);
