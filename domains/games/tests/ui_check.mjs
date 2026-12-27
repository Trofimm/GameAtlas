/**
 * Проверка связки state + map + гипотез на реальных данных.
 * Имитирует то, что делает браузер, но без canvas.
 */
import { readFileSync } from "node:fs";
import { buildModel, createState, visibleIndices, neighborsOf, groupCenters } from "../../../core/ui/state.js";
import { computeMarkers, pointRadius, sizeOf, drawLabels, groupLabelRects, pickLabel, makeTransform } from "../../../core/ui/map.js";
import { placeAmongAnchors, convexHull, seedSpace } from "../../../core/math/projection.js";
import { sobolPoints } from "../../../core/math/sobol.js";
import { makeRandom } from "../../../core/math/metrics.js";
import { mutate, combine, findUnusualCombinations, describeHypothesis, detectTensions, buildTensionModel, tensionScore } from "../../../core/hypotheses.js";
import { buildDesignPrompt, buildDesignPromptTemplate } from "../promptTexts.js";
import { decodeSpec } from "../../../core/lexicon.js";
import { matchesSearch, searchItems } from "../../../core/ui/search.js";
import { nsKey, read, write } from "../../../core/storage.js";
import { MECHANICS } from "../mechanics.js";
import { FEATURES } from "../../../src/core/features.js";
import RUBRIC from "../rubric.json" with { type: "json" };

/** Точка внутри выпуклого многоугольника (вершины по порядку обхода). */
function pointInConvex(poly, [x, y]) {
  let sign = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const [ax, ay] = poly[i];
    const [bx, by] = poly[(i + 1) % poly.length];
    const cr = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (Math.abs(cr) < 1e-12) continue;
    const s = Math.sign(cr);
    if (sign && s !== sign) return false;
    sign = s;
  }
  return true;
}

const raw = JSON.parse(readFileSync(new URL("../../../data/games.json", import.meta.url), "utf8"));

console.log("Построение модели (совместная t-SNE-карта + дерево Уорда)...");
const t0 = Date.now();
const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
const model = buildModel(raw.games, null, manifest, { field: "mechanics", dictionary: MECHANICS }, RUBRIC);
console.log(`  заняло ${Date.now() - t0} мс`);
console.log(`  игр: ${model.items.length}, жанров: ${model.facets.genres.length}, узлов дерева: ${model.tree.nodes.length}`);

const state = createState(model, { manifest, texts: JSON.parse(readFileSync(new URL("../texts.json", import.meta.url), "utf8")), rubric: RUBRIC });

// Видимость по фильтрам.
console.log("\nФильтры:");
console.log("  всё видимое:", visibleIndices(state).length);

state.yearFrom = 2010;
state.yearTo = 2100;
console.log("  с 2010 года:", visibleIndices(state).length);

state.yearFrom = model.yearRange[0];
state.yearTo = model.yearRange[1];
state.filters.genres.add("puzzle");
console.log("  жанр puzzle:", visibleIndices(state).length);
state.filters.genres.clear();

// Автожанры — производный атрибут профиля: есть у каждой игры агрегата.
const noAuto = model.items.filter(
  (g) => !Array.isArray(g.autoGenres) || !Array.isArray(g.autoWeights) || !Number.isFinite(g.autoDistance),
);
if (noAuto.length) throw new Error(`Игры без автожанров: ${noAuto.map((g) => g.id).join(", ")}`);
console.log("  автожанры у всех игр агрегата: OK");

// Фильтр по автожанру: совпадение по любому показанному ярлыку (.some()).
state.filters.autoGenres.add("shooter");
const autoShooter = visibleIndices(state).length;
const expectShooter = model.items.filter((g) => g.autoGenres.includes("shooter")).length;
if (autoShooter !== expectShooter) throw new Error(`Фильтр автожанра shooter: ${autoShooter} ≠ ${expectShooter}`);
console.log("  автожанр shooter:", autoShooter);
state.filters.autoGenres.clear();

