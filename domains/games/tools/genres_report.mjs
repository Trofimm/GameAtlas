/**
 * Калибровочный отчёт автожанров: гистограмма d1, распределение числа
 * ярлыков, пустые жанры, топ-30 расхождений с историческими тегами и
 * дымовые тесты консенсуса. Расхождения — ожидаемый контент, не ошибки:
 * прототипы под теги не подгоняются.
 *
 * Запуск: node tools/genres_report.mjs
 * Отчёт: docs/genres-calibration.md (+ консоль).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { toVector } from "../../../src/core/features.js";
import { classifyGenres } from "../genres.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const doc = JSON.parse(readFileSync(join(root, "domains", "games", "genres.json"), "utf8"));
const raw = JSON.parse(readFileSync(join(root, "data", "games.json"), "utf8"));
const games = raw.games;

const rows = games.map((g) => ({ game: g, res: classifyGenres(toVector(g.features), doc) }));

/* ---------- гистограмма d1 ---------- */
const BIN = 0.05;
const bins = new Map();
for (const { res } of rows) {
  const b = Math.floor(res.distance / BIN);
  bins.set(b, (bins.get(b) ?? 0) + 1);
}
const maxBin = Math.max(...bins.keys());
const histLines = [];
for (let b = 0; b <= maxBin; b += 1) {
  const count = bins.get(b) ?? 0;
  const bar = "█".repeat(Math.round(count / 4));
  histLines.push(`| ${(b * BIN).toFixed(2)}–${((b + 1) * BIN).toFixed(2)} | ${count} | ${bar} |`);
}

/* ---------- распределение ярлыков и пустые жанры ---------- */
const labelCounts = [0, 0, 0, 0];
let outCount = 0;
const autoUsage = new Map(Object.keys(doc.genres).map((id) => [id, { any: 0, top: 0 }]));
for (const { res } of rows) {
  if (res.outOfGenres) {
    outCount += 1;
    continue;
  }
  labelCounts[res.labels.length] += 1;
  res.labels.forEach((l, i) => {
    const u = autoUsage.get(l.genre);
    u.any += 1;
    if (i === 0) u.top += 1;
  });
}
const emptyGenres = [...autoUsage.entries()].filter(([, u]) => u.any === 0).map(([id]) => id);

/* ---------- топ-30 расхождений с историческими тегами ---------- */
const mismatches = rows
  .filter(({ game, res }) => !res.outOfGenres && !res.labels.some((l) => game.genres.includes(l.genre)))
  .sort((a, b) => a.res.distance - b.res.distance || a.game.id.localeCompare(b.game.id));
const mismatchLines = mismatches.slice(0, 30).map(({ game, res }) => {
  const auto = res.labels.map((l) => `${l.genre} ${(l.weight * 100).toFixed(0)}%`).join(", ");
  return `| ${game.title} | ${game.genres.join(", ")} | ${auto} | ${res.distance.toFixed(3)} |`;
});

/* ---------- дымовые тесты консенсуса ---------- */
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
const byId = new Map(rows.map((r) => [r.game.id, r]));
const consensusLines = [];
let consensusOk = true;
for (const [id, expected] of CONSENSUS) {
  const { game, res } = byId.get(id);
  const labels = res.labels.map((l) => l.genre);
  const ok = !res.outOfGenres && expected.some((g) => labels.includes(g));
  if (!ok) consensusOk = false;
  consensusLines.push(`| ${game.title} | ${expected.join(" / ")} | ${labels.join(", ") || "вне жанров"} | ${res.distance.toFixed(3)} | ${ok ? "OK" : "ПРОВАЛ"} |`);
}

/* ---------- словарь тегов ---------- */
const tagCounts = new Map();
for (const g of games) for (const t of g.genres) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
const excluded = doc._meta.excluded ?? {};
const tagLines = [...tagCounts.entries()]
  .sort((a, b) => b[1] - a[1])
  .map(([tag, count]) => {
    const status = doc.genres[tag] ? "прототип есть" : excluded[tag] ? `без прототипа (${excluded[tag]})` : "БЕЗ ПРОТОТИПА, не объявлен";
    return `| ${tag} | ${count} | ${status} |`;
  });
const declaredAbsent = Object.keys(excluded).filter((t) => !tagCounts.has(t));

const d1Sorted = rows.map((r) => r.res.distance).sort((a, b) => a - b);
const median = d1Sorted[Math.floor(d1Sorted.length / 2)];
const p90 = d1Sorted[Math.floor(d1Sorted.length * 0.9)];

const report = `# Калибровка автожанров (games)

Сгенерировано: node tools/genres_report.mjs. Прототипы: domains/games/genres.json
(черновик автора; значения не подгонялись под исторические теги).
Метрика: RMS по объявленным осям прототипа; веса — softmax(-d/T), T=${doc._meta.softmaxT};
ярлыки пока w_i >= 0.7·w1, максимум 3; d1 > 0.35 → «вне жанров / новая ниша».

Профилей: ${games.length}. d1: медиана ${median.toFixed(3)}, p90 ${p90.toFixed(3)}, max ${d1Sorted[d1Sorted.length - 1].toFixed(3)}.

## Гистограмма d1 (шаг 0.05)

| d1 | игр | |
|---|---|---|
${histLines.join("\n")}

## Число ярлыков

| ярлыков | игр |
|---|---|
| 1 | ${labelCounts[1]} |
| 2 | ${labelCounts[2]} |
| 3 | ${labelCounts[3]} |
| вне жанров | ${outCount} |

## Пустые жанры

Прототипы, не встречающиеся ни в одном автожанре: ${emptyGenres.length ? emptyGenres.join(", ") : "нет"}.

Использование прототипов (любой ярлык / top-1):

| жанр | любой | top-1 |
|---|---|---|
${[...autoUsage.entries()].map(([id, u]) => `| ${id} | ${u.any} | ${u.top} |`).join("\n")}

## Топ-30 расхождений с историческими тегами

Автожанр не пересекается с тегами источников; сортировка по d1 (уверенные
расхождения первыми). Расхождения — ожидаемый контент, не ошибки.
Всего расхождений: ${mismatches.length}.

| игра | жанры источников | автожанр | d1 |
|---|---|---|---|
${mismatchLines.join("\n")}

## Дымовые тесты консенсуса

| игра | ожидалось | автожанр | d1 | итог |
|---|---|---|---|---|
${consensusLines.join("\n")}

Итог: ${consensusOk ? "все пройдены" : "ЕСТЬ ПРОВАЛЫ"}.

## Словарь исторических тегов

| тег | игр | статус |
|---|---|---|
${tagLines.join("\n")}

Объявлены служебными, но отсутствуют в данных: ${declaredAbsent.length ? declaredAbsent.join(", ") : "нет"}.
`;

writeFileSync(join(root, "docs", "genres-calibration.md"), report, "utf8");
console.log(report);
console.log("Отчёт записан: docs/genres-calibration.md");
if (!consensusOk) process.exitCode = 1;