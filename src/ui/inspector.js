/**
 * Инспектор: карточка выбранного объекта.
 *
 * Для игры — метаданные, профиль 22 характеристик, источники,
 * обоснование и ближайшие соседи в исходном пространстве.
 * Для кластера — состав и возможность исследовать содержимое.
 * Для гипотезы — явно помеченный статус гипотезы и происхождение.
 */

import { FEATURES, GROUP_HUES } from "../core/features.js";
import { MECHANICS } from "../core/mechanics.js";
import { buildDesignPrompt } from "../core/hypotheses.js";
import { decodeSpec, hash32 } from "../core/lexicon.js";
import { neighborsOf } from "./state.js";

/** Профиль характеристик сгруппированными блоками, цвет группы — по GROUP_HUES. */
export function renderProfile(container, vector, options = {}) {
  const { deltas = null, hypothesis = false } = options;
  container.innerHTML = "";

  const groups = new Map();
  FEATURES.forEach((feature, i) => {
    if (!groups.has(feature.group)) groups.set(feature.group, []);
    groups.get(feature.group).push({ feature, i });
  });

  for (const [group, items] of groups) {
    const hue = GROUP_HUES[group] ?? "var(--accent)";
    const title = document.createElement("div");
    title.className = "group-title";
    title.style.setProperty("--h", hue);
    title.textContent = group;
    container.appendChild(title);

    for (const { feature, i } of items) {
      const row = document.createElement("div");
      row.className = "bar-row";
      row.style.setProperty("--h", hue);

      const delta = deltas ? deltas[i] : 0;
      const deltaText =
        deltas && Math.abs(delta) > 0.005
          ? `<span class="bar-delta ${delta > 0 ? "up" : "down"}">${delta > 0 ? "+" : ""}${delta.toFixed(2)}</span>`
          : "";

      row.innerHTML = `
        <span class="name" title="${escapeHtml(feature.label)}">${escapeHtml(feature.short)}</span>
        <span class="val">${vector[i].toFixed(2)} ${deltaText}</span>
        <span class="bar-track"><span class="bar-fill ${hypothesis ? "hypo" : ""}" style="width:${(vector[i] * 100).toFixed(1)}%"></span></span>
      `;
      container.appendChild(row);
    }
  }
}

