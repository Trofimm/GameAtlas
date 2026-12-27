/**
 * Проверки классификации по прототипам: ядро (core/math/prototypes.js)
 * на синтетических данных + автожанры домена games на реальном датасете.
 *
 * Запуск: node tools/genres_check.mjs (обёртка) или
 *         node domains/games/tests/genres_check.mjs
 */
import { readFileSync } from "node:fs";

import { classifyByPrototypes } from "../../../core/math/prototypes.js";
import { classifyGenres } from "../genres.js";
import { FEATURE_KEYS, toVector } from "../../../src/core/features.js";

const fail = (msg) => {
  throw new Error(msg);
};
const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

/* ---------- 1. Синтетика: RMS, softmax, ярлыки, страж близости ---------- */

console.log("Синтетические прототипы (медиа-агностичное ядро):");

// Две оси, прототипы объявляют только значимые оси.
const protos = {
  alpha: { axes: { a: 1.0, b: 0.0 } },
  beta: { axes: { a: 0.0 } },
};
const axisOrder = ["a", "b"];

// RMS по объявленным осям: vector [1, 0] точно совпадает с alpha.
const exact = classifyByPrototypes([1, 0], protos, { axisOrder });
if (!near(exact.distance, 0)) fail("RMS: точное совпадение должно давать d=0");
if (exact.labels[0].id !== "alpha") fail("лидер должен быть alpha");
if (exact.outOfRange) fail("точное совпадение не может быть вне классов");

// Частичный прототип: beta объявляет только ось a — ось b не участвует.
const partial = classifyByPrototypes([0, 1], protos, { axisOrder });
const betaD = partial.nearest.find((n) => n.id === "beta").distance;
if (!near(betaD, 0)) fail("необъявленная ось не должна входить в RMS");
const alphaD = partial.nearest.find((n) => n.id === "alpha").distance;
if (!near(alphaD, 1)) fail(`RMS по двум осям: ожидалось 1, получено ${alphaD}`);
const half = classifyByPrototypes([0, 0], protos, { axisOrder });
const halfD = half.nearest.find((n) => n.id === "alpha").distance;
if (!near(halfD, Math.sqrt(0.5))) fail(`RMS: ожидалось sqrt(0.5), получено ${halfD}`);

// Softmax(-d/T): вес лидера пересчитывается вручную по формуле.
const T = 0.1;
if (partial.labels[0].weight < 0.9999) fail("при d=0 вес лидера должен быть ~1");
const manual = classifyByPrototypes([0.6, 0], protos, { axisOrder, T });
const dA = Math.sqrt(((0.6 - 1) ** 2 + 0 ** 2) / 2);
const dB = 0.6;
const expectW = Math.exp(-dA / T) / (Math.exp(-dA / T) + Math.exp(-dB / T));
if (manual.labels[0].id !== "alpha") fail("лидер softmax: alpha");
if (!near(manual.labels[0].weight, expectW, 1e-9)) fail(`softmax: ожидался вес ${expectW}, получен ${manual.labels[0].weight}`);

// Мультижанр: равные расстояния → равные веса, оба ярлыка.
const tie = classifyByPrototypes([0.5, 0], { x: { axes: { a: 0.4 } }, y: { axes: { a: 0.6 } } }, { axisOrder });
if (tie.labels.length !== 2) fail("равные веса должны давать два ярлыка");
if (!near(tie.labels[0].weight, 0.5)) fail("равные веса должны быть 0.5/0.5");
if (tie.labels[0].id !== "x") fail("тай-брейк по id: x раньше y");

// Порог ratio: вес второго ниже 0.7*w1 → один ярлык.
const solo = classifyByPrototypes([0.5, 0], { x: { axes: { a: 0.5 } }, y: { axes: { a: 0.9 } } }, { axisOrder });
if (solo.labels.length !== 1) fail("второй ярлык ниже порога ratio не должен показываться");

// maxLabels: три равных прототипа, лимит 2.
const capped = classifyByPrototypes(
  [0.5],
  { x: { axes: { a: 0.5 } }, y: { axes: { a: 0.5 } }, z: { axes: { a: 0.5 } } },
  { axisOrder: ["a"], maxLabels: 2 },
);
if (capped.labels.length !== 2) fail("maxLabels должен ограничивать число ярлыков");

// Страж близости: d1 > dMax → вне классов, ярлыков нет.
const far = classifyByPrototypes([0.9], { x: { axes: { a: 0.1 } } }, { axisOrder: ["a"], dMax: 0.35 });
if (!far.outOfRange || far.labels.length !== 0) fail("d1 > dMax должен давать статус вне классов без ярлыков");
// 0.75 - 0.25 = 0.5 точно в двоичной арифметике: граница d1 == dMax.
const edge = classifyByPrototypes([0.75], { x: { axes: { a: 0.25 } } }, { axisOrder: ["a"], dMax: 0.5 });
if (edge.outOfRange) fail("d1 == dMax не должен отсекаться (строгое >)");

