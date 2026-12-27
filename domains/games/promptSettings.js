/**
 * Окно «Настроить промпт»: профиль гипотезы, трактовки и параметры промпта.
 *
 * Правки применяются сразу: ползунки профиля меняют саму гипотезу
 * (через onVectorChange — точка едет по карте, карточка пересчитывается),
 * настройки промпта живут в state.promptSettings, seed трактовки —
 * на гипотезе (воспроизводимость). Промпт пересобирается и показывается
 * живьём; копирование отдаёт текущий настроенный вариант.
 */

import { FEATURES, GROUP_HUES } from "../../src/core/features.js";
import { MECHANICS } from "./mechanics.js";
import { decodeSpec, randomSeed } from "../../core/lexicon.js";
import { PLATFORM_RULES, clampVectorForPlatform, isBoardOnly } from "./platformRules.js";
import { describeAutoGenres, loadGenrePrototypes } from "./genres.js";
import { nearestVectors } from "../../core/math/metrics.js";
import { copyText } from "../../core/ui/clipboard.js";
import { escapeHtml } from "../../core/ui/dom.js";

/** Один рычаг детализации вместо двух лимитов: расшифровки + связки вместе. */
const DETAIL_LEVELS = [
  { label: "Кратко", maxFeatures: 4, maxPairs: 1 },
  { label: "Средне", maxFeatures: 7, maxPairs: 3 },
  { label: "Подробно", maxFeatures: 10, maxPairs: 5 },
];

/**
 * @param {object} state состояние приложения (lexicon, promptSettings, model)
 * @param {object} hypothesis гипотеза или карточка точки посева (vector, seed, originalVector)
 * @param {object} callbacks { buildPrompt(), onVectorChange(vector), refresh() }
 */
