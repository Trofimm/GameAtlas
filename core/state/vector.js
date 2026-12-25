/**
 * Core: domain-neutral vector built from a rubric.
 *
 * The rubric (domains/<id>/rubric.json) is the single source of truth:
 * `rubric.axes[].id` defines the order of vector components, `range`
 * (axis-level, falling back to `rubric.range`, then [0, 1]) defines the
 * allowed value interval. No domain words here.
 */

/** Resolve the allowed range for an axis: axis.range ?? rubric.range ?? [0, 1]. */
function axisRange(axis, rubric) {
  const range = axis.range ?? rubric.range ?? [0, 1];
  if (!Array.isArray(range) || range.length !== 2) {
    throw new Error(`Invalid range for axis "${axis.id}"`);
  }
  return range;
}

/**
 * Build a profile vector from an item's features.
 *
 * Accepts either an object { axisId: number } or an array of numbers in
 * rubric.axes order (the format used by the aggregate file). Values are
 * clamped into the axis range.
 *
 * @param {object|number[]} features
 * @param {object} rubric parsed rubric ({ range, axes: [{ id, range? }] })
 * @returns {number[]}
 */
export function toVector(features, rubric) {
  const axes = rubric.axes;
  if (Array.isArray(features)) {
    if (features.length !== axes.length) {
      throw new Error(`Expected ${axes.length} features, got ${features.length}`);
    }
    return features.map((value, i) => {
      if (typeof value !== "number" || Number.isNaN(value)) {
        throw new Error(`Invalid feature "${axes[i].id}"`);
      }
      const [min, max] = axisRange(axes[i], rubric);
      return Math.min(max, Math.max(min, value));
    });
  }
  return axes.map((axis) => {
    const value = features[axis.id];
    if (typeof value !== "number" || Number.isNaN(value)) {
      throw new Error(`Missing or invalid feature "${axis.id}"`);
    }
    const [min, max] = axisRange(axis, rubric);
    return Math.min(max, Math.max(min, value));
  });
}