/** Карточка игровой системы. */
export function renderGameCard(root, state, index, onSelect, actions = {}) {
  const { model } = state;
  const game = model.games[index];

  root.innerHTML = "";

  const head = document.createElement("div");
  head.className = "card-head";
  head.innerHTML = `
    <div>
      <div class="card-title">${escapeHtml(game.title)}</div>
      <div class="card-sub">${game.year > 0 ? `${game.year} год` : `${Math.abs(game.year)} г. до н.э.`} · ${escapeHtml(game.developer)}</div>
    </div>
    <button class="btn ghost small card-close" data-close title="Закрыть">✕</button>
  `;
  root.appendChild(head);

  head.querySelector("[data-close]").addEventListener("click", () => {
    state.selection = null;
    onSelect(null);
  });

  const tags = document.createElement("div");
  tags.className = "chips";
  tags.style.marginBottom = "0.625rem";
  tags.innerHTML = game.genres.map((g) => `<span class="tag">${escapeHtml(g)}</span>`).join("");
  root.appendChild(tags);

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
        if (state.selection?.type === "game" && state.selection.index === index) {
          renderGameCard(root, state, index, onSelect, actions);
        }
      })
      .catch(() => {});
  }

  // Метаданные.
  const parentGame = game.parent ? model.games.find((g) => g.id === game.parent) : null;
  const meta = document.createElement("dl");
  meta.className = "kv";
  meta.innerHTML = `
    <dt>Платформы</dt><dd>${escapeHtml(game.platforms.join(", ") || "—")}</dd>
    <dt>Режимы</dt><dd>${escapeHtml(game.modes.join(", ") || "—")}</dd>
    ${game.mode ? `<dt>Вариант</dt><dd>${escapeHtml(game.mode)}</dd>` : ""}
    ${parentGame ? `<dt>Базовая игра</dt><dd><a href="#" data-parent style="color:var(--accent)">${escapeHtml(parentGame.title)}</a></dd>` : ""}
    <dt>Уверенность<span class="ps-help" tabindex="0" aria-label="Подсказка: уверенность">?<span class="ps-tooltip" role="tooltip">Насколько оценки характеристик подкреплены описанием правил и источниками. Чем ниже процент, тем меньше достоверных данных и тем приблизительнее профиль.</span></span></dt><dd>${game.confidence !== null ? `${(game.confidence * 100).toFixed(0)}%` : "—"}</dd>
  `;
  root.appendChild(meta);

  const parentLink = meta.querySelector("[data-parent]");
  if (parentLink && parentGame) {
    parentLink.addEventListener("click", (event) => {
      event.preventDefault();
      state.selection = { type: "game", index: parentGame.index };
      onSelect(state.selection);
    });
  }

  // Активность — отдельный слой, не влияющий на положение точки.
  if (game.activity?.hours) {
    const act = document.createElement("div");
    act.className = "section";
    act.innerHTML = `
      <div class="section-title">Игровая активность</div>
      <div class="kv">
        <dt>Время</dt><dd>${formatHours(game.activity.hours)} человеко-часов</dd>
        <dt>Период</dt><dd>${escapeHtml(game.activity.period)}</dd>
        <dt>Источник</dt><dd>${escapeHtml(game.activity.source)}</dd>
        <dt>Охват</dt><dd>${escapeHtml(game.activity.coverage)}</dd>
      </div>
    `;
    root.appendChild(act);
  }

  // Ближайшие соседи — расстояние считается в 22-мерном пространстве.
  const neighbors = neighborsOf(state, index, 6);
  const neighborSection = document.createElement("div");
  neighborSection.className = "section";
  neighborSection.innerHTML = `<div class="section-title">Ближайшие системы по правилам</div>`;

  for (const [rank, neighbor] of neighbors.entries()) {
    const row = document.createElement("div");
    row.className = "neighbor";
    row.innerHTML = `
      <span class="rank">${rank + 1}</span>
      <span class="name">${escapeHtml(neighbor.game.title)}</span>
      <span class="dist">${neighbor.distance.toFixed(3)}</span>
    `;
    row.addEventListener("click", () => {
      state.selection = { type: "game", index: neighbor.index };
      onSelect(state.selection);
    });
    neighborSection.appendChild(row);
  }
  root.appendChild(neighborSection);

  // Источники.
  if (game.sources.length) {
    const section = document.createElement("div");
    section.className = "section";
    section.innerHTML = `<div class="section-title">Источники</div>`;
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
  profileSection.innerHTML = `<div class="section-title">Профиль характеристик</div>`;
  const profile = document.createElement("div");
  profileSection.appendChild(profile);
  root.appendChild(profileSection);
  renderProfile(profile, game.vector);

  // Слой механик: теги устройства правил (не входят в 22-мерный профиль).
  renderMechanicsSection(root, game.mechanics);

  // Обоснование профиля — под механиками, перед кнопками промпта.
  if (game.rationale) {
    const section = document.createElement("div");
    section.className = "section";
    section.innerHTML = `<div class="section-title">Обоснование профиля</div>`;
    const note = document.createElement("div");
    note.className = "note";
    note.textContent = game.rationale;
    section.appendChild(note);
    root.appendChild(section);
  }

  // Промпт для внешнего ИИ: игру можно взять за основу как есть.
  renderPromptSection(root, state, game.vector, actions.seed ?? hash32(game.id), actions);
}

