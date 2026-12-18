/**
 * Иерархическая кластеризация агломеративным методом Уорда
 * в ИСХОДНОМ 22-мерном пространстве.
 *
 * Ключевое требование проекта: кластеры формируются по сходству игровых
 * систем в многомерном пространстве профилей, а не по близости 2D-точек
 * на экране. Поэтому на вход подаются векторы профилей, а не координаты.
 *
 * Результат — дерево кластеров, которое можно раскрывать по мере
 * приближения карты (адаптивное объединение точек).
 */

/**
 * Построение дерева Уорда.
 *
 * Формула инкрементального обновления расстояния между кластерами:
 *   d(i∪j, k)² = ((ni+nk)*d(i,k)² + (nj+nk)*d(j,k)² - nk*d(i,j)²) / (ni+nj+nk)
 *
 * @param {number[][]} vectors векторы профилей
 * @param {object} options maxClusters — верхняя граница числа кластеров
 * @returns {{root:number, nodes:object[]}} дерево кластеров
 */
export function buildWardTree(vectors) {
  const n = vectors.length;
  if (n === 0) return { root: -1, nodes: [] };
  if (n === 1) {
    return { root: 0, nodes: [{ id: 0, children: null, members: [0], height: 0, size: 1 }] };
  }

  // Квадраты расстояний между исходными точками.
  const base = new Float64Array(n * n);
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      let sum = 0;
      for (let d = 0; d < vectors[i].length; d += 1) {
        const delta = vectors[i][d] - vectors[j][d];
        sum += delta * delta;
      }
      base[i * n + j] = sum;
      base[j * n + i] = sum;
    }
  }

  const nodes = [];
  const members = Array.from({ length: n }, (_, i) => [i]);
  const sizes = new Array(n).fill(1);

  // Активные кластеры: id исходной точки или нового узла.
  let active = Array.from({ length: n }, (_, i) => i);
  let D = base;
  let dim = n;

  while (active.length > 1) {
    // Поиск минимальной пары среди активных кластеров.
    let best = null;
    for (let a = 0; a < active.length; a += 1) {
      for (let b = a + 1; b < active.length; b += 1) {
        const v = D[a * dim + b];
        if (best === null || v < best.value) best = { value: v, a, b };
      }
    }
    if (!best) break;

    const idA = active[best.a];
    const idB = active[best.b];
    const newId = n + nodes.length;

    const ni = sizes[idA];
    const nj = sizes[idB];
    const dij = D[best.a * dim + best.b];

    const merged = members[idA].concat(members[idB]);
    members.push(merged);
    sizes.push(ni + nj);

    const height = Math.sqrt(Math.max(best.value, 0) / 2);
    nodes.push({ id: newId, children: [idA, idB], members: merged, height, size: ni + nj });

    // Инкрементальное обновление расстояний к новому кластеру.
    const newRow = new Map();
    for (let k = 0; k < active.length; k += 1) {
      const idK = active[k];
      if (idK === idA || idK === idB) continue;
      const nk = sizes[idK];
      const dik = D[best.a * dim + k];
      const djk = D[best.b * dim + k];
      newRow.set(idK, ((ni + nk) * dik + (nj + nk) * djk - nk * dij) / (ni + nj + nk));
    }

    const nextActive = active.filter((id) => id !== idA && id !== idB);
    nextActive.push(newId);

    const nextDim = nextActive.length;
    const ND = new Float64Array(nextDim * nextDim);
    // Позиции в СТАРОЙ матрице D (до удаления двух слитых кластеров).
    const oldPos = new Map(active.map((id, i) => [id, i]));

    for (let x = 0; x < nextDim; x += 1) {
      for (let y = x + 1; y < nextDim; y += 1) {
        const idX = nextActive[x];
        const idY = nextActive[y];
        let value;
        if (idX === newId) value = newRow.get(idY) ?? 0;
        else if (idY === newId) value = newRow.get(idX) ?? 0;
        else value = D[oldPos.get(idX) * dim + oldPos.get(idY)];
        ND[x * nextDim + y] = value;
        ND[y * nextDim + x] = value;
      }
    }

    D = ND;
    dim = nextDim;
    active = nextActive;
  }

  const root = active[0];
  return { root, nodes };
}

/**
 * Срез дерева на заданную высоту: список кластеров уровня.
 *
 * @param {{root:number, nodes:object[]}} tree дерево Уорда
 * @param {number} height пороговая высота слияния
 */
export function sliceAtHeight(tree, height) {
  const { root, nodes } = tree;
  if (root < 0) return [];

  const byId = new Map(nodes.map((node) => [node.id, node]));
  const clusters = [];

  const walk = (id) => {
    const node = byId.get(id);
    if (!node) {
      // Лист дерева — одиночная игровая система.
      clusters.push({ height: 0, members: [id] });
      return;
    }
    if (node.height <= height) {
      clusters.push({ height: node.height, members: node.members });
    } else {
      for (const child of node.children) walk(child);
    }
  };
  walk(root);

  return clusters;
}

/** Высота, на которой число кластеров впервые становится <= target. */
export function heightForClusterCount(tree, target) {
  const { root, nodes } = tree;
  if (root < 0) return 0;
  if (!nodes.length) return 0;
  const byId = new Map(nodes.map((node) => [node.id, node]));

  const countAt = (height) => {
    let count = 0;
    const walk = (id) => {
      const node = byId.get(id);
      if (!node) {
        count += 1;
        return;
      }
      if (node.height <= height) count += 1;
      else {
        walk(node.children[0]);
        walk(node.children[1]);
      }
    };
    walk(root);
    return count;
  };

  let lo = 0;
  let hi = 0;
  for (const node of nodes) if (node.height > hi) hi = node.height;
  for (let i = 0; i < 40; i += 1) {
    const mid = (lo + hi) / 2;
    if (countAt(mid) > target) lo = mid;
    else hi = mid;
  }
  return hi;
}