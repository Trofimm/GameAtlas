/**
 * Проверка графа импортов: все именованные экспорты, на которые
 * ссылаются модули, реально существуют. Ловит опечатки в именах,
 * которые node --check не видит.
 */
import { readFileSync } from "node:fs";
import { readdirSync, statSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function collectJs(dir, acc = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) collectJs(full, acc);
    else if (entry.endsWith(".js")) acc.push(full);
  }
  return acc;
}

const files = [
  ...collectJs(join(root, "src")),
  ...collectJs(join(root, "core")),
  ...collectJs(join(root, "domains")),
  ...collectJs(join(root, "build")),
];

// Собираем экспорты каждого модуля статически.
const exportsOf = new Map();
const importRegex = /import\s+\{([^}]+)\}\s+from\s+["']([^"']+)["']/g;
const exportRegex = /export\s+(?:async\s+)?(?:function|const|let|class)\s+([A-Za-z0-9_$]+)/g;
const exportListRegex = /export\s*\{([^}]+)\}/g;

for (const file of files) {
  const code = readFileSync(file, "utf8");
  const names = new Set();

  for (const match of code.matchAll(exportRegex)) names.add(match[1]);
  for (const match of code.matchAll(exportListRegex)) {
    for (const part of match[1].split(",")) {
      const name = part.trim().split(/\s+as\s+/).pop().trim();
      if (name) names.add(name);
    }
  }
  exportsOf.set(file, names);
}

let problems = 0;

for (const file of files) {
  const code = readFileSync(file, "utf8");
  for (const match of code.matchAll(importRegex)) {
    const specifiers = match[1]
      .split(",")
      .map((s) => s.trim().split(/\s+as\s+/)[0].trim())
      .filter(Boolean);
    const source = match[2];

    if (!source.startsWith(".")) continue;
    // JSON-модули (import attributes) — не JS-модули с экспортами.
    if (source.endsWith(".json")) continue;

    const target = resolve(dirname(file), source);
    if (!exportsOf.has(target)) {
      console.log(`НЕТ МОДУЛЯ: ${file} -> ${source}`);
      problems += 1;
      continue;
    }

    for (const name of specifiers) {
      if (!exportsOf.get(target).has(name)) {
        console.log(`НЕТ ЭКСПОРТА "${name}" в ${source} (используется в ${file})`);
        problems += 1;
      }
    }
  }
}

// Отдельно: main.js исполняется при загрузке и требует document.
// Проверяем, что он не импортирует ничего отсутствующего.
console.log(problems === 0 ? "Граф импортов согласован." : `Проблем: ${problems}`);
process.exit(problems === 0 ? 0 : 1);