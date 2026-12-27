/**
 * Сборщик данных домена films: исходники data/films/items/*.json →
 * агрегат data/films/items.json, метаданные, заглушка проекции и компактный
 * API-индекс api/films/items-index.json.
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

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

const rubric = JSON.parse(readFileSync(join(root, "domains/films/rubric.json"), "utf8"));
const featureOrder = rubric.axes.map((axis) => axis.id);

// Исходники: одна запись = один файл data/films/items/<id>.json.
const itemsDir = join(root, "data/films/items");
const sources = existsSync(itemsDir)
  ? readdirSync(itemsDir)
      .filter((name) => name.endsWith(".json"))
      .map((name) => JSON.parse(readFileSync(join(itemsDir, name), "utf8")))
  : [];
sources.sort((a, b) => String(a.id).localeCompare(String(b.id)));

// Компактная запись агрегата: тяжёлые тексты (description, rationale,
// sources) не входят — карточка догружает их по шаблону data.itemFile.
const items = sources.map((src) => ({
  id: src.id,
  title: src.title,
  year: src.year,
  director: src.director,
  genres: src.genres ?? [],
  confidence: src.confidence ?? null,
  features: featureOrder.map((axisId) => src.features?.[axisId]),
  autoGenres: src.autoGenres ?? [],
  autoWeights: src.autoWeights ?? [],
  autoDistance: src.autoDistance ?? null,
  ruLocalization: src.ru_localization?.kind ? [src.ru_localization.kind] : [],
  distribution: src.distribution ?? [],
  runtime: src.runtime ?? null,
  ratings: src.ratings ?? null,
}));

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

console.log(
  `films: фильмов ${items.length}, осей ${featureOrder.length} → data/films/items.json, data/films/meta.json, api/films/items-index.json`,
);
