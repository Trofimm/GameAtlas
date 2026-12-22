import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { MECHANICS, MECHANICS_VERSION } from "../src/core/mechanics.js";
import { FEATURE_KEYS } from "../src/core/features.js";
import { distance } from "../src/core/metrics.js";
import { buildMechanicWeights, weightedJaccard, mechanicFrequencies } from "../src/core/overlap.js";

const dir = "data/games";
const target = ["chess","go","warcraft-1","warcraft-2","warcraft-3","tekken-3","tekken-7","zelda-nes","zelda-alttp","poker","monopoly","dominion","mtg","hearthstone","mafia","carcassonne","slay-the-spire","hades","starcraft-2","factorio","agricola"];

const profiles = new Map();
for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
  const g = JSON.parse(readFileSync(join(dir, f), "utf8"));
  profiles.set(g.id, g);
}
const marked = target.map((id) => profiles.get(id));
const tagLists = marked.map((g) => g.mechanics.tags);
const weights = buildMechanicWeights(tagLists);
const { n, df } = mechanicFrequencies(tagLists);
const totalTags = tagLists.reduce((s, a) => s + a.length, 0);
const k = totalTags / n;

console.log(`VERSION ${MECHANICS_VERSION}, V=${MECHANICS.length}, N=${n}, totalTags=${totalTags}, k=${k.toFixed(2)}`);
console.log(`avg df = N*k/V = ${(n * k / MECHANICS.length).toFixed(2)}`);
const low = [...df.entries()].filter(([, c]) => c < 5);
const used = new Set(df.keys());
console.log(`df<5: ${low.length} (${(low.length / MECHANICS.length * 100).toFixed(1)}%), unused: ${MECHANICS.length - used.size}`);

console.log("\n--- per game ---");
for (const g of marked) {
  const m = g.mechanics;
  console.log(`${g.id}\t${m.tags.length}\t${m.unique.length}\t${m.confidence}`);
}

console.log("\n--- collisions ---");
const pairs = [["chess","go"],["warcraft-1","warcraft-2"],["warcraft-1","warcraft-3"],["tekken-3","tekken-7"],["zelda-nes","zelda-alttp"]];
for (const [a, b] of pairs) {
  const ga = profiles.get(a), gb = profiles.get(b);
  const va = FEATURE_KEYS.map((key) => ga.features[key]);
  const vb = FEATURE_KEYS.map((key) => gb.features[key]);
  const d22 = distance(va, vb);
  const ov = weightedJaccard(ga.mechanics.tags, gb.mechanics.tags, weights);
  const shared = ga.mechanics.tags.filter((t) => gb.mechanics.tags.includes(t));
  console.log(`${a} / ${b}: 22D=${d22.toFixed(3)} overlap=${ov.toFixed(3)} shared=${shared.length} [${shared.join(", ")}]`);
}

console.log("\n--- acceptance checks ---");
const has = (id, t) => profiles.get(id).mechanics.tags.includes(t);
console.log("mtg deck-construction", has("mtg", "deck-construction"), "deck-building", has("mtg", "deck-building"));
console.log("hearthstone deck-construction", has("hearthstone", "deck-construction"), "deck-building", has("hearthstone", "deck-building"));
console.log("dominion deck-building", has("dominion", "deck-building"), "deck-construction", has("dominion", "deck-construction"));
console.log("hades run-reset", has("hades", "run-reset"), "meta-progression", has("hades", "meta-progression"));

// Not-violation heuristics: forbidden pairs that should never co-occur per definitions.
const forbidden = [
  ["real-time", "simultaneous-action"],
  ["deck-building", "deck-construction"],
  ["worker-placement", "action-points"],
  ["checkmate-win", "points-race"],
  ["capture-by-displacement", "capture-by-surround"],
];
for (const g of marked) {
  for (const [x, y] of forbidden) {
    if (g.mechanics.tags.includes(x) && g.mechanics.tags.includes(y)) console.log(`POSSIBLE NOT VIOLATION ${g.id}: ${x}+${y}`);
  }
}
