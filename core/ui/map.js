/**
 * Отрисовка карты на canvas.
 *
 * Слои рисуются в фиксированном порядке: посев пространства (фон) →
 * ориентиры групп → точки → маркеры кластеров → гипотезы → подписи.
 *
 * Масштаб точки и маркера отражает метрику размера домена, положение —
 * только сходство профилей. При отдалении компактные группы сливаются
 * в один маркер с суммой значений внутри, при приближении постепенно
 * распадаются на группы и отдельные точки.
 */

import { visibleIndices, groupCenters } from "./state.js";
import { formatHoursCompact } from "./format.js";

/** Палитра: научный атлас, а не витрина развлечений. */
export const PALETTE = {
  point: "#7dd3fc",
  pointNoData: "#4a5f82",
  pointSelected: "#fbbf24",
  markerStroke: "rgba(110, 231, 249, 0.55)",
  hypothesis: "#f9a8d4",
  hypothesisStroke: "#c084fc",
  groupLabel: "rgba(196, 181, 253, 0.9)",
  label: "rgba(220, 228, 245, 0.92)",
  // Посев пространства: зелёный — отдельный от объектов и гипотез.
  space: "#86efac",
  spaceSelected: "#bbf7d0",
  spaceOutline: "rgba(134, 239, 172, 0.35)",
  // Цвет точки посева — противоречия её профиля: от зелёного (нет
  // противоречий) через жёлтый к красному (много противоречий).
  spaceTension: [
    [134, 239, 172], // зелёный
    [217, 249, 157], // жёлто-зелёный
    [253, 224, 71], // жёлтый
    [251, 146, 60], // оранжевый
    [248, 113, 113], // красный
  ],
  // Четыре уровня яркости: точка тем дальше от известных объектов,
  // тем ярче — «новые земли». Уровни фиксированы, чтобы за кадр
  // менялся только fillStyle, а не на каждую точку.
  spaceAlpha: [0.15, 0.32, 0.52, 0.80],
};

/**
 * Заливка точки посева: цвет — уровень противоречий, альфа — уровень
 * новизны (дальности от известных объектов).
 */
export function spaceFill(tensionLevel, noveltyLevel) {
  const c = PALETTE.spaceTension[tensionLevel];
  const a = PALETTE.spaceAlpha[noveltyLevel];
  return `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`;
}

/** Метрика размера объекта из манифеста (0, если данных нет). */
export function sizeOf(item, state) {
  const field = state?.model?.sizeField;
  if (!field) return 0;
  return field.split(".").reduce((acc, key) => (acc == null ? undefined : acc[key]), item) ?? 0;
}

/** Порог масштаба, при котором подписываются все точки: на touch-экранах раньше. */
function labelZoom(state) {
  return state.isTouch ? 1.15 : 1.6;
}

/** Кегль ориентиров групп: на узких экранах и при отдалении — мельче. */
function groupFontSize(t) {
  return Math.round(Math.max(11, Math.min(16, t.scale / 12)));
}

/**
 * Доля часов относительно максимума в шкале площадей (0..1).
 *
 * Радиус ∝ √значения, то есть ПЛОЩАДЬ круга пропорциональна значению:
 * двукратная разница даёт ~1.4× радиуса — заметно даже среди крупных
 * «городов». Минимальный радиус сохраняет видимость малых объектов.
 * Лог-шкала давала слишком слабое различие верхушки (2× ≈ 8% радиуса).
 */
export function hoursScale(hours, maxHours) {
  const hi = maxHours > 0 ? maxHours : 14_000_000_000;
  return Math.min(1, Math.sqrt(hours / hi));
}

/** Радиус отдельной точки по метрике размера (площадь ∝ значению). */
export function pointRadius(hours, extent) {
  if (!hours) return 3.5;
  const maxHours = extent && extent[1] > 0 ? extent[1] : 14_000_000_000;
  return 3 + 19 * hoursScale(hours, maxHours);
}