/** Карточка кластера: состав и вход в содержимое. */
export function renderClusterCard(root, state, cluster, onSelect) {
  const { model } = state;

  root.innerHTML = "";

  const head = document.createElement("div");
  head.className = "card-head";
  head.innerHTML = `
    <div>
      <div class="card-title">Кластер · ${cluster.members.length} систем</div>
      <div class="card-sub">Высота слияния ${cluster.height.toFixed(3)} в 22-мерном пространстве</div>
    </div>
    <button class="btn ghost small card-close" data-close title="Закрыть">✕</button>
  `;
  root.appendChild(head);
  head.querySelector("[data-close]").addEventListener("click", () => {
    state.selection = null;
    onSelect(null);
  });

  const note = document.createElement("div");
  note.className = "callout";
  note.textContent =
    "Границы кластеров мягкие: системы могут относиться к нескольким смысловым областям. Название задаёт человек, геометрия определяется данными.";
  root.appendChild(note);

  const totalHours = cluster.members.reduce((acc, i) => acc + (model.games[i].activity?.hours ?? 0), 0);
  const knownCount = cluster.members.filter((i) => model.games[i].activity?.hours).length;
  const act = document.createElement("dl");
  act.className = "kv";
  act.style.marginTop = "0.625rem";
  act.innerHTML = `
    <dt>Активность</dt><dd>${totalHours ? `${formatHours(totalHours)} человеко-часов` : "нет данных"}</dd>
    <dt>С данными</dt><dd>${knownCount} из ${cluster.members.length} систем</dd>
  `;
  root.appendChild(act);

  const section = document.createElement("div");
  section.className = "section";
  section.innerHTML = `<div class="section-title">Содержимое</div>`;

  const sorted = [...cluster.members].sort(
    (a, b) => model.games[a].title.localeCompare(model.games[b].title, "ru"),
  );

  for (const index of sorted) {
    const game = model.games[index];
    const hours = game.activity?.hours;
    const row = document.createElement("div");
    row.className = "neighbor";
    row.innerHTML = `
      <span class="rank">·</span>
      <span class="name">${escapeHtml(game.title)}</span>
      <span class="dist">${hours ? formatHours(hours) : "—"}</span>
    `;
    row.addEventListener("click", () => {
      state.selection = { type: "game", index };
      onSelect(state.selection);
    });
    section.appendChild(row);
  }
  root.appendChild(section);
}

/**
 * Частота характеристик среди существующих систем: сколько игр имеют
 * характеристику «существенной» (>= 0.5). По ней определяются редкие
 * характеристики профиля.
 */
function featureFrequencies(model) {
  const dim = model.vectors[0].length;
  const totals = new Array(dim).fill(0);
  for (const row of model.vectors) {
    for (let i = 0; i < dim; i += 1) {
      if (row[i] >= 0.5) totals[i] += 1;
    }
  }
  return totals;
}

/**
 * Карточка гипотетической системы.
 * actions (необязательно): { onConfigure(hypothesis), buildPrompt(hypothesis) }
 * — окно «Настроить промпт» и копирование настроенного промпта.
 */
