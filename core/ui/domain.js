/**
 * Core: загрузка конфигурации домена.
 *
 * Домен выбирается атрибутом `data-domain` у корневого контейнера (#app),
 * поэтому core не знает имён доменов: он читает манифест домена и linked
 * texts. Манифест валидируется core/manifest.js.
 */

import { loadManifest } from "../manifest.js";

/**
 * Загрузить манифест и тексты домена.
 *
 * @param {string} domainId идентификатор домена (data-domain у #app)
 * @param {object} [options]
 * @param {function} [options.fetchImpl] реализация fetch (для Node-проверок)
 * @returns {Promise<{id: string, manifest: object, texts: object, rubric: object}>}
 */
export async function loadDomain(domainId, options = {}) {
  if (!domainId) throw new Error("Domain id is not set (data-domain on #app)");
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  const { manifest, rubric } = await loadManifest(`domains/${domainId}/manifest.json`, {
    fetchImpl,
    withRubric: true,
  });

  let texts = {};
  if (manifest.texts) {
    const res = await fetchImpl(manifest.texts, { cache: "no-cache" });
    if (!res.ok) throw new Error(`Domain texts: failed to load ${manifest.texts} (${res.status})`);
    texts = await res.json();
  }

  return { id: manifest.id, manifest, texts, rubric };
}

/**
 * Значение поля объекта по пути с точками ("activity.hours").
 *
 * @param {object} item
 * @param {string} path
 * @returns {*}
 */
export function fieldOf(item, path) {
  return path
    .split(".")
    .reduce((acc, key) => (acc == null ? undefined : acc[key]), item);
}
