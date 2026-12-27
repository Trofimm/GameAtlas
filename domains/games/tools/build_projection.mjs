/**
 * Явная пересборка и ФИКСАЦИЯ совместной проекции карты (версионирование).
 *
 * Карта не должна прыгать при каждом пополнении базы: сайт использует
 * зафиксированные координаты игр и посевных якорей из data/projection.json
 * (одна совместная t-SNE-карта), а новые точки размещает интерполяцией по
 * якорям. Этот скрипт запускается вручную, когда накопилось много новых
 * игр и пора осознанно перестроить карту. Совместный t-SNE дорог
 * (минуты), поэтому в браузере не пересчитывается.
 *
 * Запуск: node tools/build_projection.mjs
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { toVector, MODEL_VERSION } from "../../../src/core/features.js";
import { projectTo2D, placeAmongAnchors, convexHull } from "../../../core/math/projection.js";
import { pairwiseDistances, trustworthiness, makeRandom } from "../../../core/math/metrics.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const outPath = join(root, "data", "projection.json");

const data = JSON.parse(readFileSync(join(root, "data", "games.json"), "utf8"));
const games = data.games;
const vectors = games.map((g) => toVector(g.features));
const n = vectors.length;
const dim = vectors[0].length;

// Посевные якоря: детерминированный равномерный посев куба [0,1]^22.
const ANCHORS = 2000;
const ANCHOR_SEED = 11;
const rnd = makeRandom(ANCHOR_SEED);
const seedVectors = Array.from({ length: ANCHORS }, () => Array.from({ length: dim }, () => rnd()));

const params = { perplexity: 30, nIter: 900, seed: 42 };
console.log(`Совместный t-SNE: ${n} игр + ${ANCHORS} посевных якорей...`);
const t0 = Date.now();
const projection = projectTo2D([...vectors, ...seedVectors], params);
console.log(`  заняло ${Date.now() - t0} мс`);

// Нормировка в квадрат [-0.92, 0.92] под стартовый зум — общая для игр и якорей.
const all = projection.coords;
const xs = all.map((c) => c[0]);
const ys = all.map((c) => c[1]);
const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
const half = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2 || 1;
const norm = (c) => [((c[0] - cx) / half) * 0.92, ((c[1] - cy) / half) * 0.92];
const round4 = (v) => Math.round(v * 1e4) / 1e4;
const coords = all.slice(0, n).map((c) => norm(c).map(round4));
const seedCoords = all.slice(n).map((c) => norm(c).map(round4));
const seedVectorsRounded = seedVectors.map((v) => v.map(round4));

// Качество соседства игр в совместной карте: должно остаться высоким.
const dist = pairwiseDistances(vectors);
const pd = pairwiseDistances(coords);
const t5 = trustworthiness(dist, pd, 5);
const t10 = trustworthiness(dist, pd, 10);
console.log(`  trustworthiness игр: k=5 → ${t5.toFixed(4)}, k=10 → ${t10.toFixed(4)}`);
if (!(t5 >= 0.97)) throw new Error(`Соседство игр в совместной карте просело: T5=${t5}`);

const idx = new Map(games.map((g, i) => [g.id, i]));
for (const [a, b] of [["duke-nukem-3d", "wolfenstein-3d"], ["duke-nukem-3d", "mario-kart-8"], ["mario-kart-8", "super-mario-bros-3"]]) {
  const ia = idx.get(a);
  const ib = idx.get(b);
  if (ia === undefined || ib === undefined) continue;
  const order = Array.from({ length: n }, (_, j) => j).sort((x, y) => pd.values[ia * n + x] - pd.values[ia * n + y]);
  console.log(`  ранг ${a} ↔ ${b}: ${order.indexOf(ib) + 1}`);
}

// Интерполяция новых случайных точек — приближение: у равномерного посева
// нет многообразия, усреднение соседей сжимает облако к середине. Меряем
// величину сжатия для отчёта; контур на сайте строится по показанным
// точкам (игры + посев), поэтому всегда совпадает с облаком.
const anchors = { vectors: [...vectors, ...seedVectorsRounded], coords: [...coords, ...seedCoords], k: 4 };
const extent = (cs) => {
  const ex = Math.max(...cs.map((c) => c[0])) - Math.min(...cs.map((c) => c[0]));
  const ey = Math.max(...cs.map((c) => c[1])) - Math.min(...cs.map((c) => c[1]));
  return [ex, ey];
};
const [sx, sy] = extent(seedCoords);
const freshRnd = makeRandom(99);
const fresh = Array.from({ length: 300 }, () => Array.from({ length: dim }, () => freshRnd()));
const placed = fresh.map((v) => placeAmongAnchors(v, anchors));
const [fx, fy] = extent(placed);
console.log(`  интерполяция k=4: разброс относительно якорей ${Math.min(fx / sx, fy / sy).toFixed(2)} (приближение)`);
const placeK = 4;

let version = 1;
if (existsSync(outPath)) {
  try {
    version = (JSON.parse(readFileSync(outPath, "utf8")).version ?? 0) + 1;
  } catch {
    version = 1;
  }
}

const doc = {
  schema: "game-atlas/projection-3",
  version,
  modelVersion: MODEL_VERSION,
  algorithm: { method: "tsne-joint", ...params, anchors: ANCHORS, anchorSeed: ANCHOR_SEED, placeK },
  generatedAt: new Date().toISOString().slice(0, 10),
  ids: games.map((g) => g.id),
  coords,
  seeds: { vectors: seedVectorsRounded, coords: seedCoords },
};
const json = JSON.stringify(doc) + "\n";
writeFileSync(outPath, json, "utf8");
console.log(`Зафиксирована проекция v${version}: data/projection.json (${coords.length} игр + ${ANCHORS} якорей, ${(json.length / 1024).toFixed(0)} КБ)`);
console.log(`  контур (оболочка якорей): ${convexHull(anchors.coords).length} вершин`);
