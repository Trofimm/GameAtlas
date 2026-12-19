/**
 * Панель генерации гипотетических игровых систем.
 *
 * Три режима из концепции: мутация, комбинация, поиск необычных сочетаний.
 * Ползунок «Мутация» управляет степенью отклонения в 22-мерном пространстве.
 */

/**
 * @param {HTMLElement} host контейнер
 * @param {object} state состояние приложения
 * @param {object} callbacks onModeChange, onGenerate, onSelect, onMutationChange
 */
export function renderLab(host, state, callbacks) {
  const { lab } = state;

  host.innerHTML = "";

  const panel = document.createElement("div");
  panel.className = "lab";
  host.appendChild(panel);

  const head = document.createElement("div");
  head.className = "lab-head";
  head.innerHTML = `
    <span class="title">Лаборатория гипотез</span>
    <span class="chip ${lab.mode === "mutate" ? "on" : ""}" data-mode="mutate">Мутация</span>
    <span class="chip ${lab.mode === "combine" ? "on" : ""}" data-mode="combine">Комбинация</span>
    <span class="chip ${lab.mode === "unusual" ? "on" : ""}" data-mode="unusual">Необычные сочетания</span>
    <div style="flex:1"></div>
    <button class="btn primary" id="lab-generate">Сгенерировать</button>
    <button class="btn ghost small" id="lab-close" title="Закрыть">✕</button>
  `;
  panel.appendChild(head);

  head.querySelectorAll("[data-mode]").forEach((chip) => {
    chip.addEventListener("click", () => {
      lab.mode = chip.dataset.mode;
      head.querySelectorAll("[data-mode]").forEach((c) => c.classList.toggle("on", c === chip));
      // Сначала сбрасываем результаты, потом перерисовываем тело панели,
      // иначе список покажет устаревшие гипотезы прежнего режима.
      callbacks.onModeChange();
      body.innerHTML = "";
      renderBody(body, state, callbacks);
    });
  });

  head.querySelector("#lab-generate").addEventListener("click", () => callbacks.onGenerate());
  head.querySelector("#lab-close").addEventListener("click", () => {
    lab.open = false;
    host.remove();
  });

  const body = document.createElement("div");
  body.className = "lab-body";
  panel.appendChild(body);

  renderBody(body, state, callbacks);
}

/**
 * Перерисовка только списка результатов. Ползунок и пикеры не трогаются:
 * пересоздание ползунка во время input обрывает перетаскивание мышью.
 */
export function refreshLabResults(host, state, callbacks) {
  const results = host.querySelector(".lab-hist");
  if (!results) return;
  renderResults(results, state, callbacks);
}

function renderBody(body, state, callbacks) {
  const { lab, model } = state;
  body.innerHTML = "";

  const left = document.createElement("div");
  left.className = "lab-col";
  const right = document.createElement("div");
  right.className = "lab-col";

  // Ползунок мутации — общий для всех режимов.
  const mutationField = document.createElement("div");
  mutationField.className = "field";
  mutationField.innerHTML = `
    <div class="field-label">
      <span>Мутация</span>
      <b>${(lab.mutation * 100).toFixed(0)}%</b>
    </div>
    <input type="range" id="lab-mutation" min="0" max="100" value="${lab.mutation * 100}" />
    <div class="desc" style="margin-top:0.25rem">
      ${lab.mutation < 0.33 ? "Близкие варианты знакомых систем" : lab.mutation < 0.66 ? "Заметные отклонения" : "Радикальные конфигурации"}
    </div>
  `;
  left.appendChild(mutationField);

  const slider = mutationField.querySelector("#lab-mutation");
  slider.addEventListener("input", (event) => {
    lab.mutation = Number(event.target.value) / 100;
    const label = mutationField.querySelector("b");
    label.textContent = `${(lab.mutation * 100).toFixed(0)}%`;
    const hint = mutationField.querySelector(".desc");
    hint.textContent =
      lab.mutation < 0.33
        ? "Близкие варианты знакомых систем"
        : lab.mutation < 0.66
          ? "Заметные отклонения"
          : "Радикальные конфигурации";
    callbacks.onMutationChange();
  });

  if (lab.mode === "mutate") {
    const note = document.createElement("div");
    note.className = "callout";
    note.textContent =
      `Посев от всех ${model.games.length} систем сразу: каждая игра порождает одну мутировавшую гипотезу — ` +
      "«новые территории» по всему пространству правил. Сила отклонения задаётся ползунком.";
    left.appendChild(note);
  } else if (lab.mode === "combine") {
    left.appendChild(buildParentPicker(state, callbacks));
  } else {
    const note = document.createElement("div");
    note.className = "callout";
    note.textContent =
      "Поиск редких сочетаний характеристик: отдельные механики могут быть распространены, но их комбинация — нет.";
    left.appendChild(note);
  }

  // Список результатов.
  const results = document.createElement("div");
  results.className = "lab-hist";
  renderResults(results, state, callbacks);
  right.appendChild(results);

  body.appendChild(left);
  body.appendChild(right);
}

