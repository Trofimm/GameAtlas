/**
 * Перезафиксация golden-эталонов домена games от текущего состояния данных.
 *
 * Вызывается workflow'ами после легитимной пересборки (новые игры, ротация
 * идей): эталоны следуют за main, чтобы golden-сверка в CI не блокировала
 * автомерж. При рефакторинге эталоны НЕ обновляются — расхождение пересборки
 * с эталоном означает непреднамеренный дрейф алгоритмов.
 *
 * Запуск: node domains/games/tests/golden_snapshot.mjs (после build_data).
 */
import { readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { toVector } from "../../../src/core/features.js";
import { pairwiseDistances, knnIndices } from "../../../core/math/metrics.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const goldenDir = join(root, "domains", "games", "tests", "golden");

const pairs = [
  ["data/games.json", "games.json"],
  ["data/projection.json", "projection.json"],
  ["api/prompt.txt", "prompt.txt"],
  ["api/schema.json", "schema.json"],
  ["api/ideas.json", "ideas.json"],
];
for (const [current, golden] of pairs) {
  copyFileSync(join(root, current), join(goldenDir, golden));
}

// Контрольные соседи: список контрольных id и k берутся из текущего эталона,
// расстояния пересчитываются по текущему агрегату.
const prev = JSON.parse(readFileSync(join(goldenDir, "neighbors.json"), "utf8"));
const raw = JSON.parse(readFileSync(join(root, "data", "games.json"), "utf8"));
const games = raw.games;
const vectors = games.map((g) => toVector(g.features));
const indexOf = new Map(games.map((g, i) => [g.id, i]));
const dist = pairwiseDistances(vectors);
const knn = knnIndices(dist, games.length, prev.count);

const neighbors = {};
for (const id of prev.control) {
  const i = indexOf.get(id);
  if (i == null) throw new Error(`Контрольный id ${id} отсутствует в data/games.json`);
  neighbors[id] = knn[i].map((j) => ({
    id: games[j].id,
    title: games[j].title,
    distance: Math.sqrt(dist.values[i * games.length + j]),
  }));
}
writeFileSync(
  join(goldenDir, "neighbors.json"),
  JSON.stringify({ ...prev, neighbors }, null, 2) + "\n",
  "utf8",
);

console.log("Golden: эталоны перезафиксированы от текущих данных.");
