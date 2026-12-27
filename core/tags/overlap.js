/**
 * Метрика перекрытия наборов тегов — отдельно от метрик размерности (core/math/metrics.js).
 *
 * Работает только с множествами id тегов словаря. Взвешенный коэффициент
 * Жаккара: вес тега w = log(N / (1 + df)), где N — число размеченных объектов
 * (с непустым набором тегов), df — число таких объектов, где тег встречается.
 * Редкие теги весят больше, частые — меньше.
 */

/** Число размеченных объектов и частота каждого тега по массиву наборов тегов. */
export function tagFrequencies(tagLists) {
  const df = new Map();
  let n = 0;
  for (const list of tagLists) {
    if (!Array.isArray(list) || list.length === 0) continue;
    n += 1;
    for (const tag of new Set(list)) {
      df.set(tag, (df.get(tag) ?? 0) + 1);
    }
  }
  return { n, df };
}

/**
 * Веса тегов: Map id → w. Теги с df = 0 (не встретились) получают
 * максимальный вес log(N), но в объединение двух наборов они не попадают.
 */
export function buildTagWeights(tagLists) {
  const { n, df } = tagFrequencies(tagLists);
  const weights = new Map();
  for (const [tag, count] of df) {
    weights.set(tag, Math.log(n / (1 + count)));
  }
  return weights;
}

/**
 * Взвешенный Жаккар для двух наборов тегов.
 * Возвращает 0, если объединение пусто (сравнивать нечего).
 */
export function weightedJaccard(a, b, weights) {
  const setA = new Set(a ?? []);
  const setB = new Set(b ?? []);
  const union = new Set([...setA, ...setB]);
  if (union.size === 0) return 0;
  let inter = 0;
  let total = 0;
  for (const tag of union) {
    const w = weights.get(tag) ?? 0;
    total += w;
    if (setA.has(tag) && setB.has(tag)) inter += w;
  }
  return total > 0 ? inter / total : 0;
}

/** Перекрытие по набору записей { id, tags } с весами, посчитанными по этому же набору. */
export function overlapForPair(records, idA, idB) {
  const byId = new Map(records.map((g) => [g.id, g]));
  const a = byId.get(idA);
  const b = byId.get(idB);
  if (!a || !b) return null;
  const weights = buildTagWeights(records.map((g) => g.tags ?? []));
  return weightedJaccard(a.tags ?? [], b.tags ?? [], weights);
}