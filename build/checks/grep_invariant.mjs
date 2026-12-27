/**
 * Grep-инвариант: в core/** и build/** не должно быть доменных слов.
 *
 * RU — по основам (подстрока, регистронезависимо); EN — whole-word после
 * токенизации camelCase/snake_case/kebab-case. Словарь и allow-лист —
 * domain_words.json / domain_words.allow.json (сами не сканируются).
 * Allow-запись: { file, word, reason } — без номеров строк.
 *
 * Запуск: node build/checks/grep_invariant.mjs
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const words = JSON.parse(readFileSync(join(root, "build", "checks", "domain_words.json"), "utf8"));
const allowDoc = JSON.parse(readFileSync(join(root, "build", "checks", "domain_words.allow.json"), "utf8"));
const allowSet = new Set(allowDoc.entries.map((a) => `${a.file}|${a.word.toLowerCase()}`));

function collectJs(dir, acc = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) collectJs(full, acc);
    else if (entry.endsWith(".js") || entry.endsWith(".mjs")) acc.push(full);
  }
  return acc;
}

/** Токены текста: по не-буквам, затем camelCase; регистр нижний. */
function tokensOf(text) {
  const out = [];
  for (const chunk of text.split(/[^\p{L}]+/u)) {
    if (!chunk) continue;
    for (const part of chunk.replace(/([\p{Ll}\d])(\p{Lu})/gu, "$1 $2").split(" ")) {
      if (part) out.push(part.toLowerCase());
    }
  }
  return out;
}

const files = [...collectJs(join(root, "core")), ...collectJs(join(root, "build"))];
const violations = [];

for (const file of files) {
  const rel = relative(root, file).replaceAll("\\", "/");
  const text = readFileSync(file, "utf8");
  const lower = text.toLowerCase();
  const found = new Map();

  for (const stem of words.ruStems) {
    if (lower.includes(stem)) found.set(stem, (found.get(stem) ?? 0) + lower.split(stem).length - 1);
  }
  const enSet = new Set(words.enWords);
  for (const token of tokensOf(text)) {
    if (enSet.has(token)) found.set(token, (found.get(token) ?? 0) + 1);
  }

  for (const [word, count] of found) {
    if (allowSet.has(`${rel}|${word}`)) continue;
    const line = lower.includes(word)
      ? text.slice(0, lower.indexOf(word)).split("\n").length
      : tokensOf(text).includes(word)
        ? text.split("\n").findIndex((l) => tokensOf(l).includes(word)) + 1
        : 0;
    violations.push({ file: rel, word, count, line });
  }
}

if (violations.length) {
  console.log(`Доменные слова в core/** и build/** (${violations.length}):`);
  for (const v of violations.sort((a, b) => a.file.localeCompare(b.file) || a.word.localeCompare(b.word))) {
    console.log(`  ${v.file}:${v.line} — «${v.word}» ×${v.count}`);
  }
  process.exit(1);
}
console.log("Grep-инвариант: доменных слов в core/** и build/** нет.");
