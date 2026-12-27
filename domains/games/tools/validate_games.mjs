/**
 * Валидация профилей игр: локально и в CI на каждый PR.
 *
 * Запуск: node tools/validate_games.mjs [каталог]
 * По умолчанию каталог — data/games (одна игра = один файл).
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { FEATURE_KEYS } from "../../../src/core/features.js";
import { validateMechanics } from "./validate_mechanics.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

const ID_RE = /^[a-z0-9][a-z0-9-]*$/;

// Закрытый список носителей (как в AGENTS.md): автомердж не должен
// возвращать в базу устаревшие значения вроде _arcade.
const PLATFORMS = ["аркадный автомат", "Console", "Mobile", "PC", "VR", "настольная", "онлайн"];

/** Проверка одной записи. Возвращает массив строк-ошибок (пустой = OK). */
export function validateGame(game, ctx = {}) {
  const errors = [];
  const err = (msg) => errors.push(msg);

  if (typeof game !== "object" || game === null) return ["запись не является объектом"];

  if (typeof game.id !== "string" || !ID_RE.test(game.id)) err(`id: ожидается строчный латинский slug, получено ${JSON.stringify(game.id)}`);
  if (typeof game.title !== "string" || !game.title.trim()) err("title: непустая строка обязательна");
  if (!Number.isFinite(game.year)) err("year: конечное число обязательно");
  if (typeof game.developer !== "string" || !game.developer.trim()) err("developer: непустая строка обязательна");
  if (!Array.isArray(game.platforms) || !game.platforms.length || game.platforms.some((p) => typeof p !== "string")) err("platforms: непустой массив строк");
  else for (const p of game.platforms) if (!PLATFORMS.includes(p)) err(`platforms: неизвестное значение «${p}»; допустимы: ${PLATFORMS.join(", ")}`);
  if (!Array.isArray(game.genres) || !game.genres.length || game.genres.some((g) => typeof g !== "string")) err("genres: непустой массив строк");
  if (typeof game.description !== "string" || !game.description.trim()) err("description: непустая строка обязательна");
  if (typeof game.rationale !== "string" || !game.rationale.trim()) err("rationale: обоснование профиля обязательно");
  if (!Array.isArray(game.sources) || !game.sources.length || game.sources.some((s) => typeof s !== "string" || !/^https?:\/\//.test(s))) err("sources: непустой массив http(s)-ссылок");
  if (typeof game.confidence !== "number" || game.confidence < 0 || game.confidence > 1) err("confidence: число в [0, 1]");

  const f = game.features;
  if (typeof f !== "object" || f === null) {
    err("features: объект с 22 характеристиками обязателен");
  } else {
    const keys = Object.keys(f);
    const missing = FEATURE_KEYS.filter((k) => !keys.includes(k));
    const extra = keys.filter((k) => !FEATURE_KEYS.includes(k));
    if (missing.length) err(`features: отсутствуют ключи ${missing.join(", ")}`);
    if (extra.length) err(`features: лишние ключи ${extra.join(", ")}`);
    for (const k of FEATURE_KEYS) {
      if (typeof f[k] !== "number" || Number.isNaN(f[k]) || f[k] < 0 || f[k] > 1) {
        err(`features.${k}: число в [0, 1], получено ${JSON.stringify(f[k])}`);
      }
    }
  }

  if (game.modes !== undefined && (!Array.isArray(game.modes) || game.modes.some((m) => typeof m !== "string"))) err("modes: массив строк");
  if (game.mode !== undefined && (typeof game.mode !== "string" || !game.mode.trim())) err("mode: непустая строка (название варианта)");
  if (game.parent !== undefined) {
    if (typeof game.parent !== "string" || !ID_RE.test(game.parent)) err("parent: slug базовой записи");
    else if (game.parent === game.id) err("parent: не может ссылаться на себя");
    else if (ctx.ids && !ctx.ids.has(game.parent)) err(`parent: запись "${game.parent}" не найдена`);
  }

  if (game.activity !== undefined && game.activity !== null) {
    const a = game.activity;
    if (typeof a !== "object") err("activity: объект");
    else {
      if (a.hours !== null && (typeof a.hours !== "number" || a.hours < 0)) err("activity.hours: число ≥ 0 или null");
      if (typeof a.period !== "string") err("activity.period: строка");
      if (typeof a.source !== "string") err("activity.source: строка (источник/оценка)");
      if (typeof a.coverage !== "string") err("activity.coverage: строка (охват)");
    }
  }

  if (ctx.titles && typeof game.title === "string") {
    const key = game.title.trim().toLowerCase();
    if (ctx.titles.has(key) && ctx.titles.get(key) !== game.id) err(`title: дубликат названия у "${ctx.titles.get(key)}"`);
  }

  return errors;
}

/** Загрузка и проверка всех файлов каталога. Возвращает { games, problems, warnings }. */
export function loadAndValidate(dir) {
  const problems = [];
  const warnings = [];
  const games = [];
  if (!existsSync(dir)) return { games, problems: [`каталог не найден: ${dir}`], warnings };

  const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  const ids = new Map();
  const titles = new Map();

  for (const file of files) {
    let game;
    try {
      game = JSON.parse(readFileSync(join(dir, file), "utf8"));
    } catch (e) {
      problems.push(`${file}: невалидный JSON — ${e.message}`);
      continue;
    }
    if (game.id && ids.has(game.id)) problems.push(`${file}: id "${game.id}" уже встречен в ${ids.get(game.id)}`);
    if (game.id) ids.set(game.id, file);
    if (game.title) {
      const key = game.title.trim().toLowerCase();
      if (titles.has(key)) problems.push(`${file}: название дублирует ${titles.get(key)}`);
      else titles.set(key, file);
    }
    games.push(game);
  }

  const idSet = new Set(ids.keys());
  for (const [i, game] of games.entries()) {
    const errs = validateGame(game, { ids: idSet });
    for (const e of errs) problems.push(`${files[i] ?? game.id}: ${e}`);
    // Слой механик опционален: проверяем только записи с полем mechanics.
    const mech = validateMechanics(game);
    for (const e of mech.errors) problems.push(`${files[i] ?? game.id}: ${e}`);
    for (const w of mech.warnings) warnings.push(`${files[i] ?? game.id}: ${w}`);
  }

  return { games, problems, warnings };
}

// CLI
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] ? resolve(process.argv[2]) : join(root, "data", "games");
  const { games, problems, warnings } = loadAndValidate(dir);
  if (warnings?.length) {
    console.warn(`Предупреждений механик: ${warnings.length}`);
    for (const w of warnings) console.warn("  ! " + w);
  }
  if (problems.length) {
    console.error(`Ошибок: ${problems.length}`);
    for (const p of problems) console.error("  " + p);
    process.exit(1);
  }
  console.log(`Профилей проверено: ${games.length}. Ошибок нет.`);
}