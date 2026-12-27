/**
 * Плагин слота `card` домена games: карточка игровой системы.
 *
 * Core вызывает renderItemCard из main.js через реестр плагинов; каркасные
 * части карточки (кластер, гипотеза) остаются в core/ui/inspector.js и
 * используют общий renderProfile.
 */

import { FEATURES, GROUP_HUES } from "../../src/core/features.js";
import { MECHANICS } from "./mechanics.js";
import { classifyGenres, getGenrePrototypes, loadGenrePrototypes } from "./genres.js";
import { buildDesignPrompt } from "./promptTexts.js";
import { decodeSpec, hash32 } from "../../core/lexicon.js";
import { isBoardOnly } from "./platformRules.js";
import { neighborsOf } from "../../core/ui/state.js";
import { escapeHtml } from "../../core/ui/dom.js";
import { formatHours } from "../../core/ui/format.js";
import { copyText } from "../../core/ui/clipboard.js";
import { renderProfile } from "../../core/ui/inspector.js";

/** Игровые тексты карточки (шаблон домена). */
const TEXTS = {
  closeTitle: "Закрыть",
  genres: "Жанр",
  genresTip:
    "Как игру называют источники: исторические жанровые теги. Не влияют на положение точки и не участвуют в вычислении автожанра.",
  autoGenres: "Автожанр",
  autoTip:
    "Вычисленный жанр: насколько профиль правил похож на эталонные описания жанров. Показаны самые близкие ярлыки с весами. Только для чтения — не редактируется.",
  autoOut: "вне жанров / новая ниша",
  autoOutTip: "Профиль слишком далёк от всех эталонных жанров — возможная новая ниша.",
  autoNearest: "Ближайшие прототипы",
  platforms: "Платформы",
  modes: "Режимы",
  modeVariant: "Вариант",
  baseGame: "Базовая игра",
  confidence: "Уверенность",
  confidenceTip:
    "Насколько оценки характеристик подкреплены описанием правил и источниками. Чем ниже процент, тем меньше достоверных данных и тем приблизительнее профиль.",
  activityTitle: "Игровая активность",
  activityHours: "Время",
  activityPeriod: "Период",
  activitySource: "Источник",
  activityCoverage: "Охват",
  hoursUnit: "человеко-часов",
  neighborsRules: "Ближайшие системы по правилам",
  neighborsMechanics: "Ближайшие системы по механикам",
  sources: "Источники",
  profile: "Профиль характеристик",
  mechanics: "Механики",
  mechanicsEmpty: "Механики не отмечены.",
  rationale: "Обоснование профиля",
  promptConfigure: "Настроить промпт",
  promptConfigureTitle: "Профиль, трактовки и параметры промпта — в отдельном окне",
  promptCopy: "Скопировать промпт",
  promptCopied: "Скопировано ✓",
  promptCopyFailed: "Не удалось скопировать",
  promptCopyTitle: "Промпт для любого ИИ: придумать правила новой игры по этому профилю",
  promptHint:
    "Вставьте промпт в любой ИИ-чат — он попытается придумать правила новой игры по этим характеристикам.",
  yearPost: "год",
  yearPre: "г. до н.э.",
};

/**
 * Карточка игровой системы (слот `card` манифеста домена).
 * @param {HTMLElement} root контейнер инспектора
 * @param {object} state состояние приложения
 * @param {number} index индекс игры в model.items
 * @param {Function} onSelect перерисовать инспектор
 * @param {object} actions { onConfigure?, buildPrompt?, seed? }
 */
