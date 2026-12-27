/**
 * Ввод на карте: масштаб колесом/щипком/кнопками, панорама и выбор
 * тапом или кликом по точке, подписи или слитой группе.
 */

import { makeTransform, pickLabel, pickPoint, pickCluster } from "./map.js";
import { session } from "./session.js";

/**
 * @param {HTMLCanvasElement} canvas
 * @param {object} state состояние приложения
 * @param {{renderInspector:Function, requestRender:Function}} callbacks
 */
export function bindCanvasInput(canvas, state, callbacks) {
  const { renderInspector, requestRender } = callbacks;

  // Масштаб с центрированием на курсоре или на середине щипка.
  const zoomAt = (clientX, clientY, factor) => {
    const rect = canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;

    const before = makeTransform(state, canvas.clientWidth, canvas.clientHeight).toModel(mx, my);
    state.view.scale = Math.min(40, Math.max(0.35, state.view.scale * factor));
    const after = makeTransform(state, canvas.clientWidth, canvas.clientHeight).toModel(mx, my);

    // Компенсация смещения, чтобы точка под курсором не уезжала.
    const t = makeTransform(state, canvas.clientWidth, canvas.clientHeight);
    state.view.x += (after[0] - before[0]) * t.scale;
    state.view.y -= (after[1] - before[1]) * t.scale;
    requestRender();
  };

  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      zoomAt(event.clientX, event.clientY, event.deltaY < 0 ? 1.12 : 1 / 1.12);
    },
    { passive: false },
  );

  // Панорама, щипок (масштаб двумя пальцами) и выбор тапом/кликом.
  const pointers = new Map();
  let dragging = false;
  let moved = false;
  let lastX = 0;
  let lastY = 0;
  let startX = 0;
  let startY = 0;
  let pinchDist = 0;
  let pinchMid = null;
  // Палец дрожит сильнее курсора: тапом считаем движение в пределах допуска.
  const tapSlop = state.isTouch ? 8 : 3;

  const tapPick = (event) => {
    const rect = canvas.getBoundingClientRect();
    const mx = event.clientX - rect.left;
    const my = event.clientY - rect.top;

    // Клик по имени выделяет объект даже если кружок перекрыт соседней
    // плашкой: читаем то, по чему кликнули.
    const labelHit = pickLabel(mx, my);
    if (labelHit) {
      state.selection = labelHit;
      renderInspector();
      requestRender();
      return;
    }

    const hit = pickPoint(state, mx, my, canvas.clientWidth, canvas.clientHeight, session.hypotheses, session.spacePoints);
    if (hit) {
      state.selection = hit;
      renderInspector();
      requestRender();
      return;
    }

    const cluster = pickCluster(state, mx, my, canvas.clientWidth, canvas.clientHeight);
    if (cluster) {
      state.selection = { type: "cluster", cluster };
      renderInspector();
      requestRender();
      return;
    }

    // Клик в пустое место — сброс выделения.
    if (state.selection) {
      state.selection = null;
      renderInspector();
      requestRender();
    }
  };

  canvas.addEventListener("pointerdown", (event) => {
    pointers.set(event.pointerId, [event.clientX, event.clientY]);
    canvas.setPointerCapture(event.pointerId);
    if (pointers.size === 1) {
      dragging = true;
      moved = false;
      lastX = event.clientX;
      lastY = event.clientY;
      startX = event.clientX;
      startY = event.clientY;
    } else {
      // Второй палец: жест становится щипком, тапом это уже не будет.
      dragging = false;
      moved = true;
      const [a, b] = [...pointers.values()];
      pinchDist = Math.hypot(a[0] - b[0], a[1] - b[1]);
      pinchMid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    }
  });

  canvas.addEventListener("pointermove", (event) => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, [event.clientX, event.clientY]);

    if (pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (pinchDist > 0 && dist > 0) zoomAt(mid[0], mid[1], dist / pinchDist);
      if (pinchMid) {
        state.view.x += mid[0] - pinchMid[0];
        state.view.y += mid[1] - pinchMid[1];
      }
      pinchDist = dist;
      pinchMid = mid;
      requestRender();
      return;
    }

    if (!dragging) return;
    const dx = event.clientX - lastX;
    const dy = event.clientY - lastY;
    if (!moved && Math.hypot(event.clientX - startX, event.clientY - startY) > tapSlop) moved = true;
    state.view.x += dx;
    state.view.y += dy;
    lastX = event.clientX;
    lastY = event.clientY;
    requestRender();
  });

  const releasePointer = (event, allowTap) => {
    pointers.delete(event.pointerId);
    if (pointers.size === 1) {
      // После щипка остался один палец — продолжаем панораму без скачка.
      const [p] = [...pointers.values()];
      lastX = p[0];
      lastY = p[1];
      dragging = true;
      pinchDist = 0;
      pinchMid = null;
      return;
    }
    if (pointers.size === 0) {
      dragging = false;
      pinchDist = 0;
      pinchMid = null;
      if (allowTap && !moved) tapPick(event);
    }
  };

  canvas.addEventListener("pointerup", (event) => releasePointer(event, true));
  canvas.addEventListener("pointercancel", (event) => releasePointer(event, false));

  document.getElementById("zoom-in").addEventListener("click", () => {
    state.view.scale = Math.min(40, state.view.scale * 1.35);
    requestRender();
  });
  document.getElementById("zoom-out").addEventListener("click", () => {
    state.view.scale = Math.max(0.35, state.view.scale / 1.35);
    requestRender();
  });
  document.getElementById("zoom-reset").addEventListener("click", () => {
    state.view = { x: 0, y: 0, scale: 1 };
    requestRender();
  });
}
