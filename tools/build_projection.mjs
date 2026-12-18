/**
 * Явная пересборка и ФИКСАЦИЯ проекции карты (версионирование).
 *
 * Карта не должна прыгать при каждом пополнении базы: сайт использует
 * зафиксированные координаты из data/projection.json, а новые игры
 * размещает на них через out-of-sample. Этот скрипт запускается вручную,
 * когда накопилось много новых игр и пора осознанно перестроить карту.
 *
 * Запуск: node tools/build_projection.mjs
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { toVector, MODEL_VERSION } from "../src/core/features.js";
import { projectTo2D } from "../src/core/projection.js";
import { normalizeCoords } from "../src/ui/state.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outPath = join(root, "data", "projection.json");

const data = JSON.parse(readFileSync(join(root, "data", "games.json"), "utf8"));
const games = data.games;
const vectors = games.map((g) => toVector(g.features));

const params = { perplexity: 20, nIter: 900, seed: 42 };
console.log(`Проекция t-SNE для ${games.length} игр...`);
const t0 = Date.now();
const projection = projectTo2D(vectors, params);
const coords = normalizeCoords(projection.coords);
console.log(`  заняло ${Date.now() - t0} мс`);

let version = 1;
if (existsSync(outPath)) {
  try {
    version = (JSON.parse(readFileSync(outPath, "utf8")).version ?? 0) + 1;
  } catch {
    version = 1;
  }
}

const doc = {
  schema: "game-atlas/projection-1",
  version,
  modelVersion: MODEL_VERSION,
  algorithm: { method: "tsne", init: "pca", ...params },
  generatedAt: new Date().toISOString().slice(0, 10),
  ids: games.map((g) => g.id),
  coords,
};
writeFileSync(outPath, JSON.stringify(doc) + "\n", "utf8");
console.log(`Зафиксирована проекция v${version}: data/projection.json (${coords.length} точек)`);