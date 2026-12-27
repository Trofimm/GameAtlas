/**
 * Классификация профиля по эталонным прототипам классов.
 *
 * Чистая детерминированная функция, медиа-агностична: ключи осей приходят
 * извне (порядок осей рубрики домена), ничего не хардкодит. Прототип —
 * частичный профиль: объявлены только значимые оси. Расстояние — RMS по
 * объявленным осям прототипа; веса классов — softmax(-d/T).
 *
 * Классы не выводятся из соседей и тегов: прототипы — априорные
 * определения, заданные числами.
 */

/**
 * @param {number[]|object} vector профиль: массив чисел в порядке axisOrder
 *   или объект {axisId: value}
 * @param {object} prototypes карта классов {id: {axes: {axisId: value}}}
 * @param {object} [opts]
 * @param {string[]} [opts.axisOrder] порядок осей (обязателен для массива)
 * @param {number} [opts.T=0.1] температура softmax
 * @param {number} [opts.ratio=0.7] порог ярлыка относительно веса лидера
 * @param {number} [opts.maxLabels=3] максимум ярлыков
 * @param {number} [opts.dMax=0.35] страж близости: d1 > dMax → вне классов
 * @returns {{labels: {id: string, weight: number}[], distance: number|null,
 *   outOfRange: boolean, nearest: {id: string, distance: number}[]}}
 *   labels — по убыванию веса; distance — RMS до ближайшего прототипа;
 *   nearest — топ-3 прототипов с расстояниями (для подсказок).
 */
export function classifyByPrototypes(vector, prototypes, opts = {}) {
  const { axisOrder = null, T = 0.1, ratio = 0.7, maxLabels = 3, dMax = 0.35 } = opts;
  if (!(T > 0)) throw new Error("classifyByPrototypes: T must be > 0");
  if (!(ratio > 0 && ratio <= 1)) throw new Error("classifyByPrototypes: ratio must be in (0, 1]");
  if (!(maxLabels >= 1)) throw new Error("classifyByPrototypes: maxLabels must be >= 1");
  if (!(dMax > 0)) throw new Error("classifyByPrototypes: dMax must be > 0");

  const valueOf = Array.isArray(vector)
    ? (key) => {
        const i = axisOrder ? axisOrder.indexOf(key) : -1;
        if (i < 0) throw new Error(`classifyByPrototypes: unknown axis "${key}"`);
        return vector[i];
      }
    : (key) => {
        if (!(key in vector)) throw new Error(`classifyByPrototypes: unknown axis "${key}"`);
        return vector[key];
      };
  if (Array.isArray(vector) && !axisOrder) {
    throw new Error("classifyByPrototypes: axisOrder is required for array vectors");
  }

  const entries = Object.entries(prototypes ?? {});
  if (!entries.length) return { labels: [], distance: null, outOfRange: true, nearest: [] };

  const scored = entries.map(([id, proto]) => {
    const axes = Object.entries(proto.axes ?? {});
    if (!axes.length) throw new Error(`classifyByPrototypes: prototype "${id}" has no axes`);
    let sum = 0;
    for (const [key, expected] of axes) {
      const diff = valueOf(key) - expected;
      sum += diff * diff;
    }
    return { id, distance: Math.sqrt(sum / axes.length) };
  });
  // Детерминированный порядок: по расстоянию, при равенстве — по id.
  scored.sort((a, b) => a.distance - b.distance || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const d1 = scored[0].distance;
  // Softmax(-d/T), устойчивый: сдвиг на min не меняет результат.
  const exps = scored.map((s) => Math.exp(-(s.distance - d1) / T));
  const total = exps.reduce((acc, e) => acc + e, 0);
  const weights = exps.map((e) => e / total);

  const outOfRange = d1 > dMax;
  const labels = [];
  if (!outOfRange) {
    for (let i = 0; i < scored.length && labels.length < maxLabels; i += 1) {
      if (weights[i] < ratio * weights[0]) break;
      labels.push({ id: scored[i].id, weight: weights[i] });
    }
  }

  return {
    labels,
    distance: d1,
    outOfRange,
    nearest: scored.slice(0, 3).map((s) => ({ id: s.id, distance: s.distance })),
  };
}