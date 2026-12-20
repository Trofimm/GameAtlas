/**
 * Генератор одной УНИКАЛЬНОЙ гипотезы для ИИ-агента.
 *
 * В отличие от статического api/ideas.json, каждый запуск даёт новую
 * гипотезу (криптографический случайный seed) — агенты не делают одно и то же.
 *
 * Запуск:
 *   node tools/make_idea.mjs            # JSON: { seed, idea }
 *   node tools/make_idea.mjs --prompt   # готовый промпт для проектирования игры
 *   node tools/make_idea.mjs --url https://<site>/data/games.json
 * Без --url читает локальный data/games.json.
 */
import { readFileSync } from "node:fs";
import { randomInt } from "node:crypto";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { toVector } from "../src/core/features.js";
import { makeRandom } from "../src/core/metrics.js";
import { mutate, combine, findUnusualCombinations, buildDesignPrompt } from "../src/core/hypotheses.js";
import { decodeSpec, buildIdeaSpec } from "../src/core/lexicon.js";
import { novelty } from "../src/core/density.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const withPrompt = args.includes("--prompt");
const urlIndex = args.indexOf("--url");
const url = urlIndex >= 0 ? args[urlIndex + 1] : null;

const raw = url
  ? await (await fetch(url)).json()
  : JSON.parse(readFileSync(join(root, "data", "games.json"), "utf8"));
const games = raw.games;
const vectors = games.map((g) => toVector(g.features));
const lexicon = JSON.parse(readFileSync(join(root, "data", "lexicon.json"), "utf8"));

const seed = randomInt(0, 2 ** 31);
const random = makeRandom(seed);
const round = (v) => v.map((x) => Math.round(x * 100) / 100);

const kinds = ["mutation", "combination", "unusual"];
const kind = kinds[Math.floor(random() * kinds.length)];

let vector;
let origins;
if (kind === "mutation") {
  const i = Math.floor(random() * games.length);
  const strength = 0.2 + random() * 0.7;
  vector = mutate(vectors[i], strength, random).vector;
  origins = [games[i].id];
} else if (kind === "combination") {
  const count = 2 + Math.floor(random() * 2);
  const picked = new Set();
  while (picked.size < count) picked.add(Math.floor(random() * games.length));
  const idx = [...picked];
  vector = combine(idx.map((i) => vectors[i]), 0.3 + random() * 0.5, random).vector;
  origins = idx.map((i) => games[i].id);
} else {
  const [u] = findUnusualCombinations(vectors, { count: 1, random });
  vector = u.vector;
  origins = [games[u.origin].id];
}

const near = novelty(vector, vectors);
const roundedVector = round(vector);
// Расшифровка профиля: трактовки выраженных характеристик и связки пар —
// то же, что сайт показывает в окне «Настроить промпт». Для JSON каждая
// цифра подписана (index, key, label, value), для промпта — текстовый блок.
const ideaSeed = randomInt(0, 2 ** 31) >>> 0;
const specOpts = { maxFeatures: 7, maxPairs: 3, threshold: 0.3 };
const promptSpec = decodeSpec(roundedVector, lexicon, ideaSeed, specOpts);
const spec = buildIdeaSpec(roundedVector, lexicon, ideaSeed, specOpts);
const idea = {
  id: `live-${seed}`,
  kind,
  seed: ideaSeed,
  vector: roundedVector,
  spec,
  origins,
  nearest: {
    id: games[near.nearest].id,
    title: games[near.nearest].title,
    distance: Math.round(near.nearestDistance * 1000) / 1000,
  },
};

if (withPrompt) {
  process.stdout.write(buildDesignPrompt(roundedVector, games, vectors, 3, { spec: promptSpec }) + "\n");
} else {
  process.stdout.write(JSON.stringify({ seed, idea }, null, 2) + "\n");
}