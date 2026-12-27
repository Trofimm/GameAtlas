/**
 * Плагин слота `promptBridge` домена games: генерация промптов, окно
 * «Настроить промпт» и лаборатория гипотез.
 *
 * Core вызывает createPromptBridge через реестр плагинов (manifest.plugins)
 * и получает готовые контроллеры действий и лаборатории. Доменные тексты,
 * словари и правила носителей живут в модулях домена.
 */

import { createPromptActions } from "./promptActions.js";
import { createLabController } from "./labController.js";

/**
 * Создать доменные контроллеры промптов и лаборатории.
 *
 * @param {object} state состояние приложения
 * @param {{renderInspector:Function, requestRender:Function, getSpacePoints:Function}} hooks
 * @returns {{promptActions:object, labController:object}}
 */
export function createPromptBridge(state, hooks) {
  const promptActions = createPromptActions(state, hooks);
  const labController = createLabController(state, { ...hooks, promptActions });
  return { promptActions, labController };
}