// Слияние точек в маркеры на разных масштабах (окно 1200×800).
console.log("\nАдаптивное слияние по масштабу:");
for (const scale of [0.5, 1, 2, 4, 8]) {
  state.view.scale = scale;
  const { markers, points } = computeMarkers(state, 1200, 800);
  const covered = markers.reduce((acc, m) => acc + m.members.length, 0) + points.length;
  const top = markers.slice().sort((a, b) => b.hours - a.hours)[0];
  console.log(
    `  масштаб ${scale}× → маркеров ${markers.length}, точек ${points.length}, покрытие ${covered}/${model.items.length}` +
      (top ? `, крупнейшая группа: ${top.members.length} систем / ${top.hours} ч` : ""),
  );
  if (covered !== model.items.length) throw new Error(`Нарушено покрытие видимых игр на масштабе ${scale}`);
}
state.view.scale = 1;

// Подписи игр не должны перекрывать друг друга (жалоба: Warcraft I/II
// в одной точке, вторая плашка накрывала первую).
console.log("\nПодписи игр без пересечений:");
for (const scale of [2, 4, 8]) {
  state.view.scale = scale;
  const { points } = computeMarkers(state, 1200, 800);
  const rects = [];
  const stubCtx = {
    font: "",
    textAlign: "",
    textBaseline: "",
    fillStyle: "",
    measureText: (s) => ({ width: s.length * 6.2 }),
    fillRect: (x, y, w, h) => rects.push({ x0: x, y0: y, x1: x + w, y1: y + h }),
    fillText: () => {},
  };
  const hits = drawLabels(stubCtx, state, makeTransform(state, 1200, 800), points, null, []);
  let overlaps = 0;
  for (let i = 0; i < rects.length; i += 1) {
    for (let j = i + 1; j < rects.length; j += 1) {
      const a = rects[i];
      const b = rects[j];
      if (a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0) overlaps += 1;
    }
  }
  console.log(`  масштаб ${scale}×: плашек ${rects.length}, пересечений ${overlaps}`);
  if (overlaps) throw new Error(`Подписи игр пересекаются на масштабе ${scale}`);
  // Клик по центру плашки выделяет именно её игру.
  for (const h of hits) {
    const picked = pickLabel((h.x0 + h.x1) / 2, (h.y0 + h.y1) / 2);
    if (!picked || picked.type !== "item" || picked.index !== h.index) {
      throw new Error(`Клик по плашке не выделяет свою игру на масштабе ${scale}`);
    }
  }
}
state.view.scale = 1;

// Регрессия: фильтр «wa» — совпадающие Warcraft I/II подписываются оба,
// в том числе когда ориентир группы («rts») стоит над точкой и закрывает
// сторону «выше». Раньше плашка Warcraft I пропускалась (виден только II).
{
  const w1 = model.items.findIndex((g) => g.id === "warcraft-1");
  const w2 = model.items.findIndex((g) => g.id === "warcraft-2");
  if (w1 < 0 || w2 < 0) throw new Error("Warcraft I/II не найдены в агрегате");
  state.search = "wa";
  state.layers.clusters = false;
  state.layers.groupLabels = true;
  state.view.scale = 2;
  const t = makeTransform(state, 1200, 800);
  const { points } = computeMarkers(state, 1200, 800);
  const rects = [];
  const stubCtx = {
    font: "", textAlign: "", textBaseline: "", fillStyle: "",
    measureText: (s) => ({ width: s.length * 6.2 }),
    fillRect: (x, y, w, h) => rects.push({ x0: x, y0: y, x1: x + w, y1: y + h }),
    fillText: () => {},
  };
  const groupRects = groupLabelRects(stubCtx, state, t);
  if (!groupRects.some((g) => g.group === "rts")) throw new Error("Ориентир rts должен быть в кадре");
  const hits = drawLabels(stubCtx, state, t, points, null, groupRects);
  const labeledIds = new Set(hits.map((h) => h.index));
  if (!labeledIds.has(w1) || !labeledIds.has(w2)) {
    throw new Error("Фильтр «wa»: плашки совпадающих Warcraft I/II должны рисоваться обе");
  }
  for (let i = 0; i < rects.length; i += 1)
    for (let j = i + 1; j < rects.length; j += 1) {
      const a = rects[i], b = rects[j];
      if (a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0) {
        throw new Error("Фильтр «wa»: плашки пересекаются");
      }
    }
  state.search = "";
  state.layers.clusters = true;
  state.view.scale = 1;
  console.log("\nФильтр «wa»: обе плашки совпадающих Warcraft I/II на месте, пересечений нет: OK");
}

