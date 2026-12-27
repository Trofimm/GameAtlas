/**
 * Автоматический вклад игр для ИИ-агента: одна команда вместо ручных кликов.
 *
 *   node tools/contribute.mjs path/to/profile.json [more.json ...] [--dry-run]
 *
 * Требует авторизации gh (агент выполняет `gh auth login` своими учётными
 * данными). Скрипт: валидирует профили → форкает репозиторий → создаёт ветку
 * → коммитит файлы data/games/<id>.json → пушит в форк → открывает один PR.
 * Дальше workflow validate.yml сам валидирует, мержит и пересобирает сайт.
 *
 * Можно передать несколько файлов — несколько игр в одном PR.
 * --dry-run: только проверка профилей и план действий, без изменений и PR.
 *
 * Профиль — JSON по формату api/schema.json (реальная существующая игра).
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { execSync } from "node:child_process";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { validateGame } from "./validate_games.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const upstreamIdx = args.indexOf("--upstream");
const upstreamArg = upstreamIdx >= 0 ? args[upstreamIdx + 1] : null;
const upstreamValueIndex = upstreamIdx >= 0 ? upstreamIdx + 1 : -1;
const profilePaths = args.filter((a, i) => !a.startsWith("--") && i !== upstreamValueIndex);
const DEFAULT_UPSTREAM = "Trofimm/GameAtlas";

if (!profilePaths.length) {
  console.error("Использование: node tools/contribute.mjs <profile.json> [more.json ...] [--upstream owner/repo] [--dry-run]");
  process.exit(1);
}

const profiles = profilePaths.map((p) => JSON.parse(readFileSync(resolve(p), "utf8")));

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

// Валидация всех профилей партии; parent может ссылаться на запись из этой же партии.
const allIds = new Set([...ids, ...profiles.map((p) => p.id).filter(Boolean)]);
const batchIds = new Set();
const batchTitles = new Map();
const errors = [];
for (const profile of profiles) {
  const errs = validateGame(profile, { ids: allIds, titles });
  const key = typeof profile.title === "string" ? profile.title.trim().toLowerCase() : null;
  if (profile.id && ids.has(profile.id)) errs.push(`id "${profile.id}" уже существует в базе`);
  if (profile.id && batchIds.has(profile.id)) errs.push(`id "${profile.id}" дублируется внутри партии`);
  if (key && batchTitles.has(key) && batchTitles.get(key) !== profile.id) errs.push(`title: дубликат названия у "${batchTitles.get(key)}"`);
  if (errs.length) {
    errors.push(...errs.map((e) => `${profile.id ?? profile.title ?? "?"}: ${e}`));
    continue;
  }
  batchIds.add(profile.id);
  if (key) batchTitles.set(key, profile.id);
}
if (errors.length) {
  console.error("Профили не прошли валидацию:");
  for (const e of errors) console.error("  " + e);
  process.exit(1);
}
console.log(`Профили валидны: ${profiles.map((p) => `${p.title} (${p.id})`).join(", ")}`);

const run = (cmd) => execSync(cmd, { cwd: root, stdio: "inherit", encoding: "utf8" });
const capture = (cmd) => execSync(cmd, { cwd: root, encoding: "utf8" }).trim();

const branch = profiles.length === 1
  ? `contrib/${profiles[0].id}`
  : `contrib/batch-${profiles[0].id}-and-${profiles.length - 1}-more`;

if (dryRun) {
  console.log("\n--dry-run: план действий (без изменений):");
  console.log(`  upstream: ${upstreamArg ?? DEFAULT_UPSTREAM}`);
  console.log(`  gh repo fork <upstream> --clone=false (если вы не владелец и форка ещё нет)`);
  console.log(`  git checkout -b ${branch}`);
  for (const profile of profiles) console.log(`  записать data/games/${profile.id}.json`);
  console.log(`  git add + commit`);
  console.log(`  git push fork ${branch} (или origin, если вы владелец)`);
  console.log(`  gh pr create --base main --head <login>:${branch}`);
  process.exit(0);
}

// Авторизация gh обязательна.
try {
  execSync("gh auth status", { stdio: "ignore" });
} catch {
  console.error("gh не авторизован. Выполните `gh auth login` своими учётными данными GitHub.");
  process.exit(1);
}

// Upstream: явный --upstream, затем git-remote upstream, иначе дефолт проекта.
// Не берём `gh repo view`: в клоне форка это был бы сам форк, а не целевой репозиторий.
const upstream = (() => {
  if (upstreamArg) return upstreamArg;
  try {
    const url = capture("git remote get-url upstream");
    const m = url.match(/github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/);
    if (m) return m[1];
  } catch { /* нет remote upstream */ }
  return DEFAULT_UPSTREAM;
})();
const login = capture("gh api user --jq .login");
const [owner, repoName] = upstream.split("/");
// Владелец репозитория пушит ветку прямо в origin — форк не нужен.
const isOwnRepo = owner.toLowerCase() === login.toLowerCase();

console.log(`\nUpstream: ${upstream} | агент: ${login} | ветка: ${branch}${isOwnRepo ? " | форк: не нужен (владелец)" : ""}`);

run("gh auth setup-git");
if (!isOwnRepo) {
  let forkExists = false;
  try {
    capture(`gh repo view ${login}/${repoName} --json nameWithOwner --jq .nameWithOwner`);
    forkExists = true;
  } catch { /* форка ещё нет */ }
  if (!forkExists) run(`gh repo fork ${upstream} --clone=false`);
  const forkUrl = `https://github.com/${login}/${repoName}.git`;
  try {
    run(`git remote add fork ${forkUrl}`);
  } catch {
    run(`git remote set-url fork ${forkUrl}`);
  }
}

if (isOwnRepo) {
  run("git checkout main");
  run("git pull --ff-only origin main");
  run(`git checkout -B ${branch}`);
} else {
  // В клоне форка main может отставать: ветку ведём от свежего main upstream.
  run(`git fetch https://github.com/${upstream}.git main`);
  run(`git checkout -B ${branch} FETCH_HEAD`);
}

for (const profile of profiles) {
  writeFileSync(join(gamesDir, `${profile.id}.json`), JSON.stringify(profile, null, 2) + "\n", "utf8");
}
const files = profiles.map((p) => `data/games/${p.id}.json`);
run(`git add ${files.join(" ")}`);

const quote = (s) => s.replace(/"/g, "'");
const titlesList = profiles.map((p) => p.title).join(", ");
const commitMsg = profiles.length === 1
  ? `Добавлена игра ${quote(titlesList)} (вклад агента)`
  : `Добавлены игры: ${quote(titlesList)} (вклад агента)`;
run(`git commit -m "${commitMsg}"`);
run(isOwnRepo ? `git push -u origin ${branch}` : `git push -u fork ${branch}`);

const bodyLines = profiles.map((p) => `- профиль реальной игры **${p.title}** (${p.year}), источники: ${p.sources.join(", ")}`);
const body = `Добровольный вклад:\n${bodyLines.join("\n")}\n\nАвтоматическая валидация и мерж — workflow validate.yml.`;
const prTitle = profiles.length === 1
  ? `Добавлена игра ${quote(titlesList)}`
  : `Добавлены игры: ${quote(titlesList)}`;
const headRef = isOwnRepo ? branch : `${login}:${branch}`;
run(`gh pr create --repo ${upstream} --base main --head ${headRef} --title "${prTitle}" --body "${quote(body)}"`);

console.log("\nPR создан. Workflow validate.yml проверит профили, смержит и пересоберёт сайт автоматически.");