// Детерминизм и форма объекта-вектора.
const again = classifyByPrototypes([0.9], { x: { axes: { a: 0.1 } } }, { axisOrder: ["a"], dMax: 0.35 });
if (JSON.stringify(far) !== JSON.stringify(again)) fail("классификация должна быть детерминированной");
const objForm = classifyByPrototypes({ a: 1, b: 0 }, protos);
if (objForm.labels[0].id !== "alpha" || !near(objForm.distance, 0)) fail("вектор-объект должен классифицироваться так же");

// Пустые прототипы и ошибки входов.
const empty = classifyByPrototypes([1, 0], {}, { axisOrder });
if (!empty.outOfRange || empty.labels.length || empty.distance !== null) fail("пустые прототипы: вне классов, distance null");
let threw = false;
try {
  classifyByPrototypes([1], { x: { axes: { unknown: 0 } } }, { axisOrder });
} catch {
  threw = true;
}
if (!threw) fail("неизвестная ось прототипа должна вызывать ошибку");
threw = false;
try {
  classifyByPrototypes([1], protos);
} catch {
  threw = true;
}
if (!threw) fail("массив без axisOrder должен вызывать ошибку");
console.log("  RMS, softmax, ratio, maxLabels, dMax, детерминизм, формы входа: OK");

/* ---------- 2. Реальные прототипы games: структура и консенсус ---------- */

console.log("\nПрототипы домена games:");
const doc = JSON.parse(readFileSync(new URL("../genres.json", import.meta.url), "utf8"));
const genres = doc.genres;
for (const [id, proto] of Object.entries(genres)) {
  for (const key of Object.keys(proto.axes)) {
    if (!FEATURE_KEYS.includes(key)) fail(`прототип ${id}: неизвестная ось ${key}`);
  }
  for (const value of Object.values(proto.axes)) {
    if (value < 0 || value > 1 || Math.abs(value * 10 - Math.round(value * 10)) > 1e-9) {
      fail(`прототип ${id}: значение ${value} вне сетки 0.1 в [0,1]`);
    }
  }
}
console.log(`  ${Object.keys(genres).length} прототипов, оси и сетка значений: OK`);

const raw = JSON.parse(readFileSync(new URL("../../../data/games.json", import.meta.url), "utf8"));
const games = raw.games;
const byId = new Map(games.map((g) => [g.id, g]));

// Классификация не зависит от механик: считаем от одного лишь вектора.
const classifyGame = (id) => {
  const g = byId.get(id);
  if (!g) fail(`в датасете нет ${id}`);
  return classifyGenres(toVector(g.features), doc);
};

// Дымовые тесты консенсуса: ожидаемый жанр — среди показанных ярлыков.
const CONSENSUS = [
  ["doom", ["shooter"]],
  ["chess", ["board"]],
  ["civ6", ["strategy"]],
  ["counter-strike-2", ["shooter"]],
  ["mafia", ["social"]],
  ["fifa-23", ["sports"]],
  ["the-walking-dead", ["narrative"]],
  ["slay-the-spire", ["deckbuilder", "roguelike"]],
  ["hades", ["roguelike"]],
];
console.log("\nДымовые тесты консенсуса:");
let consensusFailed = false;
for (const [id, expected] of CONSENSUS) {
  const res = classifyGame(id);
  const labels = res.labels.map((l) => l.genre);
  const ok = !res.outOfGenres && expected.some((g) => labels.includes(g));
  console.log(
    `  ${byId.get(id).title}: [${labels.join(", ")}] d=${res.distance?.toFixed(3)} — ожидалось ${expected.join("/")} → ${ok ? "OK" : "ПРОВАЛ"}`,
  );
  if (!ok) consensusFailed = true;
}
if (consensusFailed) fail("дымовые тесты консенсуса не пройдены");

/* ---------- 3. Весь датасет: инварианты ярлыков и стража ---------- */

console.log("\nВесь датасет:");
let outCount = 0;
const labelCounts = [0, 0, 0, 0];
for (const g of games) {
  const res = classifyGenres(toVector(g.features), doc);
  if (res.outOfGenres) {
    outCount += 1;
    if (res.labels.length) fail(`${g.id}: вне классов, но ярлыки не пусты`);
    continue;
  }
  if (!res.labels.length) fail(`${g.id}: не вне классов, но ярлыков нет`);
  if (res.labels.length > 3) fail(`${g.id}: больше 3 ярлыков`);
  const w1 = res.labels[0].weight;
  for (let i = 1; i < res.labels.length; i += 1) {
    if (res.labels[i].weight > res.labels[i - 1].weight + 1e-12) fail(`${g.id}: ярлыки не по убыванию веса`);
    if (res.labels[i].weight < 0.7 * w1 - 1e-12) fail(`${g.id}: ярлык ниже порога 0.7*w1`);
  }
  if (res.distance > 0.35) fail(`${g.id}: d1 > dMax, но статус не вне классов`);
  labelCounts[res.labels.length] += 1;
}
console.log(`  ${games.length} профилей: ярлыков 1/2/3 → ${labelCounts[1]}/${labelCounts[2]}/${labelCounts[3]}, вне жанров → ${outCount}`);
console.log("\nВсе проверки классификации пройдены.");