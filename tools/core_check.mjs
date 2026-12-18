/**
 * Прогон вычислительного ядра на демонстрационном датасете.
 *
 * Запуск: node _scratch/core_check.mjs
 *
 * Проверяет то, что нельзя увидеть по синтаксису: корректность проекции,
 * качество соседства, работу кластеризации и генерацию гипотез.
 */

import { readFileSync } from "node:fs";

import { FEATURES, toVector } from "../src/core/features.js";
import { pairwiseDistances, knnIndices, trustworthiness } from "../src/core/metrics.js";
import { projectTo2D } from "../src/core/projection.js";
import { buildWardTree, sliceAtHeight, heightForClusterCount } from "../src/core/clustering.js";
import { knnDensity, novelty } from "../src/core/density.js";
import { mutate, combine, findUnusualCombinations, detectTensions } from "../src/core/hypotheses.js";
import { makeRandom } from "../src/core/metrics.js";

const raw = JSON.parse(readFileSync(new URL("../data/games.json", import.meta.url), "utf8"));

const games = raw.games;
const vectors = games.map((g) => toVector(g.features));
const n = vectors.length;
console.log(`Датасет: ${n} систем, ${vectors[0].length} характеристик\n`);

// ---- Метрики расстояний ----
const dist = pairwiseDistances(vectors);
console.log(`Матрица расстояний: ${dist.n}x${dist.n}`);

const neighbors = knnIndices(dist, n, 6);
console.log("\nБлижайшие соседи (в 22-мерном пространстве):");
for (const id of ["dota-2", "chess", "factorio", "tetris", "minecraft"]) {
  const i = games.findIndex((g) => g.id === id);
  if (i < 0) continue;
  const near = neighbors[i]
    .slice(0, 4)
    .map((j) => `${games[j].title} (${Math.sqrt(dist.values[i * n + j]).toFixed(2)})`)
    .join(", ");
  console.log(`  ${games[i].title} → ${near}`);
}

// ---- Проекция ----
console.log("\nПроекция t-SNE...");
const t0 = Date.now();
const projection = projectTo2D(vectors, { perplexity: 20, nIter: 600, seed: 42 });
console.log(`  заняло ${Date.now() - t0} мс`);

const projDist = pairwiseDistances(projection.coords);
const t5 = trustworthiness(dist, projDist, 5);
const t10 = trustworthiness(dist, projDist, 10);
console.log(`  Trustworthiness: k=5 → ${t5.toFixed(4)}, k=10 → ${t10.toFixed(4)}`);

// Sanity-пары: игры, которые по правилам обязаны быть рядом.
const PAIRS = [
  ["dota-2", "league-of-legends", 4],
  ["dark-souls", "sekiro", 5],
  ["chess", "go", 8],
  ["starcraft-2", "age-of-empires-2", 5],
  ["hearthstone", "mtg", 5],
  ["civ6", "eu4", 6],
  ["botw", "minecraft", 8],
  ["animal-crossing", "stardew-valley", 5],
  ["factorio", "rimworld", 8],
  ["mafia", "among-us", 7],
  ["tetris", "celeste", 12],
  ["portal-2", "the-witness", 10],
];

console.log("\nSanity-пары (ранг в проекции):");
let ok = 0;
for (const [a, b, limit] of PAIRS) {
  const ia = games.findIndex((g) => g.id === a);
  const ib = games.findIndex((g) => g.id === b);
  if (ia < 0 || ib < 0) continue;
  const order = Array.from({ length: n }, (_, j) => j).sort(
    (x, y) => projDist.values[ia * n + x] - projDist.values[ia * n + y],
  );
  const rank = order.indexOf(ib) + 1;
  const good = rank <= limit;
  ok += good ? 1 : 0;
  console.log(`  ${good ? "OK " : "BAD"} ${games[ia].title} ↔ ${games[ib].title}: ранг ${rank} (норма ≤${limit})`);
}
console.log(`  Итог: ${ok}/${PAIRS.length}`);

// ---- PCA как базовая линия ----
const pcaDist = pairwiseDistances(projection.pca.coords);
console.log(`\nPCA Trustworthiness: k=5 → ${trustworthiness(dist, pcaDist, 5).toFixed(4)}`);
console.log(`  Объяснённая дисперсия (2 комп.): ${projection.pca.explained.slice(0, 2).map((v) => v.toFixed(3)).join(", ")}`);

// ---- Кластеризация ----
console.log("\nИерархическая кластеризация (Ward в 22-мерном пространстве):");
const tree = buildWardTree(vectors);
console.log(`  Узлов дерева: ${tree.nodes.length}, корень содержит ${tree.nodes.length ? "всё" : "—"}`);

for (const target of [8, 5, 3]) {
  const height = heightForClusterCount(tree, target);
  const clusters = sliceAtHeight(tree, height).filter((c) => c.members.length > 0);
  console.log(`  ~${target} кластеров → получено ${clusters.length}`);
}

const height = heightForClusterCount(tree, 5);
const clusters = sliceAtHeight(tree, height).filter((c) => c.members.length > 1);
console.log("\nСостав кластеров уровня 5:");
for (const cluster of clusters) {
  const titles = cluster.members.slice(0, 6).map((i) => games[i].title).join(", ");
  const extra = cluster.members.length > 6 ? ` +${cluster.members.length - 6}` : "";
  console.log(`  [${cluster.members.length}] ${titles}${extra}`);
}

// ---- Плотность ----
const density = knnDensity(vectors, 5);
const sorted = [...density].sort((a, b) => a - b);
console.log(`\nПлотность (k=5): медиана ${sorted[Math.floor(n / 2)].toFixed(3)}, max ${sorted[n - 1].toFixed(3)}`);

const densest = games[density.indexOf(sorted[n - 1])];
const sparsest = games[sorted[0] === 0 ? density.indexOf(0) : density.indexOf(sorted[0])];
console.log(`  Плотно: ${densest.title}`);
console.log(`  Редко: ${sparsest.title}`);

// ---- Генерация гипотез ----
console.log("\nГенерация гипотез:");
const random = makeRandom(123);

const baseIndex = games.findIndex((g) => g.id === "factorio");
const mutated = mutate(vectors[baseIndex], 0.5, random);
console.log(`  Мутация ${games[baseIndex].title} (сила 0.5): изменено ${mutated.changed.length} характеристик`);
console.log(`    Новизна: ${novelty(mutated.vector, vectors).nearestDistance.toFixed(3)}`);

const combo = combine([vectors[baseIndex], vectors[games.findIndex((g) => g.id === "dnd")]], 0.4, random);
console.log(`  Комбинация Factorio + D&D: изменено ${combo.changed.length} характеристик`);

const unusual = findUnusualCombinations(vectors, { count: 5, random: makeRandom(9) });
console.log(`  Необычные сочетания: найдено ${unusual.length}`);
for (const candidate of unusual.slice(0, 3)) {
  console.log(`    от ${games[candidate.origin].title}: дистанция ${candidate.nearestDistance.toFixed(3)}`);
}

const tensions = detectTensions(combo.vector, vectors);
console.log(`  Противоречий в комбинации: ${tensions.length}`);

console.log("\nВсе проверки выполнены.");