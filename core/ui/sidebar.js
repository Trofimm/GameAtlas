/**
 * Боковая панель: режим карты, поиск, фильтр по годам, чипы полей домена,
 * слой тегов, визуальные слои. Модуль меняет состояние фильтров и через
 * колбэки просит перерисовать карту/инспектор или центрироваться на объекте.
 *
 * Имена полей, эпохи и все надписи берутся из манифеста и текстов домена —
 * в core нет доменных слов.
 */

import { escapeHtml } from "./dom.js";
import { searchItems } from "./search.js";

/**
 * Разметка и привязка событий боковой панели.
 * @param {object} state состояние приложения
 * @param {{requestRender:Function, focusOn:Function, renderInspector:Function}} callbacks
 */
export function renderSidebar(state, callbacks) {
  const sidebar = document.getElementById("sidebar");
  const { model } = state;
  const texts = state.domain?.texts ?? {};
  const manifest = state.domain?.manifest ?? {};
  const panel = texts.sidebar ?? {};

  const facetPanels = (model.facetFields ?? [])
    .map(
      (field) => `
    <div class="panel">
      <div class="panel-title">${escapeHtml(panel.panels?.[field] ?? field)}</div>
      <div class="chips" id="facet-chips-${escapeHtml(field)}"></div>
    </div>`,
    )
    .join("");

  // Range-фильтры: числовые поля манифеста с ползунками мин/макс (как год).
  const rangePanels = (model.rangeFields ?? [])
    .map((range) => {
      const field = range.field;
      const [lo, hi] = model.rangeExtents[field] ?? [0, 0];
      const label = panel.ranges?.[field] ?? field;
      const current = state.rangeFilters[field] ?? { from: lo, to: hi };
      return `
    <div class="panel">
      <div class="panel-title">${escapeHtml(label)}</div>
      <div class="field">
        <div class="field-label"><span>${escapeHtml(label)}</span><b id="range-${escapeHtml(field)}-label">${current.from} — ${current.to}</b></div>
        <div class="row">
          <input type="range" id="range-${escapeHtml(field)}-from" min="${lo}" max="${hi}" value="${current.from}" />
          <input type="range" id="range-${escapeHtml(field)}-to" min="${lo}" max="${hi}" value="${current.to}" />
        </div>
      </div>
    </div>`;
    })
    .join("");

  const tagLayer = state.domain?.tagLayer ?? null;
  const tagPanel = tagLayer
    ? `
    <div class="panel">
      <div class="panel-title">${escapeHtml(tagLayer.title ?? "Tags")}</div>
      <div id="tag-chips"></div>
      ${tagLayer.note ? `<div class="callout" style="margin-top:0.625rem">${escapeHtml(tagLayer.note)}</div>` : ""}
    </div>`
    : "";

  // Переключатель режимов показывается только при наличии слоя тегов:
  // без него режим один ("rules"), и панель была бы мёртвой.
  const modePanel = tagLayer
    ? `
    <div class="panel">
      <div class="panel-title">${escapeHtml(panel.panels?.mode ?? "Map mode")}</div>
      <div class="chips" id="map-mode-chips"></div>
      <div class="callout" style="margin-top:0.625rem">
        ${escapeHtml(panel.modeCallout?.[state.mapMode] ?? "")}
      </div>
    </div>`
    : "";

  sidebar.innerHTML = `
    ${modePanel}

    <div class="panel">
      <div class="panel-title">${escapeHtml(panel.panels?.search ?? "Search")}</div>
      <input type="text" id="search" placeholder="${escapeHtml(panel.searchPlaceholder ?? "")}" value="${escapeHtml(state.search)}" />
      <div class="search-results" id="search-results"></div>
    </div>

    <div class="panel">
      <div class="panel-title">${escapeHtml(panel.panels?.year ?? "Year")}</div>
      <div class="field">
        <div class="field-label"><span>${escapeHtml(panel.yearLabel ?? "Year")}</span><b id="year-label">${state.yearFrom} — ${state.yearTo}</b></div>
        <div class="row">
          <input type="range" id="year-from" min="${model.yearRange[0]}" max="${model.yearRange[1]}" value="${state.yearFrom}" />
          <input type="range" id="year-to" min="${model.yearRange[0]}" max="${model.yearRange[1]}" value="${state.yearTo}" />
        </div>
      </div>
      <div class="chips" id="era-chips"></div>
    </div>

    ${rangePanels}
    ${facetPanels}
    ${tagPanel}

    <div class="panel">
      <div class="panel-title">${escapeHtml(panel.panels?.layers ?? "Layers")}</div>
      <div id="layers"></div>
      <div class="callout" style="margin-top:0.625rem">
        ${escapeHtml(panel.layersNote?.[state.mapMode] ?? "")}
      </div>
    </div>
  `;

  bindSidebar(state, callbacks);
  renderSearchResults(state, callbacks);
  renderMapModeChips(state, callbacks);
  renderFacetChips(state, callbacks);
  renderTagChips(state, callbacks);
  renderLayers(state, callbacks);
}

/**
 * Переключение режима карты: исходное пространство ↔ пространство тегов.
 * Возвращает true, если режим действительно изменился.
 */
export function setMapMode(state, mode, callbacks) {
  if (state.mapMode === mode) return false;
  state.mapMode = mode;
  state.coords = mode === "tags" ? state.model.tagCoords : state.model.coords;
  state.selection = null;
  state.view = { x: 0, y: 0, scale: 1 };
  renderSidebar(state, callbacks);
  callbacks.renderInspector?.();
  callbacks.requestRender?.();
  return true;
}

