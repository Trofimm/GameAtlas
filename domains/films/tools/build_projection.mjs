/**
 * Явная пересборка и ФИКСАЦИЯ проекции карты домена films (версионирование).
 *
 * Карта не должна прыгать при каждом пополнении базы: сайт использует
 * зафиксированные координаты фильмов и посевных якорей из
 * data/films/projection.json (одна совместная t-SNE-карта), а новые точки
 * размещает интерполяцией по якорям. Этот скрипт запускается вручную, когда
 * накопилось много новых фильмов и пора осознанно перестроить карту.
 * Совместный t-SNE дорог (минуты), поэтому в браузере не пересчитывается.
 *
 * Отличия от игрового build_projection: векторы берутся из агрегата
 * data/films/items.json (массив features в порядке featureOrder), а не из
 * src/core/features.js — домен не имеет собственного features-модуля.
 *
 * Запуск: node domains/films/tools/build_projection.mjs
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { projectTo2D, placeAmongAnchors, convexHull } from "../../../core/math/projection.js";
import { pairwiseDistances, trustworthiness, makeRandom } from "../../../core/math/metrics.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const outPath = join(root, "data", "films", "projection.json");

const data = JSON.parse(readFileSync(join(root, "data", "films", "items.json"), "utf8"));
const items = data.items;
const featureOrder = data.featureOrder;
const vectors = items.map((it) => featureOrder.map((_, i) => it.features[i]));
const n = vectors.length;
const dim = vectors[0].length;
if (!n) throw new Error("Пустой датасет: нечего proyectировать");

// Посевные якоря: детерминированный равномерный посев куба [0,1]^dim.
const ANCHORS = 2000;
const ANCHOR_SEED = 11;
const rnd = makeRandom(ANCHOR_SEED);
const seedVectors = Array.from({ length: ANCHORS }, () => Array.from({ length: dim }, () => rnd()));

const params = { perplexity: 30, nIter: 900, seed: 42 };
console.log(`Совместный t-SNE: ${n} фильмов + ${ANCHORS} посевных якорей (${dim}-мерное пространство)...`);
const t0 = Date.now();
const projection = projectTo2D([...vectors, ...seedVectors], params);
console.log(`  заняло ${Date.now() - t0} мс`);

// Нормировка в квадрат [-0.92, 0.92] под стартовый зум — общая для фильмов и якорей.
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

// Качество соседства фильмов в совместной карте. Датасет мал (10): k=5 — это
// половина выборки, метрика шумная; гейт ставим по k=3 (30% выборки), k=5 —
// для отчёта. (В играх 400 точек и гейт по k=5 ≥ 0.97.)
const dist = pairwiseDistances(vectors);
const pd = pairwiseDistances(coords);
const t3 = trustworthiness(dist, pd, 3);
const t5 = trustworthiness(dist, pd, 5);
console.log(`  trustworthiness фильмов: k=3 → ${t3.toFixed(4)}, k=5 → ${t5.toFixed(4)}`);
if (!(t3 >= 0.9)) throw new Error(`Соседство фильмов в совместной карте просело: T3=${t3}`);

// Интерполяция новых случайных точек — приближение: у равномерного посева
// нет многообразия, усреднение соседей сжимает облако к середине. Меряем
// величину сжатия для отчёта; контур на сайте строится по показанным
// точкам (фильмы + посев), поэтому всегда совпадает с облаком.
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
  schema: "projection-1",
  version,
  modelVersion: data.modelVersion,
  algorithm: { method: "tsne-joint", ...params, anchors: ANCHORS, anchorSeed: ANCHOR_SEED, placeK },
  generatedAt: new Date().toISOString().slice(0, 10),
  ids: items.map((it) => it.id),
  coords,
  seeds: { vectors: seedVectorsRounded, coords: seedCoords },
};
const json = JSON.stringify(doc) + "\n";
writeFileSync(outPath, json, "utf8");
console.log(`Зафиксирована проекция v${version}: data/films/projection.json (${coords.length} фильмов + ${ANCHORS} якорей, ${(json.length / 1024).toFixed(0)} КБ)`);
console.log(`  контур (оболочка якорей): ${convexHull(anchors.coords).length} вершин`);