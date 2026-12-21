/**
 * Явная пересборка и ФИКСАЦИЯ проекции карты (версионирование).
 *
 * Карта не должна прыгать при каждом пополнении базы: сайт использует
 * зафиксированные координаты и саму линейную карту (W, b) из
 * data/projection.json, а новые игры размещает той же формулой.
 * Этот скрипт запускается вручную, когда накопилось много новых игр
 * и пора осознанно перестроить карту.
 *
 * Запуск: node tools/build_projection.mjs
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { toVector, MODEL_VERSION } from "../src/core/features.js";
import { projectLinear, applyLinear } from "../src/core/projection.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outPath = join(root, "data", "projection.json");

const data = JSON.parse(readFileSync(join(root, "data", "games.json"), "utf8"));
const games = data.games;
const vectors = games.map((g) => toVector(g.features));

const params = { seed: 42 };
console.log(`Единая линейная проекция (PCA, 2 компоненты) для ${games.length} игр...`);
const t0 = Date.now();
const projection = projectLinear(vectors, params);
const coords = projection.coords;
console.log(`  заняло ${Date.now() - t0} мс`);
console.log(`  объяснённая дисперсия: ${projection.explained.slice(0, 2).map((v) => v.toFixed(3)).join(", ")}`);

// Координаты в файле обязаны совпадать с единой формулой W·v + b.
let maxErr = 0;
for (let i = 0; i < vectors.length; i += 1) {
  const [x, y] = applyLinear(vectors[i], projection.linear);
  maxErr = Math.max(maxErr, Math.abs(x - coords[i][0]), Math.abs(y - coords[i][1]));
}
if (!(maxErr < 1e-9)) throw new Error(`Координаты не совпадают с линейной картой: ${maxErr}`);
console.log(`  coords === W·v + b, макс. отклонение ${maxErr.toExponential(2)}`);

let version = 1;
if (existsSync(outPath)) {
  try {
    version = (JSON.parse(readFileSync(outPath, "utf8")).version ?? 0) + 1;
  } catch {
    version = 1;
  }
}

const doc = {
  schema: "game-atlas/projection-2",
  version,
  modelVersion: MODEL_VERSION,
  algorithm: { method: "pca", components: 2, ...params },
  generatedAt: new Date().toISOString().slice(0, 10),
  ids: games.map((g) => g.id),
  coords,
  linear: projection.linear,
  explained: projection.explained,
};
writeFileSync(outPath, JSON.stringify(doc) + "\n", "utf8");
console.log(`Зафиксирована проекция v${version}: data/projection.json (${coords.length} точек)`);