export function renderHypothesisCard(root, state, hypothesis, onSelect, actions = {}) {
  const { model } = state;

  root.innerHTML = "";

  const head = document.createElement("div");
  head.className = "card-head";
  head.innerHTML = `
    <div>
      <div class="card-title">${escapeHtml(hypothesis.title)}</div>
      <div class="card-sub">${hypothesis.fromSpace ? "Точка пространства · случайный профиль" : "Гипотеза · не существует как игра"}</div>
    </div>
    <button class="btn ghost small card-close" data-close title="Закрыть">✕</button>
  `;
  root.appendChild(head);
  head.querySelector("[data-close]").addEventListener("click", () => {
    state.selection = null;
    onSelect(null);
  });

  const warning = document.createElement("div");
  warning.className = "callout purple";
  warning.textContent = hypothesis.fromSpace
    ? "Случайная точка 22-мерного пространства возможных систем: каждая характеристика — независимая случайная величина 0..1. Это не игра и не готовая идея; её ценность — в профиле и сочетаниях характеристик."
    : "Это гипотеза о возможной игровой системе, а не описание существующей игры.";
  root.appendChild(warning);

  // Происхождение (для точки посева — ближайшая существующая система).
  const origin = document.createElement("div");
  origin.className = "section";
  origin.innerHTML = `<div class="section-title">${hypothesis.fromSpace ? "Ближайшая система" : "Происхождение"}</div>`;

  const originList = document.createElement("div");
  originList.className = "src-list";
  for (const sourceIndex of hypothesis.origins) {
    const game = model.games[sourceIndex];
    if (!game) continue;
    const row = document.createElement("div");
    row.className = "neighbor";
    row.innerHTML = `
      <span class="rank">·</span>
      <span class="name">${escapeHtml(game.title)}</span>
      <span class="dist">${game.year > 0 ? game.year : ""}</span>
    `;
    row.addEventListener("click", () => {
      state.selection = { type: "game", index: sourceIndex };
      onSelect(state.selection);
    });
    originList.appendChild(row);
  }
  origin.appendChild(originList);
  root.appendChild(origin);

  // Почему комбинация необычна: задействованные оси, редкие характеристики
  // (которых мало у существующих систем) и противоречия (редкие пары).
  const whySection = document.createElement("div");
  whySection.className = "section";
  whySection.innerHTML = `<div class="section-title">Почему это необычно</div>`;

  const totals = featureFrequencies(model);
  const totalGames = model.games.length;

  // Редкие среди игр характеристики, ярко выраженные у этой точки.
  const rare = [];
  for (let i = 0; i < FEATURES.length; i += 1) {
    if (hypothesis.vector[i] < 0.6) continue;
    if (totals[i] / totalGames < 0.33) rare.push(i);
  }
  rare.sort((a, b) => totals[a] - totals[b]);

  const tensionCount = hypothesis.tensionCount ?? hypothesis.tensions?.length ?? 0;
  const tensionSum =
    hypothesis.tensionSum ?? (hypothesis.tensions ?? []).reduce((acc, t) => acc + t.tension, 0);

  const stats = document.createElement("div");
  stats.className = "kv";
  stats.innerHTML = `
    <dt>Задействовано осей</dt><dd>${hypothesis.novelty.activeAxes} из 22</dd>
    <dt>Редкие характеристики</dt><dd>${
      rare.length
        ? rare.slice(0, 3).map((i) => `${escapeHtml(FEATURES[i].short)} (${totals[i]} из ${totalGames})`).join(", ")
        : "нет"
    }</dd>
    <dt>Сила противоречий</dt><dd>${
      tensionCount ? `${tensionSum.toFixed(2)} (${tensionCount} редк. ${tensionCount === 1 ? "пара" : "пар"})` : "не найдено"
    }</dd>
  `;
  whySection.appendChild(stats);
  root.appendChild(whySection);

  // Что изменено (у точки посева нет исходной системы — дельты показаны в профиле).
  if (!hypothesis.fromSpace) {
    const changedSection = document.createElement("div");
    changedSection.className = "section";
    changedSection.innerHTML = `<div class="section-title">Изменённые характеристики</div>`;
    const changedList = document.createElement("div");
    changedList.className = "desc";
    changedList.textContent = hypothesis.changed
      .map((i) => `${FEATURES[i].label} → ${hypothesis.vector[i].toFixed(2)}`)
      .join("; ");
    changedList.style.color = "var(--muted)";
    changedSection.appendChild(changedList);
    root.appendChild(changedSection);
  }

  // Возможные противоречия правил.
  if (hypothesis.tensions?.length) {
    const tensionSection = document.createElement("div");
    tensionSection.className = "section";
    tensionSection.innerHTML = `<div class="section-title">Возможные противоречия правил</div>`;
    const tensionHint = document.createElement("div");
    tensionHint.className = "desc";
    tensionHint.style.marginBottom = "0.375rem";
    tensionHint.textContent =
      "Сила противоречий — сумма напряжений редких пар (0–1 у каждой пары): чем выше, тем больше сочетаний, которые почти не встречаются вместе в существующих играх.";
    tensionSection.appendChild(tensionHint);
    for (const tension of hypothesis.tensions) {
      const row = document.createElement("div");
      row.className = "note";
      row.style.marginBottom = "0.375rem";
      row.textContent = `${tension.a} × ${tension.b} — редкое сочетание (напряжение ${(tension.tension * 100).toFixed(0)}%)`;
      tensionSection.appendChild(row);
    }
    if (tensionCount > hypothesis.tensions.length) {
      const more = document.createElement("div");
      more.className = "desc";
      more.textContent = `Показаны ${hypothesis.tensions.length} сильнейших из ${tensionCount}.`;
      tensionSection.appendChild(more);
    }
    root.appendChild(tensionSection);
  } else {
    const tensionSection = document.createElement("div");
    tensionSection.className = "section";
    tensionSection.innerHTML = `<div class="section-title">Противоречия правил</div>`;
    const note = document.createElement("div");
    note.className = "note";
    note.textContent =
      "Редких сочетаний характеристик не найдено: активные характеристики этой точки встречаются вместе у существующих систем.";
    tensionSection.appendChild(note);
    root.appendChild(tensionSection);
  }

  // Сильные стороны.
  if (hypothesis.strengths?.length) {
    const strengthSection = document.createElement("div");
    strengthSection.className = "section";
    strengthSection.innerHTML = `<div class="section-title">Предполагаемые сильные стороны</div>`;
    for (const strength of hypothesis.strengths) {
      const row = document.createElement("div");
      row.className = "note";
      row.style.marginBottom = "0.375rem";
      row.textContent = strength;
      strengthSection.appendChild(row);
    }
    root.appendChild(strengthSection);
  }

  // Характеристики и механики — в конце, после всей справочной информации.
  // Профиль с дельтами относительно исходной системы (у точки посева — ближайшей).
  const profileSection = document.createElement("div");
  profileSection.className = "section";
  profileSection.innerHTML = `<div class="section-title">${hypothesis.fromSpace ? "Профиль · дельты к ближайшей системе" : "Профиль характеристик"}</div>`;
  const profile = document.createElement("div");
  profileSection.appendChild(profile);
  root.appendChild(profileSection);
  renderProfile(profile, hypothesis.vector, { deltas: hypothesis.deltas, hypothesis: true });

  // Механики гипотезы: мутированный набор тегов исходной системы.
  renderMechanicsSection(root, hypothesis.mechanics);

  // Промпт для внешнего ИИ: настройка над копированием.
  renderPromptSection(root, state, hypothesis.vector, hypothesis.seed, actions);
}

