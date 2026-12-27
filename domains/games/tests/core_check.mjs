/**
 * Прогон вычислительного ядра на демонстрационном датасете.
 *
 * Запуск: node tools/core_check.mjs (обёртка) или node domains/games/tests/core_check.mjs
 *
 * Проверяет то, что нельзя увидеть по синтаксису: корректность проекции,
 * качество соседства, работу кластеризации и генерацию гипотез.
 */

import { readFileSync } from "node:fs";

import { FEATURES, toVector } from "../../../src/core/features.js";
import { pairwiseDistances, knnIndices, trustworthiness } from "../../../core/math/metrics.js";
import { projectTo2D, resolveProjection } from "../../../core/math/projection.js";
import { buildWardTree, sliceAtHeight, heightForClusterCount } from "../../../core/math/clustering.js";
import { knnDensity, novelty } from "../../../core/math/density.js";
import { mutate, combine, findUnusualCombinations, detectTensions } from "../../../core/hypotheses.js";
import { makeRandom } from "../../../core/math/metrics.js";

const raw = JSON.parse(readFileSync(new URL("../../../data/games.json", import.meta.url), "utf8"));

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
// Рабочая карта сайта — совместный t-SNE игр и посева (фиксируется офлайн);
// здесь проверяется t-SNE по играм как база качества соседства.
console.log("\nПроекция t-SNE (база совместной карты)...");
const t0 = Date.now();
const projection = projectTo2D(vectors, { perplexity: 20, nIter: 600, seed: 42 });
console.log(`  заняло ${Date.now() - t0} мс`);

const projDist = pairwiseDistances(projection.coords);
const t5 = trustworthiness(dist, projDist, 5);
const t10 = trustworthiness(dist, projDist, 10);
console.log(`  Trustworthiness: k=5 → ${t5.toFixed(4)}, k=10 → ${t10.toFixed(4)}`);

// Sanity-пары: похожие по правилам игры. t-SNE сохраняет локальное
// соседство, поэтому ранги ожидаются малыми; отчёт информационный.
const PAIRS = [
  ["dota-2", "league-of-legends"],
  ["dark-souls", "sekiro"],
  ["chess", "go"],
  ["starcraft-2", "age-of-empires-2"],
  ["hearthstone", "mtg"],
  ["civ6", "eu4"],
  ["botw", "minecraft"],
  ["animal-crossing", "stardew-valley"],
  ["factorio", "rimworld"],
  ["mafia", "among-us"],
  ["tetris", "celeste"],
  ["portal-2", "the-witness"],
];

console.log("\nSanity-пары (ранг в проекции, информационно):");
for (const [a, b] of PAIRS) {
  const ia = games.findIndex((g) => g.id === a);
  const ib = games.findIndex((g) => g.id === b);
  if (ia < 0 || ib < 0) continue;
  const order = Array.from({ length: n }, (_, j) => j).sort(
    (x, y) => projDist.values[ia * n + x] - projDist.values[ia * n + y],
  );
  const rank = order.indexOf(ib) + 1;
  console.log(`  ${games[ia].title} ↔ ${games[ib].title}: ранг ${rank}`);
}
console.log(`  Объяснённая дисперсия PCA-базовой линии (2 комп.): ${projection.pca.explained.slice(0, 2).map((v) => v.toFixed(3)).join(", ")}`);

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

const combo = combine([vectors[baseIndex], vectors[games.findIndex((g) => g.id === "dnd")]], random);
console.log(`  Комбинация Factorio + D&D: изменено ${combo.changed.length} характеристик`);

const unusual = findUnusualCombinations(vectors, { count: 5, random: makeRandom(9) });
console.log(`  Необычные сочетания: найдено ${unusual.length}`);
for (const candidate of unusual.slice(0, 3)) {
  console.log(`    от ${games[candidate.origin].title}: дистанция ${candidate.nearestDistance.toFixed(3)}`);
}

const tensions = detectTensions(combo.vector, vectors, null, FEATURES);
console.log(`  Противоречий в комбинации: ${tensions.length}`);

