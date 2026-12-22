/**
 * Точка входа приложения: загрузка данных, сборка интерфейса,
 * обработка ввода и цикл отрисовки.
 */

import { buildModel, createState, visibleIndices } from "./state.js";
import { renderMap, pickPoint, pickLabel, pickCluster, makeTransform, computeMarkers, spaceFill } from "./map.js";
import { renderGameCard, renderClusterCard, renderHypothesisCard } from "./inspector.js";
import { renderLab, refreshLabResults } from "./lab.js";
import { isMobile, mobileMQ } from "./mobile.js";
import { escapeHtml } from "./dom.js";
import { renderSidebar } from "./sidebar.js";
import { renderLegend, renderHelpScreen, showInfo } from "./help.js";
import { createPromptActions } from "./promptActions.js";
import {
  mutate,
  mutateMechanics,
  combine,
  combineMechanics,
  findUnusualCombinations,
  describeHypothesis,
  suggestStrengths,
  detectTensions,
  tensionScore,
} from "../core/hypotheses.js";
import { randomSeed } from "../core/lexicon.js";
import { makeRandom } from "../core/metrics.js";
import { placeAmongAnchors, seedSpace } from "../core/projection.js";
import { novelty } from "../core/density.js";

const app = document.getElementById("app");

let state = null;
let canvas = null;
let ctx = null;
let hypotheses = [];
// Случайный посев пространства (режим «Всё пространство»): типизированные
// массивы seedSpace + контур и уровни яркости. null, если посева нет.
let spacePoints = null;
let needsRender = true;
let promptActions = null;

