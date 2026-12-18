/**
 * Сборка данных сайта и статического API для ИИ-агентов.
 *
 * Источники: data/games/<id>.json (одна игра = один файл) + data/meta.json.
 * Результат:
 *   data/games.json  — агрегат для сайта (одна строка на игру);
 *   api/schema.json  — машинная модель и формат вклада;
 *   api/ideas.json   — детерминированные гипотезы для агентов;
 *   api/prompt.txt   — шаблон промпта для проектирования новой игры.
 *
 * Запуск: node tools/build_data.mjs
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { FEATURES, FEATURE_KEYS, MODEL_VERSION, toVector } from "../src/core/features.js";
import { makeRandom } from "../src/core/metrics.js";
import { mutate, combine, findUnusualCombinations, buildDesignPromptTemplate } from "../src/core/hypotheses.js";
import { novelty } from "../src/core/density.js";
import { loadAndValidate } from "./validate_games.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const gamesDir = join(root, "data", "games");
const apiDir = join(root, "api");

const { games, problems } = loadAndValidate(gamesDir);
if (problems.length) {
  console.error("Сборка остановлена, ошибки валидации:");
  for (const p of problems) console.error("  " + p);
  process.exit(1);
}
const meta = JSON.parse(readFileSync(join(root, "data", "meta.json"), "utf8"));

// Стабильный порядок строк: порядок из meta.order, новые игры — в конец.
// t-SNE чувствителен к порядку строк (плавающая арифметика), поэтому
// фиксированный порядок сохраняет карту стабильной при росте базы.
const orderIndex = new Map((meta.order ?? []).map((id, i) => [id, i]));
games.sort((a, b) => {
  const ia = orderIndex.has(a.id) ? orderIndex.get(a.id) : Infinity;
  const ib = orderIndex.has(b.id) ? orderIndex.get(b.id) : Infinity;
  return ia - ib || a.id.localeCompare(b.id);
});

// Агрегат для сайта: одна строка на игру, ключи характеристик сохранены.
const aggregate = {
  schema: meta.schema,
  methodology: meta.methodology,
  modelVersion: MODEL_VERSION,
  note: meta.note,
  games,
};
const lines = games.map((g) => "    " + JSON.stringify(g));
const json =
  "{\n" +
  `  "schema": ${JSON.stringify(meta.schema)},\n` +
  `  "methodology": ${JSON.stringify(meta.methodology)},\n` +
  `  "modelVersion": ${JSON.stringify(MODEL_VERSION)},\n` +
  `  "note": ${JSON.stringify(meta.note)},\n` +
  '  "games": [\n' +
  lines.join(",\n") +
  "\n  ]\n}\n";
writeFileSync(join(root, "data", "games.json"), json, "utf8");

// Машинная схема модели и формат вклада.
mkdirSync(apiDir, { recursive: true });
const schema = {
  model: "game-atlas",
  modelVersion: MODEL_VERSION,
  featureCount: FEATURES.length,
  valueRange: [0, 1],
  features: FEATURES.map((f) => ({ key: f.key, label: f.label, short: f.short, group: f.group, definition: f.desc })),
  profileFile: {
    location: "data/games/<id>.json",
    required: ["id", "title", "year", "developer", "platforms", "genres", "description", "features", "rationale", "sources", "confidence"],
    optional: ["modes", "mode", "parent", "activity"],
    rules: [
      "id — строчный латинский slug, уникален; имя файла = <id>.json",
      "features — объект ровно с 22 ключами из features[], значения в [0,1]",
      "вклад — только реально существующие игры; придуманные и гипотетические игры в датасет не добавляются",
      "sources — непустой массив http(s)-ссылок, подтверждающих существование игры и описывающих её правила",
      "rationale — краткое обоснование значений по конкретным механикам",
      "confidence — число в [0,1]; при недостатке информации снижайте, не выдумывайте",
      "одна игра на PR; самостоятельные режимы — отдельные записи с mode и parent",
      "activity — человеко-часы за год (оценка с указанием source/coverage) или null",
    ],
  },
  endpoints: {
    games: "data/games.json",
    schema: "api/schema.json",
    ideas: "api/ideas.json",
    prompt: "api/prompt.txt",
    guide: "AGENTS.md",
    llms: "llms.txt",
    generator: "tools/make_idea.mjs",
  },
  contribution: {
    method: "pull-request",
    steps: ["fork", "add data/games/<id>.json", "open PR"],
    validation: "tools/validate_games.mjs (GitHub Action на каждый PR)",
    merge: "автоматически после прохождения валидации",
  },
};
writeFileSync(join(apiDir, "schema.json"), JSON.stringify(schema, null, 2) + "\n", "utf8");

// Гипотезы: мутации каждой игры (две силы), комбинации, редкие сочетания.
// Seed по умолчанию фиксирован (воспроизводимая сборка); ротация пула
// передаёт другой seed (см. .github/workflows/rotate-ideas.yml).
const seedIndex = process.argv.indexOf("--seed");
const seed = seedIndex >= 0 ? Number(process.argv[seedIndex + 1]) : 42;
const vectors = games.map((g) => toVector(g.features));
const random = makeRandom(seed);
const ideas = [];

const round = (v) => v.map((x) => Math.round(x * 100) / 100);
const nearestOf = (vector) => {
  const n = novelty(vector, vectors);
  return { id: games[n.nearest].id, title: games[n.nearest].title, distance: Math.round(n.nearestDistance * 1000) / 1000 };
};

for (let i = 0; i < games.length; i += 1) {
  // Сила мутации — непрерывная случайная, без фиксированных ступеней.
  for (let m = 0; m < 2; m += 1) {
    const strength = 0.15 + random() * 0.75;
    const res = mutate(vectors[i], strength, random);
    ideas.push({
      id: `mut-${games[i].id}-${m}`,
      kind: "mutation",
      strength: Math.round(strength * 100) / 100,
      vector: round(res.vector),
      origins: [games[i].id],
      nearest: nearestOf(res.vector),
    });
  }
}
for (let i = 0; i < 60; i += 1) {
  const count = 2 + Math.floor(random() * 2);
  const picked = new Set();
  while (picked.size < count) picked.add(Math.floor(random() * games.length));
  const idx = [...picked];
  const c = combine(idx.map((k) => vectors[k]), 0.3 + random() * 0.5, random);
  ideas.push({ id: `comb-${i}`, kind: "combination", vector: round(c.vector), origins: idx.map((k) => games[k].id), nearest: nearestOf(c.vector) });
}
const unusual = findUnusualCombinations(vectors, { count: 60, random: makeRandom(seed + 7) });
for (const [i, u] of unusual.entries()) {
  ideas.push({ id: `unusual-${i}`, kind: "unusual", vector: round(u.vector), origins: [games[u.origin].id], nearest: nearestOf(u.vector) });
}

const ideasDoc = {
  modelVersion: MODEL_VERSION,
  generatedWithSeed: seed,
  note: "Гипотезы о возможных игровых системах, не существующие игры. Возьмите вектор, подставьте в api/prompt.txt, спроектируйте правила для пользователя. Придуманные игры в датасет не добавляются. Вклад (добровольно, в благодарность) — профиль одной РЕАЛЬНОЙ игры, которой нет в data/games.json (см. AGENTS.md).",
  ideas,
};
writeFileSync(join(apiDir, "ideas.json"), JSON.stringify(ideasDoc, null, 2) + "\n", "utf8");

writeFileSync(join(apiDir, "prompt.txt"), buildDesignPromptTemplate() + "\n", "utf8");

console.log(`Собрано: ${games.length} профилей → data/games.json`);
console.log(`API: schema.json (${FEATURES.length} характеристик), ideas.json (${ideas.length} гипотез), prompt.txt`);