// ---- Разрешение проекции (resolveProjection) ----
// Три ветки: фиксация файла, пополнение интерполяцией, пересчёт при удалении.
console.log("\nРазрешение проекции (resolveProjection):");
const savedProjection = JSON.parse(readFileSync(new URL("../../../data/projection.json", import.meta.url), "utf8"));
const savedById = new Map(savedProjection.ids.map((id, i) => [id, savedProjection.coords[i]]));

// Несоответствие печатаем и копим признак ошибки: отчёт должен дочитаться до конца.
let failed = false;
const check = (ok, message) => {
  if (!ok) {
    console.error(`  ОШИБКА: ${message}`);
    failed = true;
  }
  return ok;
};
const sameCoord = (a, b) => Array.isArray(a) && Array.isArray(b) && a[0] === b[0] && a[1] === b[1];

// 1. Зафиксированная проекция: все игры есть в файле → координаты из файла.
const frozen = resolveProjection(games, vectors, savedProjection);
const frozenCoords = games.every((g, i) => sameCoord(frozen.coords[i], savedById.get(g.id)));
check(frozenCoords, "координаты зафиксированной проекции не совпадают с файлом");
check(frozen.info.frozen === true, `ожидалось frozen: true, получено ${frozen.info.frozen}`);
check(frozen.info.extended === 0, `ожидалось extended: 0, получено ${frozen.info.extended}`);
check(frozen.info.version === savedProjection.version, `version ${frozen.info.version} ≠ ${savedProjection.version}`);
const expectK = savedProjection.algorithm?.placeK ?? 4;
check(frozen.anchors.k === expectK, `anchors.k ${frozen.anchors.k} ≠ ${expectK}`);
const expectAnchors = vectors.length + savedProjection.seeds.vectors.length;
check(frozen.anchors.vectors.length === expectAnchors, `якорей ${frozen.anchors.vectors.length}, ожидалось ${expectAnchors}`);
console.log(
  `  зафиксированная проекция: координаты из файла: ${frozenCoords} | frozen: ${frozen.info.frozen} | extended: ${frozen.info.extended}`,
);

// 2. Расширение базы: 5 последних игр отсутствуют в файле → интерполяция по якорям.
const subset = {
  ...savedProjection,
  ids: savedProjection.ids.slice(0, -5),
  coords: savedProjection.coords.slice(0, -5),
};
const extended = resolveProjection(games, vectors, subset);
const kept = games.length - 5;
const keptCoords = extended.coords.slice(0, kept).every((c, i) => sameCoord(c, savedProjection.coords[i]));
const newCoords = extended.coords.slice(kept);
const newCoordsValid =
  newCoords.length === 5 && newCoords.every((c) => c.length === 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]));
check(keptCoords, "координаты известных игр изменились при расширении");
check(newCoordsValid, "координаты новых игр некорректны");
check(extended.info.frozen === true, `при расширении ожидалось frozen: true, получено ${extended.info.frozen}`);
check(extended.info.extended === 5, `при расширении ожидалось extended: 5, получено ${extended.info.extended}`);
console.log(`  расширение базы: новых игр 5, frozen: ${extended.info.frozen}, extended: ${extended.info.extended}`);

// 3. Удаление: в файле есть id, которого нет в games → полный пересчёт.
const withRemoved = {
  ...savedProjection,
  ids: [...savedProjection.ids, "nonexistent-game-xyz"],
  coords: [...savedProjection.coords, [0, 0]],
};
const rebuilt = resolveProjection(games, vectors, withRemoved);
check(rebuilt.info.frozen === false, `при удалении ожидалось frozen: false, получено ${rebuilt.info.frozen}`);
check(rebuilt.info.version === null, `при удалении ожидалось version: null, получено ${rebuilt.info.version}`);
check(rebuilt.info.extended === 0, `при удалении ожидалось extended: 0, получено ${rebuilt.info.extended}`);
check(
  rebuilt.anchors.vectors.length === vectors.length + 1000,
  `якорей ${rebuilt.anchors.vectors.length}, ожидалось ${vectors.length + 1000}`,
);
check(rebuilt.coords.length === games.length, `координат ${rebuilt.coords.length}, ожидалось ${games.length}`);
console.log(`  удаление игр → пересчёт: frozen: ${rebuilt.info.frozen} | якорей: ${rebuilt.anchors.vectors.length}`);

if (failed) process.exitCode = 1;

console.log("\nВсе проверки выполнены.");