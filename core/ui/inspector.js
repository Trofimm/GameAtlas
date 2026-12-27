/**
 * Инспектор: каркасные карточки и общий рендер профиля.
 *
 * Карточка объекта — плагин слота `card` домена (манифест,
 * manifest.plugins.card); core вызывает его через реестр плагинов и не
 * содержит доменных слов. Для кластера — состав и возможность исследовать
 * содержимое. Для гипотезы — явно помеченный статус гипотезы и происхождение.
 * Все надписи — из текстов домена (texts.inspector).
 */

import { rubricFeatures, rubricGroupHues } from "../rubric.js";
import { decodeSpec } from "../lexicon.js";
import { copyText } from "./clipboard.js";
import { escapeHtml } from "./dom.js";
import { formatHours } from "./format.js";
import { sizeOf } from "./map.js";

/** Подстановка {placeholder} в шаблон текста домена. */
function fill(template, values) {
  return String(template ?? "").replace(/\{(\w+)\}/g, (_, key) => String(values[key] ?? ""));
}

/**
 * Профиль характеристик сгруппированными блоками. Оси и цвета групп —
 * из рубрики домена (options.rubric); порядок осей = порядок вектора.
 */
export function renderProfile(container, vector, options = {}) {
  const { deltas = null, hypothesis = false, rubric = null } = options;
  if (!rubric) throw new Error("renderProfile: options.rubric (domain rubric) is required");
  const features = rubricFeatures(rubric);
  const groupHues = rubricGroupHues(rubric);
  container.innerHTML = "";

  const groups = new Map();
  features.forEach((feature, i) => {
    if (!groups.has(feature.group)) groups.set(feature.group, []);
    groups.get(feature.group).push({ feature, i });
  });

  for (const [group, items] of groups) {
    const hue = groupHues[group] ?? "var(--accent)";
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

/** Карточка кластера: состав и вход в содержимое. */
export function renderClusterCard(root, state, cluster, onSelect) {
  const { model } = state;
  const texts = state.domain?.texts?.inspector ?? {};
  const t = texts.cluster ?? {};
  const dim = model.vectors[0]?.length ?? 0;

  root.innerHTML = "";

  const head = document.createElement("div");
  head.className = "card-head";
  head.innerHTML = `
    <div>
      <div class="card-title">${escapeHtml(fill(t.title, { count: cluster.members.length }))}</div>
      <div class="card-sub">${escapeHtml(fill(t.subtitle, { height: cluster.height.toFixed(3), dim }))}</div>
    </div>
    <button class="btn ghost small card-close" data-close title="${escapeHtml(texts.closeTitle ?? "")}">✕</button>
  `;
  root.appendChild(head);
  head.querySelector("[data-close]").addEventListener("click", () => {
    state.selection = null;
    onSelect(null);
  });

  const note = document.createElement("div");
  note.className = "callout";
  note.textContent = t.note ?? "";
  root.appendChild(note);

  const totalHours = cluster.members.reduce((acc, i) => acc + (sizeOf(model.items[i], state) ?? 0), 0);
  const knownCount = cluster.members.filter((i) => sizeOf(model.items[i], state) > 0).length;
  const act = document.createElement("dl");
  act.className = "kv";
  act.style.marginTop = "0.625rem";
  act.innerHTML = `
    <dt>${escapeHtml(t.activity ?? "")}</dt><dd>${
      totalHours ? escapeHtml(fill(t.hoursValue, { hours: formatHours(totalHours) })) : escapeHtml(t.noData ?? "")
    }</dd>
    <dt>${escapeHtml(t.withData ?? "")}</dt><dd>${escapeHtml(fill(t.withDataValue, { known: knownCount, total: cluster.members.length }))}</dd>
  `;
  root.appendChild(act);

  const section = document.createElement("div");
  section.className = "section";
  section.innerHTML = `<div class="section-title">${escapeHtml(t.content ?? "")}</div>`;

  const sorted = [...cluster.members].sort(
    (a, b) => model.items[a].title.localeCompare(model.items[b].title, "ru"),
  );

  for (const index of sorted) {
    const item = model.items[index];
    const hours = sizeOf(item, state);
    const row = document.createElement("div");
    row.className = "neighbor";
    row.innerHTML = `
      <span class="rank">·</span>
      <span class="name">${escapeHtml(item.title)}</span>
      <span class="dist">${hours ? formatHours(hours) : "—"}</span>
    `;
    row.addEventListener("click", () => {
      state.selection = { type: "item", index };
      onSelect(state.selection);
    });
    section.appendChild(row);
  }
  root.appendChild(section);
}

/**
 * Частота характеристик среди существующих систем: сколько объектов имеют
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
 * — окно настройки промпта и копирование настроенного промпта (домен).
 */
export function renderHypothesisCard(root, state, hypothesis, onSelect, actions = {}) {
  const { model } = state;
  const texts = state.domain?.texts?.inspector ?? {};
  const t = texts.hypothesis ?? {};
  const dim = model.vectors[0]?.length ?? 0;
  const features = rubricFeatures(state.domain.rubric);

  root.innerHTML = "";

  const head = document.createElement("div");
  head.className = "card-head";
  head.innerHTML = `
    <div>
      <div class="card-title">${escapeHtml(hypothesis.title)}</div>
      <div class="card-sub">${escapeHtml(hypothesis.fromSpace ? (t.spaceSub ?? "") : (t.hypoSub ?? ""))}</div>
    </div>
    <button class="btn ghost small card-close" data-close title="${escapeHtml(texts.closeTitle ?? "")}">✕</button>
  `;
  root.appendChild(head);
  head.querySelector("[data-close]").addEventListener("click", () => {
    state.selection = null;
    onSelect(null);
  });

  const warning = document.createElement("div");
  warning.className = "callout purple";
  warning.textContent = hypothesis.fromSpace ? (t.spaceWarning ?? "") : (t.hypoWarning ?? "");
  root.appendChild(warning);

  // Происхождение (для точки посева — ближайшая существующая система).
  const origin = document.createElement("div");
  origin.className = "section";
  origin.innerHTML = `<div class="section-title">${escapeHtml(hypothesis.fromSpace ? (t.nearestTitle ?? "") : (t.originTitle ?? ""))}</div>`;

  const originList = document.createElement("div");
  originList.className = "src-list";
  for (const sourceIndex of hypothesis.origins) {
    const item = model.items[sourceIndex];
    if (!item) continue;
    const row = document.createElement("div");
    row.className = "neighbor";
    row.innerHTML = `
      <span class="rank">·</span>
      <span class="name">${escapeHtml(item.title)}</span>
      <span class="dist">${item.year > 0 ? item.year : ""}</span>
    `;
    row.addEventListener("click", () => {
      state.selection = { type: "item", index: sourceIndex };
      onSelect(state.selection);
    });
    originList.appendChild(row);
  }
  origin.appendChild(originList);
  root.appendChild(origin);

  // Производная классификация профиля (если домен её посчитал): ярлыки с
  // весами и подсказками либо статус «вне классов». Только для чтения.
  if (hypothesis.classification) {
    renderClassificationSection(root, state, hypothesis.classification);
  }

  // Почему комбинация необычна: задействованные оси, редкие характеристики
  // (которых мало у существующих систем) и противоречия (редкие пары).
  const whySection = document.createElement("div");
  whySection.className = "section";
  whySection.innerHTML = `<div class="section-title">${escapeHtml(t.whyTitle ?? "")}</div>`;

  const totals = featureFrequencies(model);
  const totalItems = model.items.length;

  // Редкие среди объектов характеристики, ярко выраженные у этой точки.
  const rare = [];
  for (let i = 0; i < features.length; i += 1) {
    if (hypothesis.vector[i] < 0.6) continue;
    if (totals[i] / totalItems < 0.33) rare.push(i);
  }
  rare.sort((a, b) => totals[a] - totals[b]);

  const tensionCount = hypothesis.tensionCount ?? hypothesis.tensions?.length ?? 0;
  const tensionSum =
    hypothesis.tensionSum ?? (hypothesis.tensions ?? []).reduce((acc, x) => acc + x.tension, 0);

  const stats = document.createElement("div");
  stats.className = "kv";
  stats.innerHTML = `
    <dt>${escapeHtml(t.activeAxes ?? "")}</dt><dd>${escapeHtml(fill(t.activeAxesValue, { active: hypothesis.novelty.activeAxes, dim }))}</dd>
    <dt>${escapeHtml(t.rareTitle ?? "")}</dt><dd>${
      rare.length
        ? rare.slice(0, 3).map((i) => escapeHtml(fill(t.rareItem, { short: features[i].short, count: totals[i], total: totalItems }))).join(", ")
        : escapeHtml(t.rareNone ?? "")
    }</dd>
    <dt>${escapeHtml(t.tensionTitle ?? "")}</dt><dd>${
      tensionCount
        ? escapeHtml(fill(t.tensionValue, { sum: tensionSum.toFixed(2), count: tensionCount, pairs: tensionCount === 1 ? (t.pairsOne ?? "") : (t.pairsMany ?? "") }))
        : escapeHtml(t.tensionNone ?? "")
    }</dd>
  `;
  whySection.appendChild(stats);
  root.appendChild(whySection);

  // Что изменено (у точки посева нет исходной системы — дельты показаны в профиле).
  if (!hypothesis.fromSpace) {
    const changedSection = document.createElement("div");
    changedSection.className = "section";
    changedSection.innerHTML = `<div class="section-title">${escapeHtml(t.changedTitle ?? "")}</div>`;
    const changedList = document.createElement("div");
    changedList.className = "desc";
    changedList.textContent = hypothesis.changed
      .map((i) => fill(t.changedItem, { label: features[i].label, value: hypothesis.vector[i].toFixed(2) }))
      .join("; ");
    changedList.style.color = "var(--muted)";
    changedSection.appendChild(changedList);
    root.appendChild(changedSection);
  }

  // Возможные противоречия правил.
  if (hypothesis.tensions?.length) {
    const tensionSection = document.createElement("div");
    tensionSection.className = "section";
    tensionSection.innerHTML = `<div class="section-title">${escapeHtml(t.tensionsTitle ?? "")}</div>`;
    const tensionHint = document.createElement("div");
    tensionHint.className = "desc";
    tensionHint.style.marginBottom = "0.375rem";
    tensionHint.textContent = t.tensionsHint ?? "";
    tensionSection.appendChild(tensionHint);
    for (const tension of hypothesis.tensions) {
      const row = document.createElement("div");
      row.className = "note";
      row.style.marginBottom = "0.375rem";
      row.textContent = fill(t.tensionRow, { a: tension.a, b: tension.b, percent: (tension.tension * 100).toFixed(0) });
      tensionSection.appendChild(row);
    }
    if (tensionCount > hypothesis.tensions.length) {
      const more = document.createElement("div");
      more.className = "desc";
      more.textContent = fill(t.tensionsMore, { shown: hypothesis.tensions.length, total: tensionCount });
      tensionSection.appendChild(more);
    }
    root.appendChild(tensionSection);
  } else {
    const tensionSection = document.createElement("div");
    tensionSection.className = "section";
    tensionSection.innerHTML = `<div class="section-title">${escapeHtml(t.noTensionsTitle ?? "")}</div>`;
    const note = document.createElement("div");
    note.className = "note";
    note.textContent = t.noTensionsNote ?? "";
    tensionSection.appendChild(note);
    root.appendChild(tensionSection);
  }

  // Сильные стороны.
  if (hypothesis.strengths?.length) {
    const strengthSection = document.createElement("div");
    strengthSection.className = "section";
    strengthSection.innerHTML = `<div class="section-title">${escapeHtml(t.strengthsTitle ?? "")}</div>`;
    for (const strength of hypothesis.strengths) {
      const row = document.createElement("div");
      row.className = "note";
      row.style.marginBottom = "0.375rem";
      row.textContent = strength;
      strengthSection.appendChild(row);
    }
    root.appendChild(strengthSection);
  }

  // Характеристики и теги — в конце, после всей справочной информации.
  // Профиль с дельтами относительно исходной системы (у точки посева — ближайшей).
  const profileSection = document.createElement("div");
  profileSection.className = "section";
  profileSection.innerHTML = `<div class="section-title">${escapeHtml(hypothesis.fromSpace ? (t.profileSpace ?? "") : (t.profileTitle ?? ""))}</div>`;
  const profile = document.createElement("div");
  profileSection.appendChild(profile);
  root.appendChild(profileSection);
  renderProfile(profile, hypothesis.vector, { deltas: hypothesis.deltas, hypothesis: true, rubric: state.domain.rubric });

  // Теги гипотезы: мутированный набор тегов исходной системы.
  renderTagsSection(root, hypothesis.tags, state.domain?.tagLayer ?? null);

  // Промпт для внешнего ИИ: настройка над копированием.
  renderPromptSection(root, state, hypothesis.vector, hypothesis.seed, actions);
}

/**
 * Блок производной классификации профиля: ярлыки с весами и подсказками
 * либо статус «вне классов». Данные считает домен (hypothesis.classification),
 * надписи — из texts.inspector.classification. Только для чтения.
 */
function renderClassificationSection(root, state, classification) {
  const t = state.domain?.texts?.inspector?.classification ?? {};
  const section = document.createElement("div");
  section.className = "section";
  section.innerHTML = `
    <div class="section-title">${escapeHtml(t.title ?? "")}<span class="ps-help" tabindex="0" aria-label="${escapeHtml(t.title ?? "")}">?<span class="ps-tooltip" role="tooltip">${escapeHtml(t.help ?? "")}</span></span></div>
  `;
  const chips = document.createElement("div");
  chips.className = "chips";
  if (classification.outOfRange) {
    const badge = document.createElement("span");
    badge.className = "tag accent";
    badge.textContent = t.outLabel ?? "";
    badge.title = t.outHelp ?? "";
    chips.appendChild(badge);
  } else {
    for (const label of classification.labels ?? []) {
      const chip = document.createElement("span");
      chip.className = "tag";
      chip.textContent = `${label.label} ${(label.weight * 100).toFixed(0)}%`;
      chip.title = label.tip ?? "";
      chips.appendChild(chip);
    }
  }
  section.appendChild(chips);
  if (classification.nearest?.length && t.nearest) {
    const nearest = document.createElement("div");
    nearest.className = "desc";
    nearest.style.marginTop = "0.375rem";
    nearest.textContent =
      t.nearest + ": " + classification.nearest.map((n) => `${n.label} ${n.distance.toFixed(2)}`).join(" · ");
    section.appendChild(nearest);
  }
  root.appendChild(section);
}

/**
 * Блок тегов объекта: чипы тегов (или пометка, что теги не отмечены).
 * Общий для карточек объекта и гипотезы. null/undefined — запись не размечена.
 */
function renderTagsSection(root, tags, tagLayer = null) {
  if (tags === null || tags === undefined) return;

  const section = document.createElement("div");
  section.className = "section";
  section.innerHTML = `<div class="section-title">${escapeHtml(tagLayer?.title ?? "Tags")}</div>`;
  const dictionary = tagLayer?.dictionary ?? [];
  const labelKey = tagLayer?.labelKey ?? "label";
  const descKey = tagLayer?.descKey ?? "desc";
  const list = tags
    .map((m) => (typeof m === "string" ? dictionary.find((x) => x.id === m) : m))
    .filter(Boolean);
  if (list.length) {
    const chips = document.createElement("div");
    chips.className = "chips";
    for (const tag of list) {
      const chip = document.createElement("span");
      chip.className = "tag mech";
      chip.textContent = tag[labelKey] ?? tag.id;
      chip.title = `${tag[labelKey] ?? tag.id}: ${tag[descKey] ?? ""}`;
      chips.appendChild(chip);
    }
    section.appendChild(chips);
  } else {
    const note = document.createElement("div");
    note.className = "desc";
    note.textContent = tagLayer?.emptyNote ?? "";
    section.appendChild(note);
  }
  root.appendChild(section);
}

/**
 * Блок промпта: сводка трактовки, кнопки настройки и копирования.
 * Общий для карточек гипотезы и объекта. Сборку промпта и окно настроек
 * задаёт домен через actions: { onConfigure(), buildPrompt() }.
 */
function renderPromptSection(root, state, vector, seed, actions = {}) {
  const texts = state.domain?.texts?.inspector ?? {};
  const t = texts.prompt ?? {};
  const promptSection = document.createElement("div");
  promptSection.className = "section";

  // Краткая сводка текущей трактовки (seed воспроизводим). Исключённые
  // носители задаёт домен через адаптеры (фильтр чтений лексикона).
  if (state.lexicon) {
    const settings = state.promptSettings ?? {};
    const excludedTargets = state.domain?.adapters?.excludedTargetsFor?.(settings) ?? [];
    const spec = decodeSpec(vector, state.lexicon, seed, {
      ...settings,
      excludedTargets,
      features: rubricFeatures(state.domain.rubric),
    });
    const summary = document.createElement("div");
    summary.className = "chips";
    summary.style.marginBottom = "0.5rem";
    summary.innerHTML = `
      <span class="tag accent">${escapeHtml(fill(t.specTag, { seed: (seed >>> 0).toString(16) }))}</span>
      <span class="tag">${escapeHtml(fill(t.invariantsTag, { count: spec.invariants.length }))}</span>
      <span class="tag">${escapeHtml(fill(t.pairsTag, { count: spec.pairs.length }))}</span>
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
      ${escapeHtml(t.configure ?? "")}
    `;
    configureBtn.title = t.configureTitle ?? "";
    configureBtn.addEventListener("click", () => actions.onConfigure());
    promptActions.appendChild(configureBtn);
  }

  // Сборку промпта задаёт домен (actions.buildPrompt); без неё кнопки нет.
  if (actions.buildPrompt) {
    const promptBtn = document.createElement("button");
    promptBtn.className = "btn primary";
    promptBtn.textContent = t.copy ?? "";
    promptBtn.title = t.copyTitle ?? "";
    promptBtn.addEventListener("click", async () => {
      const ok = await copyText(actions.buildPrompt());
      promptBtn.textContent = ok ? (t.copied ?? "") : (t.copyFailed ?? "");
      setTimeout(() => {
        promptBtn.textContent = t.copy ?? "";
      }, 2000);
    });
    promptActions.appendChild(promptBtn);
  }
  promptSection.appendChild(promptActions);

  const hint = document.createElement("div");
  hint.className = "desc";
  hint.style.marginTop = "0.375rem";
  hint.textContent = t.hint ?? "";
  promptSection.appendChild(hint);
  root.appendChild(promptSection);
}