export function renderItemCard(root, state, index, onSelect, actions = {}) {
  const { model } = state;
  const game = model.items[index];

  root.innerHTML = "";

  const head = document.createElement("div");
  head.className = "card-head";
  head.innerHTML = `
    <div>
      <div class="card-title">${escapeHtml(game.title)}</div>
      <div class="card-sub">${game.year > 0 ? `${game.year} ${TEXTS.yearPost}` : `${Math.abs(game.year)} ${TEXTS.yearPre}`} · ${escapeHtml(game.developer)}</div>
    </div>
    <button class="btn ghost small card-close" data-close title="${TEXTS.closeTitle}">✕</button>
  `;
  root.appendChild(head);

  head.querySelector("[data-close]").addEventListener("click", () => {
    state.selection = null;
    onSelect(null);
  });

  // Два жанровых поля: исторические теги источников и вычисленный автожанр
  // (производный атрибут профиля, только для чтения).
  const prototypes = getGenrePrototypes();
  const autoLabels = game.autoGenres ?? [];
  const autoWeights = game.autoWeights ?? [];
  const outOfGenres = !autoLabels.length;

  let autoTipHtml = escapeHtml(TEXTS.autoTip);
  let autoChipsHtml;
  if (outOfGenres) {
    autoChipsHtml = `<span class="tag accent" title="${escapeHtml(TEXTS.autoOutTip)}">${escapeHtml(TEXTS.autoOut)}</span>`;
    autoTipHtml += `<br>${escapeHtml(TEXTS.autoOutTip)}`;
  } else {
    autoChipsHtml = autoLabels
      .map((g, i) => {
        const note = prototypes?.genres?.[g]?.note ?? "";
        const weight = Math.round((autoWeights[i] ?? 0) * 100);
        return `<span class="tag" title="${escapeHtml(note)}">${escapeHtml(g)} ${weight}%</span>`;
      })
      .join("");
    if (prototypes) {
      const notes = autoLabels.map((g) => prototypes.genres[g]?.note).filter(Boolean);
      if (notes.length) autoTipHtml += "<br>" + notes.map((n) => escapeHtml(n)).join("<br>");
    }
  }
  if (prototypes) {
    const nearest = classifyGenres(game.vector, prototypes).nearest;
    autoTipHtml +=
      `<br>${escapeHtml(TEXTS.autoNearest)}: ` +
      nearest.map((n) => `${escapeHtml(n.genre)} ${n.distance.toFixed(2)}`).join(" · ");
  } else if (Number.isFinite(game.autoDistance)) {
    autoTipHtml += `<br>${escapeHtml(TEXTS.autoNearest)}: ${game.autoDistance.toFixed(2)}`;
    // Прототипы ещё не загрузились: догружаем и перерисовываем карточку.
    loadGenrePrototypes().then((doc) => {
      if (doc && state.selection?.type === "item" && state.selection.index === index) {
        renderItemCard(root, state, index, onSelect, actions);
      }
    });
  }

  const genreFields = document.createElement("dl");
  genreFields.className = "kv";
  genreFields.style.marginBottom = "0.625rem";
  genreFields.innerHTML = `
    <dt>${TEXTS.genres}<span class="ps-help" tabindex="0" aria-label="Подсказка: жанр">?<span class="ps-tooltip" role="tooltip">${escapeHtml(TEXTS.genresTip)}</span></span></dt>
    <dd><div class="chips">${game.genres.map((g) => `<span class="tag">${escapeHtml(g)}</span>`).join("")}</div></dd>
    <dt>${TEXTS.autoGenres}<span class="ps-help" tabindex="0" aria-label="Подсказка: автожанр">?<span class="ps-tooltip" role="tooltip">${autoTipHtml}</span></span></dt>
    <dd><div class="chips">${autoChipsHtml}</div></dd>
  `;
  root.appendChild(genreFields);

  if (game.description) {
    const desc = document.createElement("p");
    desc.className = "desc";
    desc.textContent = game.description;
    root.appendChild(desc);
  }

  // Текстовые поля (описание, обоснование, источники) не входят в агрегат
  // data/games.json — догружаем их из исходного профиля при открытии карточки.
  if (!game.detailsLoaded) {
    fetch(`data/games/${encodeURIComponent(game.id)}.json`, { cache: "no-cache" })
      .then((response) => (response.ok ? response.json() : null))
      .then((detail) => {
        if (!detail) return;
        game.description = detail.description ?? "";
        game.rationale = detail.rationale ?? "";
        game.sources = detail.sources ?? [];
        game.detailsLoaded = true;
        if (state.selection?.type === "item" && state.selection.index === index) {
          renderItemCard(root, state, index, onSelect, actions);
        }
      })
      .catch(() => {});
  }

  // Метаданные.
  const parentGame = game.parent ? model.items.find((g) => g.id === game.parent) : null;
  const meta = document.createElement("dl");
  meta.className = "kv";
  meta.innerHTML = `
    <dt>${TEXTS.platforms}</dt><dd>${escapeHtml(game.platforms.join(", ") || "—")}</dd>
    <dt>${TEXTS.modes}</dt><dd>${escapeHtml((game.modes ?? []).join(", ") || "—")}</dd>
    ${game.mode ? `<dt>${TEXTS.modeVariant}</dt><dd>${escapeHtml(game.mode)}</dd>` : ""}
    ${parentGame ? `<dt>${TEXTS.baseGame}</dt><dd><a href="#" data-parent style="color:var(--accent)">${escapeHtml(parentGame.title)}</a></dd>` : ""}
    <dt>${TEXTS.confidence}<span class="ps-help" tabindex="0" aria-label="Подсказка: уверенность">?<span class="ps-tooltip" role="tooltip">${TEXTS.confidenceTip}</span></span></dt><dd>${game.confidence !== null ? `${(game.confidence * 100).toFixed(0)}%` : "—"}</dd>
  `;
  root.appendChild(meta);

  const parentLink = meta.querySelector("[data-parent]");
  if (parentLink && parentGame) {
    parentLink.addEventListener("click", (event) => {
      event.preventDefault();
      state.selection = { type: "item", index: parentGame.index };
      onSelect(state.selection);
    });
  }

  // Активность — отдельный слой, не влияющий на положение точки.
  if (game.activity?.hours) {
    const act = document.createElement("div");
    act.className = "section";
    act.innerHTML = `
      <div class="section-title">${TEXTS.activityTitle}</div>
      <div class="kv">
        <dt>${TEXTS.activityHours}</dt><dd>${formatHours(game.activity.hours)} ${TEXTS.hoursUnit}</dd>
        <dt>${TEXTS.activityPeriod}</dt><dd>${escapeHtml(game.activity.period)}</dd>
        <dt>${TEXTS.activitySource}</dt><dd>${escapeHtml(game.activity.source)}</dd>
        <dt>${TEXTS.activityCoverage}</dt><dd>${escapeHtml(game.activity.coverage)}</dd>
      </div>
    `;
    root.appendChild(act);
  }

  // Ближайшие соседи — в пространстве правил (22D) или в пространстве механик.
  const neighbors = neighborsOf(state, index, 6);
  const neighborSection = document.createElement("div");
  neighborSection.className = "section";
  const neighborTitle =
    state.mapMode === "tags" ? TEXTS.neighborsMechanics : TEXTS.neighborsRules;
  neighborSection.innerHTML = `<div class="section-title">${neighborTitle}</div>`;

  for (const [rank, neighbor] of neighbors.entries()) {
    const row = document.createElement("div");
    row.className = "neighbor";
    row.innerHTML = `
      <span class="rank">${rank + 1}</span>
      <span class="name">${escapeHtml(neighbor.item.title)}</span>
      <span class="dist">${neighbor.distance.toFixed(3)}</span>
    `;
    row.addEventListener("click", () => {
      state.selection = { type: "item", index: neighbor.index };
      onSelect(state.selection);
    });
    neighborSection.appendChild(row);
  }
  root.appendChild(neighborSection);

  // Источники.
  if (game.sources?.length) {
    const section = document.createElement("div");
    section.className = "section";
    section.innerHTML = `<div class="section-title">${TEXTS.sources}</div>`;
    const list = document.createElement("div");
    list.className = "src-list";
    for (const url of game.sources) {
      const a = document.createElement("a");
      a.href = url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = url.replace(/^https?:\/\//, "");
      list.appendChild(a);
    }
    section.appendChild(list);
    root.appendChild(section);
  }

  // Характеристики и механики — в конце, после всей справочной информации.
  const profileSection = document.createElement("div");
  profileSection.className = "section";
  profileSection.innerHTML = `<div class="section-title">${TEXTS.profile}</div>`;
  const profile = document.createElement("div");
  profileSection.appendChild(profile);
  root.appendChild(profileSection);
  renderProfile(profile, game.vector, { rubric: state.domain.rubric });

  // Слой механик: теги устройства правил (не входят в 22-мерный профиль).
  renderTagsSection(root, game.tags);

  // Обоснование профиля — под механиками, перед кнопками промпта.
  if (game.rationale) {
    const section = document.createElement("div");
    section.className = "section";
    section.innerHTML = `<div class="section-title">${TEXTS.rationale}</div>`;
    const note = document.createElement("div");
    note.className = "note";
    note.textContent = game.rationale;
    section.appendChild(note);
    root.appendChild(section);
  }

  // Промпт для внешнего ИИ: игру можно взять за основу как есть.
  renderPromptSection(root, state, game.vector, actions.seed ?? hash32(game.id), actions);
}

/**
 * Блок механик: чипы тегов (или пометка, что механики не отмечены).
 * Общий для карточек игры и гипотезы. null/undefined — запись не размечена.
 */
function renderTagsSection(root, mechanics) {
  if (mechanics === null || mechanics === undefined) return;

  const section = document.createElement("div");
  section.className = "section";
  section.innerHTML = `<div class="section-title">${TEXTS.mechanics}</div>`;
  const list = mechanics
    .map((m) => (typeof m === "string" ? MECHANICS.find((x) => x.id === m) : m))
    .filter(Boolean);
  if (list.length) {
    const chips = document.createElement("div");
    chips.className = "chips";
    for (const mechanic of list) {
      const chip = document.createElement("span");
      chip.className = "tag mech";
      chip.textContent = mechanic.label;
      chip.title = `${mechanic.label}: ${mechanic.desc}`;
      chips.appendChild(chip);
    }
    section.appendChild(chips);
  } else {
    const note = document.createElement("div");
    note.className = "desc";
    note.textContent = TEXTS.mechanicsEmpty;
    section.appendChild(note);
  }
  root.appendChild(section);
}

/**
 * Блок промпта: сводка трактовки, кнопки «Настроить промпт» и «Скопировать
 * промпт». Общий для карточек гипотезы и существующей игры.
 * actions: { onConfigure(), buildPrompt() }.
 */
function renderPromptSection(root, state, vector, seed, actions = {}) {
  const { model } = state;
  const promptSection = document.createElement("div");
  promptSection.className = "section";

  // Краткая сводка текущей трактовки (seed воспроизводим). Настольный
  // формат (режим A) отбрасывает несовместимые чтения лексикона.
  if (state.lexicon) {
    const settings = state.promptSettings ?? {};
    const excludedTargets = isBoardOnly(settings.platforms) ? ["настольная"] : [];
    const spec = decodeSpec(vector, state.lexicon, seed, { ...settings, excludedTargets, features: FEATURES });
    const summary = document.createElement("div");
    summary.className = "chips";
    summary.style.marginBottom = "0.5rem";
    summary.innerHTML = `
      <span class="tag accent">трактовка 0x${(seed >>> 0).toString(16)}</span>
      <span class="tag">${spec.invariants.length} инвариантов</span>
      <span class="tag">${spec.pairs.length} связок</span>
    `;
    promptSection.appendChild(summary);
  }

  const promptActions = document.createElement("div");
  promptActions.className = "prompt-actions";

  if (actions.onConfigure) {
    const configureBtn = document.createElement("button");
    configureBtn.className = "btn warm";
    configureBtn.innerHTML = `
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 21v-7m0-4V3m8 18v-9m0-4V3m8 18v-5m0-4V3M1 14h6m2-6h6m2 8h6"/></svg>
      ${TEXTS.promptConfigure}
    `;
    configureBtn.title = TEXTS.promptConfigureTitle;
    configureBtn.addEventListener("click", () => actions.onConfigure());
    promptActions.appendChild(configureBtn);
  }

  const promptBtn = document.createElement("button");
  promptBtn.className = "btn primary";
  promptBtn.textContent = TEXTS.promptCopy;
  promptBtn.title = TEXTS.promptCopyTitle;
  promptBtn.addEventListener("click", async () => {
    const text = actions.buildPrompt
      ? actions.buildPrompt()
      : buildDesignPrompt(vector, model.items, model.vectors);
    const ok = await copyText(text);
    promptBtn.textContent = ok ? TEXTS.promptCopied : TEXTS.promptCopyFailed;
    setTimeout(() => {
      promptBtn.textContent = TEXTS.promptCopy;
    }, 2000);
  });
  promptActions.appendChild(promptBtn);
  promptSection.appendChild(promptActions);

  const hint = document.createElement("div");
  hint.className = "desc";
  hint.style.marginTop = "0.375rem";
  hint.textContent = TEXTS.promptHint;
  promptSection.appendChild(hint);
  root.appendChild(promptSection);
}
