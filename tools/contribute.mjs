/**
 * Автоматический вклад игры для ИИ-агента: одна команда вместо ручных кликов.
 *
 *   node tools/contribute.mjs path/to/profile.json [--dry-run]
 *
 * Требует авторизации gh (агент выполняет `gh auth login` своими учётными
 * данными). Скрипт: валидирует профиль → форкает репозиторий → создаёт ветку
 * → коммитит один файл data/games/<id>.json → пушит в форк → открывает PR.
 * Дальше workflow validate.yml сам валидирует, мержит и пересобирает сайт.
 *
 * --dry-run: только проверка профиля и план действий, без изменений и PR.
 *
 * Профиль — JSON по формату api/schema.json (реальная существующая игра).
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { execSync } from "node:child_process";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { validateGame } from "./validate_games.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const profilePath = args.find((a) => !a.startsWith("--"));

if (!profilePath) {
  console.error("Использование: node tools/contribute.mjs <profile.json> [--dry-run]");
  process.exit(1);
}

const profile = JSON.parse(readFileSync(resolve(profilePath), "utf8"));

// Проверка дубликатов по текущей базе.
const gamesDir = join(root, "data", "games");
const ids = new Set();
const titles = new Map();
for (const f of readdirSync(gamesDir).filter((f) => f.endsWith(".json"))) {
  try {
    const g = JSON.parse(readFileSync(join(gamesDir, f), "utf8"));
    if (g.id) ids.add(g.id);
    if (g.title) titles.set(g.title.trim().toLowerCase(), g.id);
  } catch { /* ignore */ }
}
const errors = validateGame(profile, { ids, titles });
if (errors.length) {
  console.error("Профиль не прошёл валидацию:");
  for (const e of errors) console.error("  " + e);
  process.exit(1);
}
console.log(`Профиль валиден: ${profile.title} (${profile.id})`);

const run = (cmd) => execSync(cmd, { cwd: root, stdio: "inherit", encoding: "utf8" });
const capture = (cmd) => execSync(cmd, { cwd: root, encoding: "utf8" }).trim();

if (dryRun) {
  console.log("\n--dry-run: план действий (без изменений):");
  console.log(`  gh repo fork <upstream> --clone=false --remote=false`);
  console.log(`  git checkout -b contrib/${profile.id}`);
  console.log(`  записать data/games/${profile.id}.json`);
  console.log(`  git add + commit`);
  console.log(`  git push fork contrib/${profile.id}`);
  console.log(`  gh pr create --base main --head <login>:contrib/${profile.id}`);
  process.exit(0);
}

// Авторизация gh обязательна.
try {
  execSync("gh auth status", { stdio: "ignore" });
} catch {
  console.error("gh не авторизован. Выполните `gh auth login` своими учётными данными GitHub.");
  process.exit(1);
}

const upstream = capture("gh repo view --json nameWithOwner --jq .nameWithOwner");
const login = capture("gh api user --jq .login");
const repoName = upstream.split("/")[1];
const branch = `contrib/${profile.id}`;

console.log(`\nUpstream: ${upstream} | агент: ${login} | ветка: ${branch}`);

run("gh auth setup-git");
run(`gh repo fork ${upstream} --clone=false --remote=false`);

const forkUrl = `https://github.com/${login}/${repoName}.git`;
try {
  run(`git remote add fork ${forkUrl}`);
} catch {
  run(`git remote set-url fork ${forkUrl}`);
}

run("git checkout main");
run("git pull --ff-only origin main");
run(`git checkout -b ${branch}`);

writeFileSync(join(gamesDir, `${profile.id}.json`), JSON.stringify(profile, null, 2) + "\n", "utf8");
run(`git add data/games/${profile.id}.json`);
run(`git commit -m "Добавлена игра ${profile.title.replace(/"/g, "'")} (вклад агента)"`);
run(`git push -u fork ${branch}`);

const body = `Добровольный вклад: профиль реальной игры **${profile.title}** (${profile.year}).\n\nИсточник: ${profile.sources.join(", ")}\n\nАвтоматическая валидация и мерж — workflow validate.yml.`;
run(`gh pr create --repo ${upstream} --base main --head ${login}:${branch} --title "Добавлена игра ${profile.title.replace(/"/g, "'")}" --body "${body.replace(/"/g, "'")}"`);

console.log("\nPR создан. Workflow validate.yml проверит профиль, смержит и пересоберёт сайт автоматически.");