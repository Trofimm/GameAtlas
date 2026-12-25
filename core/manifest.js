/**
 * Core: domain manifest loading and validation.
 *
 * A manifest (domains/<id>/manifest.json) describes a domain: its axes
 * file, data paths, item field mapping, links, coloring/sizing, plugins
 * and filters. The core reads only the manifest and the rubric — it never
 * hardcodes domain names. No domain words here.
 *
 * Paths in the manifest are relative to the site root (so the site works
 * from a subfolder). Missing optional sections/plugins are valid: the
 * engine falls back to generic behavior.
 */

const REQUIRED_PATHS = ["id", "axes.file", "data.items"];

/** Read a dotted path from an object; undefined when absent. */
function getPath(obj, path) {
  return path.split(".").reduce((acc, key) => (acc == null ? undefined : acc[key]), obj);
}

/**
 * Validate a raw manifest and return a normalized copy (input is not
 * mutated). Normalization: `data.itemsKey` defaults to "items",
 * `axes.count` is filled from the rubric when absent (pass `axisCount`),
 * `sizeBy: null` is kept as-is.
 *
 * @param {object} raw parsed manifest JSON
 * @param {object} [options]
 * @param {number} [options.axisCount] rubric.axes.length, if already loaded
 * @returns {object} normalized manifest
 */
export function validateManifest(raw, options = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Manifest must be a JSON object");
  }
  for (const path of REQUIRED_PATHS) {
    const value = getPath(raw, path);
    if (value == null || value === "") {
      throw new Error(`Manifest: missing required field "${path}"`);
    }
  }
  if (typeof raw.id !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(raw.id)) {
    throw new Error(`Manifest: invalid domain id "${raw.id}"`);
  }

  const out = structuredClone(raw);

  // data.itemsKey: default "items".
  out.data.itemsKey = raw.data.itemsKey ?? "items";
  if (typeof out.data.itemsKey !== "string" || !out.data.itemsKey) {
    throw new Error("Manifest: data.itemsKey must be a non-empty string");
  }

  // axes.count: cross-check against the rubric when both are known.
  if (options.axisCount != null) {
    if (raw.axes.count != null && raw.axes.count !== options.axisCount) {
      throw new Error(
        `Manifest: axes.count ${raw.axes.count} does not match rubric axes length ${options.axisCount}`,
      );
    }
    out.axes.count = options.axisCount;
  }

  // Optional sections that must keep their shape when present.
  if (out.sizeBy !== null && out.sizeBy !== undefined && typeof out.sizeBy !== "object") {
    throw new Error("Manifest: sizeBy must be an object or null");
  }
  if (out.plugins !== undefined && (typeof out.plugins !== "object" || Array.isArray(out.plugins))) {
    throw new Error("Manifest: plugins must be an object");
  }

  return out;
}

/**
 * Validate a raw rubric: unique axis ids, groups referenced by axes exist,
 * every axis has an id and a numeric range. Returns the normalized rubric.
 *
 * @param {object} raw parsed rubric JSON
 * @returns {object} normalized rubric
 */
export function validateRubric(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Rubric must be a JSON object");
  }
  if (!Array.isArray(raw.axes) || raw.axes.length === 0) {
    throw new Error("Rubric: axes must be a non-empty array");
  }
  const groupIds = new Set((raw.groups ?? []).map((g) => g.id));
  const seen = new Set();
  for (const axis of raw.axes) {
    if (typeof axis.id !== "string" || !axis.id) {
      throw new Error("Rubric: every axis needs a non-empty id");
    }
    if (seen.has(axis.id)) {
      throw new Error(`Rubric: duplicate axis id "${axis.id}"`);
    }
    seen.add(axis.id);
    const range = axis.range ?? raw.range ?? [0, 1];
    if (!Array.isArray(range) || range.length !== 2 || !range.every((v) => typeof v === "number")) {
      throw new Error(`Rubric: invalid range for axis "${axis.id}"`);
    }
    if (axis.group != null && !groupIds.has(axis.group)) {
      throw new Error(`Rubric: axis "${axis.id}" references unknown group "${axis.group}"`);
    }
  }
  return structuredClone(raw);
}

/**
 * Load and validate a manifest, plus (optionally) the rubric it points to.
 * `fetchImpl` is injected so the same code works in browser and Node
 * (in Node pass a fetch wrapper over node:fs).
 *
 * @param {string} manifestUrl URL/path of the manifest (relative to site root)
 * @param {object} [options]
 * @param {function} [options.fetchImpl] fetch-like function
 * @param {boolean} [options.withRubric] also load and validate the rubric
 * @returns {Promise<{manifest: object, rubric: object|null}>}
 */
export async function loadManifest(manifestUrl, options = {}) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") throw new Error("loadManifest: no fetch implementation provided");

  const manifestRes = await fetchImpl(manifestUrl);
  if (!manifestRes.ok) throw new Error(`Manifest: failed to load ${manifestUrl} (${manifestRes.status})`);
  const rawManifest = await manifestRes.json();

  let rubric = null;
  let axisCount;
  if (options.withRubric) {
    const rubricRes = await fetchImpl(rawManifest.axes.file);
    if (!rubricRes.ok) throw new Error(`Rubric: failed to load ${rawManifest.axes.file} (${rubricRes.status})`);
    rubric = validateRubric(await rubricRes.json());
    axisCount = rubric.axes.length;
  }

  const manifest = validateManifest(rawManifest, { axisCount });
  return { manifest, rubric };
}