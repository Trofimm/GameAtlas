/**
 * Core: оболочка слота `promptBridge`.
 *
 * Загружает плагин домена через реестр плагинов и вызывает его фабрику.
 * Если слот не объявлен в манифесте — возвращает null (generic-поведение:
 * без окна настроек промпта и лаборатории).
 */

import { loadPlugin } from "../plugins.js";

/**
 * @param {object} manifest манифест домена
 * @param {object} state состояние приложения
 * @param {object} hooks { renderInspector, requestRender, getSpacePoints }
 * @returns {Promise<{promptActions:object, labController:object}|null>}
 */
export async function loadPromptBridge(manifest, state, hooks) {
  const plugin = await loadPlugin(manifest, "promptBridge");
  if (!plugin?.createPromptBridge) return null;
  return plugin.createPromptBridge(state, hooks);
}