/**
 * Блок механик: чипы тегов (или пометка, что механики не отмечены).
 * Общий для карточек игры и гипотезы. null/undefined — запись не размечена.
 */
function renderMechanicsSection(root, mechanics) {
  if (mechanics === null || mechanics === undefined) return;

  const section = document.createElement("div");
  section.className = "section";
  section.innerHTML = `<div class="section-title">Механики</div>`;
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
    note.textContent = "Механики не отмечены.";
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

  // Краткая сводка текущей трактовки (seed воспроизводим).
  if (state.lexicon) {
    const spec = decodeSpec(vector, state.lexicon, seed, state.promptSettings);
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
      Настроить промпт
    `;
    configureBtn.title = "Профиль, трактовки и параметры промпта — в отдельном окне";
    configureBtn.addEventListener("click", () => actions.onConfigure());
    promptActions.appendChild(configureBtn);
  }

  const promptBtn = document.createElement("button");
  promptBtn.className = "btn primary";
  promptBtn.textContent = "Скопировать промпт";
  promptBtn.title = "Промпт для любого ИИ: придумать правила новой игры по этому профилю";
  promptBtn.addEventListener("click", async () => {
    const text = actions.buildPrompt
      ? actions.buildPrompt()
      : buildDesignPrompt(vector, model.games, model.vectors);
    const ok = await copyText(text);
    promptBtn.textContent = ok ? "Скопировано ✓" : "Не удалось скопировать";
    setTimeout(() => {
      promptBtn.textContent = "Скопировать промпт";
    }, 2000);
  });
  promptActions.appendChild(promptBtn);
  promptSection.appendChild(promptActions);

  const hint = document.createElement("div");
  hint.className = "desc";
  hint.style.marginTop = "0.375rem";
  hint.textContent =
    "Вставьте промпт в любой ИИ-чат — он попытается придумать правила новой игры по этим характеристикам.";
  promptSection.appendChild(hint);
  root.appendChild(promptSection);
}

/** Копирование в буфер обмена с запасным вариантом для старых браузеров. */
export async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // переходим к запасному варианту
    }
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

function formatHours(hours) {
  if (hours >= 1_000_000_000) return `${(hours / 1_000_000_000).toFixed(1)} млрд`;
  if (hours >= 1_000_000) return `${(hours / 1_000_000).toFixed(1)} млн`;
  if (hours >= 1000) return `${(hours / 1000).toFixed(0)} тыс.`;
  return String(hours);
}

export function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}