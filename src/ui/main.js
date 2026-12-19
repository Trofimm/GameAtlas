/**
 * Точка входа приложения: загрузка данных, сборка интерфейса,
 * обработка ввода и цикл отрисовки.
 */

import { buildModel, createState, visibleIndices } from "./state.js";
import { renderMap, pickPoint, pickCluster, makeTransform, computeMarkers } from "./map.js";
import { renderGameCard, renderClusterCard, renderHypothesisCard } from "./inspector.js";
import { renderLab, refreshLabResults } from "./lab.js";
import { mutate, combine, findUnusualCombinations, describeHypothesis, detectTensions } from "../core/hypotheses.js";
import { makeRandom } from "../core/metrics.js";
import { placeOutOfSample } from "../core/projection.js";

const app = document.getElementById("app");

let state = null;
let canvas = null;
let ctx = null;
let hypotheses = [];
let needsRender = true;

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
        <span class="brand-sub">карта пространства игровых правил</span>
      </div>
      <div class="header-spacer"></div>
      <span class="header-stat" id="stat-count"></span>
      <button class="btn" id="btn-lab">Генерация систем</button>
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
  `;

  canvas = document.getElementById("canvas");
  ctx = canvas.getContext("2d");

  renderSidebar();
  renderLegend();
  resizeCanvas();
}

/** Боковая панель: поиск, фильтры, слои, время, проекция. */
function renderSidebar() {
  const sidebar = document.getElementById("sidebar");
  const { model } = state;

  sidebar.innerHTML = `
    <div class="panel">
      <div class="panel-title">Поиск</div>
      <input type="text" id="search" placeholder="Название игры…" value="${escapeHtml(state.search)}" />
      <div class="search-results" id="search-results"></div>
    </div>

    <div class="panel">
      <div class="panel-title">Временной фильтр</div>
      <div class="field">
        <div class="field-label"><span>Год</span><b id="year-label">${state.yearFrom} — ${state.yearTo}</b></div>
        <div class="row">
          <input type="range" id="year-from" min="${model.yearRange[0]}" max="${model.yearRange[1]}" value="${state.yearFrom}" />
          <input type="range" id="year-to" min="${model.yearRange[0]}" max="${model.yearRange[1]}" value="${state.yearTo}" />
        </div>
      </div>
      <div class="chips" id="era-chips"></div>
    </div>

    <div class="panel">
      <div class="panel-title">Жанровые обозначения</div>
      <div class="chips" id="genre-chips"></div>
    </div>

    <div class="panel">
      <div class="panel-title">Платформы</div>
      <div class="chips" id="platform-chips"></div>
    </div>

    <div class="panel">
      <div class="panel-title">Визуальные слои</div>
      <div id="layers"></div>
      <div class="callout" style="margin-top:0.625rem">
        Карта — только визуализация. Расстояния, сходство и новизна считаются
        в исходном 22-мерном пространстве. Размер точек и числа в кластерах —
        человеко-часы активности.
      </div>
    </div>
  `;

  bindSidebar();
  renderSearchResults();
  renderChips();
  renderLayers();
}

function bindSidebar() {
  const search = document.getElementById("search");
  search.addEventListener("input", (event) => {
    state.search = event.target.value;
    renderSearchResults();
    requestRender();
  });

  const yearFrom = document.getElementById("year-from");
  const yearTo = document.getElementById("year-to");
  const yearLabel = document.getElementById("year-label");

  const updateYears = () => {
    let from = Number(yearFrom.value);
    let to = Number(yearTo.value);
    if (from > to) [from, to] = [to, from];
    state.yearFrom = from;
    state.yearTo = to;
    yearLabel.textContent = `${from} — ${to}`;
    requestRender();
  };
  yearFrom.addEventListener("input", updateYears);
  yearTo.addEventListener("input", updateYears);

  // Быстрые пресеты эпох.
  const eras = [
    { label: "до 1990", from: -500, to: 1989 },
    { label: "1990–2009", from: 1990, to: 2009 },
    { label: "2010–2019", from: 2010, to: 2019 },
    { label: "2020–", from: 2020, to: 2100 },
  ];
  const eraChips = document.getElementById("era-chips");
  for (const era of eras) {
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.textContent = era.label;
    chip.addEventListener("click", () => {
      state.yearFrom = era.from;
      state.yearTo = era.to;
      yearFrom.value = era.from;
      yearTo.value = Math.min(era.to, state.model.yearRange[1]);
      yearLabel.textContent = `${state.yearFrom} — ${state.yearTo}`;
      requestRender();
    });
    eraChips.appendChild(chip);
  }
}

function renderChips() {
  const { model } = state;

  const genreChips = document.getElementById("genre-chips");
  genreChips.innerHTML = "";
  for (const genre of model.genres) {
    const chip = document.createElement("span");
    chip.className = `chip ${state.genres.has(genre) ? "on" : ""}`;
    chip.textContent = genre;
    chip.addEventListener("click", () => {
      if (state.genres.has(genre)) state.genres.delete(genre);
      else state.genres.add(genre);
      chip.classList.toggle("on");
      requestRender();
    });
    genreChips.appendChild(chip);
  }

  const platformChips = document.getElementById("platform-chips");
  platformChips.innerHTML = "";
  for (const platform of model.platforms) {
    const chip = document.createElement("span");
    chip.className = `chip ${state.platforms.has(platform) ? "on" : ""}`;
    chip.textContent = platform;
    chip.addEventListener("click", () => {
      if (state.platforms.has(platform)) state.platforms.delete(platform);
      else state.platforms.add(platform);
      chip.classList.toggle("on");
      requestRender();
    });
    platformChips.appendChild(chip);
  }
}

function renderLayers() {
  const layers = document.getElementById("layers");
  const defs = [
    { key: "clusters", label: "Слияние при отдалении", hint: "сумма часов" },
    { key: "genreLabels", label: "Жанры (ориентиры)" },
    { key: "hypotheses", label: "Гипотезы" },
  ];

  layers.innerHTML = "";
  for (const def of defs) {
    const row = document.createElement("label");
    row.className = "layer-row";
    row.innerHTML = `
      <input type="checkbox" ${state.layers[def.key] ? "checked" : ""} />
      <span>${escapeHtml(def.label)}</span>
      ${def.hint ? `<span class="hint">${escapeHtml(def.hint)}</span>` : ""}
    `;
    row.querySelector("input").addEventListener("change", (event) => {
      state.layers[def.key] = event.target.checked;
      requestRender();
    });
    layers.appendChild(row);
  }
}

function renderSearchResults() {
  const container = document.getElementById("search-results");
  if (!container) return;
  container.innerHTML = "";

  const query = state.search.trim().toLowerCase();
  if (!query) return;

  const matches = state.model.games
    .filter((game) => `${game.title} ${game.developer}`.toLowerCase().includes(query))
    .slice(0, 12);

  for (const game of matches) {
    const item = document.createElement("div");
    item.className = "search-item";
    item.innerHTML = `
      <span>${escapeHtml(game.title)}</span>
      <span class="year">${game.year > 0 ? game.year : `−${Math.abs(game.year)}`}</span>
    `;
    item.addEventListener("click", () => {
      state.selection = { type: "game", index: game.index };
      focusOn(game.index);
      renderInspector();
      requestRender();
    });
    container.appendChild(item);
  }
}

function renderLegend() {
  const legend = document.getElementById("legend");
  legend.innerHTML = `
    <div class="legend-row"><span class="legend-swatch" style="background:#7dd3fc;border-radius:50%"></span> игровая система</div>
    <div class="legend-row"><span class="legend-swatch" style="background:#4a5f82;border-radius:50%"></span> нет данных об активности</div>
    <div class="legend-row"><span class="legend-swatch" style="background:#f9a8d4;border-radius:50%"></span> гипотеза</div>
    <div class="legend-row"><span class="legend-swatch" style="background:rgba(110,231,249,.25);border:1px solid rgba(110,231,249,.55);border-radius:50%"></span> слитая группа</div>
    <div class="legend-row" style="color:var(--muted-2)">размер и число внутри — человеко-часы за год</div>
    <div class="legend-row" style="color:var(--muted-2)">(оценки; площадь круга ∝ часам)</div>
  `;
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
  // Масштабирование колесом с центрированием на курсоре.
  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const mx = event.clientX - rect.left;
      const my = event.clientY - rect.top;

      const before = makeTransform(state, canvas.clientWidth, canvas.clientHeight).toModel(mx, my);

      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
      state.view.scale = Math.min(40, Math.max(0.35, state.view.scale * factor));

      const after = makeTransform(state, canvas.clientWidth, canvas.clientHeight).toModel(mx, my);

      // Компенсация смещения, чтобы точка под курсором не уезжала.
      const t = makeTransform(state, canvas.clientWidth, canvas.clientHeight);
      state.view.x += (after[0] - before[0]) * t.scale;
      state.view.y -= (after[1] - before[1]) * t.scale;

      requestRender();
    },
    { passive: false },
  );

  // Панорама и выбор.
  let dragging = false;
  let moved = false;
  let lastX = 0;
  let lastY = 0;

  canvas.addEventListener("pointerdown", (event) => {
    dragging = true;
    moved = false;
    lastX = event.clientX;
    lastY = event.clientY;
    canvas.setPointerCapture(event.pointerId);
  });

  canvas.addEventListener("pointermove", (event) => {
    if (!dragging) return;
    const dx = event.clientX - lastX;
    const dy = event.clientY - lastY;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true;
    state.view.x += dx;
    state.view.y += dy;
    lastX = event.clientX;
    lastY = event.clientY;
    requestRender();
  });

  canvas.addEventListener("pointerup", (event) => {
    dragging = false;
    if (moved) return;

    const rect = canvas.getBoundingClientRect();
    const mx = event.clientX - rect.left;
    const my = event.clientY - rect.top;

    const hit = pickPoint(state, mx, my, canvas.clientWidth, canvas.clientHeight, hypotheses);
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
  });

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
    state.lab.open = !state.lab.open;
    if (state.lab.open) openLab();
    else closeLab();
    requestRender();
  });

  document.getElementById("btn-info").addEventListener("click", showInfo);

  window.addEventListener("resize", () => {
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

  if (!selection) {
    inspector.innerHTML = `<div class="inspector-empty">Выберите точку на карте,<br />кластер или сгенерируйте гипотезу.</div>`;
    return;
  }

  inspector.innerHTML = "";

  if (selection.type === "game") {
    renderGameCard(inspector, state, selection.index, renderInspector);
  } else if (selection.type === "cluster") {
    renderClusterCard(inspector, state, selection.cluster, renderInspector);
  } else if (selection.type === "hypothesis") {
    const hypothesis = hypotheses.find((h) => h.index === selection.index);
    if (hypothesis) renderHypothesisCard(inspector, state, hypothesis, renderInspector);
  }
}

function updateStatus() {
  const visible = visibleIndices(state);
  const { markers, points } = computeMarkers(state, canvas.clientWidth, canvas.clientHeight);
  document.getElementById("stat-count").textContent = `${visible.length} / ${state.model.games.length} систем`;
  document.getElementById("status").textContent =
    `масштаб ${state.view.scale.toFixed(2)}× · групп ${markers.length} · точек ${points.length}`;
}

function requestRender() {
  needsRender = true;
}

function loop() {
  if (needsRender) {
    needsRender = false;
    renderMap(ctx, state, canvas.clientWidth, canvas.clientHeight, hypotheses);
    updateStatus();
  }
  requestAnimationFrame(loop);
}

/* ---------- Лаборатория гипотез ---------- */

let labHost = null;

const labCallbacks = {
  onModeChange: () => {
    state.lab.results = [];
    hypotheses = [];
    requestRender();
  },
  onGenerate: () => {
    generateHypotheses();
    if (labHost) refreshLabResults(labHost, state, labCallbacks);
  },
  onSelect: (index) => {
    state.selection = { type: "hypothesis", index };
    renderInspector();
    requestRender();
  },
  onMutationChange: () => {
    state.lab.results = [];
    hypotheses = [];
    // Обновляем только список результатов: пересоздание ползунка во время
    // input обрывало бы перетаскивание мышью.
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
  const { model } = state;
  const random = makeRandom(Date.now() % 100000);

  let results = [];

  if (state.lab.mode === "mutate") {
    // Посев от всех игр сразу: каждая система порождает одну мутировавшую
    // гипотезу — «новые территории» по всему пространству правил.
    for (let i = 0; i < model.games.length; i += 1) {
      const result = mutate(model.vectors[i], state.lab.mutation, random);
      results.push({
        vector: result.vector,
        changed: result.changed,
        deltas: result.deltas,
        origins: [i],
      });
    }
  } else if (state.lab.mode === "combine") {
    const parents = state.lab.parents.length ? state.lab.parents : [0, 1];
    for (let i = 0; i < 12; i += 1) {
      const result = combine(parents.map((p) => model.vectors[p]), state.lab.mutation, random);
      results.push({
        vector: result.vector,
        changed: result.changed,
        deltas: result.deltas,
        origins: parents,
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
      });
    }
  }

  const batch = Date.now();

  hypotheses = results.map((result, i) => {
    const noveltyInfo = describeHypothesis(result.vector, model.games, model.vectors, result.origins);
    return {
      // Устойчивый идентификатор гипотезы в пределах сессии.
      id: `h-${batch}-${state.lab.mode}-${i}`,
      index: i,
      title: `Гипотеза ${i + 1}`,
      vector: result.vector,
      changed: result.changed,
      deltas: result.deltas,
      origins: result.origins,
      // Размещение на ФИКСИРОВАННОЙ карте по ближайшим системам в 22D:
      // карта не пересчитывается и не «уезжает» при генерации.
      coords: placeOutOfSample(result.vector, model.vectors, model.coords, 4),
      novelty: noveltyInfo,
      tensions: detectTensions(result.vector, model.vectors),
      strengths: suggestStrengths(result.vector),
    };
  });

  state.lab.results = hypotheses;
  requestRender();
}

const STRENGTH_NAMES = [
  "тактическая глубина",
  "стратегическая глубина",
  "большое пространство решений",
  "работа со скрытой информацией",
  "значение накопленной истории",
  "глубокое управление ресурсами",
  "пространственные задачи",
  "элемент случайности",
  "выраженная прогрессия",
  "острое противостояние",
  "кооперативная составляющая",
  "социальное взаимодействие",
  "системное конструирование",
  "исследовательская составляющая",
  "свобода постановки целей",
  "требование скорости реакции",
  "моторная сложность",
  "требование точности",
  "динамичность состояния",
  "высокая вариативность",
  "непрерывность процесса",
  "давление времени",
];

/** Предположения о сильных сторонах: какие оси профиля особенно задействованы. */
function suggestStrengths(vector) {
  return vector
    .map((value, i) => ({ value, i }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 3)
    .map(({ value, i }) => `${STRENGTH_NAMES[i]} — ${value.toFixed(2)}`);
}

/** Справка для пользователя сайта: что это, зачем и как пользоваться. */
function showInfo() {
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.innerHTML = `
    <div class="modal">
      <h2>Game Atlas — справка</h2>
      <p>Это атлас игровых систем: игры расположены здесь не по жанрам, а по сходству
      их правил. Каждая игра описана 22 характеристиками (тактическая глубина, случайность,
      кооперация и т.д.) от 0 до 1, а игры со схожими характеристиками стоят на карте ближе друг к другу.</p>

      <h3>Зачем это нужно</h3>
      <ul>
        <li>Находить игры со схожими правилами, даже если у них разные жанры, и видеть
        степень родства между играми.</li>
        <li>Смотреть «ландшафт» игр: какие системы между собой близки, а какие далёки.
        Почти любая игра — небольшая мутация уже известных, и на карте это видно.</li>
        <li>Находить «свободные территории» — сочетания характеристик, которых ещё не
        занимала ни одна игра, — и придумывать из них новую игру.</li>
      </ul>

      <h3>Как пользоваться</h3>
      <ul>
        <li><b>Карта.</b> Каждая точка — игра: чем ближе точки, тем сходнее правила.
        Колесо мыши — масштаб, перетаскивание — панорама, клик по точке — карточка игры.
        Размер точки — активность игры (человеко-часы за год).</li>
        <li><b>Левая панель.</b> Поиск по названию и фильтры: год выхода, жанр, платформа.
        Ниже — визуальные слои: кластеры, жанровые ориентиры, гипотезы.</li>
        <li><b>Правая панель.</b> Карточка выбранной игры: профиль из 22 характеристик,
        ближайшие системы по правилам, обоснование и источники.</li>
        <li><b>Кнопка «Генерация систем».</b> Лаборатория гипотез: мутация существующих игр,
        их комбинация или поиск редких сочетаний. Каждый запуск даёт профиль — набор
        характеристик, «отойдя» в сторону от всех известных игр.</li>
        <li><b>Кнопка «Скопировать промпт»</b> (в карточке гипотезы). Готовый промпт
        вставляется в любой ИИ-чат — он попытается придумать правила новой игры
        по этому профилю. Сам сайт правила не придумывает: он даёт только
        «свободные» характеристики.</li>
      </ul>

      <h3>Что характеристики значат — и не значат</h3>
      <p>Характеристики описывают только правила как систему: без графики, атмосферы,
      сюжета и субъективного впечатления игрока. Две игры с одинаковым профилем могут
      воплотиться в разные по ощущению и смыслу игры. Сгенерированные сочетания
      ничего не гарантируют — они лишь говорят: «такого набора характеристик ещё не было».
      Это отправная точка и каркас, а не рецепт игры.</p>

      <h3>Как это устроено</h3>
      <p>Карта — лишь двумерная проекция для просмотра. Расстояния, поиск соседей,
      кластеры и новизна считаются в исходном 22-мерном пространстве.</p>
      <table>
        <tr><th>Задача</th><th>Метод</th></tr>
        <tr><td>Проекция</td><td>t-SNE (инициализация PCA), зафиксирована; новые игры размещаются без пересчёта карты</td></tr>
        <tr><td>Кластеры</td><td>иерархический Уорд в 22-мерном пространстве, слияние при отдалении</td></tr>
        <tr><td>Гипотезы</td><td>мутация от всех игр, комбинация, поиск редких сочетаний</td></tr>
      </table>

      <h3>О данных</h3>
      <p>Демонстрационный набор (около 100 игр, в основном самые известные). Профили
      характеристик составлены вручную по открытым описаниям правил; активности —
      приблизительные оценки человеко-часов за год (порядок величины, не точная
      статистика, и отражают то, во что играют сейчас). Пока игр мало, пространство
      игровых правил разрежено: сгенерированные мутации могут попадать в места,
      которые на карте выглядят свободными, но на деле заняты играми, просто не
      занесёнными в базу. По мере роста базы пространство будет уплотняться, и новые
      идеи будут всё чаще вытесняться в действительно неизведанные участки.</p>

      <div style="margin-top:1.125rem;text-align:right">
        <button class="btn primary" data-close>Закрыть</button>
      </div>
    </div>
  `;
  backdrop.querySelector("[data-close]").addEventListener("click", () => backdrop.remove());
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) backdrop.remove();
  });
  document.body.appendChild(backdrop);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

boot();