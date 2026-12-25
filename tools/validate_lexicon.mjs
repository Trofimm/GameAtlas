#!/usr/bin/env node
/**
 * Валидация лексикона домена (domains/games/lexicon.json): покрытие 22 характеристик, 3–5 трактовок
 * на клетку, жанровая нейтральность формулировок, корректность связок,
 * платформенные пометки notPlatforms и соответствие версий.
 */
import { readFileSync } from "node:fs";
import { FEATURES, MODEL_VERSION } from "../src/core/features.js";
import { LEXICON_VERSION } from "../src/core/lexicon.js";
import { PLATFORM_RULES } from "../domains/games/platformRules.js";

const errors = [];
const lex = JSON.parse(readFileSync(new URL("../domains/games/lexicon.json", import.meta.url), "utf8"));
const keys = new Set(FEATURES.map((f) => f.key));
const banned = /\b(шутер|рогалик|колод[аы]|кубик|лут|фишк[аи]|пасьянс|платформер|стрелялк)\b/i;
// Закрытый список платформ (Docs/agents.md).
const PLATFORMS = ["аркадный автомат", "Console", "Mobile", "PC", "VR", "настольная", "онлайн"];

/** Чтение: строка или объект { text, notPlatforms? }. Возвращает нормализованный вид или null. */
function normalizeReading(r, where) {
  if (typeof r === "string") {
    if (!r.trim()) errors.push(where + ": пустая трактовка");
    return { text: r, notPlatforms: [] };
  }
  if (!r || typeof r !== "object" || Array.isArray(r)) {
    errors.push(where + ": трактовка — строка или объект { text, notPlatforms }");
    return null;
  }
  for (const f of Object.keys(r)) {
    if (f !== "text" && f !== "notPlatforms") errors.push(where + ": неизвестное поле трактовки «" + f + "»");
  }
  if (typeof r.text !== "string" || !r.text.trim()) {
    errors.push(where + ": поле text трактовки должно быть непустой строкой");
    return null;
  }
  if (r.notPlatforms !== undefined) {
    if (!Array.isArray(r.notPlatforms) || r.notPlatforms.some((p) => typeof p !== "string")) {
      errors.push(where + ": notPlatforms должно быть массивом строк");
      return null;
    }
    for (const p of r.notPlatforms) {
      if (!PLATFORMS.includes(p)) errors.push(where + ": неизвестная платформа в notPlatforms «" + p + "»");
    }
  }
  return { text: r.text, notPlatforms: r.notPlatforms ?? [] };
}

if (!lex.version) errors.push("нет version");
else if (lex.version !== LEXICON_VERSION)
  errors.push(`version «${lex.version}» ≠ LEXICON_VERSION «${LEXICON_VERSION}»`);
if (lex.modelVersion !== MODEL_VERSION) errors.push("modelVersion не совпадает с features.js");

for (const f of FEATURES) {
  const cell = lex.features?.[f.key];
  if (!cell) {
    errors.push("нет клетки: " + f.key);
    continue;
  }
  for (const band of ["low", "high"]) {
    const where = f.key + "." + band;
    const b = cell[band];
    if (!b) {
      errors.push(where + ": отсутствует");
      continue;
    }
    if (!b.invariant || b.invariant.length < 20) errors.push(where + ": короткий инвариант");
    const normalized = (b.readings ?? [])
      .map((r, i) => normalizeReading(r, where + "[" + i + "]"))
      .filter(Boolean);
    if (!Array.isArray(b.readings) || normalized.length < 3 || normalized.length > 5)
      errors.push(where + ": нужно 3–5 трактовок, получено " + normalized.length);
    const uniq = new Set(normalized.map((r) => r.text));
    if (uniq.size !== normalized.length) errors.push(where + ": дубли трактовок");
    for (const r of normalized) {
      // Жанр-нейтральность: «колоды событий» — легитимный настольный термин,
      // проверяем текст без этой подстроки.
      if (banned.test(r.text.replace(/колоды событий/gi, "")))
        errors.push(where + ": жанровое слово в «" + r.text + "»");
    }
    if (!normalized.some((r) => !r.notPlatforms.includes("настольная")))
      errors.push(where + ": нет ни одной трактовки, допустимой для «настольная»");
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

// Платформенные ограничения: cap не выше low-полосы лексикона, ключи — из FEATURES.
const low = lex.bands?.low;
if (typeof low !== "number") errors.push("нет bands.low");
for (const [platform, rule] of Object.entries(PLATFORM_RULES)) {
  for (const [key, cap] of Object.entries(rule.caps ?? {})) {
    if (!keys.has(key)) errors.push(`PLATFORM_RULES.${platform}: неизвестный ключ характеристики «${key}»`);
    if (typeof low === "number" && cap > low)
      errors.push(`PLATFORM_RULES.${platform}.${key}: cap ${cap} > bands.low ${low}`);
  }
}

if (errors.length) {
  console.error("lexicon: " + errors.length + " ошибок");
  errors.forEach((e) => console.error("  ✗ " + e));
  process.exit(1);
}

const cells = FEATURES.length * 2;
const readings = Object.values(lex.features).reduce((s, c) => s + c.low.readings.length + c.high.readings.length, 0);
console.log("lexicon OK: " + cells + " клеток, " + readings + " трактовок, " + (lex.pairs || []).length + " связок");