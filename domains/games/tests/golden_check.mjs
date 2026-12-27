/**
 * Golden-проверка домена games: текущие артефакты побайтово совпадают
 * с эталонами domains/games/tests/golden/, контрольные соседи — с эталонным
 * kNN. Ловит непреднамеренный дрейф алгоритмов при рефакторинге.
 *
 * Запуск: node domains/games/tests/golden_check.mjs (после build_data).
 * Если данные main изменились легитимно (новые игры, ротация идей),
 * эталоны перезафиксируются от текущего main — не подгоняются под ветку.
 */
import { readFileSync } from "node:fs";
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

let problems = 0;
for (const [current, golden] of pairs) {
  const a = readFileSync(join(root, current));
  const b = readFileSync(join(goldenDir, golden));
  if (!a.equals(b)) {
    console.log(`РАСХОЖДЕНИЕ: ${current} ≠ golden/${golden}`);
    problems += 1;
  }
}

// Контрольные соседи: kNN по исходным векторам (евклидово расстояние).
const goldenNeighbors = JSON.parse(readFileSync(join(goldenDir, "neighbors.json"), "utf8"));
const raw = JSON.parse(readFileSync(join(root, "data", "games.json"), "utf8"));
const games = raw.games;
const vectors = games.map((g) => toVector(g.features));
const indexOf = new Map(games.map((g, i) => [g.id, i]));
const dist = pairwiseDistances(vectors);
const knn = knnIndices(dist, games.length, goldenNeighbors.count);

for (const id of goldenNeighbors.control) {
  const i = indexOf.get(id);
  if (i == null) {
    console.log(`РАСХОЖДЕНИЕ: контрольный id ${id} отсутствует в data/games.json`);
    problems += 1;
    continue;
  }
  const expected = goldenNeighbors.neighbors[id];
  for (const [rank, j] of knn[i].entries()) {
    const want = expected[rank];
    const d = Math.sqrt(dist.values[i * games.length + j]);
    if (games[j].id !== want.id || Math.abs(d - want.distance) > 1e-12) {
      console.log(`РАСХОЖДЕНИЕ: соседи ${id}[${rank}] — ${games[j].id} (${d}), ожидалось ${want.id} (${want.distance})`);
      problems += 1;
    }
  }
}

console.log(problems === 0 ? "Golden: артефакты и контрольные соседи совпадают с эталонами." : `Golden: расхождений ${problems}`);
process.exit(problems === 0 ? 0 : 1);