// Размер точек по часам (лог-шкала от диапазона датасета).
console.log("\nРазмер точек по активности:");
console.log(`  диапазон часов: ${model.hoursExtent[0]} .. ${model.hoursExtent[1]}`);
for (const id of ["minecraft", "chess", "counter-strike-2", "outer-wilds", "journey"]) {
  const game = model.items.find((g) => g.id === id);
  console.log(`  ${game.title}: ${sizeOf(game, state)} ч → радиус ${pointRadius(sizeOf(game, state), model.hoursExtent).toFixed(1)} px`);
}

// Соседи.
console.log("\nСоседи Dota 2 (22-мерное пространство):");
const dotaIndex = model.items.findIndex((g) => g.id === "dota-2");
for (const n of neighborsOf(state, dotaIndex, 4)) {
  console.log(`  ${n.item.title} — ${n.distance.toFixed(3)}`);
}

// Ориентиры автожанров: группировка по top-1 ярлыку, подпись на реальной игре.
const centers = groupCenters(state);
const topCounts = new Map();
for (const g of model.items) {
  const top = g.autoGenres[0];
  if (top) topCounts.set(top, (topCounts.get(top) ?? 0) + 1);
}
const expectedCovered = [...topCounts.values()].filter((c) => c >= 2).reduce((acc, c) => acc + c, 0);
const covered = centers.reduce((acc, c) => acc + c.count, 0);
if (covered !== expectedCovered) throw new Error(`Ориентиры автожанров: покрытие ${covered} ≠ ${expectedCovered}`);
const genresDoc = JSON.parse(readFileSync(new URL("../genres.json", import.meta.url), "utf8"));
for (const c of centers) {
  if (!genresDoc.genres[c.group]) throw new Error(`Ориентир ${c.group}: не прототип жанра`);
}
console.log(`\nОриентиров автожанров (top-1): ${centers.length}, покрытие ${covered}`);
console.log("  крупнейшие:", centers.sort((a, b) => b.count - a.count).slice(0, 5).map((c) => `${c.group}(${c.count})`).join(", "));

// Размещение гипотез на фиксированной совместной карте интерполяцией по якорям.
console.log("\nРазмещение гипотез на фиксированной карте:");
const factorioIndex = model.items.findIndex((g) => g.id === "factorio");
const mutatedForPlace = mutate(model.vectors[factorioIndex], 0.3, makeRandom(5));
const placed = placeAmongAnchors(mutatedForPlace.vector, model.anchors);
const originCoords = model.coords[factorioIndex];
const drift = Math.hypot(placed[0] - originCoords[0], placed[1] - originCoords[1]);
console.log(`  мутация Factorio (сила 0.3): смещение от исходной точки ${drift.toFixed(3)}`);
// Интерполяция обязана воспроизводить якорь в его собственной точке.
const selfPlace = placeAmongAnchors(model.vectors[factorioIndex], model.anchors);
const exact = selfPlace[0] === originCoords[0] && selfPlace[1] === originCoords[1];
console.log("  интерполяция воспроизводит якорь в его точке:", exact);
if (!exact) throw new Error("Интерполяция не воспроизводит координаты якоря");
// Взвешенное среднее якорей → точка внутри оболочки якорей (контура карты).
const outline = convexHull(model.anchors.coords);
const inBounds = pointInConvex(outline, placed);
console.log("  точка внутри контура карты:", inBounds);
if (!inBounds) throw new Error("Гипотеза вне контура карты");
const samePlace = placeAmongAnchors(mutatedForPlace.vector, model.anchors);
console.log("  детерминированность размещения:", placed[0] === samePlace[0] && placed[1] === samePlace[1]);

