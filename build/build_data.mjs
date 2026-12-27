/**
 * Generic-раннер сборки данных: находит домены по domains/<id>/manifest.json
 * и запускает сборщик каждого — domains/<id>/tools/build_data.mjs.
 * Вся доменная логика (рубрика, словари, тексты API, гипотезы) живёт
 * в сборщике домена; раннер о ней не знает.
 *
 * Запуск: node build/build_data.mjs [--seed N]
 * Совместимая обёртка: tools/build_data.mjs.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const domainsDir = join(root, "domains");

for (const entry of readdirSync(domainsDir)) {
  const manifestFile = join(domainsDir, entry, "manifest.json");
  if (!existsSync(manifestFile)) continue;
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  const builder = join(domainsDir, manifest.id, "tools", "build_data.mjs");
  if (!existsSync(builder)) {
    console.log(`Домен ${manifest.id}: сборщик tools/build_data.mjs не найден — пропуск.`);
    continue;
  }
  await import(pathToFileURL(builder).href);
}