/** Содержимое списка результатов (используется и при точечном обновлении). */
function renderResults(results, state, callbacks) {
  const { lab, model } = state;
  results.innerHTML = "";

  if (lab.results.length === 0) {
    const empty = document.createElement("div");
    empty.className = "desc";
    empty.textContent = "Нажмите «Сгенерировать».";
    results.appendChild(empty);
    return;
  }

  for (const hypothesis of lab.results) {
    const item = document.createElement("div");
    item.className = "lab-hist-item";
    const origin = model.games[hypothesis.origins[0]]?.title ?? "?";
    item.innerHTML = `
      <span>${escapeHtml(hypothesis.title)}</span>
      <span class="desc">от ${escapeHtml(origin)}</span>
      <span class="x">←</span>
    `;
    item.addEventListener("click", () => callbacks.onSelect(hypothesis.index));
    results.appendChild(item);
  }
}

/** Выбор родителей для комбинации (до трёх систем). */
function buildParentPicker(state, callbacks) {
  const field = document.createElement("div");
  field.className = "field lab-picker";
  field.innerHTML = `
    <div class="field-label"><span>Родительские системы</span><b id="lab-parent-count">${state.lab.parents.length}/3</b></div>
    <input type="text" id="lab-parent-input" placeholder="Добавить систему…" />
    <div class="lab-picker-list" id="lab-parent-list" hidden></div>
    <div class="chips" id="lab-parent-chips" style="margin-top:0.375rem"></div>
  `;

  const input = field.querySelector("#lab-parent-input");
  const list = field.querySelector("#lab-parent-list");
  const chips = field.querySelector("#lab-parent-chips");
  const count = field.querySelector("#lab-parent-count");

  const refreshChips = () => {
    count.textContent = `${state.lab.parents.length}/3`;
    chips.innerHTML = "";
    for (const index of state.lab.parents) {
      const chip = document.createElement("span");
      chip.className = "chip on";
      chip.textContent = state.model.games[index].title;
      chip.addEventListener("click", () => {
        state.lab.parents = state.lab.parents.filter((p) => p !== index);
        refreshChips();
        callbacks.onMutationChange();
      });
      chips.appendChild(chip);
    }
  };

  const showList = () => {
    const query = input.value.trim().toLowerCase();
    const matches = state.model.games
      .filter((game) => !query || game.title.toLowerCase().includes(query))
      .filter((game) => !state.lab.parents.includes(game.index))
      .slice(0, 20);

    list.innerHTML = "";
    for (const game of matches) {
      const item = document.createElement("div");
      item.className = "lab-hist-item";
      item.textContent = game.title;
      item.addEventListener("click", () => {
        if (state.lab.parents.length >= 3) return;
        state.lab.parents.push(game.index);
        input.value = "";
        list.hidden = true;
        refreshChips();
        callbacks.onMutationChange();
      });
      list.appendChild(item);
    }
    list.hidden = false;
  };

  input.addEventListener("focus", showList);
  input.addEventListener("input", showList);
  input.addEventListener("blur", () => {
    setTimeout(() => {
      list.hidden = true;
    }, 150);
  });

  refreshChips();
  return field;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}