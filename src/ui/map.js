/**
 * Отрисовка карты на canvas.
 *
 * Слои рисуются в фиксированном порядке: жанровые центры → точки →
 * маркеры кластеров → гипотезы → подписи.
 *
 * Масштаб точки и маркера отражает человеко-часы активности («города»
 * и «деревни»), положение — только сходство правил. При отдалении
 * компактные группы сливаются в один маркер с суммой часов внутри,
 * при приближении постепенно распадаются на группы и отдельные точки.
 */

import { visibleIndices, genreCenters } from "./state.js";

/** Палитра: научный атлас, а не игровая витрина. */
export const PALETTE = {
  point: "#7dd3fc",
  pointDim: "#334766",
  pointNoData: "#4a5f82",
  pointSelected: "#fbbf24",
  neighborRing: "#6ee7f9",
  markerStroke: "rgba(110, 231, 249, 0.55)",
  hypothesis: "#f9a8d4",
  hypothesisStroke: "#c084fc",
  genreLabel: "rgba(196, 181, 253, 0.9)",
  label: "rgba(220, 228, 245, 0.92)",
};

/** Человеко-часы игры (0, если данных нет). */
export function hoursOf(game) {
  return game.activity?.hours ?? 0;
}

/**
 * Доля часов относительно максимума в шкале площадей (0..1).
 *
 * Радиус ∝ √часов, то есть ПЛОЩАДЬ круга пропорциональна часам:
 * двукратная разница в часах даёт ~1.4× радиуса — заметно даже среди
 * крупных «городов». Минимальный радиус сохраняет видимость малых игр.
 * Лог-шкала давала слишком слабое различие верхушки (2× часов ≈ 8% радиуса).
 */
export function hoursScale(hours, maxHours) {
  const hi = maxHours > 0 ? maxHours : 14_000_000_000;
  return Math.min(1, Math.sqrt(hours / hi));
}

/** Радиус отдельной точки по человеко-часам (площадь ∝ часам). */
export function pointRadius(hours, extent) {
  if (!hours) return 3.5;
  const maxHours = extent && extent[1] > 0 ? extent[1] : 14_000_000_000;
  return 3 + 19 * hoursScale(hours, maxHours);
}

/** Радиус маркера кластера: площадь ∝ суммарным часам относительно всех часов датасета. */
function markerRadius(totalHours, hoursTotal) {
  if (!totalHours) return 13;
  const total = hoursTotal > 0 ? hoursTotal : totalHours;
  return 10 + 36 * Math.min(1, Math.sqrt(totalHours / total));
}

/** Компактный формат часов для подписи внутри маркера: 500млн, 4.0млрд. */
export function formatHoursCompact(hours) {
  if (hours >= 1_000_000_000) return `${(hours / 1_000_000_000).toFixed(hours >= 10_000_000_000 ? 0 : 1)}млрд`;
  if (hours >= 1_000_000) return `${Math.round(hours / 1_000_000)}млн`;
  if (hours >= 1000) return `${Math.round(hours / 1000)}к`;
  return String(hours);
}

/** Перевод координат модели в экранные. */
export function makeTransform(state, width, height) {
  const scale = Math.min(width, height) * 0.42 * state.view.scale;
  const cx = width / 2 + state.view.x;
  const cy = height / 2 + state.view.y;
  return {
    toScreen: ([x, y]) => [cx + x * scale, cy - y * scale],
    toModel: (sx, sy) => [(sx - cx) / scale, -(sy - cy) / scale],
    scale,
  };
}

/**
 * Адаптивное слияние точек в маркеры по дереву Уорда.
 *
 * Состав групп определяется сходством в 22-мерном пространстве (дерево),
 * а решение «слить или раскрыть» — тем, насколько компактна группа на
 * экране: если её разброс меньше маркера, который её представляет,
 * группа сливается. При приближении разброс растёт и группы распадаются.
 *
 * @returns {{markers: object[], points: number[]}} маркеры и отдельные точки
 */