/** Чипы переключения режима карты. */
function renderMapModeChips(state, callbacks) {
  const container = document.getElementById("map-mode-chips");
  if (!container) return;
  container.innerHTML = "";
  const labels = state.domain?.texts?.sidebar?.mapModes ?? {};
  const modes = ["rules", "tags"];
  for (const mode of modes) {
    const chip = document.createElement("span");
    chip.className = `chip ${state.mapMode === mode ? "on" : ""}`;
    chip.textContent = labels[mode] ?? mode;
    chip.addEventListener("click", () => setMapMode(state, mode, callbacks));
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

  // Быстрые пресеты эпох — из манифеста домена.
  const eras = state.domain?.manifest?.filters?.year?.eras ?? [];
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

  // Range-фильтры: два ползунка (мин/макс) на каждое числовое поле манифеста.
  for (const { field } of state.model.rangeFields ?? []) {
    const fromEl = document.getElementById(`range-${field}-from`);
    const toEl = document.getElementById(`range-${field}-to`);
    const labelEl = document.getElementById(`range-${field}-label`);
    if (!fromEl || !toEl || !labelEl) continue;
    const updateRange = () => {
      let from = Number(fromEl.value);
      let to = Number(toEl.value);
      if (from > to) [from, to] = [to, from];
      state.rangeFilters[field] = { from, to };
      labelEl.textContent = `${from} — ${to}`;
      requestRender();
    };
    fromEl.addEventListener("input", updateRange);
    toEl.addEventListener("input", updateRange);
  }
}

/** Чипы фильтров: набор значений каждого поля манифеста. */
function renderFacetChips(state, callbacks) {
  const { requestRender } = callbacks;
  const { model } = state;
  for (const field of model.facetFields ?? []) {
    const container = document.getElementById(`facet-chips-${field}`);
    if (!container) continue;
    container.innerHTML = "";
    const selectedSet = state.filters[field] ?? new Set();
    for (const value of model.facets[field] ?? []) {
      const chip = document.createElement("span");
      chip.className = `chip ${selectedSet.has(value) ? "on" : ""}`;
      chip.textContent = value;
      chip.addEventListener("click", () => {
        if (selectedSet.has(value)) selectedSet.delete(value);
        else selectedSet.add(value);
        chip.classList.toggle("on");
        requestRender();
      });
      container.appendChild(chip);
    }
  }
}

/** Чипы слоя тегов: только теги, встретившиеся в размеченных объектах, по семействам. */
function renderTagChips(state, callbacks) {
  const { requestRender } = callbacks;
  const container = document.getElementById("tag-chips");
  const layer = state.domain?.tagLayer;
  if (!container || !layer) return;
  container.innerHTML = "";

  const { model } = state;
  const used = new Map();
  for (const item of model.items) {
    if (!Array.isArray(item.tags)) continue;
    for (const tag of item.tags) used.set(tag.id, (used.get(tag.id) ?? 0) + 1);
  }

  const families = new Map();
  for (const tag of layer.dictionary) {
    if (!used.has(tag.id)) continue;
    const family = tag[layer.familyKey] ?? "";
    if (!families.has(family)) families.set(family, []);
    families.get(family).push(tag);
  }

  if (!families.size) {
    const empty = document.createElement("div");
    empty.className = "desc";
    empty.textContent = layer.emptyNote ?? "";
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
    for (const tag of list) {
      const chip = document.createElement("span");
      chip.className = `chip ${state.tagFilter.has(tag.id) ? "on" : ""}`;
      chip.textContent = tag[layer.labelKey] ?? tag.id;
      chip.title = tag[layer.descKey] ?? "";
      chip.addEventListener("click", () => {
        if (state.tagFilter.has(tag.id)) state.tagFilter.delete(tag.id);
        else state.tagFilter.add(tag.id);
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
  const defs = state.domain?.texts?.sidebar?.layers ?? [];
  const rulesOnlyHint = state.domain?.texts?.sidebar?.rulesOnlyHint ?? "";

  layers.innerHTML = "";
  for (const def of defs) {
    const row = document.createElement("label");
    row.className = "layer-row switch";
    // Кластеры и гипотезы привязаны к исходному пространству —
    // в пространстве тегов недоступны.
    const rulesOnly = state.mapMode === "tags" && (def.key === "clusters" || def.key === "hypotheses");
    row.innerHTML = `
      <input type="checkbox" ${state.layers[def.key] ? "checked" : ""} ${rulesOnly ? "disabled" : ""} />
      <span class="track"></span>
      <span>${escapeHtml(def.label)}</span>
      ${def.hint ? `<span class="hint">${escapeHtml(def.hint)}</span>` : ""}
      ${rulesOnly ? `<span class="hint">${escapeHtml(rulesOnlyHint)}</span>` : ""}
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

  const fields = state.domain?.manifest?.item?.searchFields ?? [];
  const matches = searchItems(state.model.items, state.search, 12, fields);
  if (!matches.length) return;

  for (const match of matches) {
    const item = document.createElement("div");
    item.className = "search-item";
    item.innerHTML = `
      <span>${escapeHtml(match.title)}</span>
      <span class="year">${match.year > 0 ? match.year : `−${Math.abs(match.year)}`}</span>
    `;
    item.addEventListener("click", () => {
      state.selection = { type: "item", index: match.index };
      focusOn(match.index);
      renderInspector();
      requestRender();
    });
    container.appendChild(item);
  }
}
