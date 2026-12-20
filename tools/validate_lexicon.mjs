#!/usr/bin/env node
/**
 * Валидация data/lexicon.json: покрытие 22 характеристик, 3–4 трактовки
 * на клетку, жанровая нейтральность формулировок, корректность связок.
 */
import { readFileSync } from "node:fs";
import { FEATURES } from "../src/core/features.js";

const errors = [];
const lex = JSON.parse(readFileSync(new URL("../data/lexicon.json", import.meta.url), "utf8"));
const keys = new Set(FEATURES.map((f) => f.key));
const banned = /\b(шутер|рогалик|колод[аы]|кубик|лут|фишк[аи]|пасьянс|платформер|стрелялк)\b/i;

if (!lex.version) errors.push("нет version");
if (lex.modelVersion !== "profile-1.1.0") errors.push("modelVersion не совпадает с features.js");

for (const f of FEATURES) {
  const cell = lex.features?.[f.key];
  if (!cell) {
    errors.push("нет клетки: " + f.key);
    continue;
  }
  for (const band of ["low", "high"]) {
    const b = cell[band];
    if (!b) {
      errors.push(f.key + "." + band + ": отсутствует");
      continue;
    }
    if (!b.invariant || b.invariant.length < 20) errors.push(f.key + "." + band + ": короткий инвариант");
    if (!Array.isArray(b.readings) || b.readings.length < 3 || b.readings.length > 4)
      errors.push(f.key + "." + band + ": нужно 3–4 трактовки, получено " + (b.readings?.length ?? 0));
    const uniq = new Set(b.readings || []);
    if (uniq.size !== (b.readings || []).length) errors.push(f.key + "." + band + ": дубли трактовок");
    for (const r of b.readings || []) if (banned.test(r)) errors.push(f.key + "." + band + ": жанровое слово в «" + r + "»");
  }
}

const seen = new Set();
for (const p of lex.pairs || []) {
  if (!keys.has(p.a) || !keys.has(p.b)) errors.push("связка: неизвестный ключ " + p.a + "/" + p.b);
  if (p.a === p.b) errors.push("связка: одинаковые ключи " + p.a);
  for (const k of ["aMin", "aMax", "bMin", "bMax"])
    if (p[k] != null && (p[k] < 0 || p[k] > 1)) errors.push("связка " + p.a + "×" + p.b + ": " + k + " вне [0,1]");
  if (!p.text || p.text.length < 20) errors.push("связка " + p.a + "×" + p.b + ": короткий текст");
  const id = [p.a, p.b].sort().join("|") + JSON.stringify([p.aMin, p.aMax, p.bMin, p.bMax]);
  if (seen.has(id)) errors.push("связка-дубль: " + p.a + "×" + p.b);
  seen.add(id);
}

if (errors.length) {
  console.error("lexicon: " + errors.length + " ошибок");
  errors.forEach((e) => console.error("  ✗ " + e));
  process.exit(1);
}

const cells = FEATURES.length * 2;
const readings = Object.values(lex.features).reduce((s, c) => s + c.low.readings.length + c.high.readings.length, 0);
console.log("lexicon OK: " + cells + " клеток, " + readings + " трактовок, " + (lex.pairs || []).length + " связок");