export function computeMarkers(state, width, height) {
  const t = makeTransform(state, width, height);
  const visible = visibleIndices(state);
  const markers = [];
  const points = [];

  if (!state.layers.clusters) return { markers, points: visible };

  const visibleSet = new Set(visible);
  const { model } = state;
  const { tree } = model;
  if (tree.root < 0) return { markers, points };

  const byId = new Map(tree.nodes.map((node) => [node.id, node]));

  const walk = (id) => {
    const node = byId.get(id);
    const members = (node ? node.members : [id]).filter((i) => visibleSet.has(i));
    if (members.length === 0) return;
    if (members.length === 1) {
      points.push(members[0]);
      return;
    }

    const pts = members.map((i) => t.toScreen(state.coords[i]));
    const cx = pts.reduce((acc, p) => acc + p[0], 0) / pts.length;
    const cy = pts.reduce((acc, p) => acc + p[1], 0) / pts.length;
    let spread = 0;
    for (const [px, py] of pts) spread = Math.max(spread, Math.hypot(px - cx, py - cy));

    const totalHours = members.reduce((acc, i) => acc + hoursOf(model.games[i]), 0);
    const radius = markerRadius(totalHours, model.hoursTotal);

    if (!node || spread + 6 <= Math.max(radius, 30)) {
      markers.push({
        members,
        x: cx,
        y: cy,
        radius,
        hours: totalHours,
        height: node ? node.height : 0,
      });
      return;
    }

    for (const child of node.children) walk(child);
  };

  walk(tree.root);
  return { markers, points };
}