// Гипотезы.
console.log("\nГенерация гипотез:");
const random = makeRandom(777);
const baseIndex = model.items.findIndex((g) => g.id === "factorio");

const mutated = mutate(model.vectors[baseIndex], 0.6, random);
const noveltyInfo = describeHypothesis(mutated.vector, model.items, model.vectors, [baseIndex]);
console.log(`  Мутация Factorio: изменено ${mutated.changed.length} осей, до ближайшей ${noveltyInfo.nearestDistance.toFixed(3)}`);
console.log(`  Ближайшая система: ${noveltyInfo.nearestItem}`);
console.log(`  Задействовано осей: ${noveltyInfo.activeAxes}/22`);

const tensions = detectTensions(mutated.vector, model.vectors, null, FEATURES);
console.log(`  Противоречий: ${tensions.length}`);
for (const t of tensions.slice(0, 2)) {
  console.log(`    ${t.a} × ${t.b} — ${(t.tension * 100).toFixed(0)}%`);
}

const unusual = findUnusualCombinations(model.vectors, { count: 5, random: makeRandom(31) });
console.log(`  Необычные сочетания: ${unusual.length}`);
for (const c of unusual.slice(0, 3)) {
  console.log(`    от ${model.items[c.origin].title}: ${c.nearestDistance.toFixed(3)}`);
}

const combo = combine(
  [model.vectors[baseIndex], model.vectors[model.items.findIndex((g) => g.id === "chess")]],
  random,
);
console.log(`  Комбинация Factorio + Шахматы: изменено ${combo.changed.length} осей`);

// Проверка стабильности: тот же seed должен давать тот же результат.
console.log("\nДетерминизм:");
const model2 = buildModel(raw.games, null, manifest, { field: "mechanics", dictionary: MECHANICS }, RUBRIC);
const same = model2.coords.every(
  (c, i) => Math.abs(c[0] - model.coords[i][0]) < 1e-9 && Math.abs(c[1] - model.coords[i][1]) < 1e-9,
);
console.log("  повторное построение даёт ту же проекцию:", same);

// Зафиксированная проекция: координаты из файла, пополнение без пересчёта.
console.log("\nЗафиксированная проекция:");
const saved = JSON.parse(readFileSync(new URL("../../../data/projection.json", import.meta.url), "utf8"));
const frozenModel = buildModel(raw.games, saved, null, null, RUBRIC);
// Координаты из файла проверяются только для игр, есть в проекции;
// новые игры (база выросла) размещаются той же формулой и в файле отсутствуют.
const coordsFromFile = frozenModel.items.every((g, i) => {
  const j = saved.ids.indexOf(g.id);
  if (j < 0) return true;
  return frozenModel.coords[i][0] === saved.coords[j][0] && frozenModel.coords[i][1] === saved.coords[j][1];
});
const extendedCount = frozenModel.items.filter((g) => !saved.ids.includes(g.id)).length;
console.log("  координаты известных игр из файла:", coordsFromFile, "| frozen:", frozenModel.projection.frozen, "| новых интерполяцией:", extendedCount);
if (!coordsFromFile || !frozenModel.projection.frozen) throw new Error("Зафиксированная проекция не использована");
if (frozenModel.projection.extended !== extendedCount) throw new Error("Счётчик новых игр не совпадает");