async function boot() {
  app.innerHTML = `
    <div class="loading">
      <div class="spinner"></div>
      <div class="title">Загрузка атласа…</div>
    </div>
  `;

  let raw;
  try {
    // no-cache: браузер каждый раз сверяет файл с сервером (304, если не
    // менялся), иначе после обновления данных видна старая закэшированная версия.
    const response = await fetch("data/games.json", { cache: "no-cache" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    raw = await response.json();
  } catch (error) {
    app.innerHTML = `
      <div class="loading">
        <div class="error-box">
          <b>Не удалось загрузить данные.</b><br /><br />
          ${escapeHtml(error.message)}<br /><br />
          Откройте сайт через локальный сервер (например <code>python -m http.server</code>),
          а не напрямую как файл — браузер блокирует fetch по протоколу file://.
        </div>
      </div>
    `;
    return;
  }

  // Зафиксированная проекция: если файл есть, карта не перестраивается
  // при пополнении базы. Отсутствие файла — полный пересчёт (fallback).
  let savedProjection = null;
  try {
    const projResponse = await fetch("data/projection.json", { cache: "no-cache" });
    if (projResponse.ok) savedProjection = await projResponse.json();
  } catch {
    savedProjection = null;
  }

  const model = buildModel(raw.games, savedProjection);
  state = createState(model);
  promptActions = createPromptActions(state, {
    renderInspector,
    requestRender,
    getSpacePoints: () => spacePoints,
  });
  // Сенсорный экран: крупнее зона захвата точек и раньше появляются подписи.
  state.isTouch = window.matchMedia("(pointer: coarse)").matches;
  // Узкий экран: старт с отдаления, чтобы точки слились в читаемые кластеры;
  // жанровые ориентиры по умолчанию выключены (20 подписей не помещаются).
  if (isMobile()) {
    state.view.scale = 0.35;
    state.layers.genreLabels = false;
  }

  // Матрица трактовок для окна «Настроить промпт». Без неё промпт
  // собирается в базовом виде (без блока инвариантов).
  try {
    const lexResponse = await fetch("data/lexicon.json", { cache: "no-cache" });
    if (lexResponse.ok) state.lexicon = await lexResponse.json();
  } catch {
    state.lexicon = null;
  }

  layout();
  bindEvents();
  requestAnimationFrame(loop);
}

/** Разметка основного экрана. */
function layout() {
  app.innerHTML = `
    <header class="header">
      <div class="brand">
        <span class="brand-title">GAME ATLAS</span>
        <span class="brand-sub">карта игровых систем по сходству правил</span>
      </div>
      <div class="header-spacer"></div>
      <span class="header-stat" id="stat-count"></span>
      <a class="btn ghost gh-btn" href="https://github.com/Trofimm/GameAtlas" target="_blank" rel="noopener noreferrer" title="Исходники и датасет на GitHub"><svg class="gh-icon" width="18" height="18" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg><span class="gh-label">GitHub</span></a>
      <button class="btn" id="btn-lab" title="Лаборатория гипотез: мутация, комбинация и поиск новых игровых систем">Лаборатория гипотез</button>
      <button class="btn ghost info-btn" id="btn-info" title="Справка">?</button>
    </header>

    <aside class="sidebar" id="sidebar"></aside>

    <main class="map" id="map">
      <canvas id="canvas"></canvas>
      <div class="map-overlay map-tools">
        <button class="btn" id="zoom-in" title="Приблизить">+</button>
        <button class="btn" id="zoom-out" title="Отдалить">−</button>
        <button class="btn" id="zoom-reset" title="Сбросить вид">⌂</button>
      </div>
      <div class="map-overlay map-legend" id="legend"></div>
      <div class="map-overlay map-status" id="status"></div>
      <div class="map-overlay map-hint">Колесо — масштаб · перетаскивание — панорама · клик — карточка</div>
    </main>

    <aside class="inspector" id="inspector">
      <div class="inspector-empty">
        Выберите точку на карте,<br />кластер или сгенерируйте гипотезу.
      </div>
    </aside>

    <section class="help-screen" id="help-screen" aria-label="Справка"></section>

    <nav class="tabbar" id="tabbar" aria-label="Панели">
      <button class="tab" data-tab="filters">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h10M4 18h6"/></svg>
        <span>Фильтры</span>
      </button>
      <button class="tab" data-tab="map">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="7"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>
        <span>Карта</span>
      </button>
      <button class="tab" data-tab="lab">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2v7l-5.5 10a2 2 0 0 0 1.8 3h11.4a2 2 0 0 0 1.8-3L14 9V2"/><path d="M8.5 2h7"/><path d="M7 15h10"/></svg>
        <span>Лаборатория</span>
      </button>
      <button class="tab" data-tab="help">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M9.6 9.2a2.5 2.5 0 1 1 3.5 2.3c-.8.4-1.5 1-1.5 1.9v.2"/><path d="M11.6 17h.01"/></svg>
        <span>Справка</span>
      </button>
    </nav>
  `;

  canvas = document.getElementById("canvas");
  ctx = canvas.getContext("2d");

  document.body.dataset.tab = "map";
  renderSidebar(state, { requestRender, focusOn, renderInspector });
  renderLegend();
  renderHelpScreen();
  syncTabbar();
  resizeCanvas();
}

/* ---------- мобильные вкладки ---------- */

/** Активная вкладка нижней панели: какая панель занимает экран. */
function setTab(tab) {
  document.body.dataset.tab = tab;
  syncTabbar();
  // Вход в лабораторию открывает её панель; результаты живут в state,
  // поэтому переключение вкладок их не сбрасывает.
  if (tab === "lab" && !labHost) {
    state.lab.open = true;
    openLab();
  }
  requestRender();
}

function syncTabbar() {
  const current = document.body.dataset.tab;
  document.querySelectorAll("#tabbar .tab").forEach((btn) => {
    const on = btn.dataset.tab === current;
    btn.classList.toggle("on", on);
    if (on) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });
}

/** Центрирование карты на игре. */
function focusOn(index) {
  const [x, y] = state.coords[index];
  const t = makeTransform(state, canvas.clientWidth, canvas.clientHeight);
  state.view.x = -x * t.scale;
  state.view.y = y * t.scale;
  state.view.scale = Math.max(state.view.scale, 2.2);
}

function bindEvents() {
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

    // Клик по имени выделяет игру даже если кружок перекрыт соседней
    // плашкой: читаем то, по чему кликнули.
    const labelHit = pickLabel(mx, my);
    if (labelHit) {
      state.selection = labelHit;
      renderInspector();
      requestRender();
      return;
    }

    const hit = pickPoint(state, mx, my, canvas.clientWidth, canvas.clientHeight, hypotheses, spacePoints);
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

  document.getElementById("btn-lab").addEventListener("click", () => {
    if (isMobile()) {
      setTab("lab");
      return;
    }
    state.lab.open = !state.lab.open;
    if (state.lab.open) openLab();
    else closeLab();
    requestRender();
  });

  document.getElementById("btn-info").addEventListener("click", () => {
    if (isMobile()) setTab("help");
    else showInfo();
  });

  // Нижняя панель вкладок (мобильные): переключение панелей экрана.
  document.querySelectorAll("#tabbar .tab").forEach((btn) => {
    btn.addEventListener("click", () => setTab(btn.dataset.tab));
  });

  window.addEventListener("resize", () => {
    resizeCanvas();
    requestRender();
  });

  // Смена breakpoints: мобильная раскладка требует актуальной вкладки
  // (например, лаборатория могла быть закрыта на десктопе).
  mobileMQ.addEventListener("change", () => {
    if (isMobile()) setTab(document.body.dataset.tab || "map");
    resizeCanvas();
    requestRender();
  });
}

function resizeCanvas() {
  const map = document.getElementById("map");
  const dpr = window.devicePixelRatio || 1;
  // Размер задаёт CSS (inset:0, width/height 100%), здесь только backing store.
  canvas.width = Math.floor(map.clientWidth * dpr);
  canvas.height = Math.floor(map.clientHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function renderInspector() {
  const inspector = document.getElementById("inspector");
  const selection = state.selection;

  // Мобильные: карточка — полноэкранный лист поверх карты; выбор из любой
  // панели (поиск, список лаборатории) переводит на вкладку «Карта».
  if (isMobile()) {
    document.body.classList.toggle("has-selection", Boolean(selection));
    if (selection && document.body.dataset.tab !== "map") setTab("map");
  }

  if (!selection) {
    inspector.innerHTML = `<div class="inspector-empty">Выберите точку на карте,<br />кластер или сгенерируйте гипотезу.</div>`;
    return;
  }

  inspector.innerHTML = "";

  if (selection.type === "game") {
    renderGameCard(inspector, state, selection.index, renderInspector, promptActions.gameActions(selection.index));
  } else if (selection.type === "cluster") {
    renderClusterCard(inspector, state, selection.cluster, renderInspector);
  } else if (selection.type === "hypothesis") {
    const hypothesis = hypotheses.find((h) => h.index === selection.index);
    if (hypothesis) renderHypothesisCard(inspector, state, hypothesis, renderInspector, promptActions.hypothesisActions(hypothesis));
  } else if (selection.type === "space") {
    const point = spacePointCard(selection.index);
    if (point) renderHypothesisCard(inspector, state, point, renderInspector, promptActions.hypothesisActions(point));
  }

  // Выбор мог измениться из самой карточки (клик по соседу, происхождению,
  // элементу кластера) — перерисовываем карту, чтобы выделение обновилось.
  requestRender();
}

function updateStatus() {
  const visible = visibleIndices(state);
  const { markers, points } = computeMarkers(state, canvas.clientWidth, canvas.clientHeight);
  document.getElementById("stat-count").textContent = `${visible.length} / ${state.model.games.length} систем`;
  document.getElementById("status").textContent =
    `масштаб ${state.view.scale.toFixed(2)}× · групп ${markers.length} · точек ${points.length}` +
    (spacePoints ? ` · посев ${spacePoints.count}` : "");
}

function requestRender() {
  needsRender = true;
}

function loop() {
  if (needsRender) {
    needsRender = false;
    renderMap(ctx, state, canvas.clientWidth, canvas.clientHeight, hypotheses, spacePoints);
    updateStatus();
  }
  requestAnimationFrame(loop);
}

/* ---------- Лаборатория гипотез ---------- */

let labHost = null;

const labCallbacks = {
  onModeChange: () => {
    state.lab.results = [];
    state.lab.allResults = [];
    hypotheses = [];
    spacePoints = null;
    // Выбранная точка посева исчезает вместе с облаком — сбрасываем выделение.
    if (state.selection?.type === "space") {
      state.selection = null;
      renderInspector();
    }
    requestRender();
  },
  onGenerate: () => {
    generateHypotheses();
    if (labHost) refreshLabResults(labHost, state, labCallbacks);
  },
  onSelect: (index) => {
    state.selection =
      state.lab.mode === "space" ? { type: "space", index } : { type: "hypothesis", index };
    renderInspector();
    requestRender();
  },
  onMutationChange: () => {
    state.lab.results = [];
    state.lab.allResults = [];
    hypotheses = [];
    // Обновляем только список результатов: пересоздание ползунка во время
    // input обрывало бы перетаскивание мышью.
    if (labHost) refreshLabResults(labHost, state, labCallbacks);
    requestRender();
  },
  onFilterChange: () => {
    if (state.lab.mode === "space") {
      refreshSpaceResults();
    } else {
      applyHypothesisFilter();
    }
    if (labHost) refreshLabResults(labHost, state, labCallbacks);
    requestRender();
  },
  onCountChange: () => {
    // Смена числа точек обесценивает старый посев.
    state.lab.results = [];
    hypotheses = [];
    spacePoints = null;
    if (state.selection?.type === "space") {
      state.selection = null;
      renderInspector();
    }
    if (labHost) refreshLabResults(labHost, state, labCallbacks);
    requestRender();
  },
};

function openLab() {
  closeLab();
  labHost = document.createElement("div");
  labHost.id = "lab-host";
  document.getElementById("map").appendChild(labHost);
  renderLab(labHost, state, labCallbacks);
}

function closeLab() {
  const existing = document.getElementById("lab-host");
  if (existing) existing.remove();
  labHost = null;
}

/** Генерация гипотез в исходном 22-мерном пространстве и размещение на карте. */
function generateHypotheses() {
  if (state.lab.mode === "space") {
    generateSpacePoints();
    return;
  }

  const { model } = state;
  const random = makeRandom(Date.now() % 100000);

  let results = [];

  // Механики игры в модели — массив объектов словаря (или null, если запись
  // не размечена). Для мутации и промпта удобнее массив id.
  const gameMechanicIds = (game) =>
    Array.isArray(game.mechanics) ? game.mechanics.map((m) => m.id) : null;

  // Жанры и платформы гипотеза наследует от исходных систем без мутации —
  // просто объединяет наборы родителей.
  const unionSorted = (lists) => [...new Set(lists.flat())].sort((a, b) => String(a).localeCompare(String(b), "ru"));
  const gameGenres = (game) => game.genres ?? [];
  const gamePlatforms = (game) => game.platforms ?? [];

  if (state.lab.mode === "mutate") {
    // Посев от всех игр сразу: каждая система порождает одну мутировавшую
    // гипотезу — «новые территории» по всему пространству правил.
    for (let i = 0; i < model.games.length; i += 1) {
      const result = mutate(model.vectors[i], state.lab.mutation, random);
      const sourceMechanics = gameMechanicIds(model.games[i]);
      results.push({
        vector: result.vector,
        changed: result.changed,
        deltas: result.deltas,
        origins: [i],
        mechanics:
          sourceMechanics === null
            ? null
            : mutateMechanics(sourceMechanics, state.lab.mechanicMutation, random),
        genres: gameGenres(model.games[i]).slice(),
        platforms: gamePlatforms(model.games[i]).slice(),
      });
    }
  } else if (state.lab.mode === "combine") {
    const parents = state.lab.parents.length ? state.lab.parents : [0, 1];
    const parentMechanics = parents.map((p) => gameMechanicIds(model.games[p]));
    // Комбинация без мутаций: механики родителей объединяются как есть.
    const mechanics = parentMechanics.some((ids) => ids !== null)
      ? combineMechanics(parentMechanics)
      : null;
    const genres = unionSorted(parents.map((p) => gameGenres(model.games[p])));
    const platforms = unionSorted(parents.map((p) => gamePlatforms(model.games[p])));
    for (let i = 0; i < 12; i += 1) {
      const result = combine(parents.map((p) => model.vectors[p]), random);
      results.push({
        vector: result.vector,
        changed: result.changed,
        deltas: result.deltas,
        origins: parents,
        mechanics,
        genres,
        platforms,
      });
    }
  } else {
    const candidates = findUnusualCombinations(model.vectors, { count: 12, random });
    for (const candidate of candidates) {
      results.push({
        vector: candidate.vector,
        changed: candidate.changed,
        deltas: candidate.vector.map((v, i) => v - model.vectors[candidate.origin][i]),
        origins: [candidate.origin],
        mechanics: gameMechanicIds(model.games[candidate.origin]),
        genres: gameGenres(model.games[candidate.origin]).slice(),
        platforms: gamePlatforms(model.games[candidate.origin]).slice(),
      });
    }
  }

  const batch = Date.now();
  const tensionModel = promptActions.getTensionModel();

  const all = results.map((result, i) => {
    const noveltyInfo = describeHypothesis(result.vector, model.games, model.vectors, result.origins);
    const tension = tensionScore(result.vector, tensionModel);
    return {
      // Устойчивый идентификатор гипотезы в пределах сессии.
      id: `h-${batch}-${state.lab.mode}-${i}`,
      index: i,
      title: `Гипотеза ${i + 1}`,
      vector: result.vector,
      // Исходный профиль для сброса в окне настроек и seed трактовки.
      originalVector: result.vector.slice(),
      seed: randomSeed(),
      changed: result.changed,
      deltas: result.deltas,
      origins: result.origins,
      // Набор механик гипотезы (id словаря) или null, если не размечен.
      mechanics: result.mechanics ?? null,
      // Унаследованные жанры и платформы исходных систем (без мутации).
      genres: result.genres ?? [],
      platforms: result.platforms ?? [],
      // Размещение на ФИКСИРОВАННОЙ совместной карте интерполяцией по
      // якорям: карта не пересчитывается и не «уезжает» при генерации.
      coords: placeAmongAnchors(result.vector, model.anchors),
      novelty: noveltyInfo,
      tensions: detectTensions(result.vector, model.vectors, tensionModel),
      tensionSum: tension.sum,
      tensionCount: tension.count,
      strengths: suggestStrengths(result.vector),
    };
  });

  state.lab.allResults = all;
  applyHypothesisFilter();
  requestRender();
}

/** Применяет фильтр противоречий к сгенерированным гипотезам. */
function applyHypothesisFilter() {
  const { lab } = state;
  const all = lab.allResults ?? [];
  const filtered = lab.excludeConflicted
    ? all.filter((hypothesis) => (hypothesis.tensionSum ?? 0) <= lab.conflictThreshold)
    : all;

  hypotheses = filtered;
  lab.results = filtered;

  if (
    state.selection?.type === "hypothesis" &&
    !filtered.some((hypothesis) => hypothesis.index === state.selection.index)
  ) {
    state.selection = null;
    renderInspector();
  }
}

/**
 * Посев всего пространства: count случайных векторов, равномерных в
 * гиперкубе [0,1]^22, поставленных на совместную карту интерполяцией по
 * якорям (игры + посевные якоря) — тем же правилом, что и новые игры.
 * Контур — выпуклая оболочка показанных точек (игры + посев). В список
 * попадают самые далёкие от известных систем точки — «новые земли»;
 * остальные доступны кликом.
 */
function generateSpacePoints() {
  const { model } = state;
  const count = state.lab.spaceCount || 10_000;
  const random = makeRandom(Date.now() % 100000);

  // Новый посев — прежняя выбранная точка больше не существует.
  if (state.selection?.type === "space") {
    state.selection = null;
    renderInspector();
  }

  const seeded = seedSpace(model.vectors, model.anchors, count, random);

  // Вид не меняем: пользователь сам отмасштабирует карту.

  // Цвет точки — противоречия профиля (зелёный → красный), яркость —
  // новизна: чем дальше от известных систем, тем ярче. Точки группируются
  // по (уровень противоречий × уровень новизны), drawOrder сортирует по
  // группе, чтобы за кадр fillStyle менялся 20 раз, а не на каждую точку.
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < count; i += 1) {
    const d = seeded.nearestDist[i];
    if (d < lo) lo = d;
    if (d > hi) hi = d;
  }

  const noveltyLevels = 4;
  const tensionLevels = 5;
  // Шкала противоречий: сумма напряжений ~ p50 1.0, p90 3.6, max 8.5;
  // насыщение на 5.0 — правый край (красный) для редких «противоречивых» точек.
  const tensionScale = 5;

  const groups = noveltyLevels * tensionLevels;
  const buckets = new Uint8Array(count);
  const counts = new Array(groups).fill(0);
  for (let i = 0; i < count; i += 1) {
    const nNorm = hi > lo ? (seeded.nearestDist[i] - lo) / (hi - lo) : 0.5;
    const nLevel = Math.min(noveltyLevels - 1, Math.floor(nNorm * noveltyLevels));
    const tNorm = Math.min(1, seeded.tensionSum[i] / tensionScale);
    const tLevel = Math.min(tensionLevels - 1, Math.floor(tNorm * tensionLevels));
    const g = tLevel * noveltyLevels + nLevel;
    buckets[i] = g;
    counts[g] += 1;
  }
  seeded.buckets = buckets;

  const starts = [0];
  for (let g = 0; g < groups; g += 1) starts.push(starts[g] + counts[g]);
  seeded.bucketStarts = starts;

  // Заливка каждой группы: цвет — противоречия, альфа — новизна.
  const fills = new Array(groups);
  for (let t = 0; t < tensionLevels; t += 1) {
    for (let n = 0; n < noveltyLevels; n += 1) {
      fills[t * noveltyLevels + n] = spaceFill(t, n);
    }
  }
  seeded.bucketFills = fills;

  const drawOrder = new Uint32Array(count);
  for (let i = 0; i < count; i += 1) drawOrder[i] = i;
  drawOrder.sort((a, b) => buckets[a] - buckets[b]);
  seeded.drawOrder = drawOrder;

  // Кэш карточек: тяжёлые поля считаются при первом открытии точки.
  seeded.cards = new Map();
  spacePoints = seeded;

  // Список — самые далёкие от известных систем точки (с учётом фильтра).
  const byDistance = Array.from({ length: count }, (_, i) => i).sort(
    (a, b) => seeded.nearestDist[b] - seeded.nearestDist[a],
  );
  seeded.byDistance = byDistance;
  refreshSpaceResults();

  requestRender();
}

/** Список и выделение для посева с учётом фильтра противоречий. */
function refreshSpaceResults() {
  const sp = spacePoints;
  if (!sp) return;
  const { lab } = state;

  const allowed = sp.byDistance.filter(
    (i) => !lab.excludeConflicted || sp.tensionSum[i] <= lab.conflictThreshold,
  );
  lab.results = allowed.slice(0, 8).map((i) => ({
    index: i,
    title: `Точка №${i + 1}`,
    origins: [sp.nearest[i]],
  }));

  if (state.selection?.type === "space" && lab.excludeConflicted) {
    const index = state.selection.index;
    if (index >= sp.count || sp.tensionSum[index] > lab.conflictThreshold) {
      state.selection = null;
      renderInspector();
    }
  }
}

/**
 * Карточка точки посева: тяжёлые поля (средняя дистанция, напряжения,
 * сильные стороны) считаются при первом открытии и кэшируются — посев
 * тысяч точек не тратит на это время.
 */
function spacePointCard(index) {
  const sp = spacePoints;
  if (!sp || index < 0 || index >= sp.count) return null;

  const cached = sp.cards.get(index);
  if (cached) return cached;

  const { model } = state;
  const vector = Array.from(sp.vectors.subarray(index * sp.dim, (index + 1) * sp.dim));
  const nearestIndex = sp.nearest[index];
  const near = novelty(vector, model.vectors);

  const card = {
    id: `space-${index}`,
    index,
    title: `Точка пространства №${index + 1}`,
    vector,
    originalVector: vector.slice(),
    seed: randomSeed(),
    changed: [],
    // Дельты — относительно ближайшей существующей системы.
    deltas: vector.map((v, i) => v - model.vectors[nearestIndex][i]),
    origins: [nearestIndex],
    coords: [sp.coords[index * 2], sp.coords[index * 2 + 1]],
    fromSpace: true,
    novelty: {
      nearestDistance: sp.nearestDist[index],
      meanDistance: near.meanDistance,
      nearestGame: model.games[near.nearest]?.title ?? null,
      activeAxes: vector.filter((v) => v >= 0.5).length,
    },
    tensions: detectTensions(vector, model.vectors, promptActions.getTensionModel()),
    tensionSum: sp.tensionSum[index],
    tensionCount: sp.tensionCount[index],
    strengths: suggestStrengths(vector),
  };

  sp.cards.set(index, card);
  return card;
}

boot();