/** Основная отрисовка. */
export function renderMap(ctx, state, width, height, hypotheses = []) {
  const { model } = state;
  const t = makeTransform(state, width, height);

  ctx.clearRect(0, 0, width, height);

  const { markers, points } = computeMarkers(state, width, height);

  // Жанровые подписи-ориентиры — фон, поверх них точки и подписи игр.
  drawGenreLabels(ctx, state, t);

  const selected = state.selection?.type === "game" ? state.selection.index : null;
  const neighborSet = selected !== null ? new Set(model.neighbors[selected].slice(0, 5)) : null;

  // Отдельные точки: размер — по человеко-часам.
  for (const index of points) {
    const [sx, sy] = t.toScreen(state.coords[index]);
    if (sx < -60 || sy < -60 || sx > width + 60 || sy > height + 60) continue;

    const game = model.games[index];
    const hours = hoursOf(game);
    const isSelected = index === selected;
    const isNeighbor = neighborSet?.has(index);
    const dimmed = neighborSet && !isSelected && !isNeighbor;

    let color = hours ? PALETTE.point : PALETTE.pointNoData;
    if (dimmed) color = PALETTE.pointDim;

    let radius = pointRadius(hours, model.hoursExtent);
    if (isSelected) radius += 3;
    else if (isNeighbor) radius += 1.5;

    if (isNeighbor) {
      ctx.beginPath();
      ctx.arc(sx, sy, radius + 4, 0, Math.PI * 2);
      ctx.strokeStyle = PALETTE.neighborRing;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(sx, sy, radius, 0, Math.PI * 2);
    ctx.fillStyle = isSelected ? PALETTE.pointSelected : color;
    ctx.fill();

    if (isSelected) {
      ctx.beginPath();
      ctx.arc(sx, sy, radius + 6, 0, Math.PI * 2);
      ctx.strokeStyle = PALETTE.pointSelected;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
  }

  // Маркеры слитых групп: внутри — суммарные человеко-часы.
  for (const marker of markers) drawMarker(ctx, marker);

  // Гипотетические системы — визуально отличимы от существующих игр.
  if (state.layers.hypotheses && hypotheses.length) {
    for (const hyp of hypotheses) {
      if (!hyp.coords) continue;
      const [sx, sy] = t.toScreen(hyp.coords);
      ctx.beginPath();
      ctx.arc(sx, sy, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = PALETTE.hypothesis;
      ctx.globalAlpha = 0.85;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = PALETTE.hypothesisStroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  // Подписи: при приближении — все отдельные точки, иначе выбранные и соседи.
  if (state.view.scale > 1.6 || selected !== null) {
    drawLabels(ctx, state, t, points, selected, neighborSet);
  }

  return { markers, points };
}

/** Маркер слитой группы: мягкая заливка, размер и число — по часам. */
function drawMarker(ctx, marker) {
  const { x, y, radius, hours, members } = marker;

  const gradient = ctx.createRadialGradient(x, y, radius * 0.2, x, y, radius);
  gradient.addColorStop(0, "rgba(110, 231, 249, 0.30)");
  gradient.addColorStop(1, "rgba(110, 231, 249, 0.08)");

  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.strokeStyle = PALETTE.markerStroke;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (hours > 0) {
    ctx.font = `600 ${radius >= 20 ? 11 : 9}px ui-monospace, monospace`;
    ctx.fillStyle = "rgba(220, 228, 245, 0.95)";
    ctx.fillText(formatHoursCompact(hours), x, y);
  } else {
    // Данных об активности нет — показываем число систем.
    ctx.font = "10px ui-monospace, monospace";
    ctx.fillStyle = "rgba(128, 144, 176, 0.9)";
    ctx.fillText(String(members.length), x, y);
  }
  ctx.textBaseline = "alphabetic";
}

/**
 * Жанры — просто ориентиры: крупная подпись над якорной игрой жанра,
 * без кругов и границ. Жанры не ограничивают расположение игр.
 */
function drawGenreLabels(ctx, state, t) {
  if (!state.layers.genreLabels) return;
  const centers = genreCenters(state);

  ctx.font = "600 16px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  for (const center of centers) {
    const [sx, sy] = t.toScreen([center.x, center.y]);
    const ly = sy - 18;
    const w = ctx.measureText(center.genre).width;

    ctx.fillStyle = "rgba(7, 11, 20, 0.55)";
    ctx.fillRect(sx - w / 2 - 6, ly - 11, w + 12, 22);

    ctx.fillStyle = PALETTE.genreLabel;
    ctx.fillText(center.genre, sx, ly);
  }

  ctx.textBaseline = "alphabetic";
}

/**
 * Подписи игр: по центру точки, на тёмной подложке — иначе белый
 * текст сливается с голубыми кружками. При приближении подписываются
 * все отдельно стоящие точки, а не только выбранные.
 */
function drawLabels(ctx, state, t, points, selected, neighborSet) {
  const { model } = state;
  ctx.font = "12px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const labeled = new Set();
  if (selected !== null) labeled.add(selected);
  if (neighborSet) for (const i of neighborSet) labeled.add(i);

  if (state.view.scale > 1.6) {
    for (const i of points) labeled.add(i);
  }

  for (const index of labeled) {
    const [sx, sy] = t.toScreen(state.coords[index]);
    const text = model.games[index].title;
    const w = ctx.measureText(text).width;
    const padX = 5;
    const h = 17;

    ctx.fillStyle = "rgba(7, 11, 20, 0.85)";
    ctx.fillRect(sx - w / 2 - padX, sy - h / 2, w + padX * 2, h);

    ctx.fillStyle = index === selected ? PALETTE.label : "rgba(220, 228, 245, 0.88)";
    ctx.fillText(text, sx, sy);
  }

  ctx.textBaseline = "alphabetic";
}

/** Поиск ближайшей точки к экранной позиции. */
export function pickPoint(state, sx, sy, width, height, hypotheses = []) {
  const t = makeTransform(state, width, height);
  const { points } = computeMarkers(state, width, height);
  const { model } = state;

  let best = null;
  let bestDist = Infinity;

  for (const index of points) {
    const [px, py] = t.toScreen(state.coords[index]);
    const capture = pointRadius(hoursOf(model.games[index]), model.hoursExtent) + 6;
    const d = Math.hypot(px - sx, py - sy);
    if (d < capture && d < bestDist) {
      bestDist = d;
      best = { type: "game", index };
    }
  }

  // Гипотезы имеют приоритет при совпадении.
  for (const hyp of hypotheses) {
    if (!hyp.coords) continue;
    const [px, py] = t.toScreen(hyp.coords);
    const d = Math.hypot(px - sx, py - sy);
    if (d < 12 && d < bestDist) {
      bestDist = d;
      best = { type: "hypothesis", index: hyp.index };
    }
  }

  return best;
}

/** Поиск маркера слитой группы под курсором (для раскрытия содержимого). */
export function pickCluster(state, sx, sy, width, height) {
  const { markers } = computeMarkers(state, width, height);

  let best = null;
  let bestDist = Infinity;
  for (const marker of markers) {
    const d = Math.hypot(marker.x - sx, marker.y - sy);
    if (d <= marker.radius + 2 && d < bestDist) {
      bestDist = d;
      best = marker;
    }
  }
  return best;
}