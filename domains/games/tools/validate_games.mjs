/**
 * Валидация профилей игр: локально и в CI на каждый PR.
 *
 * Профиль проверяет общий движок build/validate_items.mjs по рубрике,
 * манифесту и декларативной схеме домена (schema.json); слой механик —
 * опциональный доменный слой, подключается хуком здесь.
 *
 * Запуск: node tools/validate_games.mjs [каталог]
 * По умолчанию каталог — data/games (одна игра = один файл).
 */
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { validateItem, loadAndValidateItems } from "../../../build/validate_items.mjs";
import { validateMechanics } from "./validate_mechanics.mjs";
import RUBRIC from "../rubric.json" with { type: "json" };
import MANIFEST from "../manifest.json" with { type: "json" };
import SCHEMA from "../schema.json" with { type: "json" };

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

const baseCtx = { rubric: RUBRIC, manifest: MANIFEST, schema: SCHEMA };

/** Проверка одной записи (профиль). Возвращает массив строк-ошибок (пустой = OK). */
export function validateGame(game, ctx = {}) {
  return validateItem(game, { ...baseCtx, ...ctx });
}

/** Загрузка и проверка всех файлов каталога. Возвращает { games, problems, warnings }. */
export function loadAndValidate(dir) {
  const { items, problems, warnings } = loadAndValidateItems(dir, {
    ...baseCtx,
    extraValidate: (game) => validateMechanics(game),
  });
  return { games: items, problems, warnings };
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