// Единая карта: интерполяция по якорям воспроизводит координаты каждой игры.
const singleRule = frozenModel.items.every((g, i) => {
  const [x, y] = placeAmongAnchors(g.vector, frozenModel.anchors);
  return x === frozenModel.coords[i][0] && y === frozenModel.coords[i][1];
});
console.log("  единая карта: интерполяция воспроизводит все игры:", singleRule);
if (!singleRule) throw new Error("Интерполяция не воспроизводит координаты игр");
const anchorsOk =
  frozenModel.anchors.vectors.length === raw.games.length + saved.seeds.vectors.length &&
  frozenModel.anchors.coords.length === frozenModel.anchors.vectors.length;
console.log("  якоря карты: игры + посев из файла:", anchorsOk, `(${frozenModel.anchors.vectors.length})`);
if (!anchorsOk) throw new Error("Якоря карты не совпадают с файлом проекции");

const subset = { ...saved, ids: saved.ids.slice(0, 100), coords: saved.coords.slice(0, 100) };
const extModel = buildModel(raw.games, subset, null, null, RUBRIC);
console.log("  новые игры размещены без пересчёта:", extModel.projection.extended, "| frozen:", extModel.projection.frozen);
if (extModel.projection.extended !== raw.games.length - 100 || !extModel.projection.frozen) throw new Error("Пополнение без пересчёта не работает");

const removedModel = buildModel(raw.games.slice(0, 100), saved, null, null, RUBRIC);
console.log("  удаление игр вызывает пересчёт:", !removedModel.projection.frozen);
if (removedModel.projection.frozen) throw new Error("Удаление игр должно вызывать пересчёт");

// Посев пространства: быстрый проход бит-в-бит совпадает с эталоном
// (placeAmongAnchors + полный перебор игр + tensionScore), Соболь равномерен.
console.log("\nПосев пространства (Соболь + быстрый проход):");
const seedCount = 1500;
const seeded = seedSpace(frozenModel.vectors, frozenModel.anchors, seedCount, makeRandom(42));
const seedTensionModel = buildTensionModel(frozenModel.vectors);
let placeMismatch = 0;
let noveltyMismatch = 0;
let tensionMismatch = 0;
for (let i = 0; i < seedCount; i += 1) {
  const vector = Array.from(seeded.vectors.subarray(i * seeded.dim, (i + 1) * seeded.dim));
  const [rx, ry] = placeAmongAnchors(vector, frozenModel.anchors);
  if (Math.fround(rx) !== seeded.coords[i * 2] || Math.fround(ry) !== seeded.coords[i * 2 + 1]) placeMismatch += 1;

  let bestI = 0;
  let bestD2 = Infinity;
  for (let g = 0; g < frozenModel.vectors.length; g += 1) {
    let sum = 0;
    for (let d = 0; d < vector.length; d += 1) {
      const diff = vector[d] - frozenModel.vectors[g][d];
      sum += diff * diff;
    }
    if (sum < bestD2) {
      bestD2 = sum;
      bestI = g;
    }
  }
  if (bestI !== seeded.nearest[i] || Math.fround(Math.sqrt(bestD2)) !== seeded.nearestDist[i]) noveltyMismatch += 1;

  const tension = tensionScore(vector, seedTensionModel);
  if (Math.fround(tension.sum) !== seeded.tensionSum[i] || Math.min(255, tension.count) !== seeded.tensionCount[i]) {
    tensionMismatch += 1;
  }
}
console.log(`  ${seedCount} точек: расхождений с эталоном — размещение ${placeMismatch}, новизна ${noveltyMismatch}, противоречия ${tensionMismatch}`);
if (placeMismatch || noveltyMismatch || tensionMismatch) throw new Error("Быстрый посев расходится с эталоном");

const seededAgain = seedSpace(frozenModel.vectors, frozenModel.anchors, seedCount, makeRandom(42));
const seedDeterministic = seededAgain.coords.every((v, i) => v === seeded.coords[i]);
console.log("  один seed даёт один посев:", seedDeterministic);
if (!seedDeterministic) throw new Error("Посев не детерминирован при одном seed");