export function openPromptSettings(state, hypothesis, callbacks) {
  const { model, promptSettings } = state;
  const prevFocus = document.activeElement;
  let prevSpec = null;
  let undoVector = null;
  let undoMechanics = null;
  let undoPlatforms = null;
  let toastTimer = null;

  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop ps-backdrop";
  backdrop.innerHTML = `
    <div class="modal ps-modal" role="dialog" aria-modal="true" aria-label="Настроить промпт" tabindex="-1">
      <div class="ps-head">
        <div>
          <h2>Настроить промпт</h2>
          <div class="ps-sub">${escapeHtml(hypothesis.title)} · ${hypothesis.baseGame ? "игра взята за основу · правки профиля действуют в этом окне" : "правки профиля сразу меняют гипотезу на карте"}</div>
        </div>
        <button class="btn ghost small" data-close title="Закрыть">✕</button>
      </div>

      <div class="ps-grid">
        <section class="ps-panel ps-profile" aria-label="Профиль гипотезы">
          <h3>Профиль гипотезы <span class="ps-tag">22 характеристики</span></h3>
          <div class="ps-groups"></div>
        </section>

        <div class="ps-center">
          <section class="ps-panel ps-card" aria-label="Карточка трактовки">
            <h3>Карточка трактовки <span class="ps-tag" data-inv-count></span></h3>
            <div class="ps-chips" data-chips></div>
            <div class="ps-inv-list" data-inv-list aria-live="polite"></div>
            <div class="ps-pairs-title">Связки характеристик <span class="ps-help" tabindex="0" aria-label="Подсказка: связки характеристик">?<span class="ps-tooltip" role="tooltip">Связка — требование к паре характеристик: значения обеих должны проходить условия, и механики обязаны работать вместе (например, «кооперация без переговоров»). В промпт попадают подходящие профилю пары, самые сильные первыми.</span></span></div>
            <div data-pairs></div>
          </section>

          <section class="ps-panel ps-prompt" aria-label="Промпт для ИИ">
            <div class="ps-prompt-head">
              <h3>Промпт для ИИ</h3>
              <span class="ps-live">обновляется автоматически</span>
              <span class="ps-count" data-count></span>
            </div>
            <pre class="ps-pre" data-pre tabindex="0"></pre>
          </section>
        </div>

        <aside class="ps-panel ps-controls" aria-label="Параметры трактовки">
          <h3>Параметры трактовки</h3>
          <div class="ps-ctl">
            <div class="ps-ctl-head">
              <span class="ps-ctl-name">
                <label for="ps-detail">Детализация рекомендаций</label>
                <span class="ps-help" tabindex="0" aria-label="Подсказка: детализация рекомендаций">?<span class="ps-tooltip" role="tooltip">Сколько словесных расшифровок характеристик и требований к парам получит ИИ. «Подробно» — максимум информации; «Кратко» — короче промпт и больше свободы у ИИ.</span></span>
              </span>
              <output data-detail-val></output>
            </div>
            <input type="range" id="ps-detail" min="0" max="2" step="1" style="--h:var(--cyan)" />
          </div>
          <div class="ps-ctl">
            <span class="ps-tt-wrap">
              <button class="btn warm ps-reroll" data-reroll aria-describedby="ps-reroll-tip">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6"/></svg>
                Другая трактовка
              </button>
              <span class="ps-tooltip" role="tooltip" id="ps-reroll-tip">Тот же профиль — новый случайный набор трактовок и связок. Промпт пересобирается автоматически.</span>
            </span>
          </div>
          <div class="ps-ctl">
            <div class="ps-ctl-head">
              <span class="ps-ctl-name">
                <span>Платформы</span>
                <span class="ps-help" tabindex="0" aria-label="Подсказка: платформы">?<span class="ps-tooltip" role="tooltip">Отметь носители, на которых должна работать игра: компьютер, консоль, настольная и другие. Ничего не отмечено — носитель свободен.</span></span>
              </span>
            </div>
            <div class="chips" data-platform-tags></div>
          </div>
          <div class="ps-ctl">
            <div class="ps-ctl-head">
              <span class="ps-ctl-name">
                <span>Автожанр</span>
                <span class="ps-help" tabindex="0" aria-label="Подсказка: автожанр">?<span class="ps-tooltip" role="tooltip">Вычисляется от профиля правил: близость к эталонным описаниям жанров. Меняется вместе с ползунками профиля. Не редактируется и не передаётся в промпт — ИИ сам предложит ядро механики под профиль.</span></span>
              </span>
            </div>
            <div class="chips" data-auto-genres></div>
          </div>
          <div class="ps-ctl">
            <div class="ps-ctl-head">
              <span class="ps-ctl-name">
                <span>Механики</span>
                <span class="ps-help" tabindex="0" aria-label="Подсказка: механики">?<span class="ps-tooltip" role="tooltip">Отметь механики, которые должны быть в игре. У промпта на основе существующей игры отмечены её механики; у гипотез ничего не выбрано.</span></span>
              </span>
            </div>
            <div data-mechanic-tags></div>
          </div>
          <div class="ps-ctl-head ps-switch-row">
            <label class="ps-switch"><input type="checkbox" data-tgl-neighbors /><span class="ps-track"></span>Ближайшие соседи</label>
            <span class="ps-help" tabindex="0" aria-label="Подсказка: ближайшие соседи">?<span class="ps-tooltip" role="tooltip">Три ближайшие существующие игры из базы попадают в промпт как ориентир: какие сочетания характеристик уже заняты. Выключи — ИИ не будет оглядываться на них.</span></span>
          </div>
          <div class="ps-divider"></div>
          <h3>Ближайшие системы</h3>
          <div data-neighbors></div>
          <div class="ps-divider"></div>
          <div class="ps-ctl-actions">
            <button class="btn small ps-action" data-reset title="Вернуть профиль к исходному: для гипотезы — каким он был сгенерирован, для игры — её собственный профиль">Сбросить профиль</button>
            <button class="btn small ps-action" data-random>Случайный профиль</button>
          </div>
        </aside>
      </div>

      <div class="ps-footer">
        <button class="btn primary ps-copy" data-copy>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
          <span data-copy-label>Скопировать промпт</span>
        </button>
        <button class="btn ghost" data-close>Закрыть</button>
      </div>

      <nav class="ps-tabbar" aria-label="Панели настройки">
        <button class="tab" data-ps-tab="profile">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 21v-7m0-4V3m8 18v-9m0-4V3m8 18v-5m0-4V3M1 14h6m2-6h6m2 8h6"/></svg>
          <span>Профиль</span>
        </button>
        <button class="tab" data-ps-tab="card">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 3 8l9 5 9-5-9-5Z"/><path d="M3 13l9 5 9-5"/></svg>
          <span>Трактовка</span>
        </button>
        <button class="tab" data-ps-tab="prompt">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/><path d="M9 13h6M9 17h6"/></svg>
          <span>Промпт</span>
        </button>
        <button class="tab" data-ps-tab="controls">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1"/></svg>
          <span>Параметры</span>
        </button>
      </nav>
    </div>
  `;
  document.body.appendChild(backdrop);

  // Мобильные: одна колонка на экран, панели переключаются нижней панелью.
  backdrop.dataset.psTab = "profile";
  const psTabs = backdrop.querySelectorAll(".ps-tabbar [data-ps-tab]");
  const syncPsTabs = () => {
    psTabs.forEach((btn) => {
      const on = btn.dataset.psTab === backdrop.dataset.psTab;
      btn.classList.toggle("on", on);
      if (on) btn.setAttribute("aria-current", "page");
      else btn.removeAttribute("aria-current");
    });
  };
  psTabs.forEach((btn) => {
    btn.addEventListener("click", () => {
      backdrop.dataset.psTab = btn.dataset.psTab;
      syncPsTabs();
    });
  });
  syncPsTabs();

  const toast = document.createElement("div");
  toast.className = "ps-toast";
  toast.setAttribute("role", "status");
  toast.innerHTML = `<span class="ps-toast-dot"></span><span data-toast-msg></span><button data-toast-undo hidden>Отменить</button>`;
  document.body.appendChild(toast);

  const q = (sel) => backdrop.querySelector(sel);
  const modal = q(".ps-modal");

  /* ---------- профиль: 22 ползунка по цветам групп ---------- */

  function buildProfile() {
    const groups = [];
    FEATURES.forEach((f, i) => {
      let g = groups.find((x) => x.name === f.group);
      if (!g) {
        g = { name: f.group, items: [] };
        groups.push(g);
      }
      g.items.push({ f, i });
    });

    q(".ps-groups").innerHTML = groups
      .map((g) => {
        const hue = GROUP_HUES[g.name] ?? "var(--cyan)";
        const rows = g.items
          .map(
            ({ f, i }) => `
              <div class="ps-frow">
                <span class="ps-fname" title="${escapeHtml(f.label)}: ${escapeHtml(f.desc)}">${escapeHtml(f.short)}</span>
                <input type="range" min="0" max="1" step="0.01" data-i="${i}" style="--h:${hue}" aria-label="${escapeHtml(f.label)}" />
                <span class="ps-fval" data-fv="${i}"></span>
                <span class="ps-fcap" data-fcap="${i}" hidden></span>
              </div>`,
          )
          .join("");
        return `<div class="ps-fgroup" style="--h:${hue}"><header>${escapeHtml(g.name)}</header>${rows}</div>`;
      })
      .join("");

    // Делегирование: ползунки не пересоздаются во время перетаскивания.
    q(".ps-groups").addEventListener("input", (event) => {
      const input = event.target;
      if (!input.matches("input[type=range]")) return;
      const i = Number(input.dataset.i);
      const vector = hypothesis.vector.slice();
      vector[i] = Number(input.value);
      q(`[data-fv="${i}"]`).textContent = vector[i].toFixed(2);
      callbacks.onVectorChange(vector);
      renderCard(false);
      renderAutoGenres();
      renderNeighbors();
      updatePreview();
    });

    syncProfile();
  }

  function syncProfile() {
    backdrop.querySelectorAll(".ps-groups input[type=range]").forEach((input) => {
      const i = Number(input.dataset.i);
      input.value = hypothesis.vector[i];
      q(`[data-fv="${i}"]`).textContent = hypothesis.vector[i].toFixed(2);
    });
  }

  /**
   * Ограничения ползунков по носителям: в режиме A ограниченные оси получают
   * max = cap и бейдж, остальные оси — max = 1 без бейджа.
   */
  function applyPlatformSliderCaps() {
    const caps = isBoardOnly(promptSettings.platforms) ? PLATFORM_RULES["настольная"].caps : null;
    backdrop.querySelectorAll(".ps-groups input[type=range]").forEach((input) => {
      const i = Number(input.dataset.i);
      const cap = caps ? caps[FEATURES[i].key] : undefined;
      const badge = q(`[data-fcap="${i}"]`);
      if (cap != null) {
        input.max = String(cap);
        if (badge) {
          badge.textContent = `настольная: ≤ ${cap.toFixed(2)}`;
          badge.hidden = false;
        }
      } else {
        input.max = "1";
        if (badge) {
          badge.textContent = "";
          badge.hidden = true;
        }
      }
    });
  }

  /**
   * Платформенные ограничения профиля: в режиме A (только «настольная»)
   * заклампить профиль в безопасную зону, показать тост с отменой;
   * при выходе из режима A снять ограничения и очистить корректировки.
   */
  function enforcePlatformCaps(prevPlatforms = null) {
    applyPlatformSliderCaps();
    const result = clampVectorForPlatform(hypothesis.vector, promptSettings.platforms);
    if (!isBoardOnly(promptSettings.platforms)) {
      hypothesis.platformAdjustments = [];
      return;
    }
    if (!result.adjustments.length) return;
    undoVector = hypothesis.vector.slice();
    undoPlatforms = (prevPlatforms ?? promptSettings.platforms).slice();
    // Работает и для гипотезы, и для черновика игры (draft передаётся как hypothesis).
    hypothesis.platformAdjustments = result.adjustments;
    callbacks.onVectorChange(result.vector);
    syncProfile();
    showToast(`Профиль подстроен под настольную: снижено ${result.adjustments.length} характеристик`, true);
  }

  /* ---------- карточка трактовки ---------- */

  function currentSpec() {
    if (!state.lexicon) return null;
    const excludedTargets = isBoardOnly(promptSettings.platforms) ? ["настольная"] : [];
    return decodeSpec(hypothesis.vector, state.lexicon, hypothesis.seed, { ...promptSettings, excludedTargets, features: FEATURES });
  }

  function renderCard(flash) {
    const spec = currentSpec();

    if (!spec) {
      q("[data-inv-count]").textContent = "";
      q("[data-chips]").innerHTML = "";
      q("[data-inv-list]").innerHTML =
        '<div class="ps-empty">Матрица трактовок не загрузилась — промпт собирается без блока инвариантов.</div>';
      q("[data-pairs]").innerHTML = "";
      q("[data-reroll]").disabled = true;
      prevSpec = null;
      return;
    }

    q("[data-reroll]").disabled = false;
    q("[data-inv-count]").textContent = `${spec.invariants.length} инвариантов · ${spec.pairs.length} связки`;
    q("[data-chips]").innerHTML = "";

    q("[data-inv-list]").innerHTML = spec.invariants
      .map((it) => {
        const prev = prevSpec?.invariants.find((p) => p.key === it.key);
        const changed = flash && prev && prev.reading !== it.reading;
        return `
          <div class="ps-inv ${it.band}">
            <div class="ps-inv-top">
              <span class="ps-inv-name">${escapeHtml(it.label)}</span>
              <span class="ps-inv-val">${it.value.toFixed(2)}</span>
              <span class="ps-band ${it.band}">${it.band === "high" ? "ВЫСОКО" : "НИЗКО"}</span>
            </div>
            <div class="ps-invariant">${escapeHtml(it.invariant)}</div>
            <div class="ps-reading${changed ? " flash" : ""}"><b>ТРАКТОВКА</b>${escapeHtml(it.reading)}</div>
          </div>`;
      })
      .join("");

    q("[data-pairs]").innerHTML = spec.pairs.length
      ? spec.pairs
          .map(
            (p) =>
              `<div class="ps-pair${flash ? " flash" : ""}"><span class="ps-pair-x">×</span><span>${escapeHtml(p.text)}</span></div>`,
          )
          .join("")
      : '<div class="ps-empty">Связки не выбраны: поставьте детализацию выше или сделайте профиль экстремальнее.</div>';

    prevSpec = spec;
  }

  /* ---------- ближайшие системы (реальная база) ---------- */

  function renderNeighbors() {
    const nearest = nearestVectors(hypothesis.vector, model.vectors, 3);

    q("[data-neighbors]").innerHTML = nearest
      .map(({ index: i, distance: d }) => {
        const game = model.items[i];
        const top = model.vectors[i]
          .map((x, j) => ({ x, j }))
          .sort((a, b) => b.x - a.x)
          .slice(0, 3)
          .map(({ x, j }) => `${FEATURES[j].short} ${x.toFixed(2)}`)
          .join(" · ");
        return `
          <div class="ps-neighbor">
            <div class="ps-neighbor-top"><b>${escapeHtml(game.title)}</b><span>d = ${d.toFixed(2)}</span></div>
            <div class="ps-neighbor-f">${escapeHtml(top)}</div>
          </div>`;
      })
      .join("");
  }

  /* ---------- промпт ---------- */

  function updatePreview() {
    const text = callbacks.buildPrompt();
    q("[data-pre]").textContent = text;
    q("[data-count]").textContent = `${text.length.toLocaleString("ru-RU")} симв.`;
  }

  function refreshAll(flash) {
    renderCard(flash);
    renderAutoGenres();
    renderNeighbors();
    updatePreview();
    callbacks.refresh();
  }

  /* ---------- тост ---------- */

  function showToast(msg, undo) {
    toast.querySelector("[data-toast-msg]").textContent = msg;
    toast.querySelector("[data-toast-undo]").hidden = !undo;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), undo ? 6000 : 2600);
  }

  toast.querySelector("[data-toast-undo]").addEventListener("click", () => {
    if (undoVector) {
      callbacks.onVectorChange(undoVector);
      undoVector = null;
      syncProfile();
      if (undoMechanics) {
        promptSettings.mechanics.splice(0, promptSettings.mechanics.length, ...undoMechanics);
        undoMechanics = null;
        syncMechanicChips();
      }
      if (undoPlatforms) {
        promptSettings.platforms.splice(0, promptSettings.platforms.length, ...undoPlatforms);
        undoPlatforms = null;
        syncTagChips(platformTags);
        // Отмена платформенного заклампа: не заклампиваем повторно; при
        // выходе из режима A корректировки больше не актуальны.
        if (!isBoardOnly(promptSettings.platforms)) hypothesis.platformAdjustments = [];
        applyPlatformSliderCaps();
        // Значения ползунков могли быть обрезаны прежним max — синхронизируем заново.
        syncProfile();
      }
      refreshAll(false);
    }
    toast.classList.remove("show");
  });

  /* ---------- события ---------- */

  q("[data-reroll]").addEventListener("click", () => {
    hypothesis.seed = randomSeed();
    refreshAll(true);
  });
  const detailSlider = q("#ps-detail");
  const detailLevel = Math.max(0, DETAIL_LEVELS.findIndex((l) => l.maxFeatures === promptSettings.maxFeatures));
  detailSlider.value = detailLevel;
  q("[data-detail-val]").textContent = DETAIL_LEVELS[detailLevel].label;
  detailSlider.addEventListener("input", () => {
    const level = DETAIL_LEVELS[Number(detailSlider.value)];
    promptSettings.maxFeatures = level.maxFeatures;
    promptSettings.maxPairs = level.maxPairs;
    q("[data-detail-val]").textContent = level.label;
    refreshAll(false);
  });

  // Теги платформ — из реальной базы; выбор множественный,
  // повторный клик снимает отметку. Пусто = свобода носителя.
  function syncTagChips(container) {
    const key = container.dataset.key;
    const selected = promptSettings[key];
    container.querySelectorAll(".chip[data-value]").forEach((btn) => {
      const on = selected.includes(btn.dataset.value);
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-pressed", String(on));
    });
  }
  function wireTags(container, values, key) {
    const selected = promptSettings[key];
    container.dataset.key = key;
    container.innerHTML = values
      .map(
        (v) =>
          `<button class="chip${selected.includes(v) ? " on" : ""}" data-value="${escapeHtml(v)}" aria-pressed="${selected.includes(v)}">${escapeHtml(v)}</button>`,
      )
      .join("");
    container.addEventListener("click", (event) => {
      const btn = event.target.closest(".chip");
      if (!btn) return;
      const list = promptSettings[key];
      const prevPlatforms = key === "platforms" ? list.slice() : null;
      const at = list.indexOf(btn.dataset.value);
      if (at >= 0) list.splice(at, 1);
      else list.push(btn.dataset.value);
      btn.classList.toggle("on", at < 0);
      btn.setAttribute("aria-pressed", String(at < 0));
      if (key === "platforms") enforcePlatformCaps(prevPlatforms);
      refreshAll(false);
    });
  }
  const platformTags = q("[data-platform-tags]");
  wireTags(platformTags, model.facets.platforms ?? [], "platforms");

  /* ---------- автожанр: только для чтения, пересчитывается от профиля ---------- */

  function renderAutoGenres() {
    const container = q("[data-auto-genres]");
    const desc = describeAutoGenres(hypothesis.vector);
    if (!desc) {
      container.innerHTML = '<span class="desc">Прототипы жанров не загрузились.</span>';
      loadGenrePrototypes().then((doc) => {
        if (doc) renderAutoGenres();
      });
      return;
    }
    if (desc.outOfRange) {
      container.innerHTML =
        '<span class="tag accent" title="Профиль слишком далёк от всех эталонных жанров — возможная новая ниша.">вне жанров / новая ниша</span>';
      return;
    }
    container.innerHTML = desc.labels
      .map(
        (l) =>
          `<span class="tag" title="${escapeHtml(l.tip)}">${escapeHtml(l.label)} ${Math.round(l.weight * 100)}%</span>`,
      )
      .join("");
  }

  // Механики — по семействам, множественный выбор; повторный клик снимает.
  const mechanicTags = q("[data-mechanic-tags]");
  function syncMechanicChips() {
    const selected = promptSettings.mechanics;
    mechanicTags.querySelectorAll(".chip[data-mech]").forEach((btn) => {
      const on = selected.includes(btn.dataset.mech);
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-pressed", String(on));
    });
  }
  function wireMechanics(container) {
    const selected = promptSettings.mechanics;
    const families = new Map();
    for (const mechanic of MECHANICS) {
      if (!families.has(mechanic.family)) families.set(mechanic.family, []);
      families.get(mechanic.family).push(mechanic);
    }
    container.innerHTML = [...families.entries()]
      .map(
        ([family, list]) => `
          <div class="mech-family">
            <div class="mech-family-title">${escapeHtml(family)}</div>
            <div class="chips">
              ${list
                .map(
                  (m) =>
                    `<button class="chip${selected.includes(m.id) ? " on" : ""}" data-mech="${escapeHtml(m.id)}" aria-pressed="${selected.includes(m.id)}" title="${escapeHtml(m.desc)}">${escapeHtml(m.label)}</button>`,
                )
                .join("")}
            </div>
          </div>`,
      )
      .join("");
    container.addEventListener("click", (event) => {
      const btn = event.target.closest(".chip");
      if (!btn) return;
      const id = btn.dataset.mech;
      const at = selected.indexOf(id);
      if (at >= 0) selected.splice(at, 1);
      else selected.push(id);
      btn.classList.toggle("on", at < 0);
      btn.setAttribute("aria-pressed", String(at < 0));
      refreshAll(false);
    });
  }
  wireMechanics(mechanicTags);

  const tglNeighbors = q("[data-tgl-neighbors]");
  tglNeighbors.checked = promptSettings.includeNeighbors;
  tglNeighbors.addEventListener("change", () => {
    promptSettings.includeNeighbors = tglNeighbors.checked;
    refreshAll(false);
  });

  q("[data-reset]").addEventListener("click", () => {
    const before = hypothesis.vector.slice();
    callbacks.onVectorChange((hypothesis.originalVector ?? hypothesis.vector).slice());
    syncProfile();
    enforcePlatformCaps();
    // Откат — к состоянию до сброса; платформы не трогаем.
    undoVector = before;
    undoPlatforms = null;
    refreshAll(false);
    showToast("Профиль сброшен к исходному", true);
  });

  q("[data-random]").addEventListener("click", () => {
    const before = hypothesis.vector.slice();
    undoVector = before;
    undoMechanics = promptSettings.mechanics.slice();
    undoPlatforms = null;
    // Крайние значения чаще середины: профиль выразительнее для трактовок.
    const vector = FEATURES.map(() => {
      const r = Math.random();
      if (r < 0.45) return Number((Math.random() * 0.25).toFixed(2));
      if (r < 0.9) return Number((0.75 + Math.random() * 0.25).toFixed(2));
      return Number((0.3 + Math.random() * 0.4).toFixed(2));
    });
    callbacks.onVectorChange(vector);
    syncProfile();
    // Случайный набор механик: 2–7 тегов из словаря.
    const shuffled = MECHANICS.map((m) => m.id).sort(() => Math.random() - 0.5);
    const count = 2 + Math.floor(Math.random() * 6);
    promptSettings.mechanics.splice(0, promptSettings.mechanics.length, ...shuffled.slice(0, count));
    syncMechanicChips();
    // Жанры не подбираются: автожанр пересчитается от нового профиля.
    enforcePlatformCaps();
    syncProfile();
    undoVector = before;
    undoPlatforms = null;
    refreshAll(false);
    showToast("Сгенерирован случайный профиль", true);
  });

  const copyBtn = q("[data-copy]");
  copyBtn.addEventListener("click", async () => {
    const ok = await copyText(callbacks.buildPrompt());
    const label = q("[data-copy-label]");
    if (ok) {
      copyBtn.classList.add("copied");
      label.textContent = "Скопировано ✓";
      showToast("Промпт скопирован в буфер обмена");
      setTimeout(() => {
        copyBtn.classList.remove("copied");
        label.textContent = "Скопировать промпт";
      }, 1800);
    } else {
      showToast("Не удалось скопировать — выделите текст промпта вручную");
    }
  });

  /* ---------- закрытие ---------- */

  function close() {
    clearTimeout(toastTimer);
    document.removeEventListener("keydown", onKeydown);
    backdrop.remove();
    toast.remove();
    callbacks.onClose?.();
    // Карточка за время работы окна могла перерисоваться — исходная кнопка
    // уже не в DOM; тогда фокус возвращается на её новый аналог.
    if (prevFocus?.isConnected) prevFocus.focus();
    else document.querySelector(".inspector .prompt-actions .btn.warm")?.focus();
  }

  function onKeydown(event) {
    if (event.key === "Escape") close();
  }

  backdrop.querySelectorAll("[data-close]").forEach((btn) => btn.addEventListener("click", close));
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) close();
  });
  document.addEventListener("keydown", onKeydown);

  /* ---------- инициализация ---------- */

  buildProfile();
  enforcePlatformCaps();
  renderCard(false);
  renderAutoGenres();
  renderNeighbors();
  updatePreview();
  modal.focus();
}