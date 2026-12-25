/**
 * Боковая панель: поиск, временной фильтр, жанры, платформы, механики,
 * визуальные слои. Модуль меняет состояние фильтров и через колбэки
 * просит перерисовать карту/инспектор или центрироваться на игре.
 */

import { MECHANICS } from "../../domains/games/mechanics.js";
import { escapeHtml } from "./dom.js";
import { searchGames } from "./search.js";

/**
 * Разметка и привязка событий боковой панели.
 * @param {object} state состояние приложения
 * @param {{requestRender:Function, focusOn:Function, renderInspector:Function}} callbacks
 */
export function renderSidebar(state, callbacks) {
  const sidebar = document.getElementById("sidebar");
  const { model } = state;

  sidebar.innerHTML = `
    <div class="panel">
      <div class="panel-title">Режим карты</div>
      <div class="chips" id="map-mode-chips"></div>
      <div class="callout" style="margin-top:0.625rem">
        ${
          state.mapMode === "mechanics"
            ? "Точки расположены по сходству набора механик. Игры без тегов механик скрыты; кластеры и гипотезы недоступны."
            : "Точки расположены по сходству правил игры."
        }
      </div>
    </div>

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
      <div class="panel-title">Платформы</div>
      <div class="chips" id="platform-chips"></div>
    </div>

    <div class="panel">
      <div class="panel-title">Жанровые обозначения</div>
      <div class="chips" id="genre-chips"></div>
    </div>

    <div class="panel">
      <div class="panel-title">Механики</div>
      <div id="mechanic-chips"></div>
      <div class="callout" style="margin-top:0.625rem">
        Механики описывают устройство правил (как игра сделана) — отдельный слой,
        не входящий в 22-мерный профиль. Размечена часть датасета.
      </div>
    </div>

    <div class="panel">
      <div class="panel-title">Визуальные слои</div>
      <div id="layers"></div>
      <div class="callout" style="margin-top:0.625rem">
        ${
          state.mapMode === "mechanics"
            ? "В пространстве механик точки расположены по сходству набора механик. Размер точек — человеко-часы активности."
            : "Карта — только визуализация. Размер точек и числа в кластерах — человеко-часы активности."
        }
      </div>
    </div>
  `;

  bindSidebar(state, callbacks);
  renderSearchResults(state, callbacks);
  renderMapModeChips(state, callbacks);
  renderChips(state, callbacks);
  renderLayers(state, callbacks);
}

/**
 * Переключение режима карты: пространство правил (22D) ↔ пространство механик.
 * Возвращает true, если режим действительно изменился.
 */
export function setMapMode(state, mode, callbacks) {
  if (state.mapMode === mode) return false;
  state.mapMode = mode;
  state.coords = mode === "mechanics" ? state.model.mechanicsCoords : state.model.coords;
  state.selection = null;
  state.view = { x: 0, y: 0, scale: 1 };
  renderSidebar(state, callbacks);
  callbacks.renderInspector?.();
  callbacks.requestRender?.();
  return true;
}

/** Чипы переключения режима карты: пространство правил ↔ пространство механик. */
function renderMapModeChips(state, callbacks) {
  const container = document.getElementById("map-mode-chips");
  if (!container) return;
  container.innerHTML = "";
  const modes = [
    { mode: "rules", label: "Правила" },
    { mode: "mechanics", label: "Механики" },
  ];
  for (const def of modes) {
    const chip = document.createElement("span");
    chip.className = `chip ${state.mapMode === def.mode ? "on" : ""}`;
    chip.textContent = def.label;
    chip.addEventListener("click", () => setMapMode(state, def.mode, callbacks));
    container.appendChild(chip);
  }
}

function bindSidebar(state, callbacks) {
  const { requestRender } = callbacks;
  const search = document.getElementById("search");
  search.addEventListener("input", (event) => {
    state.search = event.target.value;
    renderSearchResults(state, callbacks);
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

function renderChips(state, callbacks) {
  const { requestRender } = callbacks;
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

  renderMechanicChips(state, callbacks);
}

/** Чипы фильтра механик: только теги, встретившиеся в размеченных играх, по семействам. */
function renderMechanicChips(state, callbacks) {
  const { requestRender } = callbacks;
  const container = document.getElementById("mechanic-chips");
  if (!container) return;
  container.innerHTML = "";

  const { model } = state;
  const used = new Map();
  for (const game of model.games) {
    if (!Array.isArray(game.mechanics)) continue;
    for (const mechanic of game.mechanics) used.set(mechanic.id, (used.get(mechanic.id) ?? 0) + 1);
  }

  const families = new Map();
  for (const mechanic of MECHANICS) {
    if (!used.has(mechanic.id)) continue;
    if (!families.has(mechanic.family)) families.set(mechanic.family, []);
    families.get(mechanic.family).push(mechanic);
  }

  if (!families.size) {
    const empty = document.createElement("div");
    empty.className = "desc";
    empty.textContent = "В датасете пока нет размеченных механик.";
    container.appendChild(empty);
    return;
  }

  for (const [family, list] of families) {
    const group = document.createElement("div");
    group.className = "mech-family";
    const title = document.createElement("div");
    title.className = "mech-family-title";
    title.textContent = family;
    group.appendChild(title);

    const chips = document.createElement("div");
    chips.className = "chips";
    for (const mechanic of list) {
      const chip = document.createElement("span");
      chip.className = `chip ${state.mechanics.has(mechanic.id) ? "on" : ""}`;
      chip.textContent = mechanic.label;
      chip.title = mechanic.desc;
      chip.addEventListener("click", () => {
        if (state.mechanics.has(mechanic.id)) state.mechanics.delete(mechanic.id);
        else state.mechanics.add(mechanic.id);
        chip.classList.toggle("on");
        requestRender();
      });
      chips.appendChild(chip);
    }
    group.appendChild(chips);
    container.appendChild(group);
  }
}

function renderLayers(state, callbacks) {
  const { requestRender } = callbacks;
  const layers = document.getElementById("layers");
  const defs = [
    { key: "clusters", label: "Слияние при отдалении", hint: "сумма часов" },
    { key: "genreLabels", label: "Жанры (ориентиры)" },
    { key: "hypotheses", label: "Гипотезы" },
  ];

  layers.innerHTML = "";
  for (const def of defs) {
    const row = document.createElement("label");
    row.className = "layer-row switch";
    // Кластеры и гипотезы привязаны к 22D — в пространстве механик недоступны.
    const rulesOnly = state.mapMode === "mechanics" && (def.key === "clusters" || def.key === "hypotheses");
    row.innerHTML = `
      <input type="checkbox" ${state.layers[def.key] ? "checked" : ""} ${rulesOnly ? "disabled" : ""} />
      <span class="track"></span>
      <span>${escapeHtml(def.label)}</span>
      ${def.hint ? `<span class="hint">${escapeHtml(def.hint)}</span>` : ""}
      ${rulesOnly ? `<span class="hint">только в пространстве правил</span>` : ""}
    `;
    row.querySelector("input").addEventListener("change", (event) => {
      state.layers[def.key] = event.target.checked;
      requestRender();
    });
    layers.appendChild(row);
  }
}

function renderSearchResults(state, callbacks) {
  const { requestRender, focusOn, renderInspector } = callbacks;
  const container = document.getElementById("search-results");
  if (!container) return;
  container.innerHTML = "";

  const matches = searchGames(state.model.games, state.search, 12);
  if (!matches.length) return;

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