const sobolN = 10000;
const sobolA = sobolPoints(22, sobolN, makeRandom(7));
const sobolB = sobolPoints(22, sobolN, makeRandom(7));
const sobolC = sobolPoints(22, sobolN, makeRandom(8));
let sobolSame = true;
let sobolDiff = false;
let sobolInRange = true;
const axisMean = new Array(22).fill(0);
const axisMin = new Array(22).fill(Infinity);
const axisMax = new Array(22).fill(-Infinity);
for (let i = 0; i < sobolA.length; i += 1) {
  if (sobolA[i] !== sobolB[i]) sobolSame = false;
  if (sobolA[i] !== sobolC[i]) sobolDiff = true;
  if (sobolA[i] < 0 || sobolA[i] >= 1) sobolInRange = false;
  const d = i % 22;
  axisMean[d] += sobolA[i];
  if (sobolA[i] < axisMin[d]) axisMin[d] = sobolA[i];
  if (sobolA[i] > axisMax[d]) axisMax[d] = sobolA[i];
}
for (let d = 0; d < 22; d += 1) axisMean[d] /= sobolN;
const sobolUniform = axisMean.every((m) => Math.abs(m - 0.5) < 0.02) && axisMin.every((v) => v < 0.05) && axisMax.every((v) => v > 0.95);
console.log(`  Соболь: детерминизм ${sobolSame}, разные seed различаются ${sobolDiff}, значения в [0,1) ${sobolInRange}, равномерность по осям ${sobolUniform}`);
console.log(`  среднее по осям: min ${Math.min(...axisMean).toFixed(4)}, max ${Math.max(...axisMean).toFixed(4)}`);
if (!sobolSame || !sobolDiff || !sobolInRange || !sobolUniform) throw new Error("Соболь: нарушены детерминизм, диапазон или равномерность");

// Лексикон трактовок: детерминизм seed и обратная совместимость промпта.
console.log("\nЛексикон трактовок:");
const lexicon = JSON.parse(readFileSync(new URL("../../../data/lexicon.json", import.meta.url), "utf8"));
const specOpts = { maxFeatures: 7, maxPairs: 3, threshold: 0.3, features: FEATURES };
const specA = decodeSpec(mutated.vector, lexicon, 12345, specOpts);
const specB = decodeSpec(mutated.vector, lexicon, 12345, specOpts);
console.log(`  инвариантов: ${specA.invariants.length}, связок: ${specA.pairs.length}`);
if (!specA.invariants.length) throw new Error("Спецификация без инвариантов");
if (JSON.stringify(specA) !== JSON.stringify(specB)) throw new Error("Один seed должен давать одну спецификацию");

const promptWithSpec = buildDesignPrompt(mutated.vector, model.items, model.vectors, 3, { spec: specA, genreFreedom: true });
if (!promptWithSpec.includes("РАСШИФРОВКА ПРОФИЛЯ")) throw new Error("Промпт со spec не содержит блок инвариантов");
if (!promptWithSpec.includes("8. Жанр, сеттинг и носитель")) throw new Error("Свобода жанра не добавила пункт 8");
// Жанр в промпт не передаётся: опция genres удалена, блок жанров не появляется.
const promptGenre = buildDesignPrompt(mutated.vector, model.items, model.vectors, 3, { spec: specA, genreFreedom: true, genres: ["strategy", "board"] });
if (promptGenre.includes("ЖАНРЫ (ЗАДАНЫ ПОЛЬЗОВАТЕЛЕМ)")) throw new Error("Жанр не должен попадать в промпт");
if (!promptGenre.includes("Жанр, сеттинг и носитель")) throw new Error("Без платформ свобода жанра должна сохраняться");
const promptPlatform = buildDesignPrompt(mutated.vector, model.items, model.vectors, 3, { spec: specA, platforms: ["PC", "настольная"] });
if (!promptPlatform.includes("НОСИТЕЛИ (ЗАДАНЫ ПОЛЬЗОВАТЕЛЕМ)")) throw new Error("Заданные платформы не попали в промпт");
if (!promptPlatform.includes("«PC», «настольная»")) throw new Error("Список заданных платформ не попал в промпт");
if (promptPlatform.includes("Жанр, сеттинг и носитель")) throw new Error("Заданные платформы должны вытеснять свободу жанра");
const promptBase = buildDesignPrompt(mutated.vector, model.items, model.vectors);
if (promptBase.includes("РАСШИФРОВКА ПРОФИЛЯ")) throw new Error("Базовый промпт не должен содержать блок трактовок");
console.log("  детерминизм seed и блок инвариантов: OK");

