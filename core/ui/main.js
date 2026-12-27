/**
 * Точка входа приложения: загрузка конфигурации домена, данных, сборка
 * интерфейса, обработка ввода и цикл отрисовки.
 *
 * Домен выбирается атрибутом data-domain у #app; core читает манифест и
 * тексты домена и не содержит доменных слов.
 */

import { buildModel, createState, visibleIndices } from "./state.js";
import { renderMap, makeTransform, computeMarkers } from "./map.js";
import { bindCanvasInput } from "./canvasInput.js";
import { renderClusterCard, renderHypothesisCard } from "./inspector.js";
import { loadPlugin } from "../plugins.js";
import { isMobile, mobileMQ } from "./mobile.js";
import { escapeHtml } from "./dom.js";
import { renderSidebar, setMapMode } from "./sidebar.js";
import { renderLegend, showInfo } from "./help.js";
import { loadPromptBridge } from "./promptBridge.js";
import { session } from "./session.js";
import { loadDomain } from "./domain.js";

const app = document.getElementById("app");
const DOMAIN_ID = app.dataset.domain;

let state = null;
let canvas = null;
let ctx = null;
let needsRender = true;
let promptActions = null;
let labController = null;
let cardPlugin = null;

async function boot() {
  app.innerHTML = `
    <div class="loading">
      <div class="spinner"></div>
      <div class="title"></div>
    </div>
  `;

  // Конфигурация домена: манифест, тексты и адаптеры.
  let domain;
  try {
    domain = await loadDomain(DOMAIN_ID);
  } catch (error) {
    app.innerHTML = `<div class="loading"><div class="error-box"><b>Ошибка загрузки домена</b><br /><br />${escapeHtml(
      error.message,
    )}</div></div>`;
    return;
  }
  const { manifest, texts } = domain;

  app.innerHTML = `
    <div class="loading">
      <div class="spinner"></div>
      <div class="title">${escapeHtml(texts.loading ?? "")}</div>
    </div>
  `;

  let raw;
  try {
    // no-cache: браузер каждый раз сверяет файл с сервером (304, если не
    // менялся), иначе после обновления данных видна старая закэшированная версия.
    const response = await fetch(manifest.data.items, { cache: "no-cache" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    raw = await response.json();
  } catch (error) {
    app.innerHTML = `
      <div class="loading">
        <div class="error-box">
          <b>${escapeHtml(texts.error?.title ?? "")}</b><br /><br />
          ${escapeHtml(error.message)}<br /><br />
          ${texts.error?.hint ?? ""}
        </div>
      </div>
    `;
    return;
  }

  // Зафиксированная проекция: если файл есть, карта не перестраивается
  // при пополнении базы. Отсутствие файла — полный пересчёт (fallback).
  let savedProjection = null;
  try {
    const projResponse = await fetch(manifest.data.projection, { cache: "no-cache" });
    if (projResponse.ok) savedProjection = await projResponse.json();
  } catch {
    savedProjection = null;
  }

  const adapters = await loadAdaptersFrom(manifest);
  const tagLayerAdapter = adapters?.resolveTagLayer ? adapters.resolveTagLayer(texts) : null;
  // Плагин слота `card`: карточка объекта (домен).
  cardPlugin = await loadPlugin(manifest, "card");

  const model = buildModel(
    raw[manifest.data.itemsKey] ?? [],
    savedProjection,
    manifest,
    tagLayerAdapter,
    domain.rubric,
  );
  state = createState(model, { ...domain, tagLayer: tagLayerAdapter, adapters });
  // Плагин слота `promptBridge`: промпты и лаборатория домена. Без плагина
  // лаборатория не показывается (generic-поведение).
  const bridge = await loadPromptBridge(manifest, state, {
    renderInspector,
    requestRender,
    getSpacePoints: () => session.spacePoints,
  });
  promptActions = bridge?.promptActions ?? null;
  labController = bridge?.labController ?? null;
  // Сенсорный экран: крупнее зона захвата точек и раньше появляются подписи.
  state.isTouch = window.matchMedia("(pointer: coarse)").matches;
  // Узкий экран: старт с отдаления, чтобы точки слились в читаемые кластеры;
  // ориентиры групп по умолчанию выключены (20 подписей не помещаются).
  if (isMobile()) {
    state.view.scale = 0.35;
    state.layers.groupLabels = false;
  }

  // Матрица трактовок для окна «Настроить промпт». Без неё промпт
  // собирается в базовом виде (без блока инвариантов).
  try {
    const lexResponse = await fetch(manifest.data.lexicon, { cache: "no-cache" });
    if (lexResponse.ok) state.lexicon = await lexResponse.json();
  } catch {
    state.lexicon = null;
  }

  layout();
  bindEvents();
  requestAnimationFrame(loop);
}

/**
 * Адаптеры домена: модуль подгружается динамически, если манифест его
 * указывает (manifest.adapters). Core не импортирует домен статически.
 */
async function loadAdaptersFrom(manifest) {
  if (!manifest.adapters) return null;
  try {
    return await import(`../../${manifest.adapters}`);
  } catch {
    return null;
  }
}

/** Разметка основного экрана. */
function layout() {
  const texts = state.domain.texts ?? {};
  const header = texts.header ?? {};
  const map = texts.map ?? {};
  const tabs = texts.tabs ?? {};
  const brand = texts.brand ?? {};

  app.innerHTML = `
    <header class="header">
      <div class="brand">
        <span class="brand-title">${escapeHtml(brand.title ?? "")}</span>
        <span class="brand-sub">${escapeHtml(brand.subtitle ?? "")}</span>
      </div>
      <div class="header-spacer"></div>
      <span class="header-stat" id="stat-count"></span>
      <a class="btn ghost gh-btn" href="${escapeHtml(state.domain.manifest.links?.repo ?? "#")}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(header.repoTitle ?? "")}"><svg class="gh-icon" width="18" height="18" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg><span class="gh-label">${escapeHtml(header.repoLabel ?? "")}</span></a>
      ${
        header.domainLink
          ? `<a class="btn ghost domain-link" href="${escapeHtml(header.domainLink.href ?? "#")}" title="${escapeHtml(header.domainLink.title ?? "")}">${escapeHtml(header.domainLink.label ?? "")}</a>`
          : ""
      }
      <button class="btn" id="btn-lab" title="${escapeHtml(header.labTitle ?? "")}">${escapeHtml(header.labLabel ?? "")}</button>
      <button class="btn ghost info-btn" id="btn-info" title="${escapeHtml(header.infoTitle ?? "")}">?</button>
    </header>

    <aside class="sidebar" id="sidebar"></aside>

    <main class="map" id="map">
      <canvas id="canvas"></canvas>
      <div class="map-overlay map-tools">
        <button class="btn" id="zoom-in" title="${escapeHtml(map.zoomIn ?? "")}">+</button>
        <button class="btn" id="zoom-out" title="${escapeHtml(map.zoomOut ?? "")}">−</button>
        <button class="btn" id="zoom-reset" title="${escapeHtml(map.zoomReset ?? "")}">⌂</button>
      </div>
      <div class="map-overlay map-legend" id="legend"></div>
      <div class="map-overlay map-status" id="status"></div>
      <div class="map-overlay map-hint">${escapeHtml(map.hint ?? "")}</div>
    </main>

    <aside class="inspector" id="inspector">
      <div class="inspector-empty">${state.domain.texts.inspector?.empty ?? ""}</div>
    </aside>

    <nav class="tabbar" id="tabbar" aria-label="${escapeHtml(tabs.label ?? "")}">
      <button class="tab" data-tab="filters">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h10M4 18h6"/></svg>
        <span>${escapeHtml(tabs.filters ?? "")}</span>
      </button>
      <button class="tab" data-tab="map">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="7"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>
        <span>${escapeHtml(tabs.map ?? "")}</span>
      </button>
      <button class="tab" data-tab="profile">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h4M7 13h10M7 17h6"/></svg>
        <span>${escapeHtml(tabs.profile ?? "")}</span>
      </button>
      <button class="tab" data-tab="lab">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2v7l-5.5 10a2 2 0 0 0 1.8 3h11.4a2 2 0 0 0 1.8-3L14 9V2"/><path d="M8.5 2h7"/><path d="M7 15h10"/></svg>
        <span>${escapeHtml(tabs.lab ?? "")}</span>
      </button>
    </nav>
  `;

  canvas = document.getElementById("canvas");
  ctx = canvas.getContext("2d");

  // Без плагина promptBridge лаборатории нет: кнопка и вкладка не показываются.
  if (!labController) {
    document.getElementById("btn-lab")?.remove();
    document.querySelector('#tabbar .tab[data-tab="lab"]')?.remove();
  }

  document.body.dataset.tab = "map";
  renderSidebar(state, { requestRender, focusOn, renderInspector });
  renderLegend(state);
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
  if (tab === "lab" && !labController.isOpen()) {
    state.lab.open = true;
    switchToRulesMap();
    labController.openLab();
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

/** Переключение карты на пространство профилей перед открытием лаборатории. */
function switchToRulesMap() {
  setMapMode(state, "rules", { requestRender, focusOn, renderInspector });
}

/** Центрирование карты на объекте. */
function focusOn(index) {
  const [x, y] = state.coords[index];
  const t = makeTransform(state, canvas.clientWidth, canvas.clientHeight);
  state.view.x = -x * t.scale;
  state.view.y = y * t.scale;
  state.view.scale = Math.max(state.view.scale, 2.2);
}

function bindEvents() {
  bindCanvasInput(canvas, state, { renderInspector, requestRender });

  document.getElementById("btn-lab")?.addEventListener("click", () => {
    if (isMobile()) {
      setTab("lab");
      return;
    }
    state.lab.open = !state.lab.open;
    if (state.lab.open) {
      // Лаборатория работает в исходном пространстве — карта переключается
      // на пространство профилей.
      switchToRulesMap();
      labController.openLab();
    } else labController.closeLab();
    requestRender();
  });

  // Справка — модальное окно на всех экранах: отдельной вкладки нет.
  document.getElementById("btn-info").addEventListener("click", () => showInfo(state));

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
  const texts = state.domain.texts ?? {};

  // Мобильные: карточка живёт на вкладке «Профиль» (правая колонка
  // десктопа); выбор из любой панели (карта, поиск, лаборатория)
  // переводит на неё.
  if (isMobile() && selection && document.body.dataset.tab !== "profile") {
    setTab("profile");
  }

  if (!selection) {
    inspector.innerHTML = `<div class="inspector-empty">${texts.inspector?.empty ?? ""}</div>`;
    return;
  }

  inspector.innerHTML = "";

  if (selection.type === "item") {
    if (cardPlugin?.renderItemCard) {
      cardPlugin.renderItemCard(inspector, state, selection.index, renderInspector, promptActions?.itemActions(selection.index) ?? {});
    } else {
      inspector.innerHTML = `<div class="inspector-empty">${texts.inspector?.empty ?? ""}</div>`;
    }
  } else if (selection.type === "cluster") {
    renderClusterCard(inspector, state, selection.cluster, renderInspector);
  } else if (selection.type === "hypothesis") {
    const hypothesis = session.hypotheses.find((h) => h.index === selection.index);
    if (hypothesis) renderHypothesisCard(inspector, state, hypothesis, renderInspector, promptActions?.hypothesisActions(hypothesis) ?? {});
  } else if (selection.type === "space") {
    const point = labController?.spacePointCard(selection.index);
    if (point) renderHypothesisCard(inspector, state, point, renderInspector, promptActions?.hypothesisActions(point) ?? {});
  }

  // Выбор мог измениться из самой карточки (клик по соседу, происхождению,
  // элементу кластера) — перерисовываем карту, чтобы выделение обновилось.
  requestRender();
}

function updateStatus() {
  const visible = visibleIndices(state);
  const { markers, points } = computeMarkers(state, canvas.clientWidth, canvas.clientHeight);
  const texts = state.domain.texts ?? {};
  const status = texts.status ?? {};
  const fill = (template, values) =>
    String(template ?? "").replace(/\{(\w+)\}/g, (_, key) => String(values[key] ?? ""));
  document.getElementById("stat-count").textContent = fill(status.count, {
    visible: visible.length,
    total: state.model.items.length,
  });
  document.getElementById("status").textContent =
    fill(status.line, {
      scale: state.view.scale.toFixed(2),
      groups: markers.length,
      points: points.length,
    }) + (session.spacePoints ? fill(status.seed, { count: session.spacePoints.count }) : "");
}

function requestRender() {
  needsRender = true;
}

function loop() {
  if (needsRender) {
    needsRender = false;
    renderMap(ctx, state, canvas.clientWidth, canvas.clientHeight, session.hypotheses, session.spacePoints);
    updateStatus();
  }
  requestAnimationFrame(loop);
}

boot();