/** Радиус маркера кластера: площадь ∝ суммарному значению относительно всех значений датасета. */
function markerRadius(totalHours, hoursTotal) {
  if (!totalHours) return 13;
  const total = hoursTotal > 0 ? hoursTotal : totalHours;
  return 10 + 36 * Math.min(1, Math.sqrt(totalHours / total));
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

  // Дерево Уорда построено в исходном пространстве и в пространстве тегов
  // неприменимо: там все видимые объекты показываются отдельными точками.
  if (state.mapMode === "tags") return { markers, points: visible };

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

    const totalHours = members.reduce((acc, i) => acc + sizeOf(model.items[i], state), 0);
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
export function renderMap(ctx, state, width, height, hypotheses = [], spacePoints = null) {
  const { model } = state;
  const t = makeTransform(state, width, height);

  ctx.clearRect(0, 0, width, height);

  // Посев пространства — фоновая «пыль» под всеми слоями карты.
  // В пространстве тегов посев и гипотезы (исходное пространство) скрыты.
  if (spacePoints && state.mapMode === "rules") drawSpacePoints(ctx, state, t, width, height, spacePoints);

  const { markers, points } = computeMarkers(state, width, height);

  // Подписи ориентиров групп — фон, поверх них точки и подписи объектов.
  // Прямоугольники плашек запоминаются: подписи объектов обходят их.
  const groupRects = groupLabelRects(ctx, state, t);
  drawGroupLabels(ctx, state, t, groupRects);

  const selected = state.selection?.type === "item" ? state.selection.index : null;

  // Отдельные точки: размер — по метрике размера. Все объекты всегда
  // голубые, выбранный — выделен цветом и кольцом (ближайшие не
  // подсвечиваем и не приглушаем остальные: так карта остаётся читаемой).
  for (const index of points) {
    if (index === selected) continue;
    const [sx, sy] = t.toScreen(state.coords[index]);
    if (sx < -60 || sy < -60 || sx > width + 60 || sy > height + 60) continue;

    const hours = sizeOf(model.items[index], state);
    const color = hours ? PALETTE.point : PALETTE.pointNoData;
    const radius = pointRadius(hours, model.hoursExtent);

    ctx.beginPath();
    ctx.arc(sx, sy, radius, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }

  // Маркеры слитых групп: внутри — суммарное значение метрики.
  // Числа не должны налепать друг на друга в плотных группах: подпись
  // оставляем крупнейшим маркерам, остальным — только круг.
  const withText = new Set();
  const textRects = [];
  for (const marker of markers.slice().sort((a, b) => b.hours - a.hours)) {
    const label = marker.hours > 0 ? formatHoursCompact(marker.hours) : String(marker.members.length);
    ctx.font = `600 ${marker.radius >= 20 ? 11 : 9}px ui-monospace, monospace`;
    const w = ctx.measureText(label).width;
    const rect = { x0: marker.x - w / 2 - 2, y0: marker.y - 7, x1: marker.x + w / 2 + 2, y1: marker.y + 7 };
    if (textRects.some((k) => rect.x0 < k.x1 && rect.x1 > k.x0 && rect.y0 < k.y1 && rect.y1 > k.y0)) continue;
    textRects.push(rect);
    withText.add(marker);
  }
  for (const marker of markers) drawMarker(ctx, marker, withText.has(marker));

  // Выбранный объект — поверх маркеров: при отдалении он может попасть
  // внутрь слитой группы, но выделение должно быть видно всегда.
  if (selected !== null) drawSelectedItem(ctx, state, t, selected);

  // Гипотетические объекты — визуально отличимы от существующих.
  if (state.mapMode === "rules" && state.layers.hypotheses && hypotheses.length) {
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

    // Выбранная гипотеза — вторым кольцом, как выбранный объект.
    if (state.selection?.type === "hypothesis") {
      const selectedHyp = hypotheses.find((hyp) => hyp.index === state.selection.index && hyp.coords);
      if (selectedHyp) drawSelectedHypothesis(ctx, t, selectedHyp);
    }
  }

  // Подписи: при приближении — все отдельные точки, иначе только выбранная.
  // На сенсорных экранах подписи появляются раньше: точки мельче относительно
  // пальца, и без названий карту не прочитать.
  if (state.view.scale > labelZoom(state) || selected !== null) {
    drawLabels(ctx, state, t, points, selected, groupRects);
  } else {
    labelHits.length = 0;
  }

  return { markers, points };
}

/** Выбранная гипотеза: розовая точка с внешним кольцом выделения. */
function drawSelectedHypothesis(ctx, t, hypothesis) {
  const [sx, sy] = t.toScreen(hypothesis.coords);
  ctx.beginPath();
  ctx.arc(sx, sy, 4.5 + 6, 0, Math.PI * 2);
  ctx.strokeStyle = PALETTE.pointSelected;
  ctx.lineWidth = 1.6;
  ctx.stroke();
}

/** Выбранный объект: жёлтая точка с кольцом поверх всех слоёв карты. */
function drawSelectedItem(ctx, state, t, index) {
  const { model } = state;
  const [sx, sy] = t.toScreen(state.coords[index]);
  const radius = pointRadius(sizeOf(model.items[index], state), model.hoursExtent) + 3;

  ctx.beginPath();
  ctx.arc(sx, sy, radius, 0, Math.PI * 2);
  ctx.fillStyle = PALETTE.pointSelected;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(sx, sy, radius + 6, 0, Math.PI * 2);
  ctx.strokeStyle = PALETTE.pointSelected;
  ctx.lineWidth = 1.6;
  ctx.stroke();
}

/**
 * Посев пространства: контур всего пространства и облако посеянных точек.
 *
 * Контур — выпуклая оболочка того, что показано: объектов и посеянных
 * точек вместе. Профили посева собираются плотнее к середине облака,
 * края разрежены.
 *
 * Яркость точки задаётся новизной (расстоянием до ближайшего объекта
 * в исходном пространстве): чем дальше от известных объектов, тем ярче.
 */
function drawSpacePoints(ctx, state, t, width, height, sp) {
  // Контур всего пространства.
  if (sp.outline?.length >= 3) {
    ctx.beginPath();
    for (let i = 0; i < sp.outline.length; i += 1) {
      const [sx, sy] = t.toScreen(sp.outline[i]);
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.closePath();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = PALETTE.spaceOutline;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Облако: точки сгруппированы по (цвет противоречий × яркость новизны)
  // — drawOrder отсортирован по группе, поэтому fillStyle меняется
  // несколько раз за кадр, а не на каждую точку.
  const starts = sp.bucketStarts;
  const fills = sp.bucketFills;
  if (starts && fills) {
    for (let g = 0; g < fills.length; g += 1) {
      ctx.fillStyle = fills[g];
      for (let j = starts[g]; j < starts[g + 1]; j += 1) {
        const i = sp.drawOrder[j];
        if (spacePointHidden(state, sp, i)) continue;
        const [sx, sy] = t.toScreen([sp.coords[i * 2], sp.coords[i * 2 + 1]]);
        if (sx < -4 || sy < -4 || sx > width + 4 || sy > height + 4) continue;
        ctx.fillRect(sx - 1, sy - 1, 2, 2);
      }
    }
  }

  // Выбранная точка посева — кольцо-маркер поверх облака.
  const selection = state.selection;
  if (
    selection?.type === "space" &&
    selection.index < sp.count &&
    !spacePointHidden(state, sp, selection.index)
  ) {
    const [sx, sy] = t.toScreen([sp.coords[selection.index * 2], sp.coords[selection.index * 2 + 1]]);
    ctx.beginPath();
    ctx.arc(sx, sy, 7, 0, Math.PI * 2);
    ctx.strokeStyle = PALETTE.spaceSelected;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(sx, sy, 2.5, 0, Math.PI * 2);
    ctx.fillStyle = PALETTE.spaceSelected;
    ctx.fill();
  }
}

/** Скрыта ли точка посева фильтром противоречий лаборатории. */
function spacePointHidden(state, sp, index) {
  const lab = state.lab;
  return Boolean(lab?.excludeConflicted) && sp.tensionSum[index] > lab.conflictThreshold;
}

/** Маркер слитой группы: мягкая заливка, размер и число — по метрике. */
function drawMarker(ctx, marker, showText = true) {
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

  if (showText) {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (hours > 0) {
      ctx.font = `600 ${radius >= 20 ? 11 : 9}px ui-monospace, monospace`;
      ctx.fillStyle = "rgba(220, 228, 245, 0.95)";
      ctx.fillText(formatHoursCompact(hours), x, y);
    } else {
      // Значения метрики нет — показываем число объектов.
      ctx.font = "10px ui-monospace, monospace";
      ctx.fillStyle = "rgba(128, 144, 176, 0.9)";
      ctx.fillText(String(members.length), x, y);
    }
    ctx.textBaseline = "alphabetic";
  }
}

/**
 * Группы — просто ориентиры: крупная подпись над якорным объектом группы,
 * без кругов и границ. Группы не ограничивают расположение объектов.
 */
function drawGroupLabels(ctx, state, t, rects) {
  if (!rects) return;

  ctx.font = `600 ${groupFontSize(t)}px system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  for (const r of rects) {
    ctx.fillStyle = "rgba(7, 11, 20, 0.55)";
    ctx.fillRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);

    ctx.fillStyle = PALETTE.groupLabel;
    ctx.fillText(r.group, r.sx, r.ly);
  }

  ctx.textBaseline = "alphabetic";
}

/**
 * Прямоугольники плашек групп (пусто, если слой выключен).
 * Общие для отрисовки групп и для обхода их подписями объектов:
 * иначе подпись объекта, нарисованная поверх, перекрывает ориентир.
 */
export function groupLabelRects(ctx, state, t) {
  if (!state.layers.groupLabels) return [];
  const centers = groupCenters(state);

  ctx.font = `600 ${groupFontSize(t)}px system-ui, sans-serif`;

  const out = [];
  for (const center of centers) {
    const [sx, sy] = t.toScreen([center.x, center.y]);
    const ly = sy - 18;
    const w = ctx.measureText(center.group).width;
    out.push({ group: center.group, count: center.count, sx, ly, x0: sx - w / 2 - 6, y0: ly - 11, x1: sx + w / 2 + 6, y1: ly + 11 });
  }

  // Подписи ориентиров не должны налепать друг на друга: оставляем
  // крупнейшие, пересекающиеся с уже оставленными пропускаем.
  out.sort((a, b) => b.count - a.count);
  const kept = [];
  for (const r of out) {
    if (kept.some((k) => r.x0 < k.x1 && r.x1 > k.x0 && r.y0 < k.y1 && r.y1 > k.y0)) continue;
    kept.push(r);
  }
  return kept;
}

/**
 * Подписи объектов: на тёмной подложке рядом с точкой — иначе белый текст
 * сливается с голубыми кружками. При приближении подписываются все
 * отдельно стоящие точки.
 *
 * Плашки не должны накрывать друг друга и ориентиры групп: у каждой
 * подписи позиции-кандидаты — четыре стороны точки, второе кольцо
 * выше/ниже (за плашкой соседа, занявшей сторону) и четыре диагонали;
 * берётся первая свободная. Приоритет — выбранный объект, затем
 * крупнейшие по метрике. Совпадающие точки подписываются одной группой
 * раньше остальных: иначе соседняя крупная точка занимает единственную
 * свободную сторону и название второго объекта пропадает (жалоба:
 * фильтр «wa» — Warcraft I пропадал, оставался только Warcraft II;
 * ориентир группы над точкой закрывал обе стороны пары).
 * Если свободного места нет, подпись пропускается (кроме выбранного
 * объекта — он виден всегда).
 */
export function drawLabels(ctx, state, t, points, selected, groupRects = []) {
  const { model } = state;
  ctx.font = "12px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  labelHits.length = 0;

  const labeled = [];
  if (selected !== null) labeled.push(selected);
  if (state.view.scale > labelZoom(state)) {
    for (const i of points) if (i !== selected) labeled.push(i);
  }
  labeled.sort((a, b) => {
    if (a === selected) return -1;
    if (b === selected) return 1;
    return sizeOf(model.items[b], state) - sizeOf(model.items[a], state) || a - b;
  });

  // Совпадающие на экране точки — одной группой, в порядке приоритета.
  const screen = new Map(labeled.map((i) => [i, t.toScreen(state.coords[i])]));
  const groups = [];
  for (const i of labeled) {
    const [x, y] = screen.get(i);
    const group = groups.find((g) => {
      const [gx, gy] = screen.get(g[0]);
      return Math.hypot(x - gx, y - gy) < 2;
    });
    if (group) group.push(i);
    else groups.push([i]);
  }
  const ordered = [];
  for (const g of groups) if (g.length > 1 || g[0] === selected) ordered.push(...g);
  for (const g of groups) if (g.length === 1 && g[0] !== selected) ordered.push(g[0]);

  const placed = [...groupRects];
  const hits = (r) => placed.some((k) => r.x0 < k.x1 && r.x1 > k.x0 && r.y0 < k.y1 && r.y1 > k.y0);

  for (const index of ordered) {
    const [sx, sy] = screen.get(index);
    const text = model.items[index].title;
    const w = ctx.measureText(text).width;
    const padX = 5;
    const h = 17;
    const hw = w / 2 + padX;

    const radius = pointRadius(sizeOf(model.items[index], state), model.hoursExtent) + (index === selected ? 3 : 0);
    const gap = radius + 4;
    const diag = (gap + hw) * Math.SQRT1_2;
    const candidates = [
      [sx, sy - gap - h / 2],
      [sx, sy + gap + h / 2],
      [sx + gap + hw, sy],
      [sx - gap - hw, sy],
      [sx, sy - gap - h / 2 - h - 4],
      [sx, sy + gap + h / 2 + h + 4],
      [sx + diag, sy - diag],
      [sx + diag, sy + diag],
      [sx - diag, sy + diag],
      [sx - diag, sy - diag],
    ];
    const rectAt = ([lx, ly]) => ({ x0: lx - hw, y0: ly - h / 2, x1: lx + hw, y1: ly + h / 2 });

    let spot = null;
    for (const c of candidates) {
      if (!hits(rectAt(c))) {
        spot = c;
        break;
      }
    }
    if (!spot) {
      if (index !== selected) continue;
      spot = candidates[0];
    }

    const rect = rectAt(spot);
    placed.push(rect);
    labelHits.push({ index, ...rect });
    ctx.fillStyle = "rgba(7, 11, 20, 0.85)";
    ctx.fillRect(rect.x0, rect.y0, rect.x1 - rect.x0, rect.y1 - rect.y0);

    ctx.fillStyle = index === selected ? PALETTE.label : "rgba(220, 228, 245, 0.88)";
    ctx.fillText(text, spot[0], spot[1]);
  }

  ctx.textBaseline = "alphabetic";
  return labelHits;
}

// Плашки подписей последнего кадра: клик по имени выделяет тот же объект,
// что и клик по кружку (у совпадающих точек кружок один, а имён два).
let labelHits = [];

/** Выбор объекта кликом по плашке его подписи; иначе null. */
export function pickLabel(sx, sy) {
  for (let i = labelHits.length - 1; i >= 0; i -= 1) {
    const r = labelHits[i];
    if (sx >= r.x0 && sx <= r.x1 && sy >= r.y0 && sy <= r.y1) return { type: "item", index: r.index };
  }
  return null;
}

/** Поиск ближайшей точки к экранной позиции. */
export function pickPoint(state, sx, sy, width, height, hypotheses = [], spacePoints = null) {
  const t = makeTransform(state, width, height);
  const { points } = computeMarkers(state, width, height);
  const { model } = state;

  let best = null;
  let bestDist = Infinity;

  for (const index of points) {
    const [px, py] = t.toScreen(state.coords[index]);
    const capture = pointRadius(sizeOf(model.items[index], state), model.hoursExtent) + (state.isTouch ? 12 : 6);
    const d = Math.hypot(px - sx, py - sy);
    if (d < capture && d < bestDist) {
      bestDist = d;
      best = { type: "item", index };
    }
  }

  // Гипотезы имеют приоритет при совпадении (только в пространстве профилей).
  if (state.mapMode === "rules") {
    for (const hyp of hypotheses) {
      if (!hyp.coords) continue;
      const [px, py] = t.toScreen(hyp.coords);
      const d = Math.hypot(px - sx, py - sy);
      if (d < (state.isTouch ? 18 : 12) && d < bestDist) {
        bestDist = d;
        best = { type: "hypothesis", index: hyp.index };
      }
    }
  }

  // Точки посева — только если не попали в объект или гипотезу (и только в профилях).
  if (state.mapMode === "rules" && spacePoints && !best) {
    for (let i = 0; i < spacePoints.count; i += 1) {
      if (spacePointHidden(state, spacePoints, i)) continue;
      const [px, py] = t.toScreen([spacePoints.coords[i * 2], spacePoints.coords[i * 2 + 1]]);
      const d = Math.hypot(px - sx, py - sy);
      if (d < (state.isTouch ? 14 : 8) && d < bestDist) {
        bestDist = d;
        best = { type: "space", index: i };
      }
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