const template = buildDesignPromptTemplate() + "\n";
const savedTemplate = readFileSync(new URL("../../../api/prompt.txt", import.meta.url), "utf8");
if (template !== savedTemplate) throw new Error("Шаблон api/prompt.txt изменился — обратная совместимость нарушена");
console.log("  шаблон api/prompt.txt неизменен: OK");

// Поиск: «war» больше не находит студии «... Software» и BioWare.
console.log("\nПоиск игр:");
const searchFields = manifest.item.searchFields;
const searchWar = searchItems(model.items, "war", 12, searchFields);
const warIds = searchWar.map((g) => g.id);
const warExcluded = ["doom", "dark-souls", "sekiro", "factorio"];
const warIncluded = ["total-war-wh3", "warcraft-3"];
const warOk =
  warExcluded.every((id) => !warIds.includes(id)) && warIncluded.every((id) => warIds.includes(id));
console.log("  «war»: без DOOM/Dark Souls/Sekiro/Factorio, есть Total War и Warcraft:", warOk);
if (!warOk) throw new Error(`Поиск «war» вернул неверный набор: ${warIds.join(", ")}`);

const searchW = searchItems(model.items, "w", 12, searchFields).map((g) => g.id);
const wOk = !searchW.includes("doom") && !searchW.includes("dark-souls");
console.log("  «w»: без DOOM и Dark Souls:", wOk);
if (!wOk) throw new Error(`Поиск «w» вернул лишнее: ${searchW.join(", ")}`);

const doom = model.items.find((g) => g.id === "doom");
const doomWar = matchesSearch(doom, "war", searchFields);
const doomW = matchesSearch(doom, "w", searchFields);
const doomDoom = matchesSearch(doom, "doom", searchFields);
console.log(`  matchesSearch(DOOM, 'war'/'w'/'doom'): ${doomWar}/${doomW}/${doomDoom}`);
if (doomWar !== false || doomW !== false || doomDoom !== true) throw new Error("matchesSearch неверно обрабатывает DOOM");

const darkSoulsFirst = searchItems(model.items, "dark souls", 12, searchFields)[0]?.id === "dark-souls";
console.log("  «dark souls»: первым Dark Souls:", darkSoulsFirst);
if (!darkSoulsFirst) throw new Error("Ранжирование поиска: Dark Souls не первый");

const fromHasDarkSouls = searchItems(model.items, "from", 12, searchFields).some((g) => g.id === "dark-souls");
console.log("  «from»: находит Dark Souls по разработчику:", fromHasDarkSouls);
if (!fromHasDarkSouls) throw new Error("Поиск «from» не находит Dark Souls");

const blankEmpty = searchItems(model.items, "   ", 12, searchFields).length === 0;
console.log("  пробельный запрос: пусто:", blankEmpty);
if (!blankEmpty) throw new Error("Пробельный запрос должен возвращать пустой список");

// Пространство механик: отдельная раскладка (Жаккар → MDS) и переключение режимов.
console.log("\nПространство механик:");
if (model.tagCoords.length !== model.items.length) {
  throw new Error("tagCoords: длина не совпадает с числом игр");
}
let taggedGames = 0;
for (let i = 0; i < model.items.length; i += 1) {
  const game = model.items[i];
  const coord = model.tagCoords[i];
  if (Array.isArray(game.tags) && game.tags.length) {
    taggedGames += 1;
    if (
      !coord ||
      !Number.isFinite(coord[0]) ||
      !Number.isFinite(coord[1]) ||
      Math.abs(coord[0]) > 1 ||
      Math.abs(coord[1]) > 1
    ) {
      throw new Error(`tagCoords: недопустимые координаты у игры ${game.id}`);
    }
  }
}
console.log(`  размечено игр: ${taggedGames} из ${model.items.length}`);

