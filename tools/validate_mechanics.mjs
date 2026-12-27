// Совместимая обёртка: реализация в domains/games/tools/validate_mechanics.mjs.
// process.argv[1] подменяется, чтобы CLI-блок модуля отработал при запуске
// обёртки; при импорте как библиотеки CLI-блок не запускается.
import { fileURLToPath } from "node:url";
const target = new URL("../domains/games/tools/validate_mechanics.mjs", import.meta.url);
process.argv[1] = fileURLToPath(target);
const mod = await import(target.href);
export const { validateMechanics, loadAndValidateMechanics } = mod;
