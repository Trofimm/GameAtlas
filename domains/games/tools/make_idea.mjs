/**
 * Генератор одной УНИКАЛЬНОЙ гипотезы для ИИ-агента.
 *
 * В отличие от статического api/ideas.json, каждый запуск даёт новую
 * гипотезу (криптографический случайный seed) — агенты не делают одно и то же.
 *
 * Запуск:
 *   node tools/make_idea.mjs            # JSON: { seed, idea }
 *   node tools/make_idea.mjs --prompt   # готовый промпт для проектирования игры
 *   node tools/make_idea.mjs --board    # принудительно настольная (board-only) идея
 *   node tools/make_idea.mjs --digital  # принудительно не-настольная идея
 *   node tools/make_idea.mjs --url https://<site>/data/games.json
 * Без флагов --board/--digital примерно 20% запусков дают настольную идею.
 * Без --url читает локальный data/games.json.
 */
import { readFileSync } from "node:fs";
import { randomInt } from "node:crypto";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { FEATURES, toVector } from "../../../src/core/features.js";
import { MECHANICS } from "../mechanics.js";
import { makeRandom } from "../../../core/math/metrics.js";
import { mutate, combine, findUnusualCombinations } from "../../../core/hypotheses.js";
import { mutateMechanics, combineMechanics, buildDesignPrompt } from "../promptTexts.js";
import { decodeSpec, buildIdeaSpec } from "../../../core/lexicon.js";
import { novelty } from "../../../core/math/density.js";
import { clampVectorForPlatform, platformPromptFragments } from "../platformRules.js";
import { round } from "../../../build/lib.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const args = process.argv.slice(2);
const withPrompt = args.includes("--prompt");
const forceBoard = args.includes("--board");
const forceDigital = args.includes("--digital");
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

const kinds = ["mutation", "combination", "unusual"];
const kind = kinds[Math.floor(random() * kinds.length)];

// Настольный формат: отдельный ГПСЧ, чтобы не сдвигать выбор kind/вектора.
const boardRandom = makeRandom(seed + 101);
const isBoard = forceBoard ? true : forceDigital ? false : boardRandom() < 0.2;
const platforms = isBoard ? ["настольная"] : [];

// Механики игры в агрегате data/games.json — индексы по MECHANICS (или null).
const gameMechanicIds = (game) =>
  Array.isArray(game.mechanics) ? game.mechanics.map((i) => MECHANICS[i]?.id).filter(Boolean) : null;

let vector;
let origins;
let mechanics;
if (kind === "mutation") {
  const i = Math.floor(random() * games.length);
  const strength = 0.2 + random() * 0.7;
  vector = mutate(vectors[i], strength, random).vector;
  origins = [games[i].id];
  const source = gameMechanicIds(games[i]);
  mechanics = source === null ? null : mutateMechanics(source, 0.2 + random() * 0.7, random);
} else if (kind === "combination") {
  const count = 2 + Math.floor(random() * 2);
  const picked = new Set();
  while (picked.size < count) picked.add(Math.floor(random() * games.length));
  const idx = [...picked];
  vector = combine(idx.map((i) => vectors[i]), random).vector;
  origins = idx.map((i) => games[i].id);
  const parentMechanics = idx.map((i) => gameMechanicIds(games[i]));
  mechanics = parentMechanics.some((ids) => ids !== null) ? combineMechanics(parentMechanics) : null;
} else {
  const [u] = findUnusualCombinations(vectors, { count: 1, random });
  vector = u.vector;
  origins = [games[u.origin].id];
  mechanics = gameMechanicIds(games[u.origin]);
}

let roundedVector = round(vector);
let adjustments = [];
if (isBoard) {
  const clamp = clampVectorForPlatform(roundedVector, platforms);
  roundedVector = clamp.vector;
  adjustments = clamp.adjustments;
}
const near = novelty(roundedVector, vectors);
// Расшифровка профиля: трактовки выраженных характеристик и связки пар —
// то же, что сайт показывает в окне «Настроить промпт». Для JSON каждая
// цифра подписана (index, key, label, value), для промпта — текстовый блок.
const ideaSeed = randomInt(0, 2 ** 31) >>> 0;
const specOpts = { maxFeatures: 7, maxPairs: 3, threshold: 0.3, excludedTargets: platforms, features: FEATURES };
const promptSpec = decodeSpec(roundedVector, lexicon, ideaSeed, specOpts);
const spec = buildIdeaSpec(roundedVector, lexicon, ideaSeed, specOpts);
const idea = {
  id: `live-${seed}`,
  kind,
  seed: ideaSeed,
  vector: roundedVector,
  spec,
  mechanics,
  origins,
  nearest: {
    id: games[near.nearest].id,
    title: games[near.nearest].title,
    distance: Math.round(near.nearestDistance * 1000) / 1000,
  },
};
if (isBoard) {
  const frag = platformPromptFragments(platforms, adjustments);
  idea.platforms = platforms.slice();
  idea.platformAdjustments = adjustments;
  idea.platformBlock = frag.boardBlock;
  idea.adjustmentsBlock = frag.adjustmentsBlock;
  idea.formatLine = frag.formatLine;
}

if (withPrompt) {
  const mechanicObjects = (mechanics ?? []).map((id) => MECHANICS.find((m) => m.id === id)).filter(Boolean);
  process.stdout.write(
    buildDesignPrompt(roundedVector, games, vectors, 3, {
      spec: promptSpec,
      mechanics: mechanicObjects,
      platforms,
      platformAdjustments: adjustments,
    }) + "\n",
  );
} else {
  process.stdout.write(JSON.stringify({ seed, idea }, null, 2) + "\n");
}