const mechanicsDeterministic = model2.tagCoords.every((coord, i) => {
  const other = model.tagCoords[i];
  if (coord === null || other === null) return coord === other;
  return Math.abs(coord[0] - other[0]) < 1e-9 && Math.abs(coord[1] - other[1]) < 1e-9;
});
console.log("  повторное построение даёт ту же раскладку механик:", mechanicsDeterministic);
if (!mechanicsDeterministic) throw new Error("Раскладка механик не детерминирована");

state.mapMode = "tags";
state.coords = model.tagCoords;
const visibleMechanics = visibleIndices(state);
console.log(`  видимых игр в пространстве механик: ${visibleMechanics.length}`);
if (visibleMechanics.length !== taggedGames) {
  throw new Error("В пространстве механик должны быть видны только игры с тегами");
}
const mechanicsMarkers = computeMarkers(state, 1200, 800);
console.log(
  `  маркеров: ${mechanicsMarkers.markers.length}, точек: ${mechanicsMarkers.points.length}`,
);
if (mechanicsMarkers.markers.length !== 0 || mechanicsMarkers.points.length !== visibleMechanics.length) {
  throw new Error("В пространстве механик кластеры недоступны, все видимые игры — точки");
}
const chessIndex = model.items.findIndex((g) => g.id === "chess");
const mechanicsNeighbors = neighborsOf(state, chessIndex, 4);
if (mechanicsNeighbors.length !== 4) throw new Error("Соседи по механикам: ожидалось 4 соседа");
let prevDistance = -Infinity;
for (const neighbor of mechanicsNeighbors) {
  if (!(neighbor.distance >= 0 && neighbor.distance <= 1)) {
    throw new Error(`Сосед по механикам: расстояние вне [0,1] (${neighbor.distance})`);
  }
  if (neighbor.distance < prevDistance) {
    throw new Error("Соседи по механикам не отсортированы по возрастанию расстояния");
  }
  prevDistance = neighbor.distance;
}
console.log(
  "  соседи шахмат по механикам:",
  mechanicsNeighbors.map((n) => `${n.item.title} (${n.distance.toFixed(3)})`).join(", "),
);
state.mapMode = "rules";
state.coords = model.coords;

// Общее хранилище: namespace atlas:<domain>:<key>, изоляция доменов,
// тихий fallback в память при недоступном localStorage.
console.log("\nХранилище настроек:");
if (nsKey("games", "view") !== "atlas:games:view") throw new Error("nsKey: неверный формат ключа");
if (read("games", "missing", "default") !== "default") throw new Error("storage: fallback не вернулся");
write("games", "view", { scale: 2 });
if (read("games", "view", null).scale !== 2) throw new Error("storage: запись в память не читается");
write("movies", "view", { scale: 9 });
if (read("games", "view", null).scale !== 2) throw new Error("storage: домены не изолированы");
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
};
write("games", "filters", { yearFrom: 2000 });
if (!store.has("atlas:games:filters")) throw new Error("storage: ключ не попал в localStorage");
store.set("atlas:games:promptSettings", JSON.stringify({ maxFeatures: 7 }));
if (read("games", "promptSettings", null).maxFeatures !== 7) throw new Error("storage: чтение из localStorage не работает");
globalThis.localStorage = {
  getItem: () => { throw new Error("disabled"); },
  setItem: () => { throw new Error("disabled"); },
};
write("games", "lab", { mode: "space" });
if (read("games", "lab", null).mode !== "space") throw new Error("storage: нет fallback в память при отключённом хранилище");
delete globalThis.localStorage;
console.log("  namespace, изоляция доменов, fallback в память: OK");

console.log("\nВсе проверки пройдены.");